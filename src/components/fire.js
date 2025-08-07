AFRAME.registerComponent('fire-manager', {
  init: function() {
    this.sceneEl = this.el.sceneEl;
    this.camera = document.querySelector('#camera');
    this.activeFires = new Map();
    this._initThreeJSResources();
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
      // --- Animated material for tree fires (unchanged) ---
      this.animatedTreeFireMaterial = new THREE.MeshBasicMaterial({
        map: texture.clone(),
        transparent: true,
        depthWrite: false
      });
      this.animatedTreeFireMaterial.map.repeat.set(1 / COLS, 1 / ROWS);
      this.animatedTreeFireMaterial.map.needsUpdate = true;

      // --- InstancedMeshes for STATIC ground fires (crossed quads) ---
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

  // ==========================================================
  //  PUBLIC API / ADAPTERS
  // ==========================================================
  toggleFire: function(treeData) {
    if (this.activeFires.has(treeData.id)) {
      this.extinguishTree(treeData);
    } else {
      this.igniteTree(treeData);
    }
  },

  igniteTree: function(treeData) {
    const burnable = {
      id: treeData.id,
      type: 'tree',
      pos: treeData.pos,
      isBurning: false,
      burnStage: treeData.burnStage,
      fireEntities: [],
      burnTimers: {},
      sourceObject: treeData
    };
    this.ignite(burnable);
  },
  
  igniteSquareFace: function (squareFace) {
    // Already burning or finished?
    if (!squareFace || squareFace.burnStage >= 3 || this.activeFires.has(squareFace.id)) return;

    const burnable = {
      id: squareFace.id,
      type: 'squareFace',
      pos: squareFace.pos,
      isBurning: false,
      burnStage: squareFace.burnStage || 0,
      fireEntities: [],       // not used for instanced ground fires
      burnTimers: {},
      sourceObject: squareFace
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

    // Stage 0 spread trigger (ignite neighbors in this square after a short delay)
    const planeEl = document.querySelector('#segmented-plane');
    const this_sf = planeEl?.squareFaces?.[Math.floor(burnable.pos[2])] ?.[Math.floor(burnable.pos[0])];
    if (this_sf) this.stage0Burn(burnable, this_sf);

    // Auto-extinguish ground fire
    const GROUND_EXTINGUISH_DURATION_SEC = 40;
    burnable.burnTimers.t3 = setTimeout(() => this.extinguish(burnable, true), GROUND_EXTINGUISH_DURATION_SEC * 1000);
  },


  // ==========================================================
  //  CORE GENERIC FUNCTIONS
  // ==========================================================
  ignite: function (burnable) {
    if (this.activeFires.has(burnable.id) || burnable.burnStage >= 3) return;

    burnable.isBurning = true;
    this.activeFires.set(burnable.id, burnable);

    const pos = burnable.pos;

    if (burnable.type === 'tree') {
      // --- TREE FIRE: create crossed quads using animated material ---
      const tree = burnable.sourceObject;
      const h = tree.height * 1.5;
      const cd = tree.crownDiameter * 10;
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

      this.sceneEl.object3D.add(fireGroup);
      burnable.fireEntities.push(fireGroup);

      // Stage 0 spread for the tree's square
      const planeEl = document.querySelector('#segmented-plane');
      const this_sf = planeEl.squareFaces[Math.floor(pos[2])]?.[Math.floor(pos[0])];
      if (this_sf) this.stage0Burn(burnable, this_sf);

      // Stage timers (tree only)
      const TREE_STAGE1_DURATION_SEC = 5;
      const TREE_STAGE2_DURATION_SEC = 10;
      const TREE_EXTINGUISH_DURATION_SEC = 15;

      const stage1Timer = (TREE_STAGE1_DURATION_SEC * 1000) - (burnable.burnStage * 5000);
      if (stage1Timer > 0) burnable.burnTimers.t1 = setTimeout(() => this.stage1Burn(burnable), stage1Timer);

      const stage2Timer = (TREE_STAGE2_DURATION_SEC * 1000) - (burnable.burnStage * 5000);
      if (stage2Timer > 0) burnable.burnTimers.t2 = setTimeout(() => this.stage2Burn(burnable), stage2Timer);

      const stage3Timer = (TREE_EXTINGUISH_DURATION_SEC * 1000) - (burnable.burnStage * 5000);
      if (stage3Timer > 0) burnable.burnTimers.t3 = setTimeout(() => this.extinguish(burnable, true), stage3Timer);

    } else {
      // --- SQUARE FACE FIRE: delegate to crossed-quad instanced path ---
      this.igniteSquareFace(burnable.sourceObject);
      return; // important: skip the tree-only stage code below
    }
  },

  extinguish: function (burnable, isFullyBurnt = false) {
    if (!burnable || !this.activeFires.has(burnable.id)) return;

    // stop timers
    Object.values(burnable.burnTimers || {}).forEach(clearTimeout);
    burnable.burnTimers = {};

    if (burnable.type === 'tree') {
      (burnable.fireEntities || []).forEach(obj => this.sceneEl.object3D.remove(obj));
      burnable.fireEntities.length = 0;

      if (!isFullyBurnt) {
        burnable.burnStage = -1;
        if (burnable.originalMaterial && burnable.sourceObject?.mesh) {
          const tree = burnable.sourceObject;
          if (tree.mesh.branchesMesh) {
            tree.mesh.branchesMesh.material = burnable.originalMaterial;
            tree.mesh.branchesMesh.material.needsUpdate = true;
          }
          if (tree.mesh.leavesMesh) {
            tree.mesh.leavesMesh.visible = true;
            tree.mesh.leavesMesh.material.needsUpdate = true;
          }
        }
      } else {
        burnable.burnStage = 3;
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

  // ==========================================================
  //  BURN STAGES & HELPERS
  // ==========================================================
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
    // Wait for BOTH trees and fire resources to be ready
    this.el.addEventListener('all-trees-loaded', () => {
      this.treesReady = true;
      if (this.fireReady) this.loadFile();
    });
    this.el.addEventListener('fire-resources-ready', () => {
      this.fireReady = true;
      if (this.treesReady) this.loadFile();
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
        txt.split(/\r?\n/).forEach(line => {
          line = line.trim();
          if (!line) return;
          const nums = line.split(/\s+/).map(Number);
          const t = nums[0];
          // FIX: More robust check for the end time, handles t=0 correctly.
          if (t !== undefined && !isNaN(t)) this.END_TIME = t;
          const coords = [];
          for (let i = 1; i < nums.length; i += 2) {
            const x = nums[i] * res, y = nums[i + 1] * res;
            if (!isNaN(x) && !isNaN(y)) coords.push([x, y]);
          }
          if (coords.length) burnMap.set(t, coords);
        });
        scene.fireLogMap = burnMap;
        console.log('[fire-from-logs] Log file loaded successfully.');
        this.startReplay();
      })
      .catch(err => console.error('[fire-from-logs] Failed to load log file:', err));
  },
  startReplay () {
    const scene     = this.el.sceneEl;
    const burnMap   = scene.fireLogMap;
    const planeEl   = document.querySelector('#segmented-plane');
    const fireManager = document.querySelector('#trees-entity').components['fire-manager'];

    if (!burnMap || !planeEl || !fireManager) {
      console.error('[fire-from-logs] Prerequisites for replay are missing.'); 
      return;
    }

    let simulationTime = 0;
    let lastProcessedTime = -1;
    let lastTimestamp = 0;

    const gameLoop = (currentTimestamp) => {
      if (!lastTimestamp) {
        lastTimestamp = currentTimestamp;
      }
      const dt = (currentTimestamp - lastTimestamp) / 1000;
      lastTimestamp = currentTimestamp;
      simulationTime += dt * this.data.speed;
      const timeToProcess = Math.floor(simulationTime);


      if (timeToProcess > lastProcessedTime) {
        for (let t = lastProcessedTime + 1; t <= timeToProcess; t++) {
          const coords = burnMap.get(t);
          // console.log(`Current Time: ${t}.`);
          if (coords) {
            
            coords.forEach(([x, y]) => {
              const square = planeEl.squareFaces[y]?.[x];
              if (!square) {
                // If you see this message, the coordinates are out of bounds
                console.warn(`  -> FAILED to find square at [x:${x}, z:${y}]. Coordinate is out of bounds.`);
                return; 
              }
              
              if (square.trees.length > 0) {
                square.trees.forEach(treeData => {
                  fireManager.igniteTree(treeData);
                });
              } else {
                fireManager.igniteSquareFace(square);
              }
            });
          }
        }
        lastProcessedTime = timeToProcess;
      }
      
      if (simulationTime > this.END_TIME) {
        console.log('[fire-from-logs] Replay finished.');
        return;
      }
      requestAnimationFrame(gameLoop);
    }
    
    requestAnimationFrame(gameLoop);
  }
});

//unused. useless
AFRAME.registerComponent('fire-propagation', {
  schema: {
    spreadDelay: { type: 'number', default: 1000 }
  },

  init: function() {
    let eventFlag = true;
    this.el.addEventListener('click', e => {
      if (!eventFlag) {
        eventFlag = true;
      } else {
        this.burning = true;
        console.log("this.burning added:", this.burning);
        this.addHUDButton();
        this.faceIndex = e.detail.intersection.faceIndex;
        if (this.faceIndex % 2 !== 0) this.faceIndex--;
        this.ignite(this.faceIndex);
        if (this.burning) setTimeout(() => {
          this.burn();
        }, this.data.spreadDelay);
        eventFlag = false;
      }
    },{once: true});
  },

  burn: function() {
    const width  = this.el.segLenW - 1;
    const height = this.el.segLenH - 1;
    const { row: startRow, col: startCol } = this.faceIndexToSquareNumber(this.faceIndex);
    const dirs = { n: true, s: true, e: true, w: true };
    this.burnt = Array.from({ length: height },
      () => Array(width).fill(false)
    );
    const maxWaves = Math.max(
      startRow,             // distance to top edge
      height - 1 - startRow, // distance to bottom edge
      startCol,             // distance to left edge
      width  - 1 - startCol  // distance to right edge
    );
    
    this.wave = 1;

    this.runWave = () => {
      let currSquare = {row: startRow - this.wave + ( 2 * this.wave) , col: startCol - this.wave};
      // offsets[i] is the direction fire should move
      // for side i. side 0 is the top edge, and then CW for others.
      const NS_offsets = [0,-1,0,1]; 
      const EW_offsets = [1,0,-1,0];

      if(this.isValidSquare(currSquare, width, height)){
        this.ignite(
          this.squareRCtoFaceIndex(currSquare)
        );
        this.burnt[currSquare.row][currSquare.col] = true;
      }

      const numVerticesInSide = 2 * this.wave + 1;
      for(let side = 0; side < 4 ; side++ ){
        for( let squareIndex = 0 ; squareIndex < numVerticesInSide - 1; squareIndex++) {
          currSquare = {row: currSquare.row + NS_offsets[side], col: currSquare.col + EW_offsets[side]};
          if(this.isValidSquare(currSquare, width, height)) {
            this.ignite(
              this.squareRCtoFaceIndex(currSquare)
            );
            this.burnt[currSquare.row][currSquare.col] = true;
          }
          
        }
      }

      this.wave++;

      if (this.burning && this.wave <= maxWaves) {
        setTimeout(this.runWave, this.data.spreadDelay);
      }
    };

    this.runWave();
  },

  isValidSquare: function(square, width, height) {
    const r = square.row;
    const c = square.col;
    return (
      r >= 0 &&
      r < height &&
      c >= 0 &&
      c < width &&
      !this.burnt[r][c]
    );
  },  

  faceIndexToSquareNumber: function(startingFaceIndex) {
    const squareIndex = startingFaceIndex / 2;
    const row = Math.floor(squareIndex / (this.el.segLenW - 1));
    const col = squareIndex % (this.el.segLenW - 1);
    return { row, col };
  },

  squareRCtoFaceIndex: function(square) {
    const squaresPerRow = this.el.segLenW - 1;
    const squareNumber = square.row * squaresPerRow + square.col;
    return squareNumber * 2;
  },

  ignite: function(faceIndex, pColor = 'red') {
    const mesh    = this.el.getObject3D('mesh');
    const geom    = mesh.geometry;
    const posAttr = geom.attributes.position;
    const idxAttr = geom.index;

    const i1   = faceIndex * 3;
    const tri1 = [
      idxAttr.getX(i1),
      idxAttr.getX(i1 + 1),
      idxAttr.getX(i1 + 2)
    ];
    const i2   = (faceIndex + 1) * 3;
    const tri2 = [
      idxAttr.getX(i2),
      idxAttr.getX(i2 + 1),
      idxAttr.getX(i2 + 2)
    ];
    const fourth = tri2.find(v => !tri1.includes(v));
    const vIndices = [...tri1, fourth];

    const center = vIndices.reduce((vec, vIdx) => {
      const x = posAttr.array[vIdx * 3];
      const y = posAttr.array[vIdx * 3 + 1];
      const z = posAttr.array[vIdx * 3 + 2];
      return vec.add(new THREE.Vector3(x, -z, y));
    }, new THREE.Vector3()).divideScalar(4);

    const sphere = new THREE.Mesh(
      new THREE.SphereGeometry(0.15, 32, 16),
      new THREE.MeshBasicMaterial({ color: pColor })
    );
    sphere.position.copy(center);
    this.el.sceneEl.object3D.add(sphere);
  },
  
  addHUDButton: function() {
    console.log("Button Added!");
    const component = this;
    const btn = document.createElement('button');
    btn.id = 'pause-resume-btn';
    btn.innerText = 'Pause';
    btn.style.position = 'absolute';
    btn.style.top = '10px';
    btn.style.right = '10px';
    btn.style.zIndex = '999';
    btn.addEventListener('click', function() {
      if(!component.burning) {
        setTimeout(component.runWave, component.data.spreadDelay);
      }
      component.burning = !component.burning;
      this.innerText = !component.burning ? 'Resume Fire' : 'Pause Fire';
    });
    document.body.appendChild(btn);
    this.pauseButton = btn;
  }
  
});
