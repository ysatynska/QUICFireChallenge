import { Tree } from '@dgreenheck/ez-tree';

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
    this.el.treeCounter = 0;
    sceneEl.treeArray = [];
    for (let i = 1; i < rows.length; i++) {
      if(i % 10 !== 0) continue;
      const tree_data = rows[i].split(',');
      const tree_id = tree_data[0];
      let radius = tree_data[2] ? parseFloat(tree_data[2]) * .01 / 2 : .3;
      radius /= 2;
      let height = tree_data[3] ? parseFloat(tree_data[3]) : 20;
      height /= 2;
      // const crownRatio = parseFloat(tree_data[7]) ? parseFloat(tree_data[7]) : .5;
      let crownRatio = tree_data[5] ? parseFloat(tree_data[5]) / height : .7;
      crownRatio /= 2;
      let crownDiameter = tree_data[6] ? parseFloat(tree_data[6]) * 2 : height * .35;
      crownDiameter /= 2;
      const species = "aspen";
      const size = height < 3 ? 'xxsmall' : height < 9 ? 'xsmall' : height < 14 ? 'small' : height < 21 ? 'medium' : height < 31 ? 'large' : 'xlarge';
      const json_file = `${species}/${size}.json`;
  
      const x = (parseFloat(tree_data[7])-x0) / 2; // for 2x2 m resolution
      const y = (parseFloat(tree_data[8])-y0) / 2;
      const elevation = this.data.elevation
        ? this.getElevation(x, y, elevation_matrix)
        : 0;
      if (!elevation) {
        continue;
      }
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
       try {
        tree.generate();
      } catch (err) {
        console.warn("Skipping tree due to generate() error:", err);
        continue; // go to next item
      }
      tree.position.set(
          x,
          elevation,
          -(y - numRows + 1)
      );

      
      // sceneEl.object3D.add(tree);
      const treeEntity = document.createElement('a-entity');
      treeEntity.setAttribute('click-to-toggle-fire', ''); 
      treeEntity.setAttribute('class', 'clickable');   

      const wrapper = new THREE.Group();    
      wrapper.add(tree);                   

      treeEntity.setObject3D('mesh', wrapper); 
      sceneEl.appendChild(treeEntity);
      treeEntity.setAttribute('id', 'tree' + this.el.treeCounter);

      treeEntity.burnStage = 0; //0 is regular. 1 is black leaves and trunk. 2 is no leaves.
      treeEntity.tree_ID = tree_id;
      tree.tree_ID = tree_id;
      treeEntity.radius = radius;
      treeEntity.height = height;
      treeEntity.crownRatio = crownRatio;
      treeEntity.crownDiameter = crownDiameter;
      treeEntity.species = species;
      treeEntity.size = size;
      treeEntity.pos = [
        x,
        elevation,
        -(y - numRows + 1)
      ];
      treeEntity.json_file = json_file;

      sceneEl.treeArray.push(tree);
      console.log("added tree")
      
      ++this.el.treeCounter;
    }
    console.log("finished trees")
    this.el.emit('all-trees-loaded');
    console.log(document.getElementById('tree4').getObject3D('mesh'));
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

//every flame is an entity
// AFRAME.registerComponent('fire-manager', {
//   init: function() {
//     this.sceneEl = this.el.sceneEl;
//     this.camera = document.querySelector('#camera');
//     this.activeFires = new Map();
//   },

//   // ==========================================================
//   //  PUBLIC API / ADAPTERS
//   // ==========================================================

//   toggleFire: function(treeData) {
//     if (this.activeFires.has(treeData.id)) {
//       this.extinguishTree(treeData);
//     } else {
//       this.igniteTree(treeData);
//     }
//   },

//   igniteTree: function(treeData) {
//     const burnable = {
//       id: treeData.id,
//       type: 'tree',
//       pos: treeData.pos,
//       isBurning: false,
//       burnStage: treeData.burnStage,
//       fireEntities: [],
//       burnTimers: {},
//       sourceObject: treeData
//     };
//     this.ignite(burnable);
//   },
  
//   igniteSquareFace: function(squareFace) {
//     const burnable = {
//       id: squareFace.id,
//       type: 'squareFace',
//       pos: squareFace.pos,
//       isBurning: false,
//       burnStage: squareFace.burnStage,
//       fireEntities: [],
//       burnTimers: {},
//       sourceObject: squareFace
//     };
//     this.ignite(burnable);
//   },

//   extinguishTree: function(treeData, isFullyBurnt = false) {
//     const burnable = this.activeFires.get(treeData.id);
//     if (burnable) {
//       this.extinguish(burnable, isFullyBurnt);
//     }
//   },

//   // ==========================================================
//   //  CORE GENERIC FUNCTIONS
//   // ==========================================================

//   ignite: function(burnable) {
//     if (this.activeFires.has(burnable.id) || burnable.burnStage >= 3) return;

//     burnable.isBurning = true;
//     this.activeFires.set(burnable.id, burnable);

//     const pos = burnable.pos;
//     let h, cd, firePosY;

//     if (burnable.type === 'tree') {
//       const tree = burnable.sourceObject;
//       h = tree.height * 1.5;
//       cd = tree.crownDiameter * 10;
//       firePosY = pos[1] + (h / 2) - 0.15 * h;
//     } else { // It's a squareFace
//       h = 1.5;
//       cd = 1.5;
//       firePosY = pos[1] + h / 2;
//     }

//     const parent = this._createLookAtParent(`fire-${burnable.id}-main`, pos[0], firePosY, pos[2]);
//     burnable.fireEntities.push(parent);
//     const rot = document.createElement('a-entity');
//     rot.setAttribute('rotation', '0 90 -10');
//     parent.appendChild(rot);
//     this._addBillboardFire(h, cd, rot);

//     if (burnable.type === 'tree') {
//         const yOffset = h * 0.35, xOffset = cd * 0.01, smallH = h * 0.5, smallCD = cd * 0.5;
//         const parentR = this._createLookAtParent(`fire-${burnable.id}-r`, pos[0] + xOffset, firePosY + yOffset, pos[2]);
//         const rotR = document.createElement('a-entity');
//         rotR.setAttribute('rotation', '0 90 -10');
//         parentR.appendChild(rotR);
//         this._addBillboardFire(smallH, smallCD, rotR);
//         burnable.fireEntities.push(parentR);
//     }

//     const planeEl = document.querySelector('#segmented-plane');
//     const sf_z = Math.floor(pos[2]);
//     const sf_x = Math.floor(pos[0]);
//     const this_sf = planeEl.squareFaces[sf_z]?.[sf_x];

//     if (this_sf) {
//       this.stage0Burn(burnable, this_sf);
//     }

//     // --- MODIFIED: Different timer logic for trees vs. ground fires ---
//     if (burnable.type === 'tree') {
//       // Tree fire lifecycle (unchanged)
//       const stage1Timer = 5000 - (burnable.burnStage * 5000);
//       if (stage1Timer > 0) burnable.burnTimers.t1 = setTimeout(() => this.stage1Burn(burnable), stage1Timer);
      
//       const stage2Timer = 10000 - (burnable.burnStage * 5000);
//       if (stage2Timer > 0) burnable.burnTimers.t2 = setTimeout(() => this.stage2Burn(burnable), stage2Timer);
      
//       const stage3Timer = 15000 - (burnable.burnStage * 5000);
//       if (stage3Timer > 0) burnable.burnTimers.t3 = setTimeout(() => {
//           this.extinguish(burnable, true);
//       }, stage3Timer);
//     } else {
//       // SquareFace fire lifecycle: just burns for 5 seconds then extinguishes.
//       burnable.burnTimers.t3 = setTimeout(() => {
//         this.extinguish(burnable, true);
//       }, 5000);
//     }
//   },

//   extinguish: function(burnable, isFullyBurnt = false) {
//     if (!burnable || !this.activeFires.has(burnable.id)) return;

//     Object.values(burnable.burnTimers).forEach(clearTimeout);
//     burnable.burnTimers = {};

//     burnable.fireEntities.forEach(el => el.parentNode?.removeChild(el));
//     burnable.fireEntities.length = 0;
    
//     burnable.isBurning = false;
//     this.activeFires.delete(burnable.id);
    
//     if (!isFullyBurnt) {
//       burnable.burnStage = -1;
//       if (burnable.type === 'tree' && burnable.originalMaterial) {
//         const tree = burnable.sourceObject;
//         tree.mesh.branchesMesh.material = burnable.originalMaterial;
//         tree.mesh.leavesMesh.visible = true;
//         tree.mesh.branchesMesh.material.needsUpdate = true;
//       }
//     } else {
//       burnable.burnStage = 3;
//     }
//   },

//   // ==========================================================
//   //  BURN STAGES & HELPERS
//   // ==========================================================

//   stage0Burn: function(burnable, squareFace) {
//     if (!this.activeFires.has(burnable.id)) return;
//     burnable.burnStage = 0;
//     setTimeout(() => {
//       if (squareFace && !squareFace.onFire) {
//         squareFace.trees.forEach(neighborTreeData => {
//             this.igniteTree(neighborTreeData);
//         });
//         squareFace.onFire = true;
//       }
//     }, 1000);
//   },

//   stage1Burn: function(burnable) {
//     if (!this.activeFires.has(burnable.id)) return;
//     burnable.burnStage = 1;

//     if (burnable.type === 'tree') {
//       const tree = burnable.sourceObject;
//       if (!tree.mesh || !tree.mesh.branchesMesh || !tree.mesh.leavesMesh) return;
//       const { branchesMesh, leavesMesh } = tree.mesh;
      
//       burnable.originalMaterial = branchesMesh.material;

//       const tex = new THREE.TextureLoader().load('public/assets/burnt-wood.jpg');
//       tex.center.set(0.5, 0.5);
//       tex.rotation = Math.PI / 2;
//       branchesMesh.material = branchesMesh.material.clone();
//       branchesMesh.material.map = tex;
//       branchesMesh.material.color.multiplyScalar(0.5);
//       branchesMesh.material.needsUpdate = true;
      
//       leavesMesh.material = leavesMesh.material.clone();
//       leavesMesh.material.color.lerp(new THREE.Color(0x000000), 1.0);
//       leavesMesh.material.needsUpdate = true;
//     }
//   },

//   stage2Burn: function(burnable) {
//     if (!this.activeFires.has(burnable.id)) return;
//     burnable.burnStage = 2;
//     if (burnable.type === 'tree') {
//       const tree = burnable.sourceObject;
//       if (tree.mesh && tree.mesh.leavesMesh) {
//           tree.mesh.leavesMesh.visible = false;
//       }
//     }
//   },

//   _createLookAtParent: function(id, x, y, z) {
//     const parent = document.createElement('a-entity');
//     parent.setAttribute('id', id);
//     parent.setAttribute('position', `${x} ${y} ${z}`);
//     parent.setAttribute('look-at', '#camera');
//     this.sceneEl.appendChild(parent);
//     return parent;
//   },
  
//   _addBillboardFire: function(h, cd, parentEl) {
//     const img1 = document.createElement('a-image');
//     img1.setAttribute('src', '#fireAtlas');
//     img1.setAttribute('sprite-sheet', 'cols:10; rows:6; progress: 0');
//     img1.setAttribute('position', '0 0 0');
//     img1.setAttribute('rotation', '0 0 0');
//     img1.setAttribute('scale', `${cd} ${h} ${cd}`);
//     img1.setAttribute('material', 'transparent: true; depthWrite: false');
//     img1.setAttribute(
//       'animation',
//       'property: sprite-sheet.progress; from: 0; to: 1; dur: 1000; loop: true'
//     );
    
//     const img2 = document.createElement('a-image');
//     img2.setAttribute('src', '#fireAtlas');
//     img2.setAttribute('sprite-sheet', 'cols:10; rows:6; progress: 0');
//     img2.setAttribute('position', '0 0 0');
//     img2.setAttribute('rotation', '0 90 0');
//     img2.setAttribute('scale', `${cd} ${h} ${cd}`);
//     img2.setAttribute('material', 'transparent: true; depthWrite: false');
//     img2.setAttribute(
//       'animation',
//       'property: sprite-sheet.progress; from: 0; to: 1; dur: 1000; loop: true'
//     );
    
//     parentEl.appendChild(img1);
//     parentEl.appendChild(img2);
//   }
// });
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

//only tree flames are entities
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
      h = tree.height * 1.5;
      cd = tree.crownDiameter * 10;
      firePosY = pos[1] + (h / 2) - 0.15 * h;

      // --- Create A-Frame Entity Fire for Trees ---
      const parent = this._createLookAtParent(`fire-${burnable.id}-main`, pos[0], firePosY, pos[2]);
      burnable.fireEntities.push(parent);
      const rot = document.createElement('a-entity');
      rot.setAttribute('rotation', '0 90 -10');
      parent.appendChild(rot);
      this._addBillboardFire(h, cd, rot); // This adds animated A-Frame entities

      const yOffset = h * 0.35, xOffset = cd * 0.01, smallH = h * 0.5, smallCD = cd * 0.5;
      const parentR = this._createLookAtParent(`fire-${burnable.id}-r`, pos[0] + xOffset, firePosY + yOffset, pos[2]);
      const rotR = document.createElement('a-entity');
      rotR.setAttribute('rotation', '0 90 -10');
      parentR.appendChild(rotR);
      this._addBillboardFire(smallH, smallCD, rotR);
      burnable.fireEntities.push(parentR);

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
    } 
    // else {
    //   burnable.burnTimers.t3 = setTimeout(() => {
    //     this.extinguish(burnable, true);
    //   }, 5000);
    // }
  },

  extinguish: function(burnable, isFullyBurnt = false) {
    if (!burnable || !this.activeFires.has(burnable.id)) return;

    Object.values(burnable.burnTimers).forEach(clearTimeout);
    burnable.burnTimers = {};

    // --- MODIFIED: Handle cleanup for both A-Frame and Three.js objects ---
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
          if(t) this.END_TIME = t;
          console.log(t);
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
    
    console.log(`[fire-from-logs] Starting replay at ${this.data.speed}x speed.`);

    let simulationTime = 0;
    let lastProcessedTime = -1;
    let lastTimestamp = 0;

    // The gameLoop function runs on every frame
    const gameLoop = (currentTimestamp) => {
      // Initialize timestamp on the first frame
      if (!lastTimestamp) {
        lastTimestamp = currentTimestamp;
      }

      // Calculate delta time (dt): the actual time passed since the last frame
      const dt = (currentTimestamp - lastTimestamp) / 1000; // Convert to seconds
      lastTimestamp = currentTimestamp;

      // Advance our simulation clock by dt, scaled by the user-defined speed
      simulationTime += dt * this.data.speed;

      // Determine the current integer second of the simulation
      const timeToProcess = Math.floor(simulationTime);

      // Check if there are new time steps to process since the last frame
      if (timeToProcess > lastProcessedTime) {
        // Loop through all seconds that may have passed since the last frame
        for (let t = lastProcessedTime + 1; t <= timeToProcess; t++) {
          const coords = burnMap.get(t);
          if (coords) {
            console.log(`[fire-from-logs] Time: ${t}s - Igniting ${coords.length} location(s).`);
            coords.forEach(([x, y]) => {
              const square = planeEl.squareFaces[y]?.[x];
              if (!square) return; 
              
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
        // Update the last time we've processed
        lastProcessedTime = timeToProcess;
      }
      
      // Stop the loop if the simulation is over
      if (simulationTime > this.END_TIME) {
        console.log('[fire-from-logs] Replay finished.');
        return;
      }

      // Request the next animation frame to continue the loop
      requestAnimationFrame(gameLoop);
    }
    
    // Kick off the game loop
    requestAnimationFrame(gameLoop);
  }
});
