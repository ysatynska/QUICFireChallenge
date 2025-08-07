import { Tree } from '@dgreenheck/ez-tree';

AFRAME.registerComponent("tree-terrain", {
  schema: {
    filename: { type: "string" },
    elevation: { type: "boolean", default: false },
    elevation_data: { type: "string" },
    every_n_th_tree: {type: "number", default: 1},
  },
  init: async function () {
    // FIX: An A-Frame component operates on the entity it's attached to.
    // We will use 'this.el' as the container for the trees and their data.
    const treesContainer = this.el;

    this.data.spcdToCategory = {
      15: "pine", 81: "pine", 117: "pine", 119: "pine", 122: "pine", 127: "pine",
      202: "pine", 801: "pine", 805: "pine", 815: "pine", 312: "aspen",
      361: "aspen", 542: "aspen", 818: "oak", 821: "oak", 981: "oak", 1000: "ash",
    };

    const sw_corner = await this.readData("/data/coordinates/sw_corner_utm.txt");
    const [x0, y0] = sw_corner.trim().split(',').map(Number);

    let elevation_matrix = [];
    let numRows = 0;
    if (this.data.elevation) {
      const elevation_data = await this.readData(`/data/terrain/${this.data.elevation_data}`);
      const elevation_arrays = elevation_data.trim().split('\n').slice(1).map(line => line.split(',').map(Number));
      numRows = elevation_arrays.length;
      const numCols = elevation_arrays[0].length;

      elevation_matrix = Array.from({ length: numCols }, () => new Array(numRows).fill(0));
      for (let row = 0; row < numRows; row++) {
        for (let col = 0; col < numCols; col++) {
          elevation_matrix[col][(numRows - 1) - row] = elevation_arrays[row][col];
        }
      }
    }

    const data = await this.readData(`/data/trees/${this.data.filename}`);
    const rows = data.trim().split('\n');
    treesContainer.totalTrees = rows.length -1;
    treesContainer.treeCounter = 0;

    const planeEl = document.querySelector('#segmented-plane');

    const barracksX = 60.5;
    const barracksY = 89;
    const barracksWidth = 12;
    const barracksDepth = 7.7;

    // Compute box bounds
    const xMin = barracksX - barracksWidth / 2;
    const xMax = barracksX + barracksWidth / 2;
    const yMin = barracksY - barracksDepth / 2;
    const yMax = barracksY + barracksDepth / 2;

    for (let i = 1; i < rows.length; i++) {
      const tree_csv_data = rows[i].split(',');
      if ( i % this.data.every_n_th_tree !==0 ) continue;
      const tree_id = tree_csv_data[0];
      // console.log(`Adding Tree: tree_${tree_id}`)

      const x = (parseFloat(tree_csv_data[7]) - x0) / 2;
      const y = (parseFloat(tree_csv_data[8]) - y0) / 2;
      if (this.isInsideRotatedBox(x, -(y - numRows + 1))) continue; // if the tree is in the barracks area
      const elevation = this.data.elevation ? this.getElevation(x, y, elevation_matrix) : 0;

      if (elevation === null) {
        continue;
      }
      const radius = tree_csv_data[2] ? parseFloat(tree_csv_data[2]) * .01 / 2 : .3;
      const height = (tree_csv_data[3] ? parseFloat(tree_csv_data[3]) : 20) / 2;
      const species = "aspen";
      const size = height < 3 ? 'xxsmall' : height < 9 ? 'xsmall' : height < 14 ? 'small' : height < 21 ? 'medium' : height < 31 ? 'large' : 'xlarge';
      const json_file = `${species}/${size}.json`;

      const tree = new Tree();
      const tree_json = await this.readData(`/data/tree_jsons/${json_file}`);
      tree.options = JSON.parse(tree_json);
      
      const crownRatio = tree_csv_data[5] ? parseFloat(tree_csv_data[5]) / height : .7;
      const crownDiameter = tree_csv_data[6] ? parseFloat(tree_csv_data[6]) * 2 : height * .35;
      
      tree.options.branch.radius["0"] = radius;
      tree.options.branch.length["0"] = (species !== "pine") ? height - tree.options.branch.length["1"] : height;
      tree.options.branch.start["1"] = Math.max(0, 1 - crownRatio);
      
      try {
        tree.generate();
      } catch (err) {
        console.warn("Skipping tree due to generate() error:", err);
        continue;
      }
      
      const pos = [x, elevation, -(y - numRows + 1)];
      tree.position.set(pos[0], pos[1], pos[2]);

      const treeData = {
        id: `tree_${tree_id}`,
        isBurning: false,
        burnStage: 0,
        fireEntities: [],
        burnTimers: {},
        pos: pos,
        mesh: tree,
        height: height,
        crownDiameter: parseFloat(tree_csv_data[6] || height * 0.35) / 2,
        species: species
      };

      tree.userData.treeData = treeData;

      if (planeEl && planeEl.squareFaces) {
        const sf_z = Math.floor(pos[2]);
        const sf_x = Math.floor(pos[0]);
        const squareFace = planeEl.squareFaces[sf_z]?.[sf_x];
        if (squareFace) {
          squareFace.trees.push(treeData);
        }
      }

      // FIX: Add the tree model directly to this component's entity object
      treesContainer.object3D.add(tree);
      ++treesContainer.treeCounter;
    }
    console.log(`Finished trees!. Total Trees Loaded: ${treesContainer.treeCounter}`);
    treesContainer.emit('all-trees-loaded');
  },

  isInsideRotatedBox: function (px, pz) {
  const polygon = [
    [52.512, 86.047],
    [60.458, 80.484],
    [68.488, 91.953],
    [60.542, 97.516]
  ];

  const n = polygon.length;
  const eps = 1e-9;
  let inside = false;

  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = polygon[i][0], zi = polygon[i][1];
    const xj = polygon[j][0], zj = polygon[j][1];

    const cross = (xj - xi) * (pz - zi) - (zj - zi) * (px - xi);
    if (Math.abs(cross) <= eps &&
        px >= Math.min(xi, xj) - eps && px <= Math.max(xi, xj) + eps &&
        pz >= Math.min(zi, zj) - eps && pz <= Math.max(zi, zj) + eps) {
      return true;
    }

    const crosses = (zi > pz) !== (zj > pz);
    if (crosses) {
      const xInt = ((xj - xi) * (pz - zi)) / (zj - zi) + xi;
      if (px < xInt) inside = !inside;
    }
  }
  return inside;
},


  readData: function(filename) {
    return new Promise((resolve, reject) => {
      THREE.Cache.enabled = true;
      const loader = new THREE.FileLoader();
      loader.load(
        filename,
        (data) => resolve(data),
        undefined,
        (error) => reject(error)
      );
    });
  },

  getElevation: function (x, y, elevationMatrix) {
    // grid indices
    const i = Math.floor(x);
    const j = Math.floor(y);

    if (
      i < 0 || j < 0 ||
      i + 1 >= elevationMatrix.length ||
      j + 1 >= elevationMatrix[0].length
    ) {
      console.log(x, y)
      console.log("tree out of bound")
      return null;
    }

    // corner values
    const Q11 = elevationMatrix[i][j];
    const Q21 = elevationMatrix[i+1][j];
    const Q12 = elevationMatrix[i][j+1];
    const Q22 = elevationMatrix[i+1][j+1];

    // fractional distances
    const dx = x - i;
    const dy = y - j;

    // bilinear interpolation
    const R1 = Q11 * (1 - dx) + Q21 * dx;
    const R2 = Q12 * (1 - dx) + Q22 * dx;
    const Z  = R1  * (1 - dy) + R2  * dy;

    return Z;
  },
});

AFRAME.registerComponent('tree-raycaster', {
  init: function () {
    this.el.sceneEl.addEventListener('all-trees-loaded', this.setup.bind(this));
  },

  setup: function () {
    console.log("ADDING TREE RAYCASTER");
    this.camera = document.querySelector('#camera');
    this.raycaster = new THREE.Raycaster();
    this.clickPoint = new THREE.Vector2();
    
    // FIX: Get the fire manager from the correct entity.
    this.fireManager = document.querySelector('#trees-entity').components['fire-manager'];
    
    // FIX: Find the container with all our tree meshes.
    this.treesContainer = document.querySelector('#trees-entity').object3D;
    if (!this.treesContainer) {
        console.error('The "#trees-entity" container was not found in the scene!');
        return;
    }
    
    this.onClick = this.onClick.bind(this);
    this.el.sceneEl.canvas.addEventListener('click', this.onClick);
  },

  onClick: function (event) {
    if (!this.treesContainer) return;
    this.clickPoint.x = (event.clientX / window.innerWidth) * 2 - 1;
    this.clickPoint.y = -(event.clientY / window.innerHeight) * 2 + 1;
    this.raycaster.setFromCamera(this.clickPoint, this.camera.getObject3D('camera'));

    // Intersect with the children of our container
    const intersects = this.raycaster.intersectObjects(this.treesContainer.children, true);

    if (intersects.length > 0) {
      let obj = intersects[0].object;
      
      // FIX: Traverse up until we find the object with our treeData in userData.
      while (obj && !obj.userData.treeData) {
          obj = obj.parent;
      }

      if (obj && obj.userData.treeData) {
        const treeData = obj.userData.treeData;
        console.log(`Clicked on ${treeData.id}`);
        // Tell the fire manager to handle it.
        this.fireManager.toggleFire(treeData);
      }
    }
  },
  remove: function () {
    this.el.sceneEl.removeEventListener('all-trees-loaded', this.setup);
    if (this.el.sceneEl.canvas) {
      this.el.sceneEl.canvas.removeEventListener('click', this.onClick);
    }
  },
});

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

AFRAME.registerComponent('loading-screen', {
  init() {
    const loadingEl     = document.getElementById('loading-screen');
    const progressEl    = document.getElementById('load-progress');
    const imgMaskEl     = document.getElementById('img-mask');
    const treesEl       = document.getElementById('trees-entity');
    const loadingTextEl = loadingEl.querySelector('span'); // the "Loading trees" span

    if (!treesEl) {
      console.warn('#trees-entity not found');
      return;
    }

    // Dot animation
    let dotCount = 0;
    const dotInterval = setInterval(() => {
      dotCount = (dotCount + 1) % 4; // cycles 0 → 1 → 2 → 3 → 0
      loadingTextEl.textContent = 'Loading trees' + '.'.repeat(dotCount);
    }, 500);

    // --- NEW: get the PNG element & its full height once it has loaded ---
    const imgEl = imgMaskEl.querySelector('img');
    const getFullH = () => imgEl.naturalHeight || imgEl.clientHeight || 1;
    if (!imgEl.complete) {
      imgEl.addEventListener('load', updateMask);
    }

    // --- main update loop ---
    const interval = setInterval(updateMask, 200);

    function updateMask() {
      const done  = treesEl.treeCounter || 0;
      const total = treesEl.totalTrees  || 0;
      progressEl.textContent = `${done}/${total} loaded`;

      if (total > 0) {
        const pct   = done / (total * 5);       // 0 ➜ 1, 5× slower
        const fullH = getFullH();               // PNG height in px
        imgMaskEl.style.height = (pct * fullH) + 'px';
      }
    }

    treesEl.addEventListener('all-trees-loaded', () => {
      clearInterval(interval);
      clearInterval(dotInterval);
      imgMaskEl.style.height = getFullH() + 'px'; // show full image
      loadingEl.style.display = 'none';
    });
  }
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