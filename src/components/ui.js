/**
 * Component: compass-rotate
 *
 * Purpose:
 *   Counter-rotates a HUD or UI compass element so it always points to world north as the camera yaws.
 *   Supports a user defined clockwise offset.
 *
 * Schema:
 *   - CW_Offset {number}
 *       Clockwise heading offset in degrees. Positive values rotate the compass clockwise.
 *       Use to align the compass texture or to set magnetic vs true north. Default: 0.
 *
 * Preconditions:
 *   - window.THREE is loaded and THREE.MathUtils.degToRad is available.
 *   - The scene has an active camera at el.sceneEl.camera.el with a valid object3D and rotation.y.
 *   - The entity that uses this component has a writable object3D.rotation.z.
 *   - The compass graphic is oriented so a positive rotation about +Z spins it clockwise on screen.
 */
AFRAME.registerComponent('compass-rotate', {
  schema:{
    CW_Offset:  { type: "number", default: 0 },
  },
  init() {
    this.clockwiseOffsetRadians = THREE.MathUtils.degToRad(this.data.CW_Offset);
  },
  tick() {
    const camYRotation = this.el.sceneEl.camera.el.object3D.rotation.y;
    this.el.object3D.rotation.z = -camYRotation - this.clockwiseOffsetRadians;
  }
});

/**
 * Component: simulation-controls
 *
 * Purpose:
 *   Wires a control panel to a running fire simulation. Handles panel visibility, playback
 *   (start, pause/resume, reset), simulation speed, movement speed sliders, stats toggle,
 *   minimap overlay toggle with state restore, and navmesh constraint toggle with safe
 *   landing via raycasting onto the segmented plane.
 *
 * Schema:
 *   None.
 *
 * Preconditions:
 *   - Global THREE is available.
 *   - DOM elements exist by id:
 *       controls-content, controls-loading-state, minimize-button,
 *       speed-slider, speed-value,
 *       mov-speed-slider, mov-speed-value,
 *       navmesh-mov-speed-slider, navmesh-mov-speed-value,
 *       initial-start-button, pause-resume-button, reset-button,
 *       toggle-ground, toggle-treefires, toggle-trees, toggle-navmesh,
 *       toggle-stats, toggle-minimap.
 *   - Scene and entities:
 *       a-scene present, #camera exists, #segmented-plane exists and provides
 *       segLenW, segLenH, and a mesh with geometry attributes.position.
 *       #trees-entity exists and either sets all_trees_loaded true or fires all-trees-loaded.
 *   - Components and APIs:
 *       treesEntity has fire-from-logs (play, togglePause, resetSimulation, isPlaying, data.speed).
 *       treesEntity has fire-manager (extinguishAllFires, activeFires with type and fireEntities,
 *       groundFiresA and groundFiresB visibility).
 *       #camera uses camera-controls (speed) and wasd-controls (acceleration, fly).
 *       simple-navmesh-constraint is installed on #camera and supports enabled and updateNavmeshEntities.
 */
AFRAME.registerComponent('simulation-controls', {
  init() {
    const treesEntity = document.querySelector('#trees-entity');
    if (!treesEntity) {
      console.error('Controls could not find #trees-entity on initial load.');
      return;
    }
    if (!treesEntity.all_trees_loaded) {
      treesEntity.addEventListener('all-trees-loaded', () => {
        this.setupControls(treesEntity);
      });
    } else {
      this.setupControls(treesEntity);
    }

    // Camera ref
    this.cameraEl = document.querySelector('#camera');
    this.isGhostMode = false;

    // Movement states
    this.moveUp = false; this.moveDown = false;       // I / K
    this.arrowLeft = false; this.arrowRight = false;  // camera-relative strafe on XZ
    this.arrowUp = false; this.arrowDown = false;     // camera-relative forward/back on XZ

    // Bind handlers
    this.onKeyDown = this.onKeyDown.bind(this);
    this.onKeyUp = this.onKeyUp.bind(this);
    window.addEventListener('keydown', this.onKeyDown, true);
    window.addEventListener('keyup', this.onKeyUp, true);
  },

  remove() {
    window.removeEventListener('keydown', this.onKeyDown, true);
    window.removeEventListener('keyup', this.onKeyUp, true);
  },

  setGhostMode(on) {
    this.isGhostMode = on;
    const cam = this.cameraEl;

    // Pause/resume wasd-controls to avoid camera-relative motion fighting us
    const wasd = cam.components['wasd-controls'];
    if (wasd) { if (on) wasd.pause(); else wasd.play(); }

    // Pause movement-controls if you use aframe-extras
    const move = cam.components['movement-controls'];
    if (move) { if (on) move.pause(); else move.play(); }
  },

  onKeyDown(e) {
    const k = e.key;
    if (this.isGhostMode && k.startsWith('Arrow')) {
      e.preventDefault(); e.stopImmediatePropagation();
    }
    if (k.toLowerCase() === 'i') this.moveUp = true;
    if (k.toLowerCase() === 'k') this.moveDown = true;
    if (k === 'ArrowLeft'  || k === 'a' || k === 'A') this.arrowLeft = true;
    if (k === 'ArrowRight' || k === 'd' || k === 'D') this.arrowRight = true;
    if (k === 'ArrowUp'    || k === 'w' || k === 'W') this.arrowUp = true;
    if (k === 'ArrowDown'  || k === 's' || k === 'S') this.arrowDown = true;

  },

  onKeyUp(e) {
    const k = e.key;
    if (this.isGhostMode && k.startsWith('Arrow')) {
      e.preventDefault(); e.stopImmediatePropagation();
    }
    if (k.toLowerCase() === 'i') this.moveUp = false;
    if (k.toLowerCase() === 'k') this.moveDown = false;
    if (k === 'ArrowLeft'  || k === 'a' || k === 'A') this.arrowLeft = false;
    if (k === 'ArrowRight' || k === 'd' || k === 'D') this.arrowRight = false;
    if (k === 'ArrowUp'    || k === 'w' || k === 'W') this.arrowUp = false;
    if (k === 'ArrowDown'  || k === 's' || k === 'S') this.arrowDown = false;
  },

  // Get camera-relative forward/right, flattened to XZ
  _getFlatDirections() {
    const obj = this.cameraEl.object3D;

    // Camera forward: apply rotation to (0,0,-1)
    const forward = new THREE.Vector3(0, 0, -1);
    forward.applyQuaternion(obj.getWorldQuaternion(new THREE.Quaternion()));

    // Camera right: apply rotation to (1,0,0)
    const right = new THREE.Vector3(1, 0, 0);
    right.applyQuaternion(obj.getWorldQuaternion(new THREE.Quaternion()));

    // Zero-out vertical, normalize; guard against near-zero length
    forward.y = 0; right.y = 0;

    const EPS = 1e-6;
    if (forward.lengthSq() < EPS) forward.set(0, 0, -1); else forward.normalize();
    if (right.lengthSq()   < EPS) right.set(1, 0, 0);    else right.normalize();

    return { forward, right };
  },

  tick(t, dtMs) {
    if (!this.isGhostMode) return;

    const pos = this.cameraEl.getAttribute('position');
    const speed = (this.cameraEl.getAttribute('camera-controls')?.speed ?? 25);
    const d = speed * (dtMs / 1000);

    let dx = 0, dy = 0, dz = 0;

    // Vertical via I/K (world Y)
    if (this.moveUp)   dy += d;
    if (this.moveDown) dy -= d;

    // Camera-relative movement flattened to XZ plane
    if (this.arrowLeft || this.arrowRight || this.arrowUp || this.arrowDown) {
      const { forward, right } = this._getFlatDirections();

      if (this.arrowUp)    { dx += forward.x * d; dz += forward.z * d; }
      if (this.arrowDown)  { dx -= forward.x * d; dz -= forward.z * d; }
      if (this.arrowRight) { dx += right.x   * d; dz += right.z   * d; }
      if (this.arrowLeft)  { dx -= right.x   * d; dz -= right.z   * d; }
    }

    if (dx || dy || dz) {
      this.cameraEl.setAttribute('position', {
        x: pos.x + dx, y: pos.y + dy, z: pos.z + dz
      });
    }
  },

  setupControls(treesEntity) {
    /* ---------- DOM refs ---------- */
    const contentEl = document.getElementById('controls-content');
    const loadingEl = document.getElementById('controls-loading-state');
    const minimizeBtn = document.getElementById('minimize-button');
    const simSpeedSlider = document.getElementById('speed-slider');
    const speedValueEl = document.getElementById('speed-value');
    const movSpeedSlider = document.getElementById('mov-speed-slider');
    const movSpeedValueEl = document.getElementById('mov-speed-value');
    const navmeshMovSpeedSlider = document.getElementById('navmesh-mov-speed-slider');
    const navmeshMovSpeedValue = document.getElementById('navmesh-mov-speed-value');
    const startBtn = document.getElementById('initial-start-button');
    const pauseBtn = document.getElementById('pause-resume-button');
    const resetBtn = document.getElementById('reset-button');
    const groundCB = document.getElementById('toggle-ground');
    const treeFireCB = document.getElementById('toggle-treefires');
    const navmeshCB = document.getElementById('toggle-navmesh');
    const statsCB = document.getElementById('toggle-stats');
    const minimapCB = document.getElementById('toggle-minimap');
    const treesList = document.getElementById('tree-filter');

    /* ---------- A-Frame/Three refs ---------- */
    const sceneEl = document.querySelector('a-scene');
    const cameraEl = document.querySelector('#camera');
    const planeEl = document.querySelector('#segmented-plane');
    const fireLogs = treesEntity.components['fire-from-logs'];
    const fireMgr = treesEntity.components['fire-manager'];

    /* ---------- show panel ---------- */
    loadingEl.classList.add('hidden');
    contentEl.classList.remove('hidden');

    /* ---------- unchanged UI handlers ---------- */
    const initSpeed = fireLogs?.data.speed ?? 1;
    simSpeedSlider.value = initSpeed;
    speedValueEl.textContent = `${initSpeed.toFixed(1)}×`;
    simSpeedSlider.addEventListener('input', e => {
      const v = parseFloat(e.target.value);
      speedValueEl.textContent = `${v.toFixed(1)}×`;
      treesEntity.setAttribute('fire-from-logs', 'speed', v);
    });
    minimizeBtn.addEventListener('click', () => {
      contentEl.classList.toggle('hidden');
      minimizeBtn.textContent = contentEl.classList.contains('hidden') ? '[+]' : '[-]';
    });
    startBtn.addEventListener('click', () => {
      fireLogs?.play();
      startBtn.classList.add('hidden');
      pauseBtn.classList.remove('hidden');
      resetBtn.classList.remove('hidden');
    });
    pauseBtn.addEventListener('click', () => {
      const playing = fireLogs?.togglePause();
      pauseBtn.textContent = playing ? 'Pause' : 'Resume';
    });
    resetBtn.addEventListener('click', () => {
      if (pauseBtn.textContent == 'Pause') pauseBtn.click();
      fireLogs?.resetSimulation();
      fireMgr.extinguishAllFires();
      startBtn.classList.remove('hidden');
      pauseBtn.classList.add('hidden');
      resetBtn.classList.add('hidden');
      pauseBtn.textContent = 'Pause';
    });
    groundCB.addEventListener('change', e => {
      if (fireLogs.isPlaying) pauseBtn.click();
      const v = e.target.checked;
      if (fireMgr?.groundFiresA) {
        fireMgr.groundFiresA.visible = v;
        fireMgr.groundFiresB.visible = v;
      }
    });
    minimapCB.addEventListener('change', function (e) {
      if (!e.target.checked) {
        sceneEl._savedMinimapData = JSON.parse(JSON.stringify(sceneEl.getAttribute('minimap-overlay')));
        sceneEl.removeAttribute('minimap-overlay');
      } else {
        sceneEl.setAttribute('minimap-overlay', JSON.parse(JSON.stringify(sceneEl._savedMinimapData)));
        planeEl.emit('plane-completed');
      }
    });
    treeFireCB.addEventListener('change', e => {
      if (fireLogs?.isPlaying) pauseBtn.click();
      const v = e.target.checked;
      fireMgr?.activeFires.forEach(b => {
        if (b.type === 'tree') b.fireEntities.forEach(g => g.visible = v);
      });
    });
    treesList.addEventListener('change', (e) => {
      const t = e.target;
      if (!t || !(t.matches && t.matches('input[type="checkbox"][name="species"]'))) return;

      const checked = new Set(
        Array.from(treesList.querySelectorAll('input[type="checkbox"][name="species"]:checked'))
          .map(cb => cb.value)
      );
      applyTreeFilter(checked); // pass Set of selected species
    });

    if (!treesEntity.filteredOutBurning) treesEntity.filteredOutBurning = new Map();

    // START: Helpers for treeFilter
    function eachTree(cb) {
      if (Array.isArray(treesEntity.treeDataList)) {
        for (const td of treesEntity.treeDataList) if (td) cb(td);
      } else {
        for (const mesh of treesEntity.object3D.children) {
          const td = mesh?.userData?.treeData;
          if (td) cb(td);
        }
      }
    }

    function stashAndExtinguish(td) {
      if (!fireMgr) return;
      const b = fireMgr.activeFires?.get(td.id);
      if (b && b.type === 'tree') {
        treesEntity.filteredOutBurning.set(td.id, {
          startSimTime: b.startSimTime,
          burnStage: b.burnStage
        });
        fireMgr.extinguish(b, false);
      }
    }

    function maybeReignite(td) {
      if (!fireMgr) return;
      const saved = treesEntity.filteredOutBurning.get(td.id);
      if (!saved) return;

      fireMgr.ignite({
        id: td.id,
        type: 'tree',
        pos: td.pos,
        isBurning: false,
        burnStage: saved.burnStage >= 0 ? saved.burnStage : 0,
        fireEntities: [],
        burnTimers: {},
        sourceObject: td,
        startSimTime: saved.startSimTime
      });

      treesEntity.filteredOutBurning.delete(td.id);
    }

    // filter application
    function applyTreeFilter(value) {
      if (!treesEntity) return;

      // New path: Set/Array of species for multi-select
      if (value && (value instanceof Set || Array.isArray(value))) {
        const selected = value instanceof Set ? value : new Set(value);
        const ALL = new Set(['pine', 'aspen', 'oak', 'ash']);

        if (selected.size === 0) {
          eachTree(td => stashAndExtinguish(td));
          treesEntity.object3D.visible = false;
          treesEntity.currentTreeFilter = 'none';
          return;
        }

        treesEntity.object3D.visible = true;

        const isAll = selected.size === ALL.size && [...selected].every(s => ALL.has(s));
        if (isAll) {
          eachTree(td => {
            if (td.mesh) td.mesh.visible = true;
            maybeReignite(td);
          });
          treesEntity.currentTreeFilter = 'all';
          return;
        }

        // custom mix
        eachTree(td => {
          const show = selected.has(td.species);
          if (td.mesh) td.mesh.visible = show;
          if (show) {
            maybeReignite(td);
          } else {
            stashAndExtinguish(td);
          }
        });
        treesEntity.currentTreeFilter = Array.from(selected).sort();
        return;
      }

      // Legacy single-value support: 'none' | 'all' | species (incl. 'ash')
      if (value === 'none') {
        eachTree(td => stashAndExtinguish(td));
        treesEntity.object3D.visible = false;
        treesEntity.currentTreeFilter = 'none';
        return;
      }

      treesEntity.object3D.visible = true;

      if (value === 'all') {
        eachTree(td => {
          if (td.mesh) td.mesh.visible = true;
          maybeReignite(td);
        });
        treesEntity.currentTreeFilter = 'all';
        return;
      }

      // species mode: 'pine' | 'aspen' | 'oak' | 'ash'
      const target = value;
      eachTree(td => {
        const show = td.species === target;
        if (td.mesh) td.mesh.visible = show;
        if (show) {
          maybeReignite(td);
        } else {
          stashAndExtinguish(td);
        }
      });
      treesEntity.currentTreeFilter = target;
    }
    // END: Helpers for treeFilter

    statsCB.addEventListener('change', e => {
      if (statsCB.checked) sceneEl.setAttribute('stats', '');
      else sceneEl.removeAttribute('stats');
    });

    const sceneSpeed = cameraEl.getAttribute('camera-controls')?.speed ?? 25;
    movSpeedSlider.value = sceneSpeed * 2;
    movSpeedValueEl.textContent = `${movSpeedSlider.value} m/s`;
    movSpeedSlider.addEventListener('input', e => {
      const real = parseFloat(e.target.value);
      const scene = real / 2;
      movSpeedValueEl.textContent = `${real.toFixed(1)} m/s`;
      cameraEl.setAttribute('camera-controls', 'speed', scene);
    });

    const wasdControls = cameraEl.getAttribute('wasd-controls');
    const initialAcceleration = wasdControls?.acceleration ?? 20;
    navmeshMovSpeedSlider.value = initialAcceleration;
    navmeshMovSpeedValue.textContent = `${initialAcceleration.toFixed(1)} m/s`;
    navmeshMovSpeedSlider.addEventListener('input', e => {
      const newAcceleration = parseFloat(e.target.value);
      navmeshMovSpeedValue.textContent = `${newAcceleration.toFixed(1)} m/s`;
      cameraEl.setAttribute('wasd-controls', 'acceleration', newAcceleration);
    });

    //==========================
    //        NAVMESH / GHOST
    //==========================
    const raycaster = new THREE.Raycaster();
    const findLandingSpot = () => {
      const planeMesh = planeEl.getObject3D('mesh');
      if (!planeMesh) return;
      const camPos = new THREE.Vector3();
      cameraEl.object3D.getWorldPosition(camPos);

      raycaster.set(camPos, new THREE.Vector3(0, -1, 0));
      let hits = raycaster.intersectObject(planeMesh, true);
      if (hits.length) return teleport(hits[0].point);
      raycaster.set(camPos, new THREE.Vector3(0, 1, 0));
      hits = raycaster.intersectObject(planeMesh, true);
      if (hits.length) return teleport(hits[0].point);
      teleport(new THREE.Vector3(0, 0, 0));
    };
    const teleport = p => {
      cameraEl.setAttribute('position', { x: p.x, y: p.y + 0.8, z: p.z });
    };

    navmeshCB.addEventListener('change', e => {
      const isGhost = e.target.checked;
      if (isGhost) {
        cameraEl.setAttribute('wasd-controls', 'fly', true);
        const navmeshConstraint = cameraEl.components['simple-navmesh-constraint'];
        if (navmeshConstraint) cameraEl.setAttribute('simple-navmesh-constraint', 'enabled', false);
        this.setGhostMode(true);
      } else {
        cameraEl.setAttribute('wasd-controls', 'fly', false);
        findLandingSpot();
        const navmeshConstraint = cameraEl.components['simple-navmesh-constraint'];
        if (navmeshConstraint) {
          cameraEl.setAttribute('simple-navmesh-constraint', 'enabled', true);
          navmeshConstraint.updateNavmeshEntities?.();
        } else {
          cameraEl.setAttribute('simple-navmesh-constraint', 'enabled: true');
        }
        this.setGhostMode(false);
      }
    });
  }
});

/**
 * Component: minimap-arrow
 *
 * Purpose:
 *   Follows the parent entity (e.g., the active camera) with a textured, top-down arrow
 *   placed on a specified Three.js layer for rendering in a minimap.
 *
 * Schema:
 *   - src {string}           Image URL/path for the arrow texture (expects transparency).
 *   - heightOffset {number}  World-space vertical offset above the tracked entity, in units. Default: 50.
 *   - layer {number}         Three.js render layer for the arrow (must match the minimap camera’s enabled layer). Default: 7.
 *
 * Preconditions:
 *   - window.THREE is available and the A-Frame scene is running.
 *   - An element with id "#segmented-plane" exists and exposes a numeric segLenH used to size the arrow.
 *   - This component is attached to the entity you want the arrow to follow (commonly the active camera entity).
 *   - The texture provided via `src` is reachable and has transparency for proper compositing.
 *   - The minimap camera is configured to render the same `layer` value; other layers may be disabled.
 */
AFRAME.registerComponent("minimap-arrow", {
  schema: {
    src:          { type: "string" },
    heightOffset: { type: "number", default: 50 },
    layer:        { type: "number", default: 7 }
  },

  init: function () {
    const THREE = window.THREE;

    this._setLayerDeep = (obj, layer) => {
      if (!obj) return;
      obj.layers.set(layer);
      obj.traverse(child => child.layers.set(layer));
    };

    this.arrowEl = document.createElement("a-entity");
    const plane = document.querySelector("#segmented-plane");
    this.data.size = Math.floor(plane.segLenH / 10);

    this.arrowEl.setAttribute("geometry", {
      primitive: "plane",
      width: this.data.size,
      height: this.data.size
    });
    this.arrowEl.setAttribute("material", {
      src: this.data.src,
      transparent: true,
      shader: "flat",
      side: "double",
      alphaTest: 0.01
    });

    // front face points downward toward a top-down camera
    this.arrowEl.setAttribute("rotation", "-90 0 0");

    // put the wrapper object on the target layer + its children
    this.arrowEl.object3D.layers.set(this.data.layer);
    this._onMeshReady = (e) => {
      if (e.detail?.type !== "mesh") return;
      const mesh = this.arrowEl.getObject3D("mesh");
      if (mesh) {
        this._setLayerDeep(mesh, this.data.layer);
        mesh.renderOrder = 999;
      }
    };
    this.arrowEl.addEventListener("object3dset", this._onMeshReady);

    // add to scene
    this.el.sceneEl.appendChild(this.arrowEl);

    // cache vectors for tick()
    this.worldPos = new THREE.Vector3();
    this.worldDir = new THREE.Vector3();

    // also try immediately in case mesh already exists
    const existing = this.arrowEl.getObject3D("mesh");
    if (existing) this._setLayerDeep(existing, this.data.layer);
  },

  tick: function () {
    // follow the parent (camera)
    this.el.object3D.getWorldPosition(this.worldPos);
    this.arrowEl.object3D.position.set(
      this.worldPos.x + this.data.size / 2 + 3,
      this.worldPos.y + this.data.heightOffset,
      this.worldPos.z - this.data.size / 2 - 5
    );

    // face camera yaw
    this.el.object3D.getWorldDirection(this.worldDir);
    const yaw = Math.atan2(this.worldDir.x, this.worldDir.z);
    this.arrowEl.object3D.rotation.y = yaw;
  },

  remove: function () {
    if (this._onMeshReady) {
      this.arrowEl.removeEventListener("object3dset", this._onMeshReady);
    }
    if (this.arrowEl && this.arrowEl.parentNode) {
      this.el.sceneEl.removeChild(this.arrowEl);
    }
  }
});

/**
 * Component: minimap-overlay
 *
 * Purpose:
 *   Creates a floating minimap overlay rendered with its own WebGLRenderer and camera.
 *   Displays a static background snapshot of the full scene (layer 0) and continuously
 *   renders overlay elements (layer 7) at a throttled interval. Camera placement ensures
 *   the entire segmented plane is visible, with support for both perspective and
 *   orthographic projection.
 *

 *
 * Schema:
 *   - pixelRatio   {number}   Rendering pixel ratio. Default: 0.5.
 *   - intervalMs   {number}   Interval in ms between minimap renders. Default: 250.
 *   - orthographic {boolean}  Use OrthographicCamera if true; PerspectiveCamera otherwise. Default: false.
 *   - attachTo     {string}   Selector of parent to attach minimap canvas to, or "body". Default: "body".
 *   - fov          {number}   Perspective field of view (degrees). Default: 30.
 *   - near         {number}   Near clipping plane. Default: 0.1.
 *   - far          {number}   Far clipping plane. Default: 10000.
 *   - orthoHalf    {number}   Half-width for orthographic frustum. Default: 500.
 *   - viewFrac     {number}   Fraction of window height for minimap size (square). Default: 0.2.
 *
 * Preconditions:
 *   - window.THREE is available and an A-Frame scene is running.
 *   - A "#segmented-plane" entity exists, exposing segLenW and segLenH.
 *   - A "#camera" entity exists to host the minimap arrow overlay.
 *   - If "#trees-entity" is present, it will emit "all-trees-loaded" after "plane-completed".
 */
AFRAME.registerComponent("minimap-overlay", {
  schema: {
    pixelRatio:   { type: "number",  default: 0.5 },
    intervalMs:   { type: "number",  default: 250 },
    orthographic: { type: "boolean", default: false },
    attachTo:     { type: "string",  default: "body" },
    fov:          { type: "number",  default: 30 },
    near:         { type: "number",  default: 0.1 },
    far:          { type: "number",  default: 10000 },
    orthoHalf:    { type: "number",  default: 500 },
    viewFrac:     { type: "number",  default: 0.2 }
  },

  init: function () {
    this._firstRun = this._firstRun.bind(this);
    this._secondRun = this._secondRun.bind(this); 
    const scene = this.el.sceneEl || this.el;
    const waitForSkybox = () => {
      if (scene._skyboxReadyFlag) {
        this._firstRun();
      } else {
        scene.addEventListener('skybox-loaded', this._firstRun, { once: true });
      }
    };

    if (scene.hasLoaded) {
      waitForSkybox();
    } else {
      scene.addEventListener('loaded', waitForSkybox, { once: true });
    }
  },

  _firstRun : function() {
    this._initializeMinimapOverlay();
    document.querySelector("#trees-entity").addEventListener("all-trees-loaded", 
      this._secondRun, {once: true});
  },

  _secondRun : function() {
    console.log(this.miniCam);
    console.log(this.miniRenderer);
    this.miniCam.layers.disable(7);
    this.miniCam.layers.enable(0);

    this._stillURL = this._captureStillURL();
    if (this._stillURL) {
      this.miniRenderer.domElement.style.backgroundImage = `url(${this._stillURL})`;
    }

    // switch to overlay layer 7
    this.miniCam.layers.disable(0);
    this.miniCam.layers.enable(7);
  },

  // capture current scene (with transparent bg) and return data URL
  _captureStillURL: function () {
    if (!this.scene || !this.miniRenderer || !this.miniCam) return "";
    const originalBackground = this.scene.background;
    this.scene.background = null;
    this.miniRenderer.render(this.scene, this.miniCam);
    let url = "";
    try {
      url = this.miniRenderer.domElement.toDataURL("image/png");
    } catch (e) {
      url = "";
    }
    this.scene.background = originalBackground;
    return url;
  },

  _initializeMinimapOverlay: function () {
    const THREE = window.THREE;

    // renderer (transparent, low-power, capture enabled)
    this.miniRenderer = new THREE.WebGLRenderer({
      antialias: false,
      alpha: true,
      powerPreference: "low-power",
      stencil: false,
      depth: true,
      preserveDrawingBuffer: true
    });
    this.miniRenderer.shadowMap.enabled = false;
    this.miniRenderer.setClearAlpha(0);
    this.miniRenderer.setPixelRatio(this.data.pixelRatio);

    // canvas styling
    const dom = this.miniRenderer.domElement;
    dom.style.backgroundSize = "contain";
    dom.style.backgroundPosition = "center";
    dom.style.backgroundRepeat = "no-repeat";
    dom.style.position = "fixed";
    dom.style.left = "12px";
    dom.style.top  = "12px";
    dom.style.pointerEvents = "none";
    dom.style.zIndex = "999";
    dom.style.boxSizing = "border-box";
    dom.style.border = "1px solid rgba(255,255,255,0.9)";
    dom.style.borderRadius = "5px";
    dom.style.boxShadow = "0 6px 18px rgba(0,0,0,0.35)";

    const parent = (this.data.attachTo === "body") ? document.body : document.querySelector(this.data.attachTo);
    parent.appendChild(dom);

    // scene + camera
    this.scene = this.el.sceneEl.object3D;
    if (this.data.orthographic) {
      this.miniCam = new THREE.OrthographicCamera(-1, 1, 1, -1, this.data.near, this.data.far);
    } else {
      this.miniCam = new THREE.PerspectiveCamera(this.data.fov, 1, this.data.near, this.data.far);
    }

    // position camera like original
    this._computeAndApplyLocation();

    // start in layer 0 for snapshot
    this.miniCam.layers.enable(0);
    this.miniCam.layers.disable(7);

    // size + resize
    this._resize = () => {
      const h = Math.max(1, Math.floor(window.innerHeight * this.data.viewFrac));
      const w = h;
      this.miniRenderer.setSize(w, h, false);
      dom.style.width = w + "px";
      dom.style.height = h + "px";

      if (this.miniCam.isPerspectiveCamera) {
        this.miniCam.aspect = w / h;
        this.miniCam.updateProjectionMatrix();
      } else {
        const aspect = w / h;
        const halfW = this.data.orthoHalf;
        const halfH = halfW / aspect;
        this.miniCam.left = -halfW;
        this.miniCam.right =  halfW;
        this.miniCam.top =    halfH;
        this.miniCam.bottom = -halfH;
        this.miniCam.updateProjectionMatrix();
      }
    };
    this._resize();
    window.addEventListener("resize", this._resize);

    // take picture (layer 0) and save URL
    this._stillURL = this._captureStillURL();

    // apply still as canvas background
    if (this._stillURL) {
      dom.style.backgroundImage = `url(${this._stillURL})`;
    }

    // switch to overlay layer 7
    this.miniCam.layers.disable(0);
    this.miniCam.layers.enable(7);

    // arrow overlay bound to main camera
    this._arrowEnt = document.createElement("a-entity");
    this._arrowEnt.setAttribute("minimap-arrow", { src: "assets/ui/minimap-arrow.png" });
    const mainCamEl = document.querySelector("#camera");
    if (mainCamEl) mainCamEl.appendChild(this._arrowEnt);

    // render throttle
    this._acc = this.data.intervalMs;
  },

  _computeAndApplyLocation: function () {
    const THREE = window.THREE;
    const planeEl = document.querySelector("#segmented-plane");
    if (!planeEl) return;

    const segLenW = parseFloat(planeEl.segLenW);
    const segLenH = parseFloat(planeEl.segLenH);
    const padding = 1.12;

    const centerX = segLenW / 2;
    const centerZ = segLenH / 2;

    const aspect = window.innerWidth / window.innerHeight;
    const vfovRad = (this.data.fov * Math.PI) / 180;
    const hfovRad = 2 * Math.atan(aspect * Math.tan(vfovRad / 2));

    const halfNeeded = Math.max(segLenW, segLenH) * 0.5 * padding;
    const halfAngleLim = Math.min(vfovRad / 2, hfovRad / 2);
    const requiredY = halfNeeded / Math.tan(halfAngleLim);

    const elevArr = Array.isArray(planeEl.remainingElevationData) ? planeEl.remainingElevationData : [];
    const finiteElev = elevArr.filter(Number.isFinite);
    const maxElevationInPlane = finiteElev.length ? Math.max(...finiteElev) : 0;

    const finalPos = new THREE.Vector3(centerX, requiredY + maxElevationInPlane, centerZ);
    this.miniCam.position.copy(finalPos);
    this.miniCam.lookAt(centerX, 0, centerZ);
  },

  tick: function (t, dt) {
    if (!this.miniRenderer || !this.miniCam || !this.scene) return;
    this._acc += dt;
    if (this._acc < this.data.intervalMs) return;
    this._acc = 0;

    const originalBackground = this.scene.background;
    this.scene.background = null;
    this.miniRenderer.render(this.scene, this.miniCam);
    this.scene.background = originalBackground;
  },

  remove: function () {
    if (this._resize) window.removeEventListener("resize", this._resize);
    if (this.miniRenderer) {
      const el = this.miniRenderer.domElement;
      if (el && el.parentNode) el.parentNode.removeChild(el);
      this.miniRenderer.dispose();
      this.miniRenderer = null;
    }
    const camEl = document.querySelector("#camera");
    if (camEl && this._arrowEnt && this._arrowEnt.parentNode === camEl) {
      camEl.removeChild(this._arrowEnt);
    }
    this._arrowEnt = null;
  }
});

