// ================================
// System: shared plume clock
// ================================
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
  },
  isExternal() { return this._externalDrive; }
});


// ==========================================
/* Manager: builds a vertical stack of slices

   New props you can use:
   - patternMaxOpacities: JSON/comma list of caps in [0,1], 1:1 with logPatterns
*/
AFRAME.registerComponent('conformal-plume-stack-manager', {
  schema: {
    attachTo:    {type: 'string',  default: '#segmented-plane'},

    // z-slice generation
    zStart:      {type: 'int',     default: 0},
    zCount:      {type: 'int',     default: 25},
    zStep:       {type: 'int',     default: 1},     // sequence: zStart, zStart+zStep, ...
    digits:      {type: 'int',     default: 0},     // 0 = no padding; e.g., 3 -> 001

    // single pattern fallback
    logPattern:  {type: 'string',  default: '/qu_wplume/plume_z${z}.txt'},

    // multiple patterns + optional per-pattern colors & opacity caps
    logPatterns:        {type:'string',  default:''},    // JSON array or comma-list with ${z}
    patternColors:      {type:'string',  default:''},    // JSON array or comma-list of hex colors
    patternMaxOpacities:{type:'string',  default:''},    // JSON array or comma-list of caps in [0,1]

    // vertical stacking above terrain (meters)
    baseOffsetY: {type: 'number',  default: 1.5},
    spacing:     {type: 'number',  default: 1.0},

    // visuals forwarded to children (opacity is deprecated/ignored)
    opacity:     {type: 'number',  default: 0.35}, // deprecated: kept for backward compat (ignored)
    color:       {type: 'color',   default: '#ff66ff'}, // fallback color per slice
    wireframe:   {type: 'boolean', default: false},
    additive:    {type: 'boolean', default: false},
    stride:      {type: 'int',     default: 1},
    checkerPreview:{type:'boolean', default: false},
    polygonEps:  {type: 'number',  default: 2.0},

    // animation params (children will *ignore* their own internal clock)
    holdSeconds:     {type: 'number',  default: 360},
    updateIntervalMs:{type:'number',   default: 100},

    // control
    startWhenAllReady: {type:'boolean', default: true},
    autoStart:         {type:'boolean', default: true},
    clockSpeed:        {type:'number',  default: 1}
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

    const pats = this._parseList(this.data.logPatterns);
    const cols = this._parseList(this.data.patternColors).map(c => c.replace(/^['"]|['"]$/g, '')); // dequote
    const caps = this._parseList(this.data.patternMaxOpacities).map(x => Math.max(0, Math.min(1, parseFloat(x))));
    
    for (let i = 0; i < this.data.zCount; i++) {
      const zVal = z0 + i*S;
      const y = this.data.baseOffsetY + i*this.data.spacing;

      let logAttr = {};
      if (pats.length) {
        const resolved = pats.map(p => p.replace('${z}', pad(zVal, this.data.digits)));
        logAttr.logSrcs = resolved;
        if (cols.length) logAttr.srcColors = cols;
        if (caps.length) logAttr.srcMaxOpacities = caps.join(',');
      } else {
        const single = this.data.logPattern.replace('${z}', pad(zVal, this.data.digits));
        logAttr.logSrc = single;
      }

      const child = document.createElement('a-entity');
      child.setAttribute('conformal-plane-stack', {
        // geometry hookup
        attachTo: this.data.attachTo,
        count: 1,
        baseOffsetY: y,
        spacing: 0.0,
        stride: this.data.stride,
        polygonEps: this.data.polygonEps,

        // look
        opacity: this.data.opacity, // ignored by shader, retained for compat
        wireframe: this.data.wireframe,
        additive: this.data.additive,
        checkerPreview: this.data.checkerPreview,

        // animation (shared clock)
        ...logAttr,
        holdSeconds: this.data.holdSeconds,
        updateIntervalMs: this.data.updateIntervalMs,
        playOnStart: false,
        useClock: true,
        sliceZ: zVal,
        color: this.data.color,
      });

      // Track readiness
      child.addEventListener('plume-ready', () => {
        this._readyCount++;
        if (this.data.startWhenAllReady && this._readyCount === this._expected) {
          const sys = this.el.sceneEl.systems['conformal-plume'];
          sys.resetClock(0);
          if (this.data.autoStart && !(sys.isExternal && sys.isExternal())) {
            sys.playClock();
          }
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

  _parseList(s) {
    if (!s) return [];
    try { const arr = JSON.parse(s); if (Array.isArray(arr)) return arr.map(x=>String(x).trim()).filter(Boolean); } catch {}
    return s.split(',').map(x => x.trim()).filter(Boolean);
  },

  // Simple controls
  play()  { this.el.sceneEl.systems['conformal-plume']?.playClock();  },
  pause() { this.el.sceneEl.systems['conformal-plume']?.pauseClock(); },
  reset(t=0) { this.el.sceneEl.systems['conformal-plume']?.resetClock(t); }
});


// ===========================================
// Slice component: reads logs and renders RGBA
//
// New props:
// - srcMaxOpacities: JSON/comma list (values in [0,1]), 1:1 with logSrcs
// - maxOpacity: single-source cap in [0,1] when using logSrc
// - srcValueMaxes: per-source vMax list (1:1 with logSrcs)
// - maxValue: single-source vMax when using logSrc (or fallback for all)
// - perTimeValueMax: vMax to apply in perTimePattern streaming mode
// ===========================================
AFRAME.registerComponent('conformal-plane-stack', {
  schema: {
    attachTo:       {type:'string',  default:'#segmented-plane'},
    count:          {type:'int',     default:1},
    spacing:        {type:'number',  default:0.6},
    baseOffsetY:    {type:'number',  default:1.5},
    stride:         {type:'int',     default:1},
    perTimeFirstT:  {type:'int',     default:0},

    // deprecated global multiplier (ignored now)
    opacity:        {type:'number',  default:0.35},  // kept only for backward compat; not used

    color:          {type:'color',   default:'#ff66ff'}, // fallback RGB if no per-source color
    wireframe:      {type:'boolean', default:false},
    additive:       {type:'boolean', default:false},

    // plume / animation sources
    logSrc:         {type:'string',  default:''},     // single source
    logSrcs:        {type:'string',  default:''},     // JSON array or comma-list of sources
    srcColors:      {type:'string',  default:''},     // JSON array or comma-list of hex colors (1:1 w/ logSrcs)

    // NEW per-source max opacity caps
    srcMaxOpacities:{type:'string',  default:''},     // JSON/comma list caps in [0,1]
    maxOpacity:     {type:'number',  default:1.0},    // single-source cap in [0,1]

    // NEW per-source max VALUE scaling (vMax)
    srcValueMaxes:  {type:'string',  default:''},     // JSON/comma list numbers >0
    maxValue:       {type:'number',  default:0},      // single-source vMax (>0 enables)
    perTimeValueMax:{type:'number',  default:0},      // used with perTimePattern

    holdSeconds:     {type:'number',  default:360},    // how long a hit stays visible
    speed:           {type:'number',  default:1},      // LOCAL fallback (unused if useClock=true)
    updateIntervalMs:{type:'number',  default:100},    // upload texture at this cadence
    playOnStart:     {type:'boolean', default:true},

    // misc / debug
    checkerPreview: {type:'boolean', default:false},
    polygonEps:     {type:'number',  default:2.0},
    perTimePattern: {type:'string',  default:''}, // e.g. "/logs_tiled/windu/z${z3}/t${t5}.txt"
    zDigits:        {type:'int',     default:3},  // z000
    tDigits:        {type:'int',     default:5},  // t00153
    prefetchAhead:  {type:'int',     default:2},

    // Shared clock
    useClock:       {type:'boolean', default:false},
    sliceZ:         {type:'int',     default:0},

    // value→opacity mapping for x y v logs (used when vMax override not provided)
    vMin:           {type:'number',  default: 0.5},   // alpha=0 at/below this (if auto off)
    vMax:           {type:'number',  default: 6.0},   // alpha=255 at/above this (if auto off)
    vGamma:         {type:'number',  default: 1.0},   // >1 emphasizes highs
    vAbs:           {type:'boolean', default: false}, // use |v|
    vAutoScale:     {type:'boolean', default: true},  // derive range from log
    vAutoLowQ:      {type:'number',  default: 0.05},  // lower quantile
    vAutoHighQ:     {type:'number',  default: 0.95}   // upper quantile
  },

  init() {
    this._inst = null;
    this._perTime = false;
    this._pendingLoads = null; 

    // texture & grid (RGBA mask)
    this._maskBytes = null;   // Uint8Array RGBA
    this._maskTex   = null;   // DataTexture RGBA
    this._W = 0; this._H = 0;

    // animation state
    this._isPlaying = !!this.data.playOnStart;
    this._simTime = 0;                 // seconds (float)
    this._lastProcessedSec = -1;       // last whole second processed
    this._accumUploadMs = 0;           // throttle texture uploads
    this._alphaDirty = false;

    // event structures
    // t -> [x,y,v,r,g,b,aMax,vMaxForSource,  x,y,v,...]
    this._eventsBySec = new Map();
    this._eventStride = 8;             // ⬅ now includes vMaxForSource
    this._expiresAt   = null;          // Int32Array size W*H (expiry second per cell)
    this._expiryBuckets = new Map();   // t -> [idx, idx, ...]
    this._logHasValues = false;        // true if any line had x y v
    this._vAutoMin = Infinity;         // autoscale low
    this._vAutoMax = -Infinity;        // autoscale high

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
  play()  { if (!this.data.useClock) this._isPlaying = true; },
  pause() { if (!this.data.useClock) this._isPlaying = false; },
  reset(simTime = 0) {
    // Works for both local and shared-clock modes
    this._isPlaying = this.data.useClock ? false : false; // local stays paused after reset
    this._simTime = simTime;
    this._lastProcessedSec = Math.floor(simTime) - 1;
    if (this._maskBytes) this._maskBytes.fill(0);
    if (this._expiresAt)  this._expiresAt.fill(0);
    this._expiryBuckets.clear();
    this._alphaDirty = true;
    if (this._maskTex) this._maskTex.needsUpdate = true;
  },

  _pad(n, d){ n = Math.trunc(n); return d > 0 ? String(n).padStart(d, '0') : String(n); },

  _buildPerTimeURL(t){
    // supports ${t}, ${t5}, ${z}, ${z3}
    const tRaw = this._pad(t, 0);
    const tP   = this._pad(t, this.data.tDigits);
    const zRaw = this.data.sliceZ|0;
    const zP   = this._pad(zRaw, this.data.zDigits);
    return this.data.perTimePattern
      .replace('${t5}', tP)
      .replace('${t}',  tRaw)
      .replace('${z3}', zP)
      .replace('${z}',  String(zRaw));
  },

  update(oldData={}) {
    if (!this._inst) return;

    // shader material has no global multiplier now
    const mat = this._inst.material;
    if (mat && mat.isShaderMaterial) {
      mat.wireframe = this.data.wireframe;
      mat.blending  = this.data.additive ? AFRAME.THREE.AdditiveBlending : AFRAME.THREE.NormalBlending;
      mat.needsUpdate = true;
    }

    // reload logs if paths/colors/caps/maxes changed
    const wantReload =
      (oldData.logSrc            !== this.data.logSrc)            ||
      (oldData.logSrcs           !== this.data.logSrcs)           ||
      (oldData.srcColors         !== this.data.srcColors)         ||
      (oldData.srcMaxOpacities   !== this.data.srcMaxOpacities)   ||
      (oldData.maxOpacity        !== this.data.maxOpacity)        ||
      (oldData.srcValueMaxes     !== this.data.srcValueMaxes)     ||
      (oldData.maxValue          !== this.data.maxValue);

    if (wantReload && this._W && this._H) {
      this._eventsBySec.clear();
      this.reset(0);
      const list = this._parseList(this.data.logSrcs);
      if (list.length) this._loadLog(list);
      else if (this.data.logSrc) this._loadLog(this.data.logSrc);
    }
  },

  remove() {
    this.el.sceneEl.removeEventListener('conformal-plume-reset', this._onGlobalReset);
    if (this._inst) {
      this._inst.geometry?.dispose?.();
      this._inst.material?.dispose?.();
      this._inst.parent?.remove(this._inst);
      this._inst = null;
    }
    this._maskBytes = null;
    this._maskTex = null;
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

    // --- shader material (unlit), reads RGBA texture (RGB color, A alpha) ---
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
        uniform sampler2D uAlphaMap;
        varying vec2 vUv;

        #include <common>
        #include <fog_pars_fragment>

        void main() {
          // Current alignment: vertical flip (match your working setup)
          vec2 uvR = vec2(vUv.x, 1.0 - vUv.y);
          vec4 texel = texture2D(uAlphaMap, uvR);

          float alpha = texel.a;
          if (alpha <= 0.001) discard;

          gl_FragColor = vec4(texel.rgb, alpha);

          #include <tonemapping_fragment>
          #include <colorspace_fragment>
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

    // --- mask texture (RGBA) setup ---
    this._W = W; this._H = H;
    const fb = this._parseHexColor(this.data.color || '#FFFFFF');
    const {maskBytes, maskTex} = this._makeMaskTexture(W, H, this.data.checkerPreview, fb);
    this._maskBytes = maskBytes;
    this._maskTex   = maskTex;
    mat.uniforms.uAlphaMap.value = maskTex;

    // per-cell expiry second (0 means inactive)
    this._expiresAt = new Int32Array(W * H);

    try {
      const list = this._parseList(this.data.logSrcs);
      if (this.data.perTimePattern) {
        this._perTime = true;
        this._pendingLoads = new Map();

        const startT = this.data.perTimeFirstT | 0;
        this._lastProcessedSec = startT - 1;

        if (this.data.useClock && this._clockSys) {
          this._clockSys.resetClock(startT);
        } else {
          this._simTime = startT;
          this._isPlaying = true;   // local clock auto-play
        }

        // PRELOAD the first file so the loop can advance immediately
        await this._loadOneTime(startT);

      } else if (list.length) {
        await this._loadLog(list);
      } else if (this.data.logSrc) {
        await this._loadLog(this.data.logSrc);
      }
      this.el.emit('plume-ready', {z: this.data.sliceZ}, false);
    } catch (e) {
      console.warn('[conformal-plane-stack] setup failed:', e);
    }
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

  _makeMaskTexture(W, H, checker, fallbackRGB) {
    const THREE = AFRAME.THREE;
    const bytes = new Uint8Array(W * H * 4); // RGBA
    const fr = fallbackRGB?.r ?? 255, fg = fallbackRGB?.g ?? 255, fb = fallbackRGB?.b ?? 255;

    if (checker) {
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const i = (y * W + x) * 4;
          const on = (((y >> 5) & 1) ^ ((x >> 5) & 1));
          bytes[i + 0] = fr;
          bytes[i + 1] = fg;
          bytes[i + 2] = fb;
          bytes[i + 3] = on ? 120 : 0; // alpha in A
        }
      }
    } else {
      // Fill RGB with fallback; A=0
      for (let i=0; i<bytes.length; i+=4) {
        bytes[i+0]=fr; bytes[i+1]=fg; bytes[i+2]=fb; bytes[i+3]=0;
      }
    }

    const tex = new THREE.DataTexture(bytes, W, H, THREE.RGBAFormat, THREE.UnsignedByteType);
    tex.colorSpace = THREE.NoColorSpace;
    tex.flipY = false;
    tex.generateMipmaps = false;
    tex.minFilter = THREE.NearestFilter;
    tex.magFilter = THREE.NearestFilter;
    tex.needsUpdate = true;
    return { maskBytes: bytes, maskTex: tex };
  },

  _parseList(s) {
    if (!s) return [];
    try { const a = JSON.parse(s); if (Array.isArray(a)) return a.map(String).map(x=>x.trim()).filter(Boolean); } catch {}
    return String(s).split(',').map(x=>x.trim()).filter(Boolean);
  },

  _parseHexColor(col, fallback='#FFFFFF') {
    let c = (col || fallback).trim();
    if (!/^#/.test(c)) return this._parseHexColor(fallback);
    if (c.length === 4) c = '#' + c[1]+c[1] + c[2]+c[2] + c[3]+c[3];
    const n = parseInt(c.slice(1), 16);
    return { r: (n>>16)&255, g: (n>>8)&255, b: n&255 };
  },

  _cleanSrcToken(s) {
    return String(s).trim()
      .replace(/^[\s\[]*['"]?/, '')
      .replace(/['"]?[\]\s]*$/, '');
  },

  _resolveSrc(s) {
    if (/^https?:\/\//i.test(s) || s.startsWith('/')) return s;
    return s; // keep "data/..." relative to site root; adjust if you want to prefix a base
  },

  _loadTextWithThree(url) {
    return new Promise((resolve, reject) => {
      const THREE = AFRAME.THREE;
      THREE.Cache.enabled = true;
      const loader = new THREE.FileLoader();
      loader.setResponseType('text');
      loader.load(url, resolve, undefined,
        (err) => reject(err instanceof Error ? err : new Error(`FileLoader failed for ${url}`)));
    });
  },

  async _loadOneTime(t){
    if (!this._perTime) return;
    if (this._eventsBySec.has(t)) return;            // already loaded
    if (this._pendingLoads?.get(t)) return;          // already in flight

    const url = this._buildPerTimeURL(t);
    const vMaxOverride = Number(this.data.perTimeValueMax) > 0 ? Number(this.data.perTimeValueMax) : 0;

    const p = this._loadTextWithThree(url)
      .then(txt => {
        if (!txt || !txt.trim()) { return; }
        // One line: "t  x y v  x y v ..."
        const line = txt.trim().split(/\r?\n/)[0] || '';
        if (!line) return;
        this._ingestLog(line, this._W, this._H, null, this._parseHexColor(this.data.color||'#FFFFFF'), 255, vMaxOverride);
      })
      .catch(()=>{/* ignore missing frames */})
      .finally(()=>{ this._pendingLoads.delete(t); });

    this._pendingLoads.set(t, p);
    await p; // let tick proceed once ingested
  },

  // ---- loader that supports per-source opacity caps and per-source vMax ----
  async _loadLog(filenameOrList) {
    // Build the raw source list
    let srcs = [];
    const fromAttr = this._parseList(this.data.logSrcs);
    if (fromAttr.length) srcs = fromAttr;
    else if (Array.isArray(filenameOrList)) srcs = filenameOrList;
    else if (filenameOrList) srcs = [filenameOrList];

    // Sanitize tokens like "['path']" → "path"
    srcs = srcs.map(this._cleanSrcToken).filter(Boolean);

    // Colors (fallback to component color)
    const fb = this._parseHexColor(this.data.color || '#FFFFFF');
    let cols = this._parseList(this.data.srcColors).map(c => this._parseHexColor(c, '#FFFFFF'));
    while (cols.length < srcs.length) cols.push(fb);

    // Per-source max opacity caps (floats in [0,1])
    let caps = this._parseList(this.data.srcMaxOpacities).map(x => Math.max(0, Math.min(1, parseFloat(x))));
    while (caps.length < srcs.length) caps.push( (srcs.length === 1 ? Math.max(0, Math.min(1, parseFloat(this.data.maxOpacity))) || 1 : 1) );

    // Per-source value maxima (numbers > 0 enable per-source scaling)
    let vMaxes = this._parseList(this.data.srcValueMaxes).map(x => Math.max(0, parseFloat(x)));
    const singleMax = Math.max(0, Number(this.data.maxValue) || 0);
    while (vMaxes.length < srcs.length) vMaxes.push(singleMax);

    // Reset event/scale state
    this._eventsBySec.clear();
    this._logHasValues = false;
    this._vAutoMin = Infinity;
    this._vAutoMax = -Infinity;
    const vSamples = [];

    // Resolve URLs and load all files
    const urls = srcs.map(s => this._resolveSrc(s));
    const texts = await Promise.all(urls.map(u => this._loadTextWithThree(u)));

    // Ingest each file’s text with its matching color, cap, and vMax override
    for (let i = 0; i < texts.length; i++) {
      const capByte = Math.round( Math.max(0, Math.min(1, caps[i] ?? 1)) * 255 );
      const vMaxOverride = Math.max(0, Number(vMaxes[i]) || 0); // 0 disables override
      this._ingestLog(texts[i], this._W, this._H, vSamples, cols[i] || fb, capByte, vMaxOverride);
    }

    // Finalize autoscale (only used when no per-source vMax override applies)
    if (this.data.vAutoScale && vSamples.length >= 8) {
      vSamples.sort((a,b)=>a-b);
      const pickQ = (q) => vSamples[Math.max(0, Math.min(vSamples.length-1, Math.round(q*(vSamples.length-1))))];
      const low  = pickQ(Math.max(0, Math.min(1, this.data.vAutoLowQ)));
      const high = pickQ(Math.max(0, Math.min(1, this.data.vAutoHighQ)));
      if (isFinite(low) && isFinite(high) && high > low) {
        this._vAutoMin = low; this._vAutoMax = high;
      }
    }

    if (!this.data.useClock) this._isPlaying = !!this.data.playOnStart;
  },

  _ingestLog(text, W, H, vSamples, colorRGB, capByte, vMaxOverride = 0) {
    const lines = text.split(/\r?\n/);
    for (const line of lines) {
      const s = line.trim(); if (!s) continue;
      const parts = s.split(/\s+/);
      const t = Number(parts[0]); if (!Number.isFinite(t)) continue;

      let arr = this._eventsBySec.get(t);
      if (!arr) { arr = []; this._eventsBySec.set(t, arr); }

      const after = parts.length - 1;
      const isTriplets = (after % 3) === 0 && after > 0;
      const isPairs    = (after % 2) === 0 && after > 0;
      if (!isTriplets && !isPairs) continue;

      let i = 1;
      while (i < parts.length) {
        let x = Number(parts[i++]);
        let y = Number(parts[i++]);
        let v;

        if (isTriplets) {
          v = Number(parts[i++]);
          if (!Number.isFinite(v)) v = 0;
          this._logHasValues = true;
          vSamples && vSamples.push(v);
          if (v < this._vAutoMin) this._vAutoMin = v;
          if (v > this._vAutoMax) this._vAutoMax = v;
        } else {
          v = NaN; // pairs → full (within cap) later
        }
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;

        // Per-event 1-based guard: if we see W/H or beyond, shift to 0-based
        if (x >= W) x -= 1;
        if (y >= H) y -= 1;
        x|=0; y|=0;
        if (x<0 || x>=W || y<0 || y>=H) continue;

        const {r,g,b} = colorRGB;
        // Push x,y,v,r,g,b,aCap,vMaxOverride (0 disables per-source vMax)
        arr.push(x, y, v, r, g, b, capByte, vMaxOverride);
      }
    }
  },

  // ---- map v → alpha [0..255] with optional gamma and optional vMax override ----
  _valueToAlpha(v, vMaxOverride = 0) {
    if (this.data.vAbs) v = Math.abs(v);

    // If per-source/per-time vMax is provided, use it and ignore autoscale/vMin/vMax
    if (Number.isFinite(vMaxOverride) && vMaxOverride > 0) {
      let n = vMaxOverride > 0 ? (v / vMaxOverride) : 0;
      n = Math.max(0, Math.min(1, n));
      const g = Number(this.data.vGamma) || 1;
      if (g !== 1) n = Math.pow(n, g);
      return Math.round(n * 255);
    }

    // Original path (autoscale or fixed vMin/vMax)
    let v0 = this.data.vMin, v1 = this.data.vMax;
    if (this.data.vAutoScale && Number.isFinite(this._vAutoMin) && Number.isFinite(this._vAutoMax)) {
      v0 = this._vAutoMin; v1 = this._vAutoMax;
    }
    if (!(v1 > v0)) { v0 = 0; v1 = 1; }
    let n = (v - v0) / (v1 - v0);
    n = Math.max(0, Math.min(1, n));
    const g = Number(this.data.vGamma) || 1;
    if (g !== 1) n = Math.pow(n, g);
    return Math.round(n * 255);
  },

  // Efficiently schedule expirations without scanning the whole grid
  _scheduleExpiry(idx, expireSec) {
    this._expiresAt[idx] = expireSec;
    let bucket = this._expiryBuckets.get(expireSec);
    if (!bucket) { bucket = []; this._expiryBuckets.set(expireSec, bucket); }
    bucket.push(idx);
  },

  // =====================
  // Component tick ONLY
  // =====================
  async tick(timeMs, dtMs) {
    if (!this._maskBytes || !this._maskTex) return;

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

    // If paused, just flush pending texture updates at cadence
    if (!playing) {
      this._accumUploadMs += (dtMs || 0);
      if (this._alphaDirty && this._accumUploadMs >= (this.data.updateIntervalMs || 100)) {
        this._maskTex.needsUpdate = true;
        this._alphaDirty = false;
        this._accumUploadMs = 0;
      }
      return;
    }

    // Advance using whole seconds
    const targetSec = Math.floor(simTimeNow);
    while (this._lastProcessedSec < targetSec) {
      const nextT = this._lastProcessedSec + 1;

      // Per-time mode: ensure nextT is loaded before applying it.
      if (this._perTime) {
        if (!this._eventsBySec.has(nextT)) {
          await this._loadOneTime(nextT);
          // Optional prefetch
          const ahead = Math.max(0, this.data.prefetchAhead|0);
          for (let k = 1; k <= ahead; k++) {
            const tt = nextT + k;
            if (!this._eventsBySec.has(tt) && !this._pendingLoads?.get(tt)) {
              this._loadOneTime(tt); // don't await
            }
          }
          // If still not present (e.g., file missing), skip applying this second.
          if (!this._eventsBySec.has(nextT)) {
            this._lastProcessedSec = nextT; // Skip this second so we don’t get stuck
            continue;
          }
        }
      }

      const t = ++this._lastProcessedSec;

      // 1) expire cells that reach t
      const expiring = this._expiryBuckets.get(t);
      if (expiring && expiring.length) {
        for (let i = 0; i < expiring.length; i++) {
          const idx = expiring[i];
          if (this._expiresAt[idx] === t) {
            const j = idx * 4;
            this._maskBytes[j + 3] = 0;   // alpha -> 0 (RGB can remain)
            this._expiresAt[idx] = 0;
            this._alphaDirty = true;
          }
        }
        this._expiryBuckets.delete(t);
      }

      // 2) apply hits at t (octuples: x,y,v,r,g,b,aMax,vMaxForSource)
      const hits = this._eventsBySec.get(t);
      if (hits && hits.length) {
        const stride = this._eventStride || 8;
        for (let i = 0; i < hits.length; i += stride) {
          const x    = hits[i],     y    = hits[i + 1];
          const v    = hits[i + 2];
          const r    = hits[i + 3], g    = hits[i + 4], b = hits[i + 5];
          const aCap = hits[i + 6] | 0;                   // 0..255
          const vMaxOverride = Number(hits[i + 7]) || 0; // 0 means "no override"

          if (x >= 0 && x < this._W && y >= 0 && y < this._H) {
            const idx = y * this._W + x;
            const j   = idx * 4;

            // Existing pixel
            const aOld  = this._maskBytes[j + 3] | 0;
            const aOldN = aOld / 255;

            // New contribution
            let aNew;
            if (Number.isFinite(v)) {
              const aFromV = this._valueToAlpha(v, vMaxOverride);
              aNew = Math.min(aFromV, aCap);
            } else {
              aNew = aCap; // pairs mode = full within cap
            }
            const aNewN  = aNew / 255;

            // Order-independent alpha combine:
            const aOutN = 1 - (1 - aOldN) * (1 - aNewN);
            const aOut  = Math.round(aOutN * 255);

            // Premultiplied RGB accumulate:
            const rOldP = (this._maskBytes[j    ] / 255) * aOldN;
            const gOldP = (this._maskBytes[j + 1] / 255) * aOldN;
            const bOldP = (this._maskBytes[j + 2] / 255) * aOldN;

            const rNewP = (r / 255) * aNewN;
            const gNewP = (g / 255) * aNewN;
            const bNewP = (b / 255) * aNewN;

            let rOut = 0, gOut = 0, bOut = 0;
            if (aOutN > 1e-6) {
              rOut = Math.round(255 * (rOldP + rNewP) / aOutN);
              gOut = Math.round(255 * (gOldP + gNewP) / aOutN);
              bOut = Math.round(255 * (bOldP + bNewP) / aOutN);
            }

            // Clamp & write back
            rOut = rOut < 0 ? 0 : (rOut > 255 ? 255 : rOut);
            gOut = gOut < 0 ? 0 : (gOut > 255 ? 255 : gOut);
            bOut = bOut < 0 ? 0 : (bOut > 255 ? 255 : bOut);

            this._maskBytes[j    ] = rOut;
            this._maskBytes[j + 1] = gOut;
            this._maskBytes[j + 2] = bOut;
            this._maskBytes[j + 3] = aOut;

            this._alphaDirty = true;

            const expireAt = t + Math.max(1, this.data.holdSeconds | 0);
            this._scheduleExpiry(idx, expireAt);
          }
        }
      }
    }

    // Throttle texture uploads
    this._accumUploadMs += (dtMs || 0);
    if (this._alphaDirty && this._accumUploadMs >= (this.data.updateIntervalMs || 100)) {
      this._maskTex.needsUpdate = true;
      this._alphaDirty = false;
      this._accumUploadMs = 0;
    }
  }
});
