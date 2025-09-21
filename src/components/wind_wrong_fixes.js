// src/components/wind-arrows.js
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

(function(){
  const _pad = (n, d)=>{ n|=0; return d>0 ? String(n).padStart(d,"0") : String(n); };

  function makeArrowGeometry(radius=0.03, headFrac=0.18, radialSegs=8) {
  const shaftH = Math.max(1e-3, 1.0 - headFrac);
  const headH  = Math.max(1e-3, headFrac);

  // Build parts
  const shaft = new THREE.CylinderGeometry(radius, radius, shaftH, radialSegs, 1, true);
  shaft.translate(0, shaftH/2, 0);

  const head  = new THREE.ConeGeometry(radius*1.8, headH, radialSegs, 1, true);
  head.translate(0, shaftH + headH/2, 0);

  // Convert each to non-indexed BEFORE merge (prevents group/edge cases)
  const shaftNI = shaft.toNonIndexed();  shaft.dispose();
  const headNI  = head.toNonIndexed();   head.dispose();

  // Merge and force non-indexed again (defensive)
  let merged = mergeGeometries([shaftNI, headNI], /*useGroups=*/false);
  merged = merged.toNonIndexed();
  merged.setIndex(null);         // <- absolutely no index
  merged.computeVertexNormals();

  // Ensure draw range matches vertex buffer
  const pos = merged.getAttribute('position');
  merged.setDrawRange(0, pos.count);

  // Extra paranoia: remove any remnants the renderer might look at
  merged.index = null;

  return merged;
}


  function parseArrowLine(line) {
    const toks = String(line||"").trim().split(/\s+/);
    if (!toks.length) return {t:null, list:[]};
    const t = Number(toks[0]);
    if (!Number.isFinite(t)) return {t:null, list:[]};
    const list = [];
    for (let i=1; i+5<toks.length; i+=6) {
      const x=Number(toks[i]), y=Number(toks[i+1]);
      const u=Number(toks[i+2]), v=Number(toks[i+3]), w=Number(toks[i+4]);
      if ([x,y,u,v,w].every(Number.isFinite)) list.push(x|0, y|0, u, v, w);
    }
    return {t, list};
  }

  async function fetchFrame(url, cache) {
    if (cache.has(url)) return cache.get(url);
    const p = fetch(url, {cache:'force-cache'}).then(r=> r.ok ? r.text() : "").catch(()=> "");
    cache.set(url, p);
    return p;
  }

  AFRAME.registerComponent('wind-arrow-layer', {
    schema: {
      attachTo:       {type:'string',  default:'#segmented-plane'},
      useClock:       {type:'boolean', default:true},
      perTimePattern: {type:'string',  default:''},
      zDigits:        {type:'int',     default:3},
      tDigits:        {type:'int',     default:5},
      sliceZ:         {type:'int',     default:0},
      perTimeFirstT:  {type:'int',     default:0},
      prefetchAhead:  {type:'int',     default:2},

      color:          {type:'color',   default:'#22ccff'},
      arrowRadius:    {type:'number',  default:0.03},
      arrowHead:      {type:'number',  default:0.18},
      lenScale:       {type:'number',  default:0.25},
      lenMin:         {type:'number',  default:0.12},
      lenMax:         {type:'number',  default:1.50},
      wireframe:      {type:'boolean', default:false},
      additive:       {type:'boolean', default:false},

      stride:         {type:'int',     default:1},
      maxPerLayer:    {type:'int',     default:25000},
      minSpeed:       {type:'number',  default:0.0},

      baseOffsetY:    {type:'number',  default:1.5},
    },

    init() {
      this._clock = this.el.sceneEl.systems['conformal-plume'] || null;
      this._cache = new Map();
      this._field = new Map();     // "x,y" -> [u,v,w]
      this._lastT = null;
      this._mesh = null; this._inst = null;
      this._W = 0; this._H = 0;
      this._layerBaseY = this.data.baseOffsetY;

      const tEl = document.querySelector(this.data.attachTo);
      if (!tEl) { console.error('[wind-arrow-layer] attachTo not found'); return; }
      const ready = () => this._build(tEl);
      if (tEl.hasFinished) ready(); else tEl.addEventListener('plane-completed', ready, {once:true});
    },

    remove() {
      if (this._inst) {
        this._inst.geometry?.dispose?.();
        this._inst.material?.dispose?.();
        this._inst.parent?.remove(this._inst);
      }
      this._cache.clear(); this._field.clear();
      this._inst = null; this._mesh = null;
    },

    _buildPerTimeURL(t) {
      const zP = _pad(this.data.sliceZ, this.data.zDigits);
      const tP = _pad(t, this.data.tDigits);
      return this.data.perTimePattern
        .replace('${z3}', zP).replace('${z}', String(this.data.sliceZ))
        .replace('${t5}', tP).replace('${t}', String(t));
    },

    async _build(attachEl) {
      const mesh = attachEl.getObject3D('mesh');
      if (!mesh || !mesh.geometry) { console.error('[wind-arrow-layer] attach mesh missing'); return; }
      this._mesh = mesh;

      this._H = attachEl.segLenH|0; this._W = attachEl.segLenW|0;
      if (!this._W || !this._H) {
        console.warn('[wind-arrow-layer] segLenW/H not found; inferring from geometry');
        const uv = mesh.geometry.getAttribute('uv');
        if (uv) { this._W = Math.round(Math.sqrt(uv.count)); this._H = Math.round(uv.count / this._W); }
      }
      if (!this._W || !this._H) { console.error('[wind-arrow-layer] cannot determine grid W/H'); return; }

      // geometry + material
      this._geom = makeArrowGeometry(this.data.arrowRadius, this.data.arrowHead, 8);
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(this.data.color),
        wireframe: !!this.data.wireframe,
        transparent: !!this.data.additive,
        blending: this.data.additive ? THREE.AdditiveBlending : THREE.NormalBlending
      });

      const cap0 = Math.max(1, Math.min(this.data.maxPerLayer, 1024));
      this._inst = new THREE.InstancedMesh(this._geom, mat, cap0);
      this._capacity = cap0;
      this._inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this._inst.frustumCulled = false;

      const parent = mesh.parent || this.el.sceneEl.object3D;
      parent.add(this._inst);

      if (this.data.useClock && this._clock) {
        this._clock.resetClock(this.data.perTimeFirstT|0);
        this._clock.playClock();
      } else {
        this._localT = this.data.perTimeFirstT|0;
        this._localPlay = true;
      }
    },

    _gridToWorld(x, y, target) {
      const posAttr = this._mesh.geometry.getAttribute('position');
      if (!posAttr) { target.set(0, this._layerBaseY, 0); return target; }
      const idx = (y*this._W + x);
      const i3 = idx*3;
      const vx = posAttr.array[i3], vy = posAttr.array[i3+1], vz = posAttr.array[i3+2];
      const v = new THREE.Vector3(vx, vy, vz).applyMatrix4(this._mesh.matrixWorld);
      v.y = this._layerBaseY;
      target.copy(v);
      return target;
    },

    _ensureCapacity(n) {
      const inst = this._inst;
      if (!inst) return;
      if (n <= this._capacity) return;

      const newCount = Math.min(this.data.maxPerLayer,
                                Math.max(n, Math.ceil(this._capacity * 1.5)));
      const { material: mat, geometry: geom, parent } = inst;

      parent.remove(inst);
      inst.instanceMatrix?.dispose?.();
      inst.dispose?.();

      const bigger = new THREE.InstancedMesh(geom, mat, newCount);
      bigger.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      bigger.frustumCulled = false;
      parent.add(bigger);
      this._inst = bigger;
      this._capacity = newCount;
    },

    _renderField() {
      if (!this._inst || !this._mesh) return;

      const stride = Math.max(1, this.data.stride|0);
      const minSpd = Math.max(0, this.data.minSpeed);

      const entries = [];
      for (const [key, arr] of this._field.entries()) {
        const [x,y] = key.split(',').map(Number);
        if ((x%stride)!==0 || (y%stride)!==0) continue;
        const u=arr[0], v=arr[1], w=arr[2];
        const spd = Math.hypot(u, v, w);
        if (spd < minSpd) continue;
        entries.push([x,y,u,v,w,spd]);
      }

      const N = entries.length;
      this._ensureCapacity(N);
      const inst = this._inst;

      if (N === 0) {
        inst.count = 0;
        inst.visible = false;
        return;
      }
      inst.visible = true;
      const up = new THREE.Vector3(0,1,0);
      const pos = new THREE.Vector3();
      const dir = new THREE.Vector3();
      const quat = new THREE.Quaternion();
      const scl  = new THREE.Vector3(1,1,1);
      const mat4 = new THREE.Matrix4();

      const lenScale = this.data.lenScale, lenMin = this.data.lenMin, lenMax = this.data.lenMax;

      for (let i=0; i<N; i++) {
        const [x,y,u,v,w,spd] = entries[i];
        dir.set(u, w, v); // Y-up → (u,w,v)
        if (dir.lengthSq() < 1e-12) dir.set(0,1e-6,0);
        dir.normalize();
        quat.setFromUnitVectors(up, dir);

        const L = Math.max(lenMin, Math.min(lenMax, spd * lenScale));
        scl.set(1, L, 1);

        this._gridToWorld(x, y, pos);
        pos.y += L * 0.5;

        mat4.compose(pos, quat, scl);
        inst.setMatrixAt(i, mat4);
      }
      inst.count = N;
      inst.instanceMatrix.needsUpdate = true;
      inst.visible = N > 0;
    },

    _ingestFrameText(text) {
      const {t, list} = parseArrowLine(text || "");
      if (t == null) return null;
      for (let i=0; i<list.length; i+=5) {
        const x = list[i], y = list[i+1];
        const u = list[i+2], v = list[i+3], w = list[i+4];
        this._field.set(`${x},${y}`, [u,v,w]); // persists across sparse frames
      }
      return t;
    },

    async _ensureTimeLoaded(targetT) {
      if (!this.data.perTimePattern) return true;
      const url = this._buildPerTimeURL(targetT);
      const txt = await fetchFrame(url, this._cache);
      console.log(txt)
      this._ingestFrameText(txt);

      const ahead = Math.max(0, this.data.prefetchAhead|0);
      for (let k=1; k<=ahead; k++) {
        const u2 = this._buildPerTimeURL(targetT + k);
        if (!this._cache.has(u2)) fetchFrame(u2, this._cache);
      }
      return true;
    },

    tick(timeMs, dtMs) {
      if (!this._inst) return;

      let tNow;
      if (this.data.useClock && this._clock) {
        if (!this._clock.data.playing) return;
        tNow = Math.floor(this._clock.simTime);
      } else {
        const dt = (dtMs||0)/1000;
        if (!this._localPlay) return;
        this._localT = (this._localT || 0) + dt;
        tNow = Math.floor(this._localT);
      }

      if (this._lastT === tNow) return;
      this._lastT = tNow;

      this._ensureTimeLoaded(tNow).then(()=> this._renderField());
    }
  });

  AFRAME.registerComponent('wind-arrow-stack', {
    schema: {
      attachTo:    {type:'string',  default:'#segmented-plane'},
      zStart:      {type:'int',     default:1},
      zCount:      {type:'int',     default:25},
      zStep:       {type:'int',     default:1},
      baseOffsetY: {type:'number',  default:1.5},
      spacing:     {type:'number',  default:1.0},
      zDigits:     {type:'int',     default:3},
      tDigits:     {type:'int',     default:5},

      perTimePattern: {type:'string', default:'/logs_tiled/arrows_qu/z${z3}/t${t5}.txt'},
      perTimeFirstT:  {type:'int',    default:0},
      prefetchAhead:  {type:'int',    default:2},
      useClock:       {type:'boolean', default:true},

      color:       {type:'color',   default:'#22ccff'},
      arrowRadius: {type:'number',  default:0.03},
      arrowHead:   {type:'number',  default:0.18},
      lenScale:    {type:'number',  default:0.25},
      lenMin:      {type:'number',  default:0.12},
      lenMax:      {type:'number',  default:1.50},
      wireframe:   {type:'boolean', default:false},
      additive:    {type:'boolean', default:false},
      stride:      {type:'int',     default:1},
      maxPerLayer: {type:'int',     default:25000},
      minSpeed:    {type:'number',  default:0.0}
    },

    init() {
      const z0 = this.data.zStart, S = this.data.zStep;
      for (let i=0; i<this.data.zCount; i++) {
        const zVal = z0 + i*S;
        const child = document.createElement('a-entity');
        child.setAttribute('wind-arrow-layer', {
          attachTo:       this.data.attachTo,
          useClock:       this.data.useClock,
          perTimePattern: this.data.perTimePattern,
          zDigits:        this.data.zDigits,
          tDigits:        this.data.tDigits,
          sliceZ:         zVal,
          perTimeFirstT:  this.data.perTimeFirstT,
          prefetchAhead:  this.data.prefetchAhead,

          color:          this.data.color,
          arrowRadius:    this.data.arrowRadius,
          arrowHead:      this.data.arrowHead,
          lenScale:       this.data.lenScale,
          lenMin:         this.data.lenMin,
          lenMax:         this.data.lenMax,
          wireframe:      this.data.wireframe,
          additive:       this.data.additive,

          stride:         this.data.stride,
          maxPerLayer:    this.data.maxPerLayer,
          minSpeed:       this.data.minSpeed,

          baseOffsetY:    this.data.baseOffsetY + i*this.data.spacing
        });
        this.el.appendChild(child);
      }
    }
  });
})();
