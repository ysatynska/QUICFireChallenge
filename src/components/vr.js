AFRAME.registerComponent('fake-click', {
  schema: {
    target: {type: 'selector'} // The 2D DOM element to click
  },
  
  init: function () {
    // When the raycaster 'clicks' this 3D entity...
    this.el.addEventListener('click', (evt) => {
      // ...find the 2D DOM element and fire a real .click() event on it.
      console.log(`Faking click on: ${this.data.target.id}`);
      if (this.data.target) {
        this.data.target.click();
      }
    });
  }
});

AFRAME.registerComponent('vr-only', {
  init: function () {
    // Bind the event handlers to this component instance.
    this.onEnterVR = this.onEnterVR.bind(this);
    this.onExitVR = this.onExitVR.bind(this);

    // Listen for VR state changes on the scene.
    this.el.sceneEl.addEventListener('enter-vr', this.onEnterVR);
    this.el.sceneEl.addEventListener('exit-vr', this.onExitVR);
    
    // Set the initial visibility based on the current VR state.
    // This makes sure it's hidden when the page first loads in 2D.
    this.el.setAttribute('visible', this.el.sceneEl.is('vr-mode'));
  },

  remove: function () {
    // Clean up the event listeners when the component is removed.
    this.el.sceneEl.removeEventListener('enter-vr', this.onEnterVR);
    this.el.sceneEl.removeEventListener('exit-vr', this.onExitVR);
  },

  onEnterVR: function () {
    this.el.setAttribute('visible', true);
  },

  onExitVR: function () {
    this.el.setAttribute('visible', false);
  }
});

AFRAME.registerComponent('vr-simulation-controls', {
  init: function () {
    // Find the VR buttons (which are children of this component's entity)
    const vrStartBtn = this.el.querySelector('#vr-start-btn');
    const vrPauseBtn = this.el.querySelector('#vr-pause-btn');
    const vrResetBtn = this.el.querySelector('#vr-reset-btn');

    // Find the 2D DOM buttons (so we can listen for their 'click' events)
    const domStartBtn = document.getElementById('initial-start-button');
    const domPauseBtn = document.getElementById('pause-resume-button');
    const domResetBtn = document.getElementById('reset-button');

    // 1. Set the initial visibility of the VR buttons
    vrStartBtn.setAttribute('visible', true);
    vrPauseBtn.setAttribute('visible', false);
    vrResetBtn.setAttribute('visible', false);

    // 2. Listen for the DOM 'Start' button to be clicked
    domStartBtn.addEventListener('click', () => {
      vrStartBtn.setAttribute('visible', false);
      vrPauseBtn.setAttribute('visible', true);
      vrResetBtn.setAttribute('visible', true);
    });

    // 3. Listen for the DOM 'Pause' button to be clicked
    domPauseBtn.addEventListener('click', () => {
      // Sync the VR button's text to match the DOM button's new text
      vrPauseBtn.setAttribute('text', 'value', domPauseBtn.textContent);
    });

    // 4. Listen for the DOM 'Reset' button to be clicked
    domResetBtn.addEventListener('click', () => {
      vrStartBtn.setAttribute('visible', true);
      vrPauseBtn.setAttribute('visible', false);
      vrResetBtn.setAttribute('visible', false);
      // Reset the VR button's text
      vrPauseBtn.setAttribute('text', 'value', 'Pause');
    });
  }
});

AFRAME.registerComponent('vr-only-button', {
  schema: {
    width:        {type: 'number', default: 0.6},
    height:       {type: 'number', default: 0.15},
    radius:       {type: 'number', default: 0.02},
    color:        {type: 'color',  default: '#444'},   // fill
    outlineColor: {type: 'color',  default: '#888'},
    outlineWidth: {type: 'number', default: 0.006},    // visual stroke thickness
    opacity:      {type: 'number', default: 1.0},
    z:            {type: 'number', default: 0.001},    // lift above bg
    label:        {type: 'string', default: ' '},
    textWidth:    {type: 'number', default: 2},
    textColor:    {type: 'color',  default: '#FFF'},
    align:        {type: 'string', default: 'center'},
    clickable:    {type: 'boolean', default: true},
    clickTarget:  {type: 'selector'}                   // optional: for your fake-click target
  },

  init: function () {
    const d = this.data;
    // Outline (slightly larger rounded rect)
    this.outlineMesh = new THREE.Mesh(
      this.makeRoundedRectGeometry(d.width + 2*d.outlineWidth, d.height + 2*d.outlineWidth, d.radius + d.outlineWidth),
      new THREE.MeshBasicMaterial({color: new THREE.Color(d.outlineColor), transparent: d.opacity < 1, opacity: d.opacity})
    );
    this.outlineMesh.position.z = d.z;

    // Fill
    this.fillMesh = new THREE.Mesh(
      this.makeRoundedRectGeometry(d.width, d.height, d.radius),
      new THREE.MeshBasicMaterial({color: new THREE.Color(d.color), transparent: d.opacity < 1, opacity: d.opacity})
    );
    this.fillMesh.position.z = d.z + 0.0001;

    // Add meshes
    this.el.setObject3D('vrbtn-outline', this.outlineMesh);
    this.el.setObject3D('vrbtn-fill', this.fillMesh);

    // Label
    this.textEl = document.createElement('a-entity');
    this.textEl.setAttribute('text', {
      value: d.label,
      align: d.align,
      width: d.textWidth,
      color: d.textColor
    });
    this.textEl.setAttribute('position', `0 0 ${d.z + 0.0002}`);
    this.el.appendChild(this.textEl);

    if (d.clickable) this.el.classList.add('clickable');
    if (d.clickTarget) this.el.setAttribute('fake-click', `target: #${d.clickTarget.id || d.clickTarget}`);
  },

  update: function (old) {
    const d = this.data;

    // Rebuild geometry if size changed
    if (!old || d.width !== old.width || d.height !== old.height || d.radius !== old.radius || d.outlineWidth !== old.outlineWidth) {
      this.outlineMesh.geometry.dispose();
      this.fillMesh.geometry.dispose();
      this.outlineMesh.geometry = this.makeRoundedRectGeometry(d.width + 2*d.outlineWidth, d.height + 2*d.outlineWidth, d.radius + d.outlineWidth);
      this.fillMesh.geometry    = this.makeRoundedRectGeometry(d.width, d.height, d.radius);
    }

    // Colors and opacity
    this.outlineMesh.material.color.set(d.outlineColor);
    this.outlineMesh.material.opacity = d.opacity;
    this.outlineMesh.material.transparent = d.opacity < 1;

    this.fillMesh.material.color.set(d.color);
    this.fillMesh.material.opacity = d.opacity;
    this.fillMesh.material.transparent = d.opacity < 1;

    // Z layering
    this.outlineMesh.position.z = d.z;
    this.fillMesh.position.z = d.z + 0.0001;
    this.textEl.setAttribute('position', `0 0 ${d.z + 0.0002}`);

    // Text
    this.textEl.setAttribute('text', {
      value: d.label,
      align: d.align,
      width: d.textWidth,
      color: d.textColor
    });

    // Click target
    if (d.clickTarget) this.el.setAttribute('fake-click', `target: #${d.clickTarget.id || d.clickTarget}`);
  },

  remove: function () {
    if (this.textEl && this.textEl.parentNode) this.el.removeChild(this.textEl);
    if (this.fillMesh) {
      this.el.removeObject3D('vrbtn-fill');
      this.fillMesh.geometry.dispose();
      this.fillMesh.material.dispose();
    }
    if (this.outlineMesh) {
      this.el.removeObject3D('vrbtn-outline');
      this.outlineMesh.geometry.dispose();
      this.outlineMesh.material.dispose();
    }
  },

  makeRoundedRectGeometry: function (w, h, r) {
    r = Math.min(r, Math.min(w, h) * 0.5); // clamp
    const x = -w / 2, y = -h / 2;
    const shape = new THREE.Shape();
    shape.moveTo(x + r, y);
    shape.lineTo(x + w - r, y);
    shape.quadraticCurveTo(x + w, y, x + w, y + r);
    shape.lineTo(x + w, y + h - r);
    shape.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    shape.lineTo(x + r, y + h);
    shape.quadraticCurveTo(x, y + h, x, y + h - r);
    shape.lineTo(x, y + r);
    shape.quadraticCurveTo(x, y, x + r, y);
    return new THREE.ShapeGeometry(shape, 16);
  }
});

AFRAME.registerComponent('vr-slider', {
  schema: {
    // layout
    width:       {type: 'number', default: 0.8},
    trackHeight: {type: 'number', default: 0.02},
    z:           {type: 'number', default: 0.001},
    clickable:   {type: 'boolean', default: true},

    //target
    target: { type: 'selector', default: null },

    // min/max
    min:       {type: 'number', default: 1},
    max:       {type: 'number', default: 100},

    valueSuffix:        {type: 'string', default: 'x'},
    valueDecimals:      {type: 'int',    default: 1},
    valueLabelWidth:    {type: 'number', default: 1},   // text component width
    valueLabelPadding:  {type: 'number', default: 0.015}, // gap to the right of track

    // colors
    prevTrackColor: {type: 'color', default: 'blue'},
    nextTrackColor: {type: 'color', default: 'grey'},

    // knob (uses vr-only-button)
    knobWidth:        {type: 'number', default: 0.08},
    knobHeight:       {type: 'number', default: 0.08},
    knobRadius:       {type: 'number', default: 0.02},
    knobColor:        {type: 'color',  default: '#444'},
    knobOutlineColor: {type: 'color',  default: '#fff'},
    knobOutlineWidth: {type: 'number', default: 0.006}
  },

  init: function () {
    const d = this.data;
    const real = this.min + 0.5 * (this.max - this.min);
    this.currValue = parseFloat(real.toFixed(1)); 
    this.max = d.max;
    this.min = d.min;

    // track (plain bar)
    this.prevTrackEl = document.createElement('a-entity');
    this.prevTrackEl.setAttribute('geometry', `primitive: plane; width: ${d.width / 2}; height: ${d.trackHeight}`);
    this.prevTrackEl.setAttribute('material', `shader: flat; color: ${d.prevTrackColor}`);
    this.prevTrackEl.setAttribute('position', `${-d.width / 4} 0 ${d.z}`);
    this.el.appendChild(this.prevTrackEl);

    // next track (right side of knob)
    this.nextTrackEl = document.createElement('a-entity');
    this.nextTrackEl.setAttribute('geometry', `primitive: plane; width: ${d.width / 2}; height: ${d.trackHeight}`);
    this.nextTrackEl.setAttribute('material', `shader: flat; color: ${d.nextTrackColor}`);
    this.nextTrackEl.setAttribute('position', `${d.width / 4} 0 ${d.z}`);
    this.el.appendChild(this.nextTrackEl);

    this.hitEl = document.createElement('a-entity');
    this.hitEl.setAttribute('geometry', `primitive: plane; width: ${d.width}; height: ${d.trackHeight}`);
    this.hitEl.setAttribute('material', `shader: flat; side: double; transparent: true; opacity: 0.001`); 
    this.hitEl.setAttribute('position', `0 0 ${d.z + 0.0001}`);
    if (d.clickable) this.hitEl.classList.add('clickable');
    this.el.appendChild(this.hitEl);

    // value label (to the RIGHT of the track)
    this.valueEl = document.createElement('a-entity');
    this.valueEl = document.createElement('a-entity');
    this.valueEl.setAttribute(
    'text',
    `value: 0${d.valueSuffix}; color: #fff; anchor: left; align: left; baseline: center; width: ${d.valueLabelWidth}`
    );
    this.valueEl.setAttribute('position', `${d.width / 2 + d.valueLabelPadding} 0 ${d.z + 0.0003}`);
    this.el.appendChild(this.valueEl);

    this.hitEl.addEventListener('click', (evt) => {
    const ix = evt.detail && evt.detail.intersection;
    if (!ix) return;

    const d = this.data;
    let value;
    if (ix.uv) {
        value = THREE.MathUtils.clamp(ix.uv.x, 0, 1);
    } else {
        const local = this.hitEl.object3D.worldToLocal(ix.point.clone());
        value = THREE.MathUtils.clamp((local.x + d.width / 2) / d.width, 0, 1);
    }
    console.log(value);
    this.updateAll(value);
    });

    // knob (centered)
    this.knobEl = document.createElement('a-entity');
    this.knobEl.setAttribute('vr-only-button',
      `label: ; width: ${d.knobWidth}; height: ${d.knobHeight}; radius: ${d.knobRadius}; color: ${d.knobColor}; outlineColor: ${d.knobOutlineColor}; outlineWidth: ${d.knobOutlineWidth}; clickable: ${d.clickable}; z: ${d.z + 0.0002}`
    );
    this.knobEl.setAttribute('position', `0 0 ${d.z + 0.0002}`);
    this.el.appendChild(this.knobEl);

    this.updateFromTarget();
    this.addTargetEventListener();

  },

  addTargetEventListener: function () {
    const d = this.data;
    if (!d.target) return;

    d.target.addEventListener('input', () => {
        this.min = parseFloat(d.target.min);
        this.max = parseFloat(d.target.max);
        this.currValue = parseFloat(d.target.value);

        const value = (this.currValue - this.min) / (this.max - this.min);

        this.updateSliderVisual(value);
        this.updateValue(value);

        console.log(
        `[vr-slider] updated from target: min=${this.min}, max=${this.max}, value=${this.currValue}`
        );
    });
    },


updateAll: function (value) {
  value = Math.min(1, Math.max(0, value));

  this.updateSliderVisual(value);
  this.updateValue(value);

  const t = this.data.target;
  if (t) {
    t.value = String(this.currValue);                 // HTML input expects string
    t.dispatchEvent(new Event('input', { bubbles: true }));
  }
},

    updateFromTarget: function () {
    const t = this.data.target;
    if (!t) return;

    this.min   = parseFloat(t.min);
    this.max   = parseFloat(t.max);
    this.currValue = parseFloat(t.value);

    const value = (this.currValue - this.min) / (this.max - this.min);

    this.updateSliderVisual(value);
    this.updateValue(value);

    console.log(`[vr-slider] took min=${this.min}, max=${this.max}, value=${this.currValue} from target`);
    },

updateValue: function (value) {
  const real = this.min + value * (this.max - this.min);
  this.currValue = parseFloat(real.toFixed(1)); // store as number
  if (this.valueEl) {
    this.valueEl.setAttribute(
      'text',
      `value: ${this.currValue.toFixed(this.data.valueDecimals)}${this.data.valueSuffix}`
    );
  }
},

  updateSliderVisual: function (value) {

    const d = this.data;
    const fullW = d.width;

    // knob position (0 -> far left, 1 -> far right)
    const knobX = (value - 0.5) * fullW;
    if (this.knobEl) {
        this.knobEl.setAttribute('position', `${knobX} 0 ${d.z + 0.0002}`);
    }

    // prev (left) track
    const leftW = value * fullW;
    if (this.prevTrackEl) {
        this.prevTrackEl.setAttribute('geometry', `primitive: plane; width: ${leftW}; height: ${d.trackHeight}`);
        // center this segment within its left span
        const leftX = -fullW / 2 + leftW / 2;
        this.prevTrackEl.setAttribute('position', `${leftX} 0 ${d.z}`);
    }

    // next (right) track
    const rightW = (1 - value) * fullW;
    if (this.nextTrackEl) {
        this.nextTrackEl.setAttribute('geometry', `primitive: plane; width: ${rightW}; height: ${d.trackHeight}`);
        // center this segment within its right span
        const rightX = fullW / 2 - rightW / 2;
        this.nextTrackEl.setAttribute('position', `${rightX} 0 ${d.z}`);
    }
    },

  remove: function () {
    [this.knobEl, this.nextTrackEl, this.prevTrackEl, this.hitEl].forEach(el => el && el.parentNode && el.parentNode.removeChild(el));
  }
});

AFRAME.registerComponent('fire-buttons-logic', {
  init: function () {
    // child button entities by ID (VR button entities)
    this.startBtn = this.el.querySelector('#initial-start-button-vr');
    this.pauseBtn = this.el.querySelector('#pause-resume-button-vr');
    this.resetBtn = this.el.querySelector('#reset-button-vr');

    // state
    this.isPaused = false;

    // helpers
    const show = (el) => { el.setAttribute('visible', true);  el.classList.add('clickable');  };
    const hide = (el) => { el.setAttribute('visible', false); el.classList.remove('clickable'); };

    const setPauseLabel = (paused) => {
      // paused=true -> show "Resume", paused=false -> show "Pause"
      this.pauseBtn.setAttribute('vr-only-button', 'label', paused ? 'Resume' : 'Pause');
    };

    // initial state: only Start visible, Pause label = "Pause"
    show(this.startBtn);
    hide(this.pauseBtn);
    hide(this.resetBtn);
    setPauseLabel(false);

    // Start clicked -> show Pause + Reset, hide Start
    this.startBtn.addEventListener('click', () => {
      hide(this.startBtn);
      show(this.pauseBtn);
      show(this.resetBtn);
      // when starting, we assume not paused
      this.isPaused = false;
      setPauseLabel(false);
    });

    // Pause clicked -> toggle label between Pause/Resume
    this.pauseBtn.addEventListener('click', () => {
      this.isPaused = !this.isPaused;
      setPauseLabel(this.isPaused);
    });

    // Reset clicked -> back to only Start, and Pause label reset
    this.resetBtn.addEventListener('click', () => {
      show(this.startBtn);
      hide(this.pauseBtn);
      hide(this.resetBtn);
      this.isPaused = false;
      setPauseLabel(false);
    });
  }
});

AFRAME.registerComponent('vr-checkbox-left', {
  schema: {
    // layout
    z:              {type: 'number',  default: 0.001},
    clickable:      {type: 'boolean', default: true},

    // target: <input type="checkbox" id="...">
    target:         {type: 'selector', default: null},

    // initial state (used if no target)
    checked:        {type: 'boolean', default: false},

    // visuals (box via vr-only-button)
    size:           {type: 'number',  default: 0.06},
    radius:         {type: 'number',  default: 0.01},
    uncheckedColor: {type: 'color',   default: '#333'},
    checkedColor:   {type: 'color',   default: 'blue'},
    outlineColor:   {type: 'color',   default: '#fff'},
    outlineWidth:   {type: 'number',  default: 0.006},

    // label (to the LEFT of the box)
    label:          {type: 'string',  default: ''},
    labelColor:     {type: 'color',   default: '#fff'},
    labelWidth:     {type: 'number',  default: 1},
    labelPadding:   {type: 'number',  default: 0.05} // gap between label and box
  },

  init: function () {
    const d = this.data;

    // --- label (LEFT of the box) ---
    this.labelEl = document.createElement('a-entity');
    this.labelEl.setAttribute(
      'text',
      `value: ${d.label}; color: ${d.labelColor}; anchor: right; align: right; baseline: center; width: ${d.labelWidth}`
    );
    // place label so its right edge sits labelPadding left of the box
    const labelX = -(d.size / 2 + d.labelPadding);
    this.labelEl.setAttribute('position', `${labelX} 0 ${d.z + 0.0001}`);
    this.el.appendChild(this.labelEl);

    // --- checkbox button (uses vr-only-button) ---
    this.boxEl = document.createElement('a-entity');
    this.boxEl.setAttribute(
      'vr-only-button',
      `label: ; width: ${d.size}; height: ${d.size}; radius: ${d.radius}; color: ${d.uncheckedColor}; outlineColor: ${d.outlineColor}; outlineWidth: ${d.outlineWidth}; clickable: ${d.clickable}; z: ${d.z}`
    );
    this.boxEl.setAttribute('position', `0 0 ${d.z}`);
    if (d.clickable) this.boxEl.classList.add('clickable');
    this.el.appendChild(this.boxEl);

    // --- state: initialize from target if present, else schema.checked ---
    this.checked = d.target ? !!d.target.checked : !!d.checked;
    this.applyVisual();

    // --- VR -> DOM: toggle on click and push to target ---
    this._onBoxClick = () => this.setChecked(!this.checked, 'vr');
    this.boxEl.addEventListener('click', this._onBoxClick);

    // --- DOM -> VR: mirror target changes ---
    if (d.target) {
      this._onTargetInput = () => this.setChecked(!!d.target.checked, 'dom');
      d.target.addEventListener('input', this._onTargetInput);
      d.target.addEventListener('change', this._onTargetInput);
    }
  },

  setChecked: function (flag, source) {
    if (this.checked === flag) return;
    this.checked = !!flag;
    this.applyVisual();

    const t = this.data.target;
    if (t && source !== 'dom') {
      t.checked = this.checked;
      // fire like a real user interaction
      t.dispatchEvent(new Event('input',  {bubbles: true}));
      t.dispatchEvent(new Event('change', {bubbles: true}));
    }

    console.log(`[vr-checkbox] ${this.checked ? 'checked' : 'unchecked'} (source: ${source || 'init'})`);
  },

  applyVisual: function () {
    const d = this.data;
    // tick mark when checked (keep it simple)
    const labelText = this.checked ? '✓' : '';
    // update label text on the vr-only-button
    this.boxEl.setAttribute('vr-only-button', 'label', labelText);
    // update fill color
    this.boxEl.setAttribute('vr-only-button', 'color', this.checked ? d.checkedColor : d.uncheckedColor);
  },

  remove: function () {
    // cleanup listeners
    if (this._onBoxClick && this.boxEl) {
      this.boxEl.removeEventListener('click', this._onBoxClick);
    }
    if (this.data.target && this._onTargetInput) {
      this.data.target.removeEventListener('input', this._onTargetInput);
      this.data.target.removeEventListener('change', this._onTargetInput);
    }
    // remove children
    [this.boxEl, this.labelEl].forEach(el => el && el.parentNode && el.parentNode.removeChild(el));
  }
});

AFRAME.registerComponent('vr-checkbox-right', {
  schema: {
    z:              {type: 'number',  default: 0.001},
    clickable:      {type: 'boolean', default: true},

    target:         {type: 'selector', default: null},
    checked:        {type: 'boolean', default: false},

    size:           {type: 'number',  default: 0.06},
    radius:         {type: 'number',  default: 0.01},
    uncheckedColor: {type: 'color',   default: '#333'},
    checkedColor:   {type: 'color',   default: '#2ecc71'},
    outlineColor:   {type: 'color',   default: '#fff'},
    outlineWidth:   {type: 'number',  default: 0.006},

    label:          {type: 'string',  default: ''},
    labelColor:     {type: 'color',   default: '#fff'},
    labelWidth:     {type: 'number',  default: 1},
    labelPadding:   {type: 'number',  default: 0.05}
  },

  init: function () {
    const d = this.data;

    // --- checkbox button (vr-only-button) ---
    this.boxEl = document.createElement('a-entity');
    this.boxEl.setAttribute(
      'vr-only-button',
      `label: ; width: ${d.size}; height: ${d.size}; radius: ${d.radius}; color: ${d.uncheckedColor}; outlineColor: ${d.outlineColor}; outlineWidth: ${d.outlineWidth}; clickable: ${d.clickable}; z: ${d.z}`
    );
    this.boxEl.setAttribute('position', `0 0 ${d.z}`);
    if (d.clickable) this.boxEl.classList.add('clickable');
    this.el.appendChild(this.boxEl);

    // --- label (RIGHT of the box) ---
    this.labelEl = document.createElement('a-entity');
    this.labelEl.setAttribute(
      'text',
      `value: ${d.label}; color: ${d.labelColor}; anchor: left; align: left; baseline: center; width: ${d.labelWidth}`
    );
    const labelX = d.size / 2 + d.labelPadding;
    this.labelEl.setAttribute('position', `${labelX} 0 ${d.z + 0.0001}`);
    this.el.appendChild(this.labelEl);

    // state init
    this.checked = d.target ? !!d.target.checked : !!d.checked;
    this.applyVisual();

    // VR -> DOM
    this._onBoxClick = () => this.setChecked(!this.checked, 'vr');
    this.boxEl.addEventListener('click', this._onBoxClick);

    // DOM -> VR
    if (d.target) {
      this._onTargetInput = () => this.setChecked(!!d.target.checked, 'dom');
      d.target.addEventListener('input', this._onTargetInput);
      d.target.addEventListener('change', this._onTargetInput);
    }
  },

  setChecked: function (flag, source) {
    if (this.checked === flag) return;
    this.checked = !!flag;
    this.applyVisual();

    const t = this.data.target;
    if (t && source !== 'dom') {
      t.checked = this.checked;
      t.dispatchEvent(new Event('input',  {bubbles: true}));
      t.dispatchEvent(new Event('change', {bubbles: true}));
    }

    console.log(`[vr-checkbox-right] ${this.checked ? 'checked' : 'unchecked'} (source: ${source || 'init'})`);
  },

  applyVisual: function () {
    const d = this.data;
    const labelText = this.checked ? '✓' : '';
    this.boxEl.setAttribute('vr-only-button', 'label', labelText);
    this.boxEl.setAttribute('vr-only-button', 'color', this.checked ? d.checkedColor : d.uncheckedColor);
  },

  remove: function () {
    if (this._onBoxClick && this.boxEl) {
      this.boxEl.removeEventListener('click', this._onBoxClick);
    }
    if (this.data.target && this._onTargetInput) {
      this.data.target.removeEventListener('input', this._onTargetInput);
      this.data.target.removeEventListener('change', this._onTargetInput);
    }
    [this.boxEl, this.labelEl].forEach(el => el && el.parentNode && el.parentNode.removeChild(el));
  }
});

AFRAME.registerComponent('vr-collapse-button', {
  schema: {
    target:         { type: 'selector', default: null }, // panel/container to scale
    collapsedY:     { type: 'number',   default: 0.2 },  // panel height when collapsed
    startCollapsed: { type: 'boolean',  default: false }
  },

  init: function () {
    const t = this.data.target;
    if (!t) { console.warn('[vr-collapse-button] no target provided'); return; }

    // remember original panel scale
    const ps = t.object3D.scale;
    this._sx = ps.x || 1; this._sy = ps.y || 1; this._sz = ps.z || 1;
    this._spos = t.object3D.position.clone();

    // cache immediate children
    const IDS = {
      title:   'vr-controls-title',
      button:  'vr-collapse-btn',
      divider: 'vr-header-divider'
    };

    this._childMeta = Array.from(t.children).map(el => {
      const id = el.id || '';
      const role =
        id === IDS.title   ? 'title' :
        id === IDS.button  ? 'button' :
        id === IDS.divider ? 'divider' : null;

      const obj = el.object3D;
      return {
        el,
        role,                          // 'title' | 'button' | 'divider' | null
        keep: !!role,                  // keep visible during collapse?
        origScale: obj.scale.clone(),
        origVisible: obj.visible,
        origPos: obj.position.clone()
      };
    });

    // initial state
    this._collapsed = this.data.startCollapsed || (ps.y <= this.data.collapsedY + 1e-6);
    this._apply();

    // toggle on click (vr-only-button emits 'click' on this.el)
    this._onClick = () => {
      this._collapsed = !this._collapsed;
      this._apply();
      console.log(`[vr-collapse-button] ${this._collapsed ? 'collapsed' : 'expanded'}`);
    };
    this.el.addEventListener('click', this._onClick);
  },

  _apply: function () {
    const t = this.data.target;
    if (!t) return;

    // scale panel Y, keep X/Z
    const newY = this._collapsed ? this.data.collapsedY : this._sy;
    t.object3D.scale.set(this._sx, newY, this._sz);
    const panelOrigPos = t.object3D.position;
    if (this._collapsed) {
        panelOrigPos.setX(panelOrigPos.x + 0.05);
        panelOrigPos.setY(panelOrigPos.y + 0.3);
    } else {
        panelOrigPos.setX(panelOrigPos.x - 0.05);
        panelOrigPos.setY(panelOrigPos.y - 0.3);
    }
    // inverse Y scale for header items to prevent visual squish
    const EPS = 1e-6;
    const invY = this._sy / Math.max(newY, EPS);

    for (const m of this._childMeta) {
      const o3d = m.el.object3D;

      if (m.keep) {
        // keep visible & counter-scale Y
        o3d.scale.set(m.origScale.x, m.origScale.y * invY, m.origScale.z);
        m.el.setAttribute('visible', true);

        if (this._collapsed) {
          // reposition header items while collapsed
          if (m.role === 'title' || m.role === 'button') {
            // keep x, set y=0, z=0
            m.el.setAttribute('position', `${m.origPos.x} 0 0`);
          } else if (m.role === 'divider') {
            // keep x,z; set y=-0.2
            m.el.setAttribute('position', `${m.origPos.x} -0.2 ${m.origPos.z}`);
          }
        } else {
          // restore original position on expand
          m.el.setAttribute('position', `${m.origPos.x} ${m.origPos.y} ${m.origPos.z}`);
        }
      } else {
        // non-header children: hide when collapsed, restore when expanded
        o3d.scale.copy(m.origScale);
        m.el.setAttribute('visible', this._collapsed ? false : m.origVisible);
      }
    }

    // flip button label: '-' when expanded, '+' when collapsed
    this.el.setAttribute('vr-only-button', 'label', this._collapsed ? '+' : '-');
  },

  remove: function () {
    if (this._onClick) this.el.removeEventListener('click', this._onClick);

    // restore children to original state
    const t = this.data.target;
    if (t && this._childMeta) {
      for (const m of this._childMeta) {
        if (!m.el.parentNode) continue;
        m.el.object3D.scale.copy(m.origScale);
        m.el.setAttribute('visible', m.origVisible);
        m.el.setAttribute('position', `${m.origPos.x} ${m.origPos.y} ${m.origPos.z}`);
      }
    }

    // restore panel scale
    if (t) t.object3D.scale.set(this._sx || 1, this._sy || 1, this._sz || 1);
  }
});
