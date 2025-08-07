// Rotates the compass so its red arrow keeps pointing toward
//      world –Z (north). Attach to the HUD parent, NOT to the camera.
AFRAME.registerComponent('compass-rotate', {
  tick() {
    const camYRotation = this.el.sceneEl.camera.el.object3D.rotation.y;
    this.el.object3D.rotation.z = -camYRotation;
  }
});

//unused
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