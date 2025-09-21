// wind-arrows-slice-instanced.js
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

AFRAME.registerComponent('wind-arrows-slice-instanced', {
  schema: {
    // Files (same as yours)
    demSrc:        { type: 'string',  default: '/data/terrain/dem.csv' },
    base:          { type: 'string',  default: '/data/wind_logs_tiled/arrows_qu' },
    z:             { type: 'int',     default: 2 },
    zDigits:       { type: 'int',     default: 3 },
    tDigits:       { type: 'int',     default: 5 },

    // Placement & look (same)
    xyScale:       { type: 'number',  default: 1 },
    lift:          { type: 'number',  default: 0.02 },
    ghostPad:      { type: 'int',     default: 0 },
    sample:        { type: 'string',  default: 'bilinear' },
    lengthScale:   { type: 'number',  default: 0.12 },
    color:         { type: 'color',   default: '#1e90ff' },
    skip:          { type: 'int',     default: 100 },

    // Z-slice height handling (same)
    zBaseMeters:   { type: 'number',  default: 0 },
    zStepMeters:   { type: 'number',  default: 1.0 },

    // DEM parsing (same)
    demSkipFirstRow:{ type:'boolean', default: true },

    // Timing (same)
    useClock:      { type: 'boolean', default: true },
    startT:        { type: 'int',     default: 0 },

    // Minimal geo knobs (fixed defaults, no maxArrows)
    shaftRadius:   { type: 'number',  default: 0.03 },
    headFrac:      { type: 'number',  default: 0.25 },
    headRadiusMul: { type: 'number',  default: 2.0 },
    radialSegs:    { type: 'int',     default: 6 }
  },

  async init () {
    this._root  = this.el.sceneEl.object3D;
    this._cache = new Map();
    this._lastT = NaN;

    this._clockSys = this.el.sceneEl.systems['conformal-plume'] || null;

    // Base arrow geometry (unit length along +Y)
    this._baseGeo = this._makeArrowBaseGeometry(
      this.data.shaftRadius, this.data.headFrac, this.data.headRadiusMul, this.data.radialSegs
    );
    this._mat = new THREE.MeshStandardMaterial({ color: new THREE.Color(this.data.color) });

    // Prepare InstancedMesh lazily on first timestep (we don't know N yet)
    this._im = null;
    this._alloc = 0;

    // Load DEM once (exactly your parsing)
    try {
      const demTxt = await fetch(this.data.demSrc).then(r => { if (!r.ok) throw new Error(`DEM HTTP ${r.status}`); return r.text(); });
      const { W, H, grid } = this._parseDEM(demTxt, this.data.demSkipFirstRow);
      this._W = W; this._H = H; this._grid = grid;
    } catch (e) {
      console.error('[wind-arrows-slice-instanced] DEM load failed:', e);
      return;
    }

    const t0 = this.data.useClock ? Math.max(0, Math.floor((this._clockSys?.simTime) || 0)) : (this.data.startT|0);
    this._loadAndRender(t0);
  },

  tick () {
    if (!this.data.useClock) return;
    const t = Math.max(0, Math.floor((this._clockSys?.simTime) || 0));
    if (t !== this._lastT) this._loadAndRender(t);
  },

  remove () {
    if (this._im) {
      this._root.remove(this._im);
      this._im.geometry?.dispose?.();
      this._im.material?.dispose?.();
      this._im = null;
    }
    this._cache.clear();
  },

  // -------- DEM parsing & sampling (unchanged logic) --------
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

  // -------- Time-stepped loading (same path + cache) --------
  _pathFor (tInt) {
    const pad = (n,d)=>String(Math.max(0,n)).padStart(d,'0');
    const z = pad(this.data.z, this.data.zDigits);
    const t = pad(tInt, this.data.tDigits);
    return `${this.data.base.replace(/\/+$/,'')}/z${z}/t${t}.txt`;
  },

  async _loadAndRender (tInt) {
    this._lastT = tInt;
    const url = this._pathFor(tInt);

    let toks = this._cache.get(url);
    if (!toks) {
      try {
        const txt = await fetch(url).then(r => { if (!r.ok) throw new Error(`WIND HTTP ${r.status}`); return r.text(); });
        const line  = (txt.trim().split(/\r?\n/).filter(Boolean).pop() || '');
        const parts = line.trim().split(/\s+/);
        parts.shift(); // drop repeated timestep
        toks = new Float64Array(parts.map(Number)); // x y u v w ...
        this._cache.set(url, toks);
      } catch (e) {
        console.warn('[wind-arrows-slice-instanced] fetch failed:', url, e);
        if (this._im) this._im.count = 0;
        return;
      }
    }

    this._renderInstanced(toks);
  },

  // -------- Instanced rendering (replaces ArrowHelper loop) --------
  _renderInstanced (a) {
    if (!a?.length) { if (this._im) this._im.count = 0; return; }

    const xyS      = this.data.xyScale;
    const Ls       = this.data.lengthScale;
    const pad      = (this.data.ghostPad|0);
    const zLift    = this.data.zBaseMeters + this.data.z * this.data.zStepMeters;
    const skipN    = Math.max(1, this.data.skip|0);

    // First pass: count how many we’ll actually draw (respect skip + speed>0)
    let needed = 0;
    for (let i=0, n=0; i+4<a.length; i+=5, n++){
      if ((n % skipN)!==0) continue;
      const u=a[i+2], v=a[i+3], w=a[i+4];
      const speed = Math.hypot(u,v,w);
      if (Number.isFinite(speed) && speed >= 1e-6) needed++;
    }

    // (Re)allocate InstancedMesh if capacity is insufficient
    if (!this._im || needed > this._alloc) {
      if (this._im) {
        this._root.remove(this._im);
        this._im.geometry?.dispose?.();
        this._im.material?.dispose?.();
      }
      this._im = new THREE.InstancedMesh(this._baseGeo, this._mat, needed);
      this._im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this._im.count = 0;
      this._root.add(this._im);
      this._alloc = needed;
    }

    const im   = this._im;
    const mat  = new THREE.Matrix4();
    const pos  = new THREE.Vector3();
    const up   = new THREE.Vector3(0,1,0);
    const quat = new THREE.Quaternion();
    const scl  = new THREE.Vector3(1,1,1);
    const dir  = new THREE.Vector3();

    let out = 0;

    // a = [x y u v w, ...]
    for (let i=0, n=0; i+4<a.length; i+=5, n++){
      if ((n % skipN)!==0) continue;

      const xIdx = a[i],   yIdx = a[i+1];
      const u    = a[i+2], v   = a[i+3], w = a[i+4];
      const speed = Math.hypot(u,v,w);
      if (!Number.isFinite(speed) || speed < 1e-6) continue;

      const xi = (xIdx + pad);
      const yi = (yIdx + pad);

      const h = (this.data.sample === 'bilinear')
        ? this._hBilinear(xi, yi)
        : this._hNearest(xi, yi);

      // Position: DEM + zLift + small lift
      pos.set(xi*xyS, h + zLift + this.data.lift, yi*xyS);

      // Orientation: +Y → (u,w,v)
      dir.set(u, w, v).normalize();
      quat.setFromUnitVectors(up, dir);

      // Scale: Y by length (base geo has unit length along +Y)
      const len = Math.max(1e-3, speed) * Ls;
      scl.set(1, len, 1);

      mat.compose(pos, quat, scl);
      im.setMatrixAt(out++, mat);
    }

    im.count = out;
    im.instanceMatrix.needsUpdate = true;

    // ensure color changes (if any) propagate
    if (im.material.color.getHex() !== new THREE.Color(this.data.color).getHex()) {
      im.material.color.set(this.data.color);
      im.material.needsUpdate = true;
    }

    // console.log(`[wind-arrows-slice-instanced] t=${String(this._lastT).padStart(this.data.tDigits,'0')} z=${String(this.data.z).padStart(this.data.zDigits,'0')} instances=${out}`);
  },

  // --- base arrow mesh (unit length along +Y, head+shaft) ---
  _makeArrowBaseGeometry(shaftR, headFrac, headMul, radialSegs){
    const shaftLen = Math.max(1e-3, 1 - headFrac);
    const headLen  = Math.max(1e-3, headFrac);

    const shaft = new THREE.CylinderGeometry(shaftR, shaftR, shaftLen, radialSegs, 1, true);
    shaft.translate(0, shaftLen/2, 0); // base at y=0

    const head = new THREE.ConeGeometry(shaftR*headMul, headLen, radialSegs, 1, true);
    head.translate(0, shaftLen + headLen/2, 0);

    const merged = mergeGeometries([shaft, head], false);
    merged.computeVertexNormals();
    return merged;
  }
});
