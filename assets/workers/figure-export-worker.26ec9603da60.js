function reportListenerFailure(name,error){console.error(`[cellucid] A listener of ${name} failed:`,error)}function createListenerSet(name){if(typeof name!=="string"||name.trim()==="")throw new TypeError("A listener set has a name.");const listeners=new Map;function tell(isCurrent,args){if(listeners.size===0)return true;for(const[listener,subscription]of[...listeners]){if(listeners.get(listener)!==subscription)continue;try{listener(...args)}catch(error){reportListenerFailure(name,error)}if(isCurrent!==null&&!isCurrent())return false}return true}return Object.freeze({add(listener){if(typeof listener!=="function")throw new TypeError(`A listener of ${name} is a function.`);let subscription=listeners.get(listener);if(subscription===void 0){subscription={};listeners.set(listener,subscription)}const own=subscription;return()=>{if(listeners.get(listener)===own)listeners.delete(listener)}},delete(listener){return listeners.delete(listener)},notify(...args){tell(null,args)},notifyWhile(isCurrent,...args){if(typeof isCurrent!=="function")throw new TypeError(`What keeps a notice of ${name} current is a function.`);return tell(isCurrent,args)&&isCurrent()},clear(){listeners.clear()},get size(){return listeners.size}})}var never=new Promise(()=>{});var failureListeners=createListenerSet("a worker's script failing");var HANDED_MARK="#handed=";function handedByStarter(key,scope=globalThis){const Scope=scope.DedicatedWorkerGlobalScope;if(typeof Scope!=="function"||!(scope instanceof Scope))return void 0;const fragment=scope.location?.hash;if(typeof fragment!=="string"||!fragment.startsWith(HANDED_MARK))return void 0;const record=JSON.parse(decodeURIComponent(fragment.slice(HANDED_MARK.length)));return Object.hasOwn(record,key)?record[key]:void 0}var ALIVE_KEY="cellucidAlive";function holdWhileRunning(scope=globalThis){if(handedByStarter(ALIVE_KEY,scope)!==true||typeof scope.navigator?.locks?.request!=="function")return;const name=`cellucid-worker/${scope.crypto.randomUUID()}`;void scope.navigator.locks.request(name,()=>{scope.postMessage({[ALIVE_KEY]:name});return new Promise(()=>{})}).catch(()=>{})}holdWhileRunning();function postAnswer(post,answer,transfer,failed){try{post(answer,transfer)}catch(refusal){post(failed(refusal))}}var CANCEL_KINDS=Object.freeze(["user","superseded","closed","released","page-left"]);var KINDS=new Set(CANCEL_KINDS);function cancelled(kind,words,cause=void 0){if(!KINDS.has(kind))throw Object.assign(new RangeError(`Unknown cancellation kind '${String(kind)}'.`),{code:"cancellation-kind"});if(typeof words!=="string"||words.length===0)throw Object.assign(new TypeError("A cancellation says what stopped."),{code:"cancellation-reason"});const error=new DOMException(words,"AbortError");Object.defineProperty(error,"kind",{value:kind,enumerable:true,configurable:true});if(cause!==void 0)Object.defineProperty(error,"cause",{value:cause,configurable:true,writable:true});return error}function isCancellation(error){return error?.name==="AbortError"}function cancellationKind(error){if(!isCancellation(error))return null;return KINDS.has(error.kind)?error.kind:"user"}var SIGNAL_ABORTED=typeof AbortSignal==="function"?Object.getOwnPropertyDescriptor(AbortSignal.prototype,"aborted")?.get??null:null;var REPORTED=Symbol.for("cellucid.failureReported");function isReported(error){return error!==null&&typeof error==="object"&&error[REPORTED]===true}var ContractError=class extends TypeError{constructor(code,message,options){super(message,options);this.name="ContractError";this.code=code}};var InternalError=class extends Error{constructor(code,message,options){super(message,options);this.name="InternalError";this.code=code}};var QUIET_NAN=NaN;var WORD=new Float64Array(1);var HALVES=new Uint32Array(WORD.buffer);var HIGH=new Uint8Array(new Float64Array([1]).buffer)[7]===63?1:0;var LOW=1-HIGH;function highWord(x){WORD[0]=x;return HALVES[HIGH]|0}function lowWord(x){WORD[0]=x;return HALVES[LOW]}function withHighWord(x,high){WORD[0]=x;HALVES[HIGH]=high;return WORD[0]}function fromWords(high,low){HALVES[HIGH]=high;HALVES[LOW]=low;return WORD[0]}var LN2_HI=.6931471803691238;var LN2_LO=19082149292705877e-26;var INV_LN2=1.4426950408889634;var TWO_54=0x40000000000000;var EXP_OVERFLOW=709.782712893384;var EXP_UNDERFLOW=-745.1332191019411;var TWO_M1000=9332636185032189e-317;var TWO_1023=898846567431158e293;var P1=.16666666666666602;var P2=-.0027777777777015593;var P3=6613756321437934e-20;var P4=-16533902205465252e-22;var P5=41381367970572385e-24;function exp(x){let hx=highWord(x);const negative=hx>>>31&1;hx&=2147483647;let k=0;let hi=0;let lo=0;if(hx>=1082535490){if(hx>=2146435072){if((hx&1048575|lowWord(x))!==0)return x+x;return negative===0?x:0}if(x>EXP_OVERFLOW)return Infinity;if(x<EXP_UNDERFLOW)return 0}if(hx>1071001154){if(hx<1072734898){hi=negative===0?x-LN2_HI:x+LN2_HI;lo=negative===0?LN2_LO:-LN2_LO;k=1-negative-negative}else{k=Math.trunc(INV_LN2*x+(negative===0?.5:-.5));hi=x-k*LN2_HI;lo=k*LN2_LO}x=hi-lo}else if(hx<1043333120){return 1+x}const t=x*x;const c=x-t*(P1+t*(P2+t*(P3+t*(P4+t*P5))));if(k===0)return 1-(x*c/(c-2)-x);const y=1-(lo-x*c/(2-c)-hi);if(k>=-1021){if(k===1024)return y*2*TWO_1023;return y*fromWords(1023+k<<20,0)}return y*fromWords(1023+(k+1e3)<<20,0)*TWO_M1000}var LG1=.6666666666666735;var LG2=.3999999999940942;var LG3=.2857142874366239;var LG4=.22222198432149784;var LG5=.1818357216161805;var LG6=.15313837699209373;var LG7=.14798198605116586;function log(x){let hx=highWord(x);let k=0;if(hx<1048576){if((hx&2147483647|lowWord(x))===0)return-Infinity;if(hx<0)return QUIET_NAN;k-=54;x*=TWO_54;hx=highWord(x)}if(hx>=2146435072)return x+x;k+=(hx>>20)-1023;hx&=1048575;let i=hx+614244&1048576;x=withHighWord(x,hx|i^1072693248);k+=i>>20;const f=x-1;if((1048575&2+hx)<3){if(f===0){if(k===0)return 0;return k*LN2_HI+k*LN2_LO}const R2=f*f*(.5-.3333333333333333*f);if(k===0)return f-R2;return k*LN2_HI-(R2-k*LN2_LO-f)}const s=f/(2+f);const z=s*s;i=hx-398458;const w=z*z;const j=440401-hx;const t1=w*(LG2+w*(LG4+w*LG6));const t2=z*(LG1+w*(LG3+w*(LG5+w*LG7)));i|=j;const R=t2+t1;if(i>0){const hfsq=.5*f*f;if(k===0)return f-(hfsq-s*(hfsq+R));return k*LN2_HI-(hfsq-(s*(hfsq+R)+k*LN2_LO)-f)}if(k===0)return f-s*(f-R);return k*LN2_HI-(s*(f-R)-k*LN2_LO-f)}var DD_HEAD=0;var DD_TAIL=0;var SPLITTER=134217729;function splitHigh(x){const t=SPLITTER*x;return t-(t-x)}function twoProduct(a,b){const p=a*b;const aHigh=splitHigh(a);const bHigh=splitHigh(b);const aLow=a-aHigh;const bLow=b-bHigh;DD_TAIL=aHigh*bHigh-p+aHigh*bLow+aLow*bHigh+aLow*bLow;DD_HEAD=p}var ODD_LAST=21;var ODD_RECIPROCALS=(()=>{const reciprocals=new Float64Array(2*(ODD_LAST+1));for(let n=0;n<=ODD_LAST;n++){const d=2*n+3;const head=1/d;twoProduct(head,d);reciprocals[2*n]=head;reciprocals[2*n+1]=(1-DD_HEAD-DD_TAIL)/d}return reciprocals})();var REMAINDER=new Float64Array(2);var PIECES=new Float64Array(3);var PIECES_REMAINDER=new Float64Array(2);var IPIO2=Int32Array.of(10680707,7228996,1387004,2578385,16069853,12639074,9804092,4427841,16666979,11263675,12935607,2387514,4345298,14681673,3074569,13734428,16653803,1880361,10960616,8533493,3062596,8710556,7349940,6258241,3772886,3769171,3798172,8675211,12450088,3874808,9961438,366607,15675153,9132554,7151469,3571407,2607881,12013382,4155038,6285869,7677882,13102053,15825725,473591,9065106,15363067,6271263,9264392,5636912,4652155,7056368,13614112,10155062,1944035,9527646,15080200,6658437,6231200,6832269,16767104,5075751,3212806,1398474,7579849,6349435,12618859);var PIO2_PIECES=Float64Array.of(1.570796251296997,7549789415861596e-23,5390302529957765e-30,3282003415807913e-37,1270655753080676e-44,12293330898111133e-52,27337005381646456e-60,21674168387780482e-67);var RF=new Float64Array(20);var RQ=new Float64Array(20);var RFQ=new Float64Array(20);var RIQ=new Int32Array(20);var LOG_STEPS=128;var EXP_STEPS=64;var POW_TABLE=Object.freeze((()=>{const TWO_POW2=new Float64Array(2048);for(let q=-1024;q<=1023;q++){TWO_POW2[1024+q]=q>=-1022?fromWords(q+1023<<20,0):fromWords(524288>>-1023-q,0)}const INV_C2=new Float64Array(LOG_STEPS);const LOG_INV_C2=new Float64Array(LOG_STEPS);for(let j=0;j<LOG_STEPS;j++){INV_C2[j]=1/(1+(j+.5)/LOG_STEPS);LOG_INV_C2[j]=log(INV_C2[j])}const LN2_64_HI2=LN2_HI/EXP_STEPS;const LN2_64_LO2=LN2_LO/EXP_STEPS;const EXP_PART2=new Float64Array(EXP_STEPS);for(let i=0;i<EXP_STEPS;i++)EXP_PART2[i]=exp(i*LN2_64_HI2+i*LN2_64_LO2);return{TWO_POW:TWO_POW2,INV_C:INV_C2,LOG_INV_C:LOG_INV_C2,EXP_PART:EXP_PART2,LN2_HI,LN2_LO,LN2_64_HI:LN2_64_HI2,LN2_64_LO:LN2_64_LO2,INV_LN2_64:EXP_STEPS*INV_LN2}})());var{TWO_POW,INV_C,LOG_INV_C,EXP_PART,LN2_64_HI,LN2_64_LO,INV_LN2_64}=POW_TABLE;var LOG1P_BELOW=1-2**-40;var LOG1P_ABOVE=1+2**-40;var BYTE_UNITS=Object.freeze(["B","KB","MB","GB","TB","PB"]);var GROUPED_INTEGER=new Intl.NumberFormat("en-US",{maximumFractionDigits:0});function formatCount(value){requireCount(value);return GROUPED_INTEGER.format(value)}function requireCount(value){if(typeof value==="bigint")return;if(typeof value!=="number"||!Number.isFinite(value)){throw new ContractError("count-finite","Count must be a finite number")}}function formatCountOf(value,singular,plural=`${singular}s`){return`${formatCount(value)} ${countNoun(value,singular,plural)}`}function countNoun(value,singular,plural=`${singular}s`){if(typeof singular!=="string"||singular.length===0){throw new ContractError("count-noun","A counted noun must be non-empty text")}requireCount(value);return Number(value)===1?singular:plural}var MINUTE=6e4;var HOUR=60*MINUTE;var DAY=24*HOUR;var FORMATS=Object.freeze({time:{hour:"2-digit",minute:"2-digit"},day:{day:"numeric",month:"short"},date:{day:"numeric",month:"short",year:"numeric"},longDate:{day:"numeric",month:"long",year:"numeric"}});function isUnplacedCell(positions,dimension,cell){const x=positions[cell*dimension];return x!==x}var UNPLACED_COUNTS=new WeakMap;function unplacedCountOf(positions,dimension){let count=UNPLACED_COUNTS.get(positions);if(count===void 0){count=0;for(let at=0;at<positions.length;at+=dimension){const x=positions[at];if(x!==x)count++}UNPLACED_COUNTS.set(positions,count)}return count}var POSITION_BYTES_PER_COMPONENT=Float32Array.BYTES_PER_ELEMENT;function requirePositionDimension(dimension,label="Position dimension"){if(dimension!==1&&dimension!==2&&dimension!==3){throw new RangeError(`${label} must be exactly 1, 2, or 3.`)}return dimension}function requirePositionArray(positions,dimension,label="Positions",{allowEmpty=false,pointCount=null}={}){const exactDimension=requirePositionDimension(dimension,`${label} dimension`);if(!(positions instanceof Float32Array)||positions.length%exactDimension!==0||!allowEmpty&&positions.length===0){throw new TypeError(`${label} must be a ${allowEmpty?"":"non-empty "}Float32Array with exactly ${formatCountOf(exactDimension,"value")} per point.`)}const count=positions.length/exactDimension;if(pointCount!==null&&count!==pointCount){throw new RangeError(`${label} must contain exactly ${formatCountOf(pointCount*exactDimension,"value")} (${formatCountOf(pointCount,"point")} of ${exactDimension}); received ${positions.length}.`)}return count}function setOwnDataProperty(record,key,value){if(key==="__proto__"){Object.defineProperty(record,key,{configurable:true,enumerable:true,value,writable:true})}else{record[key]=value}return value}var EMPTY_KEYS=Object.freeze([]);function typeFailure(message,{reason,missing,unexpected}){if(reason==="type")return new ContractError("record-type",message);return Object.assign(new ContractError("record-keys",message),{missingKeys:missing,unexpectedKeys:unexpected})}function isPlainRecord(value){if(value===null||typeof value!=="object"||Array.isArray(value)){return false}const prototype=Object.getPrototypeOf(value);return prototype===Object.prototype||prototype===null}function requirePlainRecord(value,label,fail=typeFailure){if(!isPlainRecord(value)){throw fail(`${label} must be a plain object; got ${describeValue(value)}.`,{reason:"type",missing:[],unexpected:[]})}return value}function describeValue(value){if(value===null||value===void 0)return String(value);if(Array.isArray(value))return"an array";if(typeof value==="object"){const name=Object.getPrototypeOf(value)?.constructor?.name;return name?`a ${name}`:"an object"}return`a ${typeof value}`}function includesKey(keys,key){return keys instanceof Set?keys.has(key):keys.includes(key)}function sortedKeys(keys){return[...keys].sort()}function describeAllowedKeys(required,optional){if(optional.length===0){return required.length===0?"must be empty":`must contain exactly: ${required.join(", ")}`}if(required.length===0)return`may contain only: ${optional.join(", ")}`;return`must contain ${required.join(", ")} and may also contain ${optional.join(", ")}`}function requireKeys(value,required,optional,label,fail=typeFailure){return checkKeys(requirePlainRecord(value,label,fail),required,optional,label,fail)}function checkKeys(record,required,optional,label,fail){const requiredKeys=Array.isArray(required)||required instanceof Set?required:[...required];const optionalKeys=Array.isArray(optional)||optional instanceof Set?optional:[...optional];let missing=null;for(const key of requiredKeys){if(!Object.hasOwn(record,key))(missing??=[]).push(key)}let unexpected=null;for(const key of Object.keys(record)){if(!includesKey(requiredKeys,key)&&!includesKey(optionalKeys,key)){(unexpected??=[]).push(key)}}if(missing===null&&unexpected===null)return record;const missingKeys=missing===null?[]:missing.sort();const unexpectedKeys=unexpected===null?[]:unexpected.sort();const details=[...missingKeys.length>0?[`missing: ${missingKeys.join(", ")}`]:[],...unexpectedKeys.length>0?[`unexpected: ${unexpectedKeys.join(", ")}`]:[]];throw fail(`${label} ${describeAllowedKeys(sortedKeys(requiredKeys),sortedKeys(optionalKeys).filter(key=>!includesKey(requiredKeys,key)))} (${details.join("; ")}).`,{reason:"keys",missing:missingKeys,unexpected:unexpectedKeys})}function requireExactKeys(value,keys,label,fail=typeFailure){return requireKeys(value,keys,EMPTY_KEYS,label,fail)}var MIN_NORM_SIZE=.02;var CROP_INPUT_KEYS=Object.freeze(["enabled","height","width","x","y"]);var CROP_RECT_KEYS=Object.freeze(["height","width","x","y"]);function assertRectNumbers(rect,context){for(const key of CROP_RECT_KEYS){if(typeof rect[key]!=="number"||!Number.isFinite(rect[key])){throw new ContractError("figure-crop-number",`${context}.${key} must be a finite number.`)}}if(rect.x<0||rect.y<0){throw Object.assign(new RangeError(`${context} origin must be within the viewport.`),{code:"figure-crop-origin"})}if(rect.width<MIN_NORM_SIZE||rect.height<MIN_NORM_SIZE){throw Object.assign(new RangeError(`${context} width and height must each be at least ${MIN_NORM_SIZE}.`),{code:"figure-crop-size"})}if(rect.x+rect.width>1||rect.y+rect.height>1){throw Object.assign(new RangeError(`${context} must be fully contained in the viewport.`),{code:"figure-crop-outside"})}}function assertCropRect01(crop){if(crop===null)return null;requireExactKeys(crop,CROP_INPUT_KEYS,"Figure export crop");if(crop.enabled!==true){throw new ContractError("figure-crop-enabled","Figure export crop.enabled must be true; use null when cropping is disabled.")}assertRectNumbers(crop,"Figure export crop");return{x:crop.x,y:crop.y,width:crop.width,height:crop.height}}function assertNormalizedRect01(rect,context){requireExactKeys(rect,CROP_RECT_KEYS,context);assertRectNumbers(rect,context);return{x:rect.x,y:rect.y,width:rect.width,height:rect.height}}function cropRect01ToPx(crop01,viewportWidth,viewportHeight){if(crop01===null)return null;assertNormalizedRect01(crop01,"Normalized figure export crop");if(typeof viewportWidth!=="number"||!Number.isFinite(viewportWidth)||viewportWidth<=0||typeof viewportHeight!=="number"||!Number.isFinite(viewportHeight)||viewportHeight<=0){throw new ContractError("figure-crop-viewport","Figure export crop viewport dimensions must be finite positive numbers.")}return{x:crop01.x*viewportWidth,y:crop01.y*viewportHeight,width:crop01.width*viewportWidth,height:crop01.height*viewportHeight}}var ASPECT_TOLERANCE=1e-6;function requirePositive(value,label){if(typeof value!=="number"||!Number.isFinite(value)||value<=0){throw new ContractError("plot-fit-length",`${label} must be a finite positive number.`)}return value}function figureSourceRect({renderState,crop=null}){const viewportWidth=requirePositive(renderState?.viewportWidth,"Figure source viewport width");const viewportHeight=requirePositive(renderState?.viewportHeight,"Figure source viewport height");const{coveredLeft}=renderState;if(!(coveredLeft>=0&&coveredLeft<viewportWidth)){throw new ContractError("plot-fit-covered","Figure source covered left must be a length inside the viewport.")}const shownWidth=viewportWidth-coveredLeft;const cropPx=cropRect01ToPx(assertCropRect01(crop),shownWidth,viewportHeight);return Object.freeze({viewportWidth,viewportHeight,x:cropPx===null?coveredLeft:coveredLeft+cropPx.x,y:cropPx===null?0:cropPx.y,width:cropPx===null?shownWidth:cropPx.width,height:cropPx===null?viewportHeight:cropPx.height})}function figureSourceAspect({renderState,crop=null}){const source=figureSourceRect({renderState,crop});return source.width/source.height}function createPlotPlacement({renderState,plotRect,crop=null}){const source=figureSourceRect({renderState,crop});const scaleX=requirePositive(plotRect?.width,"Figure plot width")/source.width;const scaleY=requirePositive(plotRect?.height,"Figure plot height")/source.height;if(Math.abs(scaleX/scaleY-1)>ASPECT_TOLERANCE){throw Object.assign(new RangeError("Figure plot rectangle must have its view's aspect (fitPlotSize); a figure is never letterboxed."),{code:"plot-fit-aspect"})}const originX=plotRect.x-source.x*scaleX;const originY=plotRect.y-source.y*scaleY;return{source,scale:scaleX,viewportToPlot:(vx,vy)=>({x:originX+vx*scaleX,y:originY+vy*scaleY})}}function projectIntoSource(mvp,source,x,y,z,out){const clipW=mvp[3]*x+mvp[7]*y+mvp[11]*z+mvp[15];if(!(clipW>0)||clipW===Infinity)return false;const ndcX=(mvp[0]*x+mvp[4]*y+mvp[8]*z+mvp[12])/clipW;const ndcY=(mvp[1]*x+mvp[5]*y+mvp[9]*z+mvp[13])/clipW;const ndcZ=(mvp[2]*x+mvp[6]*y+mvp[10]*z+mvp[14])/clipW;if(!(ndcX>=-1&&ndcX<=1&&ndcY>=-1&&ndcY<=1&&ndcZ>=-1&&ndcZ<=1)){return false}const localX=(ndcX*.5+.5)*source.viewportWidth-source.x;const localY=(.5-ndcY*.5)*source.viewportHeight-source.y;if(!(localX>=0&&localX<=source.width&&localY>=0&&localY<=source.height)){return false}out[0]=localX;out[1]=localY;out[2]=ndcZ;return true}var MIN_VISIBLE_ALPHA_BYTE=3;var BENEATH_ALPHA_BYTE=254;var UNREAD_ALPHA_BYTE=253;var RAISED_ALPHA_BYTE=252;var CELL_LAYER_RANKS=256;function cellLayerRank(byte){return byte<=RAISED_ALPHA_BYTE?255-byte:byte===255?2:byte-UNREAD_ALPHA_BYTE}function cellLayerYield(byte,top){if(byte===BENEATH_ALPHA_BYTE)return top===255?1:2;return top===255||byte===UNREAD_ALPHA_BYTE?0:(byte-top)/(255-top)}function requireColorAlphaMeaning(meaning,label){if(meaning!=="layer"&&meaning!=="opacity"){throw new ContractError("alpha-meaning",`${label} must say what its colors' alpha byte is: 'layer' or 'opacity', not ${String(meaning)}.`)}return meaning}var LITTLE_ENDIAN=new Uint8Array(Uint32Array.of(1).buffer)[0]===1;var SINGLE_LAYER=Object.freeze({layered:false,beneath:0,unread:0,top:255});var LAYER_BLOCK_WORDS=4096;function commonBits(words,from,to){let bits=-1;for(let i=from;i<to;i++)bits&=words[i];return bits}function countWordByte(words,from,to,shift,byte){let count=0;for(let i=from;i<to;i++){if((words[i]>>>shift&255)===byte)count++}return count}function uppermostWordByte(words,from,to,shift,top){let lowest=top;for(let i=from;i<to;i++){const byte=words[i]>>>shift&255;if(byte<lowest&&byte!==BENEATH_ALPHA_BYTE&&byte!==UNREAD_ALPHA_BYTE)lowest=byte}return lowest}function colorLayersOf(colors){let beneath=0;let unread=0;let top=255;if(colors.byteOffset%4===0){const words=new Uint32Array(colors.buffer,colors.byteOffset,colors.length>>>2);const shift=LITTLE_ENDIAN?24:0;for(let from=0;from<words.length;from+=LAYER_BLOCK_WORDS){const to=Math.min(words.length,from+LAYER_BLOCK_WORDS);const common=commonBits(words,from,to)>>>shift&255;if(common===255)continue;beneath+=countWordByte(words,from,to,shift,BENEATH_ALPHA_BYTE);if(common===BENEATH_ALPHA_BYTE)continue;unread+=countWordByte(words,from,to,shift,UNREAD_ALPHA_BYTE);top=uppermostWordByte(words,from,to,shift,top)}}else{for(let i=3;i<colors.length;i+=4){if(colors[i]===BENEATH_ALPHA_BYTE)beneath++;else if(colors[i]===UNREAD_ALPHA_BYTE)unread++;else if(colors[i]<top)top=colors[i]}}return beneath+unread>0||top!==255?Object.freeze({layered:true,beneath,unread,top}):SINGLE_LAYER}var POINT_VISIBILITY_THRESHOLD=Math.fround((MIN_VISIBLE_ALPHA_BYTE-.5)/255);var TO_TOP_BIT=(128-MIN_VISIBLE_ALPHA_BYTE)*16843009;function sourceHasDrawnCells({positions,dimension,transparency=null,mvpMatrix,viewportWidth,viewportHeight,coveredLeft,crop=null}){if(!positions||!mvpMatrix)return false;const source=figureSourceRect({renderState:{viewportWidth,viewportHeight,coveredLeft},crop});const n=requirePositionArray(positions,dimension,"Figure-export positions",{allowEmpty:true});const local=new Float64Array(3);for(let i=0;i<n;i++){const rawAlpha=transparency?transparency[i]??1:1;const alpha=Number.isFinite(rawAlpha)?rawAlpha:1;if(alpha<POINT_VISIBILITY_THRESHOLD)continue;const ix=i*dimension;const x=positions[ix];const y=dimension>1?positions[ix+1]:0;const z=dimension>2?positions[ix+2]:0;if(projectIntoSource(mvpMatrix,source,x,y,z,local))return true}return false}var PANE_LAYERS=Object.freeze(["tissue-image","cells","highlights","edges","vector-field","paga","cell-marker","centroids","projectiles","orbit-anchor"]);var SCREEN_ONLY_LAYERS=Object.freeze(["cell-marker","projectiles","orbit-anchor"]);var FIGURE_LAYERS=Object.freeze(PANE_LAYERS.filter(layer=>!SCREEN_ONLY_LAYERS.includes(layer)));function asError(value,defaultMessage){return value instanceof Error?value:new Error(defaultMessage)}function attemptCleanup(failures,cleanup,defaultMessage){try{cleanup()}catch(error){failures.push(asError(error,defaultMessage))}}function throwTransactionFailure(failures,message){if(failures.length===1)throw failures[0];throw new AggregateError(failures,message)}function createShader(gl,type,source){let shader=null;try{shader=gl.createShader(type);if(!shader){throw Object.assign(new Error("Required WebGL shader allocation failed."),{code:"gpu-shader-creation"})}gl.shaderSource(shader,source);gl.compileShader(shader);if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS)){const info=gl.getShaderInfoLog(shader);throw Object.assign(new Error("Could not compile shader:\n"+info),{code:"gpu-shader-compile"})}return shader}catch(error){const failures=[asError(error,"WebGL shader creation failed with a non-Error value.")];if(shader){attemptCleanup(failures,()=>gl.deleteShader(shader),"WebGL shader rollback failed with a non-Error value.")}throwTransactionFailure(failures,"WebGL shader creation and rollback failed.")}}function createLinkedProgram(gl,vsSource,fsSource,configureProgram,linkFailurePrefix){let vs=null;let fs=null;let program=null;try{vs=createShader(gl,gl.VERTEX_SHADER,vsSource);fs=createShader(gl,gl.FRAGMENT_SHADER,fsSource);program=gl.createProgram();if(!program){throw Object.assign(new Error("Could not allocate the required WebGL program."),{code:"gl-program-allocation"})}gl.attachShader(program,vs);gl.attachShader(program,fs);configureProgram(program);gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS)){const info=gl.getProgramInfoLog(program);throw Object.assign(new Error(`${linkFailurePrefix}:
${info}`),{code:"gpu-program-link"})}const cleanupFailures=[];const ownedVs=vs;vs=null;attemptCleanup(cleanupFailures,()=>gl.deleteShader(ownedVs),"WebGL vertex-shader cleanup failed with a non-Error value.");const ownedFs=fs;fs=null;attemptCleanup(cleanupFailures,()=>gl.deleteShader(ownedFs),"WebGL fragment-shader cleanup failed with a non-Error value.");if(cleanupFailures.length>0){const ownedProgram=program;program=null;attemptCleanup(cleanupFailures,()=>gl.deleteProgram(ownedProgram),"WebGL program rollback failed with a non-Error value.");throwTransactionFailure(cleanupFailures,"WebGL program linked but shader cleanup failed.")}const result=program;program=null;return result}catch(error){const failures=[asError(error,"WebGL program creation failed with a non-Error value.")];if(program){attemptCleanup(failures,()=>gl.deleteProgram(program),"WebGL program rollback failed with a non-Error value.")}if(fs){attemptCleanup(failures,()=>gl.deleteShader(fs),"WebGL fragment-shader rollback failed with a non-Error value.")}if(vs){attemptCleanup(failures,()=>gl.deleteShader(vs),"WebGL vertex-shader rollback failed with a non-Error value.")}throwTransactionFailure(failures,"WebGL program creation and rollback failed.")}}var UNREAD_LINKS=new WeakSet;var PARALLEL_COMPILE=new WeakMap;var HELD_PROGRAMS=new WeakMap;function linkIsSettled(gl,program){const parallelCompile=PARALLEL_COMPILE.get(gl)??null;return parallelCompile===null||Boolean(gl.getProgramParameter(program,parallelCompile.COMPLETION_STATUS_KHR))}function deleteWhenLinked(gl,program){if(!UNREAD_LINKS.has(program)||linkIsSettled(gl,program)){gl.deleteProgram(program);return}let held=HELD_PROGRAMS.get(gl);if(held===void 0){held={programs:new Set,scheduled:false};HELD_PROGRAMS.set(gl,held)}held.programs.add(program);scheduleLinkedProgramDeletion(gl,held)}function scheduleLinkedProgramDeletion(gl,held){if(held.scheduled)return;held.scheduled=true;onNextFrame(()=>deleteLinkedPrograms(gl,held))}function deleteLinkedPrograms(gl,held){held.scheduled=false;if(gl.isContextLost())held.programs.clear();for(const program of held.programs){if(!linkIsSettled(gl,program))continue;held.programs.delete(program);gl.deleteProgram(program)}if(held.programs.size>0)scheduleLinkedProgramDeletion(gl,held)}function onNextFrame(poll){if(typeof requestAnimationFrame==="function")requestAnimationFrame(poll);else setTimeout(poll,16)}function deleteProgramReleasingUse(gl,program){if(program===null)return;if(gl.getParameter(gl.CURRENT_PROGRAM)===program)gl.useProgram(null);deleteWhenLinked(gl,program)}var DELETED_TEXTURES=new WeakSet;function deleteTextureTracked(gl,texture){if(texture===null||texture===void 0)return;gl.deleteTexture(texture);DELETED_TEXTURES.add(texture)}function restorableTexture(texture){return texture!==null&&DELETED_TEXTURES.has(texture)?null:texture}function createProgram(gl,vsSource,fsSource){return createLinkedProgram(gl,vsSource,fsSource,()=>{},"Could not link program")}function configureStraightAlphaBlending(gl){gl.enable(gl.BLEND);gl.blendEquation(gl.FUNC_ADD);gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA)}var FENCE_POLLS_BEFORE_REPLACEMENT=50;function placeFence(gl,{presented=false}={}){const sync=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);if(sync===null)return null;if(!presented)gl.flush();return{sync,polls:0,replacements:0,callsSincePoll:0}}function fenceHasPassed(gl,fence){if(fence===null||fence.sync===null)return true;fence.callsSincePoll+=1;if(fence.callsSincePoll<2**fence.replacements)return false;fence.callsSincePoll=0;if(gl.clientWaitSync(fence.sync,0,0)!==gl.TIMEOUT_EXPIRED)return true;fence.polls+=1;if(fence.polls<FENCE_POLLS_BEFORE_REPLACEMENT)return false;const replacement=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);gl.deleteSync(fence.sync);fence.sync=replacement;fence.polls=0;fence.replacements+=1;if(replacement===null)return true;gl.flush();return false}function deleteFence(gl,fence){if(fence===null||fence.sync===null)return;gl.deleteSync(fence.sync);fence.sync=null}var MAX_VERTICES_PER_DRAW=16777216;function drawPointsInSegments(gl,first,count){let calls=0;for(let offset=0;offset<count;offset+=MAX_VERTICES_PER_DRAW){gl.drawArrays(gl.POINTS,first+offset,Math.min(MAX_VERTICES_PER_DRAW,count-offset));calls++}return calls}function releaseVertexAttribute(gl,location,holder){if(!holder){throw new ContractError("gl-attribute-release","A vertex attribute is released onto a buffer the vertex array may keep, never onto none.")}gl.bindBuffer(gl.ARRAY_BUFFER,holder);gl.vertexAttribPointer(location,1,gl.UNSIGNED_BYTE,false,0,0);gl.disableVertexAttribArray(location);gl.bindBuffer(gl.ARRAY_BUFFER,null)}function bindByteAttribute(gl,location,buffer,stride,offset){gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.enableVertexAttribArray(location);gl.vertexAttribPointer(location,1,gl.UNSIGNED_BYTE,true,stride,offset)}var REPORTS_DEVICE_PIXEL_BOX=typeof ResizeObserverEntry==="function"&&"devicePixelContentBoxSize"in ResizeObserverEntry.prototype;var MAX_PENDING_WEBGL_ERRORS=32;var CONTEXT_LOST_ERROR_NAME="WebGLContextLostError";function drainWebGLErrors(gl){for(let read=0;read<MAX_PENDING_WEBGL_ERRORS&&gl.getError()!==gl.NO_ERROR;read++);}function pictureMemoryRefusal({picture,width,height,code}){return Object.assign(new RangeError(`${picture} is ${formatCount(width)}\xD7${formatCount(height)} px, more than this graphics card has memory for; choose a smaller size or a lower DPI.`),{code})}function describeWebGLError(gl,code){const name=["INVALID_ENUM","INVALID_VALUE","INVALID_OPERATION","OUT_OF_MEMORY","INVALID_FRAMEBUFFER_OPERATION"].find(key=>gl[key]===code);return`0x${code.toString(16)}${name?` (${name})`:""}`}var deferredChecks=new WeakMap;function deferWebGLErrorCheck(gl,batch){if(typeof batch?.onError!=="function"||typeof batch.label!=="string"){throw new ContractError("webgl-deferred-check","A deferred WebGL error check needs a label and an onError.")}const fence=placeFence(gl);if(fence===null){const code=gl.getError();if(code!==gl.NO_ERROR)reportDeferredFailure(gl,[{...batch,fence:null}],code);return}let state=deferredChecks.get(gl);if(state===void 0){state={batches:[],scheduled:false};deferredChecks.set(gl,state)}state.batches.push({...batch,fence});scheduleDeferredPoll(gl,state)}var frameOwners=new WeakMap;function deferFramebufferCheck(gl,{label,owner,framebuffers,onError}){const frames=frameOwners.get(gl);deferWebGLErrorCheck(gl,{label,owner,readAfter:frames?.frameOnGpu(),onError(error){onError(error);frameOwners.get(gl)?.redraw()},diagnose(){const held=framebuffers();if(held.length===0)return;const draw=gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING);const read=gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);let status=gl.FRAMEBUFFER_COMPLETE;for(let index=0;index<held.length&&status===gl.FRAMEBUFFER_COMPLETE;index++){gl.bindFramebuffer(gl.FRAMEBUFFER,held[index]);status=gl.checkFramebufferStatus(gl.FRAMEBUFFER)}gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,draw);gl.bindFramebuffer(gl.READ_FRAMEBUFFER,read);if(status!==gl.FRAMEBUFFER_COMPLETE){throw Object.assign(new Error(`${label} is incomplete (status 0x${status.toString(16)})`),{code:"gpu-framebuffer-incomplete"})}}})}function cancelDeferredWebGLErrorChecks(gl,owner){const state=deferredChecks.get(gl);if(state===void 0)return;const kept=[];for(const batch of state.batches){if(owner===void 0||batch.owner===owner)deleteFence(gl,batch.fence);else kept.push(batch)}state.batches=kept}function scheduleDeferredPoll(gl,state){if(state.scheduled)return;state.scheduled=true;const poll=()=>pollDeferredChecks(gl,state);onNextFrame(poll)}function pollDeferredChecks(gl,state){state.scheduled=false;if(readDeferredChecks(gl,state))scheduleDeferredPoll(gl,state)}function readDeferredChecks(gl,state){if(state.batches.length===0)return false;if(typeof gl.isContextLost==="function"&&gl.isContextLost()){state.batches=[];return false}if(state.batches.some(batch=>typeof batch.readAfter==="function"&&batch.readAfter()!==true)||frameOwners.get(gl)?.idle()===false){return true}if(!fenceHasPassed(gl,state.batches[0].fence))return true;let passed=1;while(passed<state.batches.length&&fenceHasPassed(gl,state.batches[passed].fence))passed++;const code=gl.getError();if(code===gl.NO_ERROR){for(const batch of state.batches.splice(0,passed))deleteFence(gl,batch.fence)}else{const batches=state.batches;state.batches=[];reportDeferredFailure(gl,batches,code)}return state.batches.length>0}function reportDeferredFailure(gl,batches,code){for(const batch of batches)deleteFence(gl,batch.fence);drainWebGLErrors(gl);const covers=`a deferred check after ${batches.map(batch=>batch.label).join("; ")}`;let culprit=null;let named=null;const notRun=[];for(const batch of batches){if(typeof batch.diagnose!=="function"){notRun.push(batch.label);continue}try{if(batch.diagnose()===false)notRun.push(batch.label)}catch(error){culprit=batch;named=error;break}}if(culprit!==null){const read=named.webglError===code?"":`, which read WebGL error ${describeWebGLError(gl,code)}`;const error=Object.assign(new Error(`${named.message} (found by ${covers}${read}).`,{cause:named}),{code:named.code??"webgl-error"});if(named.name===CONTEXT_LOST_ERROR_NAME)error.name=CONTEXT_LOST_ERROR_NAME;culprit.onError(error);return}const ran=batches.length-notRun.length;const message=`${covers} read WebGL error ${describeWebGLError(gl,code)}`+(notRun.length>0?`; ${notRun.join("; ")} could not be run again (what ${notRun.length===1?"it":"they"} wrote or read is gone)`:"")+(ran>0?`; run again with every call checked, ${ran===batches.length?"none":"none of the others"} raised it`:"");if(notRun.length===0){reportUnattributedWebGLError(`${message}: a call made after them did.`);return}const suspect=batches.find(batch=>notRun.includes(batch.label))??batches[0];suspect.onError(Object.assign(new Error(`${message}.`),{code:"webgl-error"}))}var unattributedWebGLErrorReported=false;var sayUnattributedWebGLError=null;function reportUnattributedWebGLError(message){console.error(`[gl-errors] ${message}`);if(unattributedWebGLErrorReported||sayUnattributedWebGLError===null)return;unattributedWebGLErrorReported=true;try{sayUnattributedWebGLError(`The graphics reported an error that no drawing step it was checked after raised again (${message}). What is drawn may be incomplete; reloading the page clears it.`)}catch(error){console.error("[gl-errors] The WebGL error notice was not delivered:",error)}}var FOG_EXTINCTION_SCALE=.6;var MIN_FOG_SPAN=1e-4;var FOG_GLSL=`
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
`;function fogScale(fogDensity,fogNear,fogFar){const span=Math.max(fogFar-fogNear,MIN_FOG_SPAN);return fogDensity*fogDensity*FOG_EXTINCTION_SCALE*Math.LOG2E/span}function writeFogUniforms(gl,nearLocation,scaleLocation,fogDensity,fogNear,fogFar){if(nearLocation!==null)gl.uniform1f(nearLocation,fogNear);if(scaleLocation!==null){gl.uniform1f(scaleLocation,fogScale(fogDensity,fogNear,fogFar))}}function fogOpacityAt(transmittance){return transmittance*(.1+.9*transmittance)}var CAPABILITY_NAMES=Object.freeze(["BLEND","CULL_FACE","DEPTH_TEST","DITHER","POLYGON_OFFSET_FILL","RASTERIZER_DISCARD","SAMPLE_ALPHA_TO_COVERAGE","SAMPLE_COVERAGE","SCISSOR_TEST","STENCIL_TEST"]);var FORGET=Symbol("forget");var shadows=new WeakMap;function createShadow(gl){const capabilities=new Map;const tracked=new Set;for(const name of CAPABILITY_NAMES){if(Number.isInteger(gl[name]))tracked.add(gl[name])}const known=new Map;const forget=()=>{capabilities.clear();known.clear()};const read=(key,query)=>{if(!known.has(key))known.set(key,query());return known.get(key)};const wrap=(name,record)=>{const original=gl[name];if(typeof original!=="function")return;gl[name]=function shadowedSetter(...args){const result=Reflect.apply(original,gl,args);record(...args);return result}};wrap("enable",capability=>{if(tracked.has(capability))capabilities.set(capability,true)});wrap("disable",capability=>{if(tracked.has(capability))capabilities.set(capability,false)});wrap("activeTexture",unit=>{known.set("activeTexture",unit)});const kept=(key,make)=>{let value=known.get(key);if(value===void 0){value=make();known.set(key,value)}return value};const writeFour=(value,a,b,c,d)=>{value[0]=a;value[1]=b;value[2]=c;value[3]=d};wrap("viewport",(x,y,width,height)=>{writeFour(kept("viewport",()=>new Int32Array(4)),x,y,width,height)});wrap("scissor",(x,y,width,height)=>{writeFour(kept("scissorBox",()=>new Int32Array(4)),x,y,width,height)});wrap("colorMask",(red,green,blue,alpha)=>{writeFour(kept("colorMask",()=>new Array(4)),Boolean(red),Boolean(green),Boolean(blue),Boolean(alpha))});wrap("clearColor",(red,green,blue,alpha)=>{writeFour(kept("clearColor",()=>new Array(4)),Math.fround(red),Math.fround(green),Math.fround(blue),Math.fround(alpha))});const writeBlendFunc=(srcRgb,dstRgb,srcAlpha,dstAlpha)=>{const value=kept("blendFunc",()=>({srcRgb:0,dstRgb:0,srcAlpha:0,dstAlpha:0}));value.srcRgb=srcRgb;value.dstRgb=dstRgb;value.srcAlpha=srcAlpha;value.dstAlpha=dstAlpha};wrap("blendFunc",(source,destination)=>{writeBlendFunc(source,destination,source,destination)});wrap("blendFuncSeparate",writeBlendFunc);const writeBlendEquation=(rgb,alpha)=>{const value=kept("blendEquation",()=>({rgb:0,alpha:0}));value.rgb=rgb;value.alpha=alpha};wrap("blendEquation",mode=>{writeBlendEquation(mode,mode)});wrap("blendEquationSeparate",writeBlendEquation);wrap("depthMask",flag=>{known.set("depthMask",Boolean(flag))});const writeGeneric=(Type,location,x,y,z,w)=>{const key=`generic${location}`;let value=known.get(key);if(!(value instanceof Type)){value=new Type(4);known.set(key,value)}writeFour(value,x,y,z,w)};wrap("vertexAttrib4f",(location,x,y,z,w)=>{writeGeneric(Float32Array,location,x,y,z,w)});wrap("vertexAttribI4i",(location,x,y,z,w)=>{writeGeneric(Int32Array,location,x,y,z,w)});wrap("vertexAttribI4ui",(location,x,y,z,w)=>{writeGeneric(Uint32Array,location,x,y,z,w)});const shadow=Object.freeze({[FORGET]:forget,isEnabled(capability){if(!tracked.has(capability)){throw new RangeError(`The WebGL state shadow does not track capability 0x${Number(capability).toString(16)}.`)}if(!capabilities.has(capability))capabilities.set(capability,gl.isEnabled(capability)===true);return capabilities.get(capability)},get activeTexture(){return read("activeTexture",()=>gl.getParameter(gl.ACTIVE_TEXTURE))},get viewport(){return Int32Array.from(read("viewport",()=>Int32Array.from(gl.getParameter(gl.VIEWPORT))))},get scissorBox(){return Int32Array.from(read("scissorBox",()=>Int32Array.from(gl.getParameter(gl.SCISSOR_BOX))))},get colorMask(){return[...read("colorMask",()=>Array.from(gl.getParameter(gl.COLOR_WRITEMASK),Boolean))]},get clearColor(){return[...read("clearColor",()=>Array.from(gl.getParameter(gl.COLOR_CLEAR_VALUE)))]},get blendFunc(){return{...read("blendFunc",()=>({srcRgb:gl.getParameter(gl.BLEND_SRC_RGB),dstRgb:gl.getParameter(gl.BLEND_DST_RGB),srcAlpha:gl.getParameter(gl.BLEND_SRC_ALPHA),dstAlpha:gl.getParameter(gl.BLEND_DST_ALPHA)}))}},get blendEquation(){return{...read("blendEquation",()=>({rgb:gl.getParameter(gl.BLEND_EQUATION_RGB),alpha:gl.getParameter(gl.BLEND_EQUATION_ALPHA)}))}},get depthMask(){return read("depthMask",()=>gl.getParameter(gl.DEPTH_WRITEMASK)===true)},genericAttribute(location){const value=known.get(`generic${location}`)??Float32Array.of(0,0,0,1);return new value.constructor(value)},limit(name){const value=read(`limit${name}`,()=>gl.getParameter(name));return value instanceof Int32Array?Int32Array.from(value):value}});return shadow}var READ_AT_CREATION=Object.freeze(["MAX_TEXTURE_SIZE","MAX_RENDERBUFFER_SIZE","MAX_ARRAY_TEXTURE_LAYERS","MAX_3D_TEXTURE_SIZE","MAX_VIEWPORT_DIMS"]);function glStateOf(gl){let shadow=shadows.get(gl);if(shadow===void 0){shadow=createShadow(gl);shadows.set(gl,shadow)}return shadow}var LINEAR_TEXEL_GLSL=`
// The texel of item \`index\` in a linear texture (rendering/linear-texture.js):
// shape.x = log2(width), shape.y = rows per layer. (\`layout\` is a GLSL
// keyword, which Firefox's compiler rejects as a name.)
ivec3 linearTexel(int index, ivec2 shape) {
  int row = index >> shape.x;
  int layer = row / shape.y;
  return ivec3(index & ((1 << shape.x) - 1), row - layer * shape.y, layer);
}
`;function floorLog2(value){return 31-Math.clz32(value)}function planLinearTexture(itemCount,maxTextureSize,maxArrayLayers){if(!Number.isSafeInteger(itemCount)||itemCount<0){throw Object.assign(new RangeError(`Linear texture item count must be a non-negative safe integer, not ${itemCount}.`),{code:"linear-texture-item-count"})}if(!Number.isSafeInteger(maxTextureSize)||maxTextureSize<=0){throw Object.assign(new RangeError("Linear texture needs a positive MAX_TEXTURE_SIZE."),{code:"linear-texture-max-size"})}if(!Number.isSafeInteger(maxArrayLayers)||maxArrayLayers<=0){throw Object.assign(new RangeError("Linear texture needs a positive MAX_ARRAY_TEXTURE_LAYERS."),{code:"linear-texture-max-layers"})}const count=Math.max(1,itemCount);const maxShift=floorLog2(maxTextureSize);const neededShift=count<=1?0:floorLog2(count-1)+1;const widthShift=Math.min(maxShift,neededShift);const rows=Math.ceil(count/2**widthShift);const width=rows===1?count:2**widthShift;const layers=Math.ceil(rows/maxTextureSize);if(layers>maxArrayLayers){throw Object.assign(new RangeError(`${formatCountOf(itemCount,"item")} need ${layers} texture layers; this GPU allows ${maxArrayLayers}.`),{code:"linear-texture-layers-exceeded"})}const rowsPerLayer=Math.ceil(rows/layers);if(count>2**31-1){throw Object.assign(new RangeError(`${formatCountOf(itemCount,"item")} exceed the shader's integer index range.`),{code:"linear-texture-index-range"})}return Object.freeze({itemCount,width,widthShift,rowsPerLayer,layers,rows,texels:width*rowsPerLayer*layers})}function planLinearTextureFor(gl,itemCount){const limits=glStateOf(gl);return planLinearTexture(itemCount,limits.limit(gl.MAX_TEXTURE_SIZE),limits.limit(gl.MAX_ARRAY_TEXTURE_LAYERS))}function allocateLinearTexture(gl,internalFormat,plan){const target=gl.TEXTURE_2D_ARRAY;gl.texParameteri(target,gl.TEXTURE_MIN_FILTER,gl.NEAREST);gl.texParameteri(target,gl.TEXTURE_MAG_FILTER,gl.NEAREST);gl.texParameteri(target,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(target,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);gl.texStorage3D(target,1,internalFormat,plan.width,plan.rowsPerLayer,plan.layers)}function writeLinearTextureRows(gl,plan,format,type,data,componentsPerTexel,rowStart=0,rowEnd=plan.rows){const itemCount=plan.itemCount;const width=plan.width;const lastRow=Math.min(rowEnd,Math.ceil(itemCount/width));const fullRows=data.length>=lastRow*width*componentsPerTexel?lastRow:Math.floor(itemCount/width);let bytes=0;let row=Math.max(0,rowStart);while(row<lastRow){const layer=Math.floor(row/plan.rowsPerLayer);const layerEnd=Math.min(lastRow,(layer+1)*plan.rowsPerLayer);const y=row-layer*plan.rowsPerLayer;const fullEnd=Math.min(layerEnd,fullRows);if(row<fullEnd){const begin2=row*width*componentsPerTexel;const end2=fullEnd*width*componentsPerTexel;gl.texSubImage3D(gl.TEXTURE_2D_ARRAY,0,0,y,layer,width,fullEnd-row,1,format,type,data,begin2);bytes+=(end2-begin2)*data.BYTES_PER_ELEMENT;row=fullEnd;continue}const remainder=itemCount-row*width;const begin=row*width*componentsPerTexel;const end=begin+remainder*componentsPerTexel;gl.texSubImage3D(gl.TEXTURE_2D_ARRAY,0,0,y,layer,remainder,1,1,format,type,data,begin);bytes+=(end-begin)*data.BYTES_PER_ELEMENT;row+=1}return bytes}function setLinearLayoutUniform(gl,location,plan){if(location!==null)gl.uniform2i(location,plan.widthShift,plan.rowsPerLayer)}var MEMORY_PAGE_BYTES=65536;var MEMORY_MAX_BYTES=2**32;function makeMemory(pages,{shared=false,wide=false}={}){if(!wide)return new WebAssembly.Memory({initial:pages,maximum:pages,shared});const descriptor={initial:BigInt(pages),maximum:BigInt(pages),shared};try{return new WebAssembly.Memory({...descriptor,address:"i64"})}catch(refused){try{return new WebAssembly.Memory({...descriptor,index:"i64"})}catch{throw refused}}}var wideMemories=null;function wideMemoryAvailable(){if(wideMemories===null){try{wideMemories=typeof makeMemory(1,{wide:true}).grow(0n)==="bigint"}catch{wideMemories=false}}return wideMemories}var ARRAY_PIECE_BYTES=2**24*3*4;var TYPED_ARRAYS=Object.freeze({Int8Array,Uint8Array,Uint8ClampedArray,Int16Array,Uint16Array,Int32Array,Uint32Array,Float32Array,Float64Array,BigInt64Array,BigUint64Array});var memoryBuffers=new WeakSet;function allocateInMemory(ArrayType,length){const bytes=length*ArrayType.BYTES_PER_ELEMENT;if(!Number.isSafeInteger(length)||length<0){throw Object.assign(new RangeError(`A typed array holds a non-negative whole number of elements, not ${length}.`),{code:"array-length"})}const wide=bytes>MEMORY_MAX_BYTES;if(wide&&!wideMemoryAvailable()){throw Object.assign(new RangeError(`${formatCountOf(bytes,"byte")} is more than one 32-bit WebAssembly memory holds (${formatCountOf(MEMORY_MAX_BYTES,"byte")}), and this browser makes no 64-bit one.`),{code:"array-memory-limit"})}const memory=makeMemory(Math.ceil(bytes/MEMORY_PAGE_BYTES),{wide});memoryBuffers.add(memory.buffer);return new ArrayType(memory.buffer,0,length)}function allocateLargeArray(ArrayType,length){try{return new ArrayType(length)}catch(refused){if(!(refused instanceof RangeError)||typeof WebAssembly?.Memory!=="function")throw refused;try{return allocateInMemory(ArrayType,length)}catch{throw refused}}}var allocationListeners=createListenerSet("the allocations of this thread");function typedArrayOf(name){const ArrayType=Object.hasOwn(TYPED_ARRAYS,name)?TYPED_ARRAYS[name]:void 0;if(ArrayType===void 0)throw new ContractError("array-piece-type-name",`'${String(name)}' is not a typed array a piece can hold.`);return ArrayType}var ArrayAssembly=class{constructor(ArrayType,length){if(!Number.isSafeInteger(length)||length<0){throw Object.assign(new RangeError(`An assembled array holds a non-negative whole number of elements, not ${length}.`),{code:"array-length"})}this.ArrayType=ArrayType;this.length=length;this.array=null;this.filled=0;this.ranges=[]}put(offset,values){if(!(values instanceof this.ArrayType)){throw new ContractError("array-piece-type",`A piece of a ${this.ArrayType.name} is one too, not ${values?.constructor?.name}.`)}if(!Number.isSafeInteger(offset)||offset<0||offset+values.length>this.length){throw Object.assign(new RangeError(`A piece at ${offset} of ${formatCountOf(values.length,"element")} lies outside an array of ${formatCountOf(this.length,"element")}.`),{code:"array-piece-outside"})}const end=offset+values.length;if(values.length>0&&this.ranges.some(([from,to])=>offset<to&&end>from)){throw new ContractError("array-piece-overlap",`A piece at ${offset} of ${formatCountOf(values.length,"element")} holds elements another piece already filled.`)}this.ranges.push([offset,end]);if(this.array===null&&offset===0&&values.length===this.length){this.array=values}else{this.array??=allocateLargeArray(this.ArrayType,this.length);this.array.set(values,offset)}this.filled+=values.length}get result(){if(this.filled!==this.length){throw Object.assign(new RangeError(`An array of ${formatCountOf(this.length,"element")} was assembled from ${formatCountOf(this.filled,"element")}.`),{code:"array-incomplete"})}return this.array??new this.ArrayType(0)}};function mapChanged(items,map){let out=null;for(let i=0;i<items.length;i++){const item=items[i];if(item===null||typeof item!=="object")continue;const mapped=map(item);if(mapped!==item){out??=items.slice();out[i]=mapped}}return out??items}function isPlaceholder(value){return value!==null&&typeof value==="object"&&Object.getPrototypeOf(value)===Object.prototype&&Object.keys(value).length===1&&Number.isSafeInteger(value.arrayPieces)}function assembledArrays(value,assemblies,depth=0){if(value===null||typeof value!=="object"||depth>4||ArrayBuffer.isView(value))return value;if(isPlaceholder(value)){const assembly=assemblies.get(value.arrayPieces);if(assembly===void 0)throw Object.assign(new RangeError(`The pieces of array ${value.arrayPieces} never arrived.`),{code:"array-pieces-missing"});assemblies.delete(value.arrayPieces);return assembly.result}if(Array.isArray(value))return mapChanged(value,item=>assembledArrays(item,assemblies,depth+1));if(Object.getPrototypeOf(value)!==Object.prototype)return value;let copy=null;for(const key of Object.keys(value)){const resolved=assembledArrays(value[key],assemblies,depth+1);if(resolved!==value[key]){copy??={...value};setOwnDataProperty(copy,key,resolved)}}return copy??value}var PieceReceiver=class{constructor(){this.assemblies=new Map}receive({array,type,length,offset,values}){let assembly=this.assemblies.get(array);if(assembly===void 0){assembly=new ArrayAssembly(typedArrayOf(type),length);this.assemblies.set(array,assembly)}assembly.put(offset,values)}resolve(value){return assembledArrays(value,this.assemblies)}};var UNPLACED_GPU_POSITION=3e38;var UNPLACED_GLSL=`
// A cell its embedding does not place (rendering/unplaced-positions.js):
// rejected before rasterization.
bool isUnplacedPosition(vec3 position) { return abs(position.x) > 1.0e38; }
`;function positionsForGpu(positions,dimension){return rowsForGpu(positions,dimension,UNPLACED_GPU_POSITION)}function rowsForGpu(rows,width,standIn){if(unplacedCountOf(rows,width)===0)return rows;const out=allocateLargeArray(Float32Array,rows.length);out.set(rows);for(let at=0;at<out.length;at+=width){const x=out[at];if(x!==x)out.fill(standIn,at,at+width)}return out}var POINT_SPRITE_MIN_PX=.5;function pointScaleFor(viewportHeight,fov){return viewportHeight/Math.max(2*Math.tan(fov*.5),1e-6)*.01}function requirePointPixelRatio(pixelRatio,owner){if(!(Number.isFinite(pixelRatio)&&pixelRatio>0)){throw new ContractError("point-pixel-ratio",`${owner} must be a positive pixel ratio (drawn pixels per CSS pixel); received ${String(pixelRatio)}.`)}return pixelRatio}function gpuPointSizeMax(gl){const range=gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE);const max=Array.isArray(range)||ArrayBuffer.isView(range)?Number(range[1]):Number.NaN;return Number.isFinite(max)&&max>0?max:null}function pointSpriteSize(eyeDepth,{pointSize,pointScale,sizeAttenuation,pointSizeMax,pixelRatio}){const perspective=pointSize*pointScale/Math.max(eyeDepth,.001);const mixed=pointSize*pixelRatio*(1-sizeAttenuation)+perspective*sizeAttenuation;return Math.min(Math.max(mixed,POINT_SPRITE_MIN_PX),pointSizeMax)}var POINT_SPRITE_GLSL=`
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
  return clamp(mix(pointSize * u_pointPixelRatio, perspectiveSize, u_sizeAttenuation), ${POINT_SPRITE_MIN_PX.toFixed(1)}, u_pointSizeMax);
}

float pointSpriteSize(float eyeDepth) {
  return pointSpriteSizeOf(u_pointSize, eyeDepth);
}
`;var POINT_RIM_GLSL=`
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
`;function srgbToLinear(channel){return channel<=.04045?channel/12.92:((channel+.055)/1.055)**2.4}function linearToSrgb(light){return light<=.0031308?12.92*light:1.055*light**(1/2.4)-.055}var NO_DEPTH_MAX_DIMENSION=2;var FULL_LIGHTING=Object.freeze({ambient:.5,diffuse:.5});var FULL_AMBIENT_GLSL=FULL_LIGHTING.ambient.toFixed(2);var FULL_DIFFUSE_GLSL=FULL_LIGHTING.diffuse.toFixed(2);var POINT_TINT_GLSL=`// The tint while a highlight is shown (HIGHLIGHT_TINT): every color mixed
// toward u_tint.rgb, the background, by u_tint.a.
uniform vec4 u_tint;`;function tintedChannel(channel,background,share){return Math.round(channel+(background*255-channel)*share)}var HP_VS_FULL=`#version 300 es
precision highp float;

// Two vertex streams: position (float32, 1-3 components; missing axes read as 0)
// and color.rgba (uint8 normalized)
layout(location = 0) in vec3 a_position;
layout(location = 1) in vec4 a_color; // RGBA packed, auto-normalized by WebGL

uniform mat4 u_modelViewMatrix;
uniform mat4 u_projectionMatrix;
${POINT_SPRITE_GLSL}
${FOG_GLSL}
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
// (BENEATH_ALPHA_BYTE, 254); 2 the colored cells (any other byte); 3 the
// cells not read (UNREAD_ALPHA_BYTE, 253). A field with several layers is
// drawn a layer a pass, bottom first (3, 1, 2), so each lies over the one
// before in 2-D blending and wins depth ties in 3-D, at every level of
// detail and culled range.
uniform int u_drawPass;
// The color of a cell not read: the background's, faded toward the grey
// for 0 (rendering/read-cell-layer.js, unreadCellColor). Its own RGB bytes
// are not drawn.
uniform vec3 u_unreadColor;
// The grey of the cells beneath (no value: a gene's 0, a missing value), made
// from the background (rendering/read-cell-layer.js, zeroCellColor). Their
// own RGB bytes are not drawn.
uniform vec3 u_zeroColor;
// How many drawn point diameters behind its place the depth of this draw's
// cells is taken (cellLayerYield, alpha-visibility.js): with depth tested,
// the cells of a lower layer yield to those of an upper one on the same
// surface, so an expressing cell shows among the grey around it in 3-D too,
// while a cell well in front still occludes.
uniform float u_yieldDepth;
${POINT_TINT_GLSL}
${LINEAR_TEXEL_GLSL}
${UNPLACED_GLSL}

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
    // A layer's byte is not an opacity: a pass of layers draws every cell shown.
    alpha = u_drawPass == 0 ? a_color.a : 1.0;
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
  if (u_yieldDepth > 0.0) {
    // One drawn diameter in eye units at this depth (u_pointScale: pixels
    // per world unit at unit depth, over 100), the depth moved back by it.
    float diameter = gl_PointSize * eyeDepth / max(100.0 * u_pointScale, 1e-6);
    vec4 yielded = u_projectionMatrix * vec4(eyePos.xy, eyePos.z - u_yieldDepth * diameter, 1.0);
    gl_Position.z = clamp(yielded.z / yielded.w, -1.0, 1.0) * gl_Position.w;
  }
  // The layer byte, exact: a normalized byte is k / 255.
  int layer = int(a_color.a * 255.0 + 0.5);
  if (alpha < 0.01 || isUnplacedPosition(a_position)
    || (u_drawPass == 1 && layer != 254) || (u_drawPass == 2 && (layer == 254 || layer == 253)) || (u_drawPass == 3 && layer != 253)) {
    gl_PointSize = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }

  v_fogT = fogTransmittance(length(eyePos.xyz));
  v_fogOpacity = fogOpacity(v_fogT);

  // The passes of the lower layers draw them in their own colors (a
  // figure's raster bakes those into the colors and draws in pass 0).
  v_color = mix(u_drawPass == 3 ? u_unreadColor : (u_drawPass == 1 ? u_zeroColor : a_color.rgb), u_tint.rgb, u_tint.a);
  v_alpha = alpha;
  // Sprite radius in pixels, for the antialiased rim of the no-depth fragment
  // shaders (see HP_FS_FULL_NO_DEPTH).
  v_radiusPx = 0.5 * gl_PointSize;
}
`;var HP_FS_FULL=`#version 300 es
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
  vec3 litColor = v_color * (${FULL_AMBIENT_GLSL} + ${FULL_DIFFUSE_GLSL} * NdotL) + vec3(specular * 0.3);
  vec3 shadedColor = mix(v_color, litColor, u_lightingStrength);

  // Fog thins the point toward whatever is behind it (fog-shaders.js).
  fragColor = vec4(shadedColor, v_alpha * v_fogOpacity);
}
`;var HP_FS_FULL_NO_DEPTH=`#version 300 es
precision mediump float;

flat in vec3 v_color;
flat in float v_alpha;
flat in float v_radiusPx;
flat in float v_fogOpacity;

uniform float u_lightingStrength;
uniform vec3 u_lightDir;
uniform vec3 u_halfDir;

out vec4 fragColor;
${POINT_RIM_GLSL}
void main() {
  vec2 coord = spriteCoordAtPixelCentre(v_radiusPx);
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
  vec3 litColor = v_color * (${FULL_AMBIENT_GLSL} + ${FULL_DIFFUSE_GLSL} * NdotL) + vec3(specular * 0.3);
  vec3 shadedColor = mix(v_color, litColor, u_lightingStrength);

  // Fog thins the point toward whatever is behind it (fog-shaders.js).
  fragColor = covered ? vec4(shadedColor, v_alpha * v_fogOpacity * coverage) : vec4(0.0);
}
`;var HP_VS_LIGHT=`#version 300 es
precision highp float;

layout(location = 0) in vec3 a_position;
layout(location = 1) in vec4 a_color; // RGBA packed, auto-normalized by WebGL

uniform mat4 u_modelViewMatrix;
uniform mat4 u_projectionMatrix;
${POINT_SPRITE_GLSL}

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
// (BENEATH_ALPHA_BYTE, 254); 2 the colored cells (any other byte); 3 the
// cells not read (UNREAD_ALPHA_BYTE, 253). A field with several layers is
// drawn a layer a pass, bottom first (3, 1, 2), so each lies over the one
// before in 2-D blending and wins depth ties in 3-D, at every level of
// detail and culled range.
uniform int u_drawPass;
// The color of a cell not read: the background's, faded toward the grey
// for 0 (rendering/read-cell-layer.js, unreadCellColor). Its own RGB bytes
// are not drawn.
uniform vec3 u_unreadColor;
// The grey of the cells beneath (no value: a gene's 0, a missing value), made
// from the background (rendering/read-cell-layer.js, zeroCellColor). Their
// own RGB bytes are not drawn.
uniform vec3 u_zeroColor;
// How many drawn point diameters behind its place the depth of this draw's
// cells is taken (cellLayerYield, alpha-visibility.js): with depth tested,
// the cells of a lower layer yield to those of an upper one on the same
// surface, so an expressing cell shows among the grey around it in 3-D too,
// while a cell well in front still occludes.
uniform float u_yieldDepth;
${POINT_TINT_GLSL}
${LINEAR_TEXEL_GLSL}
${UNPLACED_GLSL}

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
    // A layer's byte is not an opacity: a pass of layers draws every cell shown.
    alpha = u_drawPass == 0 ? a_color.a : 1.0;
  }

  // The same sprite as HP_VS_FULL and HP_VS_HIGHLIGHT (one GLSL function,
  // rendering/point-sprite.js). Shader quality selects shading, never
  // geometry: a higher ceiling here would make "light" and "ultralight" draw
  // larger points than "full" at close range, which is both a different
  // picture and, because point area is quadratic in the size, more fill
  // (measured: 28_decisions_rendering_layers.md).
  gl_PointSize = pointSpriteSize(eyeDepth);

  // Reject invisible points before rasterisation \u2014 see HP_VS_FULL. This shader
  // also backs the ultralight program, whose fragment shader does not discard,
  // so without the clip rejection a hidden point still writes depth and
  // occludes the visible points behind it.
  if (u_yieldDepth > 0.0) {
    // One drawn diameter in eye units at this depth (u_pointScale: pixels
    // per world unit at unit depth, over 100), the depth moved back by it.
    float diameter = gl_PointSize * eyeDepth / max(100.0 * u_pointScale, 1e-6);
    vec4 yielded = u_projectionMatrix * vec4(eyePos.xy, eyePos.z - u_yieldDepth * diameter, 1.0);
    gl_Position.z = clamp(yielded.z / yielded.w, -1.0, 1.0) * gl_Position.w;
  }
  // The layer byte, exact: a normalized byte is k / 255.
  int layer = int(a_color.a * 255.0 + 0.5);
  if (alpha < 0.01 || isUnplacedPosition(a_position)
    || (u_drawPass == 1 && layer != 254) || (u_drawPass == 2 && (layer == 254 || layer == 253)) || (u_drawPass == 3 && layer != 253)) {
    gl_PointSize = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }

  // The passes of the lower layers draw them in their own colors (a
  // figure's raster bakes those into the colors and draws in pass 0).
  v_color = mix(u_drawPass == 3 ? u_unreadColor : (u_drawPass == 1 ? u_zeroColor : a_color.rgb), u_tint.rgb, u_tint.a);
  v_alpha = alpha;
  // Sprite radius in pixels, for the antialiased rim of the no-depth fragment
  // shaders (see HP_FS_FULL_NO_DEPTH).
  v_radiusPx = 0.5 * gl_PointSize;
}
`;var HP_FS_LIGHT=`#version 300 es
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
`;var HP_FS_LIGHT_NO_DEPTH=`#version 300 es
precision mediump float;

flat in vec3 v_color;
flat in float v_alpha;
flat in float v_radiusPx;

out vec4 fragColor;
${POINT_RIM_GLSL}
void main() {
  vec2 coord = spriteCoordAtPixelCentre(v_radiusPx);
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
`;var HP_FS_ULTRALIGHT=`#version 300 es
precision mediump float;

flat in vec3 v_color;
flat in float v_alpha;
flat in float v_radiusPx;

out vec4 fragColor;

void main() {
  fragColor = vec4(v_color, v_alpha);
}
`;var SCULPTED=Object.freeze({skyAmbient:1,groundAmbient:.5,ambientWeight:.25,wrap:.25,diffuseWeight:1,edgeOcclusion:.22,sheenWeight:.45});var GLSL_FLOAT=value=>{const text=String(value);return text.includes(".")||text.includes("e")?text:`${text}.0`};var SCULPTED_SHADING_GLSL=`${POINT_RIM_GLSL}
// Sculpted lighting of one sphere normal, in linear light, before the
// centre normalisation. Mirrors sculptedCenterShade() in JavaScript.
float sculptedShade(vec3 normal, out float sky) {
  sky = normal.y * 0.5 + 0.5;
  float ambient = mix(${GLSL_FLOAT(SCULPTED.groundAmbient)}, ${GLSL_FLOAT(SCULPTED.skyAmbient)}, sky);
  float wrapped = clamp(
    (dot(normal, u_lightDir) + ${GLSL_FLOAT(SCULPTED.wrap)}) * ${GLSL_FLOAT(1/(1+SCULPTED.wrap))},
    0.0,
    1.0
  );
  float occlusion = mix(${GLSL_FLOAT(SCULPTED.edgeOcclusion)}, 1.0, smoothstep(0.0, 0.75, normal.z));
  return (
    ${GLSL_FLOAT(SCULPTED.ambientWeight)} * ambient +
    ${GLSL_FLOAT(SCULPTED.diffuseWeight)} * wrapped * wrapped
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
    + (${GLSL_FLOAT(SCULPTED.sheenWeight)} * gloss) * mix(vec3(1.0), albedo, 0.25);
  vec3 shaded = sqrt(lit);
  return mix(u_fogColor, mix(v_color, shaded, u_lightingStrength), v_fogT);
}
`;var HP_FS_SCULPTED=`#version 300 es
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
${SCULPTED_SHADING_GLSL}
void main() {
  vec2 coord = spriteCoordAtPixelCentre(v_radiusPx);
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
`;var HP_FS_SCULPTED_NO_DEPTH=`#version 300 es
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
${SCULPTED_SHADING_GLSL}
void main() {
  vec2 coord = spriteCoordAtPixelCentre(v_radiusPx);
  float r2 = dot(coord, coord);
  float coverage = discCoverage(r2, v_radiusPx);
  bool covered = v_alpha >= 0.01 && coverage > 0.0;
  fragColor = covered ? vec4(sculptedColor(coord, r2), v_alpha * coverage) : vec4(0.0);
}
`;function sculptedCenterShade(lightDir){const sky=.5;const ambient=SCULPTED.groundAmbient+(SCULPTED.skyAmbient-SCULPTED.groundAmbient)*sky;const wrapped=Math.min(1,Math.max(0,(lightDir[2]+SCULPTED.wrap)/(1+SCULPTED.wrap)));return SCULPTED.ambientWeight*ambient+SCULPTED.diffuseWeight*wrapped*wrapped}function writePointShaderFrame(target,viewMatrix,modelMatrix,lightDir,viewportHeight,fov){const out=target.modelView;const a=viewMatrix;const b=modelMatrix;for(let column=0;column<4;column++){const b0=b[column*4];const b1=b[column*4+1];const b2=b[column*4+2];const b3=b[column*4+3];out[column*4]=a[0]*b0+a[4]*b1+a[8]*b2+a[12]*b3;out[column*4+1]=a[1]*b0+a[5]*b1+a[9]*b2+a[13]*b3;out[column*4+2]=a[2]*b0+a[6]*b1+a[10]*b2+a[14]*b3;out[column*4+3]=a[3]*b0+a[7]*b1+a[11]*b2+a[15]*b3}const hx=lightDir[0];const hy=lightDir[1];const hz=lightDir[2]+1;const length=Math.hypot(hx,hy,hz);const half=target.halfDir;if(length>0){half[0]=hx/length;half[1]=hy/length;half[2]=hz/length}else{half[0]=0;half[1]=0;half[2]=1}target.invCenterShade=1/sculptedCenterShade(lightDir);return pointScaleFor(viewportHeight,fov)}var HIGHLIGHT_STYLES_BY_QUALITY=Object.freeze({full:Object.freeze({scale:1.75,ringWidth:.42,ringStyle:0,animated:true}),sculpted:Object.freeze({scale:1.75,ringWidth:.42,ringStyle:0,animated:false}),light:Object.freeze({scale:1.7,ringWidth:.44,ringStyle:1,animated:false}),ultralight:Object.freeze({scale:1.65,ringWidth:.46,ringStyle:2,animated:false}),ink:Object.freeze({scale:1.7,ringWidth:.44,ringStyle:1,animated:false})});var HIGHLIGHT_COLOR=Object.freeze([.4,.85,1]);var HIGHLIGHT_RING_BLACK=Object.freeze([0,0,0]);var HIGHLIGHT_RING_WHITE=Object.freeze([1,1,1]);function highlightRingColorFor(dotColor){const luminance=.2126*srgbToLinear(dotColor[0])+.7152*srgbToLinear(dotColor[1])+.0722*srgbToLinear(dotColor[2]);return(luminance+.05)**2>=.05*1.05?HIGHLIGHT_RING_BLACK:HIGHLIGHT_RING_WHITE}var HIGHLIGHT_RING_COLOR=highlightRingColorFor(HIGHLIGHT_COLOR);var HIGHLIGHT_RING_INNER_GAP=1.08;var HIGHLIGHT_RING_RATIO=1.65;function highlightRingRadii({scale,ringWidth}){let inner=HIGHLIGHT_RING_INNER_GAP/scale;const tube=(inner*HIGHLIGHT_RING_RATIO-inner)*.5*(.5+ringWidth*.5);let outer=inner+tube*2;if(outer>.95){const bound=.95/outer;inner*=bound;outer*=bound}return{inner:inner*scale,outer:outer*scale}}var HIGHLIGHT_RING_FROM_PX=2;var HIGHLIGHT_RING_WHOLE_PX=4;function highlightRingOpacityAt(dotPx){return Math.min(1,Math.max(0,(dotPx-HIGHLIGHT_RING_FROM_PX)/(HIGHLIGHT_RING_WHOLE_PX-HIGHLIGHT_RING_FROM_PX)))}function highlightGlowAt(timeSeconds){return .5+.5*Math.sin(timeSeconds*4)}var HP_VS_HIGHLIGHT=`#version 300 es
precision highp float;

layout(location = 0) in vec3 a_position;
layout(location = 1) in vec4 a_color; // RGBA packed - we only use alpha for visibility
// The cell's layer, the alpha byte of its own color (rendering/alpha-visibility.js);
// not bound while every cell is read.
layout(location = 2) in float a_cellLayer;

uniform mat4 u_modelViewMatrix;
uniform mat4 u_projectionMatrix;
${POINT_SPRITE_GLSL}
// The point size of a cell not read; u_pointSize is that of the others, larger while some are not.
uniform float u_unreadPointSize;
uniform float u_highlightScale; // How much larger the highlight ring is (e.g., 1.5)
// The GPU's largest point (ALIASED_POINT_SIZE_RANGE[1]), in the pixels drawn into.
uniform float u_gpuPointSizeMax;
// Pixels drawn into for one pixel of the screen: 1 on it, a figure's raster scale.
uniform float u_pixelsPerScreenPixel;

${FOG_GLSL}
${UNPLACED_GLSL}
flat out float v_alpha;
flat out float v_fogOpacity; // The opacity fog leaves this ring (fog-shaders.js)
flat out float v_ringOpacity; // How much of the ring is drawn (highlightRingOpacityAt)

void main() {
  vec4 eyePos = u_modelViewMatrix * vec4(a_position, 1.0);
  gl_Position = u_projectionMatrix * eyePos;

  float eyeDepth = -eyePos.z;

  // The dot's own sprite (rendering/point-sprite.js: the same function as
  // the point shaders), so the ring sits on the dot at every depth.
  bool unread = int(a_cellLayer * 255.0 + 0.5) == ${UNREAD_ALPHA_BYTE};
  float dotSize = pointSpriteSizeOf(unread ? u_unreadPointSize : u_pointSize, eyeDepth);

  // The ring is a constant multiple of the dot, within the GPU's largest
  // point (u_gpuPointSizeMax: asking for more is undefined, not clamped).
  gl_PointSize = clamp(dotSize * u_highlightScale, 1.0, u_gpuPointSizeMax);
  v_ringOpacity = clamp(
    (dotSize / (u_pointPixelRatio * u_pixelsPerScreenPixel) - ${HIGHLIGHT_RING_FROM_PX.toFixed(1)}) / ${(HIGHLIGHT_RING_WHOLE_PX-HIGHLIGHT_RING_FROM_PX).toFixed(1)},
    0.0,
    1.0
  );

  v_fogOpacity = fogOpacity(fogTransmittance(length(eyePos.xyz)));

  // Reject unhighlighted points before rasterisation \u2014 see HP_VS_FULL. Zeroing
  // the size alone does not hide anything: the driver clamps it back to one
  // pixel, so the point is still assembled, rasterised and shaded.
  //
  // Two facts elsewhere make that harmless, and this shader relies on
  // neither. Both producers pack only points at or above MIN_VISIBLE_ALPHA_BYTE
  // \u2014 3/255 = 0.0118, above this 0.01 threshold \u2014 so nothing can reach this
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
`;var HP_FS_HIGHLIGHT=`#version 300 es
precision highp float;

flat in float v_alpha;
flat in float v_fogOpacity; // The opacity fog leaves this ring (HP_VS_HIGHLIGHT)
flat in float v_ringOpacity; // How much of the ring is drawn (HP_VS_HIGHLIGHT)

uniform vec3 u_highlightColor; // The dot (HIGHLIGHT_COLOR)
// The ring around it (highlightRingColorFor(u_highlightColor)): black around
// a light dot, so the pair reads against any coloring.
uniform vec3 u_highlightRingColor;
uniform float u_ringWidth;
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

  if (baseR > 1.0) discard;

  // === CONSTANT MULTIPLIER RING GEOMETRY ===
  // Inner radius = where the dot ends (1/highlightScale) with small gap
  // Outer radius = innerRadius * constant ring ratio
  // This ensures consistent proportions at ALL zoom levels

  // highlightRingRadii() is this geometry for a vector figure.
  const float INNER_GAP = ${HIGHLIGHT_RING_INNER_GAP.toFixed(2)};      // 8% gap between dot edge and ring inner edge
  const float RING_RATIO = ${HIGHLIGHT_RING_RATIO.toFixed(2)};     // Outer radius is 65% larger than inner radius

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
      float ambient = ${FULL_AMBIENT_GLSL};
      float diffuse = ${FULL_DIFFUSE_GLSL} * NdotL;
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
      float ambient = ${FULL_AMBIENT_GLSL};
      float diffuse = ${FULL_DIFFUSE_GLSL} * NdotL;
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
      finalAlpha = withinTube ? (0.95 * v_alpha * v_ringOpacity) : 0.0;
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

  // RING AREA - flat fill in the ring color,
  // no fainter than the torus is drawn: at the size where the ring ends, a
  // GPU's rounding may leave a trace of it.
  float ringAlpha = v_alpha * 0.95 * v_ringOpacity;
  if (baseR <= outerRadius && ringAlpha >= 0.01) {
    fragColor = vec4(u_highlightRingColor, ringAlpha);
    return;
  }

  discard;
}
`;var PLOT_INK=Object.freeze({onLight:"#111111",onDark:"#f3f4f6"});var LIGHT_BACKGROUND_LUMA=.5;function isLightBackground(background){return .2126*background[0]+.7152*background[1]+.0722*background[2]>=LIGHT_BACKGROUND_LUMA}var HEX_COLOR_ANY_FORM=/^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;function bytesOfHex(text){if(typeof text!=="string"||!HEX_COLOR_ANY_FORM.test(text))return null;const digits=text.length===4?[...text.slice(1)].map(digit=>digit+digit).join(""):text.slice(1,7);return[Number.parseInt(digits.slice(0,2),16),Number.parseInt(digits.slice(2,4),16),Number.parseInt(digits.slice(4,6),16)]}function rgb01OfHex(text){const bytes=bytesOfHex(text);return bytes===null?null:[bytes[0]/255,bytes[1]/255,bytes[2]/255]}var CENTROID_OUTLINE_SHARE=.12;var OUTLINE_ON_LIGHT=Object.freeze(rgb01OfHex(PLOT_INK.onLight));var OUTLINE_ON_DARK=Object.freeze(rgb01OfHex(PLOT_INK.onDark));function centroidOutlineColorFor(background){return isLightBackground(background)?OUTLINE_ON_LIGHT:OUTLINE_ON_DARK}var CENTROID_VS=`#version 300 es
precision highp float;

layout(location = 0) in vec3 a_position;
layout(location = 1) in vec4 a_color; // RGBA packed as uint8, auto-normalized by WebGL

uniform mat4 u_mvpMatrix;
uniform mat4 u_viewMatrix;
uniform mat4 u_modelMatrix;
${POINT_SPRITE_GLSL}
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

  // Reject hidden centroids before rasterisation \u2014 see HP_VS_FULL. Zeroing the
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
`;var CENTROID_FS=`#version 300 es
precision highp float;

flat in vec3 v_color;
flat in float v_alpha;
flat in float v_radiusPx;

uniform float u_lightingStrength;
uniform vec3 u_outlineColor; // centroidOutlineColorFor() the pane's background

out vec4 fragColor;
${POINT_RIM_GLSL}
void main() {
  vec2 coord = spriteCoordAtPixelCentre(v_radiusPx);
  float r2 = dot(coord, coord);
  float coverage = discCoverage(r2, v_radiusPx);
  if (v_alpha < 0.01 || coverage <= 0.0) discard;

  // Simple sphere shading
  vec3 normal = vec3(coord.x, -coord.y, sqrt(max(1.0 - r2, 0.0)));
  vec3 lightDir = normalize(vec3(0.5, 0.7, 0.5));
  float NdotL = max(dot(normal, lightDir), 0.0);
  float lighting = ${FULL_LIGHTING.ambient.toFixed(2)} + ${FULL_LIGHTING.diffuse.toFixed(2)} * NdotL;

  const float FILLED = ${(1-CENTROID_OUTLINE_SHARE).toFixed(2)};
  float filled = discCoverage(r2 / (FILLED * FILLED), v_radiusPx * FILLED);
  vec3 flatColor = mix(u_outlineColor, v_color, filled);

  fragColor = vec4(mix(flatColor, v_color * lighting, u_lightingStrength), v_alpha * coverage);
}
`;var LINE_QUAD_GLSL=`
vec2 lineScreenPoint(vec4 clip, vec2 viewportSize) {
  vec2 ndc = clip.xy / clip.w;
  return (ndc * 0.5 + 0.5) * viewportSize;
}

vec2 lineScreenNormal(vec2 screenFrom, vec2 screenTo) {
  vec2 dir = screenTo - screenFrom;
  float len = length(dir);
  return len > 0.001 ? vec2(-dir.y, dir.x) / len : vec2(0.0, 1.0);
}

vec4 lineQuadCorner(vec4 clip, vec2 screenOffset, vec2 viewportSize) {
  vec2 offsetNdc = (screenOffset / viewportSize) * 2.0;
  vec4 corner = clip;
  corner.xy += offsetNdc * clip.w;
  return corner;
}

float lineHalfWidth(float widthCss, float pixelRatio) {
  return max(widthCss * pixelRatio * 0.5, 0.5);
}
`;function drawnLineWidth(widthCss,pixelRatio){return 2*Math.max(widthCss*pixelRatio*.5,.5)}var EDGE_LINE_VS_SOURCE=`#version 300 es
precision highp float;

// The vertex's corner of the edge's quad
// x: -1 = source endpoint, +1 = destination endpoint
// y: -1 = right of the line, +1 = left of it (seen from source to destination)
// Location 0 explicitly: a draw whose attribute 0 is not an enabled array
// makes Firefox on desktop OpenGL emulate one per vertex, at real cost.
layout(location = 0) in vec2 a_quadPos;
// The edge's endpoints (missing axes are 0) and its relative
// strength: its weight divided by the graph's largest, as the reader worker
// computes it (data/connectivity-edges.js).
layout(location = 1) in vec3 a_source;
layout(location = 2) in vec3 a_destination;
layout(location = 3) in float a_strength;

// Transform uniforms
uniform mat4 u_mvpMatrix;
uniform mat4 u_modelViewMatrix;
uniform vec2 u_viewportSize;
// The line's width in CSS pixels, and the drawn pixels a CSS pixel.
uniform float u_lineWidth;
uniform float u_pixelRatio;

// Line opacity, thinned by the shared fog model at each endpoint.
uniform float u_lineAlpha;
${FOG_GLSL}
${UNPLACED_GLSL}
${LINE_QUAD_GLSL}
// The final opacity, linear along the line.
out float v_alpha;

void main() {
  // An edge to or from a cell its embedding does not place is not drawn.
  if (isUnplacedPosition(a_source) || isUnplacedPosition(a_destination)) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    v_alpha = 0.0;
    return;
  }
  // Both endpoints in clip space and on the screen, for a width in pixels at
  // any depth.
  vec4 clipSource = u_mvpMatrix * vec4(a_source, 1.0);
  vec4 clipDestination = u_mvpMatrix * vec4(a_destination, 1.0);
  // The normal of the source-to-destination segment at both ends, so that
  // a_quadPos.y names the same side of the line at each: the corners are then
  // (source, -), (source, +), (destination, -), (destination, +), two
  // triangles that tile the rectangle once (a normal that flips at the
  // destination folds them; developer doc 28, rendering layers).
  vec2 normal = lineScreenNormal(
    lineScreenPoint(clipSource, u_viewportSize),
    lineScreenPoint(clipDestination, u_viewportSize)
  );

  // This vertex's endpoint (a_quadPos.x: -1 = source, +1 = destination),
  // moved perpendicular to the line (a_quadPos.y: -1 = right of it, +1 =
  // left of it, seen from the source toward the destination).
  bool atSource = a_quadPos.x < 0.0;
  vec3 myPos = atSource ? a_source : a_destination;
  float halfWidth = lineHalfWidth(u_lineWidth, u_pixelRatio);
  gl_Position = lineQuadCorner(atSource ? clipSource : clipDestination, normal * a_quadPos.y * halfWidth, u_viewportSize);

  // Fog from this endpoint's distance to the eye
  vec4 eyePos = u_modelViewMatrix * vec4(myPos, 1.0);
  v_alpha = u_lineAlpha * a_strength * fogOpacity(fogTransmittance(length(eyePos.xyz)));
}
`;var EDGE_GATHER_VS_SOURCE=`#version 300 es
precision highp float;
precision highp int;

layout(location = 0) in uint a_sourceCell;
layout(location = 1) in uint a_destinationCell;
layout(location = 2) in uint a_strengthBits;

uniform highp sampler2DArray u_positions;
uniform ivec2 u_positionsShape;
${LINEAR_TEXEL_GLSL}
// The draw record's seven words, for each corner.
flat out uvec4 v_head0;
flat out uvec3 v_tail0;
flat out uvec4 v_head1;
flat out uvec3 v_tail1;
flat out uvec4 v_head2;
flat out uvec3 v_tail2;
flat out uvec4 v_head3;
flat out uvec3 v_tail3;

uvec3 cellPositionBits(uint cell) {
  return floatBitsToUint(texelFetch(u_positions, linearTexel(int(cell), u_positionsShape), 0).xyz);
}

void main() {
  uvec3 source = cellPositionBits(a_sourceCell);
  uvec3 destination = cellPositionBits(a_destinationCell);
  uvec4 head = uvec4(source, destination.x);
  uvec3 tail = uvec3(destination.yz, a_strengthBits);
  v_head0 = head;
  v_tail0 = tail;
  v_head1 = head;
  v_tail1 = tail;
  v_head2 = head;
  v_tail2 = tail;
  v_head3 = head;
  v_tail3 = tail;
  gl_Position = vec4(0.0, 0.0, 0.0, 1.0);
  gl_PointSize = 1.0;
}
`;var EDGE_GATHER_VARYINGS=Object.freeze(["v_head0","v_tail0","v_head1","v_tail1","v_head2","v_tail2","v_head3","v_tail3"]);var EDGE_LINE_FS_SOURCE=`#version 300 es
precision mediump float;

in float v_alpha;

uniform vec3 u_lineColor;

out vec4 fragColor;

void main() {
  fragColor = vec4(u_lineColor, v_alpha);
}
`;var SHADER_QUALITIES=Object.freeze(["full","sculpted","light","ultralight","ink"]);var SHADER_QUALITY_TRAITS=Object.freeze({full:Object.freeze({fog:true,fogAlpha:true,sphere:true,ink:false}),sculpted:Object.freeze({fog:true,fogAlpha:false,sphere:true,ink:false}),light:Object.freeze({fog:false,fogAlpha:false,sphere:false,ink:false}),ultralight:Object.freeze({fog:false,fogAlpha:false,sphere:false,ink:false}),ink:Object.freeze({fog:true,fogAlpha:true,sphere:false,ink:true})});var DESCRIBED_QUALITIES=`${SHADER_QUALITIES.slice(0,-1).map(quality=>`"${quality}"`).join(", ")}, or "${SHADER_QUALITIES.at(-1)}"`;function describeShaderQualities(){return DESCRIBED_QUALITIES}var SUPPORTED_SHADER_QUALITIES=new Set(SHADER_QUALITIES);var REQUIRED_RENDER_SCALAR_KEYS=Object.freeze(["pointSize","sizeAttenuation","viewportHeight","viewportWidth","fov","lightingStrength","fogDensity","cameraDistance","pointSizeMax","pixelRatio"]);var REQUIRED_RENDER_VECTOR_CONTRACTS=Object.freeze([Object.freeze(["mvpMatrix",16]),Object.freeze(["viewMatrix",16]),Object.freeze(["modelMatrix",16]),Object.freeze(["projectionMatrix",16]),Object.freeze(["fogColor",3]),Object.freeze(["lightDir",3]),Object.freeze(["cameraPosition",3])]);var CONNECTIVITY_RECORD_WORDS=3;var VISIBLE_BYTE=Math.ceil(POINT_VISIBILITY_THRESHOLD);if(VISIBLE_BYTE!==1){throw new Error("Connectivity visibility masks need the point threshold between bytes 0 and 1.")}var FIRST_SCAN_CHUNK=1<<14;var RADIX_BITS=12;var RADIX_MASK=(1<<RADIX_BITS)-1;var WRITE_CHUNK_RANKS=1<<20;var CONNECTIVITY_RECORD_BYTES=CONNECTIVITY_RECORD_WORDS*Uint32Array.BYTES_PER_ELEMENT;var CONNECTIVITY_DRAW_FLOATS=7;var CONNECTIVITY_EDGE_CORNERS=4;var DRAW_RECORD_BYTES=CONNECTIVITY_DRAW_FLOATS*Float32Array.BYTES_PER_ELEMENT;var EDGE_INDICES=6;var EDGES_PER_DRAW=Math.floor(65535/CONNECTIVITY_EDGE_CORNERS);var EDGES_AS_VERTICES=128*EDGES_PER_DRAW;var SLICE_CHECK_CELLS=1<<16;function edgeDrawUniformsOf(gl,program){return{mvpMatrix:gl.getUniformLocation(program,"u_mvpMatrix"),modelViewMatrix:gl.getUniformLocation(program,"u_modelViewMatrix"),viewportSize:gl.getUniformLocation(program,"u_viewportSize"),lineWidth:gl.getUniformLocation(program,"u_lineWidth"),pixelRatio:gl.getUniformLocation(program,"u_pixelRatio"),lineColor:gl.getUniformLocation(program,"u_lineColor"),lineAlpha:gl.getUniformLocation(program,"u_lineAlpha"),fogNear:gl.getUniformLocation(program,"u_fogNear"),fogScale:gl.getUniformLocation(program,"u_fogScale")}}function createEdgeQuads(gl){const corners=gl.createBuffer();const indices=gl.createBuffer();if(!corners||!indices){deleteEdgeQuads(gl,{corners,indices});throw new InternalError("gpu-buffer-creation","Connectivity edges could not allocate their quads.")}const cornerValues=new Int16Array(EDGES_PER_DRAW*CONNECTIVITY_EDGE_CORNERS*2);const indexValues=new Uint16Array(EDGES_PER_DRAW*EDGE_INDICES);for(let edge=0;edge<EDGES_PER_DRAW;edge++){const first=edge*CONNECTIVITY_EDGE_CORNERS;cornerValues.set([-1,-1,-1,1,1,-1,1,1],first*2);indexValues.set([first,first+1,first+2,first+2,first+1,first+3],edge*EDGE_INDICES)}gl.bindBuffer(gl.ARRAY_BUFFER,corners);gl.bufferData(gl.ARRAY_BUFFER,cornerValues,gl.STATIC_DRAW);gl.bindBuffer(gl.ARRAY_BUFFER,null);gl.bindVertexArray(null);gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,indices);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,indexValues,gl.STATIC_DRAW);gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,null);return{corners,indices}}function deleteEdgeQuads(gl,{corners,indices}){gl.deleteBuffer(corners);gl.deleteBuffer(indices)}function pointAtDrawRecords(gl,drawBuffer,offset){gl.bindBuffer(gl.ARRAY_BUFFER,drawBuffer);gl.vertexAttribPointer(1,3,gl.FLOAT,false,DRAW_RECORD_BYTES,offset);gl.vertexAttribPointer(2,3,gl.FLOAT,false,DRAW_RECORD_BYTES,offset+12);gl.vertexAttribPointer(3,1,gl.FLOAT,false,DRAW_RECORD_BYTES,offset+24)}function bindEdgeDrawAttributes(gl,quads,drawBuffer){gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,quads.indices);gl.bindBuffer(gl.ARRAY_BUFFER,quads.corners);gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,2,gl.SHORT,false,0,0);for(const location of[1,2,3])gl.enableVertexAttribArray(location);pointAtDrawRecords(gl,drawBuffer,0)}function drawConnectivityEdges(gl,{program,uniforms,vertexArray,drawBuffer,count,recordsPerEdge},frame){if(!(Number.isFinite(frame.pixelRatio)&&frame.pixelRatio>0)){throw Object.assign(new RangeError("Connectivity edges draw at a finite positive pixel ratio (drawn pixels a CSS pixel)."),{code:"render-pixel-ratio"})}gl.useProgram(program);configureStraightAlphaBlending(gl);gl.uniformMatrix4fv(uniforms.mvpMatrix,false,frame.mvpMatrix);gl.uniformMatrix4fv(uniforms.modelViewMatrix,false,frame.modelViewMatrix);gl.uniform2f(uniforms.viewportSize,frame.widthPx,frame.heightPx);gl.uniform1f(uniforms.lineWidth,frame.lineWidth);gl.uniform1f(uniforms.pixelRatio,frame.pixelRatio);gl.uniform3fv(uniforms.lineColor,frame.lineColor);gl.uniform1f(uniforms.lineAlpha,frame.lineAlpha);writeFogUniforms(gl,uniforms.fogNear,uniforms.fogScale,frame.fogDensity,frame.fogNear,frame.fogFar);gl.bindVertexArray(vertexArray);const asInstances=recordsPerEdge===1;for(const location of[1,2,3])gl.vertexAttribDivisor(location,asInstances?1:0);if(asInstances){pointAtDrawRecords(gl,drawBuffer,0);gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,CONNECTIVITY_EDGE_CORNERS,count)}else{for(let first=0;first<count;first+=EDGES_PER_DRAW){pointAtDrawRecords(gl,drawBuffer,first*CONNECTIVITY_EDGE_CORNERS*DRAW_RECORD_BYTES);gl.drawElements(gl.TRIANGLES,Math.min(EDGES_PER_DRAW,count-first)*EDGE_INDICES,gl.UNSIGNED_SHORT,0)}}gl.bindBuffer(gl.ARRAY_BUFFER,null);gl.bindVertexArray(null)}var CELL_LAYER_GLSL=`
// A cell's layer, by its color's alpha byte (rendering/alpha-visibility.js).
const int BENEATH_LAYER = ${BENEATH_ALPHA_BYTE};
const int UNREAD_LAYER = ${UNREAD_ALPHA_BYTE};

int cellLayerOf(vec4 color) {
  return int(color.a * 255.0 + 0.5);
}
`;var TYPICAL_INK=.85;var INK_BLOCK_CSS_PX=8;function inkBlockTexels(pixelRatio){return Math.max(1,Math.round(INK_BLOCK_CSS_PX*requirePointPixelRatio(pixelRatio,"The density ink's pixel ratio")))}var INK_MIXES=Object.freeze({colors:0,values:1});var glslFloat=value=>Number.isInteger(value)?value.toFixed(1):String(value);var LINEAR_LIGHT_GLSL=`
const int INK_MIX_COLORS = ${INK_MIXES.colors};
const int INK_MIX_VALUES = ${INK_MIXES.values};

vec3 linearOf(vec3 displayRgb) {
  return mix(displayRgb / 12.92, pow((displayRgb + 0.055) / 1.055, vec3(2.4)), step(0.04045, displayRgb));
}

vec3 displayOf(vec3 linearRgb) {
  vec3 c = clamp(linearRgb, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
`;var INK_VS=`#version 300 es
precision highp float;

layout(location = 0) in vec3 a_position;
layout(location = 1) in vec4 a_color; // RGBA8; the alpha byte names the layer

uniform mat4 u_modelViewMatrix;
uniform mat4 u_projectionMatrix;
${POINT_SPRITE_GLSL}
${FOG_GLSL}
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
${LINEAR_TEXEL_GLSL}
${UNPLACED_GLSL}
${CELL_LAYER_GLSL}
${LINEAR_LIGHT_GLSL}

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
`;var INK_FS=`#version 300 es
precision highp float;

flat in vec3 v_sample;
flat in float v_deposit;
flat in float v_layer;
flat in float v_radiusPx;

layout(location = 0) out vec4 o_coloured;
layout(location = 1) out vec4 o_lower;
${POINT_RIM_GLSL}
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
`;var INK_BLOCK_FS=`#version 300 es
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
`;var INK_RESOLVE_FS=`#version 300 es
precision highp float;
precision highp sampler2D;

uniform sampler2D u_coloured;
uniform sampler2D u_lower;
// 1\xD71: (sum of S, sum of S ln(S/n)) over the pane's blocks.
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
${LINEAR_LIGHT_GLSL}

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
    ? u_strength * ${glslFloat(-Math.log(1-TYPICAL_INK))} / exp(typical.g / typical.r)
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
`;var REQUIRED=Object.freeze([Object.freeze({extension:"EXT_color_buffer_float",reason:"color-buffer-float"}),Object.freeze({extension:"EXT_float_blend",reason:"float-blend"})]);function missingFloatAccumulation(gl){if(!gl||typeof gl.getExtension!=="function"){throw new TypeError("Float accumulation is checked on a WebGL2 context.")}for(const required of REQUIRED){if(gl.getExtension(required.extension)===null){return required}}return null}var FULL_PANE_VS=`#version 300 es
layout(location = 0) in vec2 a_position;
void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`;var CORNERS=Object.freeze([-1,-1,3,-1,-1,3]);var FullPaneTriangle=class{constructor(gl){this.gl=gl;this.deleted=false;const previousVertexArray=gl.getParameter(gl.VERTEX_ARRAY_BINDING);const previousBuffer=gl.getParameter(gl.ARRAY_BUFFER_BINDING);this.buffer=gl.createBuffer();this.vertexArray=gl.createVertexArray();try{if(this.buffer===null||this.vertexArray===null){throw new Error("The full-pane triangle could not be allocated.")}gl.bindVertexArray(this.vertexArray);gl.bindBuffer(gl.ARRAY_BUFFER,this.buffer);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(CORNERS),gl.STATIC_DRAW);gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0)}catch(error){this.delete();throw error}finally{gl.bindVertexArray(previousVertexArray);gl.bindBuffer(gl.ARRAY_BUFFER,previousBuffer)}}draw(){const gl=this.gl;gl.bindVertexArray(this.vertexArray);gl.drawArrays(gl.TRIANGLES,0,CORNERS.length/2)}isLive(){const gl=this.gl;return!this.deleted&&gl.isBuffer(this.buffer)&&gl.isVertexArray(this.vertexArray)}delete(){const gl=this.gl;if(this.vertexArray!==null)gl.deleteVertexArray(this.vertexArray);if(this.buffer!==null)gl.deleteBuffer(this.buffer);this.vertexArray=null;this.buffer=null;this.deleted=true}};var DENSITY_TEXTURE_UNITS=4;function captureTextureBindings(gl){const activeTexture=glStateOf(gl).activeTexture;const units=[];for(let unit=0;unit<DENSITY_TEXTURE_UNITS;unit++)units.push(gl.TEXTURE0+unit);if(!units.includes(activeTexture))units.push(activeTexture);const bindings=[];for(const unit of units){gl.activeTexture(unit);bindings.push({unit,sampler:gl.getParameter(gl.SAMPLER_BINDING),texture2D:gl.getParameter(gl.TEXTURE_BINDING_2D),texture3D:gl.getParameter(gl.TEXTURE_BINDING_3D)})}gl.activeTexture(activeTexture);return{activeTexture,bindings}}function capturePipelineState(gl){const textures=captureTextureBindings(gl);const shadow=glStateOf(gl);const blendFunc=shadow.blendFunc;const blendEquation=shadow.blendEquation;return{activeTexture:textures.activeTexture,arrayBuffer:gl.getParameter(gl.ARRAY_BUFFER_BINDING),blend:shadow.isEnabled(gl.BLEND),blendDstAlpha:blendFunc.dstAlpha,blendDstRgb:blendFunc.dstRgb,blendEquationAlpha:blendEquation.alpha,blendEquationRgb:blendEquation.rgb,blendSrcAlpha:blendFunc.srcAlpha,blendSrcRgb:blendFunc.srcRgb,clearColor:shadow.clearColor,colorMask:shadow.colorMask,cullFace:shadow.isEnabled(gl.CULL_FACE),depthTest:shadow.isEnabled(gl.DEPTH_TEST),dither:shadow.isEnabled(gl.DITHER),drawFramebuffer:gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING),program:gl.getParameter(gl.CURRENT_PROGRAM),rasterizerDiscard:shadow.isEnabled(gl.RASTERIZER_DISCARD),readFramebuffer:gl.getParameter(gl.READ_FRAMEBUFFER_BINDING),scissorBox:Array.from(shadow.scissorBox),scissorTest:shadow.isEnabled(gl.SCISSOR_TEST),stencilTest:shadow.isEnabled(gl.STENCIL_TEST),textureBindings:textures.bindings,vertexArray:gl.getParameter(gl.VERTEX_ARRAY_BINDING),viewport:Array.from(shadow.viewport)}}function restoreCapability(gl,capability,enabled){if(enabled)gl.enable(capability);else gl.disable(capability)}function restorePipelineState(gl,state){gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,state.drawFramebuffer);gl.bindFramebuffer(gl.READ_FRAMEBUFFER,state.readFramebuffer);const[x,y,width,height]=state.viewport;gl.viewport(x,y,width,height);const[scissorX,scissorY,scissorWidth,scissorHeight]=state.scissorBox;gl.scissor(scissorX,scissorY,scissorWidth,scissorHeight);const[red,green,blue,alpha]=state.clearColor;gl.clearColor(red,green,blue,alpha);const[maskRed,maskGreen,maskBlue,maskAlpha]=state.colorMask;gl.colorMask(maskRed,maskGreen,maskBlue,maskAlpha);gl.blendFuncSeparate(state.blendSrcRgb,state.blendDstRgb,state.blendSrcAlpha,state.blendDstAlpha);gl.blendEquationSeparate(state.blendEquationRgb,state.blendEquationAlpha);restoreCapability(gl,gl.BLEND,state.blend);restoreCapability(gl,gl.CULL_FACE,state.cullFace);restoreCapability(gl,gl.DEPTH_TEST,state.depthTest);restoreCapability(gl,gl.DITHER,state.dither);restoreCapability(gl,gl.RASTERIZER_DISCARD,state.rasterizerDiscard);restoreCapability(gl,gl.SCISSOR_TEST,state.scissorTest);restoreCapability(gl,gl.STENCIL_TEST,state.stencilTest);gl.useProgram(state.program);gl.bindVertexArray(state.vertexArray);gl.bindBuffer(gl.ARRAY_BUFFER,state.arrayBuffer);for(const binding of state.textureBindings){gl.activeTexture(binding.unit);gl.bindTexture(gl.TEXTURE_2D,restorableTexture(binding.texture2D));gl.bindTexture(gl.TEXTURE_3D,restorableTexture(binding.texture3D));gl.bindSampler(binding.unit-gl.TEXTURE0,binding.sampler)}gl.activeTexture(state.activeTexture)}var REDUCTION_FOLD=4;var COMBINE=Object.freeze({max:"max(result, value)",sum:"result + value"});var LEVEL_FORMATS=Object.freeze({R32F:4,RG32F:8});function reductionFoldSource(op){return`#version 300 es
precision highp float;
precision highp sampler2D;

// The level below and the part of it in use (a level is allocated for the
// largest input, and a smaller one uses its lower-left corner).
uniform sampler2D u_input;
uniform ivec2 u_inputSize;

out vec4 o_folded;

void main() {
  ivec2 base = ivec2(gl_FragCoord.xy) * ${REDUCTION_FOLD};
  vec4 result = vec4(0.0);
  for (int y = 0; y < ${REDUCTION_FOLD}; y++) {
    for (int x = 0; x < ${REDUCTION_FOLD}; x++) {
      ivec2 at = base + ivec2(x, y);
      if (all(lessThan(at, u_inputSize))) {
        vec4 value = texelFetch(u_input, at, 0);
        result = ${COMBINE[op]};
      }
    }
  }
  o_folded = result;
}
`}function levelSizes(width,height){const sizes=[];let levelWidth=width;let levelHeight=height;while(levelWidth>1||levelHeight>1){levelWidth=Math.ceil(levelWidth/REDUCTION_FOLD);levelHeight=Math.ceil(levelHeight/REDUCTION_FOLD);sizes.push({width:levelWidth,height:levelHeight})}return sizes}function reductionLevelsBytes(width,height,format){if(!Number.isInteger(width)||width<1||!Number.isInteger(height)||height<1){throw new RangeError(`A reduction's input is a whole number of texels each way, not ${width}\xD7${height}.`)}if(!Object.hasOwn(LEVEL_FORMATS,format)){throw new RangeError(`A reduction keeps ${Object.keys(LEVEL_FORMATS).join(" or ")}, not ${format}.`)}let bytes=0;for(const size of levelSizes(width,height))bytes+=size.width*size.height*LEVEL_FORMATS[format];return bytes}var ReductionLevels=class{constructor(gl,width,height,format){const bytes=reductionLevelsBytes(width,height,format);this.gl=gl;this.deleted=false;this.width=width;this.height=height;this.levels=[];this.bytes=0;const previousTexture=gl.getParameter(gl.TEXTURE_BINDING_2D);const previousFramebuffer=gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING);try{for(const size of levelSizes(width,height)){const texture=gl.createTexture();const framebuffer=gl.createFramebuffer();if(texture===null||framebuffer===null){if(texture!==null)deleteTextureTracked(gl,texture);if(framebuffer!==null)gl.deleteFramebuffer(framebuffer);throw new Error("A reduction level could not be allocated.")}this.levels.push({...size,texture,framebuffer});gl.bindTexture(gl.TEXTURE_2D,texture);gl.texStorage2D(gl.TEXTURE_2D,1,gl[format],size.width,size.height);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,framebuffer);gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,texture,0)}this.bytes=bytes}catch(error){this.delete();throw error}finally{gl.bindTexture(gl.TEXTURE_2D,previousTexture);gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,previousFramebuffer)}}framebuffers(){return this.levels.map(level=>level.framebuffer)}delete(){const gl=this.gl;for(const level of this.levels){gl.deleteFramebuffer(level.framebuffer);deleteTextureTracked(gl,level.texture)}this.levels=[];this.bytes=0;this.deleted=true}};var ReductionChain=class{constructor(gl,op,fullPane){if(!Object.hasOwn(COMBINE,op)){throw new RangeError(`A reduction combines by ${Object.keys(COMBINE).join(" or ")}, not ${op}.`)}this.gl=gl;this.deleted=false;this.fullPane=fullPane;this.program=createProgram(gl,FULL_PANE_VS,reductionFoldSource(op));const input=gl.getUniformLocation(this.program,"u_input");const inputSize=gl.getUniformLocation(this.program,"u_inputSize");if(input===null||inputSize===null){this.delete();throw new Error("The reduction program lacks its input uniforms.")}this.uniforms={input,inputSize}}reduce(levels,input,width,height){if(width>levels.width||height>levels.height||width<1||height<1){throw new RangeError(`A reduction for ${levels.width}\xD7${levels.height} cannot fold ${width}\xD7${height}.`)}const gl=this.gl;gl.useProgram(this.program);gl.uniform1i(this.uniforms.input,0);gl.activeTexture(gl.TEXTURE0);let source=input;let sourceWidth=width;let sourceHeight=height;for(const level of levels.levels){if(sourceWidth===1&&sourceHeight===1)break;const nextWidth=Math.ceil(sourceWidth/REDUCTION_FOLD);const nextHeight=Math.ceil(sourceHeight/REDUCTION_FOLD);gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,level.framebuffer);gl.viewport(0,0,nextWidth,nextHeight);gl.bindTexture(gl.TEXTURE_2D,source);gl.uniform2i(this.uniforms.inputSize,sourceWidth,sourceHeight);this.fullPane.draw();source=level.texture;sourceWidth=nextWidth;sourceHeight=nextHeight}return source}isLive(){return!this.deleted&&this.gl.isProgram(this.program)}delete(){deleteProgramReleasingUse(this.gl,this.program);this.program=null;this.deleted=true}};var TARGET_BYTES_PER_TEXEL=16+8;var BLOCK_BYTES_PER_TEXEL=8;function inkTargetBytes(width,height,pixelRatio){if(!Number.isInteger(width)||width<1||!Number.isInteger(height)||height<1){throw new RangeError(`The ink's targets are a whole number of pixels each way, not ${width}\xD7${height}.`)}const block=inkBlockTexels(pixelRatio);const blockWidth=Math.ceil(width/block);const blockHeight=Math.ceil(height/block);return width*height*TARGET_BYTES_PER_TEXEL+blockWidth*blockHeight*BLOCK_BYTES_PER_TEXEL+reductionLevelsBytes(blockWidth,blockHeight,"RG32F")}var STOP_BYTES=16;var COLOR_MAP_UNIT=3;function requireRgb(rgb,label){if(rgb===null||typeof rgb!=="object"||rgb.length!==3){throw new TypeError(`The ink's ${label} is three channels from 0 to 1.`)}for(let channel=0;channel<3;channel++){if(!(rgb[channel]>=0&&rgb[channel]<=1)){throw new RangeError(`The ink's ${label} channel ${channel} is from 0 to 1, not ${rgb[channel]}.`)}}return rgb}function requireUniforms(gl,program,names){const locations={};for(const name of names){const location=gl.getUniformLocation(program,name);if(location===null)throw new Error(`The ink program lacks its uniform ${name}.`);locations[name]=location}return locations}function floatTexture(gl,internalFormat,width,height){const texture=gl.createTexture();if(texture===null)throw new Error("An ink target could not be allocated.");gl.bindTexture(gl.TEXTURE_2D,texture);gl.texStorage2D(gl.TEXTURE_2D,1,internalFormat,width,height);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);return texture}var InkPass=class{constructor(gl){const missing=missingFloatAccumulation(gl);if(missing!==null){throw new Error(`The density ink needs the WebGL2 extension ${missing.extension}.`)}this.gl=gl;this.deleted=false;this._targets=null;this._outside=null;this._blockProgram=null;this._resolveProgram=null;this._fullPane=null;this._sums=null;this._colorMap=null;this._colorMapStops=new Float32Array(0);try{this._blockProgram=createProgram(gl,FULL_PANE_VS,INK_BLOCK_FS);this._blockUniforms=requireUniforms(gl,this._blockProgram,["u_coloured","u_lower","u_region","u_readShare","u_blockTexels"]);this._resolveProgram=createProgram(gl,FULL_PANE_VS,INK_RESOLVE_FS);this._resolveUniforms=requireUniforms(gl,this._resolveProgram,["u_coloured","u_lower","u_typical","u_strength","u_zeroColor","u_unreadColor","u_neutral","u_neutralInk","u_tint","u_inkMix","u_colorMap"]);this._fullPane=new FullPaneTriangle(gl);this._sums=new ReductionChain(gl,"sum",this._fullPane)}catch(error){this.delete();throw error}}get bytes(){const targets=this._targets;const colorMap=this._colorMapStops.length/4*STOP_BYTES;return targets===null?colorMap:inkTargetBytes(targets.width,targets.height,targets.pixelRatio)+colorMap}_colorMapFor(stops){const gl=this.gl;if(stops===null||typeof stops!=="object"||!(stops.length>=2)){throw new TypeError("The ink's colour map is at least two stops.")}let same=this._colorMap!==null&&this._colorMapStops.length===stops.length*4;for(let stop=0;stop<stops.length;stop++){requireRgb(stops[stop],`colour map stop ${stop}`);for(let channel=0;channel<3&&same;channel++){same=this._colorMapStops[stop*4+channel]===Math.fround(stops[stop][channel])}}if(same){gl.bindTexture(gl.TEXTURE_2D,this._colorMap);return this._colorMap}const flat=new Float32Array(stops.length*4);for(let stop=0;stop<stops.length;stop++){flat.set([stops[stop][0],stops[stop][1],stops[stop][2],1],stop*4)}if(this._colorMap!==null)deleteTextureTracked(gl,this._colorMap);this._colorMap=floatTexture(gl,gl.RGBA32F,stops.length,1);gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,stops.length,1,gl.RGBA,gl.FLOAT,flat);this._colorMapStops=flat;return this._colorMap}resize(width,height,pixelRatio){if(!Number.isInteger(width)||width<1||!Number.isInteger(height)||height<1){throw new RangeError(`The ink's targets are a whole number of pixels each way, not ${width}\xD7${height}.`)}if(this._outside!==null)throw new Error("The ink cannot be resized between begin() and end().");const block=inkBlockTexels(pixelRatio);const held=this._targets;if(held!==null&&held.width===width&&held.height===height&&held.pixelRatio===pixelRatio)return;this._deleteTargets();const gl=this.gl;const previousTexture=gl.getParameter(gl.TEXTURE_BINDING_2D);const previousFramebuffer=gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING);const made={width,height,pixelRatio};try{made.coloured=floatTexture(gl,gl.RGBA32F,width,height);made.lower=floatTexture(gl,gl.RG32F,width,height);made.accumulation=this._framebuffer([made.coloured,made.lower]);const blockWidth=Math.ceil(width/block);const blockHeight=Math.ceil(height/block);made.blocks=floatTexture(gl,gl.RG32F,blockWidth,blockHeight);made.blockFramebuffer=this._framebuffer([made.blocks]);made.levels=new ReductionLevels(gl,blockWidth,blockHeight,"RG32F");this._targets=made}catch(error){this._targets=made;this._deleteTargets();throw error}finally{gl.bindTexture(gl.TEXTURE_2D,previousTexture);gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,previousFramebuffer)}}_framebuffer(textures){const gl=this.gl;const framebuffer=gl.createFramebuffer();if(framebuffer===null)throw new Error("An ink framebuffer could not be allocated.");gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,framebuffer);const attachments=textures.map((texture,index)=>{gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER,gl.COLOR_ATTACHMENT0+index,gl.TEXTURE_2D,texture,0);return gl.COLOR_ATTACHMENT0+index});gl.drawBuffers(attachments);return framebuffer}framebuffers(){const targets=this._targets;if(targets===null)return[];return[targets.accumulation,targets.blockFramebuffer,...targets.levels.framebuffers()]}releaseTargets(){if(this._outside!==null)throw new Error("The ink cannot let its targets go between begin() and end().");this._deleteTargets()}begin(){const targets=this._targets;if(targets===null)throw new Error("The ink has no targets: resize() comes first.");if(this._outside!==null)throw new Error("The ink began a pane twice without end().");const gl=this.gl;const outside=capturePipelineState(gl);const[x,y,width,height]=outside.viewport;if(x<0||y<0||width<1||height<1||x+width>targets.width||y+height>targets.height){throw new RangeError(`The pane ${width}\xD7${height} at ${x},${y} lies outside the ink's ${targets.width}\xD7${targets.height} targets.`)}this._outside=outside;gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,targets.accumulation);gl.enable(gl.SCISSOR_TEST);gl.scissor(x,y,width,height);gl.colorMask(true,true,true,true);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);gl.disable(gl.DEPTH_TEST);gl.enable(gl.BLEND);gl.blendEquation(gl.FUNC_ADD);gl.blendFunc(gl.ONE,gl.ONE)}end({strength,readShare,zeroColor,unreadColor,neutralInk,mix,colorMap,tint}){const outside=this._outside;const targets=this._targets;if(outside===null||targets===null)throw new Error("The ink ended a pane it did not begin.");if(!(Number.isFinite(strength)&&strength>0)){throw new RangeError(`The ink's strength is a finite number above 0, not ${strength}.`)}if(!(readShare>=0&&readShare<=1)){throw new RangeError(`The ink's read share is from 0 to 1, not ${readShare}.`)}requireRgb(zeroColor,"grey for 0");requireRgb(unreadColor,"colour of cells not read");if(neutralInk!==null)requireRgb(neutralInk,"neutral ink");if(tint===null||typeof tint!=="object"||tint.length!==4||!(tint[0]>=0&&tint[0]<=1&&tint[1]>=0&&tint[1]<=1&&tint[2]>=0&&tint[2]<=1&&tint[3]>=0&&tint[3]<=1)){throw new ContractError("ink-tint","The ink's tint is the background's three channels and a share, each from 0 to 1.")}if(!Object.hasOwn(INK_MIXES,mix)){throw new RangeError(`The ink mixes ${Object.keys(INK_MIXES).join(" or ")}, not ${mix}.`)}if(mix==="values"!==(colorMap!==null)){throw new TypeError("The ink's mix of values reads a colour map, and only it does.")}const gl=this.gl;const fullPane=this._fullPane;const[x,y,width,height]=outside.viewport;try{for(const capability of[gl.BLEND,gl.SCISSOR_TEST,gl.DEPTH_TEST,gl.CULL_FACE,gl.STENCIL_TEST,gl.RASTERIZER_DISCARD]){gl.disable(capability)}gl.colorMask(true,true,true,true);for(let unit=0;unit<=COLOR_MAP_UNIT;unit++)gl.bindSampler(unit,null);const blockTexels=inkBlockTexels(targets.pixelRatio);const blockWidth=Math.ceil(width/blockTexels);const blockHeight=Math.ceil(height/blockTexels);gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,targets.blockFramebuffer);gl.viewport(0,0,blockWidth,blockHeight);gl.useProgram(this._blockProgram);const block=this._blockUniforms;gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,targets.coloured);gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,targets.lower);gl.uniform1i(block.u_coloured,0);gl.uniform1i(block.u_lower,1);gl.uniform4i(block.u_region,x,y,width,height);gl.uniform1f(block.u_readShare,readShare);gl.uniform1i(block.u_blockTexels,blockTexels);fullPane.draw();const typical=this._sums.reduce(targets.levels,targets.blocks,blockWidth,blockHeight);gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,outside.drawFramebuffer);gl.viewport(x,y,width,height);gl.useProgram(this._resolveProgram);const uniforms=this._resolveUniforms;gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,targets.coloured);gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,targets.lower);gl.activeTexture(gl.TEXTURE2);gl.bindTexture(gl.TEXTURE_2D,typical);gl.activeTexture(gl.TEXTURE0+COLOR_MAP_UNIT);if(colorMap===null)gl.bindTexture(gl.TEXTURE_2D,null);else this._colorMapFor(colorMap);gl.uniform1i(uniforms.u_coloured,0);gl.uniform1i(uniforms.u_lower,1);gl.uniform1i(uniforms.u_typical,2);gl.uniform1i(uniforms.u_colorMap,COLOR_MAP_UNIT);gl.uniform1i(uniforms.u_inkMix,INK_MIXES[mix]);gl.uniform1f(uniforms.u_strength,strength);gl.uniform3f(uniforms.u_zeroColor,zeroColor[0],zeroColor[1],zeroColor[2]);gl.uniform3f(uniforms.u_unreadColor,unreadColor[0],unreadColor[1],unreadColor[2]);gl.uniform1i(uniforms.u_neutral,neutralInk===null?0:1);const neutral=neutralInk??zeroColor;gl.uniform3f(uniforms.u_neutralInk,neutral[0],neutral[1],neutral[2]);gl.uniform4f(uniforms.u_tint,tint[0],tint[1],tint[2],tint[3]);gl.enable(gl.BLEND);gl.blendEquation(gl.FUNC_ADD);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);fullPane.draw()}finally{this._outside=null;restorePipelineState(gl,outside)}}cancel(){const outside=this._outside;if(outside===null)return;this._outside=null;restorePipelineState(this.gl,outside)}isLive(){const gl=this.gl;return!this.deleted&&gl.isProgram(this._resolveProgram)&&gl.isProgram(this._blockProgram)&&this._sums.isLive()&&this._fullPane.isLive()}_deleteTargets(){const targets=this._targets;if(targets===null)return;const gl=this.gl;targets.levels?.delete();for(const framebuffer of[targets.accumulation,targets.blockFramebuffer]){if(framebuffer)gl.deleteFramebuffer(framebuffer)}for(const texture of[targets.coloured,targets.lower,targets.blocks]){if(texture)deleteTextureTracked(gl,texture)}this._targets=null}delete(){const gl=this.gl;this._deleteTargets();this._sums?.delete();this._fullPane?.delete();if(this._colorMap!==null)deleteTextureTracked(gl,this._colorMap);this._colorMap=null;this._colorMapStops=new Float32Array(0);deleteProgramReleasingUse(gl,this._blockProgram);deleteProgramReleasingUse(gl,this._resolveProgram);this._sums=null;this._fullPane=null;this._blockProgram=null;this._resolveProgram=null;this.deleted=true}};function requirePositive2(value,label){if(!(Number.isFinite(value)&&value>0)){throw new RangeError(`The ink's ${label} is a finite number above 0, not ${value}.`)}return value}function inkPassWeights({cells,drawn,sizeMultiplier,readCells,readDrawn,readSizeMultiplier}){if(!Number.isSafeInteger(cells)||cells<1){throw new RangeError(`The ink weighs a view of one cell or more, not ${cells}.`)}if(!Number.isSafeInteger(drawn)||drawn<1||drawn>cells){throw new RangeError(`A level draws from 1 point to ${formatCountOf(cells,"point")}, not ${drawn}.`)}if(!Number.isSafeInteger(readCells)||readCells<0||readCells>cells){throw new RangeError(`The cells read are from 0 to ${cells}, not ${readCells}.`)}requirePositive2(sizeMultiplier,"level size");const lower=cells/drawn/(sizeMultiplier*sizeMultiplier);if(readCells===cells||readCells===0){return{lower,read:lower,readShare:readCells/cells}}requirePositive2(readDrawn,"count of read cells drawn");requirePositive2(readSizeMultiplier,"read cells' size");return{lower,read:cells/readDrawn/(readSizeMultiplier*readSizeMultiplier),readShare:readCells/cells}}var CATEGORICAL_INK_COLORING=Object.freeze({field:"categorical"});var NEUTRAL_INK_COLORING=Object.freeze({field:"none"});function requireInkMix(mix){if(typeof mix!=="string"||!Object.hasOwn(INK_MIXES,mix)){throw new RangeError(`The ink mixes ${Object.keys(INK_MIXES).map(name=>`"${name}"`).join(" or ")}, not ${String(mix)}.`)}return mix}function requireInkStrength(strength){if(typeof strength!=="number"||!(Number.isFinite(strength)&&strength>0)){throw new RangeError(`The ink's strength is a finite number above 0, not ${String(strength)}.`)}return strength}var INK_POINT_UNITS=Object.freeze({alpha:4,slots:5,values:6});var READ_CELLS_COVERED_FRACTION=.4;var READ_CELLS_COVERAGE=4/Math.PI*Math.log(1/(1-READ_CELLS_COVERED_FRACTION));function luminanceOf(rgb){return .2126*srgbToLinear(rgb[0])+.7152*srgbToLinear(rgb[1])+.0722*srgbToLinear(rgb[2])}function lightnessOf(rgb){const y=luminanceOf(rgb);return y>216/24389?116*Math.cbrt(y)-16:24389/27*y}function luminanceOfLightness(lightness){return lightness>8?((lightness+16)/116)**3:lightness*(27/24389)}function requireRgb01(rgb,label){if(rgb===null||typeof rgb!=="object"||rgb.length<3){throw new ContractError("read-cell-color",`${label} must hold three channels from 0 to 1.`)}for(let channel=0;channel<3;channel++){if(!(rgb[channel]>=0&&rgb[channel]<=1)){throw Object.assign(new RangeError(`${label} channel ${channel} must be from 0 to 1, not ${rgb[channel]}.`),{code:"read-cell-color-range"})}}return rgb}var NEUTRAL_INK_LIGHTNESS=Object.freeze({onLight:15,onDark:92});function neutralInkColor(background,target=new Float32Array(3)){requireRgb01(background,"The background of the neutral ink");const grey=linearToSrgb(luminanceOfLightness(lightnessOf(background)>=50?NEUTRAL_INK_LIGHTNESS.onLight:NEUTRAL_INK_LIGHTNESS.onDark));target[0]=grey;target[1]=grey;target[2]=grey;return target}var scratch={x:new Float32Array(0),y:new Float32Array(0),grid:new Uint8Array(0)};function enterOpaquePointBlending(gl,multisampled){gl.enable(gl.BLEND);gl.blendEquation(gl.FUNC_ADD);gl.blendFuncSeparate(gl.ONE,gl.ZERO,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);if(multisampled){gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE)}else{gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE)}}var POINT_STORE_SEGMENT_POINTS=MAX_VERTICES_PER_DRAW;function planStoreSegments(pointCount,segmentPoints=POINT_STORE_SEGMENT_POINTS){requireSegmentPoints(segmentPoints);if(!Number.isSafeInteger(pointCount)||pointCount<0){throw Object.assign(new RangeError(`A point store needs a non-negative slot count, not ${pointCount}.`),{code:"point-store-count"})}const segments=[];for(let first=0;first<pointCount;first+=segmentPoints){segments.push(Object.freeze({first,count:Math.min(segmentPoints,pointCount-first)}))}return Object.freeze(segments)}function forEachSegmentRange(segments,first,count,visit){if(count<=0)return 0;const end=first+count;const size=segments[0].count;let index=Math.min(segments.length-1,Math.floor(first/size));let pieces=0;for(;index<segments.length;index++){const segment=segments[index];const segmentEnd=segment.first+segment.count;if(segmentEnd<=first)continue;if(segment.first>=end)break;const from=Math.max(first,segment.first);const to=Math.min(end,segmentEnd);visit(index,from-segment.first,to-from);pieces++}return pieces}function requireSegmentPoints(segmentPoints){if(!Number.isSafeInteger(segmentPoints)||segmentPoints<=0){throw Object.assign(new RangeError(`A point store segment holds a positive number of slots, not ${segmentPoints}.`),{code:"point-store-segment-size"})}}var PointStore=class{constructor(gl,segmentPoints=POINT_STORE_SEGMENT_POINTS){requireSegmentPoints(segmentPoints);this.gl=gl;this.segmentPoints=segmentPoints;this.segments=[];this.pointCount=0;this.bytesPerPoint=0;this.deleted=false}get byteLength(){return this.pointCount*this.bytesPerPoint}get allocatedByteLength(){let slots=0;for(const segment of this.segments)slots+=segment.capacity;return slots*this.bytesPerPoint}allocate(pointCount,bytesPerPoint,usage,allocate,refusal,data=null){const gl=this.gl;if(data!==null&&data.byteLength!==pointCount*bytesPerPoint){throw Object.assign(new RangeError(`${refusal}: the data holds ${formatCountOf(data.byteLength,"byte")}, not ${formatCount(pointCount*bytesPerPoint)}.`),{code:"point-store-data-length"})}const plan=planStoreSegments(pointCount,this.segmentPoints);const kept=this.segments;this.segments=[];this.pointCount=0;this.bytesPerPoint=bytesPerPoint;try{for(let index=0;index<plan.length;index++){const{first,count}=plan[index];const buffer=index<kept.length?kept[index].buffer:gl.createBuffer();if(index<kept.length)kept[index]=null;if(!buffer)throw Object.assign(new Error(`${refusal}: no buffer could be created.`),{code:"gpu-buffer-creation"});this.segments.push({buffer,first,count,capacity:count});gl.bindBuffer(gl.ARRAY_BUFFER,buffer);const bytes=count*bytesPerPoint;allocate(`${refusal} (segment ${index+1} of ${plan.length}, ${formatCountOf(bytes,"byte")})`,()=>{if(data===null){gl.bufferData(gl.ARRAY_BUFFER,bytes,usage)}else{const elements=bytesPerPoint/data.BYTES_PER_ELEMENT;gl.bufferData(gl.ARRAY_BUFFER,data,usage,first*elements,count*elements)}})}this.pointCount=pointCount}finally{for(const segment of kept)if(segment!==null)gl.deleteBuffer(segment.buffer);gl.bindBuffer(gl.ARRAY_BUFFER,null)}return this.byteLength}resize(pointCount,usage,allocate,refusal,capacity=pointCount){const gl=this.gl;const bytesPerPoint=this.bytesPerPoint;if(!(bytesPerPoint>0))throw Object.assign(new Error(`${refusal}: a store is allocated before it is resized.`),{code:"point-store-resize-before-allocation"});if(!Number.isSafeInteger(capacity)||capacity<pointCount){throw Object.assign(new RangeError(`${refusal}: a capacity of ${capacity} slots does not hold ${formatCountOf(pointCount,"point")}.`),{code:"point-store-capacity"})}const plan=planStoreSegments(pointCount,this.segmentPoints);const reach=planStoreSegments(capacity,this.segmentPoints);const old=this.segments;const next=[];const made=[];try{for(let index=0;index<plan.length;index++){const{first,count}=plan[index];const previous=old[index]??null;if(previous!==null&&previous.capacity>=count){next.push(previous.count===count?previous:{...previous,count});continue}const buffer=gl.createBuffer();if(!buffer)throw Object.assign(new Error(`${refusal}: no buffer could be created.`),{code:"gpu-buffer-creation"});made.push(buffer);gl.bindBuffer(gl.ARRAY_BUFFER,buffer);const slots=reach[index].count;const bytes=slots*bytesPerPoint;allocate(`${refusal} (segment ${index+1} of ${plan.length}, ${formatCountOf(bytes,"byte")})`,()=>{gl.bufferData(gl.ARRAY_BUFFER,bytes,usage)});if(previous!==null){gl.bindBuffer(gl.COPY_READ_BUFFER,previous.buffer);gl.bindBuffer(gl.COPY_WRITE_BUFFER,buffer);gl.copyBufferSubData(gl.COPY_READ_BUFFER,gl.COPY_WRITE_BUFFER,0,0,Math.min(previous.count,count)*bytesPerPoint);gl.bindBuffer(gl.COPY_READ_BUFFER,null);gl.bindBuffer(gl.COPY_WRITE_BUFFER,null)}next.push({buffer,first,count,capacity:slots})}}catch(error){for(const buffer of made)gl.deleteBuffer(buffer);throw error}finally{gl.bindBuffer(gl.ARRAY_BUFFER,null)}const kept=new Set(next.map(segment=>segment.buffer));for(const segment of old)if(!kept.has(segment.buffer))gl.deleteBuffer(segment.buffer);this.segments=next;this.pointCount=pointCount;return this.byteLength}write(data,firstPoint=0){const gl=this.gl;const elements=this.bytesPerPoint/data.BYTES_PER_ELEMENT;const points=data.length/elements;if(!Number.isInteger(points)||firstPoint<0||firstPoint+points>this.pointCount){throw Object.assign(new RangeError(`A point store of ${formatCountOf(this.pointCount,"point")} cannot take ${formatCountOf(data.length,"element")} at point ${firstPoint}.`),{code:"point-store-range"})}try{forEachSegmentRange(this.segments,firstPoint,points,(index,localFirst,localCount)=>{const segment=this.segments[index];gl.bindBuffer(gl.ARRAY_BUFFER,segment.buffer);gl.bufferSubData(gl.ARRAY_BUFFER,localFirst*this.bytesPerPoint,data,(segment.first+localFirst-firstPoint)*elements,localCount*elements)})}finally{gl.bindBuffer(gl.ARRAY_BUFFER,null)}}isAlike(other){return other!==this&&other.pointCount===this.pointCount&&other.bytesPerPoint===this.bytesPerPoint&&other.segmentPoints===this.segmentPoints}copyFrom(source){if(!this.isAlike(source)){throw new ContractError("point-store-copy","A point store takes the points of another of the same size, stored alike.")}const gl=this.gl;try{this.segments.forEach((segment,index)=>{gl.bindBuffer(gl.COPY_READ_BUFFER,source.segments[index].buffer);gl.bindBuffer(gl.COPY_WRITE_BUFFER,segment.buffer);gl.copyBufferSubData(gl.COPY_READ_BUFFER,gl.COPY_WRITE_BUFFER,0,0,segment.count*this.bytesPerPoint)})}finally{gl.bindBuffer(gl.COPY_READ_BUFFER,null);gl.bindBuffer(gl.COPY_WRITE_BUFFER,null)}}read(out){const gl=this.gl;const elements=this.bytesPerPoint/out.BYTES_PER_ELEMENT;try{for(const segment of this.segments){const count=Math.min(segment.count,out.length/elements-segment.first);if(count<=0)break;gl.bindBuffer(gl.ARRAY_BUFFER,segment.buffer);gl.getBufferSubData(gl.ARRAY_BUFFER,0,out,segment.first*elements,count*elements)}}finally{gl.bindBuffer(gl.ARRAY_BUFFER,null)}return out}delete(){while(this.segments.length>0){this.gl.deleteBuffer(this.segments[this.segments.length-1].buffer);this.segments.pop()}this.pointCount=0;this.deleted=true}};var SegmentedVertexArray=class{constructor(gl){this.gl=gl;this.vaos=[];this.segments=[];this.positionBuffers=[];this.colors=null;this.deleted=false}setStores(positions,colors,dimension){const gl=this.gl;requireMatchingSegments(positions,colors);while(this.vaos.length>positions.segments.length)gl.deleteVertexArray(this.vaos.pop());while(this.vaos.length<positions.segments.length){const vao=gl.createVertexArray();if(!vao)throw Object.assign(new Error("A point store could not create its vertex array."),{code:"gpu-vertex-array-creation"});this.vaos.push(vao)}this.segments=positions.segments.map(({first,count})=>({first,count}));this.positionBuffers=positions.segments.map(segment=>segment.buffer);this.colors=colors;try{for(let index=0;index<this.vaos.length;index++){gl.bindVertexArray(this.vaos[index]);gl.bindBuffer(gl.ARRAY_BUFFER,positions.segments[index].buffer);gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,dimension,gl.FLOAT,false,dimension*4,0);bindColorAttribute(gl,colors===null?null:colors.segments[index].buffer,this.positionBuffers[index])}}finally{gl.bindVertexArray(null);gl.bindBuffer(gl.ARRAY_BUFFER,null)}}setColors(colors){const gl=this.gl;if(colors!==null&&colors.segments.length!==this.vaos.length){throw Object.assign(new RangeError("A color store must have the segments of the positions it is drawn with."),{code:"point-store-color-segments"})}this.colors=colors;try{for(let index=0;index<this.vaos.length;index++){gl.bindVertexArray(this.vaos[index]);bindColorAttribute(gl,colors===null?null:colors.segments[index].buffer,this.positionBuffers[index])}}finally{gl.bindVertexArray(null);gl.bindBuffer(gl.ARRAY_BUFFER,null)}}drawRange(first,count,beforeSegment,drawRange){const gl=this.gl;let calls=0;try{forEachSegmentRange(this.segments,first,count,(index,localFirst,localCount)=>{gl.bindVertexArray(this.vaos[index]);beforeSegment(this.segments[index].first);calls+=drawRange(gl,localFirst,localCount)})}finally{gl.bindVertexArray(null)}return calls}delete(){while(this.vaos.length>0){this.gl.deleteVertexArray(this.vaos[this.vaos.length-1]);this.vaos.pop()}this.segments=[];this.positionBuffers=[];this.colors=null;this.deleted=true}};function bindColorAttribute(gl,buffer,positionBuffer){if(buffer===null){releaseVertexAttribute(gl,1,positionBuffer);return}gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.enableVertexAttribArray(1);gl.vertexAttribPointer(1,4,gl.UNSIGNED_BYTE,true,4,0)}function requireMatchingSegments(positions,colors){if(!(positions instanceof PointStore)){throw new ContractError("point-store-position-store","A segmented vertex array needs a position store.")}if(colors===null)return;if(!(colors instanceof PointStore)||colors.segments.length!==positions.segments.length||colors.segments.some((segment,index)=>segment.count!==positions.segments[index].count)){throw Object.assign(new RangeError("A color store must have the segments of the positions it is drawn with."),{code:"point-store-color-segments"})}}function toClipSpace(mvp,p){const[x,y,z]=p;return{x:mvp[0]*x+mvp[4]*y+mvp[8]*z+mvp[12],y:mvp[1]*x+mvp[5]*y+mvp[9]*z+mvp[13],z:mvp[2]*x+mvp[6]*y+mvp[10]*z+mvp[14],w:mvp[3]*x+mvp[7]*y+mvp[11]*z+mvp[15]}}function clipSegmentDepthRange(c0,c1){let tMin=0;let tMax=1;const distances=[[c0.z+c0.w,c1.z+c1.w],[c0.w-c0.z,c1.w-c1.z]];for(const[d0,d1]of distances){if(d0<0&&d1<0)return null;if(d0===d1)continue;const t=d0/(d0-d1);if(d0<0){if(t>tMin)tMin=t}else if(d1<0){if(t<tMax)tMax=t}}if(!(tMax>tMin))return null;return[tMin,tMax]}function lerpPoint(a,b,t){return[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,a[2]+(b[2]-a[2])*t]}function createPlotProjection({renderState,plotRect,crop=null}){const{source,scale,viewportToPlot}=createPlotPlacement({renderState,plotRect,crop});const viewportW=source.viewportWidth;const viewportH=source.viewportHeight;const clipToViewport=clip=>{if(!(clip.w>1e-9))return null;return{x:(clip.x/clip.w*.5+.5)*viewportW,y:(-clip.y/clip.w*.5+.5)*viewportH}};const toPlot=clip=>{const viewport=clipToViewport(clip);return viewport===null?null:viewportToPlot(viewport.x,viewport.y)};return{viewportW,viewportH,srcX0:source.x,srcY0:source.y,srcW:source.width,srcH:source.height,scale,viewportToPlot,clipToViewport,toPlot}}var EDGE_KEYS=Object.freeze(["alpha","color","edgeCount","lineWidth","records","shownCount","visibleCount"]);function requireEdgeSources(records,positions,dimension){if(!(records instanceof Uint32Array)||records.length%CONNECTIVITY_RECORD_WORDS!==0){throw new ContractError("figure-edges-records","A figure's connectivity edges need their selection records, three words an edge.")}if(!(positions instanceof Float32Array)||![1,2,3].includes(dimension)||positions.length%dimension!==0){throw new ContractError("figure-edges-positions","A figure's connectivity edges need the pane's float32 positions and their dimension.")}return positions.length/dimension}function unknownCell(edge,cell,cells){return Object.assign(new RangeError(`Connectivity edge ${edge} names cell ${cell} of ${cells}.`),{code:"figure-edges-cell"})}function gatherConnectivityVertices(records,positions,dimension){const cells=requireEdgeSources(records,positions,dimension);const count=records.length/CONNECTIVITY_RECORD_WORDS;const strengths=new Float32Array(records.buffer,records.byteOffset,records.length);const edgeFloats=CONNECTIVITY_EDGE_CORNERS*CONNECTIVITY_DRAW_FLOATS;const vertices=new Float32Array(count*edgeFloats);for(let edge=0;edge<count;edge++){const record=edge*CONNECTIVITY_RECORD_WORDS;const out=edge*edgeFloats;for(let end=0;end<2;end++){const cell=records[record+end];if(cell>=cells)throw unknownCell(edge,cell,cells);const at=cell*dimension;const unplaced=positions[at]!==positions[at];for(let axis=0;axis<dimension;axis++){vertices[out+end*3+axis]=unplaced?UNPLACED_GPU_POSITION:positions[at+axis]}}vertices[out+6]=strengths[record+2];for(let corner=1;corner<CONNECTIVITY_EDGE_CORNERS;corner++){vertices.copyWithin(out+corner*CONNECTIVITY_DRAW_FLOATS,out,out+CONNECTIVITY_DRAW_FLOATS)}}return vertices}function eyeDistanceOf(view,model){const mv=new Float64Array(16);for(let column=0;column<4;column++){for(let row=0;row<4;row++){let sum=0;for(let k=0;k<4;k++)sum+=view[k*4+row]*model[column*4+k];mv[column*4+row]=sum}}return(x,y,z)=>{const ex=mv[0]*x+mv[4]*y+mv[8]*z+mv[12];const ey=mv[1]*x+mv[5]*y+mv[9]*z+mv[13];const ez=mv[2]*x+mv[6]*y+mv[10]*z+mv[14];return Math.sqrt(ex*ex+ey*ey+ez*ez)}}function planConnectivityFigure({edges,positions,dimension,renderState,plotRect,crop=null}){const{records,lineWidth,alpha}=edges;const cells=requireEdgeSources(records,positions,dimension);const strengths=new Float32Array(records.buffer,records.byteOffset,records.length);const projection=createPlotProjection({renderState,plotRect,crop});const mvp=renderState.mvpMatrix;const eyeDistance=eyeDistanceOf(renderState.viewMatrix,renderState.modelMatrix);const scale=fogScale(renderState.fogDensity,renderState.fogNear,renderState.fogFar);const opacityAt=(point,strength)=>alpha*strength*fogOpacityAt(2**(-scale*Math.max(eyeDistance(point[0],point[1],point[2])-renderState.fogNear,0)));const placeOf=(edge,cell)=>{if(cell>=cells)throw unknownCell(edge,cell,cells);const at=cell*dimension;if(positions[at]!==positions[at])return null;return[positions[at],dimension>1?positions[at+1]:0,dimension>2?positions[at+2]:0]};return{width:drawnLineWidth(lineWidth,renderState.pixelRatio)*projection.scale,color:edges.color,forEachEdge(onEdge){for(let record=0;record<records.length;record+=CONNECTIVITY_RECORD_WORDS){const edge=record/CONNECTIVITY_RECORD_WORDS;const source=placeOf(edge,records[record]);const destination=placeOf(edge,records[record+1]);if(source===null||destination===null)continue;const range=clipSegmentDepthRange(toClipSpace(mvp,source),toClipSpace(mvp,destination));if(range===null)continue;const[t0,t1]=range;const p1=projection.toPlot(toClipSpace(mvp,lerpPoint(source,destination,t0)));const p2=projection.toPlot(toClipSpace(mvp,lerpPoint(source,destination,t1)));if(p1===null||p2===null)continue;const strength=strengths[record+2];const a0=opacityAt(source,strength);const a1=opacityAt(destination,strength);onEdge(p1.x,p1.y,p2.x,p2.y,a0+(a1-a0)*t0,a0+(a1-a0)*t1)}}}}function sketchConnectivityFigure(ctx,pane,{leastWidth}){const plan=planConnectivityFigure(pane);const ends=new Float32Array(pane.edges.shownCount*4);const bytes=new Uint8Array(pane.edges.shownCount);const starts=new Uint32Array(257);let drawn=0;plan.forEachEdge((x1,y1,x2,y2,a1,a2)=>{const byte=Math.round((a1+a2)/2*255);if(byte===0)return;ends[drawn*4]=x1;ends[drawn*4+1]=y1;ends[drawn*4+2]=x2;ends[drawn*4+3]=y2;bytes[drawn++]=byte;starts[byte+1]++});for(let byte=1;byte<=256;byte++)starts[byte]+=starts[byte-1];const order=new Uint32Array(drawn);const next=starts.slice();for(let line=0;line<drawn;line++)order[next[bytes[line]]++]=line;const[r,g,b]=plan.color;ctx.save();ctx.lineCap="butt";ctx.lineWidth=Math.max(plan.width,leastWidth);for(let byte=1;byte<=255;byte++){if(starts[byte]===starts[byte+1])continue;ctx.strokeStyle=`rgba(${r},${g},${b},${byte/255})`;ctx.beginPath();for(let at=starts[byte];at<starts[byte+1];at++){const line=order[at]*4;ctx.moveTo(ends[line],ends[line+1]);ctx.lineTo(ends[line+2],ends[line+3])}ctx.stroke()}ctx.restore()}var SCENE_MSAA_TARGET_SAMPLES=4;function requireDrawingBufferExtent(value,label){if(!Number.isInteger(value)||value<0){throw new RangeError(`${label} must be one non-negative integer of device pixels.`)}return value}function createSceneMsaaTarget(gl){if(gl===null||typeof gl!=="object"||typeof gl.createFramebuffer!=="function"||typeof gl.renderbufferStorageMultisample!=="function"||typeof gl.blitFramebuffer!=="function"){throw new TypeError("A scene multisample target requires one current WebGL2 context.")}const maximumSamples=(()=>{const reported=gl.getParameter(gl.MAX_SAMPLES);return Number.isInteger(reported)&&reported>=2?reported:0})();const sampleCount=maximumSamples===0?0:Math.min(SCENE_MSAA_TARGET_SAMPLES,maximumSamples);const available=sampleCount>=2;const maximumSide=(()=>{const reported=gl.getParameter(gl.MAX_RENDERBUFFER_SIZE);return Number.isInteger(reported)&&reported>0?reported:Infinity})();const checkOwner=Object.freeze({owner:"scene multisample target"});let enabled=false;let contextLost=false;let disposed=false;let framebuffer=null;let colorBuffer=null;let depthBuffer=null;let allocatedWidth=0;let allocatedHeight=0;let boundThisFrame=false;function releaseResources(){if(!contextLost){if(framebuffer!==null)gl.deleteFramebuffer(framebuffer);if(colorBuffer!==null)gl.deleteRenderbuffer(colorBuffer);if(depthBuffer!==null)gl.deleteRenderbuffer(depthBuffer)}framebuffer=null;colorBuffer=null;depthBuffer=null;allocatedWidth=0;allocatedHeight=0}function allocate(width,height){releaseResources();if(width>maximumSide||height>maximumSide){throw new RangeError(`A ${width}\xD7${height} multisample target is past this context's largest renderbuffer side, ${maximumSide}.`)}let candidateFramebuffer=null;let candidateColor=null;let candidateDepth=null;try{candidateColor=gl.createRenderbuffer();gl.bindRenderbuffer(gl.RENDERBUFFER,candidateColor);gl.renderbufferStorageMultisample(gl.RENDERBUFFER,sampleCount,gl.RGBA8,width,height);candidateDepth=gl.createRenderbuffer();gl.bindRenderbuffer(gl.RENDERBUFFER,candidateDepth);gl.renderbufferStorageMultisample(gl.RENDERBUFFER,sampleCount,gl.DEPTH24_STENCIL8,width,height);gl.bindRenderbuffer(gl.RENDERBUFFER,null);candidateFramebuffer=gl.createFramebuffer();if(candidateFramebuffer===null){throw new Error("Scene multisample framebuffer could not be created.")}gl.bindFramebuffer(gl.FRAMEBUFFER,candidateFramebuffer);gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.RENDERBUFFER,candidateColor);gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.DEPTH_STENCIL_ATTACHMENT,gl.RENDERBUFFER,candidateDepth);gl.bindFramebuffer(gl.FRAMEBUFFER,null)}catch(error){gl.bindRenderbuffer(gl.RENDERBUFFER,null);gl.bindFramebuffer(gl.FRAMEBUFFER,null);if(candidateFramebuffer!==null){gl.deleteFramebuffer(candidateFramebuffer)}if(candidateColor!==null)gl.deleteRenderbuffer(candidateColor);if(candidateDepth!==null)gl.deleteRenderbuffer(candidateDepth);throw error}framebuffer=candidateFramebuffer;colorBuffer=candidateColor;depthBuffer=candidateDepth;allocatedWidth=width;allocatedHeight=height;deferFramebufferCheck(gl,{label:`The scene's ${width}\xD7${height} multisample target`,owner:checkOwner,framebuffers:()=>!contextLost&&!disposed&&framebuffer===candidateFramebuffer?[framebuffer]:[],onError:drawUnantialiased})}function drawUnantialiased(error){if(contextLost||disposed)return;enabled=false;releaseResources();console.error("[SceneMsaaTarget] Antialiasing was switched off:",error)}function usable(){return available&&enabled&&!contextLost&&!disposed}return Object.freeze({isAvailable(){return available},isEnabled(){return usable()&&framebuffer!==null},isMultisampledThisFrame(){return boundThisFrame},getSampleCount(){return available?sampleCount:0},setEnabled(next){if(typeof next!=="boolean"){throw new TypeError("Scene antialiasing must be an exact boolean.")}if(disposed){throw new Error("Scene antialiasing cannot change after disposal.")}enabled=next;if(!enabled)releaseResources();return available&&enabled},getSceneFramebuffer(){return usable()?framebuffer:null},beginFrame(width,height){boundThisFrame=false;if(!usable())return;requireDrawingBufferExtent(width,"Scene multisample width");requireDrawingBufferExtent(height,"Scene multisample height");if(width===0||height===0)return;if(framebuffer===null||allocatedWidth!==width||allocatedHeight!==height){try{allocate(width,height)}catch(error){enabled=false;releaseResources();console.error("[SceneMsaaTarget] Antialiasing was switched off:",error);return}if(!usable())return}gl.bindFramebuffer(gl.FRAMEBUFFER,framebuffer);boundThisFrame=true},endFrameUnchanged(){if(!boundThisFrame)return;boundThisFrame=false;if(contextLost||disposed)return;gl.bindFramebuffer(gl.FRAMEBUFFER,null)},resolveFrame(width,height,destination){if(!boundThisFrame)return;boundThisFrame=false;if(contextLost||disposed||framebuffer===null){if(!contextLost&&!disposed){gl.bindFramebuffer(gl.FRAMEBUFFER,destination)}return}gl.bindFramebuffer(gl.READ_FRAMEBUFFER,framebuffer);gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,destination);gl.blitFramebuffer(0,0,width,height,0,0,width,height,gl.COLOR_BUFFER_BIT,gl.NEAREST);gl.bindFramebuffer(gl.FRAMEBUFFER,destination)},handleContextLost(){contextLost=true;boundThisFrame=false;releaseResources()},dispose(){if(disposed)return;disposed=true;boundThisFrame=false;if(!contextLost)cancelDeferredWebGLErrorChecks(gl,checkOwner);releaseResources()}})}var SELECTION_MUTED_RGB=160;function assertDrawOrder(drawOrder,{pointCount,label="Figure export draw order"}){if(drawOrder===null)return null;if(!(drawOrder instanceof Uint32Array)||drawOrder.length!==pointCount){throw new TypeError(`${label} must be null or a Uint32Array of ${pointCount} source indices.`)}return drawOrder}function drawnSequence(drawOrder,colors=null){if(colors===null||!colorLayersOf(colors).layered)return drawOrder;const count=drawOrder===null?colors.length>>>2:drawOrder.length;const next=new Uint32Array(CELL_LAYER_RANKS+1);for(let cell=0;cell<count;cell++)next[cellLayerRank(colors[cell*4+3])+1]++;for(let rank=1;rank<=CELL_LAYER_RANKS;rank++)next[rank]+=next[rank-1];const layered=allocateLargeArray(Uint32Array,count);for(let k=0;k<count;k++){const cell=drawOrder===null?k:drawOrder[k];layered[next[cellLayerRank(colors[cell*4+3])]++]=cell}return layered}var DEPTH_STEPS=16777215;var DEPTH_DIGIT_BITS=12;var DEPTH_DIGIT_MASK=(1<<DEPTH_DIGIT_BITS)-1;function backToFront(depths){const count=depths.length;const keys=new Uint32Array(count);const low=new Uint32Array(DEPTH_DIGIT_MASK+2);const high=new Uint32Array(DEPTH_DIGIT_MASK+2);for(let k=0;k<count;k++){const key=Math.round(Math.min(1,Math.max(0,(1-depths[k])*.5))*DEPTH_STEPS);keys[k]=key;low[(key&DEPTH_DIGIT_MASK)+1]++;high[(key>>>DEPTH_DIGIT_BITS)+1]++}for(let digit=1;digit<=DEPTH_DIGIT_MASK;digit++){low[digit]+=low[digit-1];high[digit]+=high[digit-1]}const byLow=new Uint32Array(count);for(let k=0;k<count;k++)byLow[low[keys[k]&DEPTH_DIGIT_MASK]++]=k;const order=new Uint32Array(count);for(let j=0;j<count;j++){const k=byLow[j];order[high[keys[k]>>>DEPTH_DIGIT_BITS]++]=k}return order}function markSequence({count,drawOrder,colors,isShown,isHighlighted,depthOf}){const cells=drawnSequence(drawOrder,colors);const marksOf=allocateLargeArray(Uint8Array,count);let dots=0;let highlights=0;for(let cell=0;cell<count;cell++){if(!isShown(cell))continue;dots++;marksOf[cell]=1;if(isHighlighted===null||!isHighlighted(cell))continue;highlights++;marksOf[cell]=2}const marks=allocateLargeArray(Uint32Array,dots+highlights);let listed=0;for(let k=0;k<count;k++){const cell=cells===null?k:cells[k];if(marksOf[cell]>0)marks[listed++]=cell}if(highlights>0){for(let k=0;k<count;k++){const cell=drawOrder===null?k:drawOrder[k];if(marksOf[cell]===2)marks[listed++]=count+cell}}if(depthOf===null)return marks;const depths=allocateLargeArray(Float32Array,marks.length);let drawn=0;let under=0;for(const mark of marks){const highlight=mark>=count;const cell=highlight?mark-count:mark;const depth=depthOf(cell,highlight);if(Number.isNaN(depth))continue;if(!highlight&&colors!==null&&colors[cell*4+3]===UNREAD_ALPHA_BYTE)under++;marks[drawn]=mark;depths[drawn++]=depth}const sequence=allocateLargeArray(Uint32Array,drawn);sequence.set(marks.subarray(0,under));const order=backToFront(depths.subarray(under,drawn));for(let k=0;k<order.length;k++)sequence[under+k]=marks[under+order[k]];return sequence}function requireFigurePointLayers(layers,label){if(layers===null)return null;if(typeof layers!=="object"||!(Number.isFinite(layers.readScale)&&layers.readScale>=1)||!Array.isArray(layers.unreadColor)||layers.unreadColor.length!==3||!layers.unreadColor.every(channel=>channel>=0&&channel<=1)||!Array.isArray(layers.zeroColor)||layers.zeroColor.length!==3||!layers.zeroColor.every(channel=>channel>=0&&channel<=1)){throw new TypeError(`${label} must be null or {readScale >= 1, unreadColor, zeroColor: three channels 0..1 each}.`)}return layers}var DEFAULT_ALPHA_THRESHOLD=POINT_VISIBILITY_THRESHOLD;function highlightValueToAlphaByte(value){if(!Number.isInteger(value)||value<0||value>255){throw Object.assign(new RangeError("Figure-export highlight values must be exact Uint8 intensities."),{code:"raster-highlight-values"})}return value}var HIGHLIGHT_LAYER_OFFSET=0;function buildHighlightOverlayBuffers({positions,dimension,highlightArray,transparency,drawOrder,alphaThreshold,layerColors}){if(highlightArray===null)return null;const n=positions.length/dimension;let count=0;for(let k=0;k<n;k++){const i=drawOrder===null?k:drawOrder[k];const aByte=highlightValueToAlphaByte(highlightArray[i]);if(aByte<MIN_VISIBLE_ALPHA_BYTE)continue;const baseAlpha=transparency===null?1:transparency[i];if(baseAlpha<alphaThreshold)continue;if(isUnplacedCell(positions,dimension,i))continue;count++}if(count<=0)return null;const outPos=allocateLargeArray(Float32Array,count*dimension);const outCol=allocateLargeArray(Uint8Array,count*4);let cursor=0;for(let k=0;k<n;k++){const i=drawOrder===null?k:drawOrder[k];const aByte=highlightValueToAlphaByte(highlightArray[i]);if(aByte<MIN_VISIBLE_ALPHA_BYTE)continue;const baseAlpha=transparency===null?1:transparency[i];if(baseAlpha<alphaThreshold)continue;if(isUnplacedCell(positions,dimension,i))continue;const pi=i*dimension;const oi=cursor*dimension;for(let axis=0;axis<dimension;axis++){outPos[oi+axis]=positions[pi+axis]}const cj=cursor*4;outCol[cj+HIGHLIGHT_LAYER_OFFSET]=layerColors===null?255:layerColors[i*4+3];outCol[cj+3]=aByte;cursor++}return{positions:outPos,colors:outCol,count,dimension}}var rasterContext=null;function uploadPointPass(gl,positions,dimension,colors,count,label){const pass={positions:new PointStore(gl),colors:new PointStore(gl),arrays:new SegmentedVertexArray(gl)};const allocate=(refusal,run)=>{run();const code=gl.getError();if(code!==gl.NO_ERROR)throw Object.assign(new RangeError(`${refusal} (WebGL error 0x${code.toString(16)}).`),{code:"raster-draw-refused"})};pass.positions.allocate(count,dimension*4,gl.STATIC_DRAW,allocate,`${label} positions`,positions.subarray(0,count*dimension));pass.colors.allocate(count,4,gl.STATIC_DRAW,allocate,`${label} colors`,colors.subarray(0,count*4));pass.arrays.setStores(pass.positions,pass.colors,dimension);return pass}function drawPointPass(pass,layers,{setYield=()=>{},setUnread=()=>{},setSlotBase=()=>{}}={}){let first=0;const top=layers.reduce((lowest,{layer})=>layer===UNREAD_ALPHA_BYTE||layer===BENEATH_ALPHA_BYTE?lowest:Math.min(lowest,layer),255);for(const{layer,count}of layers){const unread=layer===UNREAD_ALPHA_BYTE;if(unread)setUnread(true);setYield(cellLayerYield(layer,top));pass.arrays.drawRange(first,count,setSlotBase,drawPointsInSegments);if(unread)setUnread(false);first+=count}setYield(0)}function singleLayer(count){return[{layer:255,count}]}var POINT_LOOK_UNITS=Object.freeze({alpha:0,slots:1});var RASTER_TEXTURE_UNITS=Object.freeze([...new Set([...Object.values(POINT_LOOK_UNITS),0,1,2,3,...Object.values(INK_POINT_UNITS)])]);function resetRasterState(gl){gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.bindVertexArray(null);gl.bindBuffer(gl.ARRAY_BUFFER,null);gl.useProgram(null);gl.disable(gl.SCISSOR_TEST);gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);gl.colorMask(true,true,true,true);gl.depthMask(true);gl.clearColor(0,0,0,0);for(const unit of RASTER_TEXTURE_UNITS){gl.activeTexture(gl.TEXTURE0+unit);gl.bindTexture(gl.TEXTURE_2D_ARRAY,null);gl.bindTexture(gl.TEXTURE_2D,null)}gl.activeTexture(gl.TEXTURE0)}function acquireRasterContext(){if(rasterContext!==null&&!rasterContext.gl.isContextLost()){resetRasterState(rasterContext.gl);return rasterContext}if(rasterContext!==null)rasterContext.multisample.handleContextLost();if(typeof OffscreenCanvas!=="function"){throw Object.assign(new Error("Figure-export WebGL2 rasterization requires OffscreenCanvas."),{code:"raster-canvas-unavailable"})}const canvas=new OffscreenCanvas(1,1);const gl=getWebgl2Context(canvas);rasterContext={canvas,gl,gpuPointSizeMax:gpuPointSizeMax(gl),multisample:createSceneMsaaTarget(gl),programs:new Map};return rasterContext}function rasterProgram(context,vs,fs){const key=`${vs}\0${fs}`;let program=context.programs.get(key);if(program===void 0){program=createProgram(context.gl,vs,fs);context.programs.set(key,program)}return program}function getWebgl2Context(canvas){let gl;try{gl=canvas.getContext("webgl2",{alpha:true,antialias:false,premultipliedAlpha:true,preserveDrawingBuffer:false,powerPreference:"high-performance"})}catch(error){throw Object.assign(new Error(`Figure-export WebGL2 context creation failed: ${error.message}`,{cause:error}),{code:"raster-context"})}if(!gl){throw Object.assign(new Error("Figure export requires WebGL2 rasterization support."),{code:"webgl-context-refused"})}return gl}function describeRasterContext(antialias){if(typeof antialias!=="boolean"){throw new ContractError("raster-antialias-flag","A figure-export raster context is described for an exact antialiasing boolean.")}const{gl,multisample}=acquireRasterContext();const debug=gl.getExtension("WEBGL_debug_renderer_info");return{renderer:String(gl.getParameter(debug===null?gl.RENDERER:debug.UNMASKED_RENDERER_WEBGL)),vendor:String(gl.getParameter(debug===null?gl.VENDOR:debug.UNMASKED_VENDOR_WEBGL)),version:String(gl.getParameter(gl.VERSION)),attributes:gl.getContextAttributes(),samples:antialias?multisample.getSampleCount():0,maxSamples:gl.getParameter(gl.MAX_SAMPLES)}}function beginMultisampledPass(gl,multisample,antialias,width,height){if(antialias&&!multisample.isAvailable()){throw Object.assign(new Error("The viewer draws multisampled, and this context cannot multisample the figure."),{code:"raster-multisample-unavailable"})}multisample.setEnabled(antialias);multisample.beginFrame(width,height);const refused=gl.getError()!==gl.NO_ERROR;if(antialias&&(!multisample.isMultisampledThisFrame()||refused)){throw pictureMemoryRefusal({picture:"The figure",width,height,code:"raster-multisample-memory"})}}function layersOfFrames(drawings,pageLayers){const frames=[[]];for(const layer of FIGURE_LAYERS){if(pageLayers.includes(layer))frames.push([]);else if(drawings[layer]!==null)frames[frames.length-1].push(layer)}return frames.filter(layers=>layers.length>0)}function createFrameTarget(gl,width,height){const framebuffer=gl.createFramebuffer();const color=gl.createRenderbuffer();const depth=gl.createRenderbuffer();const target={bind:()=>gl.bindFramebuffer(gl.FRAMEBUFFER,framebuffer),toCanvas(){gl.bindFramebuffer(gl.READ_FRAMEBUFFER,framebuffer);gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,null);gl.blitFramebuffer(0,0,width,height,0,0,width,height,gl.COLOR_BUFFER_BIT,gl.NEAREST);gl.bindFramebuffer(gl.FRAMEBUFFER,null)},delete(){gl.deleteFramebuffer(framebuffer);gl.deleteRenderbuffer(color);gl.deleteRenderbuffer(depth)}};gl.bindRenderbuffer(gl.RENDERBUFFER,color);gl.renderbufferStorage(gl.RENDERBUFFER,gl.RGBA8,width,height);gl.bindRenderbuffer(gl.RENDERBUFFER,depth);gl.renderbufferStorage(gl.RENDERBUFFER,gl.DEPTH_COMPONENT24,width,height);gl.bindRenderbuffer(gl.RENDERBUFFER,null);target.bind();gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.RENDERBUFFER,color);gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.RENDERBUFFER,depth);if(gl.getError()!==gl.NO_ERROR||gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE){target.delete();throw pictureMemoryRefusal({picture:"The figure",width,height,code:"raster-frame-memory"})}return target}function webgl2RasterAvailable(){try{acquireRasterContext();return true}catch{return false}}function shrinkRasterCanvas(canvas){canvas.width=1;canvas.height=1}function exportGpuPointSizeMax(){return acquireRasterContext().gpuPointSizeMax}function viewRectClipTransform(rect01){const sx=1/rect01.width;const sy=1/rect01.height;const centerX=2*(rect01.x+rect01.width/2)-1;const centerY=1-2*(rect01.y+rect01.height/2);const out=new Float32Array(16);out[0]=sx;out[5]=sy;out[10]=1;out[15]=1;out[12]=-centerX*sx;out[13]=-centerY*sy;return out}function multiplyMat4(a,b){const out=new Float32Array(16);for(let column=0;column<4;column++){for(let row=0;row<4;row++){let sum=0;for(let k=0;k<4;k++)sum+=a[k*4+row]*b[column*4+k];out[column*4+row]=sum}}return out}function configureExactDrawingBuffer(gl,canvas,width,height){const viewportDims=gl.getParameter(gl.MAX_VIEWPORT_DIMS);const maxRenderbufferSize=gl.getParameter(gl.MAX_RENDERBUFFER_SIZE);if(!(viewportDims instanceof Int32Array)||viewportDims.length<2||!Number.isSafeInteger(maxRenderbufferSize)||maxRenderbufferSize<=0){throw Object.assign(new Error("Figure-export WebGL2 hardware limits are unavailable."),{code:"raster-limits-unavailable"})}const maxWidth=Math.min(viewportDims[0],maxRenderbufferSize);const maxHeight=Math.min(viewportDims[1],maxRenderbufferSize);if(width>maxWidth||height>maxHeight){throw Object.assign(new RangeError(`Figure export ${width}\xD7${height} exceeds this GPU's exact ${maxWidth}\xD7${maxHeight} raster limit.`),{code:"raster-size-limit"})}canvas.width=width;canvas.height=height;if(gl.drawingBufferWidth!==width||gl.drawingBufferHeight!==height){throw Object.assign(new RangeError(`Figure export could not allocate the exact ${width}\xD7${height} WebGL2 drawing buffer.`),{code:"raster-buffer-memory"})}}function pickShaderSources(shaderQuality,dimension){const depth=dimension>NO_DEPTH_MAX_DIMENSION;if(shaderQuality==="ink"){return{vs:INK_VS,fs:INK_FS,quality:"ink",depth:false}}if(shaderQuality==="ultralight"){return{vs:HP_VS_LIGHT,fs:HP_FS_ULTRALIGHT,quality:"ultralight",depth}}if(shaderQuality==="light"){return{vs:HP_VS_LIGHT,fs:depth?HP_FS_LIGHT:HP_FS_LIGHT_NO_DEPTH,quality:"light",depth}}if(shaderQuality==="full"){return{vs:HP_VS_FULL,fs:depth?HP_FS_FULL:HP_FS_FULL_NO_DEPTH,quality:"full",depth}}if(shaderQuality==="sculpted"){return{vs:HP_VS_FULL,fs:depth?HP_FS_SCULPTED:HP_FS_SCULPTED_NO_DEPTH,quality:"sculpted",depth}}throw Object.assign(new RangeError(`Figure-export shaderQuality must be ${describeShaderQualities()}.`),{code:"raster-quality"})}function packBuffers({positions,dimension,colors,colorAlpha,transparency,drawOrder,highlightArray,emphasizeSelection,selectionMutedOpacity,alphaThreshold,pointLayers=null}){const alphaIsLayer=requireColorAlphaMeaning(colorAlpha,"Figure-export packed colors")==="layer";const n=positions.length/dimension;const sequence=drawnSequence(drawOrder,alphaIsLayer?colors:null);const unreadRgb=pointLayers===null?null:pointLayers.unreadColor.map(channel=>Math.round(channel*255));const zeroRgb=pointLayers===null?null:pointLayers.zeroColor.map(channel=>Math.round(channel*255));const outPositions=sequence===null?positions:allocateLargeArray(Float32Array,n*dimension);const outColors=allocateLargeArray(Uint8Array,n*4);const mutedAlpha=selectionMutedOpacity;let cursor=0;const layers=[];let run=null;for(let k=0;k<n;k++){const i=sequence===null?k:sequence[k];const pi=i*dimension;const ci=i*4;const outPi=cursor*dimension;const outCi=cursor*4;let r=colors[ci];let g=colors[ci+1];let b=colors[ci+2];const layer=colors[ci+3];if(run===null||alphaIsLayer&&run.layer!==layer){run={layer:alphaIsLayer?layer:255,count:0};layers.push(run)}run.count++;if(alphaIsLayer&&layer===UNREAD_ALPHA_BYTE){if(unreadRgb!==null){r=unreadRgb[0];g=unreadRgb[1];b=unreadRgb[2]}}else if(alphaIsLayer&&layer===BENEATH_ALPHA_BYTE){if(zeroRgb!==null){r=zeroRgb[0];g=zeroRgb[1];b=zeroRgb[2]}}const baseAlpha=transparency!==null?transparency[i]:alphaIsLayer?1:layer/255;let a=baseAlpha;if(sequence!==null){for(let axis=0;axis<dimension;axis++){outPositions[outPi+axis]=positions[pi+axis]}}if(emphasizeSelection&&highlightArray!==null&&highlightArray[i]<MIN_VISIBLE_ALPHA_BYTE){r=SELECTION_MUTED_RGB;g=SELECTION_MUTED_RGB;b=SELECTION_MUTED_RGB;a*=mutedAlpha}if(a<alphaThreshold)a=0;const ao=Math.round(a*255);outColors[outCi]=r;outColors[outCi+1]=g;outColors[outCi+2]=b;outColors[outCi+3]=ao;cursor++}return{positions:outPositions,colors:outColors,count:n,layers,dimension}}function requireRasterInk(ink,quality,pointCount){const inks=SHADER_QUALITY_TRAITS[quality].ink;if(!inks){if(ink!==null){throw new ContractError("raster-ink-unused",`Figure-export renderState.ink is null for the ${quality} look, which draws no ink.`)}return null}if(ink===null||typeof ink!=="object"){throw new ContractError("raster-ink-record","Figure-export renderState.ink is the density ink's record for the ink look.")}const record=ink;requireInkStrength(record.strength);requireInkMix(record.mix);if(typeof record.neutral!=="boolean"){throw new ContractError("raster-ink-neutral","Figure-export renderState.ink.neutral is an exact boolean.")}const byValues=record.mix==="values";if(byValues!==(record.values!==null)||byValues!==(record.colorMap!==null)){throw new ContractError("raster-ink-color-map","Figure-export renderState.ink holds a color map and each cell's position on it for the mix of values, and only then.")}if(byValues&&(!(record.values instanceof Float32Array)||record.values.length!==pointCount)){throw new ContractError("raster-ink-values","Figure-export renderState.ink.values is one Float32 a point.")}return record}function packInkBuffers({positions,dimension,colors,transparency,drawOrder,highlightArray,emphasizeSelection,alphaThreshold,pointLayers,values}){const sequence=drawnSequence(drawOrder,colors);const candidates=sequence?.length??positions.length/dimension;const outPositions=allocateLargeArray(Float32Array,candidates*dimension);const outColors=allocateLargeArray(Uint8Array,candidates*4);const outValues=values===null?null:allocateLargeArray(Float32Array,candidates);let count=0;let unread=0;for(let candidate=0;candidate<candidates;candidate++){const i=sequence===null?candidate:sequence[candidate];if(transparency!==null&&transparency[i]<alphaThreshold)continue;const ci=i*4;let layer=colors[ci+3];if(layer===UNREAD_ALPHA_BYTE){unread++}else if(emphasizeSelection&&highlightArray!==null&&highlightArray[i]<MIN_VISIBLE_ALPHA_BYTE){layer=BENEATH_ALPHA_BYTE}for(let axis=0;axis<dimension;axis++){outPositions[count*dimension+axis]=positions[i*dimension+axis]}const co=count*4;outColors[co]=colors[ci];outColors[co+1]=colors[ci+1];outColors[co+2]=colors[ci+2];outColors[co+3]=layer;if(outValues!==null)outValues[count]=values[i];count++}return{positions:outPositions.subarray(0,count*dimension),colors:outColors.subarray(0,count*4),values:outValues===null?null:outValues.subarray(0,count),count,layers:[{layer:UNREAD_ALPHA_BYTE,count:unread},{layer:255,count:count-unread}].filter(run=>run.count>0),dimension}}function rasterInkWeights(colors,pointCount,pointLayers){const readCells=pointCount-colorLayersOf(colors).unread;return inkPassWeights({cells:pointCount,drawn:pointCount,sizeMultiplier:1,readCells,readDrawn:readCells,readSizeMultiplier:pointLayers?.readScale??1})}function drawInkPass(gl,inkPass,{pass,packed,ink,weights,pointLayers,background,tint,width,height,pixelRatio,setWeight,setPointSize,setSlotBase}){inkPass.resize(width,height,pixelRatio);if(gl.getError()!==gl.NO_ERROR){throw pictureMemoryRefusal({picture:"The figure in density ink",width,height,code:"raster-ink-memory"})}if(packed.layers[0].layer!==UNREAD_ALPHA_BYTE)setWeight(weights.read);inkPass.begin();try{drawPointPass(pass,packed.layers,{setUnread:unread=>{setWeight(unread?weights.lower:weights.read);setPointSize(unread)},setSlotBase});inkPass.end({strength:ink.strength,readShare:weights.readShare,zeroColor:pointLayers?.zeroColor??background,unreadColor:pointLayers?.unreadColor??background,neutralInk:ink.neutral?neutralInkColor(background):null,mix:ink.mix,colorMap:ink.colorMap,tint})}catch(error){inkPass.cancel();throw error}}function requireRasterEdges(edges){if(edges===null)return null;if(edges===void 0||typeof edges!=="object"||Array.isArray(edges)||Object.keys(edges).sort().join(",")!=="alpha,color,lineWidth,records"){throw new ContractError("raster-edges-record","Figure-export edges are null or exactly {records, lineWidth, color, alpha}.")}const{records,lineWidth,color,alpha}=edges;if(!(records instanceof Uint32Array)||records.length===0){throw new ContractError("raster-edge-records","Figure-export edges.records must be the selection records of at least one edge.")}if(!Number.isFinite(lineWidth)||lineWidth<=0){throw Object.assign(new RangeError("Figure-export edges.lineWidth must be a finite positive number."),{code:"raster-edge-width"})}if(!Array.isArray(color)||color.length!==3||!color.every(channel=>Number.isFinite(channel)&&channel>=0&&channel<=1)){throw new ContractError("raster-edge-color","Figure-export edges.color must be three channels from 0 to 1.")}if(!Number.isFinite(alpha)||alpha<0||alpha>1){throw Object.assign(new RangeError("Figure-export edges.alpha must be between 0 and 1."),{code:"raster-edge-alpha"})}return edges}function exportPointSizeMax(driverMax,viewerCap,rasterScale){const scaled=viewerCap*rasterScale;return driverMax===null?scaled:Math.min(scaled,driverMax)}function packOverlayPoints(overlayPoints){if(overlayPoints===null)return null;if(!overlayPoints||typeof overlayPoints!=="object"){throw new ContractError("raster-overlay-points","Figure-export overlayPoints must be null or an object.")}const overlayCount=overlayPoints.positions?.length/3;if(!(overlayPoints.positions instanceof Float32Array)||overlayPoints.positions.length===0||overlayPoints.positions.length%3!==0||!(overlayPoints.colors instanceof Uint8Array)||overlayPoints.colors.length!==overlayCount*4){throw new ContractError("raster-overlay-arrays","Figure-export overlayPoints require exact Float32 XYZ and Uint8 RGBA arrays.")}if(!Number.isFinite(overlayPoints.pointSizePx)||overlayPoints.pointSizePx<=0){throw Object.assign(new RangeError("Figure-export overlayPoints.pointSizePx must be a finite positive number."),{code:"raster-overlay-point-size"})}return packBuffers({positions:overlayPoints.positions,dimension:3,colors:overlayPoints.colors,colorAlpha:"opacity",transparency:overlayPoints.transparency??null,drawOrder:null,highlightArray:null,emphasizeSelection:false,selectionMutedOpacity:1,alphaThreshold:overlayPoints.alphaThreshold??DEFAULT_ALPHA_THRESHOLD})}function rasterizePointsWebgl({positions,dimension,colors,transparency=null,drawOrder=null,renderState,outputWidthPx,outputHeightPx,pointSizePx,overlayPoints=null,highlightArray=null,edges=null,emphasizeSelection=false,selectionMutedOpacity=.15,alphaThreshold=DEFAULT_ALPHA_THRESHOLD,viewRect01,pointLayers=null,paper=null,pageLayers=[]}){requireFigurePointLayers(pointLayers,"Figure-export point layers");const rasterEdges=requireRasterEdges(edges);if(paper!==null&&!((Array.isArray(paper)||paper instanceof Float32Array)&&paper.length===3&&Array.from(paper).every(channel=>channel>=0&&channel<=1))){throw new ContractError("raster-paper-color","Figure-export paper is null or three channels from 0 to 1.")}if(!renderState||typeof renderState!=="object"){throw new ContractError("raster-render-state","Figure-export renderState is required.")}if(dimension!==1&&dimension!==2&&dimension!==3){throw Object.assign(new RangeError("Figure-export position dimension must be exactly 1, 2, or 3."),{code:"raster-dimension"})}if(!(positions instanceof Float32Array)||positions.length%dimension!==0){throw new ContractError("raster-positions","Figure-export positions must be a Float32Array with dimension values per point.")}const pointCount=positions.length/dimension;assertDrawOrder(drawOrder,{pointCount});if(!(colors instanceof Uint8Array)||colors.length!==pointCount*4){throw new ContractError("raster-colors","Figure-export colors must be a Uint8Array with exactly four values per point.")}if(transparency!==null&&(!(transparency instanceof Uint8Array)||transparency.length!==pointCount)){throw new ContractError("raster-transparency","Figure-export transparency must be null or one Uint8 value per point.")}if(highlightArray!==null&&(!(highlightArray instanceof Uint8Array)||highlightArray.length!==pointCount)){throw new ContractError("raster-highlights","Figure-export highlightArray must be null or one Uint8 value per point.")}for(const key of["mvpMatrix","viewMatrix","modelMatrix","projectionMatrix"]){if(!(renderState[key]instanceof Float32Array)||renderState[key].length!==16){throw new ContractError("raster-matrix",`Figure-export renderState.${key} must be a 16-value Float32Array.`)}}for(const key of["fov","pointSize","sizeAttenuation","lightingStrength","fogDensity","fogNear","fogFar"]){if(!Number.isFinite(renderState[key])){throw new ContractError("raster-number",`Figure-export renderState.${key} must be a finite number.`)}}if(typeof renderState.antialias!=="boolean"){throw new ContractError("raster-antialias","Figure-export renderState.antialias must be an exact boolean.")}if(renderState.fogNear<0||renderState.fogFar<renderState.fogNear){throw Object.assign(new RangeError("Figure-export renderState fog range must satisfy 0 <= fogNear <= fogFar."),{code:"raster-fog-range"})}for(const key of["viewportWidth","viewportHeight"]){if(!Number.isInteger(renderState[key])||renderState[key]<=0){throw Object.assign(new RangeError(`Figure-export renderState.${key} must be a positive integer.`),{code:"raster-whole-number"})}}for(const key of["bgColor","fogColor","lightDir","cameraPosition"]){const value=renderState[key];if(!(Array.isArray(value)||value instanceof Float32Array)||value.length!==3||Array.from(value).some(entry=>!Number.isFinite(entry))){throw new ContractError("raster-vector",`Figure-export renderState.${key} must contain exactly three finite numbers.`)}}if(!Number.isFinite(renderState.pointSizeMax)||renderState.pointSizeMax<=0){throw Object.assign(new RangeError("Figure-export renderState.pointSizeMax must be a finite positive number."),{code:"raster-point-size-cap"})}const pixelRatio=requirePointPixelRatio(renderState.pixelRatio,"Figure-export renderState.pixelRatio");pickShaderSources(renderState.shaderQuality,dimension);const ink=requireRasterInk(renderState.ink,renderState.shaderQuality,pointCount);for(const[name,value]of[["outputWidthPx",outputWidthPx],["outputHeightPx",outputHeightPx]]){if(!Number.isInteger(value)||value<=0){throw Object.assign(new RangeError(`Figure-export ${name} must be a positive integer.`),{code:"raster-whole-number"})}}if(!Number.isFinite(pointSizePx)||pointSizePx<=0){throw Object.assign(new RangeError("Figure-export pointSizePx must be a finite positive number."),{code:"raster-point-size"})}if(typeof emphasizeSelection!=="boolean"){throw new ContractError("raster-emphasis-flag","Figure-export emphasizeSelection must be a boolean.")}if(!(renderState.highlightTint>=0&&renderState.highlightTint<=1)){throw Object.assign(new RangeError("Figure-export renderState.highlightTint must be a share from 0 to 1."),{code:"raster-highlight-tint"})}const tint=Float32Array.of(...renderState.bgColor,emphasizeSelection?0:renderState.highlightTint);if(!Number.isFinite(selectionMutedOpacity)||selectionMutedOpacity<0||selectionMutedOpacity>1){throw Object.assign(new RangeError("Figure-export selectionMutedOpacity must be between 0 and 1."),{code:"raster-muted-opacity"})}if(!Number.isFinite(alphaThreshold)||alphaThreshold<0||alphaThreshold>1){throw Object.assign(new RangeError("Figure-export alphaThreshold must be between 0 and 1."),{code:"raster-alpha-threshold"})}const viewRect=assertNormalizedRect01(viewRect01,"Figure-export raster viewRect01");const packed=ink===null?packBuffers({positions,dimension,colors,colorAlpha:"layer",transparency,drawOrder,highlightArray,emphasizeSelection,selectionMutedOpacity,alphaThreshold,pointLayers}):packInkBuffers({positions,dimension,colors,transparency,drawOrder,highlightArray,emphasizeSelection,alphaThreshold,pointLayers,values:ink.values});const outW=outputWidthPx;const outH=outputHeightPx;const context=acquireRasterContext();const{canvas,gl,multisample}=context;try{configureExactDrawingBuffer(gl,canvas,outW,outH)}catch(error){shrinkRasterCanvas(canvas);throw error}const{vs,fs,quality,depth}=pickShaderSources(renderState.shaderQuality,dimension);let program=null;let highlightProgram=null;const passes=[];let dummyAlphaTex=null;let dummyLodIndexTex=null;let inkPass=null;let inkValuesTex=null;let centroidProgram=null;let edgePass=null;let frameTarget=null;const frames=[];let lastFrameLayer="cells";let rasterizationError=null;try{const centroids=packOverlayPoints(overlayPoints);const highlightOverlay=buildHighlightOverlayBuffers({positions,dimension,highlightArray,transparency,drawOrder,alphaThreshold,layerColors:pointLayers===null?null:colors});beginMultisampledPass(gl,multisample,renderState.antialias,outW,outH);program=rasterProgram(context,vs,fs);gl.useProgram(program);if(depth){gl.enable(gl.DEPTH_TEST)}else{gl.disable(gl.DEPTH_TEST)}gl.depthFunc(gl.LEQUAL);configureStraightAlphaBlending(gl);const srcViewportW=renderState.viewportWidth;const srcViewportH=renderState.viewportHeight;const s=Math.min(outW/(viewRect.width*srcViewportW),outH/(viewRect.height*srcViewportH));const zoom=viewRectClipTransform(viewRect);const mvpMatrix=multiplyMat4(zoom,renderState.mvpMatrix);const projectionMatrix=multiplyMat4(zoom,renderState.projectionMatrix);gl.viewport(0,0,outW,outH);const pointPass=uploadPointPass(gl,positionsForGpu(packed.positions,packed.dimension),packed.dimension,packed.colors,packed.count,"Figure-export point");passes.push(pointPass);const u=name=>gl.getUniformLocation(program,name);const setMat4=(loc,mat)=>{if(loc)gl.uniformMatrix4fv(loc,false,mat)};const setF1=(loc,v)=>{if(loc)gl.uniform1f(loc,v)};const setI1=(loc,v)=>{if(loc)gl.uniform1i(loc,v)};const setV3=(loc,v)=>{if(loc&&v)gl.uniform3fv(loc,v)};const fov=renderState.fov;const sizeAttenuation=renderState.sizeAttenuation;const pointSize=pointSizePx;const shaderFrame={modelView:new Float32Array(16),halfDir:new Float32Array(3)};const pointScale=writePointShaderFrame(shaderFrame,renderState.viewMatrix,renderState.modelMatrix,renderState.lightDir,srcViewportH,fov);setMat4(u("u_mvpMatrix"),mvpMatrix);setMat4(u("u_modelViewMatrix"),shaderFrame.modelView);setMat4(u("u_projectionMatrix"),projectionMatrix);const pointSizeUniform=u("u_pointSize");setF1(pointSizeUniform,pointSize);const pointSizeMax=exportPointSizeMax(context.gpuPointSizeMax,renderState.pointSizeMax,s);setF1(u("u_pointSizeMax"),pointSizeMax);setF1(u("u_pointPixelRatio"),pixelRatio);setF1(u("u_sizeAttenuation"),sizeAttenuation);setF1(u("u_pointScale"),pointScale);setI1(u("u_useAlphaTex"),0);setI1(u("u_orderedSlots"),0);const units=ink===null?POINT_LOOK_UNITS:INK_POINT_UNITS;dummyAlphaTex=gl.createTexture();if(!dummyAlphaTex){throw Object.assign(new Error("Figure-export dummy alpha-texture allocation failed."),{code:"gpu-texture-creation"})}gl.activeTexture(gl.TEXTURE0+units.alpha);gl.bindTexture(gl.TEXTURE_2D_ARRAY,dummyAlphaTex);gl.texParameteri(gl.TEXTURE_2D_ARRAY,gl.TEXTURE_MIN_FILTER,gl.NEAREST);gl.texParameteri(gl.TEXTURE_2D_ARRAY,gl.TEXTURE_MAG_FILTER,gl.NEAREST);gl.texImage3D(gl.TEXTURE_2D_ARRAY,0,gl.R8,1,1,1,0,gl.RED,gl.UNSIGNED_BYTE,new Uint8Array([255]));const alphaTexLoc=u("u_alphaTex");if(alphaTexLoc)gl.uniform1i(alphaTexLoc,units.alpha);dummyLodIndexTex=gl.createTexture();if(!dummyLodIndexTex){throw Object.assign(new Error("Figure-export dummy LOD-texture allocation failed."),{code:"gpu-texture-creation"})}gl.activeTexture(gl.TEXTURE0+units.slots);gl.bindTexture(gl.TEXTURE_2D_ARRAY,dummyLodIndexTex);gl.texParameteri(gl.TEXTURE_2D_ARRAY,gl.TEXTURE_MIN_FILTER,gl.NEAREST);gl.texParameteri(gl.TEXTURE_2D_ARRAY,gl.TEXTURE_MAG_FILTER,gl.NEAREST);gl.texImage3D(gl.TEXTURE_2D_ARRAY,0,gl.R32UI,1,1,1,0,gl.RED_INTEGER,gl.UNSIGNED_INT,new Uint32Array([0]));const lodIndexTexLoc=u("u_lodIndexTex");if(lodIndexTexLoc)gl.uniform1i(lodIndexTexLoc,units.slots);if(ink!==null){gl.activeTexture(gl.TEXTURE0+INK_POINT_UNITS.values);if(packed.values!==null&&packed.count>0){const plan=planLinearTextureFor(gl,packed.count);inkValuesTex=gl.createTexture();if(!inkValuesTex)throw Object.assign(new Error("Figure-export ink color-map positions could not be allocated."),{code:"gpu-buffer-creation"});gl.bindTexture(gl.TEXTURE_2D_ARRAY,inkValuesTex);allocateLinearTexture(gl,gl.R32F,plan);writeLinearTextureRows(gl,plan,gl.RED,gl.FLOAT,packed.values,1);const code=gl.getError();if(code!==gl.NO_ERROR){throw Object.assign(new RangeError(`The color-map positions of ${formatCountOf(packed.count,"point")} could not be stored on the GPU (WebGL error 0x${code.toString(16)}).`),{code:"raster-color-map-memory"})}setLinearLayoutUniform(gl,u("u_valueLayout"),plan)}else{gl.bindTexture(gl.TEXTURE_2D_ARRAY,dummyAlphaTex)}setI1(u("u_valueTex"),INK_POINT_UNITS.values);setI1(u("u_inkMix"),INK_MIXES[ink.mix])}const fogNear=renderState.fogNear;const fogFar=renderState.fogFar;const fogDensity=renderState.fogDensity;const lightingStrength=renderState.lightingStrength;const lightDir=renderState.lightDir;if(SHADER_QUALITY_TRAITS[quality].fog){writeFogUniforms(gl,u("u_fogNear"),u("u_fogScale"),fogDensity,fogNear,fogFar)}if(SHADER_QUALITY_TRAITS[quality].sphere){setF1(u("u_lightingStrength"),lightingStrength);setV3(u("u_lightDir"),lightDir);setV3(u("u_halfDir"),shaderFrame.halfDir);setF1(u("u_invCenterShade"),shaderFrame.invCenterShade);setV3(u("u_fogColor"),renderState.fogColor)}const drawings={cells:()=>{const opaquePass=quality==="sculpted"&&depth;if(opaquePass){const multisampled=multisample.isMultisampledThisFrame();enterOpaquePointBlending(gl,multisampled);setF1(u("u_coverageFloor"),multisampled?0:.5)}setI1(u("u_drawPass"),0);setF1(u("u_yieldDepth"),0);const tintLocation=u("u_tint");if(tintLocation)gl.uniform4fv(tintLocation,tint);const readPointSize=pointSize*(pointLayers===null?1:pointLayers.readScale);if(packed.layers[0]?.layer===UNREAD_ALPHA_BYTE)setF1(pointSizeUniform,readPointSize);if(ink===null){drawPointPass(pointPass,packed.layers,{setYield:diameters=>setF1(u("u_yieldDepth"),diameters/s),setUnread:unread=>{setF1(pointSizeUniform,unread?pointSize:readPointSize);if(SHADER_QUALITY_TRAITS[quality].sphere)setF1(u("u_lightingStrength"),unread?0:lightingStrength);if(depth)gl.depthMask(!unread)}})}else if(packed.count>0){inkPass=new InkPass(gl);drawInkPass(gl,inkPass,{pass:pointPass,packed,ink,weights:rasterInkWeights(colors,pointCount,pointLayers),pointLayers,background:renderState.bgColor,tint,width:outW,height:outH,pixelRatio:pixelRatio*s,setWeight:weight=>setF1(u("u_inkWeight"),weight),setPointSize:unread=>setF1(pointSizeUniform,unread?pointSize:readPointSize),setSlotBase:first=>setI1(u("u_slotBase"),first)})}if(opaquePass){gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);configureStraightAlphaBlending(gl)}},"tissue-image":null,highlights:highlightOverlay===null||highlightOverlay.count===0?null:()=>{highlightProgram=rasterProgram(context,HP_VS_HIGHLIGHT,HP_FS_HIGHLIGHT);gl.useProgram(highlightProgram);const highlightPass=uploadPointPass(gl,highlightOverlay.positions,highlightOverlay.dimension,highlightOverlay.colors,highlightOverlay.count,"Figure-export highlight");passes.push(highlightPass);const layerLocation=gl.getAttribLocation(highlightProgram,"a_cellLayer");highlightPass.colors.segments.forEach(({buffer},index)=>{gl.bindVertexArray(highlightPass.arrays.vaos[index]);bindByteAttribute(gl,layerLocation,buffer,4,HIGHLIGHT_LAYER_OFFSET)});gl.bindVertexArray(null);gl.bindBuffer(gl.ARRAY_BUFFER,null);const hu=name=>gl.getUniformLocation(highlightProgram,name);const setHMat4=(loc,mat)=>{if(loc)gl.uniformMatrix4fv(loc,false,mat)};const setHF1=(loc,v)=>{if(loc)gl.uniform1f(loc,v)};const setHV3=(loc,v)=>{if(loc&&v)gl.uniform3fv(loc,v)};setHMat4(hu("u_modelViewMatrix"),shaderFrame.modelView);setHMat4(hu("u_projectionMatrix"),projectionMatrix);setHF1(hu("u_pointSize"),pointSize*(pointLayers===null?1:pointLayers.readScale));setHF1(hu("u_unreadPointSize"),pointSize);setHF1(hu("u_pointSizeMax"),pointSizeMax);setHF1(hu("u_pointPixelRatio"),pixelRatio);setHF1(hu("u_sizeAttenuation"),sizeAttenuation);setHF1(hu("u_pointScale"),pointScale);const style=HIGHLIGHT_STYLES_BY_QUALITY[quality];setHF1(hu("u_gpuPointSizeMax"),context.gpuPointSizeMax??pointSizeMax*style.scale);setHF1(hu("u_pixelsPerScreenPixel"),s);setHF1(hu("u_highlightScale"),style.scale);setHV3(hu("u_highlightColor"),HIGHLIGHT_COLOR);setHV3(hu("u_highlightRingColor"),HIGHLIGHT_RING_COLOR);setHF1(hu("u_ringWidth"),style.ringWidth);setHF1(hu("u_ringStyle"),style.ringStyle);setHF1(hu("u_time"),0);setHF1(hu("u_glow"),highlightGlowAt(0));writeFogUniforms(gl,hu("u_fogNear"),hu("u_fogScale"),fogDensity,fogNear,fogFar);setHF1(hu("u_lightingStrength"),lightingStrength);setHV3(hu("u_lightDir"),lightDir);setHV3(hu("u_halfDir"),shaderFrame.halfDir);gl.enable(gl.DEPTH_TEST);configureStraightAlphaBlending(gl);try{gl.depthMask(false);drawPointPass(highlightPass,singleLayer(highlightOverlay.count))}finally{gl.depthMask(true)}},edges:rasterEdges===null?null:()=>{const edgeWidth=drawnLineWidth(rasterEdges.lineWidth,pixelRatio)*s;const edgeProgram=rasterProgram(context,EDGE_LINE_VS_SOURCE,EDGE_LINE_FS_SOURCE);edgePass={quads:null,vertices:null,vertexArray:null};edgePass.quads=createEdgeQuads(gl);edgePass.vertices=gl.createBuffer();edgePass.vertexArray=gl.createVertexArray();if(!edgePass.vertices||!edgePass.vertexArray){throw Object.assign(new Error("Figure-export connectivity edges could not allocate their buffers."),{code:"gpu-buffer-creation"})}gl.bindVertexArray(edgePass.vertexArray);bindEdgeDrawAttributes(gl,edgePass.quads,edgePass.vertices);gl.bindVertexArray(null);gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LEQUAL);gl.depthMask(true);const edgeDraw={program:edgeProgram,uniforms:edgeDrawUniformsOf(gl,edgeProgram),vertexArray:edgePass.vertexArray,drawBuffer:edgePass.vertices,recordsPerEdge:CONNECTIVITY_EDGE_CORNERS};const edgeFrame={mvpMatrix,modelViewMatrix:shaderFrame.modelView,widthPx:outW,heightPx:outH,lineWidth:edgeWidth,pixelRatio:1,lineColor:rasterEdges.color,lineAlpha:rasterEdges.alpha*Math.min(1,edgeWidth),fogDensity,fogNear,fogFar};const wordsAtOnce=EDGES_AS_VERTICES*CONNECTIVITY_RECORD_WORDS;for(let first=0;first<rasterEdges.records.length;first+=wordsAtOnce){const records=rasterEdges.records.subarray(first,first+wordsAtOnce);gl.bindBuffer(gl.ARRAY_BUFFER,edgePass.vertices);gl.bufferData(gl.ARRAY_BUFFER,gatherConnectivityVertices(records,positions,dimension),gl.STREAM_DRAW);gl.bindBuffer(gl.ARRAY_BUFFER,null);drawConnectivityEdges(gl,{...edgeDraw,count:records.length/CONNECTIVITY_RECORD_WORDS},edgeFrame)}},"vector-field":null,paga:null,centroids:centroids===null||centroids.count===0?null:()=>{const centroidPass=uploadPointPass(gl,centroids.positions,3,centroids.colors,centroids.count,"Figure-export overlay");passes.push(centroidPass);centroidProgram=rasterProgram(context,CENTROID_VS,CENTROID_FS);gl.useProgram(centroidProgram);const cu=name=>gl.getUniformLocation(centroidProgram,name);setMat4(cu("u_mvpMatrix"),mvpMatrix);setMat4(cu("u_viewMatrix"),renderState.viewMatrix);setMat4(cu("u_modelMatrix"),renderState.modelMatrix);setF1(cu("u_pointSize"),overlayPoints.pointSizePx);setF1(cu("u_sizeAttenuation"),sizeAttenuation);setF1(cu("u_pointScale"),pointScale);setF1(cu("u_pointSizeMax"),pointSizeMax);setF1(cu("u_pointPixelRatio"),pixelRatio);setF1(cu("u_lightingStrength"),lightingStrength);gl.uniform3fv(cu("u_outlineColor"),centroidOutlineColorFor(renderState.bgColor));gl.enable(gl.DEPTH_TEST);gl.depthMask(true);configureStraightAlphaBlending(gl);drawPointPass(centroidPass,singleLayer(centroids.count))}};const planned=layersOfFrames(drawings,pageLayers);if(planned.length>1&&!multisample.isMultisampledThisFrame()){frameTarget=createFrameTarget(gl,outW,outH)}planned.forEach((layers,index)=>{if(index===0){if(paper===null)gl.clearColor(0,0,0,0);else gl.clearColor(paper[0],paper[1],paper[2],1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT)}else{frames.push({layer:lastFrameLayer,raster:canvas.transferToImageBitmap()});if(frameTarget===null)multisample.beginFrame(outW,outH);else frameTarget.bind();gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT)}lastFrameLayer=layers[0];for(const layer of layers)drawings[layer]();if(frameTarget===null)multisample.resolveFrame(outW,outH,null);else frameTarget.toCanvas()});gl.flush()}catch(error){rasterizationError=Object.assign(new Error(`Figure-export WebGL2 point rasterization failed: ${error.message}`,{cause:error}),{code:"raster-failed"})}const cleanupErrors=[];const cleanup=(operation,fn)=>{try{fn()}catch(error){cleanupErrors.push(Object.assign(new Error(`Figure-export WebGL2 cleanup failed during ${operation}: ${error.message}`,{cause:error}),{code:"raster-cleanup"}))}};cleanup("array-buffer unbind",()=>gl.bindBuffer(gl.ARRAY_BUFFER,null));cleanup("vertex-array unbind",()=>gl.bindVertexArray(null));for(const pass of passes)cleanup("point vertex-array deletion",()=>pass.arrays.delete());for(const pass of passes){cleanup("position-buffer deletion",()=>pass.positions.delete());cleanup("color-buffer deletion",()=>pass.colors.delete())}if(edgePass!==null){const{quads,vertices,vertexArray}=edgePass;if(vertexArray)cleanup("edge vertex-array deletion",()=>gl.deleteVertexArray(vertexArray));if(vertices)cleanup("edge vertex-buffer deletion",()=>gl.deleteBuffer(vertices));if(quads)cleanup("edge quads deletion",()=>deleteEdgeQuads(gl,quads))}if(dummyAlphaTex)cleanup("alpha-texture deletion",()=>deleteTextureTracked(gl,dummyAlphaTex));if(dummyLodIndexTex)cleanup("LOD-index-texture deletion",()=>deleteTextureTracked(gl,dummyLodIndexTex));if(inkValuesTex)cleanup("ink color-map positions deletion",()=>deleteTextureTracked(gl,inkValuesTex));if(inkPass)cleanup("ink pass deletion",()=>inkPass.delete());cleanup("program release",()=>gl.useProgram(null));cleanup("multisampled target release",()=>{multisample.setEnabled(false);gl.bindFramebuffer(gl.FRAMEBUFFER,null)});if(frameTarget!==null)cleanup("frame target release",()=>frameTarget.delete());const failures=[...rasterizationError?[rasterizationError]:[],...cleanupErrors];if(failures.length===0){try{frames.push({layer:lastFrameLayer,raster:canvas.transferToImageBitmap()})}catch(error){failures.push(Object.assign(new Error(`Figure-export WebGL2 frame transfer failed: ${error.message}`,{cause:error}),{code:"raster-frame-transfer"}))}}shrinkRasterCanvas(canvas);if(failures.length>0)for(const{raster}of frames)raster.close();if(failures.length===1)throw failures[0];if(failures.length>1){throw new AggregateError(failures,"Figure-export WebGL2 rasterization and cleanup failed.")}return frames}var HOST_LITTLE_ENDIAN=new Uint8Array(Uint32Array.of(1).buffer)[0]===1;var TABLES=(()=>{const tables=new Uint32Array(16*256);for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?3988292384^c>>>1:c>>>1;tables[n]=c>>>0}for(let n=0;n<256;n++){let c=tables[n];for(let t=1;t<16;t++){c=tables[c&255]^c>>>8;tables[t*256+n]=c>>>0}}return tables})();function step16(t,a,b,c,d){return t[3840+(a&255)]^t[3584+(a>>>8&255)]^t[3328+(a>>>16&255)]^t[3072+(a>>>24)]^t[2816+(b&255)]^t[2560+(b>>>8&255)]^t[2304+(b>>>16&255)]^t[2048+(b>>>24)]^t[1792+(c&255)]^t[1536+(c>>>8&255)]^t[1280+(c>>>16&255)]^t[1024+(c>>>24)]^t[768+(d&255)]^t[512+(d>>>8&255)]^t[256+(d>>>16&255)]^t[d>>>24]}function crc32(bytes,previous=0){const t=TABLES;let crc=~previous>>>0;let i=0;const length=bytes.length;if(HOST_LITTLE_ENDIAN){while(i<length&&(bytes.byteOffset+i&3)!==0)crc=t[(crc^bytes[i++])&255]^crc>>>8;const fast=length-i>>>4<<2;if(fast>0){const words=new Uint32Array(bytes.buffer,bytes.byteOffset+i,fast);for(let w=0;w<fast;w+=4)crc=step16(t,words[w]^crc,words[w+1],words[w+2],words[w+3]);i+=fast*4}}else{const word=at=>bytes[at]|bytes[at+1]<<8|bytes[at+2]<<16|bytes[at+3]<<24;const fast=length-length%16;for(;i<fast;i+=16)crc=step16(t,word(i)^crc,word(i+4),word(i+8),word(i+12))}for(;i<length;i++)crc=t[(crc^bytes[i])&255]^crc>>>8;return~crc>>>0}async function wholeBytes(blob){if(typeof globalThis.FileReader!=="function")return new Uint8Array(await blob.arrayBuffer());return new Uint8Array(await new Promise((resolve,reject)=>{const reader=new FileReader;reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(reader.error);reader.readAsArrayBuffer(blob)}))}var PNG_SIGNATURE=new Uint8Array([137,80,78,71,13,10,26,10]);function isPng(bytes){if(!bytes||bytes.length<PNG_SIGNATURE.length)return false;for(let i=0;i<PNG_SIGNATURE.length;i++){if(bytes[i]!==PNG_SIGNATURE[i])return false}return true}function readU32BE(bytes,offset){return(bytes[offset]<<24|bytes[offset+1]<<16|bytes[offset+2]<<8|bytes[offset+3])>>>0}function writeU32BE(bytes,offset,value){bytes[offset]=value>>>24&255;bytes[offset+1]=value>>>16&255;bytes[offset+2]=value>>>8&255;bytes[offset+3]=value&255}function asciiBytes(value,context){if(typeof value!=="string"||!/^[\x20-\x7e]+$/.test(value)){throw new ContractError("png-metadata-text-ascii",`${context} must be a non-empty printable ASCII string.`)}const out=new Uint8Array(value.length);for(let i=0;i<value.length;i++)out[i]=value.charCodeAt(i);return out}function makeChunk(type,data){const typeBytes=asciiBytes(type,"PNG chunk type");const length=data.length>>>0;const out=new Uint8Array(4+4+length+4);writeU32BE(out,0,length);out.set(typeBytes,4);out.set(data,8);const crc=crc32(out.subarray(4,8+length));writeU32BE(out,8+length,crc);return out}function makeTextChunk(keyword,text){if(typeof keyword!=="string"||keyword.length<1||keyword.length>79){throw new ContractError("png-metadata-keyword-length","PNG metadata keyword must contain 1 through 79 characters.")}if(typeof text!=="string"||text.length===0){throw new ContractError("png-metadata-text-empty","PNG metadata text must be a non-empty string.")}const keyBytes=asciiBytes(keyword,"PNG metadata keyword");const textBytes=new TextEncoder().encode(text);const data=new Uint8Array(keyBytes.length+5+textBytes.length);data.set(keyBytes,0);data[keyBytes.length]=0;data[keyBytes.length+1]=0;data[keyBytes.length+2]=0;data[keyBytes.length+3]=0;data[keyBytes.length+4]=0;data.set(textBytes,keyBytes.length+5);return makeChunk("iTXt",data)}var METRES_PER_INCH=.0254;function makeResolutionChunk(dpi){const perMetre=Math.round(dpi/METRES_PER_INCH);const data=new Uint8Array(9);writeU32BE(data,0,perMetre);writeU32BE(data,4,perMetre);data[8]=1;return makeChunk("pHYs",data)}async function embedPngMetadata(blob,{text,dpi}){if(!(blob instanceof Blob)||blob.type!=="image/png"){throw new ContractError("png-metadata-blob","PNG metadata input must be an image/png Blob.")}if(text===null||typeof text!=="object"||Array.isArray(text)||Object.getPrototypeOf(text)!==Object.prototype){throw new ContractError("png-metadata-record","PNG metadata must be a plain object.")}const entries=Object.entries(text);if(entries.length===0){throw new ContractError("png-metadata-empty","PNG metadata must contain at least one entry.")}if(!Number.isFinite(dpi)||dpi<=0){throw Object.assign(new RangeError("PNG metadata needs the resolution in dots per inch."),{code:"png-metadata-dpi"})}const bytes=await wholeBytes(blob);if(!isPng(bytes)){throw Object.assign(new Error("PNG metadata input has an invalid PNG signature."),{code:"png-signature"})}const kept=[];let offset=8;let headerEnd=-1;let iendOffset=-1;while(offset+8<=bytes.length){const len=readU32BE(bytes,offset);if(len>bytes.length-offset-12){throw Object.assign(new Error("PNG metadata input contains a truncated chunk."),{code:"png-chunk-truncated"})}const type=String.fromCharCode(bytes[offset+4],bytes[offset+5],bytes[offset+6],bytes[offset+7]);const chunkSize=12+len;const expectedCrc=readU32BE(bytes,offset+8+len);const actualCrc=crc32(bytes.subarray(offset+4,offset+8+len));if(expectedCrc!==actualCrc){throw Object.assign(new Error(`PNG metadata input contains an invalid ${type} chunk CRC.`),{code:"png-chunk-crc"})}if(offset===8){if(type!=="IHDR")throw Object.assign(new Error("PNG metadata input does not start with IHDR."),{code:"png-first-chunk"});headerEnd=offset+chunkSize}else if(type==="IEND"){if(len!==0||offset+chunkSize!==bytes.length){throw Object.assign(new Error("PNG metadata input contains an invalid IEND chunk."),{code:"png-end-chunk"})}iendOffset=offset;break}else if(type!=="pHYs"){kept.push(bytes.subarray(offset,offset+chunkSize))}offset+=chunkSize}if(iendOffset<0){throw Object.assign(new Error("PNG metadata input has no IEND chunk."),{code:"png-end-chunk-missing"})}return new Blob([bytes.subarray(0,headerEnd),makeResolutionChunk(dpi),...kept,...entries.map(([keyword,value])=>makeTextChunk(keyword,value)),bytes.subarray(iendOffset)],{type:"image/png"})}var MARKUP_BUFFER_BYTES=1024*1024;function createMarkupSink(){const encoder=new TextEncoder;const buffer=new Uint8Array(MARKUP_BUFFER_BYTES);const parts=[];let used=0;const flush=()=>{if(used===0)return;parts.push(new Blob([buffer.subarray(0,used)]));used=0};return{write(text){if(text.length*3>buffer.length-used)flush();if(text.length*3>buffer.length){parts.push(new Blob([encoder.encode(text)]));return}used+=encoder.encodeInto(text,buffer.subarray(used)).written},finish(){flush();return new Blob(parts)}}}var coordinate=value=>String(Math.round(value*1e3)/1e3);var opacity=value=>String(Math.round(value*1e4)/1e4);function writeSvgEdgeMarkup({idPrefix,...pane}){const plan=planConnectivityFigure(pane);const[r,g,b]=plan.color;const color=`rgb(${r},${g},${b})`;const gradients=createMarkupSink();const lines=createMarkupSink();let drawn=0;let faded=0;plan.forEachEdge((x1,y1,x2,y2,a1,a2)=>{const ends=`x1="${coordinate(x1)}" y1="${coordinate(y1)}" x2="${coordinate(x2)}" y2="${coordinate(y2)}"`;const from=opacity(a1);const to=opacity(a2);if(from===to){lines.write(`<line ${ends} stroke-opacity="${from}"/>`)}else{const id=`${idPrefix}_${drawn}`;gradients.write(`<linearGradient id="${id}" gradientUnits="userSpaceOnUse" ${ends}><stop offset="0" stop-color="${color}" stop-opacity="${from}"/><stop offset="1" stop-color="${color}" stop-opacity="${to}"/></linearGradient>`);lines.write(`<line ${ends} stroke="url(#${id})"/>`);faded++}drawn++});if(drawn===0)return new Blob([]);return new Blob([`<g class="cellucid-edges" fill="none" stroke="${color}" stroke-width="${coordinate(plan.width)}" stroke-linecap="butt">`,...faded===0?[]:["<defs>",gradients.finish(),"</defs>"],lines.finish(),"</g>"])}function isFiniteNumber(value){return typeof value==="number"&&Number.isFinite(value)}function clamp(value,min,max){return Math.max(min,Math.min(max,value))}function paneFrame(renderState){const frame={modelView:new Float32Array(16),halfDir:new Float32Array(3),invCenterShade:1};const pointScale=writePointShaderFrame(frame,renderState.viewMatrix,renderState.modelMatrix,renderState.lightDir,renderState.viewportHeight,renderState.fov);return{modelView:frame.modelView,pointScale}}function createViewportPointDiameter(renderState){const attenuation=renderState?.sizeAttenuation;if(!isFiniteNumber(attenuation)||attenuation<0||attenuation>1){throw Object.assign(new RangeError("Figure-export size attenuation must be a number from 0 to 1."),{code:"figure-size-attenuation"})}if(!isFiniteNumber(renderState.pointSizeMax)||renderState.pointSizeMax<=0){throw Object.assign(new RangeError("Figure-export point size cap must be a finite positive number."),{code:"figure-point-size-cap"})}if(!isFiniteNumber(renderState.pixelRatio)||renderState.pixelRatio<=0){throw Object.assign(new RangeError("Figure-export pixel ratio must be a finite positive number."),{code:"figure-pixel-ratio"})}const{modelView:mv,pointScale}=paneFrame(renderState);const sprite={pointSize:0,pointScale,sizeAttenuation:attenuation,pointSizeMax:renderState.pointSizeMax,pixelRatio:renderState.pixelRatio};return(x,y,z,pointSize)=>{sprite.pointSize=pointSize;return pointSpriteSize(-(mv[2]*x+mv[6]*y+mv[10]*z+mv[14]),sprite)}}function createDrawnDepth(renderState,colors){const{beneath,top}=colorLayersOf(colors);if(beneath===0&&top===255)return(cell,x,y,z,pointSize,ndcDepth)=>ndcDepth;const{modelView:mv,pointScale}=paneFrame(renderState);const diameterAt=createViewportPointDiameter(renderState);const{mvpMatrix:mvp,projectionMatrix}=renderState;return(cell,x,y,z,pointSize,ndcDepth)=>{const yielded=cellLayerYield(colors[cell*4+3],top);if(yielded===0)return ndcDepth;const eyeDepth=-(mv[2]*x+mv[6]*y+mv[10]*z+mv[14]);const back=yielded*diameterAt(x,y,z,pointSize)*eyeDepth/Math.max(100*pointScale,1e-6);const w=mvp[3]*x+mvp[7]*y+mvp[11]*z+mvp[15];return(ndcDepth*w-projectionMatrix[10]*back)/(w-projectionMatrix[11]*back)}}function forEachProjectedPoint({positions,dimension,colors,colorAlpha,transparency=null,renderState,plotRect,pointDiameterViewportPx,drawOrder=null,crop=null,sortByDepth=false,pointLayers=null,highlightArray=null,onPoint,onHighlight}){const alphaIsOpacity=requireColorAlphaMeaning(colorAlpha,"Figure-export projected colors")==="opacity";const layers=alphaIsOpacity?null:requireFigurePointLayers(pointLayers,"Figure-export projected point layers");const unreadRgb=layers===null?null:layers.unreadColor.map(channel=>Math.round(channel*255));const zeroRgb=layers===null?null:layers.zeroColor.map(channel=>Math.round(channel*255));if(!(typeof pointDiameterViewportPx==="number"&&Number.isFinite(pointDiameterViewportPx)&&pointDiameterViewportPx>0)){throw new RangeError("Figure-export point diameter must be a finite positive number.")}const readDiameter=pointDiameterViewportPx*(layers===null?1:layers.readScale);const isUnread=i=>layers!==null&&colors[i*4+3]===UNREAD_ALPHA_BYTE;const isZero=i=>zeroRgb!==null&&colors[i*4+3]===BENEATH_ALPHA_BYTE;if(!positions||!colors||!renderState?.mvpMatrix){return{drawn:0,skipped:0}}const opacityOf=i=>{const raw=transparency?transparency[i]??1:alphaIsOpacity?colors[i*4+3]/255:1;return Number.isFinite(raw)?Math.min(1,Math.max(0,raw)):1};const positionCount=requirePositionArray(positions,dimension,"Figure-export projected positions",{allowEmpty:true});const n=Math.min(positionCount,Math.floor(colors.length/4));assertDrawOrder(drawOrder,{pointCount:positionCount});const mvp=renderState.mvpMatrix;const{source,viewportToPlot}=createPlotPlacement({renderState,plotRect,crop});const origin=viewportToPlot(source.x,source.y);const plotX0=origin.x;const plotY0=origin.y;const scaleX=plotRect.width/source.width;const scaleY=plotRect.height/source.height;const diameterAt=createViewportPointDiameter(renderState);const radiusAt=(x,y,z,pointSize)=>diameterAt(x,y,z,pointSize)*scaleX*.5;const at=[0,0,0];const local=new Float64Array(3);const project=i=>{const ix=i*dimension;at[0]=positions[ix];at[1]=dimension>1?positions[ix+1]:0;at[2]=dimension>2?positions[ix+2]:0;return projectIntoSource(mvp,source,at[0],at[1],at[2],local)};const drawnDepth=alphaIsOpacity?null:createDrawnDepth(renderState,colors);const depthOfDot=i=>drawnDepth===null?local[2]:drawnDepth(i,at[0],at[1],at[2],readDiameter,local[2]);const sequence=markSequence({count:n,drawOrder,colors:alphaIsOpacity?null:colors,isShown:i=>opacityOf(i)>=POINT_VISIBILITY_THRESHOLD,isHighlighted:highlightArray===null?null:i=>highlightArray[i]>=MIN_VISIBLE_ALPHA_BYTE,depthOf:!sortByDepth?null:(i,highlight)=>project(i)?highlight?local[2]:depthOfDot(i):NaN});let written=0;for(const mark of sequence){const highlight=mark>=n;const i=highlight?mark-n:mark;if(!project(i))continue;const px=plotX0+local[0]*scaleX;const py=plotY0+local[1]*scaleY;const unread=isUnread(i);const radius=radiusAt(at[0],at[1],at[2],unread?pointDiameterViewportPx:readDiameter);if(highlight){onHighlight(px,py,radius,i);continue}const alpha=opacityOf(i);const j=i*4;const own=unread?unreadRgb:isZero(i)?zeroRgb:null;if(own!==null)onPoint(px,py,own[0],own[1],own[2],alpha,radius,i,depthOfDot(i));else onPoint(px,py,colors[j],colors[j+1],colors[j+2],alpha,radius,i,depthOfDot(i));written++}return{drawn:written,skipped:Math.max(0,n-written)}}function centroidDiscsOf({positions,colors,renderState,plotRect,pointDiameterViewportPx,crop}){const discs=[];forEachProjectedPoint({positions,dimension:3,colors,colorAlpha:"opacity",renderState,plotRect,pointDiameterViewportPx,crop,sortByDepth:true,onPoint:(x,y,r,g,b,opacity2,radius,index,depth)=>{discs.push({x,y,radius,rgb:[r,g,b],opacity:opacity2,depth,covers:[]})}});return discs}function coverCentroidDiscs(discs,x,y,radius,depth){for(const disc of discs){if(depth<disc.depth&&Math.hypot(x-disc.x,y-disc.y)<radius+disc.radius)disc.covers.push(x,y,radius)}}function createMulberry32(seed){let t=seed>>>0;return function next(){t+=1831565813;let x=Math.imul(t^t>>>15,t|1);x^=x+Math.imul(x^x>>>7,x|61);return((x^x>>>14)>>>0)/4294967296}}function clampInt(value,lo,hi){return clamp(value|0,lo,hi)}function createEmptyReducedViewportPoints(viewportWidth,viewportHeight,scannedSourceCount=0,candidateSourceCount=0){return{x:new Float32Array(0),y:new Float32Array(0),alpha:new Float32Array(0),index:new Uint32Array(0),highlighted:new Uint8Array(0),scannedSourceCount,candidateSourceCount,viewportWidth,viewportHeight}}function apportionDensitySlots(populations,populationTotal,targetTotal){const cellCount=populations.length;const desired=new Uint32Array(cellCount);if(targetTotal===0)return desired;if(!Number.isSafeInteger(populationTotal)||!Number.isSafeInteger(targetTotal)||populationTotal<0||targetTotal<0||targetTotal>populationTotal){throw Object.assign(new RangeError("Figure-export density allocation requires an exact target within its population."),{code:"density-target"})}const remainders=new Float64Array(cellCount);const remainderCells=[];let nonEmptyCells=0;for(let cell=0;cell<cellCount;cell++){if(populations[cell]>0)nonEmptyCells++}const reserveOnePerCell=targetTotal>=nonEmptyCells;const reservedTotal=reserveOnePerCell?nonEmptyCells:0;const remainingTarget=targetTotal-reservedTotal;const remainingPopulation=populationTotal-reservedTotal;let desiredSum=0;for(let cell=0;cell<cellCount;cell++){const population=populations[cell];if(!population)continue;const reserved=reserveOnePerCell?1:0;const weight=population-reserved;const exactExtra=remainingTarget>0&&remainingPopulation>0?weight/remainingPopulation*remainingTarget:0;const extra=Math.floor(exactExtra);const keep=reserved+extra;desired[cell]=keep;desiredSum+=keep;if(keep<population){remainders[cell]=exactExtra-extra;remainderCells.push(cell)}}let unallocated=targetTotal-desiredSum;if(unallocated>0){remainderCells.sort((cellA,cellB)=>{const remainderDifference=remainders[cellB]-remainders[cellA];return remainderDifference||cellA-cellB});for(let remainderIndex=0;remainderIndex<remainderCells.length&&unallocated>0;remainderIndex++){desired[remainderCells[remainderIndex]]++;unallocated--}}if(unallocated!==0){throw Object.assign(new Error("Figure-export density allocation could not satisfy the exact target."),{code:"density-target-not-met"})}return desired}function reducePointsByDensity({positions,dimension,transparency=null,highlightArray=null,highlightedIndices=null,renderState,targetCount,crop=null,gridSize=160,maxScanPoints=null,seed=1337}){if(!positions||!renderState?.mvpMatrix){return createEmptyReducedViewportPoints(renderState?.viewportWidth||1,renderState?.viewportHeight||1)}const n=requirePositionArray(positions,dimension,"Figure-export density positions",{allowEmpty:true});const requestedTotal=Number.isFinite(targetCount)?Math.max(0,Math.floor(targetCount)):0;if(maxScanPoints!==null&&(!Number.isSafeInteger(maxScanPoints)||maxScanPoints<1)){throw Object.assign(new RangeError("Figure-export density maxScanPoints must be null or a positive safe integer."),{code:"density-scan-points"})}if(highlightArray!==null&&(!(highlightArray instanceof Uint8Array)||highlightArray.length!==n)){throw new ContractError("density-highlights","Figure-export density highlightArray must be null or one exact Uint8 value per source point.")}if(highlightedIndices!==null&&(highlightArray===null||!Array.isArray(highlightedIndices)&&!(highlightedIndices instanceof Uint32Array))){throw new ContractError("density-highlighted-cells","Figure-export density highlightedIndices require highlightArray and must be an Array or Uint32Array.")}let sparseHighlightIds=null;if(highlightedIndices!==null&&highlightedIndices.length<=requestedTotal){sparseHighlightIds=new Set;for(const pointIndex of highlightedIndices){if(!Number.isSafeInteger(pointIndex)||pointIndex<0||pointIndex>=n||sparseHighlightIds.has(pointIndex)||highlightArray[pointIndex]<MIN_VISIBLE_ALPHA_BYTE){throw Object.assign(new RangeError("Figure-export density highlightedIndices must be unique visible highlight IDs in the current source generation."),{code:"density-highlighted-cell"})}sparseHighlightIds.add(pointIndex)}}const primaryScanCount=maxScanPoints===null?n:Math.min(n,maxScanPoints);const scanBaseStep=primaryScanCount===0?0:Math.floor(n/primaryScanCount);const scanRemainderStep=primaryScanCount===0?0:n%primaryScanCount;const mvp=renderState.mvpMatrix;const source=figureSourceRect({renderState,crop});const effW=source.width;const effH=source.height;const local=new Float64Array(3);if(requestedTotal===0){return createEmptyReducedViewportPoints(effW,effH,0,n)}const cols=clampInt(gridSize,32,512);const rows=clampInt(gridSize,32,512);const cellCount=cols*rows;const counts=new Uint32Array(cellCount);const highlightCounts=highlightArray===null?null:new Uint32Array(cellCount);const stridedHighlightIds=sparseHighlightIds!==null&&primaryScanCount<n?new Set:null;let visibleTotal=0;let visibleHighlightTotal=0;let supplementalScanCount=0;let nextCell=0;let scanRemainder=0;for(let sampleIndex=0;sampleIndex<primaryScanCount;sampleIndex++){const i=nextCell;nextCell+=scanBaseStep;scanRemainder+=scanRemainderStep;if(scanRemainder>=primaryScanCount){nextCell++;scanRemainder-=primaryScanCount}const isHighlighted=highlightArray!==null&&highlightArray[i]>=MIN_VISIBLE_ALPHA_BYTE;if(isHighlighted&&stridedHighlightIds!==null){stridedHighlightIds.add(i)}const rawAlpha=transparency?transparency[i]??1:1;let a=Number.isFinite(rawAlpha)?rawAlpha:1;if(a<0)a=0;else if(a>1)a=1;if(a<POINT_VISIBILITY_THRESHOLD)continue;const ix=i*dimension;const x=positions[ix];const y=dimension>1?positions[ix+1]:0;const z=dimension>2?positions[ix+2]:0;if(!projectIntoSource(mvp,source,x,y,z,local))continue;const vx=local[0];const vy=local[1];const cx=clampInt(vx/effW*cols,0,cols-1);const cy=clampInt(vy/effH*rows,0,rows-1);const cell=cy*cols+cx;counts[cell]++;if(isHighlighted){highlightCounts[cell]++;visibleHighlightTotal++}visibleTotal++}if(stridedHighlightIds!==null){for(const i of sparseHighlightIds){if(stridedHighlightIds.has(i))continue;supplementalScanCount++;if(i>=n)continue;const rawAlpha=transparency?transparency[i]??1:1;let a=Number.isFinite(rawAlpha)?rawAlpha:1;if(a<0)a=0;else if(a>1)a=1;if(a<POINT_VISIBILITY_THRESHOLD)continue;const ix=i*dimension;const x=positions[ix];const y=dimension>1?positions[ix+1]:0;const z=dimension>2?positions[ix+2]:0;if(!projectIntoSource(mvp,source,x,y,z,local))continue;const vx=local[0];const vy=local[1];const cx=clampInt(vx/effW*cols,0,cols-1);const cy=clampInt(vy/effH*rows,0,rows-1);const cell=cy*cols+cx;counts[cell]++;highlightCounts[cell]++;visibleTotal++;visibleHighlightTotal++}}if(visibleTotal<=0){return createEmptyReducedViewportPoints(effW,effH,primaryScanCount+supplementalScanCount,n)}const desiredTotal=Math.min(requestedTotal,visibleTotal);if(desiredTotal===0){return createEmptyReducedViewportPoints(effW,effH,primaryScanCount+supplementalScanCount,n)}let highlightDesired=new Uint32Array(cellCount);let regularDesired;if(highlightCounts!==null&&visibleHighlightTotal>0){if(visibleHighlightTotal<=desiredTotal){highlightDesired=highlightCounts;const regularCounts=new Uint32Array(cellCount);for(let cell=0;cell<cellCount;cell++){regularCounts[cell]=counts[cell]-highlightCounts[cell]}regularDesired=apportionDensitySlots(regularCounts,visibleTotal-visibleHighlightTotal,desiredTotal-visibleHighlightTotal)}else{highlightDesired=apportionDensitySlots(highlightCounts,visibleHighlightTotal,desiredTotal);regularDesired=new Uint32Array(cellCount)}}else{regularDesired=apportionDensitySlots(counts,visibleTotal,desiredTotal)}const offsets=new Uint32Array(cellCount);let cursor=0;for(let c=0;c<cellCount;c++){offsets[c]=cursor;cursor+=highlightDesired[c]+regularDesired[c]}const outCount=cursor;if(outCount!==desiredTotal){throw Object.assign(new Error("Figure-export density quotas do not match the exact output target."),{code:"density-quotas"})}const outX=new Float32Array(outCount);const outY=new Float32Array(outCount);const outA=new Float32Array(outCount);const outIndex=new Uint32Array(outCount);const outHighlighted=new Uint8Array(outCount);const seenHighlights=new Uint32Array(cellCount);const seenRegular=new Uint32Array(cellCount);const rnd=createMulberry32(seed);nextCell=0;scanRemainder=0;for(let sampleIndex=0;sampleIndex<primaryScanCount;sampleIndex++){const i=nextCell;nextCell+=scanBaseStep;scanRemainder+=scanRemainderStep;if(scanRemainder>=primaryScanCount){nextCell++;scanRemainder-=primaryScanCount}const isHighlighted=highlightArray!==null&&highlightArray[i]>=MIN_VISIBLE_ALPHA_BYTE;const rawAlpha=transparency?transparency[i]??1:1;let a=Number.isFinite(rawAlpha)?rawAlpha:1;if(a<0)a=0;else if(a>1)a=1;if(a<POINT_VISIBILITY_THRESHOLD)continue;const ix=i*dimension;const x=positions[ix];const y=dimension>1?positions[ix+1]:0;const z=dimension>2?positions[ix+2]:0;if(!projectIntoSource(mvp,source,x,y,z,local))continue;const vx=local[0];const vy=local[1];const cx=clampInt(vx/effW*cols,0,cols-1);const cy=clampInt(vy/effH*rows,0,rows-1);const cell=cy*cols+cx;const desired=isHighlighted?highlightDesired:regularDesired;const seen=isHighlighted?seenHighlights:seenRegular;const want=desired[cell];if(!want)continue;const k=++seen[cell];let slot;if(k<=want){slot=offsets[cell]+(isHighlighted?0:highlightDesired[cell])+(k-1)}else{const j=Math.floor(rnd()*k);if(j>=want)continue;slot=offsets[cell]+(isHighlighted?0:highlightDesired[cell])+j}outX[slot]=vx;outY[slot]=vy;outA[slot]=a;outIndex[slot]=i;outHighlighted[slot]=isHighlighted?highlightArray[i]:0}if(stridedHighlightIds!==null){for(const i of sparseHighlightIds){if(stridedHighlightIds.has(i)||i>=n)continue;const rawAlpha=transparency?transparency[i]??1:1;let a=Number.isFinite(rawAlpha)?rawAlpha:1;if(a<0)a=0;else if(a>1)a=1;if(a<POINT_VISIBILITY_THRESHOLD)continue;const ix=i*dimension;const x=positions[ix];const y=dimension>1?positions[ix+1]:0;const z=dimension>2?positions[ix+2]:0;if(!projectIntoSource(mvp,source,x,y,z,local))continue;const vx=local[0];const vy=local[1];const cx=clampInt(vx/effW*cols,0,cols-1);const cy=clampInt(vy/effH*rows,0,rows-1);const cell=cy*cols+cx;const want=highlightDesired[cell];if(!want)continue;const k=++seenHighlights[cell];let slot;if(k<=want){slot=offsets[cell]+(k-1)}else{const replacementIndex=Math.floor(rnd()*k);if(replacementIndex>=want)continue;slot=offsets[cell]+replacementIndex}outX[slot]=vx;outY[slot]=vy;outA[slot]=a;outIndex[slot]=i;outHighlighted[slot]=highlightArray[i]}}return{x:outX,y:outY,alpha:outA,index:outIndex,highlighted:outHighlighted,scannedSourceCount:primaryScanCount+supplementalScanCount,candidateSourceCount:n,viewportWidth:effW,viewportHeight:effH}}var HIGHLIGHT_RGB=Object.freeze(HIGHLIGHT_COLOR.map(channel=>Math.round(channel*255)));var HIGHLIGHT_CSS=`rgb(${HIGHLIGHT_RGB.join(", ")})`;function createFogEvaluator(renderState){if(renderState===null||typeof renderState!=="object")return null;const traits=SHADER_QUALITY_TRAITS[renderState.shaderQuality];if(traits===void 0||traits.fog!==true)return null;const fogDensity=renderState.fogDensity;const fogNear=renderState.fogNear;const fogFar=renderState.fogFar;const fogColor=renderState.fogColor;const view=renderState.viewMatrix;const model=renderState.modelMatrix;if(!Number.isFinite(fogDensity)||!Number.isFinite(fogNear)||!Number.isFinite(fogFar)||!(fogColor?.length>=3)||!(view?.length===16)||!(model?.length===16)){return null}const scale=fogScale(fogDensity,fogNear,fogFar);if(scale===0)return null;const mv=new Float64Array(16);for(let column=0;column<4;column++){for(let row=0;row<4;row++){let sum=0;for(let k=0;k<4;k++){sum+=view[k*4+row]*model[column*4+k]}mv[column*4+row]=sum}}return{fadesAlpha:traits.fogAlpha===true,fogR:Math.round(Math.max(0,Math.min(1,fogColor[0]))*255),fogG:Math.round(Math.max(0,Math.min(1,fogColor[1]))*255),fogB:Math.round(Math.max(0,Math.min(1,fogColor[2]))*255),transmittanceAt(x,y,z){const ex=mv[0]*x+mv[4]*y+mv[8]*z+mv[12];const ey=mv[1]*x+mv[5]*y+mv[9]*z+mv[13];const ez=mv[2]*x+mv[6]*y+mv[10]*z+mv[14];const distance=Math.sqrt(ex*ex+ey*ey+ez*ez);return 2**(-scale*Math.max(distance-fogNear,0))}}}function applyFogAlpha(transmittance,alpha){return fogOpacityAt(transmittance)*alpha}function applyFogChannel(fogChannel,channel,transmittance){return Math.round(fogChannel+(channel-fogChannel)*transmittance)}var HIGHLIGHT_RING_RADII=highlightRingRadii(HIGHLIGHT_STYLES_BY_QUALITY.light);var HIGHLIGHT_FILL=`rgb(${HIGHLIGHT_RGB[0]},${HIGHLIGHT_RGB[1]},${HIGHLIGHT_RGB[2]})`;var HIGHLIGHT_RING_STROKE=`rgb(${HIGHLIGHT_RING_COLOR.map(channel=>Math.round(channel*255)).join(",")})`;function createVectorPointShader({fog,positions,dimension,highlightArray,emphasizeSelection,selectionMutedOpacity,tint,paper}){const shaded=new Float64Array(4);const transmittanceOf=index=>{const base=index*dimension;return fog.transmittanceAt(positions[base],dimension>1?positions[base+1]:0,dimension>2?positions[base+2]:0)};return{colorOf(index,r,g,b,a){let rr=r;let gg=g;let bb=b;let aa=a;if(emphasizeSelection&&highlightArray&&(highlightArray[index]??0)<MIN_VISIBLE_ALPHA_BYTE){rr=SELECTION_MUTED_RGB;gg=SELECTION_MUTED_RGB;bb=SELECTION_MUTED_RGB;aa*=selectionMutedOpacity}else if(tint>0){rr=tintedChannel(rr,paper[0],tint);gg=tintedChannel(gg,paper[1],tint);bb=tintedChannel(bb,paper[2],tint)}if(fog!==null){const transmittance=transmittanceOf(index);if(fog.fadesAlpha){aa=applyFogAlpha(transmittance,aa)}else{rr=applyFogChannel(fog.fogR,rr,transmittance);gg=applyFogChannel(fog.fogG,gg,transmittance);bb=applyFogChannel(fog.fogB,bb,transmittance)}}shaded[0]=rr;shaded[1]=gg;shaded[2]=bb;shaded[3]=aa;return shaded},highlightFogOf:index=>fog===null?1:fogOpacityAt(transmittanceOf(index))}}function highlightValueToAlpha01(value){if(!Number.isInteger(value)||value<0||value>255){throw new RangeError("SVG highlight values must be exact Uint8 intensities.")}return value/255}function writeDot(sink,x,y,radius,color){const a=color[3];if(a<POINT_VISIBILITY_THRESHOLD)return;const opacity2=a>=.999?"":` fill-opacity="${a.toFixed(3)}"`;sink.write(`<circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${radius.toFixed(2)}" fill="rgb(${color[0]},${color[1]},${color[2]})"${opacity2}/>`)}function writeHighlight(sink,x,y,radius,cssPx,alpha){if(alpha<POINT_VISIBILITY_THRESHOLD)return;const dotR=radius*HIGHLIGHT_RING_RADII.inner;const ringR=radius*(HIGHLIGHT_RING_RADII.inner+HIGHLIGHT_RING_RADII.outer)/2;const ringWidth=radius*(HIGHLIGHT_RING_RADII.outer-HIGHLIGHT_RING_RADII.inner);const dotOpacity=alpha>=.999?"":` fill-opacity="${alpha.toFixed(3)}"`;sink.write(`<circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${dotR.toFixed(2)}" fill="${HIGHLIGHT_FILL}"${dotOpacity}/>`);const ringOpacity=.95*alpha*highlightRingOpacityAt(2*radius/cssPx);if(ringOpacity<POINT_VISIBILITY_THRESHOLD)return;sink.write(`<circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${ringR.toFixed(2)}" fill="none" stroke="${HIGHLIGHT_RING_STROKE}" stroke-width="${ringWidth.toFixed(2)}" stroke-opacity="${ringOpacity.toFixed(3)}"/>`)}function writeCentroidDiscs(sink,discs,{outline,idPrefix}){discs.forEach(({x,y,radius,rgb,opacity:opacity2,covers},at)=>{let mask="";if(covers.length>0){const id=`${idPrefix}_${at}`;const box=`x="${(x-radius).toFixed(2)}" y="${(y-radius).toFixed(2)}" width="${(2*radius).toFixed(2)}" height="${(2*radius).toFixed(2)}"`;sink.write(`<mask id="${id}" maskUnits="userSpaceOnUse" ${box}><rect ${box} fill="#fff"/>`);for(let k=0;k<covers.length;k+=3){sink.write(`<circle cx="${covers[k].toFixed(2)}" cy="${covers[k+1].toFixed(2)}" r="${covers[k+2].toFixed(2)}"/>`)}sink.write("</mask>");mask=` mask="url(#${id})"`}const outlineWidth=radius*CENTROID_OUTLINE_SHARE;const faded=opacity2>=.999?"":` opacity="${opacity2.toFixed(3)}"`;sink.write(`<circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${(radius-outlineWidth/2).toFixed(2)}" fill="rgb(${rgb.join(",")})" stroke="${outline}" stroke-width="${outlineWidth.toFixed(2)}"${faded}${mask}/>`)})}function keptCells({positions,dimension,colors,transparency,highlightArray,renderState,targetCount,seed,crop}){const n=positions.length/dimension;const kept=new Uint8Array(n);const keep=(mask,count)=>{const{index}=reducePointsByDensity({positions,dimension,transparency:mask,highlightArray,renderState,targetCount:count,seed,crop});for(const cell of index)kept[cell]=1;return index.length};if(colorLayersOf(colors).unread===0){keep(transparency,targetCount);return kept}const read=new Uint8Array(n);const unread=new Uint8Array(n);for(let cell=0;cell<n;cell++){if(transparency!==null&&transparency[cell]===0)continue;if(colors[cell*4+3]===UNREAD_ALPHA_BYTE)unread[cell]=1;else read[cell]=1}const rest=targetCount-keep(read,targetCount);if(rest>0)keep(unread,rest);return kept}function writeSvgPointMarkup({strategy,positions,dimension,colors,transparency,drawOrder,renderState,fogRenderState,highlightArray,emphasizeSelection,selectionMutedOpacity,plotRect,crop,pointDiameterViewportPx,sortByDepth,targetCount,seed,pointLayers=null,centroids=null}){if(strategy!=="full-vector"&&strategy!=="optimized-vector"){throw new TypeError('SVG point markup requires strategy "full-vector" or "optimized-vector".')}const{colorOf,highlightFogOf}=createVectorPointShader({fog:createFogEvaluator(fogRenderState),positions,dimension,highlightArray,emphasizeSelection,selectionMutedOpacity,tint:emphasizeSelection?0:renderState.highlightTint,paper:fogRenderState.bgColor});const cssPx=createPlotPlacement({renderState,plotRect,crop}).scale*renderState.pixelRatio;const discs=centroids===null?[]:centroidDiscsOf({positions:centroids.positions,colors:centroids.colors,renderState,plotRect,pointDiameterViewportPx:centroids.pointDiameterViewportPx,crop});const sink=createMarkupSink();forEachProjectedPoint({positions,dimension,colors,colorAlpha:"layer",transparency:strategy==="full-vector"?transparency:keptCells({positions,dimension,colors,transparency,highlightArray,renderState,targetCount,seed,crop}),drawOrder,renderState,plotRect,pointDiameterViewportPx,crop,sortByDepth,pointLayers:requireFigurePointLayers(pointLayers,"SVG point layers"),highlightArray,onPoint:(x,y,r,g,b,a,radius,index,depth)=>{const color=colorOf(index,r,g,b,a);writeDot(sink,x,y,radius,color);if(sortByDepth&&color[3]>=POINT_VISIBILITY_THRESHOLD&&colors[index*4+3]!==UNREAD_ALPHA_BYTE){coverCentroidDiscs(discs,x,y,radius,depth)}},onHighlight:(x,y,radius,index)=>{writeHighlight(sink,x,y,radius,cssPx,highlightValueToAlpha01(highlightArray[index])*highlightFogOf(index))}});const discSink=createMarkupSink();if(centroids!==null)writeCentroidDiscs(discSink,discs,centroids);return{cells:sink.finish(),centroids:discSink.finish()}}var KEPT=["code","kind","key","reason","bytes","details","facts","columns","feature","offset","status","url","folderChanges","read","path"];function toWire(error,context={}){return recordOf(error,context,new Set)}function recordOf(error,context,seen){if(error===null||typeof error!=="object"||typeof error.message!=="string"){return{name:"Error",message:String(error),...contextOf(context)}}const record={name:typeof error.name==="string"?error.name:"Error",message:error.message,...contextOf(context)};if(typeof error.stack==="string"&&error.stack!=="")record.stack=error.stack;seen.add(error);const kind=cancellationKind(error);if(kind!==null)record.kind=kind;if(isReported(error))record.reported=true;if(typeof error.source==="string")record.sourceType=error.source;for(const key of KEPT){if(key==="code"&&typeof DOMException==="function"&&error instanceof DOMException)continue;if(error[key]===void 0)continue;try{record[key]=structuredClone(error[key])}catch{record[key]=String(error[key])}}if(error.cause!==void 0&&!seen.has(error.cause))record.cause=recordOf(error.cause,context,seen);if(Array.isArray(error.errors))record.errors=error.errors.filter(item=>!seen.has(item)).map(item=>recordOf(item,context,seen));return record}function contextOf({thread,request}={}){return{...typeof thread==="string"&&thread!==""?{thread}:{},...typeof request==="string"&&request!==""?{request}:{}}}function resolveArrays(value,arrays){if(value===null||typeof value!=="object"||ArrayBuffer.isView(value)){return value}if(Array.isArray(value))return value.map(item=>resolveArrays(item,arrays));if(Object.getPrototypeOf(value)!==Object.prototype)return value;if(Object.hasOwn(value,"$array")){const array=arrays.get(value.$array);if(array===void 0){throw new Error(`Figure-export worker has no array ${value.$array} in this session.`)}return array}const out={};for(const[key,item]of Object.entries(value))out[key]=resolveArrays(item,arrays);return out}function pixelCanvas(pixels){const canvas=new OffscreenCanvas(pixels.width,pixels.height);const context=canvas.getContext("2d",{alpha:true});if(context===null){throw new Error("Figure-export PNG encoding requires a Canvas 2D context.")}context.putImageData(pixels,0,0);return canvas}function releaseEncode(pixels,canvases){pixels.data.buffer.transfer(0);for(const canvas of canvases){canvas.width=0;canvas.height=0}}async function encodeCanvasPng(canvas,failureMessage){const blob=await canvas.convertToBlob({type:"image/png"});if(!(blob instanceof Blob)||blob.type!=="image/png"){throw new Error(failureMessage)}return blob}function blobToDataUrl(blob){return new FileReaderSync().readAsDataURL(blob)}function placeRaster(pixels,placement){const canvas=new OffscreenCanvas(placement.width,placement.height);const context=canvas.getContext("2d",{alpha:true});if(context===null){throw new Error("SVG Hybrid raster scaling requires a Canvas 2D context")}const source=pixelCanvas(pixels);context.drawImage(source,0,0,placement.width,placement.height);source.width=0;source.height=0;return canvas}var FIGURE_EXPORT_THREAD="the figure-export worker";var operations={webgl2:()=>({result:webgl2RasterAvailable()}),gpuPointSizeMax:()=>({result:exportGpuPointSizeMax()}),rasterContext:({antialias})=>({result:describeRasterContext(antialias)}),drawnCells:args=>({result:sourceHasDrawnCells(args)}),rasterizePoints:args=>{const frames=rasterizePointsWebgl(args);return{result:frames,transfer:frames.map(({raster})=>raster)}},encodeRasterPngDataUrl:async({pixels,placement})=>{const canvas=placement===null?pixelCanvas(pixels):placeRaster(pixels,placement);try{const blob=await encodeCanvasPng(canvas,placement===null?"SVG Hybrid point-pass PNG encoding failed":"SVG Hybrid scaled point-pass PNG encoding failed");return{result:blobToDataUrl(blob)}}finally{releaseEncode(pixels,[canvas])}},svgPointMarkup:args=>({result:writeSvgPointMarkup(args)}),svgEdgeMarkup:args=>({result:writeSvgEdgeMarkup(args)}),edgeSketch:({deviceWidth,deviceHeight,leastWidth,...pane})=>{const canvas=new OffscreenCanvas(deviceWidth,deviceHeight);const context=canvas.getContext("2d",{alpha:true});if(context===null){throw new Error("The figure preview's edges require a Canvas 2D context.")}const height=deviceWidth/figureSourceAspect(pane);context.scale(1,deviceHeight/height);sketchConnectivityFigure(context,{...pane,plotRect:{x:0,y:0,width:deviceWidth,height}},{leastWidth});const pixels=context.getImageData(0,0,deviceWidth,deviceHeight);canvas.width=0;canvas.height=0;return{result:pixels,transfer:[pixels.data.buffer]}},encodePng:async({pixels,text,dpi})=>{const canvas=pixelCanvas(pixels);try{const blob=await encodeCanvasPng(canvas,"PNG encoding failed.");return{result:await embedPngMetadata(blob,{text,dpi})}}finally{releaseEncode(pixels,[canvas])}},encodePngDataUrl:async({pixels})=>{const canvas=pixelCanvas(pixels);try{const blob=await encodeCanvasPng(canvas,"Figure-export PNG encoding failed.");return{result:blobToDataUrl(blob)}}finally{releaseEncode(pixels,[canvas])}}};function createFigureExportWorkerHandler(){const sessions=new Map;const pieces=new Map;const cancelledSessions=new Set;return async function handle(message){const{id,op,session}=message;if(op==="cancel"){cancelledSessions.add(session);return null}if(message.piece!==void 0){let receiver=pieces.get(session);if(receiver===void 0){receiver=new PieceReceiver;pieces.set(session,receiver)}receiver.receive(message.piece);return null}if(op==="close"){sessions.delete(session);pieces.delete(session);cancelledSessions.delete(session);return null}if(cancelledSessions.has(session)){return{reply:{id,error:toWire(cancelled("user","The figure export was canceled."),{thread:FIGURE_EXPORT_THREAD,request:op})},transfer:[]}}try{let arrays=sessions.get(session);if(arrays===void 0){arrays=new Map;sessions.set(session,arrays)}const receiver=pieces.get(session);pieces.delete(session);const uploads=receiver===void 0?message.uploads:receiver.resolve(message.uploads);for(const[arrayId,array]of uploads)arrays.set(arrayId,array);const operation=Object.hasOwn(operations,op)?operations[op]:void 0;if(operation===void 0){throw new TypeError(`Figure-export worker has no operation "${op}".`)}const{result,transfer=[]}=await operation(resolveArrays(message.args,arrays));return{reply:{id,result},transfer}}catch(error){return{reply:{id,error:toWire(error,{thread:FIGURE_EXPORT_THREAD,request:op})},transfer:[]}}}}if(typeof self!=="undefined"&&typeof self.postMessage==="function"&&typeof window==="undefined"){const handle=createFigureExportWorkerHandler();let queue=Promise.resolve();self.onmessage=event=>{if(event.data?.op==="cancel"){void handle(event.data);return}queue=queue.then(async()=>{const answer=await handle(event.data);if(answer===null)return;postAnswer((message,transfer=[])=>self.postMessage(message,transfer),answer.reply,answer.transfer,refusal=>({id:answer.reply.id,error:toWire(refusal,{thread:FIGURE_EXPORT_THREAD,request:event.data?.op})}))})}}export{createFigureExportWorkerHandler};
//# sourceMappingURL=figure-export-worker.26ec9603da60.js.map
