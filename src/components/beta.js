// Radius-based simplification as an A-Frame component.
// Toggles on/off from a DOM checkbox with id="treeBetaCB" (off by default).
// Classifies trees by distance to camera every `intervalMs` and swaps far trees
// to an instanced proxy (uniform-height cylinder+cone). Independent of species UI.

AFRAME.registerComponent('radius-simplifier', {
  schema: {
    radius: { type: 'number', default: 150 },
    intervalMs: { type: 'number', default: 1000 },   // run once per second
    center: { type: 'string', default: 'camera' }    // 'camera' or 'fixed'
    // If you ever want fixed: add vec3 schema like centerPos and use it when center === 'fixed'
  },

  init: function () {
    this.enabled = false;
    this._interval = null;

    // local caches / helpers
    this._proxy = null;           // struct with instanced meshes + maps
    this._tmp = {
      centerLocal: new THREE.Vector3(),
      worldCenter: new THREE.Vector3()
    };

    // Graceful wrappers to your fire helpers if present
    const noop = () => {};
    this._stash = (td) => (typeof window.stashAndExtinguish === 'function' ? window.stashAndExtinguish(td) : noop());
    this._reignite = (td) => (typeof window.maybeReignite === 'function' ? window.maybeReignite(td) : noop());

    // When all trees are loaded, wire the checkbox listener
    const onTreesReady = () => {
      const cb = document.getElementById('treeBetaCB');
      if (!cb) return; // if absent, feature stays off
      this._onCBChange = () => (cb.checked ? this._enable() : this._disable());
      cb.addEventListener('change', this._onCBChange);
      if (cb.checked) this._enable();
    };

    if (this.el.all_trees_loaded) {
      onTreesReady();
    } else {
      this.el.addEventListener('all-trees-loaded', onTreesReady, { once: true });
    }
  },

  remove: function () {
    this._disable();
    if (this._proxy && this._proxy.group && this._proxy.group.parent) {
      this._proxy.group.parent.remove(this._proxy.group);
    }
    this._proxy = null;
    const cb = document.getElementById('treeBetaCB');
    if (cb && this._onCBChange) cb.removeEventListener('change', this._onCBChange);
    this._onCBChange = null;
  },

  // ====== Internal: enable/disable ===================================================
  _enable: function () {
    if (this.enabled) return;
    this.enabled = true;

    // Lazily build proxies
    if (!this._proxy) this._initProxies();

    // Kick an immediate pass, then start interval
    this._applyOnce();
    const ms = Math.max(50, this.data.intervalMs | 0);
    this._interval = setInterval(() => this._applyOnce(), ms);
  },

  _disable: function () {
    if (!this.enabled) return;
    this.enabled = false;

    if (this._interval) {
      clearInterval(this._interval);
      this._interval = null;
    }

    // Remove all proxies, show originals, and restore any saved fires
    if (this._proxy) {
      const { idToIndex, trunkIM, crownIM } = this._proxy;
      // Clear maps/instances
      idToIndex.clear();
      this._proxy.indexToId.fill(undefined);
      this._proxy.activeCount = 0;
      trunkIM.count = 0;
      crownIM.count = 0;
      trunkIM.instanceMatrix.needsUpdate = true;
      crownIM.instanceMatrix.needsUpdate = true;

      // Reveal originals and maybe reignite
      this._eachTree((td) => {
        td._isFar = false;
        if (td.mesh) td.mesh.visible = true;
        this._reignite(td);
      });
    }
  },

  // ====== Internal: one pass classification =========================================
  _applyOnce: function () {
    if (!this.enabled || !this.el.object3D) return;

    const centerLocal = this._getCenterLocal();
    const r = this.data.radius;
    const r2 = r * r;

    const { addProxy, removeProxy, group } = this._proxy;
    group.visible = this.el.object3D.visible;

    this._eachTree((td) => {
      const p = td.pos; // local to trees entity
      const dx = p[0] - centerLocal.x;
      const dy = p[1] - centerLocal.y;
      const dz = p[2] - centerLocal.z;
      const far = (dx*dx + dy*dy + dz*dz) > r2;

      if (td._isFar === far) return; // no transition → no work

      if (far) {
        // Hide original, show proxy, stash burn
        addProxy(td);
        if (td.mesh && td.mesh.visible) td.mesh.visible = false;
        this._stash(td);
        td._isFar = true;
      } else {
        // Remove proxy, show original, maybe reignite
        removeProxy(td);
        if (td.mesh) td.mesh.visible = true;
        this._reignite(td);
        td._isFar = false;
      }
    });
  },

  // ====== Internal: center computation ==============================================
  _getCenterLocal: function () {
    // default: camera
    if (this.data.center === 'camera') {
      const scene = this.el.sceneEl;
      const cam = scene && scene.camera;
      if (cam) {
        this._tmp.worldCenter.setFromMatrixPosition(cam.matrixWorld);
        // convert world -> local of trees entity
        this._tmp.centerLocal.copy(this._tmp.worldCenter);
        this.el.object3D.worldToLocal(this._tmp.centerLocal);
        return this._tmp.centerLocal;
      }
    }
    // fallback to origin if camera is not ready
    return this._tmp.centerLocal.set(0, 0, 0);
  },

  // ====== Internal: iterate trees ====================================================
  _eachTree: function (cb) {
    const list = this.el.treeDataList;
    if (Array.isArray(list)) {
      for (let i = 0; i < list.length; i++) {
        const td = list[i];
        if (td) cb(td);
      }
      return;
    }
    // Fallback to scanning object3D children for userData.treeData
    const kids = this.el.object3D.children;
    for (let i = 0; i < kids.length; i++) {
      const td = kids[i]?.userData?.treeData;
      if (td) cb(td);
    }
  },

  // ====== Internal: proxies (instanced meshes) ======================================
  _initProxies: function () {
    // Count capacity from loaded trees
    let capacity = 0;
    this._eachTree(() => { capacity++; });

    // Geometries / materials (uniform height)
    const TRUNK_H = 6, TRUNK_R = 0.22;
    const CROWN_H = 4, CROWN_R = 1.0;

    const trunkGeo = new THREE.CylinderGeometry(TRUNK_R, TRUNK_R, TRUNK_H, 8);
    const crownGeo = new THREE.ConeGeometry(CROWN_R, CROWN_H, 8);

    const trunkMat = new THREE.MeshBasicMaterial({ color: 0x8b5a2b });
    const crownMat = new THREE.MeshBasicMaterial({ color: 0x2e8b57 });

    const trunkIM = new THREE.InstancedMesh(trunkGeo, trunkMat, capacity);
    const crownIM = new THREE.InstancedMesh(crownGeo, crownMat, capacity);
    trunkIM.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    crownIM.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    trunkIM.count = 0;
    crownIM.count = 0;

    const group = new THREE.Group();
    group.name = 'TreeRadiusProxies';
    group.add(trunkIM, crownIM);
    this.el.object3D.add(group);

    // Bookkeeping
    const idToIndex = new Map();
    const indexToId = new Array(capacity);
    let activeCount = 0;

    // Reusable transforms
    const tmpQuat = new THREE.Quaternion();
    const Mtrunk = new THREE.Matrix4();
    const Mcrown = new THREE.Matrix4();

    const setMatricesForTree = (td, index) => {
      // NOTE: td.pos is local array [x,y,z]
      const x = td.pos[0], y = td.pos[1], z = td.pos[2];

      // trunk centered vertically
      Mtrunk.identity()
        .makeRotationFromQuaternion(tmpQuat.set(0, 0, 0, 1))
        .setPosition(new THREE.Vector3(x, y + TRUNK_H * 0.5, z));

      // crown on top
      Mcrown.identity()
        .makeRotationFromQuaternion(tmpQuat.set(0, 0, 0, 1))
        .setPosition(new THREE.Vector3(x, y + TRUNK_H + CROWN_H * 0.5, z));

      trunkIM.setMatrixAt(index, Mtrunk);
      crownIM.setMatrixAt(index, Mcrown);
    };

    const addProxy = (td) => {
      if (idToIndex.has(td.id)) return;
      const index = activeCount;
      setMatricesForTree(td, index);

      idToIndex.set(td.id, index);
      indexToId[index] = td.id;

      activeCount++;
      trunkIM.count = activeCount;
      crownIM.count = activeCount;
      trunkIM.instanceMatrix.needsUpdate = true;
      crownIM.instanceMatrix.needsUpdate = true;
    };

    const removeProxy = (td) => {
      const index = idToIndex.get(td.id);
      if (index === undefined) return;

      const last = activeCount - 1;
      if (index !== last) {
        // move last into the gap
        trunkIM.getMatrixAt(last, Mtrunk);
        crownIM.getMatrixAt(last, Mcrown);
        trunkIM.setMatrixAt(index, Mtrunk);
        crownIM.setMatrixAt(index, Mcrown);

        const movedId = indexToId[last];
        indexToId[index] = movedId;
        idToIndex.set(movedId, index);
      }

      idToIndex.delete(td.id);
      indexToId[last] = undefined;

      activeCount--;
      trunkIM.count = activeCount;
      crownIM.count = activeCount;
      trunkIM.instanceMatrix.needsUpdate = true;
      crownIM.instanceMatrix.needsUpdate = true;
    };

    this._proxy = {
      group,
      trunkIM, crownIM,
      idToIndex, indexToId,
      get activeCount() { return activeCount; },
      set activeCount(v) { activeCount = v; },
      addProxy,
      removeProxy
    };
  }
});

import { Tree } from '@dgreenheck/ez-tree';

// Camera culling via a-camera's "far" when a checkbox is toggled.
// Default toggle checkbox id: "cameraCullCB" (unchecked = feature off).
// Attach this to your <a-camera> or any entity with a camera component.

AFRAME.registerComponent('camera-radius-culling', {
  schema: {
    radius:   { type: 'number', default: 150 },
    toggleId: { type: 'string', default: 'cameraCullCB' }
  },

  init: function () {
    this._onToggle = this._onToggle.bind(this);
    this._onCamReady = this._onCamReady.bind(this);
    this._enabled = false;
    this._origFar = null;

    // Wait for camera to exist, then finish setup.
    if (this.el.components.camera) {
      this._onCamReady();
    } else {
      this.el.addEventListener('componentinitialized', this._onCamReady);
    }
  },

  remove: function () {
    // Restore original far and remove listeners.
    if (this._enabled) this._apply(false);
    const cb = document.getElementById(this.data.toggleId);
    if (cb) cb.removeEventListener('change', this._onToggle);
    this.el.removeEventListener('componentinitialized', this._onCamReady);
  },

  update: function (oldData) {
    // If radius changes while enabled, reapply.
    if (this._enabled && oldData && oldData.radius !== this.data.radius) {
      this._apply(true);
    }
  },

  _onCamReady: function (e) {
    if (e && e.detail && e.detail.name !== 'camera') return;

    // Cache original far once.
    if (this._origFar == null) {
      const compVal = this.el.getAttribute('camera');
      if (compVal && typeof compVal.far === 'number') {
        this._origFar = compVal.far;
      } else {
        const camObj = this.el.getObject3D('camera');
        this._origFar = camObj && camObj.isCamera ? camObj.far : 1000;
      }
    }

    // Wire checkbox.
    const cb = document.getElementById(this.data.toggleId);
    if (!cb) return; // no toggle in DOM; feature stays inert

    cb.addEventListener('change', this._onToggle);
    if (cb.checked) this._apply(true);
  },

  _onToggle: function (e) {
    this._apply(!!e.target.checked);
  },

  _apply: function (on) {
    const far = on ? this.data.radius : this._origFar;

    // Set via A-Frame component API.
    const camAttrs = this.el.getAttribute('camera') || {};
    this.el.setAttribute('camera', Object.assign({}, camAttrs, { far }));

    // Also update the underlying THREE camera immediately.
    const camObj = this.el.getObject3D('camera');
    if (camObj && camObj.isCamera) {
      camObj.far = far;
      camObj.updateProjectionMatrix();
    }

    this._enabled = on;
  }
});

// AFRAME.registerComponent("tree-terrain", {
//   schema: {
//     filename: { type: "string" },
//     elevation: { type: "boolean", default: false },
//     elevation_data: { type: "string" },
//     every_n_th_tree: { type: "number", default: 1 },
//   },

//   init: function () {
//     const planeEl = document.querySelector('#segmented-plane');
//     if (planeEl.segmentsReady) {
//       this.loadTrees();
//     } else {
//       planeEl.addEventListener('segments-ready', () => this.loadTrees(), { once: true });
//     }
//   },

//   loadTrees: async function () {
//     const treesContainer = this.el;

//     // Caches / buckets for instancing
//     this.bucketPrototypes = new Map(); // bucketKey -> {branchesGeo, branchesMat, leavesGeo, leavesMat, flags}
//     this.assetTextCache = new Map();   // assetKey -> JSON text
//     this.bucketPositions = new Map();  // bucketKey -> Array<[x,y,z]>
//     this.bucketMeshes = new Map();     // bucketKey -> {branchesIM, leavesIM}
//     this.bucketCount = 0;

//     // species mappings
//     this.data.spcdToCategory = {
//       15: "pine", 81: "pine", 117: "pine", 119: "pine", 122: "pine", 127: "pine",
//       202: "pine", 801: "pine", 805: "pine", 815: "pine", 312: "aspen",
//       361: "aspen", 542: "aspen", 818: "oak", 821: "oak", 981: "oak", 1000: "ash",
//     };
//     this.data.spcdOptions = { 0: "pine", 1: "ash", 2: "oak", 3: "aspen" };

//     const planeEl = document.querySelector('#segmented-plane');

//     // Elevation
//     let elevation_matrix = [];
//     let numRows = 0;
//     if (this.data.elevation) {
//       const elevation_data = await this.readData(`/data/terrain/${this.data.elevation_data}`);
//       const elevation_arrays = elevation_data.trim().split('\n').slice(1).map(line => line.split(',').map(Number));
//       numRows = elevation_arrays.length;
//       const numCols = elevation_arrays[0].length;

//       elevation_matrix = Array.from({ length: numCols }, () => new Array(numRows).fill(0));
//       for (let row = 0; row < numRows; row++) {
//         for (let col = 0; col < numCols; col++) {
//           elevation_matrix[col][(numRows - 1) - row] = elevation_arrays[row][col];
//         }
//       }
//     }

//     // CSV
//     const data = await this.readData(`/data/trees/${this.data.filename}`);
//     const rows = data.trim().split('\n');
//     treesContainer.totalTrees = rows.length - 1;
//     treesContainer.treeCounter = 0;
//     treesContainer.treeDataList = [];

//     // bounds mode
//     const outOfBounds = this.areTreesOutOfBounds(rows, planeEl.segLenW, planeEl.segLenH);
//     let [x0, y0] = [0, 0];
//     if (outOfBounds) {
//       const sw_corner = await this.readData("/data/coordinates/sw_corner_utm.txt");
//       [x0, y0] = sw_corner.trim().split(',').map(Number);
//     }

//     console.log(`Approximately ${Math.floor(rows.length / this.data.every_n_th_tree)} Total Trees`);

//     // ---------- PASS 1: parse & bin; generate prototype once per bucket ----------
//     for (let i = 1; i < rows.length; i++) {
//       const tree_csv_data = rows[i].split(',');
//       if (i % this.data.every_n_th_tree !== 0) continue;

//       const tree_id = tree_csv_data[0];

//       let x, y;
//       if (outOfBounds) {
//         x = (parseFloat(tree_csv_data[1]) - x0) / 2;
//         y = (parseFloat(tree_csv_data[2]) - y0) / 2;
//       } else {
//         x = parseFloat(tree_csv_data[1]) / 2;
//         y = parseFloat(tree_csv_data[2]) / 2;
//       }

//       // barracks exclusion
//       if (this.isInsideRotatedBox(x, -(y - numRows + 1))) continue;

//       const elevation = this.data.elevation ? this.getElevation(x, y, elevation_matrix) : 0;
//       if (elevation === null) continue;

//       // per-tree attrs (unchanged)
//       const radius = tree_csv_data[6] ? parseFloat(tree_csv_data[6]) * .1 : .3;
//       const height = tree_csv_data[3] ? parseFloat(tree_csv_data[3]) / 2 : 5;
//       const species = this.data.spcdOptions[(i / this.data.every_n_th_tree) % 4];
//       const size =
//         height < 3  ? 'xxsmall' :
//         height < 9  ? 'xsmall'  :
//         height < 14 ? 'small'   :
//         height < 21 ? 'medium'  :
//         height < 31 ? 'large'   : 'xlarge';
//       const json_file = `${species}/${size}.json`;

//       const crownRatio = tree_csv_data[4] ? (height - parseFloat(tree_csv_data[4])) / height : .7;
//       const crownDiameter = tree_csv_data[5] ? parseFloat(tree_csv_data[5]) : height * .35;

//       // bucket key (species × integer height)
//       const bucketKey = `${species}|${Math.floor(height)}`;

//       // Ensure prototype exists (one generate per bucket)
//       if (!this.bucketPrototypes.has(bucketKey)) {
//         const assetKey = json_file;
//         let optionsText = this.assetTextCache.get(assetKey);
//         if (!optionsText) {
//           optionsText = await this.readData(`/assets/tree_jsons/${json_file}`);
//           this.assetTextCache.set(assetKey, optionsText);
//         }
//         const optionsObj = JSON.parse(optionsText);

//         const tree = new Tree();
//         tree.options = optionsObj;
//         tree.options.branch.radius["0"] = radius;
//         tree.options.branch.length["0"] = (species !== "pine") ? height - tree.options.branch.length["1"] : height;
//         tree.options.branch.start["1"] = crownRatio > 0 ? Math.max(0, 1 - crownRatio) : 0;

//         try {
//           tree.generate();
//         } catch (err) {
//           console.warn("Skipping bucket due to generate() error on first tree:", err);
//           // No prototype -> skip this tree (and re-attempt when another tree of this bucket appears)
//           continue;
//         }

//         const proto = {
//           branchesGeo: tree.branchesMesh.geometry,
//           branchesMat: tree.branchesMesh.material,
//           leavesGeo:   tree.leavesMesh.geometry,
//           leavesMat:   tree.leavesMesh.material,
//           flags: {
//             branchesCast: tree.branchesMesh.castShadow,
//             branchesRecv: tree.branchesMesh.receiveShadow,
//             leavesCast:   tree.leavesMesh.castShadow,
//             leavesRecv:   tree.leavesMesh.receiveShadow,
//           }
//         };
//         this.bucketPrototypes.set(bucketKey, proto);
//         this.bucketCount++;
//       }

//       // Record transform (position only for now)
//       const pos = [x, elevation, -(y - numRows + 1)];
//       let list = this.bucketPositions.get(bucketKey);
//       if (!list) {
//         list = [];
//         this.bucketPositions.set(bucketKey, list);
//       }
//       const instanceIndex = list.length;
//       list.push(pos);

//       // Tree data record (no .mesh; store bucket & instance index)
//       const treeData = {
//         id: `tree_${tree_id}`,
//         isBurning: false,
//         burnStage: 0,
//         fireEntities: [],
//         burnTimers: {},
//         pos: pos,
//         height: height,
//         crownDiameter: crownDiameter,
//         species: species,
//         bucketKey: bucketKey,
//         instanceIndex: instanceIndex
//       };

//       if (planeEl && planeEl.squareFaces) {
//         const sf_z = Math.floor(pos[2]);
//         const sf_x = Math.floor(pos[0]);
//         const squareFace = planeEl.squareFaces[sf_z]?.[sf_x];
//         if (squareFace) squareFace.trees.push(treeData);
//       }

//       treesContainer.treeDataList.push(treeData);
//       ++treesContainer.treeCounter;
//     }

//     function normalizeLeafMaterial(mat) {
//       // Handle material arrays (pick first for instancing)
//       const base = Array.isArray(mat) ? mat[0] : mat;
//       const m = base.clone();
//       // Common leaf settings that make instancing behave
//       if (m.transparent || m.alphaMap || m.opacity < 1) {
//         m.transparent = true;
//         if (m.alphaTest == null) m.alphaTest = 0.5; // cutout leaves
//         m.depthWrite = false;                        // avoid Z writing issues
//       }
//       m.side = THREE.DoubleSide;                     // quads visible both sides
//       m.needsUpdate = true;
//       return m;
//     }

//     // ---------- PASS 2: build InstancedMeshes per bucket and fill transforms ----------
//     const tmpMatrix = new THREE.Matrix4();
//     const tmpPos = new THREE.Vector3();
//     const tmpQuat = new THREE.Quaternion(); // identity rotation
//     const tmpScale = new THREE.Vector3(1, 1, 1); // exact clones for now

//     this.bucketPositions.forEach((positions, bucketKey) => {
//       const proto = this.bucketPrototypes.get(bucketKey);
//       if (!proto) return; // safety

//       // branches IM
//       const branchesIM = new THREE.InstancedMesh(proto.branchesGeo, proto.branchesMat, positions.length);
//       branchesIM.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
//       branchesIM.name = `branchesIM:${bucketKey}`;
//       branchesIM.castShadow = !!proto.flags.branchesCast;
//       branchesIM.receiveShadow = !!proto.flags.branchesRecv;

//       // leaves IM
//       const leafMat = normalizeLeafMaterial(proto.leavesMat);
//       const leavesIM = new THREE.InstancedMesh(proto.leavesGeo, leafMat, positions.length);
//       leavesIM.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
//       leavesIM.name = `leavesIM:${bucketKey}`;
//       leavesIM.castShadow = false;
//       leavesIM.receiveShadow = false;

//       // fill matrices
//       for (let idx = 0; idx < positions.length; idx++) {
//         const p = positions[idx];
//         tmpPos.set(p[0], p[1], p[2]);
//         tmpMatrix.compose(tmpPos, tmpQuat, tmpScale);
//         branchesIM.setMatrixAt(idx, tmpMatrix);
//         leavesIM.setMatrixAt(idx, tmpMatrix);
//       }
//       branchesIM.instanceMatrix.needsUpdate = true;
//       leavesIM.instanceMatrix.needsUpdate = true;
   

//       this.bucketMeshes.set(bucketKey, { branchesIM, leavesIM });

//       // add to scene once per bucket
//       treesContainer.object3D.add(branchesIM);
//       treesContainer.object3D.add(leavesIM);
//     });

//     console.log(`Finished trees with instancing. Total Trees Loaded: ${treesContainer.treeCounter}. Total Buckets: ${this.bucketCount}`);
//     treesContainer.all_trees_loaded = true;
//     treesContainer.emit('all-trees-loaded');
//   },

//   areTreesOutOfBounds: function (treeRows, boundW, boundH) {
//     const limitX = 2 * boundW;
//     const limitY = 2 * boundH;
//     for (let i = 1; i < treeRows.length; i++) {
//       const tree_csv_data = treeRows[i].split(',');
//       const x = parseFloat(tree_csv_data[1]);
//       const y = parseFloat(tree_csv_data[2]);
//       if (x > limitX || y > limitY) {
//         console.warn(`Warning: Tree ID ${tree_csv_data[0]} is out of bounds.`);
//         return true;
//       }
//     }
//     return false;
//   },

//   isInsideRotatedBox: function (px, pz) {
//     const polygon = [
//       [52.512, 86.047],
//       [60.458, 80.484],
//       [68.488, 91.953],
//       [60.542, 97.516]
//     ];

//     const n = polygon.length;
//     const eps = 1e-9;
//     let inside = false;

//     for (let i = 0, j = n - 1; i < n; j = i++) {
//       const xi = polygon[i][0], zi = polygon[i][1];
//       const xj = polygon[j][0], zj = polygon[j][1];

//       const cross = (xj - xi) * (pz - zi) - (zj - zi) * (px - xi);
//       if (Math.abs(cross) <= eps &&
//           px >= Math.min(xi, xj) - eps && px <= Math.max(xi, xj) + eps &&
//           pz >= Math.min(zi, zj) - eps && pz <= Math.max(zi, zj) + eps) {
//         return true;
//       }

//       const crosses = (zi > pz) !== (zj > pz);
//       if (crosses) {
//         const xInt = ((xj - xi) * (pz - zi)) / (zj - zi) + xi;
//         if (px < xInt) inside = !inside;
//       }
//     }
//     return inside;
//   },

//   readData: function (filename) {
//     return new Promise((resolve, reject) => {
//       THREE.Cache.enabled = true;
//       const loader = new THREE.FileLoader();
//       loader.load(filename, (data) => resolve(data), undefined, (error) => reject(error));
//     });
//   },

//   getElevation: function (x, y, elevationMatrix) {
//     const i = Math.floor(x);
//     const j = Math.floor(y);

//     if (
//       i < 0 || j < 0 ||
//       i + 1 >= elevationMatrix.length ||
//       j + 1 >= elevationMatrix[0].length
//     ) {
//       console.log(x, y);
//       console.log("tree out of bound");
//       return null;
//     }

//     const Q11 = elevationMatrix[i][j];
//     const Q21 = elevationMatrix[i + 1][j];
//     const Q12 = elevationMatrix[i][j + 1];
//     const Q22 = elevationMatrix[i + 1][j + 1];

//     const dx = x - i;
//     const dy = y - j;

//     const R1 = Q11 * (1 - dx) + Q21 * dx;
//     const R2 = Q12 * (1 - dx) + Q22 * dx;
//     const Z = R1 * (1 - dy) + R2 * dy;

//     return Z;
//   },
// });


