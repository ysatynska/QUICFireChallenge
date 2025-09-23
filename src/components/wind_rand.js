// src/components/wind-arrows-stack-streambin.js
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { vizConfig } from '/src/config.js';

AFRAME.registerComponent('wind-arrows-stack-streambin', {
  schema: {
    // Same external API as the CSV version
    demSrc:        { type: 'string',  default: `/data/${vizConfig.scenario}_data/terrain/dem.csv` },
    // Folder that contains global index.json, z###.index.json and z###.bin
    base:          { type: 'string',  default: `/data/${vizConfig.scenario}_data/wind_stream` },

    zStart:        { type: 'int',     default: 1 },   // your layers start at 1
    zEnd:          { type: 'int',     default: 25 },
    zDigits:       { type: 'int',     default: 3 },
    tDigits:       { type: 'int',     default: 5 },

    xyScale:       { type: 'number',  default: 1 },
    lift:          { type: 'number',  default: 0.02 },
    ghostPad:      { type: 'int',     default: 0 },
    sample:        { type: 'string',  default: 'bilinear' }, // DEM sampling
    lengthScale:   { type: 'number',  default: 0.12 },
    color:         { type: 'color',   default: '#1e90ff' },
    skip:          { type: 'int',     default: 100 },

    zBaseMeters:   { type: 'number',  default: 0 },
    zStepMeters:   { type: 'number',  default: 1.0 },

    demSkipFirstRow:{ type:'boolean', default: true },

    useClock:      { type: 'boolean', default: true },
    startT:        { type: 'int',     default: 0 },

    // perf + look
    unlit:         { type: 'boolean', default: true },
    coneOnly:      { type: 'boolean', default: false },
    shaftRadius:   { type: 'number',  default: 0.03 },
    headFrac:      { type: 'number',  default: 0.25 },
    headRadiusMul: { type: 'number',  default: 2.0 },
    radialSegs:    { type: 'int',     default: 4 },

    // filters / stability
    minAbsW:       { type: 'number',  default: 1e-6 },
    angleEpsDeg:   { type: 'number',  default: 10 },
    stableSteps:   { type: 'number',  default: 10 },
    stabilityTTL:  { type: 'int',     default: 20 },

    // Fallback; per-layer yFlip from index overrides this
    yFlipped:      { type: 'boolean', default: true },

    // Thin field by percentage (0–100 kept)
    keepPercent:   { type: 'number',  default: 100 },

    // Staggering
    layersPerFrame:{ type: 'int',     default: 9999 },
    staggerSeed:   { type: 'int',     default: 0 },

    logMissing:    { type: 'boolean', default: true },

    // master toggle
    enabled:       { type: 'boolean', default: true },
  },

  async init () {
    this._root   = this.el.sceneEl.object3D;

    // clock
    this._clockSys     = this.el.sceneEl.systems['conformal-plume'] || null;
    this._prevPlaying  = this._clockSys ? !!this._clockSys.data.playing : false;

    // state
    this._reqId        = 0;
    this._inflight     = false;
    this._pendingT     = null;
    this._lastLoadedT  = -1;

    // material
    this._sharedMat = this.data.unlit
      ? new THREE.MeshBasicMaterial({ color: new THREE.Color(this.data.color) })
      : new THREE.MeshStandardMaterial({ color: new THREE.Color(this.data.color) });

    // geometry
    this._baseGeo = this._makeArrowBaseGeometry(
      this.data.shaftRadius, this.data.headFrac, this.data.headRadiusMul, this.data.radialSegs, this.data.coneOnly
    );

    // caches
    this._layers      = new Map();      // z -> { im, alloc, cache(Map t->Float64Array), track(Map), _lastSweepT, meta }
    this._metaByZ     = new Map();      // z -> meta from global+per-z index
    this._zTimes      = new Map();      // z -> array of {t,offset,length,count}
    this._binCache    = new Map();      // z -> ArrayBuffer (full bin fallback)
    this._rangeOK     = new Map();      // z -> boolean (server supports Range)

    // reset wiring
    this._onPlumeReset = (e) => {
      this._hardReset();
      this._reqId++;
      const t = Math.max(0, Math.floor(
        (e?.detail?.simTime != null) ? e.detail.simTime :
        (this._clockSys?.simTime || 0)
      ));
      const playing = !!this._clockSys?.data?.playing;
      if (this.data.enabled && playing) {
        this._pendingT = t;
        this._kickLoad();
      }
    };
    this.el.sceneEl.addEventListener('conformal-plume-reset', this._onPlumeReset);

    // DEM
    try {
      const demTxt = await fetch(this.data.demSrc).then(r => { if (!r.ok) throw new Error(`DEM HTTP ${r.status}`); return r.text(); });
      const { W, H, grid } = this._parseDEM(demTxt, this.data.demSkipFirstRow);
      this._W = W; this._H = H; this._grid = grid;
    } catch (e) {
      console.error('[wind-arrows-stack-streambin] DEM load failed:', e);
      return;
    }

    // default y flip (overridden per-layer)
    this._yFlipped = !!this.data.yFlipped;

    // Wait for trees (if present)
    this._isReady = false;
    this._treesEntity = this.el.sceneEl.querySelector('#trees-entity');
    this._onAllTreesLoaded = this._onAllTreesLoaded.bind(this);
    if (this._treesEntity) this._treesEntity.addEventListener('all-trees-loaded', this._onAllTreesLoaded);

    // Global pack index
    try {
      await this._loadGlobalPackIndex();
    } catch (e) {
      console.error('[wind-arrows-stack-streambin] pack index load failed:', e);
      return;
    }

    if (!this._treesEntity) this._onAllTreesLoaded();
  },

  _onAllTreesLoaded () {
    if (this._isReady) return;
    this._isReady = true;

    const simPlayingAtBoot = !!this._clockSys?.data?.playing;
    if (this.data.enabled && simPlayingAtBoot) {
      const t0 = this.data.useClock ? Math.max(0, Math.floor((this._clockSys?.simTime) || 0)) : (this.data.startT|0);
      this._pendingT = t0;
      this._kickLoad();
    }
  },

  async _loadGlobalPackIndex () {
    const url = this._join(this.data.base, 'index.json');
    const meta = await this._fetchJSON(url);
    if (!meta || !Array.isArray(meta.layers)) throw new Error('bad index.json');

    this._metaByZ.clear();
    for (const L of meta.layers) {
      const z = Number(L.z);
      if (!Number.isFinite(z)) continue;
      this._metaByZ.set(z, {
        z,
        bin:         String(L.bin || `z${String(z).padStart(this.data.zDigits,'0')}.bin`),
        index:       String(L.index || `z${String(z).padStart(this.data.zDigits,'0')}.index.json`),
        headerBytes: (L.headerBytes ?? 4)|0,
        recordBytes: (L.recordBytes ?? 10)|0,
        uvwScale:    Number(L.uvwScale ?? 1/32767),
        yFlip:       (typeof L.yFlip === 'boolean' ? L.yFlip : this._yFlipped),
        gridH:       (L.gridH ?? this._H)|0,
        timesteps:   (L.timesteps ?? null)
      });
    }
  },

  update (oldData) {
    if (!oldData) return;
    const d = this.data;

    // enable/disable
    if (oldData.enabled !== d.enabled) {
      if (!d.enabled) {
        this._reqId++;
        this._inflight = false;
        for (const rec of this._layers.values()) if (rec.im) rec.im.visible = false;
      } else {
        for (const rec of this._layers.values()) if (rec.im) rec.im.visible = true;
        const playing = !!this._clockSys?.data?.playing;
        if (playing) {
          const t = (this._lastLoadedT >= 0) ? this._lastLoadedT : (d.startT|0);
          this._pendingT = t;
          this._kickLoad();
        }
      }
    }

    // material change
    if (oldData.color !== d.color || oldData.unlit !== d.unlit) {
      this._sharedMat?.dispose?.();
      this._sharedMat = d.unlit
        ? new THREE.MeshBasicMaterial({ color: new THREE.Color(d.color) })
        : new THREE.MeshStandardMaterial({ color: new THREE.Color(d.color) });
      for (const rec of this._layers.values()) if (rec.im) rec.im.material = this._sharedMat;
    }
  },

  tick () {
    if (!this._isReady) return;
    const useClock = !!this.data.useClock;
    if (useClock && !this._clockSys) return;
    if (!this.data.enabled) return;

    const sysPlaying = this._clockSys?.data?.playing;
    const playing = useClock ? (typeof sysPlaying === 'boolean' ? sysPlaying : true) : true;

    const currentT = useClock
      ? Math.max(0, Math.floor((this._clockSys?.simTime) || 0))
      : (this.data.startT|0);

    if (playing !== this._prevPlaying) {
      this._prevPlaying = playing;
      this._reqId++;
      this._inflight = false;
      if (playing) { this._pendingT = currentT; this._kickLoad(); }
      return;
    }

    if (!playing) return;

    const targetT = currentT;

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
    if (this._treesEntity) this._treesEntity.removeEventListener('all-trees-loaded', this._onAllTreesLoaded);
    this._reqId++;
    for (const { im } of this._layers.values()) {
      if (im) {
        this._root.remove(im);
        im.geometry?.dispose?.();
      }
    }
    this._layers.clear();
    this._sharedMat?.dispose?.();
  },

  // ---------------- loader ----------------
  async _kickLoad () {
    if (!this.data.enabled) return;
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

  _hardReset () {
    for (const { im } of this._layers.values()) {
      if (im) {
        this._root.remove(im);
        im.geometry?.dispose?.();
      }
    }
    this._layers.clear();
    this._inflight    = false;
    this._pendingT    = null;
    this._lastLoadedT = -1;
  },

  // ---------- DEM ----------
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
    for (let y=0; y<H; y++){ const row = parsed[y]; for (let x=0; x<W; x++) grid[y*W + x] = row[x]; }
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
    const dx = x - i, dy = y - j;
    const Q11 = A[j*W + i],     Q21 = A[j*W + i + 1];
    const Q12 = A[(j+1)*W + i], Q22 = A[(j+1)*W + i + 1];
    const R1 = Q11 * (1 - dx) + Q21 * dx;
    const R2 = Q12 * (1 - dy) + Q22 * dy;
    return R1 * (1 - dy) + R2 * dy;
  },

  // ---------- binary helpers ----------
  _join (a, b) { return `${a.replace(/\/+$/,'')}/${String(b).replace(/^\/+/,'')}`; },

  async _fetchJSON (url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status} @ ${url}`);
    return res.json();
  },

  async _ensureZMeta (z) {
    // load per-z index.json once
    if (this._zTimes.has(z)) return;
    const meta = this._metaByZ.get(z);
    if (!meta) throw new Error(`no meta for z=${z}`);
    const url = this._join(this.data.base, meta.index);
    const idx = await this._fetchJSON(url);
    // Per-z overrides (prefer per-z values if present)
    const combined = {
      ...meta,
      W: Number(idx.W ?? meta.W ?? this._W),
      H: Number(idx.H ?? meta.gridH ?? this._H),
      yFlip: (typeof idx.yFlip === 'boolean' ? idx.yFlip : meta.yFlip),
      xScale: Number(idx.xScale ?? 1),
      uvwScale: Number(idx.uvwScale ?? meta.uvwScale)
    };
    this._metaByZ.set(z, combined);
    if (!Array.isArray(idx.times)) throw new Error(`bad times[] for z=${z}`);
    this._zTimes.set(z, idx.times.map(t => ({
      t: t.t|0, offset: t.offset|0, length: t.length|0, count: t.count|0
    })));
  },

  async _fetchRangeOrBin (z, start, length) {
    // Try HTTP Range first; if it fails once for this z, fall back to full-bin fetch/caching.
    const meta = this._metaByZ.get(z);
    const binURL = this._join(this.data.base, meta.bin);

    // If we already know Range is OK
    if (this._rangeOK.get(z) === true) {
      const r = await fetch(binURL, { headers: { 'Range': `bytes=${start}-${start+length-1}` } });
      if (r.status === 206) return r.arrayBuffer();
      // If server changed its mind, fall back
      this._rangeOK.set(z, false);
    } else if (this._rangeOK.get(z) === false) {
      // Already decided to use full-bin cache
    } else {
      // Unknown: probe with a tiny range
      try {
        const probe = await fetch(binURL, { headers: { 'Range': `bytes=0-0` } });
        if (probe.status === 206) {
          this._rangeOK.set(z, true);
          const r = await fetch(binURL, { headers: { 'Range': `bytes=${start}-${start+length-1}` } });
          if (r.status === 206) return r.arrayBuffer();
          this._rangeOK.set(z, false);
        } else {
          this._rangeOK.set(z, false);
        }
      } catch {
        this._rangeOK.set(z, false);
      }
    }

    // Full-bin fallback (cache once)
    let buf = this._binCache.get(z);
    if (!buf) {
      const r = await fetch(binURL);
      if (!r.ok) throw new Error(`HTTP ${r.status} on ${binURL}`);
      buf = await r.arrayBuffer();
      this._binCache.set(z, buf);
    }
    return buf.slice(start, start+length);
  },

  _decodeRecordsToFloatArray (z, abuf, recCount) {
    // Format from your config: headerBytes=4 (uint32 timestep), recordBytes=10 (5x int16)
    // Record layout: x(uint16), y(uint16), u(int16), v(int16), w(int16)
    const meta = this._metaByZ.get(z);
    const dv   = new DataView(abuf);
    const out  = new Float64Array(recCount * 5);
    const uvwScale = meta.uvwScale || 1.0;

    // We assume little-endian; change if your files are big-endian.
    const LE = true;

    let p = meta.headerBytes|0;
    for (let n = 0; n < recCount; n++) {
      const x = dv.getUint16(p, LE); p += 2;
      const y = dv.getUint16(p, LE); p += 2;
      const u = dv.getInt16 (p, LE); p += 2;
      const v = dv.getInt16 (p, LE); p += 2;
      const w = dv.getInt16 (p, LE); p += 2;

      const i5 = n*5;
      out[i5 + 0] = x;
      out[i5 + 1] = y;
      out[i5 + 2] = u * uvwScale;
      out[i5 + 3] = v * uvwScale;
      out[i5 + 4] = w * uvwScale;
    }
    return out;
  },

  _pickTimeSlice (z, tInt) {
    const times = this._zTimes.get(z);
    if (!times || !times.length) return null;
    // If global meta lists timesteps, support wrapping; else clamp
    const meta = this._metaByZ.get(z);
    let t = tInt|0;
    if (Number.isFinite(meta.timesteps) && meta.timesteps > 0) {
      t = t % meta.timesteps;
    } else {
      if (t < times[0].t) t = times[0].t;
      if (t > times[times.length-1].t) t = times[times.length-1].t;
    }
    // Direct lookup: times are dense from your sample, but do a small search
    // Assumes times[i].t === i for dense packing; otherwise find by t
    const idx = (t >= 0 && t < times.length && times[t].t === t) ? t : times.findIndex(e => e.t === t);
    return (idx >= 0 ? times[idx] : null);
  },

  // ---------- per-time load ----------
  async _loadAndRenderAll (tInt, reqId) {
    if (reqId !== this._reqId) return;

    const z0 = Math.min(this.data.zStart, this.data.zEnd);
    const z1 = Math.max(this.data.zStart, this.data.zEnd);
    const span = z1 - z0 + 1;

    const maxPerFrame = Math.min(span, Math.max(1, this.data.layersPerFrame|0));
    let updated = 0;
    const phase = (tInt + (this.data.staggerSeed|0)) % span;

    for (let k = 0; k < span; k++) {
      if (reqId !== this._reqId) return;
      if (updated >= maxPerFrame) break;

      const z = z0 + ((k + phase) % span);

      // Ensure per-z metadata and times table loaded
      try { await this._ensureZMeta(z); } catch (e) {
        if (this.data.logMissing) console.warn(`[windbin] missing meta z=${z}: ${e?.message||e}`);
        continue;
      }

      let rec = this._layers.get(z);
      if (!rec) {
        rec = { im: null, alloc: 0, cache: new Map(), track: new Map(), _lastSweepT: -1 };
        this._layers.set(z, rec);
      }

      // Pick correct timeslice
      const slot = this._pickTimeSlice(z, tInt);
      if (!slot) {
        if (this.data.logMissing) console.warn(`[windbin] no timeslot z=${z} t=${tInt}`);
        if (rec.im) rec.im.count = 0;
        continue;
      }

      const cacheKey = slot.t|0;
      let toks = rec.cache.get(cacheKey);
      if (!toks) {
        const meta = this._metaByZ.get(z);
        const start = slot.offset|0;
        const length = slot.length|0;

        try {
          const abuf = await this._fetchRangeOrBin(z, start, length);
          if (reqId !== this._reqId) return;

          // Validate size (header + count*recordBytes)
          const expect = (meta.headerBytes|0) + (slot.count|0) * (meta.recordBytes|0);
          if (abuf.byteLength !== expect) {
            console.warn(`[windbin] size mismatch z=${z} t=${slot.t}: got ${abuf.byteLength}, expect ${expect}`);
          }

          toks = this._decodeRecordsToFloatArray(z, abuf, slot.count|0);
          rec.cache.set(cacheKey, toks);
        } catch (e) {
          if (this.data.logMissing) console.warn(`[windbin] fetch/decode failed z=${z} t=${slot.t}: ${e?.message||e}`);
          if (rec.im) rec.im.count = 0;
          continue;
        }
      }

      if (reqId !== this._reqId) return;
      this._renderLayer(rec, z, toks, slot.t|0);
      updated++;
    }

    if (updated < span && reqId === this._reqId) {
      await new Promise(requestAnimationFrame);
      if (reqId === this._reqId) return this._loadAndRenderAll(tInt, reqId);
    }
  },

  // ---------- Instanced draw ----------
  _hash2D (x, y, z) {
    let h = (x|0) * 374761393 + (y|0) * 668265263 + (z|0) * 2147483647;
    h = (h ^ (h >>> 13)) * 1274126177;
    h = (h ^ (h >>> 16));
    return (h >>> 0) / 4294967295;
  },

  _renderLayer (rec, z, a, tInt) {
    if (!a?.length) { if (rec.im) rec.im.count = 0; return; }

    const meta     = this._metaByZ.get(z) || {};
    const xyS      = this.data.xyScale * (meta.xScale || 1);
    const pad      = (this.data.ghostPad|0);
    const zLift    = this.data.zBaseMeters + (z * this.data.zStepMeters);
    const skipN    = Math.max(1, this.data.skip|0);
    const minAbsW  = Math.abs(this.data.minAbsW || 0);
    const cosThresh= Math.cos((this.data.angleEpsDeg||0) * Math.PI / 180);
    const stableSec= Math.max(0, this.data.stableSteps||0);
    const keepP    = Math.max(0, Math.min(100, this.data.keepPercent)) / 100;

    const gridH    = (meta.gridH|0) || (meta.H|0) || this._H|0;
    const yFlip    = (typeof meta.yFlip === 'boolean') ? meta.yFlip : this._yFlipped;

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
      const yRaw = (yIdx + pad);
      const yi = yFlip ? (gridH - 1 - yRaw) : yRaw;

      if (keepP < 0.999 && this._hash2D(xi, yi, z) > keepP) continue;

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

    const ttl = Math.max(0, this.data.stabilityTTL|0);
    if (ttl > 0 && rec._lastSweepT !== tInt) {
      rec._lastSweepT = tInt;
      for (const [key, st] of track) {
        if ((tInt - (st.lastSeenT||tInt)) > ttl) track.delete(key);
      }
    }

    const needed = survivors.length;

    if (!rec.im || needed > rec.alloc) {
      if (rec.im) {
        this._root.remove(rec.im);
        rec.im.geometry?.dispose?.();
      }
      rec.im = new THREE.InstancedMesh(this._baseGeo, this._sharedMat, Math.max(needed, 1));
      rec.im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      rec.im.count = 0;
      rec.im.name = `wind-im-z${String(z).padStart(this.data.zDigits,'0')}`;
      this._root.add(rec.im);
      rec.alloc = Math.max(needed, 1);
    }

    // honor enabled visibility
    rec.im.visible = this.data.enabled;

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

      const xi = (xIdx + this.data.ghostPad);
      const yRaw = (yIdx + this.data.ghostPad);
      const yi = yFlip ? (gridH - 1 - yRaw) : yRaw;

      const h = (this.data.sample === 'bilinear') ? this._hBilinear(xi, yi) : this._hNearest(xi, yi);

      pos.set(xi*xyS, h + zLift + this.data.lift, yi*xyS);
      dir.set(u, w, -v).normalize();
      quat.setFromUnitVectors(up, dir);

      // keep slender, length handled by base geometry proportions
      scl.set(1, 3, 1);

      mat.compose(pos, quat, scl);
      im.setMatrixAt(out++, mat);
    }

    im.count = out;
    im.instanceMatrix.needsUpdate = true;
  },

  _makeArrowBaseGeometry(shaftR, headFrac, headMul, radialSegs, coneOnly){
    if (coneOnly) {
      const len = 1.0;
      const head = new THREE.ConeGeometry(shaftR*headMul, len, Math.max(3, radialSegs|0), 1, true);
      head.translate(0, len*0.5, 0);
      head.computeVertexNormals();
      return head;
    }
    const shaftLen = Math.max(1e-3, 1 - headFrac);
    const headLen  = Math.max(1e-3, headFrac);
    const shaft = new THREE.CylinderGeometry(shaftR, shaftR, shaftLen, Math.max(3, radialSegs|0), 1, true);
    shaft.translate(0, shaftLen/2, 0);
    const head = new THREE.ConeGeometry(shaftR*headMul, headLen, Math.max(3, radialSegs|0), 1, true);
    head.translate(0, shaftLen + headLen/2, 0);
    const merged = mergeGeometries([shaft, head], false);
    merged.computeVertexNormals();
    return merged;
  }
});
