import { EXRLoader } from 'https://esm.sh/three/examples/jsm/loaders/EXRLoader.js';

AFRAME.registerComponent('exr-environment-map', {
  schema: {
    src: { type: 'asset' },
    autorotate: { type: 'boolean', default: false },
    rotationSpeed: { type: 'number', default: 0.05 },
    lockToCamera: { type: 'boolean', default: false }
  },

  init() {
    const sceneEl = this.el;
    const scene   = sceneEl.object3D;

    if (!this.data.src) {
      console.error('EXR environment map source not provided.');
      return;
    }

    const loader = new EXRLoader();
    loader.load(this.data.src, (texture) => {
      texture.mapping = THREE.EquirectangularReflectionMapping;

      // Make HDR show in reflections and as the visible background
      scene.environment = texture;
      scene.background  = texture;   // <— this makes it “move with the camera”

      // If you still want a physical sky sphere for autorotation, create it:
      if (this.data.autorotate || this.data.lockToCamera) {
        this.skyEl = document.createElement('a-sky');
        this.skyEl.addEventListener('loaded', () => {
          const mesh = this.skyEl.getObject3D('mesh');
          if (mesh) {
            mesh.material = new THREE.MeshBasicMaterial({
              map: texture,
              side: THREE.BackSide
            });
            // Large radius to avoid clipping if not parented to camera
            this.skyEl.setAttribute('radius', 5000);
          }
        });

        const attachSky = () => {
          if (this.data.lockToCamera) {
            const camEl = sceneEl.camera && sceneEl.camera.el
              ? sceneEl.camera.el
              : sceneEl.querySelector('a-camera');
            if (camEl) camEl.appendChild(this.skyEl);
          } else {
            sceneEl.appendChild(this.skyEl);
          }
        };

        // Wait until active camera exists
        if (sceneEl.camera) attachSky();
        else sceneEl.addEventListener('camera-set-active', attachSky);
      }

      console.log('EXR environment map loaded.');
    }, undefined, (err) => {
      console.error('Failed to load EXR:', err);
    });
  },

  tick(time, dt) {
    if (!this.skyEl || !this.data.autorotate || this.data.lockToCamera) return;
    this.skyEl.object3D.rotation.y += (this.data.rotationSpeed * dt) / 1000;
  }
});
