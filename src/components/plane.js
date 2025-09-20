import { computeBoundsTree, disposeBoundsTree, acceleratedRaycast } from 'three-mesh-bvh'

/**
 * Component: input-data-from-file
 *
 * Purpose:
 *   Loads a terrain text file, parses the first line for segment dimensions, stores the remaining
 *   elevation data on the entity, configures the plane geometry accordingly, and emits 'segments-ready'.
 *
 * Schema:
 *   - filename {string}  File name under '/data/terrain/' to fetch and parse. Default: 'inputdata.txt'.
 *
 * Preconditions:
 *   - Attached to the entity with id 'segmented-plane'.
 *   - A-Frame scene is initialized (this.el.sceneEl exists).
 *   - Browser supports fetch, and GET to '/data/terrain/{filename}' is allowed (same-origin/CORS).
 *   - File is non-empty, contains at least one newline, and its first line has two integers:
 *     segments_height and segments_width (whitespace-separated). Remainder of the file is essentially
 *     a heightmap (also whitespace-separated).
 *   - The entity permits setting its 'geometry' component (primitive 'plane').
 */
AFRAME.registerComponent("input-data-from-file", {
  schema: {
    filename: { type: "string", default: "inputdata.txt" },
  },

  init: async function () {
    if (this.el.id !== "segmented-plane") {
      console.error("Entity must have id='segmented-plane' but got:", this.el.id);
    } 

    const response = await fetch(`/data/terrain/${this.data.filename}`);
    if (!response.ok) {
      console.error("HTTP error:", response.status);
    } 

    let data = await response.text();
    if (!data) {
      console.error("No data read from file");
    }

    const firstNewlineIdx = data.indexOf("\n");
    if (firstNewlineIdx === -1) {
      console.error("File does not contain a newline; cannot parse segments!");
      return;
    }

    const firstLine = data.substring(0, firstNewlineIdx).trim().split(' ');
    const segments_height = parseInt(firstLine[0]);
    const segments_width = parseInt(firstLine[1]);

    if (isNaN(segments_height) || isNaN(segments_width)) {
      console.error("Cannot parse the first line as integer segments:", firstLine);
      return;
    } 

    data = data.substring(firstNewlineIdx + 1);
    if (!data) {
      console.error("No elevation data found after removing first line");
    } 

    this.el.remainingElevationData = data;
    this.el.segLenH = segments_height;
    this.el.segLenW = segments_width;

    this.el.setAttribute("geometry", {
      primitive: "plane",
      segmentsHeight: segments_height,
      segmentsWidth: segments_width,
      width: segments_height,
      height: segments_width
    });
    if (!this.el.getAttribute('geometry')) {
      console.error("Failed to set geometry on entity");
    } 
    this.segmentsReady = true;
    this.el.emit('segments-ready');
  },
});

/**
 * Component: add-elevation
 *
 * Purpose:
 *   Converts parsed elevation text into a height-mapped plane. Rebuilds indexed geometry,
 *   assigns UVs, constructs per-cell metadata (squareFaces), rotates the mesh upright,
 *   teleports the camera to a corner, and emits 'plane-completed'.
 *
 * Schema:
 *   None.
 *
 * Preconditions:
 *   - Attached to the entity with id 'segmented-plane'.
 *   - A-Frame scene is initialized (this.el.sceneEl exists).
 *   - window.THREE is available (BufferGeometry, BufferAttribute, Vector3).
 *   - The same entity has 'input-data-from-file' which has:
 *       • emitted 'segments-ready',
 *       • set numeric segLenH and segLenW,
 *       • provided remainingElevationData as a newline/comma-separated list of heights
 *         matching segLenH * segLenW.
 *   - The entity’s geometry has been set to a plane so that getObject3D('mesh') returns a mesh
 *     by the time modifyVertices() runs.
 */
AFRAME.registerComponent("add-elevation", {
  init: function () {
    const el = this.el;
    if (this.el.id !== "segmented-plane") {
      console.error("Entity must have id='segmented-plane' but got:", this.el.id);
    }

    if (!el.components['input-data-from-file']) {
      console.error("Missing 'input-data-from-file' component");
    } 

    if (el.components['input-data-from-file'] && el.components['input-data-from-file'].segmentsReady) {
      this.modifyVertices();
    } else {
      el.addEventListener('segments-ready', () => this.modifyVertices());
    }
  },

  modifyVertices: function () {
    if (typeof this.el.segLenH !== 'number' || isNaN(this.el.segLenH) || typeof this.el.segLenW !== 'number' || isNaN(this.el.segLenW)) {
      console.error("this.el.segLen is invalid:", this.el.segLenH, this.el.segLenW);
    } 

    const mesh = this.el.getObject3D("mesh");
    if (!mesh) {
      console.error("Mesh not found");
      return;
    } 
    const segLenH = this.el.segLenH;
    const segLenW = this.el.segLenW;
    const elevationData = this.el.remainingElevationData.split(/[\n,]+/).map(x => parseFloat(x));
    this.el.remainingElevationData = elevationData;

    //loading positions
    const positions = new Float32Array(segLenH * segLenW * 3);
    let p = 0;
    for (let r = 0; r < segLenH; r++) {
      for (let c = 0; c < segLenW; c++) {
        const h = elevationData[r * segLenW + c];
        positions[p++] = c;
        positions[p++] = h;
        positions[p++] = r;
      }
    }

    //setting indices
    const indices = new Uint32Array((segLenH - 1) * (segLenW - 1) * 6);
    this.el.squareFaces = Array.from({ length: segLenH - 1 }, () =>
      Array.from({ length: segLenW - 1 }, () => null)
    );
    let k = 0;
    for (let r = 0; r < segLenH - 1; r++) {
      for (let c = 0; c < segLenW - 1; c++) {
        const i00 = r * segLenW + c;      
        const i10 = i00 + 1;
        const i01 = (r + 1) * segLenW + c;
        const i11 = i01 + 1;
        indices[k++] = i00; indices[k++] = i01; indices[k++] = i10;
        indices[k++] = i10; indices[k++] = i01; indices[k++] = i11;

        const h00 = elevationData[r * segLenW + c];
        const h10 = elevationData[r * segLenW + (c + 1)];
        const h01 = elevationData[(r + 1) * segLenW + c];
        const h11 = elevationData[(r + 1) * segLenW + (c + 1)];
        const centerHeight = (h00 + h10 + h01 + h11) / 4;

        const face = {
          id:   `squareFace_${r}_${c}`,
          row:  r,
          col:  c,
          pos:  [c + 0.5, centerHeight, r + 0.5],
          trees:  [],
          temp:   0,
          onFire: false,
          isBurning: false,
          burnStage: -1,
          fireEntities: [],
          burnTimers: {}
        };
        this.el.squareFaces[r][c] = face;
      }
    }

    // adding UVs for texture
    const uvs = new Float32Array(segLenH * segLenW * 2);
    let u = 0;
    for (let r = 0; r < segLenH; r++) {
      for (let c = 0; c < segLenW; c++) {
        uvs[u++] = c / (segLenW - 1);   // U
        uvs[u++] = r / (segLenH - 1);   // V
      }
    }

    // adding everything together into a new geometry
    const newGeo = new THREE.BufferGeometry();
    newGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    newGeo.setAttribute('uv',       new THREE.BufferAttribute(uvs, 2));
    newGeo.setIndex(new THREE.BufferAttribute(indices, 1));
    newGeo.computeVertexNormals();

    // assign new geometry to mesh
    mesh.geometry?.dispose?.();        // free previous geometry if present
    mesh.geometry = newGeo;
    mesh.geometry.attributes.position.needsUpdate = true;
    mesh.rotation.x = -Math.PI / 2;   // rotate plane
    mesh.updateMatrixWorld(true);

    // move camera up to the plane
    const camEl = document.querySelector('#player-rig');
    if (camEl) {
      const cornerIdx = (segLenW * (segLenH - 1)) * 3;   
      const localCorner = new THREE.Vector3(
        positions[cornerIdx + 0],
        positions[cornerIdx + 1],
        positions[cornerIdx + 2]
      );
      const worldCorner = mesh.localToWorld(localCorner);
      this.el.spawnCorner = worldCorner;
      camEl.setAttribute('position', {
        x: worldCorner.x,
        y: worldCorner.y + 0.8,
        z: worldCorner.z
      });
    }
      
    const cam = document.querySelector('a-scene').camera;
    if (cam) cam.layers.enable(2);

    const applyLayers = () => this.el.object3D.traverse(o => o.layers.set(2));
    applyLayers();
    this.el.emit('plane-completed');
    this.hasFinished = true;

  },
});

/**
 * Component: simple-navmesh-constraint
 *
 * Purpose:
 *   Keeps an entity sliding along terrain by raycasting downward and snapping to the first
 *   eligible surface each frame; uses BVH-accelerated raycasts when available.
 *
 * Schema:
 *   - enabled {boolean}   Toggles the constraint on/off each tick. Default: true.
 *   - fall {number}       Extra downward probe distance beyond stand height, in world units. Default: 0.5.
 *   - height {number}     Desired stand height above the hit surface (e.g., character eye height). Default: 0.8.
 *   - exclude {string}    CSS selector of elements to ignore as hit surfaces.
 *   - xzOrigin {string}   Optional child selector used as movement origin; if empty, the entity itself is used.
 *
 * Preconditions:
 *   - Global THREE is available (Vector3, Raycaster).
 *   - BVH helpers from three-mesh-bvh are defined in scope before init:
 *       computeBoundsTree, disposeBoundsTree, acceleratedRaycast.
 *   - The constrained entity has an object3D that can be repositioned every tick.
 *   - To actually constrain to terrain: an element '#segmented-plane' exists, has a Mesh with geometry,
 *     and has emitted 'plane-completed' (or is already finished) so BVH building can run.
 *   - If 'xzOrigin' is provided, the queried child exists and has an object3D; its parent exists.
 */
AFRAME.registerComponent('simple-navmesh-constraint', {
  schema: {
    enabled: { default: true },
    navmesh: { default: '' },
    fall: { default: 0.5 },
    height: { default: 0 },
    exclude: { default: '' },
    xzOrigin: { default: '' }
  },

  init: function () {
    // ---- BVH: patch THREE once ----
    this._patchThreeForBVH();

    const planeEl = document.querySelector('#segmented-plane');
    if (!planeEl) {
      console.warn('simple-navmesh-constraint: #segmented-plane not found in DOM!');
    }

    if (planeEl && !planeEl.hasFinished) {
      planeEl.addEventListener('plane-completed', () => {
        this.planeReady = true;
        this.updateNavmeshEntities();
        this._buildBVHForNavmesh();       // <-- build BVH when ready
      }, { once: true });
    } else {
      this.planeReady = true;
      this.updateNavmeshEntities();
      this._buildBVHForNavmesh();         // <-- build BVH immediately
    }

    this.onSceneUpdated = this.onSceneUpdated.bind(this);
    this.el.sceneEl.addEventListener('child-attached', this.onSceneUpdated);
    this.el.sceneEl.addEventListener('child-detached', this.onSceneUpdated);

    this.objects = [];
    this.excludes = [];
    this._bvhMeshes = [];
  },

  remove: function () {
    this.el.sceneEl.removeEventListener('child-attached', this.onSceneUpdated);
    this.el.sceneEl.removeEventListener('child-detached', this.onSceneUpdated);
    this._disposeBVH();
  },

  onSceneUpdated: function (evt) {
    if (this.entitiesChanged) return;

    const navmeshSelector = this.data.navmesh;
    const excludeSelector = this.data.exclude;

    if (!navmeshSelector && !excludeSelector) return;

    if (navmeshSelector && navmeshSelector.length > 0 && evt.detail.el.matches(navmeshSelector)) {
      this.entitiesChanged = true;
    }

    if (excludeSelector && excludeSelector.length > 0 && evt.detail.el.matches(excludeSelector)) {
      this.entitiesChanged = true;
    }
  },

  // ---- BVH helpers ----
  _patchThreeForBVH: function () {
    const THREE = AFRAME.THREE || window.THREE;
    if (!THREE) return;

    // Idempotent patch
    if (!THREE.BufferGeometry.prototype.computeBoundsTree) {
      THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
      THREE.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
    }
    if (THREE.Mesh.prototype.raycast !== acceleratedRaycast) {
      THREE.Mesh.prototype.raycast = acceleratedRaycast;
    }
  },

  _buildBVHForNavmesh: function () {
    const planeEl = document.querySelector('#segmented-plane');
    if (!planeEl || !planeEl.object3D) return;

    // Build BVH for every Mesh under the segmented plane
    const meshes = [];
    planeEl.object3D.traverse(obj => {
      if (obj.isMesh && obj.geometry && !obj.geometry.boundsTree) {
        // Some A-Frame geometries are BufferGeometry already
        try {
          obj.geometry.computeBoundsTree();
          meshes.push(obj);
        } catch (e) {
          console.warn('BVH build failed for mesh', obj, e);
        }
      }
    });
    this._bvhMeshes = meshes;
    this._bvhReady = true;
  },

  _disposeBVH: function () {
    if (!this._bvhMeshes) return;
    for (const m of this._bvhMeshes) {
      if (m && m.geometry && m.geometry.disposeBoundsTree) {
        try { m.geometry.disposeBoundsTree(); } catch {}
      }
    }
    this._bvhMeshes.length = 0;
    this._bvhReady = false;
  },

  updateNavmeshEntities: function () {
    if (!this.planeReady) return;
    this.objects.length = 0;
    this.excludes.length = 0;

    const planeEl = document.querySelector('#segmented-plane');
    if (planeEl) this.objects.push(planeEl.object3D);

    if (this.data.exclude.length > 0) {
      for (const excluded of document.querySelectorAll(this.data.exclude)) {
        this.objects.push(excluded.object3D);
        this.excludes.push(excluded);
      }
    }

    this.entitiesChanged = false;
  },

  update: function () {
    this.lastPosition = null;
    this.xzOrigin = this.data.xzOrigin ? this.el.querySelector(this.data.xzOrigin) : this.el;
    this.updateNavmeshEntities();
  },

  tick: (function () {
    const nextPosition = new THREE.Vector3();
    const tempVec = new THREE.Vector3();
    const scanPattern = [
      [0,1],[0,0.5],[30,0.4],[-30,0.4],[60,0.2],[-60,0.2],[80,0.06],[-80,0.06],
    ];
    const down = new THREE.Vector3(0,-1,0);
    const raycaster = new THREE.Raycaster();
    raycaster.layers.enable(2);
    raycaster.firstHitOnly = true; // <-- BVH fast-path (returns earliest hit)
    const gravity = -1;
    const maxYVelocity = 0.5;
    const results = [];
    let yVel = 0;
    let firstTry = true;

    return function tick(time, delta) {
      if (this.data.enabled === false) return;
      if (this.entitiesChanged) this.updateNavmeshEntities();
      if (this.lastPosition === null) {
        firstTry = true;
        this.lastPosition = new THREE.Vector3();
        this.xzOrigin.object3D.getWorldPosition(this.lastPosition);
        if (this.data.xzOrigin) this.lastPosition.y -= this.xzOrigin.object3D.position.y;
      }

      const el = this.el;
      if (this.objects.length === 0) return;

      this.xzOrigin.object3D.getWorldPosition(nextPosition);
      if (this.data.xzOrigin) nextPosition.y -= this.xzOrigin.object3D.position.y;
      if (nextPosition.distanceTo(this.lastPosition) <= 0.01) return;

      let didHit = false;

      scanPatternLoop:
      for (const [angle, distance] of scanPattern) {
        tempVec.subVectors(nextPosition, this.lastPosition);
        tempVec.applyAxisAngle(down, angle*Math.PI/180);
        tempVec.multiplyScalar(distance);
        tempVec.add(this.lastPosition);
        tempVec.y += maxYVelocity;
        tempVec.y -= this.data.height;
        raycaster.set(tempVec, down);
        raycaster.far = this.data.fall > 0 ? this.data.fall + maxYVelocity : Infinity;

        raycaster.intersectObjects(this.objects, true, results);

        if (results.length) {
          for (const result of results) {
            if (this.excludes.includes(result.object.el)) {
              results.length = 0; // faster clear
              continue scanPatternLoop;
            }
          }
          const hitPos = results[0].point;
          results.length = 0;
          hitPos.y += this.data.height;

          tempVec.copy(hitPos);
          this.xzOrigin.object3D.parent.worldToLocal(tempVec);
          tempVec.sub(this.xzOrigin.object3D.position);
          if (this.data.xzOrigin) tempVec.y += this.xzOrigin.object3D.position.y;
          this.el.object3D.position.add(tempVec);

          this.lastPosition.copy(hitPos);
          didHit = true;
          break;
        }
      }

      if (didHit) firstTry = false;

      if (!firstTry && !didHit) {
        this.el.object3D.position.copy(this.lastPosition);
        this.el.object3D.parent.worldToLocal(this.el.object3D.position);
      }
    }
  }())
});
