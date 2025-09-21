// wind-arrows-from-file-manual.js
AFRAME.registerComponent('wind-arrows-from-file-manual', {
  schema: {
    demSrc:      {type:'string',  default:'dem.csv'}, // path to DEM CSV (numeric grid)
    windSrc:     {type:'string',  default:'/data/wind_logs_tiled/arrows_qu/z002/t00004.txt'},
    // placement & look
    xyScale:     {type:'number',  default:1},      // meters per DEM cell (grid spacing)
    lift:        {type:'number',  default:0.02},   // lift arrows above DEM
    ghostPad:    {type:'int',     default:0},      // shift for DEM with ghost cells
    sample:      {type:'string',  default:'bilinear'}, // 'nearest' | 'bilinear'
    lengthScale: {type:'number',  default:0.12},
    color:       {type:'color',   default:'#1e90ff'},
    skip:        {type:'int',     default:100}     // take every Nth arrow
  },

  async init () {
    this._root  = this.el.sceneEl.object3D;
    this._group = new THREE.Group();
    this._root.add(this._group);

    try {
      // 1) Load DEM grid
      const demTxt = await fetch(this.data.demSrc).then(r => { if (!r.ok) throw new Error(`DEM HTTP ${r.status}`); return r.text(); });
      const {W, H, grid} = this._parseDEM(demTxt);
      this._W = W - 2; this._H = H - 2; this._grid = grid;

      // 2) Load wind line, trim leading timestep -> tokens: x y u v w ...
      const windTxt = await fetch(this.data.windSrc).then(r => { if (!r.ok) throw new Error(`WIND HTTP ${r.status}`); return r.text(); });
      const line  = (windTxt.trim().split(/\r?\n/).filter(Boolean).pop() || '');
      const parts = line.trim().split(/\s+/);
      parts.shift(); // drop repeated timestep
      const a = new Float64Array(parts.map(Number));

      // 3) Render arrows once, purely from files
      this._renderArrows(a);
    } catch (e) {
      console.error('[wind-arrows-from-file-manual]', e);
    }
  },

  remove(){
    this._clear();
    this._root.remove(this._group);
  },

  // --- DEM parsing ----
  _parseDEM(txt){
    // Accepts CSV (commas) or whitespace-separated numeric rows
    const rows = txt.trim().split(/\r?\n/).filter(Boolean);
    const parsed = rows.map(r => {
      const hasComma = r.includes(',');
      const toks = (hasComma ? r.split(',') : r.trim().split(/\s+/)).map(Number).filter(n => Number.isFinite(n));
      return toks;
    }).filter(arr => arr.length > 0);
    parsed.shift()

    if (parsed.length === 0) throw new Error('DEM has no numeric rows');
    const H = parsed.length;
    const W = parsed[0].length;

    const grid = new Float32Array(W*H);
    for (let y=0; y<H; y++){
      const row = parsed[y];
      for (let x=0; x<W; x++) grid[y*W + x] = row[x];
    }
    return {W, H, grid};
  },

  // --- DEM sampling ----
  _hNearest(xi, yi){
    const W=this._W, H=this._H, A=this._grid;
    const x=Math.max(0, Math.min(W-1, xi|0));
    const y=Math.max(0, Math.min(H-1, yi|0));
    return A[y*W + x] || 0;
  },

  _hBilinear(x, y) {
  const M = this._grid;               // M[row][col]
  const H = this._H;
  const W = this._W;

  const i = Math.floor(x);            // column (x)
  const j = Math.floor(y);            // row    (y)

  // Clamp to valid cell so i+1, j+1 exist
  if (W === 0 || H === 0) return null;
  const ii = Math.max(0, Math.min(W, i));
  const jj = Math.max(0, Math.min(H, j));
    console.log(ii, jj)
  const dx = x - ii;
  const dy = y - jj;

  // Note: row-major => [row=y][col=x] => [j][i]
  const Q11 = M[(jj) * (W+2) + ii];
  const Q21 = M[(jj) * (W+2) + ii + 1];
  const Q12 = M[(jj + 1) * (W+2) + ii];
  const Q22 = M[(jj + 1) * (W+2) + ii + 1];
  console.log(Q11, Q21, Q12, Q22)

  // Guard against undefineds
  if ([Q11, Q21, Q12, Q22].some(v => !Number.isFinite(v))) return null;

  const R1 = Q11 * (1 - dx) + Q21 * dx;
  const R2 = Q12 * (1 - dx) + Q22 * dx;
  console.log(R1 * (1 - dy) + R2 * dy)
  return R1 * (1 - dy) + R2 * dy;
},


  // --- Rendering ----
  _clear(){
    const g = this._group;
    for (let i = g.children.length - 1; i >= 0; i--) {
      const obj = g.children[i];
      g.remove(obj);
      obj.traverse?.(o => { o.geometry?.dispose?.(); o.material?.dispose?.(); });
    }
  },

  _renderArrows(a){
    if (!a.length) return;

    const color  = new THREE.Color(this.data.color);
    const xyS    = this.data.xyScale;
    const Ls     = this.data.lengthScale;
    const pad    = (this.data.ghostPad|0);

    const world = new THREE.Vector3();
    const dir   = new THREE.Vector3();

    let n = 0, placed = 0;
    for (let i=0; i+4<a.length; i+=5, n++){
      if (this.data.skip>1 && (n % this.data.skip)!==0) continue;

      const xIdx = a[i],   yIdx = a[i+1];
      const u    = a[i+2], v    = a[i+3], w = a[i+4];
      const speed = Math.hypot(u,v,w);
      if (!Number.isFinite(speed) || speed < 1e-6) continue;

      const xi = (xIdx);
      const yi = (yIdx + 1);

      const h = (this.data.sample === 'bilinear')
        ? this._hBilinear(xi, yi)
        : this._hNearest(xi, yi);
      console.log(xi, h, yi)

      // World position directly from indices + DEM height
      world.set(xi*xyS, h + this.data.lift, yi*xyS);

      // Logs convention: (u, v, w) with w vertical; our world Y is up
      dir.set(u, w, -v).multiplyScalar(1 / speed); // normalize

      const len       = Math.max(1e-3, speed) * Ls;
      const headLen   = Math.max(0.05, 0.25*len);
      // const headWidth = 0.4*headLen;
      const headWidth = 2.5;

      const arrow = new THREE.ArrowHelper(dir, world, len, color, headLen, headWidth);
      this._group.add(arrow);
      placed++;
    }
    console.log(`[wind-arrows-from-file-manual] placed ${placed} arrows from ${this.data.windSrc} using DEM ${this.data.demSrc} (W=${this._W},H=${this._H})`);
  }
});
