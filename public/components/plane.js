//PRE: PLANE ID MUST BE "segmented-plane".
AFRAME.registerComponent("input-data-from-file", {
  schema: {
    filename: { type: "string", default: "inputdata.txt" },
  },

  init: async function () {
    if (this.el.id !== "segmented-plane") {
      console.error("Entity must have id='segmented-plane' but got:", this.el.id);
    } 

    const response = await fetch(`tests/${this.data.filename}`);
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
    const newGeo = new THREE.BufferGeometry();
    const positions = [];
    for (let r = 0; r <= segLenH; r++) {
      for (let c = 0; c <= segLenW; c++) {
        const h = elevationData[r * (segLenW + 1) + c];
        const worldPos = new THREE.Vector3(c, h, -r);
        const localPos = mesh.worldToLocal(worldPos);
        positions.push(localPos.x, localPos.y, localPos.z);
      }
    }
    const positionAttr = new THREE.Float32BufferAttribute(new Float32Array(positions), 3);
    newGeo.setAttribute("position", positionAttr);
    const indices = [];
    for (let r = 0; r < segLenH; r++) {
      for (let c = 0; c < segLenW; c++) {
        const i1 = r * (segLenW + 1) + c;
        const i2 = i1 + 1;
        const i3 = (r + 1) * (segLenW + 1) + c;
        const i4 = i3 + 1;
        indices.push(i1, i2, i3, i3, i2, i4);
      }
    }
    newGeo.setIndex(new THREE.Uint32BufferAttribute(new Uint32Array(indices), 1));
    newGeo.computeVertexNormals();
    mesh.geometry = newGeo;
    mesh.geometry.attributes.position.needsUpdate = true;
    mesh.updateMatrixWorld(true);

    const cameraEl = document.querySelector("a-camera");
	    if (!cameraEl) {
	      console.warn('Camera entity not found.');
	      return;
	    } 

    if (cameraEl) {
      const corner = mesh.localToWorld(new THREE.Vector3(positions[0], positions[1], positions[2]));
      console.log(corner);
      cameraEl.setAttribute("position", { x: corner.x, y: corner.y + 1.6, z: corner.z });
    }
  },
});

