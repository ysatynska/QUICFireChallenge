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

import {showTreeById, hideTreeById, setSpeciesBucketsVisible} from './trees'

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
 *       mov-speed-slider, mov-speed-value, (deprecated)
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
  init () {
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

    // ===== Movement (from OLD version) =====
    // Vertical movement only (I/K) when wasd-controls.fly is true.
    this.cameraEl = document.querySelector('#player-rig');
    this.moveUp = false;
    this.moveDown = false;

    this.onKeyDown = this.onKeyDown.bind(this);
    this.onKeyUp = this.onKeyUp.bind(this);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
  },

  remove () {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
  },

  onKeyDown (event) {
    if (event.key.toLowerCase() === 'i') this.moveUp = true;
    if (event.key.toLowerCase() === 'k') this.moveDown = true;
  },

  onKeyUp (event) {
    if (event.key.toLowerCase() === 'i') this.moveUp = false;
    if (event.key.toLowerCase() === 'k') this.moveDown = false;
  },
  
  tick: function (time, timeDelta) {
    // OLD behavior: only vertical motion here, horizontal is handled by wasd-controls.
    if (!this.moveUp && !this.moveDown) return;
    const wasdState = this.cameraEl.getAttribute('wasd-controls');
    if (!wasdState || !wasdState.fly) return;

    const pos = this.cameraEl.getAttribute('position');
    const cameraControls = this.cameraEl.getAttribute('camera-controls');
    const speed = cameraControls?.speed ?? 25;
    const moveDistance = speed * (timeDelta / 1000);
    let verticalChange = 0;
    if (this.moveUp)   verticalChange += moveDistance;
    if (this.moveDown) verticalChange -= moveDistance;

    if (verticalChange !== 0) {
      this.cameraEl.setAttribute('position', { x: pos.x, y: pos.y + verticalChange, z: pos.z });
    }
  },

  setupControls (treesEntity) {
    /* ---------- DOM refs ---------- */
    const contentEl    = document.getElementById('controls-content');
    const loadingEl    = document.getElementById('controls-loading-state');
    const minimizeBtn  = document.getElementById('minimize-button');
    const simSpeedSlider  = document.getElementById('speed-slider');
    const speedValueEl = document.getElementById('speed-value');

    const navmeshMovSpeedSlider = document.getElementById('navmesh-mov-speed-slider');
    const navmeshMovSpeedValue = document.getElementById('navmesh-mov-speed-value');

    const treePercentSlider = document.getElementById('tree-slider');
    const treePercentValue = document.getElementById('tree-value');
    
    const startBtn  = document.getElementById('initial-start-button');
    const pauseBtn  = document.getElementById('pause-resume-button');
    const resetBtn  = document.getElementById('reset-button');

    const groundCB    = document.getElementById('toggle-ground');
    const treeFireCB  = document.getElementById('toggle-treefires');
    const navmeshCB   = document.getElementById('toggle-navmesh'); 
    const statsCB     = document.getElementById('toggle-stats');
    const minimapCB   = document.getElementById('toggle-minimap');
    const treesList   = document.getElementById('tree-filter');             // new multi-select filter

    /* ---------- A-Frame/Three.js refs ---------- */
    const sceneEl     = document.querySelector('a-scene');
    const cameraEl    = document.querySelector('#player-rig'); // local ref for reliability
    const planeEl     = document.querySelector('#segmented-plane');
    const fireLogs    = treesEntity.components['fire-from-logs'];
    const fireMgr     = treesEntity.components['fire-manager'];
    const treeTerrain = treesEntity.components['tree-terrain'];
    const miniMap     = sceneEl.components['minimap-overlay'];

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
      // from NEW: ensure paused before reset, then full reset
      if (pauseBtn.textContent === 'Pause') pauseBtn.click();
      fireLogs?.resetSimulation();
      fireMgr?.extinguishAllFires();
      startBtn.classList.remove('hidden');
      pauseBtn.classList.add('hidden');
      resetBtn.classList.add('hidden');
      pauseBtn.textContent = 'Pause';
      console.log("RESET!")
    });

    groundCB?.addEventListener('change', e => {
      // if (fireLogs?.isPlaying) pauseBtn.click();
      const v = e.target.checked;
      if (fireMgr?.groundFiresA) {
        fireMgr.groundFiresA.visible = v;
        fireMgr.groundFiresB.visible = v;
      }
    });

    minimapCB?.addEventListener('change', function (e) {
      if (!miniMap) return;
      if (!e.target.checked) {
        miniMap.setInvisible();
      } else {
        miniMap.setVisible();
      }
    });

    treeFireCB?.addEventListener('change', e => {
      // if (fireLogs?.isPlaying) pauseBtn.click();
        const v = e.target.checked;
        if (!fireMgr) return;

        // Trees (instanced)
        if (fireMgr.treeFires) fireMgr.treeFires.visible = v;
    });

    // stable [0,1) per tree id
    function hash01(str) {
      let h = 1779033703 ^ str.length;
      for (let i = 0; i < str.length; i++) {
        h = Math.imul(h ^ str.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19);
      }
      h = Math.imul(h ^ (h >>> 16), 2246822507);
      h = Math.imul(h ^ (h >>> 13), 3266489909);
      h ^= h >>> 16;
      return (h >>> 0) / 4294967295;
    }

    // remove ~percent% of trees; respects other reasons (only clears our own)
    function thinByPercent(tt, percent, reason = "thinning") {
      const p = Math.max(0, Math.min(100, Number(percent))) / 100;
      const list = tt.el?.treeDataList;
      const trees = Array.isArray(list) ? list : list instanceof Map ? Array.from(list.values()) : [];
      for (let i = 0; i < trees.length; i++) {
        const t = trees[i];
        const r = t._rand ?? (t._rand = hash01(t.id));
        const shouldHide = r < p;
        if (shouldHide) {
          if (t.hiddenBy === null) hideTreeById(tt, t.id, reason);
        } else {
          if (t.hiddenBy === reason)  showTreeById(tt, t.id, reason);
        }
      }
    }

    let _timer = null; //for debouncing
    treePercentSlider.addEventListener('input', (e) => {
      const keep = Math.max(0, Math.min(100, Number(e.target.value) || 0)); // slider = % kept
      const remove = 100 - keep;                                           

      treePercentValue.textContent = keep + '%'; // display % kept

      clearTimeout(_timer);
      _timer = setTimeout(() => thinByPercent(treeTerrain, remove), 120);   // pass % removed
    });

    // ===== Species filter for INSTANCED trees (bucket-level) =====
    // Plan: hide/show tree BUCKETS per species; keep fire (flame) logic per-species.

    const ALL_SPECIES = new Set(['pine', 'aspen', 'oak', 'ash']);
    const ZERO_MAT = new THREE.Matrix4().makeScale(0, 0, 0);

    // Fire matrices for tree flames
    function computeTreeFireMatrix(td) {
      const h = td.height * 1.5;
      const cd = td.crownDiameter * 2;
      const y = td.pos[1] + (h / 2) - 0.15 * h;
      const m = new THREE.Matrix4();
      m.compose(
        new THREE.Vector3(td.pos[0], y, td.pos[2]),
        new THREE.Quaternion(),
        new THREE.Vector3(cd, h, cd)
      );
      return m;
    }

    // Toggle flames for all ACTIVE fires of a species
    function setSpeciesFlamesVisible(fireMgr, species, show) {
      if (!fireMgr?.treeFires) return;
      const allowFlames = !window.treeFireCB || window.treeFireCB.checked; // respect global flames toggle if present
      fireMgr.activeFires.forEach(b => {
        if (b.type !== 'tree') return;
        const td = b.sourceObject;
        if (!td || td.species !== species) return;
        if (b.fireInstanceId === undefined) return;
        const m = (show && allowFlames) ? computeTreeFireMatrix(td) : ZERO_MAT;
        fireMgr.treeFires.setMatrixAt(b.fireInstanceId, m);
      });
      fireMgr.treeFires.instanceMatrix.needsUpdate = true;
    }

    // Main apply
    function applyTreeFilter(value) {
      const tt = treeTerrain;
      if (!treesEntity || !tt) return;

      // Multi-select (Set or Array)
      if (value && (value instanceof Set || Array.isArray(value))) {
        const selected = value instanceof Set ? value : new Set(value);

        if (selected.size === 0) {
          // none: hide all buckets + flames
          ALL_SPECIES.forEach(s => {
            setSpeciesBucketsVisible(tt, s, false);
            setSpeciesFlamesVisible(fireMgr, s, false);
          });
          treesEntity.currentTreeFilter = 'none';
          return;
        }

        const isAll = selected.size === ALL_SPECIES.size && [...selected].every(s => ALL_SPECIES.has(s));
        ALL_SPECIES.forEach(s => {
          const show = isAll || selected.has(s);
          setSpeciesBucketsVisible(tt, s, show);
          setSpeciesFlamesVisible(fireMgr, s, show);
        });
        treesEntity.currentTreeFilter = isAll ? 'all' : Array.from(selected).sort();
        return;
      }
      treesEntity.currentTreeFilter = value;
    }

    // UI wiring
    treesList?.addEventListener('change', (e) => {
      const t = e.target;
      if (!t || !(t.matches && t.matches('input[type="checkbox"][name="species"]'))) return;
      const checked = new Set(
        Array.from(treesList.querySelectorAll('input[type="checkbox"][name="species"]:checked'))
          .map(cb => cb.value)
      );
      applyTreeFilter(checked);
    });

    statsCB?.addEventListener('change', () => {
      if (statsCB.checked) sceneEl.setAttribute('stats', '');
      else sceneEl.removeAttribute('stats');
    });

    // ===== Movement speed sliders (kept) =====
    const sceneSpeed = cameraEl.getAttribute('camera-controls')?.speed ?? 25;
    // movSpeedSlider.value      = sceneSpeed * 2;
    // movSpeedValueEl.textContent = `${movSpeedSlider.value} m/s`;
    // movSpeedSlider.addEventListener('input', e => {
    //   const real   = parseFloat(e.target.value);
    //   const scene  = real / 2;
    //   // movSpeedValueEl.textContent = `${real.toFixed(1)} m/s`;
    //   cameraEl.setAttribute('camera-controls', 'speed', scene);
    // });

    // const wasdControls = cameraEl.getAttribute('wasd-controls');
    // const initialAcceleration = wasdControls?.acceleration ?? 0.5;

    // if (navmeshMovSpeedSlider) {
      
    //   navmeshMovSpeedSlider.value = initialAcceleration;
    //   navmeshMovSpeedValue.textContent = `${initialAcceleration.toFixed(1)}`;
    //   navmeshMovSpeedSlider.addEventListener('input', e => {
    //     console.log(cameraEl.components['movement-controls'])
    //     const newAcceleration = parseFloat(e.target.value);
    //     navmeshMovSpeedValue.textContent = `${newAcceleration.toFixed(1)} `;
    //     cameraEl.setAttribute('wasd-controls', 'acceleration', newAcceleration);
    //   });
    // }
      navmeshMovSpeedSlider.addEventListener('input', e => {
        // const newSpeed = parseFloat(e.target.value);
        // navmeshMovSpeedValue.textContent = `${newSpeed.toFixed(1)} `;
        // cameraEl.setAttribute('movement-controls', 'speed', newSpeed);
        const wasdControls = cameraEl.getAttribute('movement-controls');
        console.log(wasdControls);
      });



    // ==========================
    //         NAVMESH (OLD)
    // ==========================
    const raycaster = new THREE.Raycaster();

    function findLandingSpot() {
      const planeMesh = planeEl.getObject3D('mesh');
      if (!planeMesh) return;

      const cameraPosition = new THREE.Vector3();
      document.querySelector('#camera').object3D.getWorldPosition(cameraPosition);

      raycaster.set(cameraPosition, new THREE.Vector3(0, -1, 0));
      let intersects = raycaster.intersectObject(planeMesh, true);
      if (intersects.length > 0) {
        teleportCameraDown(intersects[0].distance);
        return;
      }
      
      raycaster.set(cameraPosition, new THREE.Vector3(0, 1, 0));
      intersects = raycaster.intersectObject(planeMesh, true);
      if (intersects.length > 0) {
        teleportCameraUp(intersects[0].distance);
        return;
      }
      console.log("Teleporting to corner...")
      teleportToCorner(planeMesh);
    }

    function teleportCameraDown(height) {
      const {x,y,z} = cameraEl.getAttribute('position');
      cameraEl.setAttribute('position', { x: x, y: y - (height - 0.8) + 0.01, z: z });
    }

    function teleportCameraUp(height){
      const {x,y,z} = cameraEl.getAttribute('position');
      cameraEl.setAttribute('position', { x: x, y: y + (height + 0.8) - 0.01, z: z });
    }

    //doesnt work for some godforsaken reason. replacement overrwriting pos w translating curr pos
    function teleportToCorner(planeMesh) {
      console.log(planeEl.spawnCorner);
      cameraEl.setAttribute('position', {
        x: planeEl.spawnCorner.x,
        y: planeEl.spawnCorner.y,
        z: planeEl.spawnCorner.z
      });
    }

    // CHECKED = Fly Mode ON, Navmesh OFF. UNCHECKED = Fly Mode OFF, Navmesh ON.
    navmeshCB?.addEventListener('change', e => {
      const isGhostMode = e.target.checked;
      const navmeshConstraint = cameraEl.components['simple-navmesh-constraint'];

      if (isGhostMode) {
        // Enable flying
        cameraEl.setAttribute('wasd-controls', 'fly', true);
        if (navmeshConstraint) {
          cameraEl.setAttribute('simple-navmesh-constraint', 'enabled', false);
        }
      } else {
        // Disable flying and enable navmesh
        cameraEl.setAttribute('wasd-controls', 'fly', false);
        findLandingSpot(); // Put camera on the ground
        if (navmeshConstraint) {
          cameraEl.setAttribute('simple-navmesh-constraint', 'enabled', true);
          navmeshConstraint.updateNavmeshEntities?.();
        } else {
          cameraEl.setAttribute('simple-navmesh-constraint', 'enabled: true');
        }
      }
    });
  }
});



/**
 * Component: minimap-arrow (DEPRECATED)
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
    viewFrac:     { type: "number",  default: 0.2 },
  },

  init: function () {
    this._firstRun = this._firstRun.bind(this);
    this._secondRun = this._secondRun.bind(this); 
    this._isHidden = false;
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
  // Bind the minimap WebGL canvas as the HUD plane's texture
  _bindRendererCanvasToHUD: function () {
    const THREE = window.THREE;
    const planeEl = document.querySelector('#minimap-plane');
    if (!planeEl || !this.miniRenderer) return;

    const attach = () => {
      const mesh = planeEl.getObject3D('mesh');
      if (!mesh) return;

      const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
      if (!mat) return;

      // Use the minimap renderer's canvas as the texture
      const tex = new THREE.CanvasTexture(this.miniRenderer.domElement);
      tex.flipY = true;
      tex.generateMipmaps = false;
      tex.minFilter = THREE.LinearFilter;
      tex.magFilter = THREE.LinearFilter;

      mat.map = tex;
      mat.needsUpdate = true;
      this._mmTexture = tex;
    };

    if (planeEl.hasLoaded) attach();
    else planeEl.addEventListener('loaded', attach, { once: true });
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
    this.miniCam.layers.enable(2);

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
    this.miniCam.layers.enable(2);

    // arrow overlay bound to main camera
    // this._arrowEnt = document.createElement("a-entity");
    // this._arrowEnt.setAttribute("minimap-arrow", { src: "assets/ui/minimap-arrow.png" });
    // const mainCamEl = document.querySelector("#camera");
    // if (mainCamEl) mainCamEl.appendChild(this._arrowEnt);

    // render throttle
    this._acc = this.data.intervalMs;
    // document.querySelector('a-scene').addEventListener('enter-vr', () => {
      console.log("VR MODE ENTERERD AA A");
      this.inVR = true; 

      dom.style.display = 'none';

      const hud = document.querySelector('#hud-group');
      if (!hud) return; 

      if (document.querySelector('#minimap-plane')) return;

      const mapSize = 0.7;
      const borderThickness = 0.02;

      const borderPlane = document.createElement('a-plane');
      borderPlane.setAttribute('position', '-1.1 0.4 -1.001'); 
      borderPlane.setAttribute('width', mapSize + borderThickness);
      borderPlane.setAttribute('height', mapSize + borderThickness);
      borderPlane.setAttribute('material', {
        shader: 'flat',
        color: 'rgba(117, 108, 108, 0.9)'
      });
      hud.appendChild(borderPlane);

      const plane = document.createElement('a-plane');
      plane.setAttribute('id', 'minimap-plane');
      plane.setAttribute('position', '-1.1 0.4 -1'); 
      plane.setAttribute('width', mapSize);
      plane.setAttribute('height', mapSize);
      
      plane.setAttribute('material', {
        shader: 'flat',
        transparent: true,
        depthTest: false
      });

      hud.appendChild(plane);

      this._bindRendererCanvasToHUD();



    // });
    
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
    if (this._isHidden) return;
    this._acc += dt;
    if (this._acc < this.data.intervalMs) return;
    this._acc = 0;

    const originalBackground = this.scene.background;
    this.scene.background = null;
    this.miniRenderer.render(this.scene, this.miniCam);
    this.scene.background = originalBackground;
    this.miniRenderer.render(this.scene, this.miniCam);
    if (this.inVR) {
      if (this._mmTexture) this._mmTexture.needsUpdate = true;
    }

  },

  setInvisible: function () {
    this._isHidden = true;
    this.miniRenderer.domElement.style.display = "none"
  },

  setVisible: function () {
    this._isHidden = false;
    this.miniRenderer.domElement.style.display = "block";
  },

  remove: function () {
    if (this._resize)
      window.removeEventListener("resize", this._resize);

    if (this.miniRenderer) {
      const el = this.miniRenderer.domElement;
      if (el && el.parentNode)
        el.parentNode.removeChild(el);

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

// AFRAME.registerComponent("minimap-overlay", {
//   schema: {
//     pixelRatio:   { type: "number",  default: 0.5 },
//     intervalMs:   { type: "number",  default: 250 },
//     orthographic: { type: "boolean", default: false },
//     attachTo:     { type: "string",  default: "body" },
//     fov:          { type: "number",  default: 30 },
//     near:         { type: "number",  default: 0.1 },
//     far:          { type: "number",  default: 10000 },
//     orthoHalf:    { type: "number",  default: 500 },
//     viewFrac:     { type: "number",  default: 0.2 },
//   },

//   init: function () {
//     this._firstRun = this._firstRun.bind(this);
//     this._secondRun = this._secondRun.bind(this); 
//     this._isHidden = false;
//     const scene = this.el.sceneEl || this.el;
//     const waitForSkybox = () => {
//       if (scene._skyboxReadyFlag) {
//         this._firstRun();
//       } else {
//         scene.addEventListener('skybox-loaded', this._firstRun, { once: true });
//       }
//     };

//     if (scene.hasLoaded) {
//       waitForSkybox();
//     } else {
//       scene.addEventListener('loaded', waitForSkybox, { once: true });
//     }
//   },

//   _firstRun : function() {
//     this._initializeMinimapOverlay();
//     document.querySelector("#trees-entity").addEventListener("all-trees-loaded", 
//       this._secondRun, {once: true});
//   },

//   _secondRun : function() {
//     this.miniCam.layers.disable(7);
//     this.miniCam.layers.enable(0);

//     this._stillURL = this._captureStillURL();
//         if (this._stillURL) {
//       this._applyStillToHUD(this._stillURL);
//     }
//     // if (this._stillURL) {
//     //   this.miniRenderer.domElement.style.backgroundImage = `url(${this._stillURL})`;
//     // }

//     // switch to overlay layer 7
//     this.miniCam.layers.disable(0);
//     this.miniCam.layers.enable(7);
//   },

//   // capture current scene (with transparent bg) and return data URL
//   _captureStillURL: function () {
//     if (!this.scene || !this.miniRenderer || !this.miniCam) return "";
//     const originalBackground = this.scene.background;
//     this.scene.background = null;
//     this.miniRenderer.render(this.scene, this.miniCam);
//     let url = "";
//     try {
//       url = this.miniRenderer.domElement.toDataURL("image/png");
//     } catch (e) {
//       url = "";
//     }
//     this.scene.background = originalBackground;
//     return url;
//   },

//   _initializeMinimapOverlay: function () {
//     const THREE = window.THREE;

//     // renderer (transparent, low-power, capture enabled)
//     this.miniRenderer = new THREE.WebGLRenderer({
//       antialias: false,
//       alpha: true,
//       powerPreference: "low-power",
//       stencil: false,
//       depth: true,
//       preserveDrawingBuffer: true
//     });
//     this.miniRenderer.shadowMap.enabled = false;
//     this.miniRenderer.setClearAlpha(0);
//     this.miniRenderer.setPixelRatio(this.data.pixelRatio);

//     // canvas styling
//     const dom = this.miniRenderer.domElement;
//     dom.style.backgroundSize = "contain";
//     dom.style.backgroundPosition = "center";
//     dom.style.backgroundRepeat = "no-repeat";
//     dom.style.position = "fixed";
//     dom.style.left = "12px";
//     dom.style.top  = "12px";
//     dom.style.pointerEvents = "none";
//     dom.style.zIndex = "999";
//     dom.style.boxSizing = "border-box";
//     dom.style.border = "1px solid rgba(255,255,255,0.9)";
//     dom.style.borderRadius = "5px";
//     dom.style.boxShadow = "0 6px 18px rgba(0,0,0,0.35)";

//     const parent = (this.data.attachTo === "body") ? document.body : document.querySelector(this.data.attachTo);
//     parent.appendChild(dom);

//     // scene + camera
//     this.scene = this.el.sceneEl.object3D;
//     if (this.data.orthographic) {
//       this.miniCam = new THREE.OrthographicCamera(-1, 1, 1, -1, this.data.near, this.data.far);
//     } else {
//       this.miniCam = new THREE.PerspectiveCamera(this.data.fov, 1, this.data.near, this.data.far);
//     }

//     // position camera like original
//     this._computeAndApplyLocation();

//     // start in layer 0 for snapshot
//     this.miniCam.layers.enable(0);
//     this.miniCam.layers.disable(7);

//     // size + resize
//     this._resize = () => {
//       const h = Math.max(1, Math.floor(window.innerHeight * this.data.viewFrac));
//       const w = h;
//       this.miniRenderer.setSize(w, h, false);
//       dom.style.width = w + "px";
//       dom.style.height = h + "px";

//       if (this.miniCam.isPerspectiveCamera) {
//         this.miniCam.aspect = w / h;
//         this.miniCam.updateProjectionMatrix();
//       } else {
//         const aspect = w / h;
//         const halfW = this.data.orthoHalf;
//         const halfH = halfW / aspect;
//         this.miniCam.left = -halfW;
//         this.miniCam.right =  halfW;
//         this.miniCam.top =    halfH;
//         this.miniCam.bottom = -halfH;
//         this.miniCam.updateProjectionMatrix();
//       }
//     };
//     this._resize();
//     window.addEventListener("resize", this._resize);

//     // take picture (layer 0) and save URL
//     this._stillURL = this._captureStillURL();

//     // apply still as canvas background
//     if (this._stillURL) {
//       this._applyStillToHUD(this._stillURL);
//     }

//     // switch to overlay layer 7
//     this.miniCam.layers.disable(0);
//     this.miniCam.layers.enable(7);

//     // arrow overlay bound to main camera
//     // this._arrowEnt = document.createElement("a-entity");
//     // this._arrowEnt.setAttribute("minimap-arrow", { src: "assets/ui/minimap-arrow.png" });
//     // const mainCamEl = document.querySelector("#camera");
//     // if (mainCamEl) mainCamEl.appendChild(this._arrowEnt);

//     // render throttle
//     this._acc = this.data.intervalMs;
//   },

//   _computeAndApplyLocation: function () {
//     const THREE = window.THREE;
//     const planeEl = document.querySelector("#segmented-plane");
//     if (!planeEl) return;

//     const segLenW = parseFloat(planeEl.segLenW);
//     const segLenH = parseFloat(planeEl.segLenH);
//     const padding = 1.12;

//     const centerX = segLenW / 2;
//     const centerZ = segLenH / 2;

//     const aspect = window.innerWidth / window.innerHeight;
//     const vfovRad = (this.data.fov * Math.PI) / 180;
//     const hfovRad = 2 * Math.atan(aspect * Math.tan(vfovRad / 2));

//     const halfNeeded = Math.max(segLenW, segLenH) * 0.5 * padding;
//     const halfAngleLim = Math.min(vfovRad / 2, hfovRad / 2);
//     const requiredY = halfNeeded / Math.tan(halfAngleLim);

//     const elevArr = Array.isArray(planeEl.remainingElevationData) ? planeEl.remainingElevationData : [];
//     const finiteElev = elevArr.filter(Number.isFinite);
//     const maxElevationInPlane = finiteElev.length ? Math.max(...finiteElev) : 0;

//     const finalPos = new THREE.Vector3(centerX, requiredY + maxElevationInPlane, centerZ);
//     this.miniCam.position.copy(finalPos);
//     this.miniCam.lookAt(centerX, 0, centerZ);
//   },
//     // draw dataURL into HUD canvas and refresh the plane's texture
//   _applyStillToHUD: function (dataURL) {
//     if (!dataURL) return;
//     const canvas = document.querySelector('#minimap-tex');
//     if (!canvas) return;

//     const ctx = canvas.getContext('2d');
//     const img = new Image();
//     img.onload = () => {
//       const cw = canvas.width, ch = canvas.height;
//       ctx.clearRect(0, 0, cw, ch);

//       // cover-fit into square canvas
//       const iw = img.width, ih = img.height;
//       const scale = Math.max(cw / iw, ch / ih);
//       const dw = iw * scale, dh = ih * scale;
//       const dx = (cw - dw) / 2, dy = (ch - dh) / 2;
//       ctx.drawImage(img, dx, dy, dw, dh);

//       // mark the texture dirty so Three updates it
//       const planeEl = document.querySelector('#minimap-plane');
//       if (planeEl) {
//         const mesh = planeEl.getObject3D('mesh');
//         if (mesh) {
//           const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
//           if (mat && mat.map) mat.map.needsUpdate = true;
//         }
//       }
//     };
//     img.src = dataURL;
//   },

//   tick: function (t, dt) {
//     if (!this.miniRenderer || !this.miniCam || !this.scene) return;
//     if (this._isHidden) return;
//     this._acc += dt;
//     if (this._acc < this.data.intervalMs) return;
//     this._acc = 0;

//     const originalBackground = this.scene.background;
//     this.scene.background = null;
//     this.miniRenderer.render(this.scene, this.miniCam);
//     this.scene.background = originalBackground;
//   },

//   setInvisible: function () {
//     this._isHidden = true;
//     this.miniRenderer.domElement.style.display = "none"
//   },

//   setVisible: function () {
//     this._isHidden = false;
//     this.miniRenderer.domElement.style.display = "block";
//   },

//   remove: function () {
//     if (this._resize)
//       window.removeEventListener("resize", this._resize);

//     if (this.miniRenderer) {
//       const el = this.miniRenderer.domElement;
//       if (el && el.parentNode)
//         el.parentNode.removeChild(el);

//       this.miniRenderer.dispose();
//       this.miniRenderer = null;
//     }

//     const camEl = document.querySelector("#camera");
//     if (camEl && this._arrowEnt && this._arrowEnt.parentNode === camEl) {
//       camEl.removeChild(this._arrowEnt);
//     }

//     this._arrowEnt = null;
//   }
// });


AFRAME.registerComponent('initialize-arrow', {
  init() {
    // rotation order for yaw-only correction
    this.el.object3D.rotation.order = 'XYZ';

    // ensure layer 7 on all descendants
    const applyLayers = () => this.el.object3D.traverse(o => o.layers.set(7));
    if (this.el.getObject3D('mesh')) applyLayers();
    this.el.addEventListener('object3dset', e => { if (e.detail.type === 'mesh') applyLayers(); });
    this.el.addEventListener('loaded', applyLayers);

    // helper to set circle radius after it exists/loads
    const applyRadius = (r) => {
      const circle = this.el.querySelector('a-circle');
      const setR = () => circle.setAttribute('geometry', `primitive: circle; radius: ${r}`);
      if (circle) {
        if (circle.hasLoaded) setR();
        else circle.addEventListener('loaded', setR, { once: true });
      } else {
        this.el.addEventListener('child-attached', (e) => {
          if (e.detail.el && e.detail.el.tagName === 'A-CIRCLE') {
            const c = e.detail.el;
            if (c.hasLoaded) c.setAttribute('geometry', `primitive: circle; radius: ${r}`);
            else c.addEventListener('loaded', () => c.setAttribute('geometry', `primitive: circle; radius: ${r}`), { once: true });
          }
        }, { once: true });
      }
    };

    // wait for the plane to fire 'plane-completed' before using its data
    const plane = document.querySelector('#segmented-plane');
    if (plane) {
      plane.addEventListener('plane-completed', () => {
        const segH = parseFloat(plane.segLenH);
        if (Number.isFinite(segH)) {
          const r = Math.floor(segH / 20);
          // const r = 10000;
          applyRadius(r);
        }
      }, { once: true });
    }
  },

  tick() {
    const parentObj = this.el.parentEl && this.el.parentEl.object3D; // camera
    if (!parentObj) return;
    const r = parentObj.rotation; // camera local Euler
    // Cancel X (pitch) and Z (roll); keep Y (yaw) via parenting
    this.el.object3D.rotation.set(-r.x, 0, -r.z);
  }
});



