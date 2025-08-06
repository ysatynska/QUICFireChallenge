import { Tree } from '@dgreenheck/ez-tree';

AFRAME.registerComponent("tree-terrain", {
  schema: {
    filename: { type: "string" },
    elevation: { type: "boolean", default: false },
    elevation_data: { type: "string" },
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

    const sw_corner = await this.readData("tests/sw_corner_utm.txt");
    const [x0, y0] = sw_corner.trim().split(',').map(Number);

    let elevation_matrix = [];
    let numRows = 0;
    if (this.data.elevation) {
      const elevation_data = await this.readData(`tests/${this.data.elevation_data}`);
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

    const data = await this.readData(`tests/${this.data.filename}`);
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
      if(i%10!==0) continue;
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
      const tree_json = await this.readData(`public/tree_jsons/${json_file}`);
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
    console.log("finished trees");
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

    // One-time setup of Three.js resources for efficient ground fires.
    this._initThreeJSResources();
  },

  /**
   * Pre-loads the fire texture and creates a material for each sprite frame.
   */
  _initThreeJSResources: function() {
    const fireAtlasEl = document.querySelector('#fireAtlas');
    if (!fireAtlasEl) {
      console.error("Could not find #fireAtlas asset for Three.js fires.");
      return;
    }

    const textureLoader = new THREE.TextureLoader();
    this.fireGeo = new THREE.PlaneGeometry(1, 1);
    this.fireMaterials = [];
    
    const COLS = 10;
    const ROWS = 6;

    textureLoader.load(fireAtlasEl.src, (texture) => {
      texture.repeat.set(1 / COLS, 1 / ROWS);
      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
          const frameTexture = texture.clone();
          frameTexture.needsUpdate = true;
          // Texture offsets go from bottom-left, so we flip the Y
          frameTexture.offset.set(c / COLS, 1 - (r + 1) / ROWS);
          
          const material = new THREE.MeshBasicMaterial({
            map: frameTexture,
            transparent: true,
            depthWrite: false,
          });
          this.fireMaterials.push(material);
        }
      }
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
  
  igniteSquareFace: function(squareFace) {
    const burnable = {
      id: squareFace.id,
      type: 'squareFace',
      pos: squareFace.pos,
      isBurning: false,
      burnStage: squareFace.burnStage,
      fireEntities: [],
      burnTimers: {},
      sourceObject: squareFace
    };
    this.ignite(burnable);
  },

  extinguishTree: function(treeData, isFullyBurnt = false) {
    const burnable = this.activeFires.get(treeData.id);
    if (burnable) {
      this.extinguish(burnable, isFullyBurnt);
    }
  },

  // ==========================================================
  //  CORE GENERIC FUNCTIONS
  // ==========================================================

  ignite: function(burnable) {
    if (this.activeFires.has(burnable.id) || burnable.burnStage >= 3) return;

    burnable.isBurning = true;
    this.activeFires.set(burnable.id, burnable);

    const pos = burnable.pos;
    let h, cd, firePosY;

    if (burnable.type === 'tree') {
      const tree = burnable.sourceObject;
      h = tree.height * 2.5;
      cd = tree.crownDiameter * 10;
      firePosY = pos[1] + (h / 2) - 0.15 * h;

      // --- Create A-Frame Entity Fire for Trees ---
      const parent = this._createLookAtParent(`fire-${burnable.id}-main`, pos[0], firePosY, pos[2]);
      burnable.fireEntities.push(parent);
      const rot = document.createElement('a-entity');
      rot.setAttribute('rotation', '0 90 -10');
      parent.appendChild(rot);
      this._addBillboardFire(h, cd, rot); // big papa flame

      //commented out small kiddo flames
      // const yOffset = h * 0.35, xOffset = cd * 0.01, smallH = h * 0.5, smallCD = cd * 0.5;
      // const parentR = this._createLookAtParent(`fire-${burnable.id}-r`, pos[0] + xOffset, firePosY + yOffset, pos[2]);
      // const rotR = document.createElement('a-entity');
      // rotR.setAttribute('rotation', '0 90 -10');
      // parentR.appendChild(rotR);
      // this._addBillboardFire(smallH, smallCD, rotR);
      // burnable.fireEntities.push(parentR);

    } else { // It's a squareFace
      h = 1.5;
      cd = 1.5;
      firePosY = pos[1] + h / 2;

      // --- Create pure Three.js Fire for SquareFaces ---
      if (this.fireMaterials.length > 0) {
        // Pick two random materials from our pre-created set
        const mat1 = this.fireMaterials[Math.floor(Math.random() * this.fireMaterials.length)];
        const mat2 = this.fireMaterials[Math.floor(Math.random() * this.fireMaterials.length)];

        // Create the two perpendicular meshes
        const fireMesh1 = new THREE.Mesh(this.fireGeo, mat1);
        const fireMesh2 = new THREE.Mesh(this.fireGeo, mat2);
        fireMesh2.rotation.y = Math.PI / 2;
        
        // Group them, position them, and scale them
        const fireGroup = new THREE.Group();
        fireGroup.add(fireMesh1);
        fireGroup.add(fireMesh2);
        fireGroup.position.set(pos[0], firePosY, pos[2]);
        fireGroup.scale.set(cd, h, cd);
        
        // Add the Three.js object directly to the scene
        this.sceneEl.object3D.add(fireGroup);
        burnable.fireEntities.push(fireGroup); // Track it for removal
      }
    }

    const planeEl = document.querySelector('#segmented-plane');
    const sf_z = Math.floor(pos[2]);
    const sf_x = Math.floor(pos[0]);
    const this_sf = planeEl.squareFaces[sf_z]?.[sf_x];

    if (this_sf) {
      this.stage0Burn(burnable, this_sf);
    }

    if (burnable.type === 'tree') {
      const stage1Timer = 5000 - (burnable.burnStage * 5000);
      if (stage1Timer > 0) burnable.burnTimers.t1 = setTimeout(() => this.stage1Burn(burnable), stage1Timer);
      
      const stage2Timer = 10000 - (burnable.burnStage * 5000);
      if (stage2Timer > 0) burnable.burnTimers.t2 = setTimeout(() => this.stage2Burn(burnable), stage2Timer);
      
      const stage3Timer = 15000 - (burnable.burnStage * 5000);
      if (stage3Timer > 0) burnable.burnTimers.t3 = setTimeout(() => {
          this.extinguish(burnable, true);
      }, stage3Timer);
    } else {
      // SquareFace fire lifecycle: just burns for 5 seconds then extinguishes.
      burnable.burnTimers.t3 = setTimeout(() => {
        this.extinguish(burnable, true);
      }, 5000);
    }
  },

  extinguish: function(burnable, isFullyBurnt = false) {
    if (!burnable || !this.activeFires.has(burnable.id)) return;

    Object.values(burnable.burnTimers).forEach(clearTimeout);
    burnable.burnTimers = {};

    // Handle cleanup for both A-Frame and Three.js objects
    if (burnable.type === 'tree') {
      burnable.fireEntities.forEach(el => el.parentNode?.removeChild(el));
    } else { // It's a Three.js object from a squareFace fire
      burnable.fireEntities.forEach(obj => this.sceneEl.object3D.remove(obj));
    }
    burnable.fireEntities.length = 0;
    
    burnable.isBurning = false;
    this.activeFires.delete(burnable.id);
    
    if (!isFullyBurnt) {
      burnable.burnStage = -1;
      if (burnable.type === 'tree' && burnable.originalMaterial) {
        const tree = burnable.sourceObject;
        tree.mesh.branchesMesh.material = burnable.originalMaterial;
        tree.mesh.leavesMesh.visible = true;
        tree.mesh.branchesMesh.material.needsUpdate = true;
      }
    } else {
      burnable.burnStage = 3;
    }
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

      const tex = new THREE.TextureLoader().load('public/assets/burnt-wood.jpg');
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

  _createLookAtParent: function(id, x, y, z) {
    const parent = document.createElement('a-entity');
    parent.setAttribute('id', id);
    parent.setAttribute('position', `${x} ${y} ${z}`);
    parent.setAttribute('look-at', '#camera');
    this.sceneEl.appendChild(parent);
    return parent;
  },
  
  _addBillboardFire: function(h, cd, parentEl) {
    const img1 = document.createElement('a-image');
    img1.setAttribute('src', '#fireAtlas');
    img1.setAttribute('sprite-sheet', 'cols:10; rows:6; progress: 0');
    img1.setAttribute('position', '0 0 0');
    img1.setAttribute('rotation', '0 0 0');
    img1.setAttribute('scale', `${cd} ${h} ${cd}`);
    img1.setAttribute('material', 'transparent: true; depthWrite: false');
    img1.setAttribute(
      'animation',
      'property: sprite-sheet.progress; from: 0; to: 1; dur: 1000; loop: true'
    );
    
    const img2 = document.createElement('a-image');
    img2.setAttribute('src', '#fireAtlas');
    img2.setAttribute('sprite-sheet', 'cols:10; rows:6; progress: 0');
    img2.setAttribute('position', '0 0 0');
    img2.setAttribute('rotation', '0 90 0');
    img2.setAttribute('scale', `${cd} ${h} ${cd}`);
    img2.setAttribute('material', 'transparent: true; depthWrite: false');
    img2.setAttribute(
      'animation',
      'property: sprite-sheet.progress; from: 0; to: 1; dur: 1000; loop: true'
    );
    
    parentEl.appendChild(img1);
    parentEl.appendChild(img2);
  }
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
    this.el.addEventListener('all-trees-loaded', () => {
      this.loadFile();
    });
  },
  loadFile () {
    console.log('[fire-from-logs] Loading fire log file:', this.data.src);
    const scene = this.el.sceneEl;
    const res = this.data.resolution;
    fetch(this.data.src)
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
    
    // --- STEP 1: Check the parsed data ---
    console.log('DATA CHECK: Parsed burnMap:', burnMap);
    console.log('DATA CHECK: Replay END_TIME:', this.END_TIME);
    console.log(`DATA CHECK: Grid size is: ${planeEl.squareFaces[0].length} cols (x) by ${planeEl.squareFaces.length} rows (z)`);
    console.log(`[fire-from-logs] Starting replay at ${this.data.speed}x speed.`);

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

      // --- STEP 2: Check that the loop clock is running ---
      // (You can comment this out later, it will be noisy)
      //console.log(`Loop running. Simulation time: ${simulationTime.toFixed(2)}s`);

      if (timeToProcess > lastProcessedTime) {
        for (let t = lastProcessedTime + 1; t <= timeToProcess; t++) {
          const coords = burnMap.get(t);
          console.log(`Current Time: ${t}.`);
          if (coords) {
            // --- STEP 3: If we get here, we've found coordinates for this time step ---
            console.log(`%c[fire-from-logs] Time: ${t}s - Found ${coords.length} fire event(s).`, 'color: orange');
            console.log('Comparing coordinates:', coords, 'against grid size.');
            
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