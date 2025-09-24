AFRAME.registerComponent('walk-pad', {
  schema: {
    speed: { default: 10 },      // meters/sec
    pad:   { default: '#walk-pad' } // selector for your touch pad
  },

  init() {
    this.walking = false;
    this.rafId = null;
    this.lastTs = 0;

    this._pad = document.querySelector(this.data.pad);
    if (!this._pad) {
      console.warn('[walk-pad] pad not found:', this.data.pad);
      return;
    }

    this._start = this._start.bind(this);
    this._stop  = this._stop.bind(this);
    this._step  = this._step.bind(this);

    const opts = { passive: false };
    this._pad.addEventListener('touchstart',  this._start, opts);
    this._pad.addEventListener('touchend',    this._stop,  opts);
    this._pad.addEventListener('touchcancel', this._stop,  opts);

    // optional: handy in desktop devtools
    this._pad.addEventListener('mousedown', this._start, opts);
    window.addEventListener('mouseup', this._stop, opts);
  },

  _start(e) {
    if (e && e.preventDefault) e.preventDefault();
    if (!this.rafId) {
      this.lastTs = performance.now();
      this.rafId = requestAnimationFrame(this._step);
    }
    this.walking = true;
  },

  _stop(e) {
    if (e && e.preventDefault) e.preventDefault();
    this.walking = false;
  },

  _step(ts) {
    const dt = Math.min(0.05, (ts - this.lastTs) / 1000);
    this.lastTs = ts;

    if (this.walking) {
      const scene = this.el.sceneEl;
      const camEl = document.querySelector('#camera'); 
      if (camEl) {
        // Use camera yaw (in radians) to move rig forward on XZ
        const yaw = camEl.object3D.rotation.y;
        const step = this.data.speed * dt;

        // In three.js, camera looks down -Z; forward = (-sin(yaw), 0, -cos(yaw))
        this.el.object3D.position.x += -Math.sin(yaw) * step;
        this.el.object3D.position.z += -Math.cos(yaw) * step;
      }
    }

    this.rafId = requestAnimationFrame(this._step);
  },

  remove() {
    this.walking = false;
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.rafId = null;

    if (this._pad) {
      this._pad.removeEventListener('touchstart',  this._start);
      this._pad.removeEventListener('touchend',    this._stop);
      this._pad.removeEventListener('touchcancel', this._stop);
      this._pad.removeEventListener('mousedown',   this._start);
      window.removeEventListener('mouseup', this._stop);
    }
  }
});

AFRAME.registerComponent('mobile-setup', {
  init() {
    // Wait until the scene and camera are fully ready.
    const scene = this.el.sceneEl;
    const applyPatch = () => {
      const camEl = this.el; // attach this component to the same entity as look-controls
      const lc = camEl.components['look-controls'];
      if (!lc) { console.warn('look-controls not found yet'); return; }

      // 1) Turn off gyro/magic window so swipes are the only input you feel.
      camEl.setAttribute('look-controls', {
        magicWindowTrackingEnabled: false,
        touchEnabled: true,
        pointerLockEnabled: false
      });

      // 2) Unhook the old listeners, replace handlers, then rehook.
      if (lc.removeEventListeners) lc.removeEventListeners();

      // Make sure touchStart/End exist so touchStarted toggles correctly.
      lc.onTouchStart = function (e) {
        if (!this.data.touchEnabled) return;
        this.touchStarted = true;
        const t = e.touches && e.touches[0] ? e.touches[0] : { pageX: 0, pageY: 0 };
        this.touchStart = { x: t.pageX, y: t.pageY };
      }.bind(lc);
      
      lc.onTouchMove = function (e) {
        // Your custom behavior
        if (this.touchStarted && this.data.touchEnabled) {
          const t = e.touches[0];
          this.pitchObject.rotation.x -= 0.6 * Math.PI *
            (t.pageY - this.touchStart.y) / this.el.sceneEl.canvas.clientHeight;
          this.yawObject.rotation.y -= Math.PI *
            (t.pageX - this.touchStart.x) / this.el.sceneEl.canvas.clientWidth;

          // Clamp pitch to [-90°, +90°]
          this.pitchObject.rotation.x = Math.max(-Math.PI/2,
                                         Math.min( Math.PI/2, this.pitchObject.rotation.x));

          this.touchStart = { x: t.pageX, y: t.pageY };
        }
      }.bind(lc);

      lc.onTouchEnd = function () {
        this.touchStarted = false;
      }.bind(lc);

      if (lc.addEventListeners) lc.addEventListeners();

      console.log('[vertical-touch] custom touch look active');
    };


    function hideMinimapAfterPlaneReady() {
    const planeEl = document.getElementById('segmented-plane');
    if (!planeEl) return; // nothing to do

    const doHide = () => {
        setTimeout(() => {
        const mmEl = document.querySelector('[minimap-overlay]');
        if (!mmEl) return;

        const mm = mmEl.components && mmEl.components['minimap-overlay'];
        if (mm && typeof mm.setInvisible === 'function') {
            mm.setInvisible(); // stops rendering + hides DOM
        } else {
            // Fallback: best-effort DOM hide
            const dom =
            (mm && mm.miniRenderer && mm.miniRenderer.domElement) ||
            mmEl.minimapDOM;
            if (dom) dom.style.display = 'none';
        }
        }, 1000);
    };

    if (planeEl.hasFinished) {
        doHide();
    } else {
        planeEl.addEventListener('plane-completed', doHide, { once: true });
    }
    }

    const removeMovementControls = () => {
      const scene = AFRAME.scenes?.[0] || document.querySelector('a-scene');

      const camEl =
        scene?.camera?.el ||
        scene?.querySelector('[camera]') ||
        document.querySelector('a-camera');

      const rigEl =
        document.querySelector('#camera') ||
        document.querySelector('#camera') ||
        camEl?.closest('[movement-controls]');

      [camEl, rigEl].forEach((el) => {
        if (el && (el.components?.['movement-controls'] || el.hasAttribute('movement-controls'))) {
          el.removeAttribute('movement-controls');
        }
      });
    };

    const mobileSetup = () => {
        // if (!AFRAME.utils.device.isMobile()) return;
        if (! window.matchMedia('(pointer: coarse)').matches) {
          const sceneEl = document.querySelector('a-scene');
          sceneEl.setAttribute('exr-environment-map', 'src: /assets/atlases/sky.exr');
        } else {
          //replace with CSS check
          applyPatch();
          hideMinimapAfterPlaneReady();
          document.getElementById('minimize-button').click(); //minimize controls
          removeMovementControls();
        }
    };

    if (scene.hasLoaded) {
      mobileSetup();
    } else {
      scene.addEventListener('loaded', mobileSetup, { once: true });
    }
  }
});

 