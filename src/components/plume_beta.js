AFRAME.registerComponent('plume-volume-stack', {
  schema: {
    attachTo:    {type:'string',  default:'#segmented-plane'},

    // Which logs to load
    pattern:     {type:'string',  default:'/qu_wplume/plume_z{z:03d}.log'},
    zFirst:      {type:'int',     default:1},
    zLast:       {type:'int',     default:6},

    // Placement
    spacing:     {type:'number',  default:1.0},  // 1 meter between layers
    baseOffsetY: {type:'number',  default:1.5},
    stride:      {type:'int',     default:1},

    // Look
    opacity:     {type:'number',  default:0.95},
    color:       {type:'color',   default:'#000'},
    additive:    {type:'boolean', default:false},
    wireframe:   {type:'boolean', default:false},
    polygonEps:  {type:'number',  default:2.0},
    checkerPreview:{type:'boolean', default:false},

    // Animation
    speed:         {type:'number', default:30},    // sim sec / real sec
    holdSeconds:   {type:'number', default:120},   // sim seconds
    updateIntervalMs:{type:'int',  default:100}    // texture update throttle
  },

  init() {
    this._layers = [];          // [{mesh, bytes, tex, W,H, eventsByTs, expiries, lastProcessed, dirty, shiftX, shiftY}]
    this._simT = 0;
    this._acc  = 0;
    this._lastT = 0;
    this._running = true;

    const t = document.querySelector(this.data.attachTo);
    if (!t) return console.error('[plume-volume-stack] attachTo not found');
    const ready = () => this._build(t);
    if (t.hasFinished) ready(); else t.addEventListener('plane-completed', ready, {once:true});
  },

  remove() {
    for (const L of this._layers) {
      L.mesh?.material?.map?.dispose?.();
      L.mesh?.material?.alphaMap?.dispose?.();
      L.mesh?.material?.dispose?.();
      L.mesh?.geometry?.dispose?.();
      L.mesh?.parent?.remove(L.mesh);
    }
    this._layers.length = 0;
  },

  // --- Public helpers if you want to hook to your panel later ---
  // play()        { this._running = true;  }
  // pause()       { this._running = false; }
  // togglePause() { this._running = !this._running; return this._running; }
  // reset() {
  //   this._simT = 0;
  //   for (const L of this._layers) {
  //     L.expiries.clear();
  //     L.lastProcessed = -1;
  //     L.bytes.fill(0);
  //     L.dirty = true;
  //   }
  // },

  async _build(terrainEl) {
    const THREE = AFRAME.THREE;
    const mesh = terrainEl.getObject3D('mesh');
    if (!mesh || !mesh.geometry) return console.error('[plume-volume-stack] terrain mesh missing');

    // --- geometry clone/downsample ---
    const stride = Math.max(1, this.data.stride|0);
    const H = terrainEl.segLenH|0, W = terrainEl.segLenW|0;
    const src = mesh.geometry;
    const geom = (stride > 1 && H && W && src.getAttribute('position'))
      ? this._downsample(src, H, W, stride)
      : src.clone();

    // --- material template (one per layer, each with its own uAlphaMap) ---
    const mkMat = () => new THREE.ShaderMaterial({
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
          // rotate 90° CCW so (x,y) from logs line up with terrain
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

    // --- world placement matching terrain ---
    mesh.updateWorldMatrix(true, true);
    const worldPos = new THREE.Vector3();
    const worldQuat = new THREE.Quaternion();
    const worldScale = new THREE.Vector3();
    mesh.matrixWorld.decompose(worldPos, worldQuat, worldScale);

    const parentObj = mesh.parent || this.el.sceneEl.object3D;

    // --- build all Z layers ---
    const requests = [];
    const z0 = this.data.zFirst|0, z1 = this.data.zLast|0;
    const count = Math.max(0, z1 - z0 + 1);
    for (let i = 0; i < count; i++) {
      const z = z0 + i;
      const mat = mkMat();

      const layerMesh = new THREE.Mesh(geom, mat);
      layerMesh.frustumCulled = false;
      parentObj.add(layerMesh);

      // place it
      const pos = worldPos.clone().addScaledVector(new THREE.Vector3(0,1,0),
        this.data.baseOffsetY + i*this.data.spacing);
      layerMesh.position.copy(pos);
      layerMesh.quaternion.copy(worldQuat);
      layerMesh.scale.copy(worldScale);
      layerMesh.updateMatrixWorld(true);

      // alpha texture per layer
      const {bytes, tex} = this._makeAlphaTexture(W, H, this.data.checkerPreview);
      mat.uniforms.uAlphaMap.value = tex;

      // log for this z
      const src = this._fmtPattern(this.data.pattern, z);

      const L = {
        mesh: layerMesh,
        bytes, tex, W, H,
        eventsByTs: new Map(),   // ts -> [[x,y], ...]
        expiries:   new Map(),   // idx -> expireTs
        lastProcessed: -1,
        dirty: false,
        shiftX: 0, shiftY: 0
      };
      this._layers.push(L);

      // start loading
      requests.push(
        fetch(src).then(r => r.ok ? r.text() : Promise.reject(`HTTP ${r.status}`))
          .then(txt => this._parseLogIntoLayer(L, txt))
          .catch(e => console.warn(`[plume-volume-stack] failed ${src}:`, e))
      );
    }

    await Promise.allSettled(requests);
    console.log('[plume-volume-stack] layers ready:', this._layers.length);
  },

  // ----------------- TICK (shared clock) -----------------
  tick(time, dtMs) {
    if (!this._layers.length || !this._running) return;
    const dt = (dtMs || 0) / 1000;
    this._simT += dt * (this.data.speed || 1);

    // process each layer to current whole second
    for (const L of this._layers) {
      if (!L.eventsByTs.size) continue;

      // Apply new hits
      const targetTS = Math.floor(this._simT);
      for (let ts = L.lastProcessed + 1; ts <= targetTS; ts++) {
        const pairs = L.eventsByTs.get(ts);
        if (pairs && pairs.length) {
          for (let k = 0; k < pairs.length; k++) {
            let x = pairs[k][0] - L.shiftX;
            let y = pairs[k][1] - L.shiftY;
            if (x >= 0 && x < L.W && y >= 0 && y < L.H) {
              const idx = y * L.W + x;
              L.bytes[idx] = 255;                                 // make it black/opaque (before global opacity)
              L.expiries.set(idx, ts + this.data.holdSeconds);    // schedule fade-out
              L.dirty = true;
            }
          }
        }
        L.lastProcessed = ts;
      }

      // Expire old hits
      if (L.expiries.size) {
        const now = this._simT;
        for (const [idx, expireTs] of L.expiries) {
          if (now >= expireTs) {
            L.bytes[idx] = 0;
            L.expiries.delete(idx);
            L.dirty = true;
          }
        }
      }
    }

    // Throttle texture updates
    this._acc += dtMs || 0;
    if (this._acc >= (this.data.updateIntervalMs|0)) {
      for (const L of this._layers) {
        if (L.dirty) { L.tex.needsUpdate = true; L.dirty = false; }
      }
      this._acc = 0;
    }
  },

  // ----------------- Helpers -----------------
  _fmtPattern(pat, z) {
    // supports {z:03d} and {z}
    if (pat.includes('{z:03d}')) {
      const s = String(z|0).padStart(3, '0');
      return pat.replace('{z:03d}', s);
    }
    return pat.replace('{z}', String(z|0));
  },

  _makeAlphaTexture(W, H, checker) {
    const THREE = AFRAME.THREE;
    const bytes = new Uint8Array(W * H);
    if (checker) {
      for (let r = 0; r < H; r++) for (let c = 0; c < W; c++)
        if ( ((r>>5)&1) ^ ((c>>5)&1) ) bytes[r*W + c] = 120;
    }
    const tex = new THREE.DataTexture(bytes, W, H, THREE.RedFormat, THREE.UnsignedByteType);
    tex.colorSpace = THREE.NoColorSpace;
    tex.flipY = false;
    tex.generateMipmaps = false;
    tex.minFilter = THREE.NearestFilter;
    tex.magFilter = THREE.NearestFilter;
    tex.needsUpdate = true;
    return {bytes, tex};
  },

  _downsample(srcGeom, H, W, stride) {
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

  _parseLogIntoLayer(L, text) {
    console.log(text)
    // Parse "ts  x y  x y ..." lines
    const lines = text.split(/\r?\n/);
    let maxX = -1, maxY = -1;

    for (const line of lines) {
      const s = line.trim();
      if (!s) continue;
      const nums = s.split(/\s+/).map(Number);
      if (!nums.length || !Number.isFinite(nums[0])) continue;
      const ts = nums[0] | 0;
      const pairs = [];

      for (let i = 1; i + 1 < nums.length; i += 2) {
        let x = nums[i], y = nums[i+1];
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        x = x|0; y = y|0;
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
        pairs.push([x,y]);
      }
      if (pairs.length) {
        const arr = L.eventsByTs.get(ts) || [];
        arr.push(...pairs);
        L.eventsByTs.set(ts, arr);
      }
    }

    // Decide 0/1-based shift per file
    L.shiftX = (maxX >= L.W) ? 1 : 0;
    L.shiftY = (maxY >= L.H) ? 1 : 0;
  }
});
