// wind-arrows-slice-clock.js
AFRAME.registerComponent('wind-arrows-slice-clock', {
  schema: {
    // Files
    demSrc:        { type: 'string',  default: '/data/terrain/dem.csv' },
    base:          { type: 'string',  default: '/data/wind_logs_tiled/arrows_qu' },
    z:             { type: 'int',     default: 2 },     // slice folder index (e.g., z002 -> 2)
    zDigits:       { type: 'int',     default: 3 },
    tDigits:       { type: 'int',     default: 5 },

    // Placement & look
    xyScale:       { type: 'number',  default: 1 },     // meters per DEM cell
    lift:          { type: 'number',  default: 0.02 },  // small lift above surface
    ghostPad:      { type: 'int',     default: 0 },     // if DEM includes ghost cells in the grid
    sample:        { type: 'string',  default: 'bilinear' }, // 'nearest' | 'bilinear'
    lengthScale:   { type: 'number',  default: 0.12 },
    color:         { type: 'color',   default: '#1e90ff' },
    skip:          { type: 'int',     default: 100 },   // take every Nth arrow

    // Z-slice height handling
    zBaseMeters:   { type: 'number',  default: 0 },     // base offset for slice level 0
    zStepMeters:   { type: 'number',  default: 1.0 },   // extra lift per z increment (z * zStepMeters)

    // DEM parsing
    demSkipFirstRow:{ type:'boolean', default: true },  // skip header row if present

    // Timing
    useClock:      { type: 'boolean', default: true },  // follow conformal-plume system clock
    startT:        { type: 'int',     default: 0 }      // fallback when useClock=false
  },

  async init () {
    this._root  = this.el.sceneEl.object3D;
    this._group = new THREE.Group();
    this._root.add(this._group);

    this._cache = new Map();        // url -> Float64Array tokens (x y u v w)...
    this._lastT = NaN;

    // Hook the shared clock (your existing system)
    this._clockSys = this.el.sceneEl.systems['conformal-plume'] || null;

    // Load DEM once
    try {
      const demTxt = await fetch(this.data.demSrc).then(r => { if (!r.ok) throw new Error(`DEM HTTP ${r.status}`); return r.text(); });
      const { W, H, grid } = this._parseDEM(demTxt, this.data.demSkipFirstRow);
      console.log(grid)
      this._W = W; this._H = H; this._grid = grid;
    } catch (e) {
      console.error('[wind-arrows-slice-clock] DEM load failed:', e);
      return;
    }

    // Initial render
    const t0 = this.data.useClock ? Math.max(0, Math.floor((this._clockSys?.simTime) || 0)) : this.data.startT|0;
    this._loadAndRender(t0);
  },

  tick () {
    if (!this.data.useClock) return;
    const t = Math.max(0, Math.floor((this._clockSys?.simTime) || 0));
    if (t !== this._lastT) this._loadAndRender(t);
  },

  remove () {
    this._clear();
    this._root.remove(this._group);
    this._cache.clear();
  },

  // -------- DEM parsing & sampling --------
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

  // -------- Time-stepped loading & rendering --------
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
        console.warn('[wind-arrows-slice-clock] fetch failed:', url, e);
        this._clear();
        return;
      }
    }

    this._renderArrows(toks);
  },

  _clear () {
    const g = this._group;
    for (let i = g.children.length - 1; i >= 0; i--) {
      const obj = g.children[i];
      g.remove(obj);
      obj.traverse?.(o => { o.geometry?.dispose?.(); o.material?.dispose?.(); });
    }
  },

  _renderArrows (a) {
    if (!a?.length) { this._clear(); return; }

    const color    = new THREE.Color(this.data.color);
    const xyS      = this.data.xyScale;
    const Ls       = this.data.lengthScale;
    const pad      = (this.data.ghostPad|0);

    // Per-slice vertical offset: base + z * step
    const zLift = this.data.zBaseMeters + this.data.z * this.data.zStepMeters;

    const world = new THREE.Vector3();
    const dir   = new THREE.Vector3();

    this._clear();
    let n = 0, placed = 0;

    // a = [x y u v w, x y u v w, ...]
    for (let i=0; i+4<a.length; i+=5, n++){
      if (this.data.skip>1 && (n % this.data.skip)!==0) continue;

      const xIdx = a[i],   yIdx = a[i+1];
      const u    = a[i+2], v    = a[i+3], w = a[i+4];

      const speed = Math.hypot(u,v,w);
      if (!Number.isFinite(speed) || speed < 1e-6) continue;

      const xi = (xIdx + pad);
      const yi = (yIdx + pad);

      const h = (this.data.sample === 'bilinear')
        ? this._hBilinear(xi, yi)
        : this._hNearest(xi, yi);

      // World position: DEM height + slice lift + small arrow lift
      world.set(xi*xyS, h + zLift + this.data.lift, yi*xyS);

      // Logs are (u, v, w) with w vertical; world Y is up
      dir.set(u, w, v).multiplyScalar(1 / speed);

      const len       = Math.max(1e-3, speed) * Ls;
      const headLen   = Math.max(0.05, 0.25*len);
      // const headWidth = 0.4*headLen;
      const headWidth = 1;

      const arrow = new THREE.ArrowHelper(dir, world, len, color, headLen, headWidth);
      this._group.add(arrow);
      placed++;
    }
    console.log(`[wind-arrows-slice-clock] t=${String(this._lastT).padStart(this.data.tDigits,'0')} z=${String(this.data.z).padStart(this.data.zDigits,'0')} placed=${placed}`);
  }
});
