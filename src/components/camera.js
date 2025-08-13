//PRE: must have canvas #cam and #secondarycamera entity
AFRAME.registerComponent("add-second-camera", {
  init: function() {
    this.plane = document.querySelector("#segmented-plane");
    this.canvas = document.querySelector("#cam");
    this.ctx = this.canvas.getContext("2d");
    this.secondaryCamEl = document.querySelector("#secondarycam");
    this.secondaryCam = this.secondaryCamEl.components.camera.camera;
    if (this.el.components["add-elevation"] && this.el.components["add-elevation"].hasFinished) {
      this.setupSecondCam();
    } else {
      this.el.addEventListener("plane-completed", () => {
        this.setupSecondCam(); 
      });
    }
  },
  
  setupSecondCam: function() {
    const max = Math.max(...this.plane.remainingElevationData);
    const w_mid = this.plane.segLenW/2;
    const h_mid = this.plane.segLenH/2;
    this.secondaryCamEl.setAttribute('position', {
      x: w_mid,
      y: max + 125,
      z: -1 * h_mid
    });
  },

  tick: function() {
    if (!this.secondaryCam) return;
    
    this.el.renderer.render(this.el.sceneEl.object3D, this.secondaryCam);
    this.ctx.drawImage(this.el.renderer.domElement, 0, 0, 1024, 1024);
  }
});

// Must sit on the a-camera (or its rig) entity.
// WASD / arrows move at constant `speed` (m/s).
// 'i' / 'k' raise-lower at `elevationSpeed` (m/s).
AFRAME.registerComponent('camera-controls', {
  schema: {
    speed:           {type: 'number', default: 5},   // ← constant walk speed
    elevationSpeed:  {type: 'number', default: 20},
    moveUpKey:       {type: 'string',  default: 'i'},
    moveDownKey:     {type: 'string',  default: 'k'},
    fly:             {type: 'boolean', default: false},
  },

  init() {
    this.moveFlags = {
      forward:false, back:false, left:false, right:false,
      up:false, down:false
    };

    const KEYMAP = {
      'w':'forward',   'arrowup':'forward',
      's':'back',      'arrowdown':'back',
      'a':'left',      'arrowleft':'left',
      'd':'right',     'arrowright':'right'
    };

    const upKey   = this.data.moveUpKey.toLowerCase();
    const downKey = this.data.moveDownKey.toLowerCase();

    this._onKey = (e, val) => {
      if(this.data.fly){
        const k = e.key.toLowerCase();
        if (KEYMAP[k] !== undefined) this.moveFlags[KEYMAP[k]] = val;
        if (k === upKey)   this.moveFlags.up   = val;
        if (k === downKey) this.moveFlags.down = val;
      }
    };

    window.addEventListener('keydown', e => this._onKey(e, true));
    window.addEventListener('keyup',   e => this._onKey(e, false));
    window.addEventListener('blur',    () => this._resetFlags());
    document.addEventListener('pointerlockchange', () => this._resetFlags());

    this.moveVec   = new THREE.Vector3();
    this.camQuat   = new THREE.Quaternion();
  },

  remove() { this._resetFlags(); },

  _resetFlags() {
    for (const k in this.moveFlags) this.moveFlags[k] = false;
  },

  tick(time, delta) {
    if (!delta) return;
    const dt = delta / 1000;
    const {speed, elevationSpeed} = this.data;
    const f = this.moveFlags;
    const v = this.moveVec.set(0,0,0);

    // horizontal intent
    if (f.forward) v.z -= 1;
    if (f.back)    v.z += 1;
    if (f.left)    v.x -= 1;
    if (f.right)   v.x += 1;

    // apply speed & heading
    if (v.lengthSq() > 0) {
      v.normalize().multiplyScalar(speed * dt);

      // rotate by camera yaw (ignore pitch for horizontal motion)
      this.el.object3D.getWorldQuaternion(this.camQuat);
      const yawOnly = new THREE.Euler().setFromQuaternion(this.camQuat, 'YXZ');
      yawOnly.x = yawOnly.z = 0;
      v.applyEuler(yawOnly);

      this.el.object3D.position.add(v);
    }

    // elevation (not rotated)
    const dy =
        (f.up   ?  5 : 0) +
        (f.down ? -5 : 0);
    if (dy !== 0) this.el.object3D.position.y += dy * elevationSpeed * dt;
  }
});

AFRAME.registerComponent("minimap-overlay", {
  schema: {
    pixelRatio:  { type: "number", default: 0.5 },
    intervalMs:  { type: "number", default: 250 },
    orthographic:{ type: "boolean",default: false },
    attachTo:    { type: "string", default: "body" },
    spawn:       { type: "vec3",   default: { x: 168.64, y: 2427.96, z: 139.63 } },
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
      this.worldPos.x + this.data.size / 2,
      this.worldPos.y + this.data.heightOffset,
      this.worldPos.z - this.data.size / 2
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


// Displays position. Useful for debugging.
AFRAME.registerComponent("position-hud", {
  schema: {
    target:     { type: "selector" },      // entity to track; default = active camera
    intervalMs: { type: "number", default: 100 },
    decimals:   { type: "int",    default: 2 },
    local:      { type: "boolean", default: false }, // true = local position, false = world
    attachTo:   { type: "string", default: "body" }, // CSS selector or "body"
    top:        { type: "string", default: "8px" },
    left:       { type: "string", default: "8px" }
  },

  init: function () {
    this._acc = 0;
    this._v = new THREE.Vector3();
    this._resolveTarget = this._resolveTarget.bind(this);

    const el = document.createElement("div");
    el.style.position = "fixed";
    el.style.top = this.data.top;
    el.style.left = this.data.left;
    el.style.zIndex = "9999";
    el.style.pointerEvents = "none";
    el.style.font = "12px/1.2 monospace";
    el.style.padding = "4px 6px";
    el.style.background = "rgba(0,0,0,0.45)";
    el.style.color = "#fff";
    el.textContent = "x: 0 y: 0 z: 0";
    this.hudEl = el;

    const parent =
      this.data.attachTo === "body"
        ? document.body
        : document.querySelector(this.data.attachTo) || document.body;
    parent.appendChild(this.hudEl);

    this._resolveTarget();
    this.el.sceneEl.addEventListener("loaded", this._resolveTarget);
  },

  _resolveTarget: function () {
    this.targetEl =
      this.data.target ||
      (this.el.sceneEl && this.el.sceneEl.camera && this.el.sceneEl.camera.el) ||
      document.querySelector("[camera]") ||
      this.el;
  },

  tick: function (time, dt) {
    this._acc += dt;
    if (this._acc < this.data.intervalMs) return;
    this._acc = 0;

    const t = this.targetEl;
    if (!t || !t.object3D) return;

    let v = this._v;
    if (this.data.local) {
      v.copy(t.object3D.position);
    } else {
      t.object3D.getWorldPosition(v);
    }

    const d = this.data.decimals;
    this.hudEl.textContent =
      `x: ${v.x.toFixed(d)}  y: ${v.y.toFixed(d)}  z: ${v.z.toFixed(d)}`;
  },

  remove: function () {
    this.el.sceneEl && this.el.sceneEl.removeEventListener("loaded", this._resolveTarget);
    if (this.hudEl && this.hudEl.parentNode) this.hudEl.parentNode.removeChild(this.hudEl);
  }
});


