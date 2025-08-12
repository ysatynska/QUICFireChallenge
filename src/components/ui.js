// Rotates the compass so its red arrow keeps pointing toward
//      world –Z (north). Attach to the HUD parent, NOT to the camera.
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
    
    
  },

  setupControls (treesEntity) {
    /* ---------- DOM refs ---------- */
    const $ = id => document.getElementById(id);
    const contentEl    = $('controls-content');
    const loadingEl    = $('controls-loading-state');
    const minimizeBtn  = $('minimize-button');
    const simSpeedSlider  = $('speed-slider');
    const movSpeedSlider  = $('mov-speed-slider');
    const speedValueEl = $('speed-value');
    const movSpeedValueEl  = $('mov-speed-value');

    const startBtn  = $('initial-start-button');
    const pauseBtn  = $('pause-resume-button');
    const resetBtn  = $('reset-button');

    const groundCB    = $('toggle-ground');
    const treeFireCB  = $('toggle-treefires');
    const treesCB     = $('toggle-trees');
    const navmeshCB   = $('toggle-navmesh'); 
    const statsCB     = $('toggle-stats');
    const minimapCB   = $('toggle-minimap');

    /* ---------- A-Frame/Three.js refs ---------- */
    const sceneEl     = document.querySelector('a-scene');
    const cameraEl    = document.querySelector('#camera');
    const planeEl     = document.querySelector('#segmented-plane');
    const fireLogs    = treesEntity.components['fire-from-logs'];
    const fireMgr     = treesEntity.components['fire-manager'];

    /* ---------- show panel ---------- */
    loadingEl.classList.add('hidden');
    contentEl.classList.remove('hidden');

    /* ---------- initialise simulation speed control ---------- */
    const initSpeed = fireLogs?.data.speed ?? 1;
    simSpeedSlider.value = initSpeed;
    speedValueEl.textContent = `${initSpeed.toFixed(1)}×`;

    simSpeedSlider.addEventListener('input', e => {
      const v = parseFloat(e.target.value);
      speedValueEl.textContent = `${v.toFixed(1)}×`;
      treesEntity.setAttribute('fire-from-logs', 'speed', v);
    });

    /* ---------- minimise ---------- */
    minimizeBtn.addEventListener('click', () => {
      contentEl.classList.toggle('hidden');
      minimizeBtn.textContent = contentEl.classList.contains('hidden') ? '[+]' : '[-]';
    });

    /* ---------- playback ---------- */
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
      startBtn.classList.remove('hidden');
      pauseBtn.classList.add('hidden');
      resetBtn.classList.add('hidden');
      pauseBtn.textContent = 'Pause';
    });

    /* ---------- visibility toggles ---------- */
    groundCB.addEventListener('change', e => {
      if (fireLogs.isPlaying) pauseBtn.click();
      const v = e.target.checked;
      if (fireMgr?.groundFiresA) {
      fireMgr.groundFiresA.visible = v;
      fireMgr.groundFiresB.visible = v;
      }
    }); 

    //saves schema between toggles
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
      /* sync tree-fire checkbox */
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

    //ASSUMES RESOLUTION OF 2m
    // ---- movement speed (1 scene unit = 2 m real) ----
    // load: convert stored scene-units → real m/s for the slider
    const sceneSpeed = cameraEl.getAttribute('camera-controls')?.speed ?? 25;  // scene units /s
    movSpeedSlider.value      = sceneSpeed * 2;       // real m/s
    console.log(cameraEl.getAttribute('camera-controls')?.speed);
    console.log(sceneSpeed," ", movSpeedSlider.value);
    movSpeedValueEl.textContent = `${movSpeedSlider.value} m/s`;

    movSpeedSlider.addEventListener('input', e => {
      const real   = parseFloat(e.target.value); // what user sees, m/s
      const scene  = real / 2;                   // convert to scene units
      movSpeedValueEl.textContent = `${real.toFixed(1)} m/s`;
      console.log("changing speed to ",scene);
      cameraEl.setAttribute('camera-controls', 'speed', scene);
    });

    //==========================
    //         NAVMESH
    //==========================
    const raycaster = new THREE.Raycaster();
    
    navmeshCB.addEventListener('change', e => {
      const on = !e.target.checked;
      const comp = cameraEl.components['simple-navmesh-constraint'];

      if (on) {
        findLandingSpot();
        if (comp) {
          cameraEl.setAttribute('simple-navmesh-constraint', 'enabled', true);
          cameraEl.setAttribute('camera-controls', 'fly', false);
          comp.updateNavmeshEntities(); // refresh targets
        } else {
          cameraEl.setAttribute('simple-navmesh-constraint', 'enabled: true');
        }
      } else {
        if (comp) cameraEl.setAttribute('simple-navmesh-constraint', 'enabled', false);
        cameraEl.setAttribute('camera-controls', 'fly', true);
      }
    });
    
    function findLandingSpot() {
      const planeMesh = planeEl.getObject3D('mesh');
      if (!planeMesh) return;

      const cameraPosition = new THREE.Vector3();
      cameraEl.object3D.getWorldPosition(cameraPosition);

      // 1. Try casting DOWN
      raycaster.set(cameraPosition, new THREE.Vector3(0, -1, 0));
      let intersects = raycaster.intersectObject(planeMesh, true);
      if (intersects.length > 0) {
        teleportCamera(intersects[0].point);
        return;
      }
      
      // 2. If down fails, try casting UP
      raycaster.set(cameraPosition, new THREE.Vector3(0, 1, 0));
      intersects = raycaster.intersectObject(planeMesh, true);
      if (intersects.length > 0) {
        teleportCamera(intersects[0].point);
        return;
      }

      // 3. If both fail, teleport to a corner
      teleportToCorner(planeMesh);
    }

    function teleportCamera(position) {
      cameraEl.setAttribute('position', {
        x: position.x,
        y: position.y + 1.6, // Standard camera height offset
        z: position.z
      });
    }

    function teleportToCorner(planeMesh) {
      // These properties need to be on your planeEl from its setup component.
      const segLenW = planeEl.segLenW;
      const segLenH = planeEl.segLenH;
      const positions = planeMesh.geometry.attributes.position.array;

      if (!segLenW || !segLenH || !positions) {
        console.error('Navmesh Toggle: Plane data not found for corner teleport.');
        teleportCamera(new THREE.Vector3(0, 0, 0));
        return;
      }
      
      const cornerIdx = (segLenW * (segLenH - 1)) * 3;
      const localCorner = new THREE.Vector3(
        positions[cornerIdx + 0],
        positions[cornerIdx + 1],
        positions[cornerIdx + 2]
      );
      
      const worldCorner = planeMesh.localToWorld(localCorner.clone());
      teleportCamera(worldCorner);
    }
  }
});