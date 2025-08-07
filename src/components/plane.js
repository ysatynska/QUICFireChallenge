//PRE: PLANE ID MUST BE "segmented-plane".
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

//PRE: PLANE ID MUST BE "segmented-plane". must also include the other comp.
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
    // console.log("modifyvertices started");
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
    const camEl = document.querySelector('a-camera');
    if (camEl) {
      const cornerIdx = (segLenW * (segLenH - 1)) * 3;   
      const localCorner = new THREE.Vector3(
        positions[cornerIdx + 0],
        positions[cornerIdx + 1],
        positions[cornerIdx + 2]
      );
      const worldCorner = mesh.localToWorld(localCorner);
      camEl.setAttribute('position', {
        x: worldCorner.x,
        y: worldCorner.y + 1.6,
        z: worldCorner.z
      });
    }

    this.el.emit('plane-completed');
    this.hasFinished = true;

  },
});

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


// Rotates the compass so its red arrow keeps pointing toward
//      world –Z (north). Attach to the HUD parent, NOT to the camera.
AFRAME.registerComponent('compass-rotate', {
  tick() {
    const camYRotation = this.el.sceneEl.camera.el.object3D.rotation.y;
    this.el.object3D.rotation.z = -camYRotation;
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

AFRAME.registerComponent('fire-propagation', {
  schema: {
    spreadDelay: { type: 'number', default: 1000 }
  },

  init: function() {
    let eventFlag = true;
    this.el.addEventListener('click', e => {
      if (!eventFlag) {
        eventFlag = true;
      } else {
        this.burning = true;
        console.log("this.burning added:", this.burning);
        this.addHUDButton();
        this.faceIndex = e.detail.intersection.faceIndex;
        if (this.faceIndex % 2 !== 0) this.faceIndex--;
        this.ignite(this.faceIndex);
        if (this.burning) setTimeout(() => {
          this.burn();
        }, this.data.spreadDelay);
        eventFlag = false;
      }
    },{once: true});
  },

  burn: function() {
    const width  = this.el.segLenW - 1;
    const height = this.el.segLenH - 1;
    const { row: startRow, col: startCol } = this.faceIndexToSquareNumber(this.faceIndex);
    const dirs = { n: true, s: true, e: true, w: true };
    this.burnt = Array.from({ length: height },
      () => Array(width).fill(false)
    );
    const maxWaves = Math.max(
      startRow,             // distance to top edge
      height - 1 - startRow, // distance to bottom edge
      startCol,             // distance to left edge
      width  - 1 - startCol  // distance to right edge
    );
    
    this.wave = 1;

    this.runWave = () => {
      let currSquare = {row: startRow - this.wave + ( 2 * this.wave) , col: startCol - this.wave};
      // offsets[i] is the direction fire should move
      // for side i. side 0 is the top edge, and then CW for others.
      const NS_offsets = [0,-1,0,1]; 
      const EW_offsets = [1,0,-1,0];

      if(this.isValidSquare(currSquare, width, height)){
        this.ignite(
          this.squareRCtoFaceIndex(currSquare)
        );
        this.burnt[currSquare.row][currSquare.col] = true;
      }

      const numVerticesInSide = 2 * this.wave + 1;
      for(let side = 0; side < 4 ; side++ ){
        for( let squareIndex = 0 ; squareIndex < numVerticesInSide - 1; squareIndex++) {
          currSquare = {row: currSquare.row + NS_offsets[side], col: currSquare.col + EW_offsets[side]};
          if(this.isValidSquare(currSquare, width, height)) {
            this.ignite(
              this.squareRCtoFaceIndex(currSquare)
            );
            this.burnt[currSquare.row][currSquare.col] = true;
          }
          
        }
      }

      this.wave++;

      if (this.burning && this.wave <= maxWaves) {
        setTimeout(this.runWave, this.data.spreadDelay);
      }
    };

    this.runWave();
  },

  isValidSquare: function(square, width, height) {
    const r = square.row;
    const c = square.col;
    return (
      r >= 0 &&
      r < height &&
      c >= 0 &&
      c < width &&
      !this.burnt[r][c]
    );
  },  

  faceIndexToSquareNumber: function(startingFaceIndex) {
    const squareIndex = startingFaceIndex / 2;
    const row = Math.floor(squareIndex / (this.el.segLenW - 1));
    const col = squareIndex % (this.el.segLenW - 1);
    return { row, col };
  },

  squareRCtoFaceIndex: function(square) {
    const squaresPerRow = this.el.segLenW - 1;
    const squareNumber = square.row * squaresPerRow + square.col;
    return squareNumber * 2;
  },

  ignite: function(faceIndex, pColor = 'red') {
    const mesh    = this.el.getObject3D('mesh');
    const geom    = mesh.geometry;
    const posAttr = geom.attributes.position;
    const idxAttr = geom.index;

    const i1   = faceIndex * 3;
    const tri1 = [
      idxAttr.getX(i1),
      idxAttr.getX(i1 + 1),
      idxAttr.getX(i1 + 2)
    ];
    const i2   = (faceIndex + 1) * 3;
    const tri2 = [
      idxAttr.getX(i2),
      idxAttr.getX(i2 + 1),
      idxAttr.getX(i2 + 2)
    ];
    const fourth = tri2.find(v => !tri1.includes(v));
    const vIndices = [...tri1, fourth];

    const center = vIndices.reduce((vec, vIdx) => {
      const x = posAttr.array[vIdx * 3];
      const y = posAttr.array[vIdx * 3 + 1];
      const z = posAttr.array[vIdx * 3 + 2];
      return vec.add(new THREE.Vector3(x, -z, y));
    }, new THREE.Vector3()).divideScalar(4);

    const sphere = new THREE.Mesh(
      new THREE.SphereGeometry(0.15, 32, 16),
      new THREE.MeshBasicMaterial({ color: pColor })
    );
    sphere.position.copy(center);
    this.el.sceneEl.object3D.add(sphere);
  },
  
  addHUDButton: function() {
    console.log("Button Added!");
    const component = this;
    const btn = document.createElement('button');
    btn.id = 'pause-resume-btn';
    btn.innerText = 'Pause';
    btn.style.position = 'absolute';
    btn.style.top = '10px';
    btn.style.right = '10px';
    btn.style.zIndex = '999';
    btn.addEventListener('click', function() {
      if(!component.burning) {
        setTimeout(component.runWave, component.data.spreadDelay);
      }
      component.burning = !component.burning;
      this.innerText = !component.burning ? 'Resume Fire' : 'Pause Fire';
    });
    document.body.appendChild(btn);
    this.pauseButton = btn;
  }
  
});
