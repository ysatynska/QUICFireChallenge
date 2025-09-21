// wind-arrows-stack-instanced.js
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

AFRAME.registerComponent('wind-arrows-stack-instanced', {
  schema: {
    // Files (same as your single-layer component)
    demSrc:        { type: 'string',  default: '/data/terrain/dem.csv' },
    base:          { type: 'string',  default: '/data/wind_logs_tiled/arrows_qu' },
    zStart:        { type: 'int',     default: 0 },   // inclusive
    zEnd:          { type: 'int',     default: 25 },  // inclusive
    zDigits:       { type: 'int',     default: 3 },
    tDigits:       { type: 'int',     default: 5 },

    // Placement & look
    xyScale:       { type: 'number',  default: 1 },
    lift:          { type: 'number',  default: 0.02 },
    ghostPad:      { type: 'int',     default: 0 },
    sample:        { type: 'string',  default: 'bilinear' },
    lengthScale:   { type: 'number',  default: 0.12 },
    color:         { type: 'color',   default: '#1e90ff' },
    skip:          { type: 'int',     default: 100 },

    // Z-slice height handling (same formula you liked)
    zBaseMeters:   { type: 'number',  default: 0 },
    zStepMeters:   { type: 'number',  default: 1.0 },

    // DEM
    demSkipFirstRow:{ type:'boolean', default: true },

    // Timing
    useClock:      { type: 'boolean', default: true },
    startT:        { type: 'int',     default: 0 },

    // Arrow geo (instanced)
    shaftRadius:   { type: 'number',  default: 0.03 },
    headFrac:      { type: 'number',  default: 0.25 },
    headRadiusMul: { type: 'number',  default: 2.0 },
    radialSegs:    { type: 'int',     default: 6 }
  },

  async init () {
    this._root   = this.el.sceneEl.object3D;
    this._lastT  = NaN;
    this._clockSys = this.el.sceneEl.systems['conformal-plume'] || null;

    // Shared base arrow geometry + material
    this._baseGeo = this._makeArrowBaseGeometry(
      this.data.shaftRadius, this.data.headFrac, this.data.headRadiusMul, this.data.radialSegs
    );
    this._mat = new THREE.MeshStandardMaterial({ color: new THREE.Color(this.data.color) });

    // Per-layer state: z -> { im, alloc, cache(Map url->Float64Array) }
    this._layers = new Map();

    // Load DEM once (same parsing you’re using)
    try {
      const demTxt = await fetch(this.data.demSrc).then(r => { if (!r.ok) throw new Error(`DEM HTTP ${r.status}`); return r.text(); });
      const { W, H, grid } = this._parseDEM(demTxt, this.data.demSkipFirstRow);
      this._W = W; this._H = H; this._grid = grid;
    } catch (e) {
      console.error('[wind-arrows-stack-instanced] DEM load failed:', e);
      return;
    }

    // Initial render
    const t0 = this.data.useClock ? Math.max(0, Math.floor((this._clockSys?.simTime) || 0)) : (this.data.startT|0);
    this._loadAndRenderAll(t0);
  },

  tick () {
    if (!this.data.useClock) return;
    const t = Math.max(0, Math.floor((this._clockSys?.simTime) || 0));
    if (t !== this._lastT) this._loadAndRenderAll(t);
  },

  remove () {
    for (const { im } of this._layers.values()) {
      if (im) {
        this._root.remove(im);
        im.geometry?.dispose?.();
        im.material?.dispose?.();
      }
    }
    this._layers.clear();
  },

  // ---------- DEM parse & sample (unchanged logic) ----------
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

  // ---------- Per-time load for ALL z layers ----------
  async _loadAndRenderAll (tInt) {
    this._lastT = tInt;

    const z0 = Math.min(this.data.zStart, this.data.zEnd);
    const z1 = Math.max(this.data.zStart, this.data.zEnd);

    for (let z = z0; z <= z1; z++) {
      // Layer record
      let rec = this._layers.get(z);
      if (!rec) {
        rec = { im: null, alloc: 0, cache: new Map() };
        this._layers.set(z, rec);
      }

      // Fetch tokens (cached per-layer per-time)
      const url = this._pathFor(z, tInt);
      let toks = rec.cache.get(url);
      if (!toks) {
        try {
          const txt = await fetch(url).then(r => { if (!r.ok) throw new Error(`WIND HTTP ${r.status}`); return r.text(); });
          const line  = (txt.trim().split(/\r?\n/).filter(Boolean).pop() || '');
          const parts = line.trim().split(/\s+/);
          parts.shift(); // drop leading timestep
          toks = new Float64Array(parts.map(Number)); // x y u v w ...
          rec.cache.set(url, toks);
        } catch (e) {
          // If we can't load this layer/time, clear its mesh to avoid stale data
          if (rec.im) rec.im.count = 0;
          // continue to next layer
          continue;
        }
      }

      this._renderLayer(rec, z, toks);
    }
  },

  _pathFor (zInt, tInt) {
    const pad = (n,d)=>String(Math.max(0,n)).padStart(d,'0');
    const z = pad(zInt, this.data.zDigits);
    const t = pad(tInt, this.data.tDigits);
    return `${this.data.base.replace(/\/+$/,'')}/z${z}/t${t}.txt`;
  },

  // ---------- Instanced draw for a single z layer ----------
  _renderLayer (rec, z, a) {
    if (!a?.length) { if (rec.im) rec.im.count = 0; return; }

    const xyS    = this.data.xyScale;
    const Ls     = this.data.lengthScale;
    const pad    = (this.data.ghostPad|0);
    const zLift  = this.data.zBaseMeters + z * this.data.zStepMeters; // ← your exact formula
    const skipN  = Math.max(1, this.data.skip|0);

    // Count needed instances after skip/speed check
    let needed = 0;
    for (let i=0, n=0; i+4<a.length; i+=5, n++){
      if ((n % skipN)!==0) continue;
      const u=a[i+2], v=a[i+3], w=a[i+4];
      const speed = Math.hypot(u,v,w);
      if (Number.isFinite(speed) && speed >= 1e-6) needed++;
    }

    // (Re)allocate this layer's InstancedMesh if needed
    if (!rec.im || needed > rec.alloc) {
      if (rec.im) {
        this._root.remove(rec.im);
        rec.im.geometry?.dispose?.();
        rec.im.material?.dispose?.();
      }
      rec.im = new THREE.InstancedMesh(this._baseGeo, this._mat.clone(), needed);
      rec.im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      rec.im.count = 0;
      // optional: tag/name helps debugging
      rec.im.name = `wind-im-z${String(z).padStart(this.data.zDigits,'0')}`;
      this._root.add(rec.im);
      rec.alloc = needed;
      // set layer color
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

    for (let i=0, n=0; i+4<a.length; i+=5, n++){
      if ((n % skipN)!==0) continue;

      const xIdx = a[i],   yIdx = a[i+1];
      const u    = a[i+2], v   = a[i+3], w = a[i+4];
      const speed = Math.hypot(u,v,w);
      if (!Number.isFinite(speed) || speed < 1e-6) continue;

      const xi = (xIdx + pad);
      const yi = 343 - (yIdx + pad);

      const h = (this.data.sample === 'bilinear')
        ? this._hBilinear(xi, yi)
        : this._hNearest(xi, yi);

      // Position: DEM height + per-slice lift + small lift
      pos.set(xi*xyS, h + zLift + this.data.lift, yi*xyS);

      // Orientation: +Y → (u,w,v)
      dir.set(u, w, -v).normalize();
      quat.setFromUnitVectors(up, dir);

      // Scale Y by vector magnitude (base geo is unit length)
      const len = Math.max(1e-3, speed) * Ls;
      scl.set(1, len, 1);

      mat.compose(pos, quat, scl);
      im.setMatrixAt(out++, mat);
    }

    im.count = out;
    im.instanceMatrix.needsUpdate = true;
  },

  // --- base arrow geo (unit length along +Y) ---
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
