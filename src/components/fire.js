import { setChar } from "./trees";
import { vizConfig } from '/src/config.js';
/**
/**
 * Component: fire-manager
 *
 * Purpose:
 *   Orchestrates and animates wildfire effects: tracks active fires, advances burn stages based on
 *   simulation time, renders ground and tree flames via instanced meshes, and places/removes
 *   minimap markers for burning items.
 *
 * Schema:
 *   None.
 *
 * Preconditions:
 *   - A-Frame scene is initialized (this.el.sceneEl exists).
 *   - window.THREE is available with: TextureLoader, PlaneGeometry, TetrahedronGeometry, InstancedMesh,
 *     ShaderMaterial, MeshBasicMaterial, Matrix4, Vector3, Quaternion, DynamicDrawUsage, DoubleSide,
 *     AdditiveBlending.
 *   - An asset with id "#fireAtlas" exists and loads successfully (its .src is valid) for the ground-fire atlas.
 *   - A global function createTreeFireMaterial() exists and returns a THREE.ShaderMaterial that:
 *       • exposes a uniforms.uTime number,
 *       • is compatible with an instanced float attribute named 'aStartTime'.
 *   - An element "#segmented-plane" exists and exposes a 2D array squareFaces indexable as [z][x].
 *   - To advance fires over time: the same entity has a 'fire-from-logs' component exposing
 *       { simulationReady:boolean, simulationTime:number, data:{ speed:number } }.
 *   - External callers wait for this component to emit 'fire-resources-ready' before calling
 *       igniteTree / igniteSquareFace / ignite (instancers must be initialized).
 *   - Arguments passed to public methods are well-formed:
 *       • igniteTree(treeData): { id, pos:[x,y,z], burnStage, height, crownDiameter, sourceObject?:{mesh?} }.
 *       • igniteSquareFace(squareFace): { id, pos:[x,y,z], burnStage? }.
 */
AFRAME.registerComponent('fire-manager', {
  init: function() {
    this.sceneEl = this.el.sceneEl;
    this.activeFires = new Map();
    this._initThreeJSResources();
    this.GROUND_EXTINGUISH_DURATION = 240;
    this.TREE_STAGE1_DURATION = 120; this.CHAR_TARGET = 0.85;  this._charSet = new Set(); 
    this.TREE_STAGE2_DURATION = 240;
    this.TREE_EXTINGUISH_DURATION = 360;
    this.FIRE_ANIMATE_RATE = 0.3; // higher = faster tree fire animation
    this._allTimers = new Set();

    this._simTimePrev = null; //last seen sim time. to use for charring but could be used anywhere

    //cache references
    this.treeTerrainComp = this.el.components['tree-terrain']; 
    const flog = this.el.components['fire-from-logs'];
    if (flog && flog.simulationReady) {
      this.fireLogsComp = flog;
    } else {
      this.el.addEventListener('firelogs-ready', e => {
        this.fireLogsComp = e.detail?.comp || this.el.components['fire-from-logs'];
      }, { once: true });
    }

  },

  _setTimer(fn, ms, burnable, key) {
    const id = setTimeout(() => {
      this._allTimers.delete(id);
      fn();
    }, ms);
    this._allTimers.add(id);
    if (burnable) {
      burnable.burnTimers = burnable.burnTimers || {};
      burnable.burnTimers[key] = id;
    }
    return id;
  },

  _clearAllTimers() {
    // clear timers attached to active burnables
    this.activeFires.forEach(b => {
      Object.values(b.burnTimers || {}).forEach(clearTimeout);
      b.burnTimers = {};
    });
    // clear any strays
    for (const id of this._allTimers) clearTimeout(id);
    this._allTimers.clear();
  },

  tick: function (time, deltaTime) {

    if (this.treeFireMaterial) {
        this.treeFireMaterial.uniforms.uTime.value = time * this.FIRE_ANIMATE_RATE;
    }
    
    // const r = this.getReplayInfo();
    // if (!r) return;

    // this._updateChar(r);
    
    // this.activeFires.forEach(b => {
    //   //DO NOT convert to real seconds so thresholds stay constant when speed changes
    //   const realAge = (r.simTime - b.startSimTime) ;

    //   if (b.type === 'tree') {
    //     if (realAge >= (b._tExtinguish ?? this.TREE_EXTINGUISH_DURATION) && b.burnStage < 3) {
    //       this.extinguish(b, true);
    //     } else if (realAge >= (b._tStage2 ?? this.TREE_STAGE2_DURATION) && b.burnStage < 2) {
    //       this.stage2Burn(b);
    //     } else if (realAge >= (b._tStage1 ?? this.TREE_STAGE1_DURATION) && b.burnStage < 1) {
    //       this.stage1Burn(b);
    //     }
    //     } else if (b.type === 'squareFace') {
    //     if (realAge >= (b._tExtinguish ?? this.GROUND_EXTINGUISH_DURATION)) {
    //       this.extinguish(b, true);
    //     }
    //   }

    // });




    const r = this.getReplayInfo(); if (!r) return;
    this._updateChar(r);


    for (let e = this._peekEvt(); e && e.time <= r.simTime; e = this._peekEvt()) {
      e = this._popEvt();
      const b = this.activeFires.get(e.id);
      if (!b) continue; // stale (extinguished earlier)
      const tRel = Math.max(0, Math.floor(r.simTime - b.startSimTime)); // seconds since THIS burnable ignited
      if (b.sizeMultMap) {
        const m = b.sizeMultMap.get(tRel) ?? 1;
        if (m !== b._lastSizeMult) this._applyFlameScale(b, m);
      }
      if (e.kind === 't1' && b.burnStage < 1) this.stage1Burn(b);
      else if (e.kind === 't2' && b.burnStage < 2) this.stage2Burn(b);
      else if (e.kind === 'tx' && b.burnStage < 3) this.extinguish(b, true);
    }

  },
  

_initThreeJSResources: function() {
  const fireAtlasEl = document.querySelector('#fireAtlas');
  if (!fireAtlasEl) {
    console.error("Could not find #fireAtlas asset.");
    return;
  }

  const textureLoader = new THREE.TextureLoader();
  this.fireGeo = new THREE.PlaneGeometry(1, 1);
  const COLS = 10;
  const ROWS = 6;

  textureLoader.load(fireAtlasEl.src, (texture) => {
    this.animatedTreeFireMaterial = new THREE.MeshBasicMaterial({
      map: texture.clone(),
      transparent: true,
      depthWrite: false
    });
    this.animatedTreeFireMaterial.map.repeat.set(1 / COLS, 1 / ROWS);
    this.animatedTreeFireMaterial.map.needsUpdate = true;

    this.nextInstanceIndex = 0;
    const maxInstances = 100000;

    const instancedMaterial = new THREE.ShaderMaterial({
      uniforms: { uTexture: { value: texture } },
      vertexShader: `
        precision mediump float;
        precision mediump int;

        // Built-ins: position, uv, instanceMatrix, modelViewMatrix, projectionMatrix
        attribute vec2 instanceUV;   // custom per-instance atlas offset
        varying vec2 vUv;

        void main() {
          vUv = uv * vec2(1.0/10.0, 1.0/6.0) + instanceUV;
          vec4 worldPos = instanceMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * modelViewMatrix * worldPos;
        }
      `,
      fragmentShader: `
        precision mediump float;

        uniform sampler2D uTexture;
        varying vec2 vUv;

        void main() {
          vec4 c = texture2D(uTexture, vUv);
          if (c.a < 0.05) discard;
          gl_FragColor = c;
        }
      `,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending
    });

    // Two instancers for crossed quads
    this.groundFiresA = new THREE.InstancedMesh(this.fireGeo, instancedMaterial, maxInstances);
    this.groundFiresB = new THREE.InstancedMesh(this.fireGeo, instancedMaterial, maxInstances);

    [this.groundFiresA, this.groundFiresB].forEach(im => {
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.frustumCulled = false;
    });

    // Per-instance atlas frame (shared on geometry so both instancers get it)
    const instanceUVs = new Float32Array(maxInstances * 2);
    for (let i = 0; i < maxInstances; i++) {
      const randomFrame = Math.floor(Math.random() * (COLS * ROWS));
      const c = randomFrame % COLS;
      const r = Math.floor(randomFrame / COLS);
      instanceUVs[i * 2 + 0] = c / COLS;
      instanceUVs[i * 2 + 1] = 1.0 - (r + 1) / ROWS;
    }
    // Attach to the shared geometry so both A & B see it
    this.fireGeo.setAttribute('instanceUV', new THREE.InstancedBufferAttribute(instanceUVs, 2));

    // Hide all instances initially
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < maxInstances; i++) {
      this.groundFiresA.setMatrixAt(i, zero);
      this.groundFiresB.setMatrixAt(i, zero);
    }
    this.groundFiresA.instanceMatrix.needsUpdate = true;
    this.groundFiresB.instanceMatrix.needsUpdate = true;

    // Add to scene
    this.sceneEl.object3D.add(this.groundFiresA);
    this.sceneEl.object3D.add(this.groundFiresB);

    // CODE FOR MINIMAP MARKERS
    const maxMarkers = 100000; // Max simultaneous markers
    this._tetraGeoUnit = new THREE.TetrahedronGeometry(1, 0);
    this._zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);

    // Yellow instancer
    this._tetraMatYellow = new THREE.MeshBasicMaterial({
        color: 0xffd700, transparent: true, depthTest: false, depthWrite: false
    });
    this.yellowMarkers = new THREE.InstancedMesh(this._tetraGeoUnit, this._tetraMatYellow, maxMarkers);
    
    // Orange instancer
    this._tetraMatOrange = new THREE.MeshBasicMaterial({
        color: 0xff4400, transparent: true, depthTest: false, depthWrite: false
    });
    this.orangeMarkers = new THREE.InstancedMesh(this._tetraGeoUnit, this._tetraMatOrange, maxMarkers);

    // Configure both instancers
    [this.yellowMarkers, this.orangeMarkers].forEach(instancer => {
        instancer.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        instancer.layers.set(7); // Make sure they are on the minimap layer
        instancer.renderOrder = 9999;
        instancer.frustumCulled = false;
        this.sceneEl.object3D.add(instancer);
        
        // Hide all instances initially
        for (let i = 0; i < maxMarkers; i++) {
            instancer.setMatrixAt(i, this._zeroMatrix);
        }
    });

    // For managing available instance slots
    this.nextMarkerIndex = 0;
    this.availableMarkerIndices = [];

    //tree fires
    const maxTreeFires = 7000; // Set a reasonable max
    this.treeFireMaterial = createTreeFireMaterial(); // Use the function from Step 1
    this.treeFires = new THREE.InstancedMesh(
        new THREE.PlaneGeometry(1, 1), 
        this.treeFireMaterial, 
        maxTreeFires
    );
    this.treeFires.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.treeFires.frustumCulled = false;

    // Create a buffer attribute for the random start times
    const startTimes = new Float32Array(maxTreeFires);
    for (let i = 0; i < maxTreeFires; i++) {
        startTimes[i] = Math.random() * 1000; // Random offset
    }
    this.treeFires.geometry.setAttribute('aStartTime', new THREE.InstancedBufferAttribute(startTimes, 1));
    
    // Hide all instances initially
    const zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < maxTreeFires; i++) {
        this.treeFires.setMatrixAt(i, zeroMatrix);
    }

    this.sceneEl.object3D.add(this.treeFires);

    // Pool for managing available instance indices
    this.nextTreeFireIndex = 0;
    this.availableTreeFireIndices = [];

      console.log('[fire-manager] All fire resources are loaded and ready.');
      this.el.emit('fire-resources-ready');
    });
  },

  toggleFire: function(treeData) {
    if (this.activeFires.has(treeData.id)) {
      this.extinguishTree(treeData);
    } else {
      this.igniteTree(treeData);
    }
  },

  getReplayInfo () {

  if (!this.fireLogsComp || !this.fireLogsComp.simulationReady) return null;
  return { simTime: this.fireLogsComp.simulationTime, speed: this.fireLogsComp.data.speed || 1 };
  },


_initDurationsFor(burnable) {
  //minimum lifetime for a fire
  const MINIMUM_BURN_TIME = 0; 

  if (burnable.type === 'tree') {
    let burnTime = burnable.burnTime;

    // VALIDATION STEP
    if (burnTime != null && burnTime < MINIMUM_BURN_TIME) {
      console.log(`Clamping to ${MINIMUM_BURN_TIME}s.`);
      burnTime = MINIMUM_BURN_TIME; 
    }

    if (burnTime != null) {
      const t = burnTime;
      burnable._tStage1     = t / 4;
      burnable._tStage2     = t / 2;
      burnable._tExtinguish = t;
    } else {
      // defaults
      burnable._tStage1     = this.TREE_STAGE1_DURATION;
      burnable._tStage2     = this.TREE_STAGE2_DURATION;
      burnable._tExtinguish = this.TREE_EXTINGUISH_DURATION;
    }
  } else if (burnable.type === 'squareFace') {
    let burnTime = burnable.burnTime;

    if (burnTime != null && burnTime < MINIMUM_BURN_TIME) {
        burnTime = MINIMUM_BURN_TIME;
    }

    burnable._tExtinguish = (burnTime != null)
      ? burnTime
      : this.GROUND_EXTINGUISH_DURATION;
    burnable._tStage1 = undefined;
    burnable._tStage2 = undefined;
  }
},

  igniteTree: function(treeData, duration = null,  sizeMult = null, p_burnt = null) {
    const replay = this.getReplayInfo() || { simTime: 0, speed: 1 };
    const burnable = {
      id: treeData.id,
      type: 'tree',
      pos: treeData.pos,
      isBurning: false,
      burnStage: treeData.burnStage,
      fireEntities: [],
      burnTimers: {},
      sourceObject: treeData,
      startSimTime: replay.simTime, // remember when it started;
      burnTime: (duration ?? null),
      sizeMultMap: sizeMult ? new Map(sizeMult) : null, // [[t, mult], ...]
      _lastSizeMult: 1,
      perc_burnt: p_burnt
    };
    this._initDurationsFor(burnable);
    this._prepareCharCurve(burnable);

    const b = burnable;
    b._absT1 = b._tStage1 != null ? b.startSimTime + b._tStage1 : null;
    b._absT2 = b._tStage2 != null ? b.startSimTime + b._tStage2 : null;
    b._absTx = b._tExtinguish != null ? b.startSimTime + b._tExtinguish : null;

    this._pushEvt(b._absT1, b.id, 't1');
    this._pushEvt(b._absT2, b.id, 't2');
    this._pushEvt(b._absTx, b.id, 'tx');

    this.ignite(burnable);
  },
  
  igniteSquareFace: function (squareFace, duration = null, sizeMult = null) {
    // Already burning or finished?
    if (!squareFace || squareFace.burnStage >= 3 || this.activeFires.has(squareFace.id)) return;
    const replay = this.getReplayInfo() || { simTime: 0, speed: 1 };

    const burnable = {
      id: squareFace.id,
      type: 'squareFace',
      pos: squareFace.pos,
      isBurning: false,
      burnStage: squareFace.burnStage || 0,
      fireEntities: [],       // not used for instanced ground fires
      burnTimers: {},
      sourceObject: squareFace,
      startSimTime: replay.simTime, // remember when it started
      burnTime: (duration ?? null),
      sizeMultMap: sizeMult ? new Map(sizeMult) : null, // [[t, mult], ...]
      _lastSizeMult: 1 
    };

    this._initDurationsFor(burnable);

    const b = burnable;
    b._absT1 = b._tStage1 != null ? b.startSimTime + b._tStage1 : null;
    b._absT2 = b._tStage2 != null ? b.startSimTime + b._tStage2 : null;
    b._absTx = b._tExtinguish != null ? b.startSimTime + b._tExtinguish : null;

    this._pushEvt(b._absT1, b.id, 't1');
    this._pushEvt(b._absT2, b.id, 't2');
    this._pushEvt(b._absTx, b.id, 'tx');

    // Safety: need instancers ready
    if (!this.groundFiresA || !this.groundFiresB) {
      console.warn('[fire-manager] groundFires instancers not ready.');
      return;
    }

    burnable.isBurning = true;
    this.activeFires.set(burnable.id, burnable);

    // Ground fire dimensions
    const h = 1.5;
    const cd = 1.5;
    const firePosY = burnable.pos[1] + h / 2;

    // Allocate an instance index
    const instanceId = this.nextInstanceIndex++;
    if (instanceId >= this.groundFiresA.count) {
      console.warn('[fire-manager] Exceeded max ground fire instances.');
      this.activeFires.delete(burnable.id);
      return;
    }
    burnable.instanceIdA = instanceId;
    burnable.instanceIdB = instanceId;

    // Place two crossed quads at the square center
    const position = new THREE.Vector3(burnable.pos[0], firePosY, burnable.pos[2]);
    const scale    = new THREE.Vector3(cd, h, cd);
    const baseYaw  = Math.random() * Math.PI;

    const mA = new THREE.Matrix4();
    mA.compose(position, new THREE.Quaternion().setFromEuler(new THREE.Euler(0, baseYaw, 0)), scale);
    this.groundFiresA.setMatrixAt(instanceId, mA);

    const mB = new THREE.Matrix4();
    mB.compose(position, new THREE.Quaternion().setFromEuler(new THREE.Euler(0, baseYaw + Math.PI * 0.5, 0)), scale);
    this.groundFiresB.setMatrixAt(instanceId, mB);

    // baseline for per-ground scaling
    burnable._baseYaw   = baseYaw;
    burnable._baseScale = new THREE.Vector3(cd, h, cd);
    burnable._firePos   = position.clone();
    burnable._lastSizeMult = 1;

    this.groundFiresA.instanceMatrix.needsUpdate = true;
    this.groundFiresB.instanceMatrix.needsUpdate = true;

    this.addMinimapTetra(burnable);

    // Stage 0 spread trigger (ignite neighbors in this square after a short delay)
    const planeEl = document.querySelector('#segmented-plane');
    const this_sf = planeEl?.squareFaces?.[Math.floor(burnable.pos[2])] ?.[Math.floor(burnable.pos[0])];
    if (this_sf) this.stage0Burn(burnable, this_sf);

  },

  ignite: function (burnable) {
    if (this.activeFires.has(burnable.id) || burnable.burnStage >= 3) return;

    burnable.isBurning = true;
    this.activeFires.set(burnable.id, burnable);

    const pos = burnable.pos;

    if (burnable.type === 'tree') {
      
      if (burnable.sourceObject.hiddenBy !== null) return; //skip hidden trees

      let instanceId;
      if (this.availableTreeFireIndices.length > 0) {
          instanceId = this.availableTreeFireIndices.pop();
      } else {
          instanceId = this.nextTreeFireIndex++;
      }

      burnable.fireInstanceId = instanceId; // Store for extinguishing

      const tree = burnable.sourceObject;
      const h = tree.height * 1.5;
      const cd = tree.crownDiameter * 2;
      const firePosY = burnable.pos[1] + (h / 2) - 0.15 * h;

      // baseline for per-tree scaling
      burnable._baseScale = new THREE.Vector3(cd, h, cd);
      burnable._firePos   = new THREE.Vector3(burnable.pos[0], firePosY, burnable.pos[2]);
      burnable._lastSizeMult = 1;
      
      const matrix = new THREE.Matrix4();
      matrix.compose(
          new THREE.Vector3(burnable.pos[0], firePosY, burnable.pos[2]),
          new THREE.Quaternion(), // Rotation is handled by the shader
          new THREE.Vector3(cd, h, cd)
      );
      
      this.treeFires.setMatrixAt(instanceId, matrix);
      this.treeFires.instanceMatrix.needsUpdate = true;

      this.addMinimapTetra(burnable);

      // Stage 0 spread for the tree's square
      const planeEl = document.querySelector('#segmented-plane');
      const this_sf = planeEl.squareFaces[Math.floor(pos[2])]?.[Math.floor(pos[0])];
      if (this_sf) this.stage0Burn(burnable, this_sf);

    } else {
      this.igniteSquareFace(burnable.sourceObject);
      return; 
    }
  },

  _applyFlameScale(burnable, mult) {
    if (!Number.isFinite(mult)) mult = 1;
    if (!burnable._baseScale || !burnable._firePos) return;

    // Cap final flame height
    const MAX_HEIGHT = 50;
    let effMult = mult;
    const h = burnable._baseScale.y * effMult;
    if (h > MAX_HEIGHT) effMult *= (MAX_HEIGHT / h);

    const s = new THREE.Vector3(
      burnable._baseScale.x * effMult,
      burnable._baseScale.y * effMult,
      burnable._baseScale.z * effMult
    );

    if (burnable.type === 'tree') {
      if (burnable.fireInstanceId === undefined || !this.treeFires) return;
      const m = new THREE.Matrix4();
      m.compose(burnable._firePos, new THREE.Quaternion(), s);
      this.treeFires.setMatrixAt(burnable.fireInstanceId, m);
      this.treeFires.instanceMatrix.needsUpdate = true;
      burnable._lastSizeMult = effMult;
      return;
    }

    if (burnable.type === 'squareFace') {
      if (burnable.instanceIdA === undefined || burnable.instanceIdB === undefined) return;
      if (!this.groundFiresA || !this.groundFiresB) return;

      const qA = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, burnable._baseYaw || 0, 0));
      const qB = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, (burnable._baseYaw || 0) + Math.PI * 0.5, 0));

      const mA = new THREE.Matrix4(); mA.compose(burnable._firePos, qA, s);
      const mB = new THREE.Matrix4(); mB.compose(burnable._firePos, qB, s);

      this.groundFiresA.setMatrixAt(burnable.instanceIdA, mA);
      this.groundFiresB.setMatrixAt(burnable.instanceIdB, mB);
      this.groundFiresA.instanceMatrix.needsUpdate = true;
      this.groundFiresB.instanceMatrix.needsUpdate = true;
      burnable._lastSizeMult = effMult;
    }
  },

  addMinimapTetra(burnable) {
    if (!burnable || (burnable.type !== 'tree' && burnable.type !== 'squareFace')) return;
    if (burnable.minimapInstanceId !== undefined) return; // Already has a marker

    let instanceId;
    if (this.availableMarkerIndices.length > 0) {
        instanceId = this.availableMarkerIndices.pop();
    } else {
        instanceId = this.nextMarkerIndex++;
    }

    // Check if we've exceeded the max number of instances
    if (instanceId >= this.yellowMarkers.count) {
        console.warn("Exceeded max minimap marker instances.");
        this.availableMarkerIndices.push(instanceId);
        return;
    }
    
    burnable.minimapInstanceId = instanceId;

 
    const matrix = new THREE.Matrix4();
    const pos = burnable.pos || [0, 0, 0];
    const width = 0.85;
    const height = 1.25;
    let y = pos[1];
    
    if (burnable.type === 'tree') {
        const h = (burnable.sourceObject && burnable.sourceObject.height) || 2;
        y = pos[1] + h + 0.5;
    } else {
        y = pos[1] + 1.0;
    }
    
    matrix.compose(
        new THREE.Vector3(pos[0], y, pos[2]),
        new THREE.Quaternion(), // No rotation
        new THREE.Vector3(width, height, width)
    );

    const useYellow = Math.random() < 0.75;
    if (useYellow) {
        this.yellowMarkers.setMatrixAt(instanceId, matrix);
        this.orangeMarkers.setMatrixAt(instanceId, this._zeroMatrix); // Hide in other
    } else {
        this.orangeMarkers.setMatrixAt(instanceId, matrix);
        this.yellowMarkers.setMatrixAt(instanceId, this._zeroMatrix); // Hide in other
    }


    this.yellowMarkers.instanceMatrix.needsUpdate = true;
    this.orangeMarkers.instanceMatrix.needsUpdate = true;
  },

  _prepareCharCurve: function (burnable) {
    const P = burnable?.perc_burnt;
    // Fallback: missing / not array / too short / any zero -> keep linear
    if (!Array.isArray(P) || P.length < 2) return;
    for (let k = 0; k < P.length; k++) {
      if (!Number.isFinite(P[k]) || P[k] === 0) return;
    }
    const tx = (burnable._tExtinguish ?? this.TREE_EXTINGUISH_DURATION) || 1;
    const t2 = (burnable._tStage2     ?? this.TREE_STAGE2_DURATION)     || tx;

    const N  = P.length - 1;
    const frac = Math.max(0, Math.min(1, t2 / Math.max(1e-6, tx)));
    const i2 = Math.max(1, Math.min(N, Math.round(frac * N)));

    const P0    = P[0];
    const Pend2 = Math.max(1e-6, P[i2] - P0);

    // Pre-normalize shape up to stage-2 end into [0..1]
    const S = new Float32Array(i2 + 1);
    for (let i = 0; i <= i2; i++) {
      let s = (P[i] - P0) / Pend2;
      if (!Number.isFinite(s)) s = 0;
      S[i] = Math.max(0, Math.min(1, s));
    }

    burnable._charCurve = {
      S,            // normalized shape samples 0..i2
      i2,           // last usable index
      t0: burnable.startSimTime,
      t2            // duration of charring window
    };
  },

  //Charring functions
  _startChar(burnable) { this._charSet.add(burnable); },
  _stopChar(burnable)  { this._charSet.delete(burnable); },
  _updateChar: function (r) {
    if (this._simTimePrev == null) this._simTimePrev = r.simTime;
    let dSim = r.simTime - this._simTimePrev;
    this._simTimePrev = r.simTime;

    const tt = this.treeTerrainComp || this.el.components['tree-terrain'];

    this._charSet.forEach((b) => {
      const td = b.sourceObject;
      const bucket = tt.bucketMeshes.get(td.bucketKey);
      const i = td.instanceIndex;

      const charB = bucket?.branchesIM?.geometry?.getAttribute('aChar');
      const charL = bucket?.leavesIM?.geometry?.getAttribute('aChar');
      if (!charB && !charL) return;

      const cur = Math.max(
        charB ? (charB.getX(i) ?? 0) : 0,
        charL ? (charL.getX(i) ?? 0) : 0
      );

      let next;

      // --- Curved using perc_burnt (if prepared), else linear fallback ---
      const cc = b._charCurve;
      if (cc && cc.S && cc.i2 > 0 && cc.t2 > 0) {
        // progress through charring window (0..1)
        const u = Math.max(0, Math.min(1, (r.simTime - cc.t0) / cc.t2));

        // sample pre-normalized shape with linear interpolation
        const x  = u * cc.i2;
        const ii = Math.floor(x);
        const f  = x - ii;
        const s0 = cc.S[ii];
        const s1 = cc.S[Math.min(ii + 1, cc.i2)];
        const shape = s0 + (s1 - s0) * f; // 0..1

        const targetChar = this.CHAR_TARGET * shape;
        // monotonic + cap
        next = Math.min(this.CHAR_TARGET, Math.max(cur, targetChar));
      } else {
        // Linear fallback (your original behavior)
        const stageTime = (b.burnTime != null
          ? (b._tStage2 ?? this.TREE_STAGE2_DURATION)
          : this.TREE_STAGE1_DURATION);
        const rate = this.CHAR_TARGET / Math.max(1e-6, stageTime);
        const add  = rate * dSim;
        next = Math.min(this.CHAR_TARGET, cur + add);
      }

      // write back
      setChar(charB, i, next);
      setChar(charL, i, next);
    });
  },

  stage0Burn: function(burnable, squareFace) {
    if (!this.activeFires.has(burnable.id)) return;

    if(burnable.type === 'tree') this._startChar(burnable);

    burnable.burnStage = 0;
    this._setTimer(() => {
      if (!this.activeFires.has(burnable.id)) return; // guard if reset happened
      if (squareFace && !squareFace.onFire) {
        squareFace.trees.forEach(t => this.igniteTree(t));
        squareFace.onFire = true;
      }
      if (burnable.burnTimers) delete burnable.burnTimers.stage0;
    }, 1000, burnable, 'stage0');
  },

  stage1Burn: function (burnable) {
    if (!this.activeFires.has(burnable.id)) return;
    burnable.burnStage = 1;

    if (burnable.type !== 'tree') return;
    // Does absolutely nothing. Haven't deleted it because I value my sanity :)
    
  },

  stage2Burn: function (burnable) {
    if (!this.activeFires.has(burnable.id)) return;
    burnable.burnStage = 2;
    if (burnable.type !== 'tree') return;
    this._stopChar(burnable);

    const td = burnable.sourceObject;
    const tt = this.treeTerrainComp;
    const bucket = tt?.bucketMeshes?.get(td.bucketKey);
    if (!bucket) return;

    const i = td.instanceIndex;
    const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
    bucket.leavesIM.setMatrixAt(i, ZERO);
    bucket.leavesIM.instanceMatrix.needsUpdate = true;
  },

  extinguish: function (burnable, isFullyBurnt = false) {
    if (!burnable || !this.activeFires.has(burnable.id)) {
      console.log(`Error extinguishing ${burnable.id}.`);
      return;
    }

    // stop timers
    Object.values(burnable.burnTimers || {}).forEach(clearTimeout);
    burnable.burnTimers = {};

    if (burnable.type === 'tree') {
      // Hide/remove the flame instance if present
      if (burnable.fireInstanceId !== undefined) {
        const zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);
        this.treeFires.setMatrixAt(burnable.fireInstanceId, zeroMatrix);
        this.treeFires.instanceMatrix.needsUpdate = true;
        this.availableTreeFireIndices.push(burnable.fireInstanceId);
        burnable.fireInstanceId = undefined;
      }

      this._stopChar(burnable); // stop charring

      const td = burnable.sourceObject;
      const stage = burnable.burnStage;
      const tt = this.treeTerrainComp;
      const bucket = tt?.bucketMeshes?.get(td?.bucketKey);
      const i = td?.instanceIndex;

      if (bucket && i != null) {
        const resetChar = () => {
          if (bucket.aCharBranches) { bucket.aCharBranches.setX(i, 0); bucket.aCharBranches.needsUpdate = true; }
          if (bucket.aCharLeaves)   { bucket.aCharLeaves.setX(i, 0);   bucket.aCharLeaves.needsUpdate = true; }
        };
        const restoreLeaves = () => {
          const M = new THREE.Matrix4();
          M.compose(
            new THREE.Vector3(td.pos[0], td.pos[1], td.pos[2]),
            new THREE.Quaternion(),
            new THREE.Vector3(1, 1, 1)
          );
          bucket.leavesIM.setMatrixAt(i, M);
          bucket.leavesIM.instanceMatrix.needsUpdate = true;
        };

        if (isFullyBurnt) {
          // Do not restore visuals on auto-extinguish. Keep current char and leaf state.
          // Optional: ensure leaves stay hidden if we already reached stage 2.
          if (stage >= 2 && bucket.leavesIM) {
            const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
            bucket.leavesIM.setMatrixAt(i, ZERO);
            bucket.leavesIM.instanceMatrix.needsUpdate = true;
          }
          burnable.burnStage = 3;
          if (td) td.burnStage = 3;              // persist to source
        } else {
          // Manual reset path: fully restore visuals
          restoreLeaves();
          resetChar();
          burnable.burnStage = -1;
          if (td) td.burnStage = -1;             // persist to source
        }
      } else {
        // No bucket info available, still persist end state
        burnable.burnStage = isFullyBurnt ? 3 : -1;
        if (td) td.burnStage = isFullyBurnt ? 3 : -1; // persist to source
      }
    }
    else {
      // squareFace: hide BOTH instanced quads
      const zero = new THREE.Matrix4().makeScale(0, 0, 0);

      if (this.groundFiresA && burnable.instanceIdA !== undefined) {
        this.groundFiresA.setMatrixAt(burnable.instanceIdA, zero);
        this.groundFiresA.instanceMatrix.needsUpdate = true;
      }
      if (this.groundFiresB && burnable.instanceIdB !== undefined) {
        this.groundFiresB.setMatrixAt(burnable.instanceIdB, zero);
        this.groundFiresB.instanceMatrix.needsUpdate = true;
      }

      burnable.isBurning = false;
      burnable.burnStage = isFullyBurnt ? 3 : -1;

      const sf = burnable.sourceObject;
      if (sf) {
        sf.burnStage = isFullyBurnt ? 3 : -1; // persist to source
        sf.onFire = false;                    // good hygiene
      }
    }

    if (burnable.minimapInstanceId !== undefined) {
      const instanceId = burnable.minimapInstanceId;

      // Hide the marker by setting its matrix to a zero scale
      this.yellowMarkers.setMatrixAt(instanceId, this._zeroMatrix);
      this.orangeMarkers.setMatrixAt(instanceId, this._zeroMatrix);
      this.yellowMarkers.instanceMatrix.needsUpdate = true;
      this.orangeMarkers.instanceMatrix.needsUpdate = true;

      // Make the index available for reuse
      this.availableMarkerIndices.push(instanceId);

      // Clear the reference
      burnable.minimapInstanceId = undefined;
    }

    this.activeFires.delete(burnable.id);
  },
  
  _pushEvt(time, id, kind){
    if (time == null) return;
    const h = this._evtQ || (this._evtQ = []);
    h.push({time, id, kind});
    let i = h.length - 1;
    while (i > 0) { const p = (i-1)>>1; if (h[p].time <= h[i].time) break; [h[p],h[i]]=[h[i],h[p]]; i=p; }
  },
  _peekEvt(){ const h=this._evtQ; return h && h[0]; },
  _popEvt(){
    const h=this._evtQ; if (!h || !h.length) return null;
    const top=h[0], last=h.pop(); if (!h.length) return top;
    h[0]=last; let i=0, n=h.length;
    for(;;){ let l=i*2+1, r=l+1, s=i;
      if (l<n && h[l].time < h[s].time) s=l;
      if (r<n && h[r].time < h[s].time) s=r;
      if (s===i) break; [h[i],h[s]]=[h[s],h[i]]; i=s;
    }
    return top;
  },

  extinguishAllFires: function (opts = {}) {
    const {
      hardResetAllocators = true,
      zeroAllInstancers = true,
      resetSquareFlags = true,
      pauseReplay = true,        // make true so upstream cannot re-ignite
      deepPlaneRestore = true    // new option
    } = opts;

    if (pauseReplay) {
      if (this.fireLogsComp) {
        if (typeof this.fireLogsComp.pause === 'function') this.fireLogsComp.pause();
        else if (typeof this.fireLogsComp.pauseSimulation === 'function') this.fireLogsComp.pauseSimulation();
      }
    }

    // Stop any pending spreads
    this._clearAllTimers();

    //reset charring
    this._charSet.clear();
    this._simTimePrev = null;

    // Restore anything still tracked as active
    this.activeFires.forEach(b => this.extinguish(b, false));
    this.activeFires.clear();

    // Zero instancers and reset allocators, same as your code
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    if (this.groundFiresA && this.groundFiresB && zeroAllInstancers) {
      for (let i = 0; i < this.groundFiresA.count; i++) {
        this.groundFiresA.setMatrixAt(i, zero);
        this.groundFiresB.setMatrixAt(i, zero);
      }
      this.groundFiresA.instanceMatrix.needsUpdate = true;
      this.groundFiresB.instanceMatrix.needsUpdate = true;
    }
    if (this.treeFires && zeroAllInstancers) {
      for (let i = 0; i < this.treeFires.count; i++) this.treeFires.setMatrixAt(i, zero);
      this.treeFires.instanceMatrix.needsUpdate = true;
    }
    if (this.yellowMarkers && this.orangeMarkers && zeroAllInstancers) {
      for (let i = 0; i < this.yellowMarkers.count; i++) {
        this.yellowMarkers.setMatrixAt(i, zero);
        this.orangeMarkers.setMatrixAt(i, zero);
      }
      this.yellowMarkers.instanceMatrix.needsUpdate = true;
      this.orangeMarkers.instanceMatrix.needsUpdate = true;
    }

    if (hardResetAllocators) {
      this.nextInstanceIndex = 0;

      this.nextTreeFireIndex = 0;
      this.availableTreeFireIndices = [];

      this.nextMarkerIndex = 0;
      this.availableMarkerIndices = [];
    }

    // Sweep the plane and restore every tree.
    // GOOD SANITY CHECK TRUST ME I WAS GOING CRAZY 
    // BEFORE ADDING THIS. FOR SOME REASON THERES ALWAYS SOME 
    // ANNOYING TREE THAT IS STILL ON FIRE. THE CODE BELOW IS
    // LORD AND SAVIOUR.
    if (deepPlaneRestore) {
      const planeEl = document.querySelector('#segmented-plane');
      const grid = planeEl && planeEl.squareFaces;
      const tt = this.treeTerrainComp;

      if (Array.isArray(grid) && tt && tt.bucketMeshes) {
        const ZERO_CHAR = 0;
        const makeM = (td) => {
          const m = new THREE.Matrix4();
          m.compose(
            new THREE.Vector3(td.pos[0], td.pos[1], td.pos[2]),
            new THREE.Quaternion(),
            new THREE.Vector3(1, 1, 1)
          );
          return m;
        };

        for (let z = 0; z < grid.length; z++) {
          const row = grid[z];
          if (!Array.isArray(row)) continue;

          for (let x = 0; x < row.length; x++) {
            const sf = row[x];
            if (!sf) continue;

            if (resetSquareFlags) {
              sf.onFire = false;
              sf.burnStage = -1;
            }

            if (!Array.isArray(sf.trees)) continue;

            for (const td of sf.trees) {
              if (!td) continue;

              // If actively burning, use full extinguish to also clean up flame/markers/etc.
              const b = this.activeFires.get(td.id);
              if (b) {
                this.extinguish(b, false);
                continue;
              }

              // Lightweight visual restore for non-active trees (instanced pipeline)
              const bucket = tt.bucketMeshes.get(td.bucketKey);
              const i = td.instanceIndex;
              if (!bucket || i == null) { td.burnStage = -1; continue; }

              // reset char per-instance
              if (bucket.aCharBranches && i < bucket.aCharBranches.count) {
                bucket.aCharBranches.setX(i, ZERO_CHAR);
                bucket.aCharBranches.needsUpdate = true;
              }
              if (bucket.aCharLeaves && i < bucket.aCharLeaves.count) {
                bucket.aCharLeaves.setX(i, ZERO_CHAR);
                bucket.aCharLeaves.needsUpdate = true;
              }

              // ensure leaves instance is un-shrunk (stage2/3 recovery)
              if (bucket.leavesIM) {
                const M = makeM(td);
                bucket.leavesIM.setMatrixAt(i, M);
                bucket.leavesIM.instanceMatrix.needsUpdate = true;
              }

              td.burnStage = -1;
            }
          }
        }
      }
    }

  },
});

/**
 * Component: fire-from-logs
 *
 * Purpose:
 *   Replays ignition events from a timestamped log into the scene, advancing simulated time
 *   at a configurable rate and delegating visual effects to the 'fire-manager' component.
 *
 * Schema:
 *   - src {string}        Filename under '/data/fire/' to fetch and parse. Each valid data line begins
 *                         with a numeric timestamp followed by coordinate pairs.
 *   - speed {number}      Playback rate multiplier for simulation time (1 = real time).
 *   - resolution {number} Multiplier applied to log coordinates before indexing the grid.
 *
 * Preconditions:
 *   - Runs inside an initialized A-Frame scene (this.el.sceneEl exists).
 *   - The hosting entity will emit 'all-trees-loaded' after this component’s init (triggers log loading).
 *   - An element '#segmented-plane' exists and exposes a 2D array 'squareFaces' addressable as [y][x].
 *   - The same entity has a 'fire-manager' component exposing igniteTree(...) and igniteSquareFace(...).
 *   - The log file is reachable at '/data/fire/' + src (CORS-permitted) and lines parse to a numeric
 *     timestamp followed by coordinate pairs.
 *   - Browser provides fetch and requestAnimationFrame.
 *   - A DOM element with id 'pause-resume-button' exists (invoked when replay auto-pauses at end).
 */
AFRAME.registerComponent('fire-from-logs', {
  schema: {
    speed: {type: 'number', default: 1},
    resolution: {type: 'number', default: 1}
  },

  init () {
    this.treesReady = false;
    this.simulationReady = false;
    this.isPlaying = false;
    this.animationFrameId = null;

    const v = vizConfig;
    const fireDir = `/data/${v.scenario}_data/fire/`;
    let filename;
    if (v.fidelity === "low"){
      filename = `fire_logs_low`;
    } else {
      filename = `fire_logs_high`;
    }
    
    this.fileURL = fireDir + filename;

    this.el.addEventListener('all-trees-loaded', () => {
      this.treesReady = true;
      console.log('[fire-from-logs] Ready to load fire log.');
      if (v.fidelity === "high" || v.fidelity === "med") this.loadFile2(true);
      else if (v.fidelity === "low") this.loadFile();
    });
  },

  loadFile () {
    const url  = this.fileURL;
    console.log('[fire-from-logs] Loading fire log file:', url);
    const scene = this.el.sceneEl;
    const res = this.data.resolution;
    fetch(url)
      .then(r => r.text())
      .then(txt => {
        const burnMap = new Map();
        txt.split(/\r?\n/).forEach((line, index) => {
          line = line.trim();
          if (!line) return;
          const nums = line.split(/\s+/).map(Number);
          
          // Use your original method for getting the timestamp
          const t = nums[0];

          // But add a check to find and skip any non-numeric header rows
          if (isNaN(t)) {
            console.warn(`[fire-from-logs] Warning: Found non-numeric timestamp on line ${index + 1}. Assuming header and skipping.`);
            return;
          }

          if (t !== undefined) this.END_TIME = t;
          const coords = [];
          for (let i = 1; i < nums.length; i += 2) {
            const x = nums[i] * res, y = nums[i + 1] * res;
            if (!isNaN(x) && !isNaN(y)) coords.push({ x, y, d: null });
          }
          if (coords.length) burnMap.set(t, coords);
        });
        
        this.burnMap = burnMap;
        this.simulationReady = true;
        this.setupReplay();
        this.el.emit('firelogs-ready', { comp: this });
      })
      .catch(err => console.error('[fire-from-logs] Failed to load log file:', err));
  },

async loadFile2(flip = false) {
  const url  = this.fileURL;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to fetch ${url}: ${res.status} ${res.statusText}`);
  const text = await res.text();
  const planeH = 343;

  function cin(str, delim = " ") {
    const idx = str.indexOf(delim);
    if (idx === -1) return [str, ""];
    const token = str.slice(0, idx);
    let remainder = str.slice(idx + delim.length);
    // remove leading spaces from remainder
    let i = 0;
    while (i < remainder.length && remainder[i] === ' ') i++;
    remainder = remainder.slice(i);
    return [token, remainder];
  }

  const burnMap = new Map();

  const lines = text.split(/\r?\n/);
  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    let line = lines[lineIdx].trim();
    const coords = []; // moved inside per line

    let Str; [Str, line] = cin(line);
    const t = Number(Str);

    [Str, line] = cin(line);
    const n = Number(Str);

    for (let i = 0; i < n; ++i) {
      [Str, line] = cin(line);
      const x = Number(Str);

      [Str, line] = cin(line);
      let y = Number(Str);
      if(flip) y = 343 - y;

      [Str, line] = cin(line);
      const d1 = Number(Str);

      [Str, line] = cin(line);

      let tok;
      if (Str.includes('[')) {
        tok = Str;
      } else {
        [tok, line] = cin(line);
      }

      let arr1 = [];
      let chunk = tok;
      let li = chunk.indexOf('[');
      if (li !== -1) chunk = chunk.slice(li + 1);

      for (;;) {
        let ri = chunk.indexOf(']');
        if (ri !== -1) {
          let before = chunk.slice(0, ri);
          if (before) {
            let parts = before.split(' ');
            for (let i = 0; i < parts.length; i++) if (parts[i]) arr1.push(Number(parts[i]));
          }
          break;
        } else {
          if (chunk) {
            let parts = chunk.split(' ');
            for (let i = 0; i < parts.length; i++) if (parts[i]) arr1.push(Number(parts[i]));
          }
          [chunk, line] = cin(line);
        }
      }

      [tok, line] = cin(line);
      let arr2 = [];
      chunk = tok;
      li = chunk.indexOf('[');
      if (li !== -1) chunk = chunk.slice(li + 1);

      for (;;) {
        const ri = chunk.indexOf(']');
        if (ri !== -1) {
          const before = chunk.slice(0, ri);
          if (before) {
            const parts = before.split(' ');
            for (let i = 0; i < parts.length; i++) if (parts[i]) arr2.push(Number(parts[i]));
          }
          break;
        } else {
          if (chunk) {
            const parts = chunk.split(' ');
            for (let i = 0; i < parts.length; i++) if (parts[i]) arr2.push(Number(parts[i]));
          }
          [chunk, line] = cin(line);
        }
      }
      coords.push({ x, y, d: d1, size_mult: arr2, perc_burnt: arr1 }); // push per coord
    }

    burnMap.set(t, coords);
  }
  this.burnMap = burnMap;

  this.simulationReady = true;
  this.setupReplay();
  this.el.emit('firelogs-ready', { comp: this });
},
  
setupReplay () {
    this.planeEl = document.querySelector('#segmented-plane');
    this.fireManager = this.el.components['fire-manager'];

    if (!this.burnMap || !this.planeEl || !this.fireManager) {
      console.error('[fire-from-logs] Prerequisites for replay are missing.'); 
      return;
    }
    this.plumeSys = this.el.sceneEl.systems['conformal-plume'];
    if (this.plumeSys) {
      this.plumeSys.useExternalClock(true);
      this.plumeSys.syncExternal(0, false); // paused at t=0
      this.plumeSys.resetClock(0);          // clear all plume slices
    }

    
    this.simulationTime = 0;
    this.lastProcessedTime = -1;
    this.lastTimestamp = 0;
    this.isPlaying = false; // Start paused

    this.gameLoop = (currentTimestamp) => {
      requestAnimationFrame(this.gameLoop);
      
      if (this.isPlaying) {

        if (!this.lastTimestamp) this.lastTimestamp = currentTimestamp;
        const dt = (currentTimestamp - this.lastTimestamp) / 1000;
        this.simulationTime += dt * this.data.speed;
        const timeToProcess = Math.floor(this.simulationTime);
        if (this.plumeSys) this.plumeSys.syncExternal(this.simulationTime, this.isPlaying);
        if (timeToProcess > this.lastProcessedTime) {
        for (let t = this.lastProcessedTime + 1; t <= timeToProcess; t++) {
          const coords = this.burnMap.get(t);
          if (!coords) continue;

          coords.forEach((coord) => {
            const x = coord.x;
            const y = coord.y;
            const square = this.planeEl.squareFaces[y]?.[x];
            if (!square) return;

            const duration = Number.isFinite(coord.d) ? coord.d : null;

            // Build relative pairs: [[0, m0], [1, m1], ...] if it's a flat list of multipliers
            let s_mult = coord.size_mult ?? null;
            if (Array.isArray(s_mult) && !Array.isArray(s_mult[0])) {
              const pairs = [];
              for (let i = 0; i < s_mult.length; i++) {
                const m = Number(s_mult[i]);
                if (Number.isFinite(m)) pairs.push([i, m]); // i is seconds since ignition
              }
              s_mult = pairs.length ? pairs : null;
            }

            let p_burnt = coord.perc_burnt ?? null;
            if (square.trees.length > 0) {
              square.trees.forEach(treeData =>
                this.fireManager.igniteTree(treeData, duration, s_mult, p_burnt)
              );
            } else {
              this.fireManager.igniteSquareFace(square, duration, s_mult);
            }
          });
        }
          this.lastProcessedTime = timeToProcess;
        }
      }
      
      this.lastTimestamp = currentTimestamp;
      
      if (this.simulationTime > this.END_TIME) {
        if (this.isPlaying) {
            console.log('[fire-from-logs] Replay finished.');
            document.getElementById('reset-button').click(); //RESETS the simulation
        }
        return;
      }
      if (this.plumeSys) this.plumeSys.syncExternal(this.simulationTime, this.isPlaying);
    };
    
    requestAnimationFrame(this.gameLoop);
    console.log('[fire-from-logs] Replay is ready. Press "Start Fire" to begin.');
    this.el.emit('init-controls');
  },

  play() {
    if (!this.simulationReady || this.isPlaying) return;
    this.isPlaying = true;
    console.log('[fire-from-logs] Simulation Started / Resumed.');
    this.lastTimestamp = 0;
    treeVisibilityToggle(false);
    this.plumeSys?.syncExternal(this.simulationTime, true);
  },

  togglePause() {
    if (!this.simulationReady) return this.isPlaying;
    this.isPlaying = !this.isPlaying;
    if (this.isPlaying) {
      this.lastTimestamp = 0; // Reset timestamp to prevent time jump on resume
      this.plumeSys?.syncExternal(this.simulationTime, this.isPlaying);
      console.log('[fire-from-logs] Simulation Resumed.');
    } else {
      console.log('[fire-from-logs] Simulation Paused.');
    }
    this.plumeSys?.syncExternal(this.simulationTime, this.isPlaying);
    return this.isPlaying;
  },

  resetSimulation() {
    this.isPlaying = false;
    this.simulationTime = 0;
    this.lastProcessedTime = -1;
    
    if (!this.fireManager) {
       this.fireManager = this.el.components['fire-manager'];
    }
    if (this.fireManager) {
      this.fireManager.extinguishAllFires();
    }
    if (this.plumeSys) {
      this.plumeSys.syncExternal(0, false);
      this.plumeSys.resetClock(0);
    }
    console.log('[fire-from-logs] Simulation Reset.');
  }
});

function treeVisibilityToggle(enabled) {
  const disabled = !enabled;

  const slider = document.querySelector('#tree-slider');
  if (slider) slider.disabled = disabled;

  document.querySelectorAll('#tree-filter input[type="checkbox"]').forEach(cb => {
    cb.disabled = disabled;
  });
}

/**
 * createTreeFireMaterial()
 *
 * Expects:
 * - Global THREE available.
 * - A DOM/asset element with id "#fireAtlas" whose .src points to a sprite atlas image.
 * - Atlas laid out in uCols × uRows tiles (defaults used here: 10 × 6).
 * - The consumer will use this with a THREE.InstancedMesh built from PlaneGeometry(1,1).
 * - The InstancedMesh geometry provides a per-instance float attribute 'aStartTime' in [0,1).
 * - Caller will advance animation by updating material.uniforms.uTime (milliseconds) each frame.
 *
 * Outputs:
 * - A THREE.ShaderMaterial configured to:
 *     • sample frames from the atlas via (uCols, uRows, uDuration) and 'aStartTime'
 *     • billboard in view space and size from instanceMatrix scale
 *     • render with additive blending, transparent=true, depthWrite=false, depthTest=true
 *     • use linear filtering, no mipmaps, clamp-to-edge; UVs computed per frame/tile
 */
function createTreeFireMaterial() {
  const fireAtlasEl = document.querySelector('#fireAtlas');
  const texture = new THREE.TextureLoader().load(fireAtlasEl.src);

  // Sprite-atlas sanity
  texture.flipY = false; // we handle Y in UVs below
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.generateMipmaps = false;
  texture.minFilter = THREE.LinearFilter; // or THREE.NearestFilter for pixel art
  texture.magFilter = THREE.LinearFilter;

  const material = new THREE.ShaderMaterial({
    uniforms: {
      uTime:      { value: 0 },      // ms
      uTexture:   { value: texture },
      uCols:      { value: 10.0 },   // atlas columns
      uRows:      { value: 6.0  },   // atlas rows
      uDuration:  { value: 1000.0 }, // ms per loop
    },
    vertexShader: `
      uniform float uTime;
      uniform float uCols;
      uniform float uRows;
      uniform float uDuration;

      attribute float aStartTime;      // per-instance random in [0,1)
      varying vec2 vUv;

      void main() {
        // 1) Frame selection, stable for any time sign
        float frameCount   = uCols * uRows;
        float progress     = fract(uTime / uDuration + aStartTime);
        float currentFrame = floor(progress * frameCount + 1e-6);

        // Correct row/col math
        float col = mod(currentFrame, uCols);
        float row = floor(currentFrame / uCols);

        // UV into the tile (origin at bottom-left since flipY=false)
        vec2 tileSize   = vec2(1.0 / uCols, 1.0 / uRows);
        vec2 tileOrigin = vec2(col, row) * tileSize;
        vUv = vec2(uv.x, 1.0 - uv.y) * tileSize + tileOrigin;

        // 2) View-space billboard using instance transform
        vec4 worldPos = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        vec4 viewPos  = modelViewMatrix * worldPos;

        // Use instance scale for sprite size
        vec3 scale = vec3(
          length(instanceMatrix[0].xyz),
          length(instanceMatrix[1].xyz),
          length(instanceMatrix[2].xyz)
        );
        viewPos.xyz += position * scale;

        gl_Position = projectionMatrix * viewPos;
      }
    `,
    fragmentShader: `
      uniform sampler2D uTexture;
      varying vec2 vUv;

      void main() {
        vec4 color = texture2D(uTexture, vUv);
        if (color.a < 0.05) discard;
        gl_FragColor = color;
      }
    `,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending
  });

  return material;
}
