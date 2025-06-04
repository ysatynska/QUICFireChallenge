import { Tree } from '@dgreenheck/ez-tree';

AFRAME.registerComponent("tree", {
  schema: {
    diameter: { type: "number" },
    height: { type: "number" },
    crown_height: { type: "number" },
    crown_diameter: { type: "number" },
    species_code: { type: "number", default: 2 },
    color: { type: "string" },
    cone_layers: { type: "number" },
  },
  init: function () {
    // Create cylinder (base)
    let cylinder = document.createElement('a-cylinder');
    cylinder.setAttribute('radius', this.data.diameter/2);
    cylinder.setAttribute('height', this.data.height - this.data.crown_height);
    cylinder.setAttribute('color', 'saddlebrown');
    this.el.appendChild(cylinder);

    // Create cone (top)
    // const cone_layers = 3; // Number of cone layers
    let coefficient = 0;
    for (let i = 0; i < this.data.cone_layers; i++) {
      coefficient += Math.pow(.8, i);
    }
    const first_layer_height = this.data.crown_height / coefficient;
    let prev_layers_height_sum = 0;

    for (let i = 0; i < this.data.cone_layers; i++) {
      let cone = document.createElement('a-cone');
      let layerScale = 1 - i/this.data.cone_layers;
      let layerHeight = first_layer_height * Math.pow(.8, i);
      const radius_bottom = (this.data.crown_diameter / 2) * layerScale;
      let radius_top = 0;
      if (this.data.cone_layers == 2 && i == 0) {
        radius_top = radius_bottom / 4;
      } else {
        radius_top = i === this.data.cone_layers - 1 ? 0 : radius_bottom / (this.data.cone_layers - (i === this.data.cone_layers - 2 ? 0 : 1));
      }
      cone.setAttribute('radius-bottom', radius_bottom);
      cone.setAttribute('radius-top', radius_top);
      cone.setAttribute('height', layerHeight);
      cone.setAttribute('color', this.data.color);
      let yOffset = (this.data.height - this.data.crown_height)/2  + prev_layers_height_sum + (layerHeight / 2);
      cone.setAttribute('position', `0 ${yOffset} 0`);
      this.el.appendChild(cone);
      prev_layers_height_sum += layerHeight;
    }
  },
});

AFRAME.registerComponent("tree-terrain", {
  schema: {
    filename: { type: "string", default: "trees.txt" },
    elevation: { type: "boolean", default: false },
    elevation_data: { type: "string", default: "elevation_data.txt" },
  },
  init: async function () {
    this.data.species_colors = {
      1: "magenta",
      2: "orange",
      3: "green",
    };
    const sw_corner = await this.readData("tests/sw_corner_utm.txt");
    const x0_y0 = sw_corner.trim().split(',').map(Number);
    const x0 = x0_y0[0];
    const y0 = x0_y0[1];
    console.log(x0, y0)

    let elevation_arrays = [];
    if (this.data.elevation) {
      const elevation_data = await this.readData(`tests/${this.data.elevation_data}`);
      elevation_arrays = elevation_data.trim().split('\n').slice(1).map(line => line.split(',').map(Number));
    }

    const data = await this.readData(`tests/${this.data.filename}`);
    const rows = data.trim().split('\n');

    const sceneEl = document.querySelector('a-scene');
    let treeCounter = 0;
    for (let i = 1; i < rows.length; i++) {
      const tree_data = rows[i].split(',');
      if (tree_data[1] % 4 == 0) {
        continue;
      }
  
      const speciesCode = 3; // or parseInt(tree_data[6]) if speciesCode is stored in the data
      const diameter = parseFloat(tree_data[5]) * 0.01;
      const height = parseFloat(tree_data[6]);
      const crownRatio = parseFloat(tree_data[7]);
      const crownHeight = height * crownRatio;
      const crownDiameter = parseFloat(tree_data[5]) * 0.1;
      const color = this.data.species_colors[speciesCode] || "white";
      const species = tree_data[1] % 4 == 0 ? 'pine' : (tree_data[1] % 4 == 1 ? 'oak' : (tree_data[1] % 4 == 2 ? 'ash' : 'aspen'));
      const size = height > 28 ? 'medium' : 'small';
      const json_file = `${size}_${species}.json`;
  
      const x = parseFloat(tree_data[8]) - x0;
      const y = parseFloat(tree_data[9]) - y0;
      const elevation = this.data.elevation
          ? this.getElevation(x, y, elevation_arrays) -1
          : 0;
  
      const tree = new Tree();
      const tree_json = await this.readData(`public/tree_jsons/${json_file}`);
      tree.options = JSON.parse(tree_json);
      
      // tree.options.branch.length["0"] = height;
      tree.options.branch.length["1"] = crownDiameter;
      tree.options.branch.radius["0"] = diameter / 2;

      tree.generate();
  
      tree.position.set(
          x,
          elevation,
          -(y - 252)
      );
      
      // sceneEl.object3D.add(tree);
      const treeMesh = tree.generate(); 

      const treeEntity = document.createElement('a-entity');
      treeEntity.setObject3D('mesh', treeMesh);
      sceneEl.appendChild(treeEntity);

      treeEntity.setAttribute('id', 'tree' + treeCounter);
      ++treeCounter;

    }
    console.log("finished trees")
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

  getElevation: function(x, y, elevation_data) {
    // sorted by x in ascending order
    const top3Closest = this.findClosestPoints(x, y, elevation_data);
    const x1 = top3Closest[0].x;
    const z1 = -1 * top3Closest[0].y;
    const y1 = top3Closest[0].value;
    const x2 = top3Closest[1].x - x1;
    const z2 = -1 * top3Closest[1].y - z1;
    const y2 = top3Closest[1].value - y1;
    const x3 = top3Closest[2].x - x1;
    const z3 = -1 * top3Closest[2].y - z1;
    const y3 = top3Closest[2].value - y1;

    const scalar = (y3*x2 - y2*x3)/(z3*x2-z2*x3);
    const nz = scalar;
    const nx = scalar*z3/x3 - y3/x3;
    // ny is set to 1

    const elevation = ((-1*y - z1) * nz - (x - x1)*nx) + y1;
    return -elevation;
  },

  findClosestPoints: function(targetX, targetY, dataGrid) {
    const points = [];
  
    // Convert grid into points with implied x and y
    for (let row = 0; row < dataGrid.length; row++) {
      for (let col = 0; col < dataGrid[row].length; col++) {
        const value = dataGrid[row][col];
        const distance = Math.sqrt((252 - row - targetY) ** 2 + (col - targetX) ** 2);
        points.push({ x: col, y: 252 - row, value: -value, distance });
      }
    }
  
    // Sort by distance to target
    const sortedData = points.sort((a, b) => a.distance - b.distance);
  
    // Try to find three non-colinear points
    for (let i = 0; i < sortedData.length; i++) {
      const p1 = sortedData[i];
      const x1 = p1.x;
      const z1 = -p1.y;
  
      for (let j = i + 1; j < sortedData.length; j++) {
        const p2 = sortedData[j];
        const x2 = p2.x - x1;
        const z2 = -p2.y - z1;
  
        for (let k = j + 1; k < sortedData.length; k++) {
          const p3 = sortedData[k];
          const x3 = p3.x - x1;
          const z3 = -p3.y - z1;
  
          const determinant = z3 * x2 - z2 * x3;
  
          if (determinant !== 0 && x3 !== 0) {
            return [p1, p2, p3];
          }
        }
      }
    }
  
    // Fallback: Return 3 closest by value
    return sortedData.slice(0, 3).sort((a, b) => a.value - b.value);
  }
});