import { Tree } from '@dgreenheck/ez-tree';

/**
 * Component: tree-terrain
 *
 * Purpose:
 *   Loads tree records from a CSV, converts coordinates to scene units, optionally samples terrain
 *   elevation, instantiates tree meshes from JSON presets, adds them to the scene, and (when available)
 *   registers them into the segmented plane’s squareFaces grid.
 *
 * Schema:
 *   - filename {string}          CSV under '/data/trees/' containing tree rows (id,x,y,height,clearStem,crownDiameter,radius,...).
 *   - elevation {boolean}        If true, samples heights from an elevation file to place trees on terrain.
 *   - elevation_data {string}    Elevation file path under '/data/terrain/' used when elevation=true.
 *   - every_n_th_tree {number}   Loads every Nth row. Default: 1.
 *
 * Preconditions:
 *   - Global THREE is available (Cache, FileLoader, Vector3).
 *   - The entity '#segmented-plane' exists and has fired 'segments-ready' with numeric segLenW and segLenH properties.
 *   - CSV '/data/trees/{filename}' is reachable and rows provide numeric columns for x,y,height (and optional crown data).
 *   - If elevation=true: '/data/terrain/{elevation_data}' exists, contains numeric grid, and can be parsed into a rect matrix.
 *   - If tree coordinates exceed 2×(segLenW, segLenH): '/data/coordinates/sw_corner_utm.txt' exists for global→planar conversion.
 *   - A global Tree class is available (from EZTree) with .generate(), and JSON presets under '/assets/tree_jsons/{species}/{size}.json' loadable.
 */
AFRAME.registerComponent("tree-terrain", {
  schema: {
    filename: { type: "string" },
    elevation: { type: "boolean", default: false },
    elevation_data: { type: "string" },
    every_n_th_tree: {type: "number", default: 1},
  },

  init: function () {
    const planeEl = document.querySelector('#segmented-plane');
    if (planeEl.segmentsReady) {
      this.loadTrees();
    } else {
      planeEl.addEventListener('segments-ready', () => {
        this.loadTrees();
      }, { once: true });
    }
  },

  loadTrees: async function () {
    const treesContainer = this.el;

    this.data.spcdToCategory = {
      15: "pine", 81: "pine", 117: "pine", 119: "pine", 122: "pine", 127: "pine",
      202: "pine", 801: "pine", 805: "pine", 815: "pine", 312: "aspen",
      361: "aspen", 542: "aspen", 818: "oak", 821: "oak", 981: "oak", 1000: "ash",
    };

    this.data.spcdOptions = {
      0: "pine", 1: "ash", 2: "oak", 3: "aspen",
    }

    const planeEl = document.querySelector('#segmented-plane');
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
    treesContainer.treeDataList = []

    const outOfBounds = this.areTreesOutOfBounds(rows, planeEl.segLenW, planeEl.segLenH);
    // outOfBounds: true => coordinates are global
    console.log("out of bounds")
    let [x0, y0] = [0,0];
    if (outOfBounds) { //tree coordinates are global. 
      console.log( `Cooridinates are global. Calculating planar coordinates...`);
      const sw_corner = await this.readData("/data/coordinates/sw_corner_utm.txt");
      [x0, y0] = sw_corner.trim().split(',').map(Number);
    } else {
      console.log( `Cooridinates are planar...`);
    }
    console.log( `Approximately ${Math.floor(rows.length/this.data.every_n_th_tree)} Total Trees`)
    for (let i = 1; i < rows.length; i++) {
      const tree_csv_data = rows[i].split(',');
      if ( i % this.data.every_n_th_tree !==0 ) continue;
      const tree_id = tree_csv_data[0];
  
      let x, y;
      if (outOfBounds){
        x = (parseFloat(tree_csv_data[1]) - x0) / 2;
        y = (parseFloat(tree_csv_data[2]) - y0) / 2;
      } else {
        x = parseFloat(tree_csv_data[1]) / 2;
        y = parseFloat(tree_csv_data[2]) / 2;
      }

      if (this.isInsideRotatedBox(x, -(y - numRows + 1))) continue; // if the tree is in the barracks area for dolan
      const elevation = this.data.elevation ? this.getElevation(x, y, elevation_matrix) : 0;
      if (elevation === null) {
        continue;
      }

      const radius = tree_csv_data[6] ? parseFloat(tree_csv_data[6]) * .1 : .3;
      const height = tree_csv_data[3] ? parseFloat(tree_csv_data[3]) / 2 : 5;
      const species = this.data.spcdOptions[(i/this.data.every_n_th_tree)%4];
      const size = height < 3 ? 'xxsmall' : height < 9 ? 'xsmall' : height < 14 ? 'small' : height < 21 ? 'medium' : height < 31 ? 'large' : 'xlarge';
      const json_file = `${species}/${size}.json`;

      const tree = new Tree();
      const tree_json = await this.readData(`/assets/tree_jsons/${json_file}`);
      tree.options = JSON.parse(tree_json);
      
      const crownRatio = tree_csv_data[4] ? (height - parseFloat(tree_csv_data[4])) / height : .7;
      const crownDiameter = tree_csv_data[5] ? parseFloat(tree_csv_data[5]) : height * .35 ;
      
      tree.options.branch.radius["0"] = radius;
      tree.options.branch.length["0"] = (species !== "pine") ? height - tree.options.branch.length["1"] : height;
      tree.options.branch.start["1"] = crownRatio > 0 ? Math.max(0, 1 - crownRatio) : 0;
      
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
      treesContainer.treeDataList.push(treeData);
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