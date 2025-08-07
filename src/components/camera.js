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


//must have an a-camera. elevationControls changes elevation by space or ctrl. 
// speed changes speed of camera
// must be attached to a-camera entity
AFRAME.registerComponent('camera-controls', {
  schema: {
    acceleration:      { type: 'number', default: 200 },  // speed
    elevationSpeed:    { type: 'number', default: 20   },
    moveUpKey:         { type: 'string', default: 'i'   },
    moveDownKey:       { type: 'string', default: 'k'   }
  },

  init() {
    // flags
    this.moveUp   = false;
    this.moveDown = false;

    // modify velocity
    this.el.setAttribute('wasd-controls', {
      acceleration: this.data.acceleration
    });

    window.addEventListener('keydown', e => {
      if (e.key === this.data.moveUpKey)   this.moveUp   = true;
      if (e.key === this.data.moveDownKey) this.moveDown = true;
    });
    window.addEventListener('keyup', e => {
      if (e.key === this.data.moveUpKey)   this.moveUp   = false;
      if (e.key === this.data.moveDownKey) this.moveDown = false;
    });
  },

  tick(time, delta) {
    const speed = this.data.elevationSpeed * (delta / 1000); 
    if (this.moveUp)   this.el.object3D.position.y += speed;
    if (this.moveDown) this.el.object3D.position.y -= speed;
  }
});