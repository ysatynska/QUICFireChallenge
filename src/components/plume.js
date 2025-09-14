AFRAME.registerSystem('conformal-plume', {
  schema: { speed: {type:'number', default:1}, playing:{type:'boolean', default:false} },

  init() {
    this.simTime = 0;            // seconds
    this._externalDrive = false; // when true, we mirror an external clock
  },

  // External drive hooks (fire-from-logs will call these)
  useExternalClock(on = true) { this._externalDrive = !!on; },
  syncExternal(simTime, playing) {
    this._externalDrive = true;
    this.simTime = Number(simTime) || 0;
    this.data.playing = !!playing;
  },

  // ✅ One canonical reset API
  resetClock(t = 0) {
    this.simTime = Number(t) || 0;
    // tell all slices to hard-clear their alpha masks and rewind
    this.el.emit('conformal-plume-reset', { simTime: this.simTime }, false);
  },

  playClock()  { this.data.playing = true;  },
  pauseClock() { this.data.playing = false; },

  tick(time, dt) {
    if (this._externalDrive || !this.data.playing) return;
    const dtSec = (dt || 0) / 1000;
    this.simTime += dtSec * (this.data.speed || 1);
  }
});



AFRAME.registerComponent('conformal-plume-stack-manager', {
  schema: {
    attachTo:    {type: 'string',  default: '#segmented-plane'},

    // z-slice generation
    zStart:      {type: 'int',     default: 0},
    zCount:      {type: 'int',     default: 25},
    zStep:       {type: 'int',     default: 1},     // sequence: zStart, zStart+zStep, ...
    digits:      {type: 'int',     default: 0},     // 0 = no padding; e.g., 3 -> 001
    logPattern:  {type: 'string',  default: '/qu_wplume/plume_z${z}.txt'},

    // vertical stacking above terrain (meters)
    baseOffsetY: {type: 'number',  default: 1.5},
    spacing:     {type: 'number',  default: 1.0},

    // plume visuals forwarded to children (feel free to adjust)
    opacity:     {type: 'number',  default: 0.35},
    color:       {type: 'color',   default: '#ff66ff'},
    wireframe:   {type: 'boolean', default: false},
    additive:    {type: 'boolean', default: false},
    stride:      {type: 'int',     default: 1},
    checkerPreview:{type:'boolean', default: false},
    polygonEps:  {type: 'number',  default: 2.0},

    // animation params (children will *ignore* their own internal clock)
    holdSeconds: {type: 'number',  default: 360},
    updateIntervalMs:{type:'number', default: 100},

    // control
    startWhenAllReady: {type:'boolean', default: true}, // wait for all logs loaded
    autoStart:         {type:'boolean', default: true}, // play right after reset(0)
    clockSpeed:        {type:'number',  default: 1}     // sim sec / real sec
  },

  init() {
    const scn = this.el.sceneEl;
    this._children = [];
    this._readyCount = 0;
    this._expected = this.data.zCount;

    // Configure global clock now (paused at t=0 until we say go)
    const sys = scn.systems['conformal-plume'];
    if (!sys) {
      console.error('[conformal-plume-stack-manager] conformal-plume system missing');
      return;
    }
    sys.pauseClock();
    sys.resetClock(0);
    scn.setAttribute('conformal-plume', {speed: this.data.clockSpeed, playing: false});

    // Build children
    const pad = (n, d) => (d > 0 ? String(n).padStart(d, '0') : String(n));
    const z0 = this.data.zStart, S = this.data.zStep;

    for (let i = 0; i < this.data.zCount; i++) {
      const zVal = z0 + i*S;
      const logPath = this.data.logPattern.replace('${z}', pad(zVal, this.data.digits));
      const y = this.data.baseOffsetY + i*this.data.spacing;

      const child = document.createElement('a-entity');
      child.setAttribute('conformal-plane-stack', {
        // geometry hookup
        attachTo: this.data.attachTo,
        count: 1,
        baseOffsetY: y,
        spacing: 0.0,                 // unused since count=1
        stride: this.data.stride,
        polygonEps: this.data.polygonEps,

        // look
        opacity: this.data.opacity,
        color: this.data.color,
        wireframe: this.data.wireframe,
        additive: this.data.additive,
        checkerPreview: this.data.checkerPreview,

        // animation (child uses shared clock; its local speed flag is ignored)
        logSrc: logPath,
        holdSeconds: this.data.holdSeconds,
        updateIntervalMs: this.data.updateIntervalMs,
        playOnStart: false,           // IMPORTANT: we start via shared clock
        useClock: true,               // NEW: follow the system clock
        sliceZ: zVal                  // just for debugging/logging
      });

      // Track readiness
      child.addEventListener('plume-ready', () => {
        this._readyCount++;
        if (this.data.startWhenAllReady && this._readyCount === this._expected) {
          sys.resetClock(0);
          if (this.data.autoStart) sys.playClock();
        }
      });

      this.el.appendChild(child);
      this._children.push(child);
    }

    // If not waiting for all ready, start immediately
    if (!this.data.startWhenAllReady && this.data.autoStart) {
      sys.resetClock(0);
      sys.playClock();
    }
  },

  // Expose simple controls
  play()  { this.el.sceneEl.systems['conformal-plume']?.playClock();  }
  ,
  pause() { this.el.sceneEl.systems['conformal-plume']?.pauseClock(); }
  ,
  reset(t=0) { this.el.sceneEl.systems['conformal-plume']?.resetClock(t); }
});


// AFRAME.registerComponent('conformal-plane-stack', {
//   schema: {
//     attachTo:       {type:'string',  default:'#segmented-plane'},
//     count:          {type:'int',     default:6},
//     spacing:        {type:'number',  default:0.6},
//     baseOffsetY:    {type:'number',  default:1.5},
//     stride:         {type:'int',     default:1},
//     opacity:        {type:'number',  default:0.35},
//     color:          {type:'color',   default:'#ff66ff'},
//     wireframe:      {type:'boolean', default:false},
//     additive:       {type:'boolean', default:false},

//     // plume / animation
//     logSrc:         {type:'string',  default:''},     // /qu_wplume/plume_z001.log
//     holdSeconds:    {type:'number',  default:120},    // how long a hit stays black
//     speed:          {type:'number',  default:1},      // sim-time multiplier
//     updateIntervalMs:{type:'number', default:100},    // upload texture at this cadence
//     playOnStart:    {type:'boolean', default:true},

//     // misc / debug
//     checkerPreview: {type:'boolean', default:true},
//     polygonEps:     {type:'number',  default:2.0}
//   },

//   init() {
//     this._inst = null;

//     // texture & grid
//     this._alphaBytes = null;
//     this._alphaTex   = null;
//     this._W = 0; this._H = 0;

//     // animation state
//     this._isPlaying = !!this.data.playOnStart;
//     this._simTime = 0;                 // seconds (float)
//     this._lastProcessedSec = -1;       // last whole second processed
//     this._accumUploadMs = 0;           // throttle texture uploads
//     this._alphaDirty = false;

//     // event structures
//     this._eventsBySec = new Map();     // t -> [x0,y0, x1,y1, ...]
//     this._expiresAt   = null;          // Int32Array size W*H (stores expiry second for each cell)
//     this._expiryBuckets = new Map();   // t -> [idx, idx, ...]

//     const t = document.querySelector(this.data.attachTo);
//     if (!t) return console.error('[conformal-plane-stack] attachTo not found');
//     const ready = () => this._build(t);
//     if (t.hasFinished) ready(); else t.addEventListener('plane-completed', ready, {once:true});
//   },

//   // External controls (optional)
//   // play()  { this._isPlaying = true; }
//   // pause() { this._isPlaying = false; }
//   // reset(simTime = 0) {
//   //   this._isPlaying = false;
//   //   this._simTime = simTime;
//   //   this._lastProcessedSec = Math.floor(simTime) - 1;
//   //   if (this._alphaBytes) this._alphaBytes.fill(0);
//   //   if (this._expiresAt)  this._expiresAt.fill(0);
//   //   this._expiryBuckets.clear();
//   //   this._alphaDirty = true;
//   //   if (this._alphaTex) this._alphaTex.needsUpdate = true;
//   // },

//   update(oldData={}) {
//     if (!this._inst) return;
//     const mat = this._inst.material;
//     if (mat && mat.isShaderMaterial) {
//       if (oldData.color   !== this.data.color)   mat.uniforms.uColor.value.set(this.data.color);
//       if (oldData.opacity !== this.data.opacity) mat.uniforms.uOpacity.value = this.data.opacity;
//       mat.wireframe = this.data.wireframe;
//       mat.blending  = this.data.additive ? AFRAME.THREE.AdditiveBlending : AFRAME.THREE.NormalBlending;
//       mat.needsUpdate = true;
//     }
//     // reload log if path changed
//     if (oldData.logSrc !== this.data.logSrc && this._W && this._H) {
//       this._eventsBySec.clear();
//       this.reset(0);
//       if (this.data.logSrc) this._loadLog(this.data.logSrc);
//     }
//   },

//   remove() {
//     if (this._inst) {
//       this._inst.geometry?.dispose?.();
//       this._inst.material?.alphaMap?.dispose?.();
//       this._inst.material?.dispose?.();
//       this._inst.parent?.remove(this._inst);
//       this._inst = null;
//     }
//     this._alphaBytes = null;
//     this._alphaTex = null;
//     this._eventsBySec.clear();
//     this._expiryBuckets.clear();
//     this._expiresAt = null;
//   },

//   async _build(terrainEl) {
//     const THREE = AFRAME.THREE;
//     const mesh = terrainEl.getObject3D('mesh');
//     if (!mesh || !mesh.geometry) return console.error('[conformal-plane-stack] terrain mesh missing');

//     // --- pick geometry (optionally downsample) ---
//     const stride = Math.max(1, this.data.stride|0);
//     const H = terrainEl.segLenH|0, W = terrainEl.segLenW|0;
//     const src = mesh.geometry;
//     let geom = src;

//     if (stride > 1 && H && W && src.getAttribute('position')) {
//       geom = this._makeDownsampledGeometry(src, H, W, stride);
//     } else {
//       geom = src.clone();
//     }

//     // --- shader material (unlit) ---
//     const mat = new THREE.ShaderMaterial({
//       transparent: true,
//       depthWrite: false,
//       side: THREE.DoubleSide,
//       wireframe: this.data.wireframe,
//       blending: this.data.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
//       polygonOffset: true,
//       polygonOffsetFactor: this.data.polygonEps,
//       polygonOffsetUnits:  this.data.polygonEps,
//       uniforms: {
//         uColor:    { value: new THREE.Color(this.data.color) },
//         uOpacity:  { value: this.data.opacity },
//         uAlphaMap: { value: null }
//       },
//       vertexShader: `
//         varying vec2 vUv;
//         #include <common>
//         #include <fog_pars_vertex>
//         void main() {
//           vUv = uv;
//           vec4 mvPosition = vec4(position, 1.0);
//           #ifdef USE_INSTANCING
//             mvPosition = instanceMatrix * mvPosition;
//           #endif
//           mvPosition = modelViewMatrix * mvPosition;
//           gl_Position = projectionMatrix * mvPosition;
//           #include <fog_vertex>
//         }
//       `,
//       fragmentShader: `
//         uniform vec3  uColor;
//         uniform float uOpacity;
//         uniform sampler2D uAlphaMap;
//         varying vec2 vUv;

//         #include <common>
//         #include <fog_pars_fragment>

//         void main() {
//           // Align mask with terrain: 90° CCW UV rotate
//           vec2 uvR = vec2(1.0 - vUv.y, vUv.x);
//           float a  = texture2D(uAlphaMap, uvR).r;

//           float alpha = a * uOpacity;
//           if (alpha <= 0.001) discard;

//           gl_FragColor = vec4(uColor, alpha);

//           #include <tonemapping_fragment>
//           #ifdef USE_ENCODING
//             #include <encodings_fragment>
//           #else
//             #include <colorspace_fragment>
//           #endif
//           #include <fog_fragment>
//         }
//       `,
//       fog: true
//     });

//     // --- instanced copies, positioned above terrain ---
//     const parentObj = mesh.parent || this.el.sceneEl.object3D;
//     const inst = new THREE.InstancedMesh(geom, mat, Math.max(1, this.data.count|0));
//     inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
//     inst.frustumCulled = false;
//     parentObj.add(inst);

//     mesh.updateWorldMatrix(true, true);
//     const worldPos = new THREE.Vector3();
//     const worldQuat = new THREE.Quaternion();
//     const worldScale = new THREE.Vector3();
//     mesh.matrixWorld.decompose(worldPos, worldQuat, worldScale);

//     const parentInv = new THREE.Matrix4().copy(parentObj.matrixWorld).invert();
//     const mWorld = new THREE.Matrix4();
//     const mLocal = new THREE.Matrix4();
//     const pos = new THREE.Vector3();

//     for (let i = 0; i < inst.count; i++) {
//       pos.copy(worldPos).addScaledVector(new THREE.Vector3(0,1,0), this.data.baseOffsetY + i*this.data.spacing);
//       mWorld.compose(pos, worldQuat, worldScale);
//       mLocal.multiplyMatrices(parentInv, mWorld);
//       inst.setMatrixAt(i, mLocal);
//     }
//     inst.instanceMatrix.needsUpdate = true;

//     this._inst = inst;

//     // --- alpha texture setup ---
//     this._W = W; this._H = H;
//     const {alphaBytes, alphaTex} = this._makeAlphaTexture(W, H, this.data.checkerPreview);
//     this._alphaBytes = alphaBytes;
//     this._alphaTex   = alphaTex;
//     mat.uniforms.uAlphaMap.value = alphaTex;

//     // per-cell expiry second (0 means inactive)
//     this._expiresAt = new Int32Array(W * H);

//     // --- load log & start ---
//     if (this.data.logSrc) {
//       try { await this._loadLog(this.data.logSrc); }
//       catch (e) { console.warn('[conformal-plane-stack] failed to load plume log:', e); }
//     }

//     const bb = new THREE.Box3().setFromObject(mesh);
//     console.log('[conformal-plane-stack]',
//       'layers:', inst.count, 'stride:', stride, 'terrain topY:', bb.max.y.toFixed(2));
//   },

//   _makeDownsampledGeometry(srcGeom, H, W, stride) {
//     const THREE = AFRAME.THREE;
//     const posA = srcGeom.getAttribute('position').array;
//     const rows = []; for (let r=0; r<H; r+=stride) rows.push(r); if (rows[rows.length-1] !== H-1) rows.push(H-1);
//     const cols = []; for (let c=0; c<W; c+=stride) cols.push(c); if (cols[cols.length-1] !== W-1) cols.push(W-1);
//     const H2 = rows.length, W2 = cols.length;

//     const positions = new Float32Array(H2 * W2 * 3);
//     const uvs       = new Float32Array(H2 * W2 * 2);
//     let p = 0, u = 0;

//     for (let ri=0; ri<H2; ri++) {
//       const r = rows[ri];
//       for (let ci=0; ci<W2; ci++) {
//         const c = cols[ci];
//         const i = (r*W + c) * 3;
//         positions[p++] = posA[i+0];
//         positions[p++] = posA[i+1];
//         positions[p++] = posA[i+2];
//         uvs[u++] = c/(W-1);
//         uvs[u++] = r/(H-1);
//       }
//     }

//     const index = new Uint32Array((H2-1)*(W2-1)*6);
//     let k = 0;
//     for (let ri=0; ri<H2-1; ri++) {
//       for (let ci=0; ci<W2-1; ci++) {
//         const i00 = ri*W2 + ci;
//         const i10 = i00 + 1;
//         const i01 = (ri+1)*W2 + ci;
//         const i11 = i01 + 1;
//         index[k++] = i00; index[k++] = i01; index[k++] = i10;
//         index[k++] = i10; index[k++] = i01; index[k++] = i11;
//       }
//     }

//     const g = new THREE.BufferGeometry();
//     g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
//     g.setAttribute('uv',       new THREE.BufferAttribute(uvs, 2));
//     g.setIndex(new THREE.BufferAttribute(index, 1));
//     g.computeVertexNormals();
//     return g;
//   },

//   _makeAlphaTexture(W, H, checker) {
//     const THREE = AFRAME.THREE;
//     const alphaBytes = new Uint8Array(W * H);

//     if (checker) {
//       for (let r = 0; r < H; r++) {
//         for (let c = 0; c < W; c++) {
//           if (((r>>5)&1) ^ ((c>>5)&1)) alphaBytes[r*W + c] = 120; // visible preview
//         }
//       }
//     }

//     // Use RedFormat (no deprecated Luminance) + no mipmaps (prevents LOD warnings)
//     const alphaTex = new THREE.DataTexture(alphaBytes, W, H, THREE.RedFormat, THREE.UnsignedByteType);
//     alphaTex.colorSpace = THREE.NoColorSpace;
//     alphaTex.flipY = false;
//     alphaTex.generateMipmaps = false;
//     alphaTex.minFilter = THREE.NearestFilter;
//     alphaTex.magFilter = THREE.NearestFilter;
//     alphaTex.needsUpdate = true;
//     return { alphaBytes, alphaTex };
//   },

//   async _loadLog(src) {
//     const txt = await fetch(src).then(r => {
//       if (!r.ok) throw new Error(`HTTP ${r.status}`);
//       return r.text();
//     });
//     this._parseLogToEvents(txt, this._W, this._H);
//     // optionally start at first timestamp
//     this._isPlaying = !!this.data.playOnStart;
//   },

//   _parseLogToEvents(text, W, H) {
//     this._eventsBySec.clear();
//     let tMin = Infinity, tMax = -Infinity, maxX = -1, maxY = -1;

//     const lines = text.split(/\r?\n/);
//     for (const line of lines) {
//       const s = line.trim();
//       if (!s) continue;
//       const parts = s.split(/\s+/);
//       const t = Number(parts[0]);
//       if (!Number.isFinite(t)) continue;

//       tMin = Math.min(tMin, t);
//       tMax = Math.max(tMax, t);
//       let arr = this._eventsBySec.get(t);
//       if (!arr) { arr = []; this._eventsBySec.set(t, arr); }

//       for (let i = 1; i + 1 < parts.length; i += 2) {
//         let x = Number(parts[i]), y = Number(parts[i+1]);
//         if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
//         x = x|0; y = y|0;
//         arr.push(x, y);
//         maxX = Math.max(maxX, x);
//         maxY = Math.max(maxY, y);
//       }
//     }

//     // Detect 1-based logs and shift to 0-based
//     const shiftX = (maxX >= W) ? 1 : 0;
//     const shiftY = (maxY >= H) ? 1 : 0;
//     if (shiftX || shiftY) {
//       for (const [t, arr] of this._eventsBySec) {
//         for (let i=0; i<arr.length; i+=2) { arr[i] -= shiftX; arr[i+1] -= shiftY; }
//       }
//     }

//     this._simTime = 0;
//     this._lastProcessedSec = -1;
//     console.log(`[conformal-plane-stack] parsed plume log: seconds ${tMin}..${tMax}, shift=(${shiftX},${shiftY})`);
//   },

//   // Efficiently schedule expirations without scanning the whole grid
//   _scheduleExpiry(idx, expireSec) {
//     this._expiresAt[idx] = expireSec;
//     let bucket = this._expiryBuckets.get(expireSec);
//     if (!bucket) { bucket = []; this._expiryBuckets.set(expireSec, bucket); }
//     bucket.push(idx);
//   },

//   tick(timeMs, dtMs) {
//     if (!this._alphaBytes || !this._alphaTex) return;
//     if (!this._isPlaying) return;

//     // advance sim time
//     const dtSec = (dtMs || 0) / 1000;
//     this._simTime += dtSec * (this.data.speed || 1);

//     // process whole seconds
//     const targetSec = Math.floor(this._simTime);
//     while (this._lastProcessedSec < targetSec) {
//       const t = ++this._lastProcessedSec;

//       // 1) expire cells that reach t
//       const expiring = this._expiryBuckets.get(t);
//       if (expiring && expiring.length) {
//         for (let i=0; i<expiring.length; i++) {
//           const idx = expiring[i];
//           if (this._expiresAt[idx] === t) { // still the latest schedule
//             this._alphaBytes[idx] = 0;
//             this._expiresAt[idx] = 0;
//             this._alphaDirty = true;
//           }
//         }
//         this._expiryBuckets.delete(t);
//       }

//       // 2) apply hits at t
//       const hits = this._eventsBySec.get(t);
//       if (hits && hits.length) {
//         for (let i=0; i<hits.length; i+=2) {
//           const x = hits[i], y = hits[i+1];
//           if (x>=0 && x<this._W && y>=0 && y<this._H) {
//             const idx = y*this._W + x;
//             this._alphaBytes[idx] = 255;                // visible now
//             const expireAt = t + Math.max(1, this.data.holdSeconds|0);
//             this._scheduleExpiry(idx, expireAt);        // will turn back off later
//             this._alphaDirty = true;
//           }
//         }
//       }
//     }

//     // throttle texture uploads
//     this._accumUploadMs += dtMs;
//     if (this._alphaDirty && this._accumUploadMs >= (this.data.updateIntervalMs || 100)) {
//       this._alphaTex.needsUpdate = true;
//       this._alphaDirty = false;
//       this._accumUploadMs = 0;
//     }
//   }
// });

AFRAME.registerComponent('conformal-plane-stack', {
  schema: {
    attachTo:       {type:'string',  default:'#segmented-plane'},
    count:          {type:'int',     default:6},
    spacing:        {type:'number',  default:0.6},
    baseOffsetY:    {type:'number',  default:1.5},
    stride:         {type:'int',     default:1},
    opacity:        {type:'number',  default:0.35},
    color:          {type:'color',   default:'#ff66ff'},
    wireframe:      {type:'boolean', default:false},
    additive:       {type:'boolean', default:false},

    // plume / animation
    logSrc:         {type:'string',  default:''},     // /qu_wplume/plume_z001.txt
    holdSeconds:    {type:'number',  default:120},    // how long a hit stays black
    speed:          {type:'number',  default:1},      // LOCAL fallback (unused if useClock=true)
    updateIntervalMs:{type:'number', default:100},    // upload texture at this cadence
    playOnStart:    {type:'boolean', default:true},

    // misc / debug
    checkerPreview: {type:'boolean', default:true},
    polygonEps:     {type:'number',  default:2.0},

    // NEW
    useClock:       {type:'boolean', default:false},  // follow conformal-plume system
    sliceZ:         {type:'int',     default:0}       // for logging only
  },

  init() {
    this._inst = null;

    // texture & grid
    this._alphaBytes = null;
    this._alphaTex   = null;
    this._W = 0; this._H = 0;

    // animation state
    this._isPlaying = !!this.data.playOnStart;
    this._simTime = 0;                 // seconds (float)
    this._lastProcessedSec = -1;       // last whole second processed
    this._accumUploadMs = 0;           // throttle texture uploads
    this._alphaDirty = false;

    // event structures
    this._eventsBySec = new Map();     // t -> [x0,y0, x1,y1, ...]
    this._expiresAt   = null;          // Int32Array size W*H (expiry second per cell)
    this._expiryBuckets = new Map();   // t -> [idx, idx, ...]

    // clock system (optional)
    this._clockSys = this.el.sceneEl.systems['conformal-plume'] || null;
    if (this.data.useClock && !this._clockSys) {
      console.warn('[conformal-plane-stack] useClock=true but system not found');
    }
    // listen for global resets → hard clear local buffers
    this._onGlobalReset = (e) => this.reset(e?.detail?.simTime ?? 0);
    this.el.sceneEl.addEventListener('conformal-plume-reset', this._onGlobalReset);

    const t = document.querySelector(this.data.attachTo);
    if (!t) return console.error('[conformal-plane-stack] attachTo not found');
    const ready = () => this._build(t);
    if (t.hasFinished) ready(); else t.addEventListener('plane-completed', ready, {once:true});
  },

  // External controls
  play()  { if (!this.data.useClock) this._isPlaying = true; }
  ,
  pause() { if (!this.data.useClock) this._isPlaying = false; }
  ,
  reset(simTime = 0) {
    // Works for both local and shared-clock modes
    this._isPlaying = this.data.useClock ? false : false; // local stays paused after reset
    this._simTime = simTime;
    this._lastProcessedSec = Math.floor(simTime) - 1;
    if (this._alphaBytes) this._alphaBytes.fill(0);
    if (this._expiresAt)  this._expiresAt.fill(0);
    this._expiryBuckets.clear();
    this._alphaDirty = true;
    if (this._alphaTex) this._alphaTex.needsUpdate = true;
  },

  update(oldData={}) {
    if (!this._inst) return;
    const mat = this._inst.material;
    if (mat && mat.isShaderMaterial) {
      if (oldData.color   !== this.data.color)   mat.uniforms.uColor.value.set(this.data.color);
      if (oldData.opacity !== this.data.opacity) mat.uniforms.uOpacity.value = this.data.opacity;
      mat.wireframe = this.data.wireframe;
      mat.blending  = this.data.additive ? AFRAME.THREE.AdditiveBlending : AFRAME.THREE.NormalBlending;
      mat.needsUpdate = true;
    }
    // reload log if path changed
    if (oldData.logSrc !== this.data.logSrc && this._W && this._H) {
      this._eventsBySec.clear();
      this.reset(0);
      if (this.data.logSrc) this._loadLog(this.data.logSrc);
    }
  },

  remove() {
    this.el.sceneEl.removeEventListener('conformal-plume-reset', this._onGlobalReset);
    if (this._inst) {
      this._inst.geometry?.dispose?.();
      this._inst.material?.alphaMap?.dispose?.();
      this._inst.material?.dispose?.();
      this._inst.parent?.remove(this._inst);
      this._inst = null;
    }
    this._alphaBytes = null;
    this._alphaTex = null;
    this._eventsBySec.clear();
    this._expiryBuckets.clear();
    this._expiresAt = null;
  },

  async _build(terrainEl) {
    const THREE = AFRAME.THREE;
    const mesh = terrainEl.getObject3D('mesh');
    if (!mesh || !mesh.geometry) return console.error('[conformal-plane-stack] terrain mesh missing');

    // --- pick geometry (optionally downsample) ---
    const stride = Math.max(1, this.data.stride|0);
    const H = terrainEl.segLenH|0, W = terrainEl.segLenW|0;
    const src = mesh.geometry;
    let geom = src;

    if (stride > 1 && H && W && src.getAttribute('position')) {
      geom = this._makeDownsampledGeometry(src, H, W, stride);
    } else {
      geom = src.clone();
    }

    // --- shader material (unlit) ---
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      wireframe: this.data.wireframe,
      blending: this.data.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      polygonOffset: true,
      polygonOffsetFactor: this.data.polygonEps,
      polygonOffsetUnits:  this.data.polygonEps,
      uniforms: {
        uColor:    { value: new THREE.Color(this.data.color) },
        uOpacity:  { value: this.data.opacity },
        uAlphaMap: { value: null }
      },
      vertexShader: `
        varying vec2 vUv;
        #include <common>
        #include <fog_pars_vertex>
        void main() {
          vUv = uv;
          vec4 mvPosition = vec4(position, 1.0);
          #ifdef USE_INSTANCING
            mvPosition = instanceMatrix * mvPosition;
          #endif
          mvPosition = modelViewMatrix * mvPosition;
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }
      `,
      fragmentShader: `
        uniform vec3  uColor;
        uniform float uOpacity;
        uniform sampler2D uAlphaMap;
        varying vec2 vUv;

        #include <common>
        #include <fog_pars_fragment>

        void main() {
          // Align mask with terrain: 90° CCW UV rotate
          vec2 uvR = vec2(1.0 - vUv.y, vUv.x);
          float a  = texture2D(uAlphaMap, uvR).r;

          float alpha = a * uOpacity;
          if (alpha <= 0.001) discard;

          gl_FragColor = vec4(uColor, alpha);

          #include <tonemapping_fragment>
          #ifdef USE_ENCODING
            #include <encodings_fragment>
          #else
            #include <colorspace_fragment>
          #endif
          #include <fog_fragment>
        }
      `,
      fog: true
    });

    // --- instanced copies, positioned above terrain ---
    const parentObj = mesh.parent || this.el.sceneEl.object3D;
    const inst = new THREE.InstancedMesh(geom, mat, Math.max(1, this.data.count|0));
    inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    inst.frustumCulled = false;
    parentObj.add(inst);

    mesh.updateWorldMatrix(true, true);
    const worldPos = new THREE.Vector3();
    const worldQuat = new THREE.Quaternion();
    const worldScale = new THREE.Vector3();
    mesh.matrixWorld.decompose(worldPos, worldQuat, worldScale);

    const parentInv = new THREE.Matrix4().copy(parentObj.matrixWorld).invert();
    const mWorld = new THREE.Matrix4();
    const mLocal = new THREE.Matrix4();
    const pos = new THREE.Vector3();

    for (let i = 0; i < inst.count; i++) {
      pos.copy(worldPos).addScaledVector(new THREE.Vector3(0,1,0), this.data.baseOffsetY + i*this.data.spacing);
      mWorld.compose(pos, worldQuat, worldScale);
      mLocal.multiplyMatrices(parentInv, mWorld);
      inst.setMatrixAt(i, mLocal);
    }
    inst.instanceMatrix.needsUpdate = true;

    this._inst = inst;

    // --- alpha texture setup ---
    this._W = W; this._H = H;
    const {alphaBytes, alphaTex} = this._makeAlphaTexture(W, H, this.data.checkerPreview);
    this._alphaBytes = alphaBytes;
    this._alphaTex   = alphaTex;
    mat.uniforms.uAlphaMap.value = alphaTex;

    // per-cell expiry second (0 means inactive)
    this._expiresAt = new Int32Array(W * H);

    // --- load log & signal readiness ---
    if (this.data.logSrc) {
      try {
        await this._loadLog(this.data.logSrc);
        this.el.emit('plume-ready', {z: this.data.sliceZ}, false);
      } catch (e) {
        console.warn('[conformal-plane-stack] failed to load plume log:', e);
      }
    }

    const bb = new AFRAME.THREE.Box3().setFromObject(inst);
    console.log('[conformal-plane-stack]',
      'z', this.data.sliceZ, '| layers:', inst.count, 'stride:', stride, 'topY:', bb.max.y.toFixed(2));
  },

  _makeDownsampledGeometry(srcGeom, H, W, stride) {
    const THREE = AFRAME.THREE;
    const posA = srcGeom.getAttribute('position').array;
    const rows = []; for (let r=0; r<H; r+=stride) rows.push(r); if (rows[rows.length-1] !== H-1) rows.push(H-1);
    const cols = []; for (let c=0; c<W; c+=stride) cols.push(c); if (cols[cols.length-1] !== W-1) cols.push(W-1);
    const H2 = rows.length, W2 = cols.length;

    const positions = new Float32Array(H2 * W2 * 3);
    const uvs       = new Float32Array(H2 * W2 * 2);
    let p = 0, u = 0;

    for (let ri=0; ri<H2; ri++) {
      const r = rows[ri];
      for (let ci=0; ci<W2; ci++) {
        const c = cols[ci];
        const i = (r*W + c) * 3;
        positions[p++] = posA[i+0];
        positions[p++] = posA[i+1];
        positions[p++] = posA[i+2];
        uvs[u++] = c/(W-1);
        uvs[u++] = r/(H-1);
      }
    }

    const index = new Uint32Array((H2-1)*(W2-1)*6);
    let k = 0;
    for (let ri=0; ri<H2-1; ri++) {
      for (let ci=0; ci<W2-1; ci++) {
        const i00 = ri*W2 + ci;
        const i10 = i00 + 1;
        const i01 = (ri+1)*W2 + ci;
        const i11 = i01 + 1;
        index[k++] = i00; index[k++] = i01; index[k++] = i10;
        index[k++] = i10; index[k++] = i01; index[k++] = i11;
      }
    }

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    g.setAttribute('uv',       new THREE.BufferAttribute(uvs, 2));
    g.setIndex(new THREE.BufferAttribute(index, 1));
    g.computeVertexNormals();
    return g;
  },

  _makeAlphaTexture(W, H, checker) {
    const THREE = AFRAME.THREE;
    const alphaBytes = new Uint8Array(W * H);

    if (checker) {
      for (let r = 0; r < H; r++) {
        for (let c = 0; c < W; c++) {
          if (((r>>5)&1) ^ ((c>>5)&1)) alphaBytes[r*W + c] = 120; // visible preview
        }
      }
    }

    const alphaTex = new THREE.DataTexture(alphaBytes, W, H, THREE.RedFormat, THREE.UnsignedByteType);
    alphaTex.colorSpace = THREE.NoColorSpace;
    alphaTex.flipY = false;
    alphaTex.generateMipmaps = false;
    alphaTex.minFilter = THREE.NearestFilter;
    alphaTex.magFilter = THREE.NearestFilter;
    alphaTex.needsUpdate = true;
    return { alphaBytes, alphaTex };
  },

  async _loadLog(src) {
    const txt = await fetch(src).then(r => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.text();
    });
    this._parseLogToEvents(txt, this._W, this._H);
    // Shared-clock mode: we do NOT auto-play here
    if (!this.data.useClock) this._isPlaying = !!this.data.playOnStart;
  },

  _parseLogToEvents(text, W, H) {
    this._eventsBySec.clear();
    let tMin = Infinity, tMax = -Infinity, maxX = -1, maxY = -1;

    const lines = text.split(/\r?\n/);
    for (const line of lines) {
      const s = line.trim();
      if (!s) continue;
      const parts = s.split(/\s+/);
      const t = Number(parts[0]);
      if (!Number.isFinite(t)) continue;

      tMin = Math.min(tMin, t);
      tMax = Math.max(tMax, t);
      let arr = this._eventsBySec.get(t);
      if (!arr) { arr = []; this._eventsBySec.set(t, arr); }

      for (let i = 1; i + 1 < parts.length; i += 2) {
        let x = Number(parts[i]), y = Number(parts[i+1]);
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        x = x|0; y = y|0;
        arr.push(x, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
      }
    }

    // Detect 1-based logs and shift to 0-based
    const shiftX = (maxX >= W) ? 1 : 0;
    const shiftY = (maxY >= H) ? 1 : 0;
    if (shiftX || shiftY) {
      for (const [t, arr] of this._eventsBySec) {
        for (let i=0; i<arr.length; i+=2) { arr[i] -= shiftX; arr[i+1] -= shiftY; }
      }
    }

    this._simTime = 0;
    this._lastProcessedSec = -1;
    console.log(`[conformal-plane-stack] parsed plume log z=${this.data.sliceZ}: seconds ${tMin}..${tMax}, shift=(${shiftX},${shiftY})`);
  },

  _scheduleExpiry(idx, expireSec) {
    this._expiresAt[idx] = expireSec;
    let bucket = this._expiryBuckets.get(expireSec);
    if (!bucket) { bucket = []; this._expiryBuckets.set(expireSec, bucket); }
    bucket.push(idx);
  },

  tick(timeMs, dtMs) {
    if (!this._alphaBytes || !this._alphaTex) return;

    // Determine play state + time source
    let playing, simTimeNow;
    if (this.data.useClock && this._clockSys) {
      playing = this._clockSys.data.playing;
      simTimeNow = this._clockSys.simTime;
    } else {
      playing = this._isPlaying;
      const dtSec = (dtMs || 0) / 1000;
      this._simTime += dtSec * (this.data.speed || 1);
      simTimeNow = this._simTime;
    }
    if (!playing) {
      // still upload any pending pixel changes at cadence
      this._accumUploadMs += dtMs;
      if (this._alphaDirty && this._accumUploadMs >= (this.data.updateIntervalMs || 100)) {
        this._alphaTex.needsUpdate = true;
        this._alphaDirty = false;
        this._accumUploadMs = 0;
      }
      return;
    }

    // advance using whole seconds
    const targetSec = Math.floor(simTimeNow);
    while (this._lastProcessedSec < targetSec) {
      const t = ++this._lastProcessedSec;

      // 1) expire cells that reach t
      const expiring = this._expiryBuckets.get(t);
      if (expiring && expiring.length) {
        for (let i=0; i<expiring.length; i++) {
          const idx = expiring[i];
          if (this._expiresAt[idx] === t) {
            this._alphaBytes[idx] = 0;
            this._expiresAt[idx] = 0;
            this._alphaDirty = true;
          }
        }
        this._expiryBuckets.delete(t);
      }

      // 2) apply hits at t
      const hits = this._eventsBySec.get(t);
      if (hits && hits.length) {
        for (let i=0; i<hits.length; i+=2) {
          const x = hits[i], y = hits[i+1];
          if (x>=0 && x<this._W && y>=0 && y<this._H) {
            const idx = y*this._W + x;
            this._alphaBytes[idx] = 255;
            const expireAt = t + Math.max(1, this.data.holdSeconds|0);
            this._scheduleExpiry(idx, expireAt);
            this._alphaDirty = true;
          }
        }
      }
    }

    // throttle texture uploads
    this._accumUploadMs += dtMs;
    if (this._alphaDirty && this._accumUploadMs >= (this.data.updateIntervalMs || 100)) {
      this._alphaTex.needsUpdate = true;
      this._alphaDirty = false;
      this._accumUploadMs = 0;
    }
  }
});
