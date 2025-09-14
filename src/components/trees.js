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
    every_n_th_tree: { type: "number", default: 1 },
  },

  init: function () {
    const planeEl = document.querySelector('#segmented-plane');
    if (planeEl.segmentsReady) {
      this.loadTrees();
    } else {
      planeEl.addEventListener('segments-ready', () => this.loadTrees(), { once: true });
    }
  },

  loadTrees: async function () {
    const treesContainer = this.el;

    // Caches / buckets for instancing
    this.bucketPrototypes = new Map(); // bucketKey -> {branchesGeo, branchesMat, leavesGeo, leavesMat, flags}
    this.assetTextCache = new Map();   // assetKey -> JSON text
<<<<<<< HEAD
    this.bucketTrees = new Map();
    this.bucketPositions = new Map();  // bucketKey -> Array<[x,y,z]>
    this.bucketMeshes = new Map();     // bucketKey -> {branchesIM, leavesIM}
    this.treeById = new Map();
=======
    this.bucketPositions = new Map();  // bucketKey -> Array<[x,y,z]>
    this.bucketMeshes = new Map();     // bucketKey -> {branchesIM, leavesIM}
>>>>>>> 0dde061 (added opacity)
    this.bucketCount = 0;

    // species mappings
    this.data.spcdToCategory = {
      15: "pine", 81: "pine", 117: "pine", 119: "pine", 122: "pine", 127: "pine",
      202: "pine", 801: "pine", 805: "pine", 815: "pine", 312: "aspen",
      361: "aspen", 542: "aspen", 818: "oak", 821: "oak", 981: "oak", 1000: "ash",
    };
    this.data.spcdOptions = { 0: "pine", 1: "ash", 2: "oak", 3: "aspen" };

    const planeEl = document.querySelector('#segmented-plane');

    // Elevation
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

    // CSV
    const data = await this.readData(`/data/trees/${this.data.filename}`);
    const rows = data.trim().split('\n');
    treesContainer.totalTrees = rows.length - 1;
    treesContainer.treeCounter = 0;
    treesContainer.treeDataList = [];

    // bounds mode
    const outOfBounds = this.areTreesOutOfBounds(rows, planeEl.segLenW, planeEl.segLenH);
    let [x0, y0] = [0, 0];
    if (outOfBounds) {
      const sw_corner = await this.readData("/data/coordinates/sw_corner_utm.txt");
      [x0, y0] = sw_corner.trim().split(',').map(Number);
    }

    console.log(`Approximately ${Math.floor(rows.length / this.data.every_n_th_tree)} Total Trees`);

    // ---------- PASS 1: parse & bin; generate prototype once per bucket ----------
    for (let i = 1; i < rows.length; i++) {
      const tree_csv_data = rows[i].split(',');
      if (i % this.data.every_n_th_tree !== 0) continue;

      const tree_id = tree_csv_data[0];

      let x, y;
      if (outOfBounds) {
        x = (parseFloat(tree_csv_data[1]) - x0) / 2;
        y = (parseFloat(tree_csv_data[2]) - y0) / 2;
      } else {
        x = parseFloat(tree_csv_data[1]) / 2;
        y = parseFloat(tree_csv_data[2]) / 2;
      }

      // barracks exclusion
      if (this.isInsideRotatedBox(x, -(y - numRows + 1))) continue;

      const elevation = this.data.elevation ? this.getElevation(x, y, elevation_matrix) : 0;
      if (elevation === null) continue;

      // per-tree attrs (unchanged)
      const radius = tree_csv_data[6] ? parseFloat(tree_csv_data[6]) * .1 : .3;
      const height = tree_csv_data[3] ? parseFloat(tree_csv_data[3]) / 2 : 5;
      const species = this.data.spcdOptions[(i / this.data.every_n_th_tree) % 4];
      const size =
        height < 3  ? 'xxsmall' :
        height < 9  ? 'xsmall'  :
        height < 14 ? 'small'   :
        height < 21 ? 'medium'  :
        height < 31 ? 'large'   : 'xlarge';
      const json_file = `${species}/${size}.json`;

      const crownRatio = tree_csv_data[4] ? (height - parseFloat(tree_csv_data[4])) / height : .7;
      const crownDiameter = tree_csv_data[5] ? parseFloat(tree_csv_data[5]) : height * .35;

      // bucket key (species × integer height)
      const bucketKey = `${species}|${Math.floor(height)}`;

      // Ensure prototype exists (one generate per bucket)
      if (!this.bucketPrototypes.has(bucketKey)) {
        const assetKey = json_file;
        let optionsText = this.assetTextCache.get(assetKey);
        if (!optionsText) {
          optionsText = await this.readData(`/assets/tree_jsons/${json_file}`);
          this.assetTextCache.set(assetKey, optionsText);
        }
        const optionsObj = JSON.parse(optionsText);

        const tree = new Tree();
        tree.options = optionsObj;
        tree.options.branch.radius["0"] = radius;
        tree.options.branch.length["0"] = (species !== "pine") ? height - tree.options.branch.length["1"] : height;
        tree.options.branch.start["1"] = crownRatio > 0 ? Math.max(0, 1 - crownRatio) : 0;

        try {
          tree.generate();
        } catch (err) {
          console.warn("Skipping bucket due to generate() error on first tree:", err);
          // No prototype -> skip this tree (and re-attempt when another tree of this bucket appears)
          continue;
        }

        const proto = {
          branchesGeo: tree.branchesMesh.geometry,
          branchesMat: tree.branchesMesh.material,
          leavesGeo:   tree.leavesMesh.geometry,
          leavesMat:   tree.leavesMesh.material,
          flags: {
            branchesCast: tree.branchesMesh.castShadow,
            branchesRecv: tree.branchesMesh.receiveShadow,
            leavesCast:   tree.leavesMesh.castShadow,
            leavesRecv:   tree.leavesMesh.receiveShadow,
          }
        };
        this.bucketPrototypes.set(bucketKey, proto);
        this.bucketCount++;
      }

      // Record transform (position only for now)
      const pos = [x, elevation, -(y - numRows + 1)];
      let list = this.bucketPositions.get(bucketKey);
      if (!list) {
        list = [];
        this.bucketPositions.set(bucketKey, list);
      }
      const instanceIndex = list.length;
      list.push(pos);

      // Tree data record (no .mesh; store bucket & instance index)
      const treeData = {
        id: `tree_${tree_id}`,
        isBurning: false,
        burnStage: 0,
        fireEntities: [],
        burnTimers: {},
        pos: pos,
        height: height,
        crownDiameter: crownDiameter,
        species: species,
        bucketKey: bucketKey,
<<<<<<< HEAD
        instanceIndex: instanceIndex,
        hiddenBy: null
=======
        instanceIndex: instanceIndex
>>>>>>> 0dde061 (added opacity)
      };

      if (planeEl && planeEl.squareFaces) {
        const sf_z = Math.floor(pos[2]);
        const sf_x = Math.floor(pos[0]);
        const squareFace = planeEl.squareFaces[sf_z]?.[sf_x];
        if (squareFace) squareFace.trees.push(treeData);
      }

<<<<<<< HEAD
      // add all trees in current bucket to bucketTrees
      let arr = this.bucketTrees.get(bucketKey);
      if (!arr) this.bucketTrees.set(bucketKey, (arr = []));
      arr.push(treeData);

      treesContainer.treeDataList.push(treeData);
      this.treeById.set(treeData.id, treeData);
=======
      treesContainer.treeDataList.push(treeData);
>>>>>>> 0dde061 (added opacity)
      ++treesContainer.treeCounter;
    }

    function normalizeLeafMaterial(mat) {
      // Handle material arrays (pick first for instancing)
      const base = Array.isArray(mat) ? mat[0] : mat;
      const m = base.clone();
      // Common leaf settings that make instancing behave
      if (m.transparent || m.alphaMap || m.opacity < 1) {
        m.transparent = true;
        if (m.alphaTest == null) m.alphaTest = 0.5; // cutout leaves
        m.depthWrite = false;                        // avoid Z writing issues
      }
      m.side = THREE.DoubleSide;                     // quads visible both sides
      m.needsUpdate = true;
      return m;
    }

    // ---------- PASS 2: build InstancedMeshes per bucket and fill transforms ----------
    const tmpMatrix = new THREE.Matrix4();
    const tmpPos = new THREE.Vector3();
    const tmpQuat = new THREE.Quaternion(); // identity rotation
    const tmpScale = new THREE.Vector3(1, 1, 1); // exact clones for now

    this.bucketPositions.forEach((positions, bucketKey) => {
      const proto = this.bucketPrototypes.get(bucketKey);
      if (!proto) return; // safety

      // Make unique geometries so we can attach per-instance attributes
      const branchesGeo = proto.branchesGeo.clone();
      const leavesGeo   = proto.leavesGeo.clone();

      // Per-instance "char" factor [0..1], start at 0
      const aCharB = new THREE.InstancedBufferAttribute(new Float32Array(positions.length).fill(0), 1);
      const aCharL = new THREE.InstancedBufferAttribute(new Float32Array(positions.length).fill(0), 1);
<<<<<<< HEAD
      const aHideB  = new THREE.InstancedBufferAttribute(new Float32Array(positions.length).fill(0), 1);
      const aHideL  = new THREE.InstancedBufferAttribute(new Float32Array(positions.length).fill(0), 1);

      branchesGeo.setAttribute('aChar', aCharB);
      leavesGeo.setAttribute('aChar', aCharL);
      branchesGeo.setAttribute('aHide', aHideB);
      leavesGeo.setAttribute('aHide', aHideL);
=======
      branchesGeo.setAttribute('aChar', aCharB);
      leavesGeo.setAttribute('aChar', aCharL);
>>>>>>> 0dde061 (added opacity)

      // Materials (clone so the shader patch doesn't leak to other meshes)
      const branchesMat = proto.branchesMat.clone();
      const leavesMat   = normalizeLeafMaterial(proto.leavesMat); // already returns a clone

<<<<<<< HEAD
      addCharAndHideShader(branchesMat);
      addCharAndHideShader(leavesMat);
=======
      addCharShader(branchesMat);
      addCharShader(leavesMat);
>>>>>>> 0dde061 (added opacity)

      // branches IM
      const branchesIM = new THREE.InstancedMesh(branchesGeo, branchesMat, positions.length);
      branchesIM.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      branchesIM.name = `branchesIM:${bucketKey}`;
      branchesIM.castShadow = !!proto.flags.branchesCast;
      branchesIM.receiveShadow = !!proto.flags.branchesRecv;

      // leaves IM
      const leavesIM = new THREE.InstancedMesh(leavesGeo, leavesMat, positions.length);
      leavesIM.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      leavesIM.name = `leavesIM:${bucketKey}`;
      leavesIM.castShadow = false;
      leavesIM.receiveShadow = false;

      // fill matrices
      for (let idx = 0; idx < positions.length; idx++) {
        const p = positions[idx];
        tmpPos.set(p[0], p[1], p[2]);
        tmpMatrix.compose(tmpPos, tmpQuat, tmpScale);
        branchesIM.setMatrixAt(idx, tmpMatrix);
        leavesIM.setMatrixAt(idx, tmpMatrix);
      }
      branchesIM.instanceMatrix.needsUpdate = true;
      leavesIM.instanceMatrix.needsUpdate = true;

      // Save handles so fire-manager can tweak per-instance char later
      this.bucketMeshes.set(bucketKey, {
        branchesIM, leavesIM,
        aCharBranches: aCharB,
<<<<<<< HEAD
        aCharLeaves:   aCharL,
        aHideBranches: aHideB,
        aHideLeaves:   aHideL
=======
        aCharLeaves:   aCharL
>>>>>>> 0dde061 (added opacity)
      });

      // add to scene once per bucket
      treesContainer.object3D.add(branchesIM);
      treesContainer.object3D.add(leavesIM);
    });

    console.log(`Finished trees with instancing. Total Trees Loaded: ${treesContainer.treeCounter}. Total Buckets: ${this.bucketCount}`);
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

  readData: function (filename) {
    return new Promise((resolve, reject) => {
      THREE.Cache.enabled = true;
      const loader = new THREE.FileLoader();
      loader.load(filename, (data) => resolve(data), undefined, (error) => reject(error));
    });
  },
  
  getElevation: function (x, y, elevationMatrix) {
    const i = Math.floor(x);
    const j = Math.floor(y);

    if (
      i < 0 || j < 0 ||
      i + 1 >= elevationMatrix.length ||
      j + 1 >= elevationMatrix[0].length
    ) {
      console.log(x, y);
      console.log("tree out of bound");
      return null;
    }

    const Q11 = elevationMatrix[i][j];
    const Q21 = elevationMatrix[i + 1][j];
    const Q12 = elevationMatrix[i][j + 1];
    const Q22 = elevationMatrix[i + 1][j + 1];

    const dx = x - i;
    const dy = y - j;

    const R1 = Q11 * (1 - dx) + Q21 * dx;
    const R2 = Q12 * (1 - dx) + Q22 * dx;
    const Z = R1 * (1 - dy) + R2 * dy;

    return Z;
  },
});


// add aChar (charring) and aHide (per-instance discard) to material
function addCharAndHideShader(mat) {
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader =
      'attribute float aChar; attribute float aHide; varying float vChar; varying float vHide;\n' +
      shader.vertexShader.replace('void main() {', 'void main() { vChar = aChar; vHide = aHide;');

    shader.fragmentShader =
      'varying float vChar; varying float vHide;\n' +
      shader.fragmentShader
        .replace(
          '#include <alphatest_fragment>',
          'if (vHide > 0.5) { discard; }\n#include <alphatest_fragment>'
        )
        .replace(
          '#include <dithering_fragment>',
          `
            vec3 c = gl_FragColor.rgb;
            float f = clamp(vChar, 0.0, 1.0);
            float g = dot(c, vec3(0.299, 0.587, 0.114));
            vec3 desat = mix(c, vec3(g), f * 0.8);
            vec3 dark  = mix(desat, vec3(0.0), f * 0.75);
            vec3 tint  = vec3(0.12, 0.09, 0.07);
            c = mix(dark, tint, f * 0.25);
            gl_FragColor = vec4(c, gl_FragColor.a);
            #include <dithering_fragment>
          `
        );
  };
  mat.needsUpdate = true;
}

//set a char value to instance[index] in the mesh
export function setChar(attr, index, value) {
  if (!attr) return;
  const v = Math.min(1, Math.max(0, value));
  if (attr.getX(index) === v) return; // tiny optimization
  attr.setX(index, v);
  attr.needsUpdate = true;
}

/**
 * setSpeciesBucketsVisible
 *
 * Toggle visibility of all tree buckets for a given species.
 *
 * @param {Object} tt       The tree-terrain component instance. Expected to have:
 *                          - bucketMeshes: Map of bucketKey -> { branchesIM, leavesIM }
 *                          - bucketTrees:  Map of bucketKey -> Array<treeData>
 *                          - hideBucket(): function to mark trees hidden by a reason.
 *
 * @param {string} species  The species name (e.g., "oak", "pine") used as the bucketKey prefix.
 *
 * @param {boolean} show    Whether to show (true) or hide (false) all buckets for this species.
 *
 * @returns {void}          This function does not return anything. It mutates:
 *                          - Mesh visibility for affected buckets.
 *                          - Each treeData.hiddenBy field for affected trees.
 */
export function setSpeciesBucketsVisible(tt, species, show) {
  if (!tt?.bucketMeshes) return;
  const prefix = species + '|';

  // Hide a bucket of trees
  function hideBucket(tt, bucketKey, reason) {
    const arr = tt.bucketTrees.get(bucketKey);
    if (!arr) return;

    for (let i = 0; i < arr.length; i++) {
      const tree = arr[i];
      if (tree.hiddenBy === null) {
        tree.hiddenBy = reason;
      }
    }
  }

  for (const [key, meshes] of tt.bucketMeshes) {
    if (!key.startsWith(prefix)) continue;

    if (meshes.branchesIM) meshes.branchesIM.visible = show;
    if (meshes.leavesIM)   meshes.leavesIM.visible   = show;

    // update tree records for this bucket
    if (!show) {
      // hiding → mark trees with species
      hideBucket(tt, key, 'species');
    } else {
      // showing → clear hiddenBy back to null
      const arr = tt.bucketTrees?.get(key);
      if (arr) {
        for (let i = 0; i < arr.length; i++) {
          if (arr[i].hiddenBy === 'species') {
            arr[i].hiddenBy = null;
          }
        }
      }
    }
  }
}


/**
 * Hide a single tree by ID (visual + reason).
 * Expects: tt.treeById (Map) OR tt.el.treeDataList as Map keyed by id.
 */
export function hideTreeById(tt, treeId, reason = "reason_not_provided") {
  const tree = tt.treeById?.get(treeId) ?? tt.el?.treeDataList?.get?.(treeId);
  if (!tree) return false;

  const bucket = tt.bucketMeshes.get(tree.bucketKey);
  if (!bucket) return false;

  const i = tree.instanceIndex;
  if (bucket.aHideBranches) { bucket.aHideBranches.array[i] = 1; bucket.aHideBranches.needsUpdate = true; }
  if (bucket.aHideLeaves)   { bucket.aHideLeaves.array[i]   = 1; bucket.aHideLeaves.needsUpdate   = true; }

  tree.hiddenBy = reason;
  return true;
}

/** Show a single tree by ID (visual + reason reset). */
export function showTreeById(tt, treeId, reason) {
  const tree = tt.treeById?.get(treeId) ?? tt.el?.treeDataList?.get?.(treeId);
  if (!tree) return false;
  if (tree.hiddenBy !== reason) return false;

  const bucket = tt.bucketMeshes.get(tree.bucketKey);
  if (!bucket) return false;

  const i = tree.instanceIndex;
  if (bucket.aHideBranches) { bucket.aHideBranches.array[i] = 0; bucket.aHideBranches.needsUpdate = true; }
  if (bucket.aHideLeaves)   { bucket.aHideLeaves.array[i]   = 0; bucket.aHideLeaves.needsUpdate   = true; }

  tree.hiddenBy = null;
  return true;
}

