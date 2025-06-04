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
      981: "oak"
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

    const sceneEl = document.querySelector('a-scene');
    let treeCounter = 0;
    for (let i = 1; i < rows.length; i++) {
      const tree_data = rows[i].split(',');
  
      const radius = parseFloat(tree_data[5]) * .01;
      const height = parseFloat(tree_data[6]);
      const crownRatio = parseFloat(tree_data[7]) ? parseFloat(tree_data[7]) : .5;
      const crownDiameter = parseFloat(tree_data[5]) * 0.1;
      const species = this.data.spcdToCategory[tree_data[3]] || "whiteout";
      const size = height < 3 ? 'xxsmall' : height < 9 ? 'xsmall' : height < 14 ? 'small' : height < 19 ? 'medium' : height < 31 ? 'large' : 'xlarge';
      const json_file = `${species}/${size}.json`;
      console.log(json_file)
  
      const x = parseFloat(tree_data[8]) - x0;
      const y = parseFloat(tree_data[9]) - y0;
      const elevation = this.data.elevation
        ? this.getElevation(x, y, elevation_matrix)
        : 0;
      if (!elevation) {
        continue;
      }
      const tree = new Tree();
      const tree_json = await this.readData(`public/tree_jsons/${json_file}`);
      tree.options = JSON.parse(tree_json);
      tree.options.branch.length["0"] = height - tree.options.branch.length["1"];
      console.log(height, tree.options.branch.length["1"])
      tree.options.branch.radius["0"] = radius;
      const start = 1 - (crownRatio * (height + tree.options.branch.length["1"]) - tree.options.branch.length["1"]) / height;
      if (start < 0) {
        tree.options.branch.start["1"] = 0;
      } else {
        tree.options.branch.start["1"] = start;
      }
      console.log(crownRatio, (crownRatio * (height + tree.options.branch.length["1"]) - tree.options.branch.length["1"]) / height, tree.options.branch.length["1"], height)
      

      tree.generate();
      tree.position.set(
          x,
          elevation,
          -(y - numRows + 1)
      );

      
      // sceneEl.object3D.add(tree);
      const treeEntity = document.createElement('a-entity');

      const wrapper = new THREE.Group();    
      wrapper.add(tree);                   

      treeEntity.setObject3D('mesh', wrapper); 
      sceneEl.appendChild(treeEntity);
      treeEntity.setAttribute('id', 'tree' + treeCounter);
      ++treeCounter;


    }
    console.log("finished trees")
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