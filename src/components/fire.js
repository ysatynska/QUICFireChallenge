AFRAME.registerComponent('fire-manager', {
  init: function() {
    this.sceneEl = this.el.sceneEl;
    this.camera = document.querySelector('#camera');
    this.activeFires = new Map();
    this._initThreeJSResources();
    this.GROUND_EXTINGUISH_DURATION = 40;
    this.TREE_STAGE1_DURATION = 5;
    this.TREE_STAGE2_DURATION = 10;
    this.TREE_EXTINGUISH_DURATION = 15;


  },

  tick: function (time, deltaTime) {
    // Animate the shared material for tree fires
    if (this.animatedTreeFireMaterial) {
      const COLS = 10;
      const ROWS = 6;
      const DURATION = 1000;

      const progress = (time % DURATION) / DURATION;
      const frameCount = COLS * ROWS;
      const currentFrame = Math.floor(progress * frameCount);
      
      const col = currentFrame % COLS;
      const row = Math.floor(currentFrame / COLS);

      const offsetX = col / COLS;
      const offsetY = 1 - (row + 1) / ROWS;
      
      this.animatedTreeFireMaterial.map.offset.set(offsetX, offsetY);
    }

    // Billboard all active tree fires to face the camera
    if (this.camera) {
      const cameraPosition = this.camera.object3D.position;
      this.activeFires.forEach(burnable => {
        if (burnable.type === 'tree') {
          burnable.fireEntities.forEach(fireGroup => {
            const targetPosition = cameraPosition.clone();
            targetPosition.y = fireGroup.position.y;
            fireGroup.lookAt(targetPosition);
          });
        }
      });
    }

    const r = this.getReplayInfo();
    if (!r) return;

    this.activeFires.forEach(b => {
      // convert to real seconds so thresholds stay constant when speed changes
      const realAge = (r.simTime - b.startSimTime) / r.speed;

      if (b.type === 'tree') {
        if (realAge >= this.TREE_EXTINGUISH_DURATION && b.burnStage < 3) {
          this.extinguish(b, true);
        } else if (realAge >= this.TREE_STAGE2_DURATION && b.burnStage < 2) {
          this.stage2Burn(b);
        } else if (realAge >= this.TREE_STAGE1_DURATION && b.burnStage < 1) {
          this.stage1Burn(b);
        }
      } else if (b.type === 'squareFace') {
        if (realAge >= this.GROUND_EXTINGUISH_DURATION) {
          this.extinguish(b, true);
        }
      }
    });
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
      const maxInstances = 50000;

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
  const replay = this.el.components['fire-from-logs'];
  if (!replay || !replay.simulationReady) return null;
  return { simTime: replay.simulationTime, speed: replay.data.speed || 1 };
},

  igniteTree: function(treeData) {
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
      startSimTime: replay.simTime // remember when it started
    };
    this.ignite(burnable);
  },
  
  igniteSquareFace: function (squareFace) {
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
      startSimTime: replay.simTime // remember when it started
    };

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
      const tree = burnable.sourceObject;
      const h = tree.height * 1.5;
      const cd = tree.crownDiameter * 2;
      const firePosY = pos[1] + (h / 2) - 0.15 * h;

      if (!this.animatedTreeFireMaterial) return;

      const fireMesh1 = new THREE.Mesh(this.fireGeo, this.animatedTreeFireMaterial);
      const fireMesh2 = new THREE.Mesh(this.fireGeo, this.animatedTreeFireMaterial);
      fireMesh2.rotation.y = Math.PI / 2;

      const fireGroup = new THREE.Group();
      fireGroup.add(fireMesh1);
      fireGroup.add(fireMesh2);
      fireGroup.position.set(pos[0], firePosY, pos[2]);
      fireGroup.scale.set(cd, h, cd);

      this.addMinimapTetra(burnable);

      this.sceneEl.object3D.add(fireGroup);
      burnable.fireEntities.push(fireGroup);

      // Stage 0 spread for the tree's square
      const planeEl = document.querySelector('#segmented-plane');
      const this_sf = planeEl.squareFaces[Math.floor(pos[2])]?.[Math.floor(pos[0])];
      if (this_sf) this.stage0Burn(burnable, this_sf);

    } else {
      this.igniteSquareFace(burnable.sourceObject);
      return; // important: skip the tree-only stage code below
    }
  },

  addMinimapTetra(burnable) {
    const THREE = window.THREE;
    if (!burnable || (burnable.type !== 'tree' && burnable.type !== 'squareFace')) return;
    if (burnable.minimapMarker) return;

    // dimensions
    const width  = 0.85;
    const height = 1.25;

    if (!this._tetraGeoUnit) this._tetraGeoUnit = new THREE.TetrahedronGeometry(1, 0);
    if (!this._tetraMatYellow) {
      this._tetraMatYellow = new THREE.MeshBasicMaterial({
        color: 0xffd700, transparent: true, depthTest: false, depthWrite: false
      });
    }
    if (!this._tetraMatOrange) {
      this._tetraMatOrange = new THREE.MeshBasicMaterial({
        color: 0xff4400, transparent: true, depthTest: false, depthWrite: false
      });
    }

    const pos = burnable.pos || [0, 0, 0];
    let y = pos[1];
    if (burnable.type === 'tree') {
      const h = (burnable.sourceObject && burnable.sourceObject.height) || 2;
      y = pos[1] + h + 0.5;
    } else {
      y = pos[1] + 1.0;
    }

    const useYellow = Math.random() < 0.75;
    const marker = new THREE.Mesh(this._tetraGeoUnit, useYellow ? this._tetraMatYellow : this._tetraMatOrange);
    marker.layers.set(7);
    marker.renderOrder = 9999;
    marker.position.set(pos[0], y, pos[2]);

    // non-uniform scale: width (X/Z), height (Y)
    marker.scale.set(width, height, width);

    const parent = (this.treeEl && this.treeEl.object3D) || this.sceneEl.object3D;
    parent.add(marker);

    burnable.minimapMarker = marker;
  },

  extinguish: function (burnable, isFullyBurnt = false) {
    if (!burnable || !this.activeFires.has(burnable.id)) return;

    // stop timers
    Object.values(burnable.burnTimers || {}).forEach(clearTimeout);
    burnable.burnTimers = {};

    if (burnable.type === 'tree') {
      //remove flame quads
      (burnable.fireEntities || []).forEach(obj => this.sceneEl.object3D.remove(obj));
      burnable.fireEntities.length = 0;

      if (!isFullyBurnt) {
        burnable.burnStage = -1;

        const tree = burnable.sourceObject;
        if (tree?.mesh) {
          const {branchesMesh, leavesMesh} = tree.mesh;

          //restore bark
          if (burnable.originalBranchesMat && branchesMesh) {
            branchesMesh.material = burnable.originalBranchesMat;
            branchesMesh.material.needsUpdate = true;
          }

          //restore leaves
          if (burnable.originalLeavesMat && leavesMesh) {
            leavesMesh.material = burnable.originalLeavesMat;
            leavesMesh.visible  = true;
            leavesMesh.material.needsUpdate = true;
          }
        }
      } else {
        burnable.burnStage = 3; // permanently burnt
    }

    } else {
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
    }

    this.activeFires.delete(burnable.id);
  },
  
  extinguishAllFires: function () {
    // Extinguish every active burnable without marking it “fully burnt”
    this.activeFires.forEach(b => this.extinguish(b, false));
    this.activeFires.clear();

    // Reset instance allocator for ground fires
    this.nextInstanceIndex = 0;

    // Optionally: hide every instanced quad in one sweep
    if (this.groundFiresA && this.groundFiresB) {
      const zero = new THREE.Matrix4().makeScale(0, 0, 0);
      for (let i = 0; i < this.groundFiresA.count; i++) {
        this.groundFiresA.setMatrixAt(i, zero);
        this.groundFiresB.setMatrixAt(i, zero);
      }
      this.groundFiresA.instanceMatrix.needsUpdate = true;
      this.groundFiresB.instanceMatrix.needsUpdate = true;
    }
  },


  stage0Burn: function(burnable, squareFace) {
    if (!this.activeFires.has(burnable.id)) return;
    burnable.burnStage = 0;
    setTimeout(() => {
      if (squareFace && !squareFace.onFire) {
        squareFace.trees.forEach(neighborTreeData => {
            this.igniteTree(neighborTreeData);
        });
        squareFace.onFire = true;
      }
    }, 1000);
  },

  stage1Burn: function(burnable) {
    if (!this.activeFires.has(burnable.id)) return;
    burnable.burnStage = 1;

    if (burnable.type === 'tree') {
      const tree = burnable.sourceObject;
      if (!tree.mesh || !tree.mesh.branchesMesh || !tree.mesh.leavesMesh) return;
      const { branchesMesh, leavesMesh } = tree.mesh;
      
      burnable.originalMaterial = branchesMesh.material;

      if (!burnable.originalBranchesMat) burnable.originalBranchesMat = branchesMesh.material;
      if (!burnable.originalLeavesMat)   burnable.originalLeavesMat   = leavesMesh.material;

      const tex = new THREE.TextureLoader().load('/assets/textures/burnt-wood.jpg');
      tex.center.set(0.5, 0.5);
      tex.rotation = Math.PI / 2;
      branchesMesh.material = branchesMesh.material.clone();
      branchesMesh.material.map = tex;
      branchesMesh.material.color.multiplyScalar(0.5);
      branchesMesh.material.needsUpdate = true;
      
      leavesMesh.material = leavesMesh.material.clone();
      leavesMesh.material.color.lerp(new THREE.Color(0x000000), 1.0);
      leavesMesh.material.needsUpdate = true;
    }
  },

  stage2Burn: function(burnable) {
    if (!this.activeFires.has(burnable.id)) return;
    burnable.burnStage = 2;
    if (burnable.type === 'tree') {
      const tree = burnable.sourceObject;
      if (tree.mesh && tree.mesh.leavesMesh) {
          tree.mesh.leavesMesh.visible = false;
      }
    }
  },
});

AFRAME.registerComponent('fire-from-logs', {
  schema: {
    src: {type: 'string', default: 'fire_logs'},
    speed: {type: 'number', default: 1},
    resolution: {type: 'number', default: 1}
  },

  init () {
    this.treesReady = false;
    this.simulationReady = false;
    this.isPlaying = false;
    this.animationFrameId = null;

    this.el.addEventListener('all-trees-loaded', () => {
      this.treesReady = true;
      console.log('[fire-from-logs] Ready to load fire log.');
      this.loadFile();
    });
  },

  loadFile () {
    const base = '/data/fire/';
    const url  = base + this.data.src;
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
            if (!isNaN(x) && !isNaN(y)) coords.push([x, y]);
          }
          if (coords.length) burnMap.set(t, coords);
        });
        
        this.burnMap = burnMap;
        this.simulationReady = true;
        this.setupReplay();
      })
      .catch(err => console.error('[fire-from-logs] Failed to load log file:', err));
  },
  
setupReplay () {
    this.planeEl = document.querySelector('#segmented-plane');
    this.fireManager = this.el.components['fire-manager'];

    if (!this.burnMap || !this.planeEl || !this.fireManager) {
      console.error('[fire-from-logs] Prerequisites for replay are missing.'); 
      return;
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
        if (timeToProcess > this.lastProcessedTime) {
          for (let t = this.lastProcessedTime + 1; t <= timeToProcess; t++) {
            const coords = this.burnMap.get(t);
            if (coords) {
              coords.forEach(([x, y]) => {
                const square = this.planeEl.squareFaces[y]?.[x];
                if (!square) return; 
                if (square.trees.length > 0) {
                  square.trees.forEach(treeData => this.fireManager.igniteTree(treeData));
                } else {
                  this.fireManager.igniteSquareFace(square);
                }
              });
            }
          }
          this.lastProcessedTime = timeToProcess;
        }
      }
      
      this.lastTimestamp = currentTimestamp;
      
      if (this.simulationTime > this.END_TIME) {
        if (this.isPlaying) {
            console.log('[fire-from-logs] Replay finished.');
            document.getElementById('pause-resume-button').click(); //pauses the simulation
        }
        return;
      }
    };
    
    requestAnimationFrame(this.gameLoop);
    console.log('[fire-from-logs] Replay is ready. Press "Start Fire" to begin.');
  },

  play() {
    if (!this.simulationReady || this.isPlaying) return;
    this.isPlaying = true;
    console.log('[fire-from-logs] Simulation Started / Resumed.');
    this.lastTimestamp = 0;
  },

  togglePause() {
    if (!this.simulationReady) return this.isPlaying;
    this.isPlaying = !this.isPlaying;
    if (this.isPlaying) {
      this.lastTimestamp = 0; // Reset timestamp to prevent time jump on resume
      console.log('[fire-from-logs] Simulation Resumed.');
    } else {
      console.log('[fire-from-logs] Simulation Paused.');
    }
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
    
    console.log('[fire-from-logs] Simulation Reset.');
  }
});

