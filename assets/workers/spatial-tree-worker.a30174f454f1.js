function reportListenerFailure(name,error){console.error(`[cellucid] A listener of ${name} failed:`,error)}function createListenerSet(name){if(typeof name!=="string"||name.trim()==="")throw new TypeError("A listener set has a name.");const listeners=new Map;function tell(isCurrent,args){if(listeners.size===0)return true;for(const[listener,subscription]of[...listeners]){if(listeners.get(listener)!==subscription)continue;try{listener(...args)}catch(error){reportListenerFailure(name,error)}if(isCurrent!==null&&!isCurrent())return false}return true}return Object.freeze({add(listener){if(typeof listener!=="function")throw new TypeError(`A listener of ${name} is a function.`);let subscription=listeners.get(listener);if(subscription===void 0){subscription={};listeners.set(listener,subscription)}const own=subscription;return()=>{if(listeners.get(listener)===own)listeners.delete(listener)}},delete(listener){return listeners.delete(listener)},notify(...args){tell(null,args)},notifyWhile(isCurrent,...args){if(typeof isCurrent!=="function")throw new TypeError(`What keeps a notice of ${name} current is a function.`);return tell(isCurrent,args)&&isCurrent()},clear(){listeners.clear()},get size(){return listeners.size}})}var never=new Promise(()=>{});var failureListeners=createListenerSet("a worker's script failing");var HANDED_MARK="#handed=";function handedByStarter(key,scope=globalThis){const Scope=scope.DedicatedWorkerGlobalScope;if(typeof Scope!=="function"||!(scope instanceof Scope))return void 0;const fragment=scope.location?.hash;if(typeof fragment!=="string"||!fragment.startsWith(HANDED_MARK))return void 0;const record=JSON.parse(decodeURIComponent(fragment.slice(HANDED_MARK.length)));return Object.hasOwn(record,key)?record[key]:void 0}var ALIVE_KEY="cellucidAlive";function holdWhileRunning(scope=globalThis){if(handedByStarter(ALIVE_KEY,scope)!==true||typeof scope.navigator?.locks?.request!=="function")return;const name=`cellucid-worker/${scope.crypto.randomUUID()}`;void scope.navigator.locks.request(name,()=>{scope.postMessage({[ALIVE_KEY]:name});return new Promise(()=>{})}).catch(()=>{})}holdWhileRunning();var CANCEL_KINDS=Object.freeze(["user","superseded","closed","released","page-left"]);var KINDS=new Set(CANCEL_KINDS);function isCancellation(error){return error?.name==="AbortError"}function cancellationKind(error){if(!isCancellation(error))return null;return KINDS.has(error.kind)?error.kind:"user"}var SIGNAL_ABORTED=typeof AbortSignal==="function"?Object.getOwnPropertyDescriptor(AbortSignal.prototype,"aborted")?.get??null:null;var REPORTED=Symbol.for("cellucid.failureReported");function isReported(error){return error!==null&&typeof error==="object"&&error[REPORTED]===true}var ContractError=class extends TypeError{constructor(code,message,options){super(message,options);this.name="ContractError";this.code=code}};var QUIET_NAN=NaN;var WORD=new Float64Array(1);var HALVES=new Uint32Array(WORD.buffer);var HIGH=new Uint8Array(new Float64Array([1]).buffer)[7]===63?1:0;var LOW=1-HIGH;function highWord(x){WORD[0]=x;return HALVES[HIGH]|0}function lowWord(x){WORD[0]=x;return HALVES[LOW]}function withHighWord(x,high){WORD[0]=x;HALVES[HIGH]=high;return WORD[0]}function fromWords(high,low){HALVES[HIGH]=high;HALVES[LOW]=low;return WORD[0]}var LN2_HI=.6931471803691238;var LN2_LO=19082149292705877e-26;var INV_LN2=1.4426950408889634;var TWO_54=0x40000000000000;var EXP_OVERFLOW=709.782712893384;var EXP_UNDERFLOW=-745.1332191019411;var TWO_M1000=9332636185032189e-317;var TWO_1023=898846567431158e293;var P1=.16666666666666602;var P2=-.0027777777777015593;var P3=6613756321437934e-20;var P4=-16533902205465252e-22;var P5=41381367970572385e-24;function exp(x){let hx=highWord(x);const negative=hx>>>31&1;hx&=2147483647;let k=0;let hi=0;let lo=0;if(hx>=1082535490){if(hx>=2146435072){if((hx&1048575|lowWord(x))!==0)return x+x;return negative===0?x:0}if(x>EXP_OVERFLOW)return Infinity;if(x<EXP_UNDERFLOW)return 0}if(hx>1071001154){if(hx<1072734898){hi=negative===0?x-LN2_HI:x+LN2_HI;lo=negative===0?LN2_LO:-LN2_LO;k=1-negative-negative}else{k=Math.trunc(INV_LN2*x+(negative===0?.5:-.5));hi=x-k*LN2_HI;lo=k*LN2_LO}x=hi-lo}else if(hx<1043333120){return 1+x}const t=x*x;const c=x-t*(P1+t*(P2+t*(P3+t*(P4+t*P5))));if(k===0)return 1-(x*c/(c-2)-x);const y=1-(lo-x*c/(2-c)-hi);if(k>=-1021){if(k===1024)return y*2*TWO_1023;return y*fromWords(1023+k<<20,0)}return y*fromWords(1023+(k+1e3)<<20,0)*TWO_M1000}var LG1=.6666666666666735;var LG2=.3999999999940942;var LG3=.2857142874366239;var LG4=.22222198432149784;var LG5=.1818357216161805;var LG6=.15313837699209373;var LG7=.14798198605116586;function log(x){let hx=highWord(x);let k=0;if(hx<1048576){if((hx&2147483647|lowWord(x))===0)return-Infinity;if(hx<0)return QUIET_NAN;k-=54;x*=TWO_54;hx=highWord(x)}if(hx>=2146435072)return x+x;k+=(hx>>20)-1023;hx&=1048575;let i=hx+614244&1048576;x=withHighWord(x,hx|i^1072693248);k+=i>>20;const f=x-1;if((1048575&2+hx)<3){if(f===0){if(k===0)return 0;return k*LN2_HI+k*LN2_LO}const R2=f*f*(.5-.3333333333333333*f);if(k===0)return f-R2;return k*LN2_HI-(R2-k*LN2_LO-f)}const s=f/(2+f);const z=s*s;i=hx-398458;const w=z*z;const j=440401-hx;const t1=w*(LG2+w*(LG4+w*LG6));const t2=z*(LG1+w*(LG3+w*(LG5+w*LG7)));i|=j;const R=t2+t1;if(i>0){const hfsq=.5*f*f;if(k===0)return f-(hfsq-s*(hfsq+R));return k*LN2_HI-(hfsq-(s*(hfsq+R)+k*LN2_LO)-f)}if(k===0)return f-s*(f-R);return k*LN2_HI-(s*(f-R)-k*LN2_LO-f)}var DD_HEAD=0;var DD_TAIL=0;var SPLITTER=134217729;function splitHigh(x){const t=SPLITTER*x;return t-(t-x)}function twoProduct(a,b){const p=a*b;const aHigh=splitHigh(a);const bHigh=splitHigh(b);const aLow=a-aHigh;const bLow=b-bHigh;DD_TAIL=aHigh*bHigh-p+aHigh*bLow+aLow*bHigh+aLow*bLow;DD_HEAD=p}var ODD_LAST=21;var ODD_RECIPROCALS=(()=>{const reciprocals=new Float64Array(2*(ODD_LAST+1));for(let n=0;n<=ODD_LAST;n++){const d=2*n+3;const head=1/d;twoProduct(head,d);reciprocals[2*n]=head;reciprocals[2*n+1]=(1-DD_HEAD-DD_TAIL)/d}return reciprocals})();var REMAINDER=new Float64Array(2);var PIECES=new Float64Array(3);var PIECES_REMAINDER=new Float64Array(2);var IPIO2=Int32Array.of(10680707,7228996,1387004,2578385,16069853,12639074,9804092,4427841,16666979,11263675,12935607,2387514,4345298,14681673,3074569,13734428,16653803,1880361,10960616,8533493,3062596,8710556,7349940,6258241,3772886,3769171,3798172,8675211,12450088,3874808,9961438,366607,15675153,9132554,7151469,3571407,2607881,12013382,4155038,6285869,7677882,13102053,15825725,473591,9065106,15363067,6271263,9264392,5636912,4652155,7056368,13614112,10155062,1944035,9527646,15080200,6658437,6231200,6832269,16767104,5075751,3212806,1398474,7579849,6349435,12618859);var PIO2_PIECES=Float64Array.of(1.570796251296997,7549789415861596e-23,5390302529957765e-30,3282003415807913e-37,1270655753080676e-44,12293330898111133e-52,27337005381646456e-60,21674168387780482e-67);var RF=new Float64Array(20);var RQ=new Float64Array(20);var RFQ=new Float64Array(20);var RIQ=new Int32Array(20);var LOG_STEPS=128;var EXP_STEPS=64;var POW_TABLE=Object.freeze((()=>{const TWO_POW2=new Float64Array(2048);for(let q=-1024;q<=1023;q++){TWO_POW2[1024+q]=q>=-1022?fromWords(q+1023<<20,0):fromWords(524288>>-1023-q,0)}const INV_C2=new Float64Array(LOG_STEPS);const LOG_INV_C2=new Float64Array(LOG_STEPS);for(let j=0;j<LOG_STEPS;j++){INV_C2[j]=1/(1+(j+.5)/LOG_STEPS);LOG_INV_C2[j]=log(INV_C2[j])}const LN2_64_HI2=LN2_HI/EXP_STEPS;const LN2_64_LO2=LN2_LO/EXP_STEPS;const EXP_PART2=new Float64Array(EXP_STEPS);for(let i=0;i<EXP_STEPS;i++)EXP_PART2[i]=exp(i*LN2_64_HI2+i*LN2_64_LO2);return{TWO_POW:TWO_POW2,INV_C:INV_C2,LOG_INV_C:LOG_INV_C2,EXP_PART:EXP_PART2,LN2_HI,LN2_LO,LN2_64_HI:LN2_64_HI2,LN2_64_LO:LN2_64_LO2,INV_LN2_64:EXP_STEPS*INV_LN2}})());var{TWO_POW,INV_C,LOG_INV_C,EXP_PART,LN2_64_HI,LN2_64_LO,INV_LN2_64}=POW_TABLE;var LOG1P_BELOW=1-2**-40;var LOG1P_ABOVE=1+2**-40;var BYTE_UNITS=Object.freeze(["B","KB","MB","GB","TB","PB"]);var GROUPED_INTEGER=new Intl.NumberFormat("en-US",{maximumFractionDigits:0});function formatCount(value){requireCount(value);return GROUPED_INTEGER.format(value)}function requireCount(value){if(typeof value==="bigint")return;if(typeof value!=="number"||!Number.isFinite(value)){throw new ContractError("count-finite","Count must be a finite number")}}function formatCountOf(value,singular,plural=`${singular}s`){return`${formatCount(value)} ${countNoun(value,singular,plural)}`}function countNoun(value,singular,plural=`${singular}s`){if(typeof singular!=="string"||singular.length===0){throw new ContractError("count-noun","A counted noun must be non-empty text")}requireCount(value);return Number(value)===1?singular:plural}var MINUTE=6e4;var HOUR=60*MINUTE;var DAY=24*HOUR;var FORMATS=Object.freeze({time:{hour:"2-digit",minute:"2-digit"},day:{day:"numeric",month:"short"},date:{day:"numeric",month:"short",year:"numeric"},longDate:{day:"numeric",month:"long",year:"numeric"}});function placedIds(positions,count,stride){let placed=0;for(let i=0;i<count;i++)if(positions[i*stride]===positions[i*stride])placed++;const indices=new Uint32Array(placed);if(placed===count){for(let i=0;i<count;i++)indices[i]=i;return indices}for(let i=0,at=0;i<count;i++)if(positions[i*stride]===positions[i*stride])indices[at++]=i;return indices}function treeBounds(positions,dimensionLevel){let minX=Infinity,minY=Infinity,minZ=Infinity;let maxX=-Infinity,maxY=-Infinity,maxZ=-Infinity;const stride=dimensionLevel;const count=positions.length/stride;for(let i=0;i<count;i++){const x=positions[i*stride];if(x<minX)minX=x;if(x>maxX)maxX=x}if(stride>=2){for(let i=0;i<count;i++){const y=positions[i*stride+1];if(y<minY)minY=y;if(y>maxY)maxY=y}}else{minY=0;maxY=0}if(stride>=3){for(let i=0;i<count;i++){const z=positions[i*stride+2];if(z<minZ)minZ=z;if(z>maxZ)maxZ=z}}else{minZ=0;maxZ=0}if(!(minX<=maxX)){minX=maxX=minY=maxY=minZ=maxZ=0}const extentX=maxX-minX;const extentY=maxY-minY;const extentZ=maxZ-minZ;const maxExtent=Math.max(extentX,extentY,extentZ,.001);const basePad=maxExtent*.001;const flatThreshold=maxExtent*.01;const flatPad=maxExtent*.5;const padX=extentX<flatThreshold?flatPad:basePad;const padY=extentY<flatThreshold?flatPad:basePad;const padZ=extentZ<flatThreshold?flatPad:basePad;return{minX:minX-padX,minY:minY-padY,minZ:minZ-padZ,maxX:maxX+padX,maxY:maxY+padY,maxZ:maxZ+padZ}}function buildNode(tree,indices,bounds,depth){const node={bounds,indices:null,children:null,pointCount:indices.length};if(indices.length<=tree.maxPointsPerNode||depth>=tree.maxDepth){node.indices=indices;return node}const midX=(bounds.minX+bounds.maxX)*.5;const midY=(bounds.minY+bounds.maxY)*.5;const midZ=(bounds.minZ+bounds.maxZ)*.5;const dimLevel=tree.dimensionLevel;const numChildren=tree.childCount;const childBounds=[];for(let c=0;c<numChildren;c++){const xSplit=(c&1)!==0;const ySplit=dimLevel>=2?(c&2)!==0:false;const zSplit=dimLevel>=3?(c&4)!==0:false;childBounds.push({minX:xSplit?midX:bounds.minX,maxX:xSplit?bounds.maxX:midX,minY:ySplit?midY:bounds.minY,maxY:dimLevel>=2?ySplit?bounds.maxY:midY:bounds.maxY,minZ:zSplit?midZ:bounds.minZ,maxZ:dimLevel>=3?zSplit?bounds.maxZ:midZ:bounds.maxZ})}const positions=tree.positions;const n=indices.length;const childCounts=new Uint32Array(numChildren);let occupiedChildCount=0;let onlyOccupiedChild=-1;for(let i=0;i<n;i++){const idx=indices[i];const base=idx*dimLevel;let childIdx=positions[base]>=midX|0;if(dimLevel>=2)childIdx+=(positions[base+1]>=midY|0)<<1;if(dimLevel>=3)childIdx+=(positions[base+2]>=midZ|0)<<2;if(childCounts[childIdx]===0){occupiedChildCount++;onlyOccupiedChild=childIdx}childCounts[childIdx]++}if(occupiedChildCount===1){node.children=new Array(numChildren).fill(null);node.children[onlyOccupiedChild]=buildNode(tree,indices,childBounds[onlyOccupiedChild],depth+1);return node}const childIndices=childBounds.map((_,i)=>childCounts[i]>0?new Uint32Array(childCounts[i]):null);const childOffsets=new Uint32Array(numChildren);for(let i=0;i<n;i++){const idx=indices[i];const base=idx*dimLevel;let childIdx=positions[base]>=midX|0;if(dimLevel>=2){childIdx+=(positions[base+1]>=midY|0)<<1}if(dimLevel>=3){childIdx+=(positions[base+2]>=midZ|0)<<2}childIndices[childIdx][childOffsets[childIdx]++]=idx}node.children=childBounds.map((cb,i)=>childIndices[i]!==null?buildNode(tree,childIndices[i],cb,depth+1):null);return node}function buildSpatialTree(positions,dimensionLevel,maxPointsPerNode,maxDepth){const tree={positions,dimensionLevel,pointCount:positions.length/dimensionLevel,childCount:1<<dimensionLevel,maxPointsPerNode,maxDepth};const bounds=treeBounds(positions,dimensionLevel);const root=buildNode(tree,placedIds(positions,tree.pointCount,dimensionLevel),bounds,0);return{bounds,root}}function encodeSpatialTree(tree,dimensionLevel){const childCount=1<<dimensionLevel;const nodes=[];const stack=[tree.root];while(stack.length>0){const node=stack.pop();if(node===null)continue;nodes.push(node);if(node.children)for(const child of node.children)stack.push(child)}const count=nodes.length;const ids=new Map;for(let id=0;id<count;id++)ids.set(nodes[id],id);const bounds=new Float64Array(count*6);const pointCounts=new Float64Array(count);const leafRanges=new Float64Array(count*2).fill(-1);const drawUnits=new Int8Array(count).fill(-1);const hasChildren=new Uint8Array(count);const children=new Int32Array(count*childCount).fill(-1);const indexStarts=new Float64Array(count).fill(-1);let packed=null;for(let id=0;id<count;id++){const node=nodes[id];const b=node.bounds;bounds.set([b.minX,b.minY,b.minZ,b.maxX,b.maxY,b.maxZ],id*6);pointCounts[id]=node.pointCount;if(node.leafStart!==void 0){leafRanges[id*2]=node.leafStart;leafRanges[id*2+1]=node.leafEnd}if(node.drawUnit!==void 0)drawUnits[id]=node.drawUnit?1:0;if(node.children){hasChildren[id]=1;for(let slot=0;slot<node.children.length;slot++){const child=node.children[slot];if(child!==null)children[id*childCount+slot]=ids.get(child)}}if(node.indices){if(packed===null)packed=node.indices.buffer;if(node.indices.buffer!==packed){throw new Error("A spatial tree to encode must keep every leaf's ids in one buffer.")}indexStarts[id]=node.indices.byteOffset/4}}const indices=packed===null?new Uint32Array(0):new Uint32Array(packed);const encoded={nodeCount:count,childCount,bounds,pointCounts,leafRanges,drawUnits,hasChildren,children,indexStarts,indices};const transfer=[bounds,pointCounts,leafRanges,drawUnits,hasChildren,children,indexStarts,indices].map(array=>array.buffer);return{encoded,transfer}}var EMPTY_KEYS=Object.freeze([]);var MEMORY_PAGE_BYTES=65536;var MEMORY_MAX_BYTES=2**32;function makeMemory(pages,{shared=false,wide=false}={}){if(!wide)return new WebAssembly.Memory({initial:pages,maximum:pages,shared});const descriptor={initial:BigInt(pages),maximum:BigInt(pages),shared};try{return new WebAssembly.Memory({...descriptor,address:"i64"})}catch(refused){try{return new WebAssembly.Memory({...descriptor,index:"i64"})}catch{throw refused}}}var wideMemories=null;function wideMemoryAvailable(){if(wideMemories===null){try{wideMemories=typeof makeMemory(1,{wide:true}).grow(0n)==="bigint"}catch{wideMemories=false}}return wideMemories}var ARRAY_PIECE_BYTES=2**24*3*4;var TYPED_ARRAYS=Object.freeze({Int8Array,Uint8Array,Uint8ClampedArray,Int16Array,Uint16Array,Int32Array,Uint32Array,Float32Array,Float64Array,BigInt64Array,BigUint64Array});var memoryBuffers=new WeakSet;function allocateInMemory(ArrayType,length){const bytes=length*ArrayType.BYTES_PER_ELEMENT;if(!Number.isSafeInteger(length)||length<0){throw Object.assign(new RangeError(`A typed array holds a non-negative whole number of elements, not ${length}.`),{code:"array-length"})}const wide=bytes>MEMORY_MAX_BYTES;if(wide&&!wideMemoryAvailable()){throw Object.assign(new RangeError(`${formatCountOf(bytes,"byte")} is more than one 32-bit WebAssembly memory holds (${formatCountOf(MEMORY_MAX_BYTES,"byte")}), and this browser makes no 64-bit one.`),{code:"array-memory-limit"})}const memory=makeMemory(Math.ceil(bytes/MEMORY_PAGE_BYTES),{wide});memoryBuffers.add(memory.buffer);return new ArrayType(memory.buffer,0,length)}function allocateLargeArray(ArrayType,length){try{return new ArrayType(length)}catch(refused){if(!(refused instanceof RangeError)||typeof WebAssembly?.Memory!=="function")throw refused;try{return allocateInMemory(ArrayType,length)}catch{throw refused}}}var allocationListeners=createListenerSet("the allocations of this thread");function refusedAllocation(label,bytes=null){const failure=new RangeError(`${label} needs ${bytes===null?"":`${formatCountOf(bytes,"byte")}, `}more memory than the browser could allocate.`);return Object.assign(failure,{code:"allocation-refused",kind:"TOO_LARGE",...bytes===null?{}:{bytes}})}function allocateTypedArray(ArrayType,length,label){const bytes=length*ArrayType.BYTES_PER_ELEMENT;let array;try{array=allocateLargeArray(ArrayType,length)}catch(error){if(!(error instanceof RangeError))throw error;allocationListeners.notify(bytes,false);throw refusedAllocation(label,bytes)}allocationListeners.notify(bytes,true);return array}var ArrayAssembly=class{constructor(ArrayType,length){if(!Number.isSafeInteger(length)||length<0){throw Object.assign(new RangeError(`An assembled array holds a non-negative whole number of elements, not ${length}.`),{code:"array-length"})}this.ArrayType=ArrayType;this.length=length;this.array=null;this.filled=0;this.ranges=[]}put(offset,values){if(!(values instanceof this.ArrayType)){throw new ContractError("array-piece-type",`A piece of a ${this.ArrayType.name} is one too, not ${values?.constructor?.name}.`)}if(!Number.isSafeInteger(offset)||offset<0||offset+values.length>this.length){throw Object.assign(new RangeError(`A piece at ${offset} of ${formatCountOf(values.length,"element")} lies outside an array of ${formatCountOf(this.length,"element")}.`),{code:"array-piece-outside"})}const end=offset+values.length;if(values.length>0&&this.ranges.some(([from,to])=>offset<to&&end>from)){throw new ContractError("array-piece-overlap",`A piece at ${offset} of ${formatCountOf(values.length,"element")} holds elements another piece already filled.`)}this.ranges.push([offset,end]);if(this.array===null&&offset===0&&values.length===this.length){this.array=values}else{this.array??=allocateLargeArray(this.ArrayType,this.length);this.array.set(values,offset)}this.filled+=values.length}get result(){if(this.filled!==this.length){throw Object.assign(new RangeError(`An array of ${formatCountOf(this.length,"element")} was assembled from ${formatCountOf(this.filled,"element")}.`),{code:"array-incomplete"})}return this.array??new this.ArrayType(0)}};function fmix32(h){h^=h>>>16;h=Math.imul(h,2246822507);h^=h>>>13;h=Math.imul(h,3266489909);h^=h>>>16;return h>>>0}function unfmix32(h){h^=h>>>16;h=Math.imul(h,2127672349);h^=h>>>13^h>>>26;h=Math.imul(h,2781581891);h^=h>>>16;return h>>>0}var MAX_DIGIT_BITS=16;function largestKey(keys,from,to){if(to-from>=1<<MAX_DIGIT_BITS)return 4294967295;let largest=0;for(let i=from;i<to&&largest<2147483648;i++)if(keys[i]>largest)largest=keys[i];return largest}function digitBitsOf(n,largest){const keyBits=32-Math.clz32(largest);if(keyBits===0)return 0;let bits=Math.min(keyBits,MAX_DIGIT_BITS);let cost=Math.ceil(keyBits/bits)*(2*n+2**bits);for(let passes=Math.ceil(keyBits/bits)+1;passes<=keyBits;passes++){const width=Math.ceil(keyBits/passes);const passCost=passes*(2*n+2**width);if(passCost<cost){cost=passCost;bits=width}}return bits}var COUNTS=new Uint32Array(1<<MAX_DIGIT_BITS);var DIGIT_INDEX=(1<<MAX_DIGIT_BITS)-1;function digitStarts(keys,from,to,shift,mask,digits){const counts=COUNTS;counts.fill(0,0,digits);for(let i=from;i<to;i++)counts[keys[i]>>>shift&mask&DIGIT_INDEX]++;if(counts[keys[from]>>>shift&mask&DIGIT_INDEX]===to-from)return false;let sum=0;for(let digit=0;digit<digits;digit++){const count=counts[digit&DIGIT_INDEX];counts[digit&DIGIT_INDEX]=sum;sum+=count}return true}function scatterValues(from,to,shift,mask){const starts=COUNTS;const n=from.length;for(let i=0;i<n;i++){const value=from[i];to[starts[value>>>shift&mask&DIGIT_INDEX]++]=value}}function scatterKeysWithOrder(keys,keysAt,order,orderAt,n,toKeys,toKeysAt,toOrder,toOrderAt,shift,mask){const starts=COUNTS;for(let i=0;i<n;i++){const key=keys[keysAt+i];const at=starts[key>>>shift&mask&DIGIT_INDEX]++;toKeys[toKeysAt+at]=key;toOrder[toOrderAt+at]=order[orderAt+i]}}function orderByKeyCarried(keys){if(!(keys instanceof Uint32Array))throw new ContractError("radix-keys","orderByKeyCarried keys must be a Uint32Array.");const n=keys.length;let order=new Uint32Array(n);for(let i=0;i<n;i++)order[i]=i;if(n<2)return order;const largest=largestKey(keys,0,n);const bits=digitBitsOf(n,largest);if(bits===0)return order;const mask=(1<<bits)-1;let from=keys;let toKeys=null;let toOrder=null;const digits=1<<bits;for(let shift=0;shift<32&&largest>>>shift!==0;shift+=bits){if(!digitStarts(from,0,n,shift,mask,digits))continue;toKeys??=new Uint32Array(n);toOrder??=new Uint32Array(n);scatterKeysWithOrder(from,0,order,0,n,toKeys,0,toOrder,0,shift,mask);[from,toKeys]=[toKeys,from];[order,toOrder]=[toOrder,order]}return order}function sortUint32(values,scratch=null){const steps=sortUint32Steps(values,scratch);let step=steps.next();while(!step.done)step=steps.next();return step.value}function*sortUint32Steps(values,scratch=null){if(!(values instanceof Uint32Array))throw new ContractError("radix-values","sortUint32 values must be a Uint32Array.");const n=values.length;if(scratch!==null&&(!(scratch instanceof Uint32Array)||scratch.length<n||scratch.buffer===values.buffer)){throw new ContractError("radix-scratch","sortUint32 scratch must be a Uint32Array of as many values, apart from them.")}if(n<2)return values;const largest=largestKey(values,0,n);const bits=digitBitsOf(n,largest);if(bits===0)return values;const mask=(1<<bits)-1;let from=values;let to=scratch===null?new Uint32Array(n):scratch.length===n?scratch:scratch.subarray(0,n);const digits=1<<bits;for(let shift=0;shift<32&&largest>>>shift!==0;shift+=bits){if(!digitStarts(from,0,n,shift,mask,digits))continue;scatterValues(from,to,shift,mask);[from,to]=[to,from];yield}if(from!==values&&scratch===null)values.set(from);return scratch===null?values:from}var SUBSAMPLE_METHODS=Object.freeze(["uniform","blocks","stratified","spatial"]);var STRATIFIED_ALLOCATIONS=Object.freeze(["proportional","balanced"]);var DEFAULT_SUBSAMPLE_SEED=0;var MAX_CELLS=4294967295;function requireUint32(value,label){if(!Number.isSafeInteger(value)||value<0||value>MAX_CELLS){throw Object.assign(new RangeError(`${label} must be an integer in [0, 2^32 - 1]; got ${String(value)}.`),{code:"subsample-uint32"})}return value}function seedKey(seed){return fmix32((requireUint32(seed,"A subsample seed")^2654435769)>>>0)}var RANK_SPACE=2**32;function sortAscending(values){return values.length>65536?sortUint32(values):values.sort()}var COLLECT_STEP=65536;function collectRanks(start,end,key,lower,width,ranks,found){for(let i=start;i<end;i++){const rank=fmix32((i^key)>>>0);ranks[found]=rank;found+=rank-lower>>>0<width|0}return found}function collectItemRanks(items,start,end,key,lower,width,ranks,found){for(let i=start;i<end;i++){const rank=fmix32((items[i]^key)>>>0);ranks[found]=rank;found+=rank-lower>>>0<width|0}return found}function positionsByRank(ranks,key){sortAscending(ranks);for(let i=0;i<ranks.length;i++)ranks[i]=(unfmix32(ranks[i])^key)>>>0;return ranks}function roomFor(ranks,found,length){const larger=allocateTypedArray(Uint32Array,length,"Subsample ranks");larger.set(ranks.subarray(0,found));return larger}var RankedItems=class{constructor(count,key,items,stats){this.count=count;this.key=key;this.items=items;this.stats=stats;this.scannable=true;this.order=new Uint32Array(0);this.limit=0}holds(q){return this.order.length>=Math.min(q,this.count)}ensure(q){const want=Math.min(q,this.count);while(this.order.length<want){if(!this.scannable)throw Object.assign(new Error("A stratum let go of its cells holds too few of them in rank order."),{code:"subsample-stratum-order"});this._collect(want)}return this.order}adopt(order){if(order.length!==this.count)throw Object.assign(new RangeError(`A rank order of ${formatCountOf(order.length,"item")} is not one of ${formatCountOf(this.count,"item")}.`),{code:"subsample-rank-order-length"});this.order=order;this.limit=RANK_SPACE}release(){this.items=null;this.scannable=false}_collect(want){const{count,key,items,stats}=this;const have=this.order.length;const left=count-have;const need=want-have;const lower=this.limit;const span=RANK_SPACE-lower;const room=need+6*Math.sqrt(need)+64;const upper=room>=left?RANK_SPACE:Math.min(RANK_SPACE,lower+Math.ceil(span*room/left));const width=upper-lower;const expected=left*width/span;let ranks=allocateTypedArray(Uint32Array,Math.min(count,Math.ceil(expected+8*Math.sqrt(expected)+64)+COLLECT_STEP),"Subsample ranks");let found=0;stats.passes++;stats.ranked+=count;for(let start=0;start<count;start+=COLLECT_STEP){const end=Math.min(count,start+COLLECT_STEP);if(ranks.length-found<end-start)ranks=roomFor(ranks,found,Math.min(found+count-start,Math.max(ranks.length*2,found+COLLECT_STEP)));found=items===null?collectRanks(start,end,key,lower,width,ranks,found):collectItemRanks(items,start,end,key,lower,width,ranks,found)}const collected=positionsByRank(ranks.subarray(0,found),key);if(have===0){this.order=found===ranks.length?ranks:ranks.slice(0,found)}else{const order=allocateTypedArray(Uint32Array,have+found,"Subsample order");order.set(this.order);order.set(collected,have);this.order=order}this.limit=upper}};function rankOrder(nObs,seed){requireUint32(nObs,"A cell count");return new RankedItems(nObs,seedKey(seed),null,{passes:0,ranked:0}).ensure(nObs)}var OPEN_ORDER_PRIORITY=Object.freeze({seed:null,originals:null});var DEFAULT_CELL_PRIORITY=Object.freeze({seed:DEFAULT_SUBSAMPLE_SEED,originals:null});function rankedCellPriority(seed,originals=null){seedKey(seed);if(originals!==null&&!(originals instanceof Uint32Array)){throw new ContractError("cell-priority-cells-type","A cell priority names original positions as a Uint32Array.")}return seed===DEFAULT_SUBSAMPLE_SEED&&originals===null?DEFAULT_CELL_PRIORITY:Object.freeze({seed,originals})}function reviveCellPriority(message){if(message===null||typeof message!=="object")throw new ContractError("cell-priority-message","A cell priority message must be an object.");return message.seed===null&&message.originals===null?OPEN_ORDER_PRIORITY:rankedCellPriority(message.seed,message.originals??null)}function requireCellPriority(priority,n){if(priority===null||typeof priority!=="object"||!Object.isFrozen(priority)){throw new ContractError("cell-priority-descriptor","A cell priority must be a frozen descriptor (data/cell-priority.js).")}if(priority.seed===null){if(priority.originals!==null)throw new ContractError("cell-priority-open-order","An open-order cell priority names no original positions.");return priority}seedKey(priority.seed);if(priority.originals!==null){if(!(priority.originals instanceof Uint32Array)){throw new ContractError("cell-priority-cells-type","A cell priority names original positions as a Uint32Array.")}if(priority.originals.length!==n){throw Object.assign(new RangeError(`A cell priority names ${formatCountOf(priority.originals.length,"cell")}, not the ${formatCountOf(n,"open cell")}.`),{code:"cell-priority-cells-count"})}}return priority}function cellsByPriority(n,priority){const{seed,originals}=requireCellPriority(priority,n);if(seed===null)return null;if(originals===null)return rankOrder(n,seed);const key=seedKey(seed);const ranks=allocateTypedArray(Uint32Array,n,"Priority ranks");for(let cell=0;cell<n;cell++)ranks[cell]=fmix32((originals[cell]^key)>>>0);return orderByKeyCarried(ranks)}var SHADER_QUALITIES=Object.freeze(["full","sculpted","light","ultralight","ink"]);var SHADER_QUALITY_TRAITS=Object.freeze({full:Object.freeze({fog:true,fogAlpha:true,sphere:true,ink:false}),sculpted:Object.freeze({fog:true,fogAlpha:false,sphere:true,ink:false}),light:Object.freeze({fog:false,fogAlpha:false,sphere:false,ink:false}),ultralight:Object.freeze({fog:false,fogAlpha:false,sphere:false,ink:false}),ink:Object.freeze({fog:true,fogAlpha:true,sphere:false,ink:true})});var DESCRIBED_QUALITIES=`${SHADER_QUALITIES.slice(0,-1).map(quality=>`"${quality}"`).join(", ")}, or "${SHADER_QUALITIES.at(-1)}"`;var SUPPORTED_SHADER_QUALITIES=new Set(SHADER_QUALITIES);var REQUIRED_RENDER_SCALAR_KEYS=Object.freeze(["pointSize","sizeAttenuation","viewportHeight","viewportWidth","fov","lightingStrength","fogDensity","cameraDistance","pointSizeMax","pixelRatio"]);var REQUIRED_RENDER_VECTOR_CONTRACTS=Object.freeze([Object.freeze(["mvpMatrix",16]),Object.freeze(["viewMatrix",16]),Object.freeze(["modelMatrix",16]),Object.freeze(["projectionMatrix",16]),Object.freeze(["fogColor",3]),Object.freeze(["lightDir",3]),Object.freeze(["cameraPosition",3])]);var LOD_FULL_DETAIL_ADMISSION_LEVEL=255;var FOG_GLSL=`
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
`;var MIN_VISIBLE_ALPHA_BYTE=3;var UNREAD_ALPHA_BYTE=253;var LITTLE_ENDIAN=new Uint8Array(Uint32Array.of(1).buffer)[0]===1;var SINGLE_LAYER=Object.freeze({layered:false,beneath:0,unread:0,top:255});var POINT_VISIBILITY_THRESHOLD=Math.fround((MIN_VISIBLE_ALPHA_BYTE-.5)/255);var TO_TOP_BIT=(128-MIN_VISIBLE_ALPHA_BYTE)*16843009;var CAPABILITY_NAMES=Object.freeze(["BLEND","CULL_FACE","DEPTH_TEST","DITHER","POLYGON_OFFSET_FILL","RASTERIZER_DISCARD","SAMPLE_ALPHA_TO_COVERAGE","SAMPLE_COVERAGE","SCISSOR_TEST","STENCIL_TEST"]);var READ_AT_CREATION=Object.freeze(["MAX_TEXTURE_SIZE","MAX_RENDERBUFFER_SIZE","MAX_ARRAY_TEXTURE_LAYERS","MAX_3D_TEXTURE_SIZE","MAX_VIEWPORT_DIMS"]);var LINEAR_TEXEL_GLSL=`
// The texel of item \`index\` in a linear texture (rendering/linear-texture.js):
// shape.x = log2(width), shape.y = rows per layer. (\`layout\` is a GLSL
// keyword, which Firefox's compiler rejects as a name.)
ivec3 linearTexel(int index, ivec2 shape) {
  int row = index >> shape.x;
  int layer = row / shape.y;
  return ivec3(index & ((1 << shape.x) - 1), row - layer * shape.y, layer);
}
`;var UNPLACED_GLSL=`
// A cell its embedding does not place (rendering/unplaced-positions.js):
// rejected before rasterization.
bool isUnplacedPosition(vec3 position) { return abs(position.x) > 1.0e38; }
`;var POINT_SPRITE_MIN_PX=.5;var POINT_SPRITE_GLSL=`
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
`;function srgbToLinear(channel){return channel<=.04045?channel/12.92:((channel+.055)/1.055)**2.4}var NO_DEPTH_MAX_DIMENSION=2;var FULL_LIGHTING=Object.freeze({ambient:.5,diffuse:.5});var FULL_AMBIENT_GLSL=FULL_LIGHTING.ambient.toFixed(2);var FULL_DIFFUSE_GLSL=FULL_LIGHTING.diffuse.toFixed(2);var POINT_TINT_GLSL=`// The tint while a highlight is shown (HIGHLIGHT_TINT): every color mixed
// toward u_tint.rgb, the background, by u_tint.a.
uniform vec4 u_tint;`;var HP_VS_FULL=`#version 300 es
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
`;var HIGHLIGHT_STYLES_BY_QUALITY=Object.freeze({full:Object.freeze({scale:1.75,ringWidth:.42,ringStyle:0,animated:true}),sculpted:Object.freeze({scale:1.75,ringWidth:.42,ringStyle:0,animated:false}),light:Object.freeze({scale:1.7,ringWidth:.44,ringStyle:1,animated:false}),ultralight:Object.freeze({scale:1.65,ringWidth:.46,ringStyle:2,animated:false}),ink:Object.freeze({scale:1.7,ringWidth:.44,ringStyle:1,animated:false})});var HIGHLIGHT_COLOR=Object.freeze([.4,.85,1]);var HIGHLIGHT_RING_BLACK=Object.freeze([0,0,0]);var HIGHLIGHT_RING_WHITE=Object.freeze([1,1,1]);function highlightRingColorFor(dotColor){const luminance=.2126*srgbToLinear(dotColor[0])+.7152*srgbToLinear(dotColor[1])+.0722*srgbToLinear(dotColor[2]);return(luminance+.05)**2>=.05*1.05?HIGHLIGHT_RING_BLACK:HIGHLIGHT_RING_WHITE}var HIGHLIGHT_RING_COLOR=highlightRingColorFor(HIGHLIGHT_COLOR);var HIGHLIGHT_RING_INNER_GAP=1.08;var HIGHLIGHT_RING_RATIO=1.65;var HIGHLIGHT_RING_FROM_PX=2;var HIGHLIGHT_RING_WHOLE_PX=4;var HP_VS_HIGHLIGHT=`#version 300 es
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
`;var AREA_DEPTH=Object.freeze({1:6,2:3});var DRAW_AREAS=64;var mapUnitsOf=dimensionLevel=>drawsByAreas(dimensionLevel)?DRAW_AREAS:1;function drawsByAreas(dimensionLevel){return dimensionLevel<=NO_DEPTH_MAX_DIMENSION}function areaOf(positions,dimensionLevel,bounds){if(!drawsByAreas(dimensionLevel))return cell=>Number.isNaN(positions[cell*dimensionLevel])?1:0;const depth=AREA_DEPTH[dimensionLevel];const middles=(low,high)=>{const out=new Float64Array(1<<depth);const halve=(at,from,to)=>{if(at>=out.length)return;const middle=(from+to)*.5;out[at]=middle;halve(2*at,from,middle);halve(2*at+1,middle,to)};halve(1,low,high);return out};const alongX=middles(bounds.minX,bounds.maxX);if(dimensionLevel===1){return cell=>{const x=positions[cell];if(x!==x)return DRAW_AREAS;let at=1;for(let level=0;level<6;level++)at=2*at+(x>=alongX[at]?1:0);return at-DRAW_AREAS}}const alongY=middles(bounds.minY,bounds.maxY);const place=value=>(value&4)<<2|(value&2)<<1|value&1;const ofX=Uint8Array.from({length:8},(_,value)=>place(value));const ofY=Uint8Array.from({length:8},(_,value)=>place(value)<<1);return cell=>{const x=positions[cell*2];if(x!==x)return DRAW_AREAS;const y=positions[cell*2+1];let atX=x>=alongX[1]?3:2;atX=2*atX+(x>=alongX[atX]?1:0);atX=2*atX+(x>=alongX[atX]?1:0);let atY=y>=alongY[1]?3:2;atY=2*atY+(y>=alongY[atY]?1:0);atY=2*atY+(y>=alongY[atY]?1:0);return ofX[atX-8]|ofY[atY-8]}}function dealToUnits(unitOf,unitCount,priority,byPriority){const n=unitOf.length;const{bandEnds,levelBands}=drawBands(n);const bandCount=bandEnds.length;const stride=unitCount+1;const leafOffsets=new Uint32Array(bandCount*stride);const next=new Uint32Array(stride+1);const indices=allocateTypedArray(Uint32Array,n,"Draw order");const admissionLevels=priority.seed===null?null:allocateTypedArray(Uint8Array,n,"Level-of-detail admission");for(let band=0,start=0,level=0;band<bandCount;start=bandEnds[band++]){const end=bandEnds[band];next.fill(0);if(byPriority===null)for(let rank=start;rank<end;rank++)next[unitOf[rank]+1]++;else for(let rank=start;rank<end;rank++)next[unitOf[byPriority[rank]]+1]++;next[0]=start;for(let unit=1;unit<=stride;unit++)next[unit]+=next[unit-1];leafOffsets.set(next.subarray(0,stride),band*stride);if(byPriority===null){for(let cell=start;cell<end;cell++)indices[next[unitOf[cell]]++]=cell}else{while(levelBands[level]<band)level++;const admitted=level===levelBands.length-1?LOD_FULL_DETAIL_ADMISSION_LEVEL:level;for(let rank=start;rank<end;rank++){const cell=byPriority[rank];indices[next[unitOf[cell]]++]=cell;admissionLevels[cell]=admitted}}}return{indices,bandCount,bandEnds,levelBands,admissionLevels,leafCount:unitCount,leafOffsets,pointCount:n,ranked:priority.seed===null}}function mapDrawOrder(positions,dimensionLevel,priority,byPriority=cellsByPriority(positions.length/dimensionLevel,priority)){const bounds=treeBounds(positions,dimensionLevel);const area=areaOf(positions,dimensionLevel,bounds);const areas=allocateTypedArray(Uint8Array,positions.length/dimensionLevel,"Draw areas");for(let cell=0;cell<areas.length;cell++)areas[cell]=area(cell);return{...dealToUnits(areas,mapUnitsOf(dimensionLevel),priority,byPriority),bounds}}function numberDrawLeaves(root){const leaves=[];const visit=node=>{node.leafStart=leaves.length;node.drawUnit=node.children===null;if(!node.drawUnit){for(const child of node.children)if(child!==null)visit(child)}else if(node.indices instanceof Uint32Array){leaves.push(node)}else{throw new ContractError("spatial-tree-leaf-ids","A draw order is made of a tree whose every leaf holds its ids as a Uint32Array.")}node.leafEnd=leaves.length};visit(root);return leaves}function dropLeafIds(root){const stack=[root];while(stack.length>0){const node=stack.pop();if(node===null)continue;if(node.children===null){if(node.drawUnit!==true)throw Object.assign(new Error("A tree's leaf ids are dropped only after its draw order numbered its leaves."),{code:"draw-order-leaf-ids-unnumbered"});node.indices=null}else{for(const child of node.children)stack.push(child)}}}var LOD_LADDER_FIRST_COUNT=1e3;var DRAW_BAND_POINTS=2**21;function lodLadder(pointCount){if(!Number.isSafeInteger(pointCount)||pointCount<0){throw Object.assign(new RangeError(`A level-of-detail ladder needs a cell count, not ${pointCount}.`),{code:"lod-ladder-cells"})}const counts=[];for(let count=LOD_LADDER_FIRST_COUNT;count<pointCount;count=Math.floor(count*5/4)){counts.push(count)}counts.push(pointCount);return counts}function drawBands(pointCount,bandPoints=DRAW_BAND_POINTS){if(!Number.isSafeInteger(bandPoints)||bandPoints<=0){throw Object.assign(new RangeError(`A draw band holds a positive number of cells, not ${bandPoints}.`),{code:"draw-band-size"})}const ladder=lodLadder(pointCount);const ends=[];const levelBands=new Uint8Array(ladder.length);let previous=0;for(let level=0;level<ladder.length;level++){const end=ladder[level];for(let split=(Math.floor(previous/bandPoints)+1)*bandPoints;split<end;split+=bandPoints){ends.push(split)}if(end>previous||ends.length===0)ends.push(end);if(ends.length>LOD_FULL_DETAIL_ADMISSION_LEVEL){throw Object.assign(new RangeError(`A draw order of ${formatCountOf(pointCount,"cell")} needs more than ${LOD_FULL_DETAIL_ADMISSION_LEVEL} bands.`),{code:"draw-order-too-many-bands"})}levelBands[level]=ends.length-1;previous=end}return{bandEnds:Uint32Array.from(ends),levelBands,ladder}}function treeDrawOrder(root,pointCount,priority){const byPriority=cellsByPriority(pointCount,priority);const leaves=numberDrawLeaves(root);const unitOf=allocateTypedArray(Uint32Array,pointCount,"Draw units").fill(leaves.length);let placed=0;leaves.forEach((leaf,unit)=>{for(const cell of leaf.indices){if(cell>=pointCount){throw Object.assign(new RangeError(`Draw order: leaf contains source ID ${cell} outside ${formatCountOf(pointCount,"point")}.`),{code:"draw-order-leaf-outside"})}unitOf[cell]=unit}placed+=leaf.indices.length});if(placed>pointCount){throw Object.assign(new Error(`Draw order: leaves own ${placed} source IDs but the dataset contains ${pointCount}.`),{code:"draw-order-leaf-count"})}return dealToUnits(unitOf,leaves.length,priority,byPriority)}function drawOrderTransferList(order){const list=[order.indices.buffer,order.bandEnds.buffer,order.leafOffsets.buffer,order.levelBands.buffer];if(order.admissionLevels!==null)list.push(order.admissionLevels.buffer);return list}function buildSpatialTreeJob(request,{releasePositions=false}={}){const{dimensionLevel,maxPointsPerNode,maxDepth,priority=DEFAULT_CELL_PRIORITY}=request;const pointCount=request.positions.length/dimensionLevel;const tree=buildSpatialTree(request.positions,dimensionLevel,maxPointsPerNode,maxDepth);if(releasePositions)request.positions=null;if(drawsByAreas(dimensionLevel)){packLeafIndices(tree,tree.root.pointCount);return{tree,order:null}}const order=treeDrawOrder(tree.root,pointCount,reviveCellPriority(priority));dropLeafIds(tree.root);return{tree,order}}function packLeafIndices(tree,pointCount){const packed=new Uint32Array(pointCount);let offset=0;const stack=[tree.root];while(stack.length>0){const node=stack.pop();if(node===null)continue;if(node.indices){packed.set(node.indices,offset);node.indices=packed.subarray(offset,offset+node.indices.length);offset+=node.indices.length}if(node.children)for(const child of node.children)stack.push(child)}}function encodeSpatialTreeJobResult(result,dimensionLevel){const{encoded,transfer}=encodeSpatialTree(result.tree,dimensionLevel);return{reply:{tree:encoded,order:result.order},transfer:result.order===null?transfer:[...transfer,...drawOrderTransferList(result.order)]}}var KEPT=["code","kind","key","reason","bytes","details","facts","columns","feature","offset","status","url","folderChanges","read","path"];function toWire(error,context={}){return recordOf(error,context,new Set)}function recordOf(error,context,seen){if(error===null||typeof error!=="object"||typeof error.message!=="string"){return{name:"Error",message:String(error),...contextOf(context)}}const record={name:typeof error.name==="string"?error.name:"Error",message:error.message,...contextOf(context)};if(typeof error.stack==="string"&&error.stack!=="")record.stack=error.stack;seen.add(error);const kind=cancellationKind(error);if(kind!==null)record.kind=kind;if(isReported(error))record.reported=true;if(typeof error.source==="string")record.sourceType=error.source;for(const key of KEPT){if(key==="code"&&typeof DOMException==="function"&&error instanceof DOMException)continue;if(error[key]===void 0)continue;try{record[key]=structuredClone(error[key])}catch{record[key]=String(error[key])}}if(error.cause!==void 0&&!seen.has(error.cause))record.cause=recordOf(error.cause,context,seen);if(Array.isArray(error.errors))record.errors=error.errors.filter(item=>!seen.has(item)).map(item=>recordOf(item,context,seen));return record}function contextOf({thread,request}={}){return{...typeof thread==="string"&&thread!==""?{thread}:{},...typeof request==="string"&&request!==""?{request}:{}}}var pendingValues=new Map;var named={priority:OPEN_ORDER_PRIORITY,byPriority:null,failure:null};self.onmessage=({data})=>{if(data.kind==="cells"){const priority=reviveCellPriority(data.priority);named={priority,byPriority:null,failure:null};try{named.byPriority=cellsByPriority(data.cells,priority)}catch(error){named.failure=error}return}const{id}=data;try{if(data.kind==="values"){let values=pendingValues.get(id);if(values===void 0){values=new ArrayAssembly(data.slice.constructor,data.total);pendingValues.set(id,values)}if(data.slice.length>0)values.put(data.offset,data.slice);return}const assembly=pendingValues.get(id);pendingValues.delete(id);if(assembly===void 0)throw new Error(`${data.kind} request arrived without its values`);if(data.kind==="order"){if(named.failure!==null)throw named.failure;const order=mapDrawOrder(assembly.result,data.dimensionLevel,named.priority,named.byPriority);self.postMessage({id,order},drawOrderTransferList(order));return}const request={...data,positions:assembly.result};delete request.kind;const{reply,transfer}=encodeSpatialTreeJobResult(buildSpatialTreeJob(request,{releasePositions:true}),request.dimensionLevel);self.postMessage({id,...reply},transfer)}catch(error){pendingValues.delete(id);self.postMessage({id,error:toWire(error,{thread:"the spatial tree worker",request:data.kind==="order"?"ordering a map's cells":"building a spatial index"})})}};
//# sourceMappingURL=spatial-tree-worker.a30174f454f1.js.map
