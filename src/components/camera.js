/**
 * Component: camera-controls
 *
 * Purpose:
 *   Enables keyboard movement for an entity (e.g., a camera rig) with WASD/Arrow keys for horizontal movement
 *   and optional vertical movement when "fly" is enabled.
 *
 * Schema:
 *   - speed {number}           Horizontal movement speed in world units per second. Default: 5.
 *   - elevationSpeed {number}  Vertical movement multiplier in world units per second. Default: 20.
 *   - moveUpKey {string}       Key to move up when fly is enabled. Default: 'i'.
 *   - moveDownKey {string}     Key to move down when fly is enabled. Default: 'k'.
 *   - fly {boolean}            Whether vertical movement keys are active. Default: false.
 *
 * Preconditions:
 *   - THREE.js is loaded and available globally.
 *   - The entity has a valid object3D with a writable position.
 *   - The scene is initialized before component is used.
 */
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