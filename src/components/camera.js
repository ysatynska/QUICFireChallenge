//PRE: must have canvas #cam and #secondarycamera entity
AFRAME.registerComponent("add-second-camera", {
  init: function() {
    this.plane = document.querySelector("#segmented-plane");
    this.canvas = document.querySelector("#cam");
    this.ctx = this.canvas.getContext("2d");
    this.secondaryCamEl = document.querySelector("#secondarycam");
    this.secondaryCam = this.secondaryCamEl.components.camera.camera;
    if (this.el.components["add-elevation"] && this.el.components["add-elevation"].hasFinished) {
      // console.log("HAPPENED1");
      this.setupSecondCam();
    } else {
      // console.log("HAPPENED2");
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
    // console.log("position changed: ",this.secondaryCamEl.getAttribute('position'));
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
    // key-state flags
    this.moveFlags = {
      forward:false, back:false, left:false, right:false,
      up:false, down:false
    };

    // map keys → flags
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
        (f.up   ?  1 : 0) +
        (f.down ? -1 : 0);
    if (dy !== 0) this.el.object3D.position.y += dy * elevationSpeed * dt;
  }
});
