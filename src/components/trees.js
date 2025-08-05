import { Tree } from '@dgreenheck/ez-tree';

AFRAME.registerComponent("tree-terrain", {
  schema: {
    filename: { type: "string" },
    elevation: { type: "boolean", default: false },
    elevation_data: { type: "string" },
  },
  init: async function () {
    this.data.spcdToCategory = {
      15:  "pine",
      81:  "pine",
      117: "pine",
      119: "pine",
      122: "pine",
      127: "pine",
      202: "pine",
      801: "pine",
      805: "pine",
      815: "pine",
      312: "aspen",
      361: "aspen",
      542: "aspen",
      818: "oak",
      821: "oak",
      981: "oak",
      1000: "ash",
    };
    this.data.species_colors = {
      1: "magenta",
      2: "orange",
      3: "green",
    };
    const sw_corner = await this.readData("tests/sw_corner_utm.txt");
    const x0_y0 = sw_corner.trim().split(',').map(Number);
    const x0 = x0_y0[0];
    const y0 = x0_y0[1];

    let elevation_arrays = [];
    let numRows = 0;
    let elevation_matrix = [];
    if (this.data.elevation) {
      const elevation_data = await this.readData(`tests/${this.data.elevation_data}`);
      elevation_arrays = elevation_data.trim().split('\n').slice(1).map(line => line.split(',').map(Number));
      numRows = elevation_arrays.length;
      const numCols = elevation_arrays[0].length;

      elevation_matrix = Array.from(
        { length: numCols },
        () => new Array(numRows).fill(0)
      );

      for (let row = 0; row < numRows; row++) {
        for (let col = 0; col < numCols; col++) {
          const value = elevation_arrays[row][col];
          const x = col;
          const y = (numRows - 1) - row;
          elevation_matrix[x][y] = value;
        }
      }
    }

    const data = await this.readData(`tests/${this.data.filename}`);
    const rows = data.trim().split('\n');
    this.el.totalTrees = rows.length;

    const sceneEl = document.querySelector('a-scene');
    this.el.treeCounter = 0;
    sceneEl.treeArray = [];
    for (let i = 1; i < rows.length; i++) {
      if(i % 10 !== 0) continue;
      const tree_data = rows[i].split(',');
      const tree_id = tree_data[0];
      let radius = tree_data[2] ? parseFloat(tree_data[2]) * .01 / 2 : .3;
      radius /= 2;
      let height = tree_data[3] ? parseFloat(tree_data[3]) : 20;
      height /= 2;
      // const crownRatio = parseFloat(tree_data[7]) ? parseFloat(tree_data[7]) : .5;
      let crownRatio = tree_data[5] ? parseFloat(tree_data[5]) / height : .7;
      crownRatio /= 2;
      let crownDiameter = tree_data[6] ? parseFloat(tree_data[6]) * 2 : height * .35;
      crownDiameter /= 2;
      const species = "aspen";
      const size = height < 3 ? 'xxsmall' : height < 9 ? 'xsmall' : height < 14 ? 'small' : height < 21 ? 'medium' : height < 31 ? 'large' : 'xlarge';
      const json_file = `${species}/${size}.json`;
  
      const x = (parseFloat(tree_data[7])-x0) / 2; // for 2x2 m resolution
      const y = (parseFloat(tree_data[8])-y0) / 2;
      const elevation = this.data.elevation
        ? this.getElevation(x, y, elevation_matrix)
        : 0;
      if (!elevation) {
        continue;
      }
      const tree = new Tree();
      const tree_json = await this.readData(`public/tree_jsons/${json_file}`);
      tree.options = JSON.parse(tree_json);
      tree.options.branch.radius["0"] = radius;
      let start = crownRatio;
      if (!species == "pine") {
        start = (crownRatio * (height + tree.options.branch.length["1"]) - tree.options.branch.length["1"]) / height;
        tree.options.branch.length["0"] = height - tree.options.branch.length["1"];
      } else {
        tree.options.branch.length["0"] = height;
      }
      if (start < 0) {
        tree.options.branch.start["1"] = 0;
      } else {
        tree.options.branch.start["1"] = 1 - start;
      }
       try {
        tree.generate();
      } catch (err) {
        console.warn("Skipping tree due to generate() error:", err);
        continue; // go to next item
      }
      tree.position.set(
          x,
          elevation,
          -(y - numRows + 1)
      );

      
      // sceneEl.object3D.add(tree);
      const treeEntity = document.createElement('a-entity');
      treeEntity.setAttribute('click-to-toggle-fire', ''); 
      treeEntity.setAttribute('class', 'clickable');   

      const wrapper = new THREE.Group();    
      wrapper.add(tree);                   

      treeEntity.setObject3D('mesh', wrapper); 
      sceneEl.appendChild(treeEntity);
      treeEntity.setAttribute('id', 'tree' + this.el.treeCounter);

      treeEntity.burnStage = 0; //0 is regular. 1 is black leaves and trunk. 2 is no leaves.
      treeEntity.tree_ID = tree_id;
      tree.tree_ID = tree_id;
      treeEntity.radius = radius;
      treeEntity.height = height;
      treeEntity.crownRatio = crownRatio;
      treeEntity.crownDiameter = crownDiameter;
      treeEntity.species = species;
      treeEntity.size = size;
      treeEntity.pos = [
        x,
        elevation,
        -(y - numRows + 1)
      ];
      treeEntity.json_file = json_file;

      sceneEl.treeArray.push(tree);
      console.log("added tree")
      
      ++this.el.treeCounter;
    }
    console.log("finished trees")
    this.el.emit('all-trees-loaded');
    console.log(document.getElementById('tree4').getObject3D('mesh'));
  },

  readData: function(filename) {
    return new Promise((resolve, reject) => {
      THREE.Cache.enabled = true;
      const loader = new THREE.FileLoader();
      loader.load(
        filename,
        (data) => resolve(data),
        undefined,
        (error) => reject(error)
      );
    });
  },

  getElevation: function (x, y, elevationMatrix) {
    // grid indices
    const i = Math.floor(x);
    const j = Math.floor(y);

    if (
      i < 0 || j < 0 ||
      i + 1 >= elevationMatrix.length ||
      j + 1 >= elevationMatrix[0].length
    ) {
      console.log(x, y)
      console.log("tree out of bound")
      return null;
    }

    // corner values
    const Q11 = elevationMatrix[i][j];
    const Q21 = elevationMatrix[i+1][j];
    const Q12 = elevationMatrix[i][j+1];
    const Q22 = elevationMatrix[i+1][j+1];

    // fractional distances
    const dx = x - i;
    const dy = y - j;

    // bilinear interpolation
    const R1 = Q11 * (1 - dx) + Q21 * dx;
    const R2 = Q12 * (1 - dx) + Q22 * dx;
    const Z  = R1  * (1 - dy) + R2  * dy;

    return Z;
  },
});


AFRAME.registerComponent('add-fire', {
  init () {

    const burnStage = this.el.burnStage;  if(burnStage >= 3) return;

    const stage1Timer = 5000 - burnStage * 5000;
    const stage2Timer = 10000 - burnStage * 5000;
    const stage3Timer = 15000 - burnStage * 5000;

    //setting timers for burnStages
    if(stage1Timer > 0) this.t1 = setTimeout(() => {
      this.stage1Burn();
      console.log("Stage 1 burnt");
      this.el.burnStage = 1;
    }, stage1Timer);

    if(stage2Timer > 0) this.t2 = setTimeout(() => {
      this.stage2Burn();
      console.log("Stage 2 burnt");
      this.el.burnStage = 2;
    }, stage2Timer);

    if(stage3Timer > 0) this.t3 = setTimeout(() => {
      this.remove();  
      console.log("Stage 3 burnt");
      this.el.burnStage = 3;               
    }, stage3Timer);

    const scene = this.el.sceneEl;
    const tree   = this.el;
    const treeId  = tree.getAttribute('id');
    const pos = this.el.pos;
  
    const height = this.el.height;
    const h = tree.height * 1.5;
    const firePosY = pos[1] + (h / 2) - 0.15 * h;

    if (!pos || height == null) {
      console.error('[tree-sphere] Missing pos or height on entity:', this.el);
      return;
    }


    const camera  = scene.querySelector('#camera');
    if (!camera) {
      console.error('[tree-sphere] #camera not found');
      return;
    }

    const parent = document.createElement('a-entity');
    this.parentId = [];
    this.parentId.push ('parent' + treeId.replace(/^tree/, ''));
    parent.setAttribute('id', this.parentId);
    parent.setAttribute('position', `${pos[0]} ${firePosY} ${pos[2]}`);
    parent.setAttribute('look-at', '#camera');

    // const idNum  = Number(this.el.id.slice(4));         
    // const leavesMesh   = this.el.sceneEl.treeArray[idNum].leavesMesh;
    // leavesMesh.material.emissive.set('#FFD54F');
    // leavesMesh.material.emissiveIntensity = 0.6;  //adds yellow glow to the leaves. dunno if we should keep it
    // leavesMesh.material.needsUpdate = true;    


    const rot = document.createElement('a-entity');
    rot.setAttribute('rotation', '0 90 0');

    console.log(this.el.radius,this.el.height,this.el.radius/this.el.height);
    if (this.el.radius/this.el.height > 0.1) {  //for the tiny but fat trees
      this.addBillboardFire(h,tree.crownDiameter,rot,parent);
      rot.setAttribute('rotation', '0 90 10');
      return;
    }

    const cd = tree.crownDiameter * 10;
    this.addBillboardFire(h,cd,rot,parent); //big papa flame

    // offsets and scale for the two upper flames
    const yOffset   = h * 0.35;          // halfway up the main flame height
    const xOffset   = cd * 0.15;         // small side shift
    const smallH    = h * 0.5;           // half-height billboard
    const smallCD   = cd * 0.5;          // half-width billboard

    // right flame parent / rot
    const parentR = document.createElement('a-entity');
    parentR.setAttribute('position', `${pos[0] + xOffset} ${firePosY + yOffset} ${pos[2]}`);
    const rotR = document.createElement('a-entity');
    rotR.setAttribute('rotation', '0 90 -10');
    const parentIdR = 'parent' + treeId.replace(/^tree/, '') + '-r';
    this.parentId.push(parentIdR);
    parentR.setAttribute('id', parentIdR);


    // left flame parent / rot
    const parentL = document.createElement('a-entity');
    parentL.setAttribute('position', `${pos[0] - xOffset} ${firePosY + yOffset} ${pos[2]}`);
    const rotL = document.createElement('a-entity');
    rotL.setAttribute('rotation', '0 90 -10');
    const parentIdL = 'parent' + treeId.replace(/^tree/, '') + '-l';
    this.parentId.push(parentIdL);
    parentL.setAttribute('id', parentIdL);

    // two extra billboard fires
    this.addBillboardFire(smallH, smallCD, rotR, parentR);
    this.addBillboardFire(smallH, smallCD, rotL, parentL);

  },

  stage1Burn() {
    const idNum  = Number(this.el.id.slice(4));         
    console.log(this.el.sceneEl.treeArray[idNum]);
    console.log(this.el.sceneEl.treeArray[idNum].tree_ID);

    // mesh refs
    const branchesMesh = this.el.sceneEl.treeArray[idNum].branchesMesh;
    const leavesMesh   = this.el.sceneEl.treeArray[idNum].leavesMesh;

    // burn texture on branches
    const tex = new THREE.TextureLoader().load('burnt-wood.jpg');
    tex.center.set(0.5, 0.5);
    tex.rotation = Math.PI / 2;
    tex.needsUpdate = true;
    branchesMesh.material.map = tex;
    branchesMesh.material.needsUpdate = true;

    // darken leaves
    leavesMesh.material = leavesMesh.material.clone();
    leavesMesh.material.color.lerp(new THREE.Color(0x000000), 0.99999999999);
    leavesMesh.material.needsUpdate = true;
  },

  stage2Burn() {
    const idNum  = Number(this.el.id.slice(4));         
    console.log(this.el.sceneEl.treeArray[idNum]);

    // mesh refs
    const leavesMesh   = this.el.sceneEl.treeArray[idNum].leavesMesh;

    leavesMesh.visible = false;
    leavesMesh.material.needsUpdate = true;
  },

  addBillboardFire(h, cd, rot, parent){
    const scene = this.el.sceneEl;
    const img1 = document.createElement('a-image');
    img1.setAttribute('src', '#fireAtlas');
    img1.setAttribute('sprite-sheet', 'cols:10; rows:6; progress: 0');
    img1.setAttribute('position', '0 0 0');
    img1.setAttribute('rotation', '0 0 0');
    img1.setAttribute('scale', `${cd} ${h} ${cd}`);
    img1.setAttribute('material', 'transparent: true; depthWrite: false');
    img1.setAttribute(
      'animation',
      'property: sprite-sheet.progress; from: 0; to: 1; dur: 1000; loop: true'
    );

    const img2 = document.createElement('a-image');
    img2.setAttribute('src', '#fireAtlas');
    img2.setAttribute('sprite-sheet', 'cols:10; rows:6; progress: 0');
    img2.setAttribute('position', '0 0 0');
    img2.setAttribute('rotation', '0 90 0');
    img2.setAttribute('scale', `${cd} ${h} ${cd}`);
    img2.setAttribute('material', 'transparent: true; depthWrite: false');
    img2.setAttribute(
      'animation',
      'property: sprite-sheet.progress; from: 0; to: 1; dur: 1000; loop: true'
    );
    rot.appendChild(img1);
    rot.appendChild(img2);
    parent.appendChild(rot);
    scene.appendChild(parent);
  },

  remove () {
  // remove every spawned fire parent
  this.parentId.forEach(id => {
    const el = document.getElementById(id);
    if (el && el.parentNode) el.parentNode.removeChild(el);
  });
    clearTimeout(this.t1);
    clearTimeout(this.t2);
    clearTimeout(this.t3);
  }
});


AFRAME.registerComponent('click-to-toggle-fire', {
  init() {
    this.onClick = () => {
      if (this.el.hasAttribute('add-fire')) {
        this.el.removeAttribute('add-fire');
      } else {
        this.el.setAttribute('add-fire', '');
      }
    };
    this.el.addEventListener('click', this.onClick);
  },
  remove() {
    this.el.removeEventListener('click', this.onClick);
  }
});

AFRAME.registerComponent('loading-screen', {
  init() {
    const loadingEl     = document.getElementById('loading-screen');
    const progressEl    = document.getElementById('load-progress');
    const imgMaskEl     = document.getElementById('img-mask');
    const treesEl       = document.getElementById('trees-entity');
    const loadingTextEl = loadingEl.querySelector('span'); // the "Loading trees" span

    if (!treesEl) {
      console.warn('#trees-entity not found');
      return;
    }

    // Dot animation
    let dotCount = 0;
    const dotInterval = setInterval(() => {
      dotCount = (dotCount + 1) % 4; // cycles 0 → 1 → 2 → 3 → 0
      loadingTextEl.textContent = 'Loading trees' + '.'.repeat(dotCount);
    }, 500);

    // --- NEW: get the PNG element & its full height once it has loaded ---
    const imgEl = imgMaskEl.querySelector('img');
    const getFullH = () => imgEl.naturalHeight || imgEl.clientHeight || 1;
    if (!imgEl.complete) {
      imgEl.addEventListener('load', updateMask);
    }

    // --- main update loop ---
    const interval = setInterval(updateMask, 200);

    function updateMask() {
      const done  = treesEl.treeCounter || 0;
      const total = treesEl.totalTrees  || 0;
      progressEl.textContent = `${done}/${total} loaded`;

      if (total > 0) {
        const pct   = done / (total * 5);       // 0 ➜ 1, 5× slower
        const fullH = getFullH();               // PNG height in px
        imgMaskEl.style.height = (pct * fullH) + 'px';
      }
    }

    treesEl.addEventListener('all-trees-loaded', () => {
      clearInterval(interval);
      clearInterval(dotInterval);
      imgMaskEl.style.height = getFullH() + 'px'; // show full image
      loadingEl.style.display = 'none';
    });
  }
});
