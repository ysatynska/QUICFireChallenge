// wind-arrows-stack-instanced.js
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

AFRAME.registerComponent('wind-arrows-stack-stream', {
  schema: {
    demSrc:        { type: 'string',  default: '/data/terrain/dem.csv' },
    base:          { type: 'string',  default: '/data/wind_logs_tiled/arrows_qu' },
    zStart:        { type: 'int',     default: 0 },
    zEnd:          { type: 'int',     default: 25 },
    zDigits:       { type: 'int',     default: 3 },
    tDigits:       { type: 'int',     default: 5 },

    xyScale:       { type: 'number',  default: 1 },
    lift:          { type: 'number',  default: 0.02 },
    ghostPad:      { type: 'int',     default: 0 },
    sample:        { type: 'string',  default: 'bilinear' },
    lengthScale:   { type: 'number',  default: 0.12 },
    color:         { type: 'color',   default: '#1e90ff' },
    skip:          { type: 'int',     default: 100 },

    zBaseMeters:   { type: 'number',  default: 0 },
    zStepMeters:   { type: 'number',  default: 1.0 },

    demSkipFirstRow:{ type:'boolean', default: true },

    useClock:      { type: 'boolean', default: true },
    startT:        { type: 'int',     default: 0 },

    shaftRadius:   { type: 'number',  default: 0.03 },
    headFrac:      { type: 'number',  default: 0.25 },
    headRadiusMul: { type: 'number',  default: 2.0 },
    radialSegs:    { type: 'int',     default: 6 },

    // filters / stability
    minAbsW:       { type: 'number',  default: 1e-6 },
    angleEpsDeg:   { type: 'number',  default: 10 },
    stableSteps:   { type: 'number',  default: 10 },

    // If you packed with --y-flip (recommended), leave true.
    // If you read raw TXT directly, set false.
    yFlipped:      { type: 'boolean', default: true }
  },

  async init () {
    this._root   = this.el.sceneEl.object3D;

    // clock wiring
    this._clockSys     = this.el.sceneEl.systems['conformal-plume'] || null;
    this._prevPlaying  = this._clockSys ? !!this._clockSys.data.playing : false;

    // request/cancellation + progression state
    this._reqId        = 0;
    this._inflight     = false;
    this._pendingT     = null;
    this._lastLoadedT  = -1;

    // base geometry/material
    this._baseGeo = this._makeArrowBaseGeometry(
      this.data.shaftRadius, this.data.headFrac, this.data.headRadiusMul, this.data.radialSegs
    );
    this._mat = new THREE.MeshStandardMaterial({ color: new THREE.Color(this.data.color) });

    // per-layer record: z -> { im, alloc, cache(Map), track(Map) }
    this._layers = new Map();

    // ✅ respond to plume resets (hard clear & then immediately render that simTime)
    this._onPlumeReset = (e) => {
      this._hardReset();
      this._reqId++;                 // cancel late loads
      // render exactly the reset time (usually 0) even if paused
      const t = Math.max(0, Math.floor(
        (e?.detail?.simTime != null) ? e.detail.simTime :
        (this._clockSys?.simTime || 0)
      ));
      this._pendingT = t;
      this._kickLoad();
    };
    this.el.sceneEl.addEventListener('conformal-plume-reset', this._onPlumeReset);

    // DEM once
    try {
      const demTxt = await fetch(this.data.demSrc).then(r => { if (!r.ok) throw new Error(`DEM HTTP ${r.status}`); return r.text(); });
      const { W, H, grid } = this._parseDEM(demTxt, this.data.demSkipFirstRow);
      this._W = W; this._H = H; this._grid = grid;
    } catch (e) {
      console.error('[wind-arrows-stack-stream] DEM load failed:', e);
      return;
    }

    // honor your pack setting
    this._yFlipped = !!this.data.yFlipped;

    // kick first load (render t=0 on startup even if paused)
    const t0 = this.data.useClock ? Math.max(0, Math.floor((this._clockSys?.simTime) || 0)) : (this.data.startT|0);
    this._pendingT = t0;
    this._kickLoad();
  },

  tick () {
    const useClock = !!this.data.useClock;
    if (useClock && !this._clockSys) return;

    const playing = useClock ? !!this._clockSys.data.playing : true;
    const currentT = useClock
      ? Math.max(0, Math.floor((this._clockSys?.simTime) || 0))
      : (this.data.startT|0);

    // Detect play/pause toggle → cancel immediately, and prime next frame on resume
    if (playing !== this._prevPlaying) {
      this._prevPlaying = playing;
      this._reqId++;          // cancel any late fetch completes
      this._inflight = false; // stop any loader right now

      if (playing) {
        // Resume: load the current clock second immediately
        this._pendingT = currentT;
        this._kickLoad();
      }
      return; // instant response to toggle (no extra work this frame)
    }

    if (!playing) return; // paused: freeze as-is (instant)

    // -------- Playing path (follow speed by reading clock each frame) --------
    const targetT = currentT;

    // Rewind detection (e.g., user drags back while playing)
    if (this._lastLoadedT >= 0 && targetT < this._lastLoadedT) {
      this._hardReset();
      this._reqId++;
      this._inflight = false;
    }

    if (this._pendingT == null || targetT !== this._pendingT) this._pendingT = targetT;
    if (!this._inflight) this._kickLoad();
  },

  remove () {
    this.el.sceneEl.removeEventListener('conformal-plume-reset', this._onPlumeReset);
    this._reqId++; // invalidate
    for (const { im } of this._layers.values()) {
      if (im) {
        this._root.remove(im);
        im.geometry?.dispose?.();
        im.material?.dispose?.();
      }
    }
    this._layers.clear();
  },

  // ---------------- lock-step loader ----------------
  async _kickLoad () {
    if (this._inflight || this._pendingT == null) return;
    const reqId = this._reqId;
    const t = this._pendingT;
    this._inflight = true;

    try {
      await this._loadAndRenderAll(t, reqId);
      if (reqId !== this._reqId) return;
      this._lastLoadedT = t;

      if (this._pendingT != null && this._pendingT > t) {
        this._inflight = false;
        this._kickLoad();
        return;
      }
    } finally {
      if (reqId === this._reqId) this._inflight = false;
    }
  },

  // ---------- Hard reset ----------
  _hardReset () {
    for (const { im } of this._layers.values()) {
      if (im) {
        this._root.remove(im);
        im.geometry?.dispose?.();
        im.material?.dispose?.();
      }
    }
    this._layers.clear();
    this._inflight    = false;
    this._pendingT    = null;
    this._lastLoadedT = -1;
  },

  // ---------- DEM parse & sample ----------
  _parseDEM (txt, skipFirstRow) {
    const rows = txt.trim().split(/\r?\n/).filter(Boolean);
    const input = skipFirstRow ? rows.slice(1) : rows;

    const parsed = input.map(r => {
      const hasComma = r.includes(',');
      return (hasComma ? r.split(',') : r.trim().split(/\s+/))
        .map(Number)
        .filter(n => Number.isFinite(n));
    }).filter(arr => arr.length > 0);

    if (parsed.length === 0) throw new Error('DEM has no numeric rows');
    const H = parsed.length;
    const W = parsed[0].length;
    for (let y=1; y<H; y++) if (parsed[y].length !== W) throw new Error(`DEM row ${y} width mismatch`);

    const grid = new Float32Array(W*H);
    for (let y=0; y<H; y++){
      const row = parsed[y];
      for (let x=0; x<W; x++) grid[y*W + x] = row[x];
    }
    return { W, H, grid };
  },

  _hNearest (xi, yi) {
    const W=this._W, H=this._H, A=this._grid;
    const x=Math.max(0, Math.min(W-1, xi|0));
    const y=Math.max(0, Math.min(H-1, yi|0));
    return A[y*W + x] || 0;
  },

  _hBilinear (x, y) {
    const W=this._W, H=this._H, A=this._grid;
    if (W===0 || H===0) return 0;

    const i = Math.max(0, Math.min(W-2, Math.floor(x)));
    const j = Math.max(0, Math.min(H-2, Math.floor(y)));
    const dx = x - i;
    const dy = y - j;

    const Q11 = A[j*W + i];
    const Q21 = A[j*W + i + 1];
    const Q12 = A[(j+1)*W + i];
    const Q22 = A[(j+1)*W + i + 1];

    const R1 = Q11 * (1 - dx) + Q21 * dx;
    const R2 = Q12 * (1 - dx) + Q22 * dx;
    return R1 * (1 - dy) + R2 * dy;
  },

  // ---------- per-time load ----------
  async _loadAndRenderAll (tInt, reqId) {
    if (reqId !== this._reqId) return;

    const z0 = Math.min(this.data.zStart, this.data.zEnd);
    const z1 = Math.max(this.data.zStart, this.data.zEnd);

    for (let z = z0; z <= z1; z++) {
      if (reqId !== this._reqId) return;

      let rec = this._layers.get(z);
      if (!rec) {
        rec = { im: null, alloc: 0, cache: new Map(), track: new Map() };
        this._layers.set(z, rec);
      }

      const url = this._pathFor(z, tInt);
      let toks = rec.cache.get(url);
      if (!toks) {
        try {
          const txt = await fetch(url).then(r => { if (!r.ok) throw new Error(`WIND HTTP ${r.status}`); return r.text(); });
          if (reqId !== this._reqId) return;
          const line  = (txt.trim().split(/\r?\n/).filter(Boolean).pop() || '');
          const parts = line.trim().split(/\s+/);
          parts.shift(); // leading timestep
          toks = new Float64Array(parts.map(Number)); // x y u v w ...
          rec.cache.set(url, toks);
        } catch (e) {
          if (rec.im) rec.im.count = 0;
          continue;
        }
      }

      if (reqId !== this._reqId) return;
      this._renderLayer(rec, z, toks, tInt);
    }
  },

  _pathFor (zInt, tInt) {
    const pad = (n,d)=>String(Math.max(0,n)).padStart(d,'0');
    const z = pad(zInt, this.data.zDigits);
    const t = pad(tInt, this.data.tDigits);
    return `${this.data.base.replace(/\/+$/,'')}/z${z}/t${t}.txt`;
  },

  // ---------- Instanced draw ----------
  _renderLayer (rec, z, a, tInt) {
    if (!a?.length) { if (rec.im) rec.im.count = 0; return; }

    const xyS      = this.data.xyScale;
    const pad      = (this.data.ghostPad|0);
    const zLift    = this.data.zBaseMeters + z * this.data.zStepMeters;
    const skipN    = Math.max(1, this.data.skip|0);
    const minAbsW  = Math.abs(this.data.minAbsW || 0);
    const cosThresh= Math.cos((this.data.angleEpsDeg||0) * Math.PI / 180);
    const stableSec= Math.max(0, this.data.stableSteps||0);

    const track = rec.track;
    const survivors = [];

    for (let i=0, n=0; i+4<a.length; i+=5, n++){
      if ((n % skipN)!==0) continue;

      const u = a[i+2], v = a[i+3], w = a[i+4];
      const speed = Math.hypot(u,v,w);
      if (!Number.isFinite(speed) || speed < 1e-6) continue;
      if (Math.abs(w) < minAbsW) continue;

      const xIdx = a[i], yIdx = a[i+1];
      const xi = (xIdx + pad);

      // If data pre-flipped by the packer (--y-flip), use y as-is; else flip against DEM size
      const yRaw = (yIdx + pad);
      const yi = this._yFlipped ? yRaw : (this._H - 1 - yRaw);

      // dir (+Y up): (u,w,-v)
      let dx = u, dy = w, dz = -v;
      const invLen = 1.0 / Math.max(1e-12, Math.hypot(dx,dy,dz));
      dx *= invLen; dy *= invLen; dz *= invLen;

      const key = xi + '|' + yi;
      let prev = track.get(key);

      let keep = true;
      if (!prev) {
        prev = { dirX: dx, dirY: dy, dirZ: dz, stableSim: 0, lastSeenT: tInt };
        track.set(key, prev);
      } else {
        const dot = prev.dirX * dx + prev.dirY * dy + prev.dirZ * dz;
        const dt  = Math.max(0, tInt - (prev.lastSeenT ?? tInt));
        if (dot >= cosThresh) {
          prev.stableSim += dt;
        } else {
          prev.stableSim = 0;
          prev.dirX = dx; prev.dirY = dy; prev.dirZ = dz;
        }
        prev.lastSeenT = tInt;
        keep = (prev.stableSim < stableSec);
      }

      if (keep) survivors.push(i);
    }

    const needed = survivors.length;

    if (!rec.im || needed > rec.alloc) {
      if (rec.im) {
        this._root.remove(rec.im);
        rec.im.geometry?.dispose?.();
        rec.im.material?.dispose?.();
      }
      rec.im = new THREE.InstancedMesh(this._baseGeo, this._mat.clone(), Math.max(needed, 1));
      rec.im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      rec.im.count = 0;
      rec.im.name = `wind-im-z${String(z).padStart(this.data.zDigits,'0')}`;
      this._root.add(rec.im);
      rec.alloc = Math.max(needed, 1);
      rec.im.material.color.set(this.data.color);
    }

    const im   = rec.im;
    const mat  = new THREE.Matrix4();
    const pos  = new THREE.Vector3();
    const up   = new THREE.Vector3(0,1,0);
    const quat = new THREE.Quaternion();
    const scl  = new THREE.Vector3(1,1,1);
    const dir  = new THREE.Vector3();

    let out = 0;

    for (let s=0; s<survivors.length; s++){
      const i = survivors[s];

      const xIdx = a[i],   yIdx = a[i+1];
      const u    = a[i+2], v   = a[i+3], w = a[i+4];

      const xi = (xIdx + pad);
      const yRaw = (yIdx + pad);
      const yi = this._yFlipped ? 343 - yRaw : (this._H - 1 - yRaw);

      const h = (this.data.sample === 'bilinear')
        ? this._hBilinear(xi, yi)
        : this._hNearest(xi, yi);

      pos.set(xi*xyS, h + zLift + this.data.lift, yi*xyS);
      dir.set(u, w, -v).normalize();
      quat.setFromUnitVectors(up, dir);

      // fixed length
      scl.set(1, 3, 1);

      mat.compose(pos, quat, scl);
      im.setMatrixAt(out++, mat);
    }

    im.count = out;
    im.instanceMatrix.needsUpdate = true;
  },

  _makeArrowBaseGeometry(shaftR, headFrac, headMul, radialSegs){
    const shaftLen = Math.max(1e-3, 1 - headFrac);
    const headLen  = Math.max(1e-3, headFrac);

    const shaft = new THREE.CylinderGeometry(shaftR, shaftR, shaftLen, radialSegs, 1, true);
    shaft.translate(0, shaftLen/2, 0);

    const head = new THREE.ConeGeometry(shaftR*headMul, headLen, radialSegs, 1, true);
    head.translate(0, shaftLen + headLen/2, 0);

    const merged = mergeGeometries([shaft, head], false);
    merged.computeVertexNormals();
    return merged;
  }
});
