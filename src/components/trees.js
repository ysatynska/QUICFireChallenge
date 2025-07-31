import { Tree } from '@dgreenheck/ez-tree';

//class stores data on trees. every tree is a 3js object and a treeData obj simultaneously. 
class TreeData {
    constructor(id, treeMesh, properties) {
        this.id = id;
        this.mesh = treeMesh; // A direct reference to the THREE.Object3D

        // Assign all properties from the 'properties' object
        this.height = properties.height;
        this.radius = properties.radius;
        this.crownRatio = properties.crownRatio;
        this.crownDiameter = properties.crownDiameter;
        this.species = properties.species;
        this.pos = properties.pos;

        // State properties
        this.burnStage = -1;
        this.isBurning = false;
        this.fireEntities = [];
        this.burnTimers = {};

        // Link the Three.js mesh back to this data object for raycasting
        this.mesh.userData.treeData = this;
    }
}


AFRAME.registerComponent("tree-terrain", {
  schema: {
    filename: { type: "string" },
    elevation: { type: "boolean", default: false },
    elevation_data: { type: "string" },
  },
  init: async function () {
    this.data.spcdToCategory = {
      15:  "pine",
      81:  "pine",
      117: "pine",
      119: "pine",
      122: "pine",
      127: "pine",
      202: "pine",
      801: "pine",
      805: "pine",
      815: "pine",
      312: "aspen",
      361: "aspen",
      542: "aspen",
      818: "oak",
      821: "oak",
      981: "oak",
      1000: "ash",
    };
    this.data.species_colors = {
      1: "magenta",
      2: "orange",
      3: "green",
    };
    const sw_corner = await this.readData("tests/sw_corner_utm.txt");
    const x0_y0 = sw_corner.trim().split(',').map(Number);
    const x0 = x0_y0[0];
    const y0 = x0_y0[1];

    let elevation_arrays = [];
    let numRows = 0;
    let elevation_matrix = [];
    if (this.data.elevation) {
      const elevation_data = await this.readData(`tests/${this.data.elevation_data}`);
      elevation_arrays = elevation_data.trim().split('\n').slice(1).map(line => line.split(',').map(Number));
      numRows = elevation_arrays.length;
      const numCols = elevation_arrays[0].length;

      elevation_matrix = Array.from(
        { length: numCols },
        () => new Array(numRows).fill(0)
      );

      for (let row = 0; row < numRows; row++) {
        for (let col = 0; col < numCols; col++) {
          const value = elevation_arrays[row][col];
          const x = col;
          const y = (numRows - 1) - row;
          elevation_matrix[x][y] = value;
        }
      }
    }

    const data = await this.readData(`tests/${this.data.filename}`);
    const rows = data.trim().split('\n');
    this.el.totalTrees = rows.length;

    const sceneEl = document.querySelector('a-scene');
    const scene = sceneEl.object3D; //3js scene

    //one group for all trees. much more efficient.
    const treesContainer = new THREE.Group();
    treesContainer.name = 'TreesContainer'; // Give it a name for easy lookup
    scene.add(treesContainer);
    this.treeCounter = 0;
    sceneEl.treeDataArray = [];

    for (let i = 1; i < rows.length; i++) {
      if (i%10!== 0) continue;
      const tree_data = rows[i].split(',');
  
      const radius = parseFloat(tree_data[5]) * .01;
      const height = parseFloat(tree_data[6]);
      const crownRatio = parseFloat(tree_data[7]) ? parseFloat(tree_data[7]) : .5;
      const crownDiameter = parseFloat(tree_data[5]) * 0.1;
      const species = this.data.spcdToCategory[tree_data[3]] || "ash";
      const size = height < 3 ? 'xxsmall' : height < 9 ? 'xsmall' : height < 14 ? 'small' : height < 21 ? 'medium' : height < 31 ? 'large' : 'xlarge';
      const json_file = `${species}/${size}.json`;
  
      const x = parseFloat(tree_data[8]) - x0;
      const y = parseFloat(tree_data[9]) - y0;
      console.log(x,y);
      const elevation = this.data.elevation
        ? this.getElevation(x, y, elevation_matrix)
        : 0;
      if (!elevation) {
        continue;
      }
      console.log(elevation)
      const tree = new Tree();
      const tree_json = await this.readData(`public/tree_jsons/${json_file}`);
      tree.options = JSON.parse(tree_json);
      tree.options.branch.radius["0"] = radius;
      let start = crownRatio;
      if (!species == "pine") {
        start = (crownRatio * (height + tree.options.branch.length["1"]) - tree.options.branch.length["1"]) / height;
        tree.options.branch.length["0"] = height - tree.options.branch.length["1"];
      } else {
        tree.options.branch.length["0"] = height;
      }
      if (start < 0) {
        tree.options.branch.start["1"] = 0;
      } else {
        tree.options.branch.start["1"] = 1 - start;
      }

      tree.generate();
      console.log("planting tree", x, elevation, -(y - numRows + 1))
      tree.position.set(
          x,
          elevation,
          -(y - numRows + 1)
      );

      const treeId = `tree${this.treeCounter}`;
      tree.name = treeId; 

      // all properties into a single object
      const properties = {
          height: height,
          radius: radius,
          crownRatio: crownRatio,
          crownDiameter: crownDiameter,
          species: species,
          pos: [x, elevation, -(y - numRows + 1)]
      };

      // the tree data object
      const treeDataObject = new TreeData(treeId, tree, properties);

      // add the mesh to container
      treesContainer.add(tree);

      // Store the data object in the main array
      sceneEl.treeDataArray.push(treeDataObject);

      // Add the data object to the squareFaces grid
      const sf_x = Math.floor(x);
      const sf_y = Math.floor(-(y - numRows + 1));
      const planeEl = document.querySelector('#segmented-plane');
      const square = planeEl.squareFaces[sf_y]?.[sf_x];
      if (square) {
          square.trees.push(treeDataObject);
      }

      ++this.treeCounter;
    }
    console.log("finished trees")
    this.el.emit('all-trees-loaded');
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
    // 1. In 'init', we ONLY listen for the event.
    // We bind 'this' so it has the correct context when 'setup' is called.
    this.el.sceneEl.addEventListener('all-trees-loaded', this.setup.bind(this));
  },

  setup: function () {
    console.log("ADDING TREE RAYCASTER");
    this.camera = document.querySelector('#camera');
    this.raycaster = new THREE.Raycaster();
    this.clickPoint = new THREE.Vector2();
    // Get the fire manager component once at the start
    this.fireManager = this.el.components['fire-manager'];
    
    // Find the container with all our tree meshes
    this.treesContainer = this.el.sceneEl.object3D.getObjectByName('TreesContainer');
    if (!this.treesContainer) {
        console.error('The "TreesContainer" group was not found in the scene!');
        return;
    }
    
    this.el.sceneEl.canvas.addEventListener('click', this.onClick.bind(this));
  },

  onClick: function (event) {
    this.clickPoint.x = (event.clientX / window.innerWidth) * 2 - 1;
    this.clickPoint.y = -(event.clientY / window.innerHeight) * 2 + 1;
    this.raycaster.setFromCamera(this.clickPoint, this.camera.getObject3D('camera'));

    const intersects = this.raycaster.intersectObjects(this.treesContainer.children, true);

    if (intersects.length > 0) {
      let obj = intersects[0].object;
      // Traverse up the hierarchy until we find the object with our user data
      while (obj && !obj.userData.treeData) {
          obj = obj.parent;
      }
      if (obj && obj.userData.treeData) {
        // We found a tree! Get its data object.
        const treeData = obj.userData.treeData;
        console.log(`Clicked on ${treeData.id}`);
        // Tell the fire manager to handle it.
        this.fireManager.toggleFire(treeData);
      }
    }
  },
  remove: function () {
    // Clean up the listeners when the component is removed.
    this.el.sceneEl.removeEventListener('all-trees-loaded', this.boundSetup);
    if (this.el.sceneEl.canvas) {
      this.el.sceneEl.canvas.removeEventListener('click', this.boundOnClick);
    }
  },
});
AFRAME.registerComponent('fire-manager', {
  init: function() {
    this.sceneEl = this.el.sceneEl;
    this.camera = document.querySelector('#camera');
  },

  // Main entry point called by the raycaster
  toggleFire: function(treeData) {
    if (treeData.isBurning) {
      this.extinguishTree(treeData);
    } else {
      this.igniteTree(treeData);
    }
  },

  igniteTree: function(treeData) {
    if (treeData.isBurning || treeData.burnStage >= 3) return;
    treeData.isBurning = true;
    console.log(treeData);
    // --- Create Fire Visuals (A-Frame entities) ---
    const pos = treeData.pos;
    const h = treeData.height * 1.5;
    const firePosY = pos[1] + (h / 2) - 0.15 * h;
    
    // Main fire
    const parent = this._createLookAtParent(`fire-${treeData.id}-main`, pos[0], firePosY, pos[2]);
    treeData.fireEntities.push(parent); // Track this entity
    const rot = document.createElement('a-entity');
    rot.setAttribute('rotation', '0 90 -10');
    parent.appendChild(rot);

    const cd = treeData.crownDiameter * 10;
    this._addBillboardFire(h, cd, rot); // Big papa flame

    // Smaller flames
    const yOffset = h * 0.35, xOffset = cd * 0.01, smallH = h * 0.5, smallCD = cd * 0.5;
    const parentR = this._createLookAtParent(`fire-${treeData.id}-r`, pos[0] + xOffset, firePosY + yOffset, pos[2]);
    const rotR = document.createElement('a-entity');
    rotR.setAttribute('rotation', '0 90 -10');
    parentR.appendChild(rotR);
    this._addBillboardFire(smallH, smallCD, rotR);
    treeData.fireEntities.push(parentR);


    // --- Schedule Burn Stages ---
    const planeEl = document.querySelector('#segmented-plane');
    // NOTE: Ensure your squareFaces grid is indexed as [row][col] or [z][x]
    const this_sf = planeEl.squareFaces[Math.floor(pos[2])][Math.floor(pos[0])];
    
    if (!this_sf) {
        console.error(`Could not find squareFace for tree ${treeData.id} at [z=${Math.floor(pos[2])}, x=${Math.floor(pos[0])}]`);
        // We can still burn the single tree, but propagation will fail.
    } else {
        this.stage0Burn(treeData, this_sf);
    }
    
    const stage1Timer = 5000 - (treeData.burnStage * 5000);
    if (stage1Timer > 0) treeData.burnTimers.t1 = setTimeout(() => this.stage1Burn(treeData), stage1Timer);
    
    const stage2Timer = 10000 - (treeData.burnStage * 5000);
    if (stage2Timer > 0) treeData.burnTimers.t2 = setTimeout(() => this.stage2Burn(treeData), stage2Timer);
    
    const stage3Timer = 15000 - (treeData.burnStage * 5000);
    if (stage3Timer > 0) treeData.burnTimers.t3 = setTimeout(() => {
        this.extinguishTree(treeData, true); // true = fully burnt
        if (treeData.mesh) treeData.mesh.visible = false; // Hide the tree completely
    }, stage3Timer);
  },
  
  extinguishTree: function(treeData, isFullyBurnt = false) {
    if (!treeData.isBurning) return;

    // Remove all fire entities associated with this tree
    treeData.fireEntities.forEach(el => el.parentNode?.removeChild(el));
    treeData.fireEntities = [];

    // Clear all scheduled timers for this tree
    Object.values(treeData.burnTimers).forEach(clearTimeout);
    treeData.burnTimers = {};
    
    treeData.isBurning = false;
    if (!isFullyBurnt) {
        treeData.burnStage = -1; // Reset if just extinguished
    } else {
        treeData.burnStage = 3;
    }
  },

  stage0Burn: function(treeData, squareFace) {
    treeData.burnStage = 0;
    setTimeout(() => {
      if (squareFace && !squareFace.onFire) {
        squareFace.trees.forEach(neighborTreeData => {
          if (!neighborTreeData.isBurning) {
            this.igniteTree(neighborTreeData);
          }
        });
        squareFace.onFire = true;
      }
    }, 1000);
  },

  stage1Burn: function(treeData) {
    treeData.burnStage = 1;
    // Check if the mesh and its parts exist before trying to modify them
    if (!treeData.mesh || !treeData.mesh.branchesMesh || !treeData.mesh.leavesMesh) return;

    const { branchesMesh, leavesMesh } = treeData.mesh;
    
    const tex = new THREE.TextureLoader().load('public/assets/burnt-wood.jpg');
    tex.center.set(0.5, 0.5);
    tex.rotation = Math.PI / 2;
    branchesMesh.material.map = tex;
    branchesMesh.material.color.multiplyScalar(0.5);
    branchesMesh.material.needsUpdate = true;
    
    leavesMesh.material = leavesMesh.material.clone();
    leavesMesh.material.color.lerp(new THREE.Color(0x000000), 1.0);
    leavesMesh.material.needsUpdate = true;
  },

  stage2Burn: function(treeData) {
    treeData.burnStage = 2;
    if (treeData.mesh && treeData.mesh.leavesMesh) {
        treeData.mesh.leavesMesh.visible = false;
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
  
  // ==========================================================
  //  THIS FUNCTION IS NOW CORRECTLY IMPLEMENTED
  // ==========================================================
  _addBillboardFire: function(h, cd, parentEl) {
    // Create the first billboard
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
    
    // Create the second, perpendicular billboard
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

// AFRAME.registerComponent('click-to-toggle-fire', {
//   init() {
//     this.onClick = () => {
//       if (this.el.hasAttribute('add-fire')) {
//         this.el.removeAttribute('add-fire');
//       } else {
//         this.el.setAttribute('add-fire', '');
//       }
//     };
//     this.el.addEventListener('click', this.onClick);
//   },
//   remove() {
//     this.el.removeEventListener('click', this.onClick);
//   }
// });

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

//SAME COMPONENT, JUST WITHOUT THE EXCESSIVE LOGS
// AFRAME.registerComponent('fire-from-logs', {
//   schema: {
//     src: {type: 'string', default: 'fire_logs'}   // path or URL to the log
//   },

//   init () {
    
//     // const planeEl = document.querySelector('#segmented-plane');
//     // wait until the segmented‑plane component signals it is ready
//     this.el.addEventListener('all-trees-loaded', () => {
//       this.loadFile();           // run once, then done
//     });
//   },

//   loadFile () {
//     console.log("STARTING FROM LOGS");
//     const scene = this.el.sceneEl;

//     fetch(this.data.src)
//       .then(r => r.text())
//       .then(txt => {
//         const burnMap = new Map();                        // t  →  [[x,y]…]
//         txt.split(/\r?\n/).forEach(line => {
//           line = line.trim();
//           if (!line) return;                              // skip blanks

//           const nums = line.split(/\s+/).map(Number);     // [t, x1, y1, …]
//           const t = nums[0];
//           this.END_TIME = t;  // the final timestamp 
//           const coords = [];

//           for (let i = 1; i < nums.length; i += 2) {
//             const x = nums[i] * 2, y = nums[i + 1] * 2;
//             if (!isNaN(x) && !isNaN(y)) coords.push([x, y]);
//           }
//           if (coords.length) burnMap.set(t, coords);
//         });

//         scene.fireLogMap = burnMap;                       // connect it to scene
//         this.startReplay();
//         console.log('[fire-from-logs] loaded', burnMap);
//         console.log(scene.fireLogMap.get(6));
//       })
//       .catch(err => console.error('[fire-from-logs] load failed:', err));
//   },

//   startReplay () {
//     const scene     = this.el.sceneEl;
//     const burnMap   = scene.fireLogMap;
//     const planeEl   = document.querySelector('#segmented-plane');
//     // Get a reference to the fire manager component
//     const fireManager = document.querySelector('#trees-entity').components['fire-manager'];

//     if (!burnMap || !planeEl || !fireManager) {
//       console.error('[fire-from-logs] prerequisites missing'); return;
//     }

//     let currTime   = 0;

//     const timer = setInterval(() => {
//       const coords = burnMap.get(currTime);
//       if (coords) {
//         coords.forEach(([x, y]) => {
//           const square = planeEl.squareFaces[y]?.[x];
//           if (!square) return;
          
//           // ✔️ CORRECT: Use the fire manager to ignite the trees
//           square.trees.forEach(treeData => {
//             fireManager.igniteTree(treeData);
//           });
//         });
//       }
//       currTime += 1;
//       if (currTime > this.END_TIME) clearInterval(timer);
//     }, 1000);
//   }

// });

AFRAME.registerComponent('fire-from-logs', {
  schema: {
    src: {type: 'string', default: 'fire_logs'}
  },

  init () {
    this.el.addEventListener('all-trees-loaded', () => {
      this.loadFile();
    });
  },

  loadFile () {
    console.log("[fire-from-logs] Component initialized, waiting for 'all-trees-loaded' event.");
    const scene = this.el.sceneEl;

    fetch(this.data.src)
      .then(r => r.text())
      .then(txt => {
        const burnMap = new Map();
        txt.split(/\r?\n/).forEach(line => {
          line = line.trim();
          if (!line) return;

          const nums = line.split(/\s+/).map(Number);
          const t = nums[0];
          this.END_TIME = t;
          const coords = [];

          for (let i = 1; i < nums.length; i += 2) {
            const x = nums[i] * 2, y = nums[i + 1] * 2;
            if (!isNaN(x) && !isNaN(y)) coords.push([x, y]);
          }
          if (coords.length) burnMap.set(t, coords);
        });

        scene.fireLogMap = burnMap;
        console.log('[fire-from-logs] Successfully loaded and parsed the log file. Burn map created:', burnMap);
        this.startReplay();
      })
      .catch(err => console.error('[fire-from-logs] CRITICAL: Log file load failed:', err));
  },

  startReplay () {
    console.log('%c[fire-from-logs] Starting replay...', 'color: green; font-weight: bold;');
    
    const scene = this.el.sceneEl;
    const burnMap = scene.fireLogMap;
    const planeEl = document.querySelector('#segmented-plane');
    const treesEntity = document.querySelector('#trees-entity');
    const fireManager = treesEntity ? treesEntity.components['fire-manager'] : null;

    // --- Detailed Prerequisite Checks ---
    if (!burnMap) console.error('[fire-from-logs] ABORT: burnMap is missing on the scene.');
    if (!planeEl) console.error('[fire-from-logs] ABORT: segmented-plane element not found.');
    if (!treesEntity) console.error('[fire-from-logs] ABORT: #trees-entity element not found.');
    if (!fireManager) console.error('[fire-from-logs] ABORT: fire-manager component not found on #trees-entity.');
    
    if (!burnMap || !planeEl || !fireManager) {
      console.error('[fire-from-logs] Replay aborted due to missing prerequisites.');
      return;
    }
    console.log('[fire-from-logs] All prerequisites found. Proceeding with replay timer.');

    let currTime = 0;

    const timer = setInterval(() => {
      console.log(`[Tick] Current Time: ${currTime}`);
      
      const coords = burnMap.get(currTime);
      
      if (coords) {
        console.log(`[Tick] Found ${coords.length} coordinate(s) to burn at t=${currTime}:`, coords);
        
        coords.forEach(([x, y]) => {
          console.log(`  -> Processing coordinate: [x: ${x}, y: ${y}]`);
          const square = planeEl.squareFaces[y]?.[x];
          
          if (square) {
            console.log(`    ✅ Found squareFace at [y:${y}][x:${x}]. It has ${square.trees.length} tree(s).`);
            
            if (square.trees.length === 0) {
                console.log(`    ⚠️ Square has no trees. Nothing to ignite.`);
            } else {
                square.trees.forEach(treeData => {
                    console.log(`      🔥 Igniting tree: ${treeData.id}`, treeData);
                    fireManager.igniteTree(treeData);
                });
            }
          } else {
            console.log(`    ❌ FAILED to find squareFace at [y:${y}][x:${x}]. This coordinate will be skipped.`);
          }
        });
      } else {
        console.log(`[Tick] No coordinates to burn at t=${currTime}.`);
      }
      
      currTime += 1;
      
      if (currTime > this.END_TIME) {
        console.log('%c[fire-from-logs] Replay finished. Clearing timer.', 'color: green; font-weight: bold;');
        clearInterval(timer);
      }
    }, 1000);
  }
});