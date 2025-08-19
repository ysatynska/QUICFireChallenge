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

    // --- Vertical Movement Logic (No Changes Here) ---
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

    const movSpeedSlider  = document.getElementById('mov-speed-slider');
    const movSpeedValueEl  = document.getElementById('mov-speed-value');
    const navmeshMovSpeedSlider = document.getElementById('navmesh-mov-speed-slider');
    const navmeshMovSpeedValue = document.getElementById('navmesh-mov-speed-value');
    
    const startBtn  = document.getElementById('initial-start-button');
    const pauseBtn  = document.getElementById('pause-resume-button');
    const resetBtn  = document.getElementById('reset-button');

    const groundCB    = document.getElementById('toggle-ground');
    const treeFireCB  = document.getElementById('toggle-treefires');
    const treesCB     = document.getElementById('toggle-trees');
    const navmeshCB   = document.getElementById('toggle-navmesh'); 
    const statsCB     = document.getElementById('toggle-stats');
    const minimapCB   = document.getElementById('toggle-minimap');

    /* ---------- A-Frame/Three.js refs ---------- */
    const sceneEl     = document.querySelector('a-scene');
    // FIX: Use a local const for cameraEl inside this function for reliability.
    const cameraEl    = document.querySelector('#camera');
    const planeEl     = document.querySelector('#segmented-plane');
    const fireLogs    = treesEntity.components['fire-from-logs'];
    const fireMgr     = treesEntity.components['fire-manager'];

    /* ---------- show panel ---------- */
    loadingEl.classList.add('hidden');
    contentEl.classList.remove('hidden');

    /* ---------- (No changes to these sections) ---------- */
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
    treesCB.addEventListener('change', e => {
      if (fireLogs?.isPlaying) pauseBtn.click();
      const v = e.target.checked;
      treesEntity.object3D.visible = v;
      if (treeFireCB.checked !== v) {
        treeFireCB.checked = v;
        treeFireCB.dispatchEvent(new Event('change'));
      }
    });
    statsCB.addEventListener('change', e => {
      if (statsCB.checked) {
        sceneEl.setAttribute('stats', '');
      } else {
        sceneEl.removeAttribute('stats');
      }
    });

    // GHOST MOVEMENT SPEED CODE (FIXED)
    // FIX: Using local `cameraEl` instead of `this.cameraEl`
    const sceneSpeed = cameraEl.getAttribute('camera-controls')?.speed ?? 25;
    movSpeedSlider.value      = sceneSpeed * 2;
    movSpeedValueEl.textContent = `${movSpeedSlider.value} m/s`;
    movSpeedSlider.addEventListener('input', e => {
      const real   = parseFloat(e.target.value);
      const scene  = real / 2;
      movSpeedValueEl.textContent = `${real.toFixed(1)} m/s`;
      cameraEl.setAttribute('camera-controls', 'speed', scene);
    });

    // NAVMESH MOVEMENT SPEED CODE (FIXED)
    // FIX: Using local `cameraEl` instead of `this.cameraEl`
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
    //         NAVMESH (FIXED)
    //==========================
    const raycaster = new THREE.Raycaster();
    
    // FIX: Logic is now correct for a "Ghost Mode" or "Fly Mode" checkbox.
    // CHECKED = Fly Mode ON, Navmesh OFF.
    // UNCHECKED = Fly Mode OFF, Navmesh ON.
    navmeshCB.addEventListener('change', e => {
      const isGhostMode = e.target.checked;
      const navmeshConstraint = cameraEl.components['simple-navmesh-constraint'];

      if (isGhostMode) {
        // --- Enable flying ---
        cameraEl.setAttribute('wasd-controls', 'fly', true);
        if (navmeshConstraint) {
            cameraEl.setAttribute('simple-navmesh-constraint', 'enabled', false);
        }
      } else {
        // --- Disable flying and enable navmesh ---
        cameraEl.setAttribute('wasd-controls', 'fly', false);
        findLandingSpot(); // Put camera on the ground
        if (navmeshConstraint) {
            cameraEl.setAttribute('simple-navmesh-constraint', 'enabled', true);
            navmeshConstraint.updateNavmeshEntities();
        } else {
            cameraEl.setAttribute('simple-navmesh-constraint', 'enabled: true');
        }
      }
    });
    
    // --- Helper functions for navmesh (FIXED) ---
    function findLandingSpot() {
      const planeMesh = planeEl.getObject3D('mesh');
      if (!planeMesh) return;
      // FIX: Using local `cameraEl` instead of `this.cameraEl`
      const cameraPosition = new THREE.Vector3();
      cameraEl.object3D.getWorldPosition(cameraPosition);

      raycaster.set(cameraPosition, new THREE.Vector3(0, -1, 0));
      let intersects = raycaster.intersectObject(planeMesh, true);
      if (intersects.length > 0) {
        teleportCamera(intersects[0].point);
        return;
      }
      
      raycaster.set(cameraPosition, new THREE.Vector3(0, 1, 0));
      intersects = raycaster.intersectObject(planeMesh, true);
      if (intersects.length > 0) {
        teleportCamera(intersects[0].point);
        return;
      }
      teleportToCorner(planeMesh);
    }

    function teleportCamera(position) {
      // FIX: Using local `cameraEl` instead of `this.cameraEl`
      cameraEl.setAttribute('position', { x: position.x, y: position.y + .8, z: position.z });
    }

    function teleportToCorner(planeMesh) {
      const segLenW = planeEl.segLenW;
      const segLenH = planeEl.segLenH;
      const positions = planeMesh.geometry.attributes.position.array;

      if (!segLenW || !segLenH || !positions) {
        console.error('Navmesh Toggle: Plane data not found for corner teleport.');
        teleportCamera(new THREE.Vector3(0, 0, 0));
        return;
      }
      
      const cornerIdx = (segLenW * (segLenH - 1)) * 3;
      const localCorner = new THREE.Vector3(positions[cornerIdx], positions[cornerIdx + 1], positions[cornerIdx + 2]);
      const worldCorner = planeMesh.localToWorld(localCorner.clone());
      teleportCamera(worldCorner);
    }
  }
});

/**
 * Component: minimap-overlay
 *
 * Purpose:
 *   Renders a top-down minimap as a fixed overlay using a secondary Three.js camera and renderer.
 *   Appends a transparent WebGL canvas with a background image (#mmbg), auto-sizes with the window,
 *   and redraws on a timer. Supports perspective or orthographic projection.
 *
 * Schema:
 *   - pixelRatio {number}     Renderer pixel ratio for clarity vs performance. Default: 0.5.
 *   - intervalMs {number}     Milliseconds between re-renders. Default: 250.
 *   - orthographic {boolean}  Use OrthographicCamera when true, else PerspectiveCamera. Default: false.
 *   - attachTo {string}       CSS selector to attach the canvas. "body" uses document.body. Default: "body".
 *   - fov {number}            Vertical FOV in degrees for perspective mode. Default: 30.
 *   - near {number}           Near clipping plane distance. Default: 0.1.
 *   - far {number}            Far clipping plane distance. Default: 10000.
 *   - orthoHalf {number}      Half width used to set the orthographic frustum. Default: 500.
 *   - viewFrac {number}       Fraction of window height for minimap size (square). Default: 0.2.
 *
 * Preconditions:
 *   - window.THREE is loaded and provides WebGLRenderer, Cameras, Vector3.
 *   - An element with id "#segmented-plane" exists, exposes segLenW, segLenH, remainingElevationData,
 *     and fires the "plane-completed" event before minimap init.
 *   - An image or asset with id "#mmbg" exists and has a valid .src for the canvas background.
 *   - A camera entity with id "#camera" exists. The component attaches a child entity with the "minimap-arrow" component.
 *   - The "minimap-arrow" component and its asset "assets/ui/minimap-arrow.png" are available.
 *   - Objects you want visible on the minimap are on layer 7 (miniCam enables layer 7 and disables 0), or adjust layers.
 *   - The DOM node referenced by `attachTo` exists, or use "body".
 */
AFRAME.registerComponent("minimap-overlay", {
  schema: {
    pixelRatio:  { type: "number", default: 0.5 },
    intervalMs:  { type: "number", default: 250 },
    orthographic:{ type: "boolean",default: false },
    attachTo:    { type: "string", default: "body" },
    fov:         { type: "number", default: 30 },
    near:        { type: "number", default: 0.1 },
    far:         { type: "number", default: 10000 },
    orthoHalf:   { type: "number", default: 500 },
    viewFrac:    { type: "number", default: 0.2 }
  },

  init: function () {
    const planeEl = document.querySelector("#segmented-plane");
    planeEl.addEventListener("plane-completed", () => {
      const THREE = window.THREE;

      this.miniRenderer = new THREE.WebGLRenderer({
        antialias: false,
        alpha: true,
        powerPreference: "low-power",
        stencil: false,
        depth: true,
        preserveDrawingBuffer: false
      });
      this.miniRenderer.shadowMap.enabled = false;
      this.miniRenderer.setClearAlpha(0);
      this.miniRenderer.setPixelRatio(this.data.pixelRatio);

      this.backgroundSrc = document.querySelector("#mmbg").src;

      const dom = this.miniRenderer.domElement;
      dom.style.backgroundImage = `url(${this.backgroundSrc})`;
      dom.style.backgroundSize = "contain"; 
      dom.style.backgroundPosition = "center";
      dom.style.position = "fixed";
      dom.style.left = "12px";
      dom.style.top  = "12px";
      dom.style.pointerEvents = "none";
      dom.style.zIndex = "999";

      dom.style.boxSizing = "border-box";
      dom.style.border = "1px solid rgba(255,255,255,0.9)"; 
      dom.style.borderRadius = "5px";                      
      dom.style.boxShadow = "0 6px 18px rgba(0,0,0,0.35)";  

      const parent =
        this.data.attachTo === "body"
          ? document.body
          : document.querySelector(this.data.attachTo);
      parent.appendChild(dom);

      this.scene = this.el.sceneEl.object3D;
      if (this.data.orthographic) {
        this.miniCam = new THREE.OrthographicCamera(-1, 1, 1, -1, this.data.near, this.data.far);
      } else {
        this.miniCam = new THREE.PerspectiveCamera(this.data.fov, 1, this.data.near, this.data.far);
      }

      this._computeAndApplyLocation();

      this.miniCam.layers.enable(7);
      this.miniCam.layers.disable(0);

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

      // create the arrow entity and attach the component
      this._arrowEnt = document.createElement("a-entity");
      this._arrowEnt.setAttribute("minimap-arrow", {
        src: "assets/ui/minimap-arrow.png"
      });
      // // add to the camera so it tracks the active camera
      document.querySelector("#camera").appendChild(this._arrowEnt);

      this._acc = this.data.intervalMs;
    }, { once: true });
  },

  _computeAndApplyLocation: function () {
    const THREE = window.THREE;
    const planeEl = document.querySelector("#segmented-plane");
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

    const maxElevationInPlane = Math.max(...planeEl.remainingElevationData.filter(Number.isFinite));

    const finalPos = new THREE.Vector3(centerX, requiredY + maxElevationInPlane, centerZ);
    this.miniCam.position.copy(finalPos);
    this.miniCam.lookAt(centerX, 0, centerZ);
  },

tick: function (t, dt) {
    if (!this.miniRenderer || !this.miniCam || !this.scene) return;
    this._acc += dt;
    if (this._acc < this.data.intervalMs) return;
    this._acc = 0;

    //to make sure bg doesn't affect the minimap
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
    }
    document.querySelector("#camera").removeChild(this._arrowEnt);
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