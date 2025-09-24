import { vizConfig } from '/src/config.js';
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
    const plumeEl = document.querySelector('#plumes');
    const sceneEl = this.el;
    if (!treesEntity) {
      console.error('Controls could not find #trees-entity on initial load.');
      return;
    }

    const checkSkybox = (treesEntity, sceneEl) => {
      if (window.matchMedia('(pointer: coarse)').matches) this.setupControls(treesEntity);
      if (sceneEl.skyboxLoaded) this.setupControls(treesEntity);
      else sceneEl.addEventListener('skybox-loaded', () => this.setupControls(treesEntity));
    };

    if (vizConfig.fidelity === "high"){
      const x = plumeEl.components['conformal-plume-stack-manager'];
      const zCount = x ? x.data.zCount : 10;
      if ((plumeEl.layersLoaded ) && (plumeEl.layersLoaded ?? -1) >= zCount) {
        checkSkybox(treesEntity, sceneEl)
      } else {
        plumeEl.addEventListener('conformal-plume-all-ready', () => {
          if ((plumeEl.layersLoaded | 0) >= (zCount | 0)) {
            checkSkybox(treesEntity, sceneEl)
          } else {
            return;
          }
        });
      }
    }
    else if (vizConfig.fidelity === "low" || vizConfig.fidelity === "med"){
    if (!treesEntity) {
      console.error('Controls could not find #trees-entity on initial load.');
      return;
    }
    if (!treesEntity.all_trees_loaded) {
      treesEntity.addEventListener('all-trees-loaded', () => {
        checkSkybox(treesEntity, sceneEl)
      });
    } else {
      checkSkybox(treesEntity, sceneEl)
    }

    }

    // ===== Movement (from OLD version) =====
    // Vertical movement only (I/K) when wasd-controls.fly is true.
    this.cameraEl = document.querySelector('#camera');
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
    const smokeCB   = document.getElementById('toggle-smoke'); 
    const arrowsCB   = document.getElementById('toggle-arrows');

    /* ---------- A-Frame/Three.js refs ---------- */
    const sceneEl     = document.querySelector('a-scene');
    const cameraEl    = document.querySelector('#camera'); // local ref for reliability
    const planeEl     = document.querySelector('#segmented-plane');
    const fireLogs    = treesEntity.components['fire-from-logs'];
    const fireMgr     = treesEntity.components['fire-manager'];
    const treeTerrain = treesEntity.components['tree-terrain'];
    const miniMap     = sceneEl.components['minimap-overlay'];

    /* ---------- show panel ---------- */
    loadingEl.classList.add('hidden');
    contentEl.classList.remove('hidden');

    /* ---------- unchanged UI handlers ---------- */
    const initSpeed = fireLogs?.data.speed ?? 30;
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

    // grab the controls that grey out via :disabled
    const treeControls = document.querySelectorAll('#tree-slider, #tree-filter input[type="checkbox"]');
    const setTreeControlsDisabled = (disabled) => {
      treeControls.forEach(el => { el.disabled = disabled; });
    };

    startBtn.addEventListener('click', () => {
      fireLogs?.play();
      startBtn.classList.add('hidden');
      pauseBtn.classList.remove('hidden');
      resetBtn.classList.remove('hidden');
      setTreeControlsDisabled(true);   // lock while running
    });

    pauseBtn.addEventListener('click', () => {
      const playing = fireLogs?.togglePause(); // true means now playing
      pauseBtn.textContent = playing ? 'Pause' : 'Resume';
    });

    resetBtn.addEventListener('click', () => {
      if (pauseBtn.textContent === 'Pause') pauseBtn.click(); // ensure paused
      fireLogs?.resetSimulation();
      fireMgr?.extinguishAllFires();
      startBtn.classList.remove('hidden');
      pauseBtn.classList.add('hidden');
      resetBtn.classList.add('hidden');
      pauseBtn.textContent = 'Pause';
      setTreeControlsDisabled(false);          // unlock after reset
      console.log('RESET!');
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

    function hidePlumes(vis) {
      document.querySelectorAll('[conformal-plane-stack]').forEach(el => {
        const c = el.components['conformal-plane-stack'];
        if (c && c._inst) c._inst.visible = vis;
      });
    };

    smokeCB?.addEventListener('change', e => {
      hidePlumes(e.target.checked);
    });

    function hideArrows(vis) {
      const el = document.querySelector('[wind-arrows-stack-stream]');
      el.setAttribute('wind-arrows-stack-stream', 'enabled', vis);
    };

    arrowsCB?.addEventListener('change', e => {
      hideArrows(e.target.checked);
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

    const wasdControls = cameraEl?.components?.['wasd-controls'];

    const initialAcceleration = wasdControls?.data?.acceleration ?? 20;

    if (navmeshMovSpeedSlider && navmeshMovSpeedValue) {
      navmeshMovSpeedSlider.value = String(initialAcceleration);
      navmeshMovSpeedValue.textContent = `${initialAcceleration.toFixed(1)}`;

      navmeshMovSpeedSlider.addEventListener('input', e => {
        const newAcceleration = parseFloat(e.target.value);
        console.log(newAcceleration);
        navmeshMovSpeedValue.textContent = `${newAcceleration.toFixed(1)} `;
        cameraEl.setAttribute('wasd-controls', 'acceleration', newAcceleration);
      });
    }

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
      cameraEl.setAttribute('position', { x: x, y: y - (height - 1.6) + 0.01, z: z });
    }

    function teleportCameraUp(height){
      const {x,y,z} = cameraEl.getAttribute('position');
      cameraEl.setAttribute('position', { x: x, y: y + (height + 1.6) - 0.01, z: z });
    }

    //doesnt work for some godforsaken reason. replacement overrwriting pos w translating curr pos
    function teleportToCorner(planeMesh) {
      console.log(planeEl.spawnCorner);
      cameraEl.setAttribute('position', {
        x: planeEl.spawnCorner.x,
        y: planeEl.spawnCorner.y + 1.6,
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
    const planeEl = document.querySelector("#segmented-plane");
    const scene = this.el.sceneEl || this.el;
    const waitForPlane = () => {
      if (planeEl.hasFinished) {
        this._firstRun();
      } else {
        scene.addEventListener('plane-completed', this._firstRun, { once: true });
      }
    };

    if (scene.hasLoaded) {
      waitForPlane();
    } else {
      scene.addEventListener('loaded', waitForPlane, { once: true });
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
    this.el.minimapDOM = dom;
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
    if (this._isHidden) return;
    this._acc += dt;
    if (this._acc < this.data.intervalMs) return;
    this._acc = 0;

    const originalBackground = this.scene.background;
    this.scene.background = null;
    this.miniRenderer.render(this.scene, this.miniCam);
    this.scene.background = originalBackground;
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
AFRAME.registerComponent('emissions-mburnt-stats', {
  schema: { updateIntervalMs: { type: 'number', default: 1000 } },
  init () {
    const v = vizConfig;
    this.fireDir = `/data/${v.scenario}_data/stats/`;
    this.filenames = [`total_emissions.csv`, `total_mass_burnt.csv`];
    const treesEntity = document.querySelector('#trees-entity');
    this.fireLogs = treesEntity.components['fire-from-logs'];
    this.fireMan = treesEntity.components['fire-manager'];

    // Data containers
    this.massBurnt = { byTime: new Map(), rows: [] };     // { time -> { massKg, massPct } }
    this.emissions = { byTime: new Map(), rows: [] };     // { time -> { co2, pm25 } }

    this.hasLoaded = false;
    // Load both, then emit when done
    const [emissionsFile, massFile] = this.filenames;

    Promise.allSettled([
      this.loadAndParse(emissionsFile, 'emissions'),
      this.loadAndParse(massFile, 'mass')
    ]).then(() => {
      this.hasLoaded = true;
      this.el.emit('stats-loaded', { massBurnt: this.massBurnt, emissions: this.emissions });
    });
    this.isPaused = false;
    this.isStopped = true;
    this.currTime = 0;
    this._lastHudUpdateMs = 0;

    // HUD internals
    this._hudEl = null;
    this._hudLastTime = null;
    this._prevIdle = true;
    this._lastVals = { co2: null, pm25: null, massKg: null, massPct: null };
  },

  tick(time) {
    if (!this.hasLoaded) return;

    this.isPaused = !this.fireLogs.isPlaying && (this.fireLogs.simulationTime > 0 || this.fireLogs.lastProcessedTime >= 0);
    this.isStopped = !this.fireLogs.isPlaying && this.fireLogs.simulationTime === 0 && this.fireLogs.lastProcessedTime === -1;

    if (this.isStopped) {
      this._removeHUD();
      this._hudLastTime = null;
      this._prevIdle = true;
      this._lastVals = { co2: null, pm25: null, massKg: null, massPct: null };
      return;
    } else if (this._prevIdle) {
      this._ensureHUD();
      this._prevIdle = false;
    }

    if (this.isPaused) return;

    this.currTime = this.fireLogs.simulationTime;

    // throttle
    if (time - this._lastHudUpdateMs < this.data.updateIntervalMs) return;
    this._lastHudUpdateMs = time;

    const t = Math.floor(this.currTime);
    if (t !== this._hudLastTime) {
      const e = this.emissions.byTime.get(t);
      const m = this.massBurnt.byTime.get(t);
      if (e || m) {
        this._renderHUD(t, e, m);
        this._hudLastTime = t;
      }
    }
  },

  async loadAndParse (filename, kind) {
    const url = `${this.fireDir}${filename}`;
    try {
      const txt = await fetch(url).then(r => {
        if (!r.ok) throw new Error(`HTTP ${r.status} for ${url}`);
        return r.text();
      });

      const rows = this.parseCSV(txt);
      const startIdx = this.hasHeader(rows) ? 1 : 0;

      for (let i = startIdx; i < rows.length; i++) {
        const r = rows[i];
        if (!r || r.length === 0) continue;

        const time = this.toNumberOrString(r[0]);

        if (kind === 'mass') {
          // total_mass_burnt.csv: col0=time, col1=mass burnt kg, col2=mass burnt %
          const massKg = parseFloat(r[1]);
          const massPct = parseFloat(r[2]);
          this.massBurnt.byTime.set(time, { massKg, massPct });
          this.massBurnt.rows.push({ time, massKg, massPct });
        } else if (kind === 'emissions') {
          // total_emissions.csv: col0=time, col4=total cumulative CO2, col5=total cumulative PM2.5
          const co2 = parseFloat(r[4]);
          const pm25 = parseFloat(r[5]);
          this.emissions.byTime.set(time, { co2, pm25 });
          this.emissions.rows.push({ time, co2, pm25 });
        }
      }
    } catch (err) {
      console.error(`[emissions-mburnt-stats] Failed reading ${url}`, err);
    }
  },

  // Simple CSV parser (no quoted field handling needed for numeric-only files)
  parseCSV (text) {
    return text
      .trim()
      .split(/\r?\n/)
      .filter(l => l.trim().length)
      .map(line => line.split(',').map(s => s.trim()));
  },

  hasHeader (rows) {
    if (!rows || rows.length === 0) return false;
    const first = rows[0][0];
    const n = Number(first);
    // If first field of first row is not numeric, treat first row as header
    return Number.isNaN(n);
  },

  toNumberOrString (val) {
    const n = Number(val);
    return Number.isNaN(n) ? val : n;
  },

  // ----- HUD helpers (no changes to existing systems, just DOM overlay) -----
  _ensureHUD () {
    if (this._hudEl) return;
    const el = document.createElement('div');
    el.id = 'emissions-mburnt-hud';
    Object.assign(el.style, {
      position: 'fixed',
      bottom: '12px',
      left: '12px',
      zIndex: 10000,
      background: 'rgba(0, 0, 0, 0.7)',
      color: '#fff',
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace',
      fontSize: '14px',
      lineHeight: '1.4',
      padding: '10px 12px',
      borderRadius: '6px',
      border: '1px solid #444',
      boxShadow: '0 2px 5px rgba(0,0,0,0.2)',
      pointerEvents: 'none',
      whiteSpace: 'nowrap',
      minWidth: '220px',
      maxWidth: '420px'
    });
    el.innerHTML = `
      <div style="font-weight:600; margin-bottom:6px;">Fire Playback Stats</div>
      <div id="hud-time">Time Elapsed: — m — s</div>
      <div id="hud-em-co2">CO: —</div>
      <div id="hud-em-pm25">PM2.5: —</div>
      <div id="hud-mb-kg">Mass Burnt: — kg</div>
      <div id="hud-mb-pct">% Mass Burnt: —%</div>
    `;
    document.body.appendChild(el);
    this._hudEl = el;
  },

  _removeHUD () {
    if (!this._hudEl) return;
    this._hudEl.remove();
    this._hudEl = null;
  },

  _fmtNum (v, digits = 0) {
    if (!Number.isFinite(v)) return '—';
    return v.toLocaleString(undefined, { maximumFractionDigits: digits, minimumFractionDigits: digits });
  },

  _renderHUD (t, e, m) {
    this._ensureHUD();
    const el = this._hudEl;
    if (!el) return;

    // pull new values when present; otherwise fall back to last known
    const co2    = (e && Number.isFinite(e.co2))       ? e.co2       : this._lastVals.co2;
    const pm25   = (e && Number.isFinite(e.pm25))      ? e.pm25      : this._lastVals.pm25;
    const massKg = (m && Number.isFinite(m.massKg))    ? m.massKg    : this._lastVals.massKg;
    const massPct= (m && Number.isFinite(m.massPct))   ? m.massPct   : this._lastVals.massPct;

    // update cache only for values we actually received
    if (e) {
      if (Number.isFinite(e.co2))  this._lastVals.co2  = e.co2;
      if (Number.isFinite(e.pm25)) this._lastVals.pm25 = e.pm25;
    }
    if (m) {
      if (Number.isFinite(m.massKg))  this._lastVals.massKg  = m.massKg;
      if (Number.isFinite(m.massPct)) this._lastVals.massPct = m.massPct;
    }

    // format (keep '—' only if we truly have no prior value)
    const co2Text  = Number.isFinite(co2)     ? this._fmtNum(co2, 0)     + ' kg' : '—';
    const pm25Text = Number.isFinite(pm25)    ? this._fmtNum(pm25, 0)    + ' g' : '—';
    const mbKgText = Number.isFinite(massKg)  ? this._fmtNum(massKg, 0)  + ' kg' : '— kg';
    const mbPcText = Number.isFinite(massPct) ? this._fmtNum(massPct, 1) + '%' : '—%';

    el.querySelector('#hud-time').textContent =`Time Elapsed: ${Math.floor(t / 60)}m ${t % 60}s`;
    el.querySelector('#hud-em-co2').textContent  = `CO: ${co2Text}`;
    el.querySelector('#hud-em-pm25').textContent = `PM2.5: ${pm25Text}`;
    el.querySelector('#hud-mb-kg').textContent   = `Mass Burnt: ${mbKgText}`;
    el.querySelector('#hud-mb-pct').textContent  = `% Mass Burnt: ${mbPcText}`;
  },

  remove () {
    this._removeHUD();
  }
});




