import { Tree } from '@dgreenheck/ez-tree';

AFRAME.registerComponent("tree-terrain", {
  schema: {
    filename: { type: "string" },
    elevation: { type: "boolean", default: false },
    elevation_data: { type: "string" },
    every_n_th_tree: {type: "number", default: 1},
  },

  init: function () {
    const planeEl = document.querySelector('#segmented-plane');
    //to make sure trees get loaded once plane is done
    if (planeEl.segmentsReady) {
      // Already ready, load immediately
      this.loadTrees();
    } else {
      // Wait for the plane to finish loading segments
      planeEl.addEventListener('segments-ready', () => {
        this.loadTrees();
      }, { once: true }); // only run once
    }
  },

  loadTrees: async function () {
    // FIX: An A-Frame component operates on the entity it's attached to.
    // We will use 'this.el' as the container for the trees and their data.
    const treesContainer = this.el;

    this.data.spcdToCategory = {
      15: "pine", 81: "pine", 117: "pine", 119: "pine", 122: "pine", 127: "pine",
      202: "pine", 801: "pine", 805: "pine", 815: "pine", 312: "aspen",
      361: "aspen", 542: "aspen", 818: "oak", 821: "oak", 981: "oak", 1000: "ash",
    };

    const planeEl = document.querySelector('#segmented-plane');
    // outOfBounds: true => coordinates are global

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

    const outOfBounds = this.areTreesOutOfBounds(rows, planeEl.segLenW, planeEl.segLenH);
    console.log("out of bounds")
    let [x0, y0] = [0,0];
    if (outOfBounds){ //tree coordinates are global. 
      console.log( `Cooridinates are global. Calculating planar coordinates...`);
      const sw_corner = await this.readData("/data/coordinates/sw_corner_utm.txt");
      [x0, y0] = sw_corner.trim().split(',').map(Number);
    } else {
      console.log( `Cooridinates are planar...`);
    }

    for (let i = 1; i < rows.length; i++) {
      const tree_csv_data = rows[i].split(',');
      if ( i % this.data.every_n_th_tree !==0 ) continue;
      const tree_id = tree_csv_data[0];
      // console.log(`Adding Tree: tree_${tree_id}`)
  
      let x, y;
      if (outOfBounds){
        x = (parseFloat(tree_csv_data[1]) - x0) / 2;
        y = (parseFloat(tree_csv_data[2]) - y0) / 2;
      } else {
        x = parseFloat(tree_csv_data[1]) / 2;
        y = parseFloat(tree_csv_data[2]) / 2;
      }

      if (this.isInsideRotatedBox(x, -(y - numRows + 1))) continue; // if the tree is in the barracks area
      const elevation = this.data.elevation ? this.getElevation(x, y, elevation_matrix) : 0;

      if (elevation === null) {
        continue;
      }

      const radius = tree_csv_data[6] ? parseFloat(tree_csv_data[6]) * .1 : .3;
      const height = tree_csv_data[3] ? parseFloat(tree_csv_data[3]) / 2 : 10;
      const species = "oak";
      const size = height < 3 ? 'xxsmall' : height < 9 ? 'xsmall' : height < 14 ? 'small' : height < 21 ? 'medium' : height < 31 ? 'large' : 'xlarge';
      const json_file = `${species}/${size}.json`;

      const tree = new Tree();
      const tree_json = await this.readData(`/data/tree_jsons/${json_file}`);
      tree.options = JSON.parse(tree_json);
      
      const crownRatio = tree_csv_data[4] ? (height - parseFloat(tree_csv_data[4])) / height : .7;
      const crownDiameter = tree_csv_data[5] ? parseFloat(tree_csv_data[5]) : height * .35 ;
      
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
        crownDiameter: crownDiameter,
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

      // adding the tree model directly to this component's entity object
      treesContainer.object3D.add(tree);
      ++treesContainer.treeCounter;
    }
    console.log(`Finished trees!. Total Trees Loaded: ${treesContainer.treeCounter}`);
    treesContainer.all_trees_loaded = true;
    treesContainer.emit('all-trees-loaded');
  },

  areTreesOutOfBounds: function (treeRows, boundW, boundH) {
    const limitX = 2 * boundW;
    const limitY = 2 * boundH;

    for (let i = 1; i < treeRows.length; i++) {
      const tree_csv_data = treeRows[i].split(',');
      const x = parseFloat(tree_csv_data[1]);
      const y = parseFloat(tree_csv_data[2]);

      if (x > limitX || y > limitY) {
        console.warn(`Warning: Tree ID ${tree_csv_data[0]} is out of bounds.`);
        return true;
      }
    }
    return false;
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