/**
 * 3D Smart Library - Three.js Web Application
 * Handles 3D rendering, procedural books, dynamic canvas spine textures,
 * GSAP camera flight walkthrough, book elevation & inspection, and admin panel.
 */

// Global State
const state = {
  books: [],
  categories: [],
  shelves: [],
  shelfMap: {}, // key: shelf_name
  shelfMeshMap: {}, // key: shelf_name -> mesh/group
  shelfLabelMeshMap: {}, // key: shelf_name -> White_Category_Label THREE.Mesh
  shelfLabelMeshList: [], // flat array of label meshes for hover raycasting
  editingSticker: null, // { shelf, face, text, caretPos, caretVisible, lastBlink }
  miniMode: 'hide', // 'hide' | 'swap' | 'view'
  miniSwapSource: null,
  miniPlaceBagShelf: null,
  activeCategory: 'all',
  focusedBookMesh: null,
  inspectedShelf: null,
  isNavigating: false,
  isOverviewMode: false,
  isDoorAnimating: false,
  isInspectingPlaque: false,
  isEntranceAnimating: false,
  lang: localStorage.getItem('smart_lib_lang') || 'ml',
  cameraMode: localStorage.getItem('lib_camera_mode') || 'systematic', // 'systematic' | 'free'
  originalBookTransform: null,
  floorStackPadMesh: null,
  wallMountedShelfGroup: null,
  wallMountedShelfGroups: [],
  _wallShelfLayout: null,
  materialTargets: {
    steel: [],
    wood: [],
    walls: [],
    floorMat: null,
    doorWallMat: null,
    ceilingSlab: null,
    ceilingBeams: null,
    ceilingLed: null,
    ceilingBezels: null,
    ceilingBulbs: null
  },
  roomArchitecture: {
    leftWall: null,
    rightWall: null,
    floor: null,
    backWall: null,
    frontLeftWall: null,
    frontRightWall: null,
    ceiling: null,
    wallDistance: parseFloat(localStorage.getItem('smart_library_wall_distance')) || 0.80,
    wallLength: parseFloat(localStorage.getItem('smart_library_wall_length')) || 0.00,
    wallHeight: parseFloat(localStorage.getItem('smart_library_wall_height')) || 2.68,
    ceilingY: parseFloat(localStorage.getItem('smart_library_wall_height')) || 2.68
  },
  libraryScaleConfig: {
    shelfScale: parseFloat(localStorage.getItem('smart_library_shelf_scale')) || 1.0,
    shelfHeightScale: parseFloat(localStorage.getItem('smart_library_shelf_height_scale')) || 1.0,
    autoFitShelves: localStorage.getItem('smart_library_auto_fit_shelves') !== 'false',
    slotsPerBayAuto: localStorage.getItem('smart_library_slots_auto') !== 'false',
    slotsPerBay: parseInt(localStorage.getItem('smart_library_slots_per_bay'), 10) || 26,
    defaultBookThickness: parseFloat(localStorage.getItem('smart_library_book_thickness')) || 0.018,
    defaultBookHeight: parseFloat(localStorage.getItem('smart_library_book_height')) || 0.250,
    defaultBookDepth: parseFloat(localStorage.getItem('smart_library_book_depth')) || 0.180
  }
};

function getLibraryShelfScale() {
  const s = state.libraryScaleConfig && state.libraryScaleConfig.shelfScale;
  return Math.max(1.0, Math.min(2.0, parseFloat(s) || 1.0));
}

function getLibraryShelfHeightScale() {
  const s = state.libraryScaleConfig && state.libraryScaleConfig.shelfHeightScale;
  return Math.max(0.8, Math.min(1.8, parseFloat(s) || 1.0));
}

function getEffectiveSlotsPerBay(isHalf = false) {
  const cfg = state.libraryScaleConfig || {};
  const sx = getLibraryShelfScale();
  const base = cfg.slotsPerBayAuto !== false ? Math.floor(26 * sx) : (parseInt(cfg.slotsPerBay, 10) || 26);
  const clamped = Math.max(8, Math.min(48, base));
  return isHalf ? Math.max(8, Math.min(48, cfg.slotsPerBayAuto !== false ? Math.floor(28 * sx) : clamped)) : clamped;
}

function getEffectiveBookThickness(book) {
  if (book && book.thickness && book.thickness !== 'auto') {
    const val = parseFloat(book.thickness);
    if (!isNaN(val) && val >= 0.012 && val <= 0.070) return val;
  }
  const def = state.libraryScaleConfig && state.libraryScaleConfig.defaultBookThickness;
  return Math.max(0.012, Math.min(0.056, parseFloat(def) || 0.018));
}

function getEffectiveBookHeight() {
  const h = state.libraryScaleConfig && state.libraryScaleConfig.defaultBookHeight;
  return Math.max(0.14, Math.min(0.32, parseFloat(h) || 0.250));
}

function getEffectiveBookDepth() {
  const d = state.libraryScaleConfig && state.libraryScaleConfig.defaultBookDepth;
  return Math.max(0.11, Math.min(0.24, parseFloat(d) || 0.180));
}

function getAvailableFacesForCategory(catId) {
  const result = { front: false, back: false };
  if (!catId || !state.shelves) return result;
  state.shelves.forEach(s => {
    if (s.hidden) return;
    if (getShelfFaceCategory(s, 'front') === catId) result.front = true;
    if (getShelfFaceCategory(s, 'back') === catId) result.back = true;
  });
  return result;
}

function syncAddBookFaceOptions() {
  const catEl = document.getElementById('book-category');
  const faceEl = document.getElementById('book-face');
  const newCatInput = document.getElementById('book-new-category-name');
  if (!catEl) return;

  if (newCatInput) {
    const isNew = catEl.value === '__new__';
    newCatInput.style.display = isNew ? 'block' : 'none';
    newCatInput.required = isNew;
  }

  if (!faceEl) return;
  const avail = getAvailableFacesForCategory(catEl.value);
  const frontOpt = faceEl.querySelector('option[value="front"]');
  const backOpt = faceEl.querySelector('option[value="back"]');

  if (frontOpt) frontOpt.disabled = !avail.front;
  if (backOpt) backOpt.disabled = !avail.back;

  if (faceEl.value === 'front' && !avail.front) {
    faceEl.value = avail.back ? 'back' : 'auto';
  } else if (faceEl.value === 'back' && !avail.back) {
    faceEl.value = avail.front ? 'front' : 'auto';
  }
}

function syncSlotDropdownOptions() {
  const maxSlots = Math.max(15, getEffectiveSlotsPerBay(false));
  ['book-slot', 'edit-book-slot'].forEach(id => {
    const sel = document.getElementById(id);
    if (!sel) return;
    const prevVal = sel.value;
    const hasAuto = id === 'book-slot';
    let html = hasAuto ? '<option value="auto" data-i18n="opt_auto">Auto</option>' : '';
    for (let i = 1; i <= maxSlots; i++) {
      html += `<option value="${i}">Slot ${i}</option>`;
    }
    sel.innerHTML = html;
    if (Array.from(sel.options).some(o => o.value === prevVal)) {
      sel.value = prevVal;
    }
  });
}

function applyLibraryScaleAndCapacity(persist = true) {
  const cfg = state.libraryScaleConfig;
  const sx = getLibraryShelfScale();
  const sy = getLibraryShelfHeightScale();
  const slots = getEffectiveSlotsPerBay(false);
  const thickCm = getEffectiveBookThickness(null) * 100;

  if (cfg.slotsPerBayAuto !== false) {
    cfg.slotsPerBay = slots;
  }

  // Ensure room width & height expand enough so scaled shelves never clip into side walls or ceiling
  const minRequiredDist = Math.max(0.80, 6.642 * (sx - 1.0) + 0.80);
  const minRequiredHeight = Math.max(2.68, 2.15 * sy + 0.45);
  const curDist = state.roomArchitecture ? state.roomArchitecture.wallDistance : 0.80;
  const curHeight = state.roomArchitecture ? state.roomArchitecture.wallHeight : 2.68;
  if (curDist < minRequiredDist || curHeight < minRequiredHeight) {
    updateRoomDimensions(
      Math.max(curDist, minRequiredDist),
      state.roomArchitecture ? state.roomArchitecture.wallLength : 0.00,
      Math.max(curHeight, minRequiredHeight),
      persist
    );
  }

  syncAllShelvesFromState();
  syncSlotDropdownOptions();
  rebuildAll3DBooks();
  if (typeof rebuildAllBuiltinShelfStickers === 'function') {
    rebuildAllBuiltinShelfStickers();
  }

  const scaleSlider = document.getElementById('shelf-scale-slider');
  const scaleVal = document.getElementById('shelf-scale-value');
  if (scaleSlider) scaleSlider.value = sx.toFixed(2);
  if (scaleVal) scaleVal.textContent = `${sx.toFixed(2)}x`;

  const heightScaleSlider = document.getElementById('shelf-height-slider');
  const heightScaleVal = document.getElementById('shelf-height-value');
  if (heightScaleSlider) heightScaleSlider.value = sy.toFixed(2);
  if (heightScaleVal) heightScaleVal.textContent = `${sy.toFixed(2)}x`;

  const slotsSlider = document.getElementById('slots-per-bay-slider');
  const slotsVal = document.getElementById('slots-per-bay-value');
  const slotsAuto = document.getElementById('slots-per-bay-auto');
  if (slotsAuto) slotsAuto.checked = cfg.slotsPerBayAuto !== false;
  if (slotsSlider) {
    slotsSlider.value = slots;
    slotsSlider.disabled = cfg.slotsPerBayAuto !== false;
  }
  if (slotsVal) slotsVal.textContent = `${slots} / bay`;

  const thickSlider = document.getElementById('book-thickness-slider');
  const thickVal = document.getElementById('book-thickness-value');
  if (thickSlider) thickSlider.value = thickCm.toFixed(1);
  if (thickVal) thickVal.textContent = `${thickCm.toFixed(1)} cm`;

  const bookHeightCm = getEffectiveBookHeight() * 100;
  const bookHeightSlider = document.getElementById('book-height-slider');
  const bookHeightVal = document.getElementById('book-height-value');
  if (bookHeightSlider) bookHeightSlider.value = bookHeightCm.toFixed(1);
  if (bookHeightVal) bookHeightVal.textContent = `${bookHeightCm.toFixed(1)} cm`;

  const bookDepthCm = getEffectiveBookDepth() * 100;
  const bookDepthSlider = document.getElementById('book-depth-slider');
  const bookDepthVal = document.getElementById('book-depth-value');
  if (bookDepthSlider) bookDepthSlider.value = bookDepthCm.toFixed(1);
  if (bookDepthVal) bookDepthVal.textContent = `${bookDepthCm.toFixed(1)} cm`;

  if (persist) {
    localStorage.setItem('smart_library_shelf_scale', sx.toString());
    localStorage.setItem('smart_library_shelf_height_scale', sy.toString());
    localStorage.setItem('smart_library_slots_auto', (cfg.slotsPerBayAuto !== false).toString());
    localStorage.setItem('smart_library_slots_per_bay', slots.toString());
    localStorage.setItem('smart_library_book_thickness', cfg.defaultBookThickness.toString());
    localStorage.setItem('smart_library_book_height', getEffectiveBookHeight().toString());
    localStorage.setItem('smart_library_book_depth', getEffectiveBookDepth().toString());
  }
}

// Scene, Camera, Renderer, Controls
let scene, camera, renderer, controls;
let raycaster, mouse;
let booksGroup = new THREE.Group();
booksGroup.name = 'BooksGroup';
let categorySignsGroup = new THREE.Group();
categorySignsGroup.name = 'CategorySignsGroup';
let shelvesInteractionGroup = new THREE.Group();
shelvesInteractionGroup.name = 'ShelvesInteractionGroup';
let ambientLight, dirLight, aisleLights = [];

// Entrance Door variables
let doorModel = null;
let doorHingePivot = null;
let doorHandlePivot = null;
let isDoorOpen = false;
let plaqueModel = null;

// Audio Synthesizer (Zero asset dependency)
class SoundFX {
  constructor() {
    this.ctx = null;
  }
  init() {
    if (!this.ctx) {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioContext();
    }
  }
  playSwoosh() {
    this.init();
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    const filter = this.ctx.createBiquadFilter();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(140, this.ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(320, this.ctx.currentTime + 0.35);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(600, this.ctx.currentTime);

    gain.gain.setValueAtTime(0.01, this.ctx.currentTime);
    gain.gain.linearRampToValueAtTime(0.12, this.ctx.currentTime + 0.15);
    gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.4);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);

    osc.start();
    osc.stop(this.ctx.currentTime + 0.45);
  }
  playSlide() {
    this.init();
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(220, this.ctx.currentTime);
    osc.frequency.linearRampToValueAtTime(160, this.ctx.currentTime + 0.25);
    gain.gain.setValueAtTime(0.08, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.3);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start();
    osc.stop(this.ctx.currentTime + 0.3);
  }
  playClick() {
    this.init();
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(440, this.ctx.currentTime);
    gain.gain.setValueAtTime(0.06, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.08);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start();
    osc.stop(this.ctx.currentTime + 0.09);
  }
  playSuccess() {
    this.init();
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(523.25, this.ctx.currentTime);
    osc.frequency.setValueAtTime(659.25, this.ctx.currentTime + 0.1);
    gain.gain.setValueAtTime(0.08, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.28);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start();
    osc.stop(this.ctx.currentTime + 0.3);
  }
  playDoorLatch() {
    this.init();
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    const filter = this.ctx.createBiquadFilter();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(680, now);
    osc.frequency.exponentialRampToValueAtTime(140, now + 0.08);

    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1200, now);
    filter.Q.setValueAtTime(3.0, now);

    gain.gain.setValueAtTime(0.18, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);

    osc.start(now);
    osc.stop(now + 0.13);
  }
  playDoorCreak() {
    this.init();
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const carrier = this.ctx.createOscillator();
    const modulator = this.ctx.createOscillator();
    const modGain = this.ctx.createGain();
    const mainGain = this.ctx.createGain();
    const filter = this.ctx.createBiquadFilter();

    carrier.type = 'sawtooth';
    carrier.frequency.setValueAtTime(140, now);
    carrier.frequency.linearRampToValueAtTime(260, now + 0.5);
    carrier.frequency.linearRampToValueAtTime(180, now + 1.1);

    modulator.type = 'sine';
    modulator.frequency.setValueAtTime(28, now);
    modulator.frequency.linearRampToValueAtTime(14, now + 1.1);

    modGain.gain.setValueAtTime(70, now);
    modGain.gain.linearRampToValueAtTime(20, now + 1.1);

    modulator.connect(carrier.frequency);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(750, now);

    mainGain.gain.setValueAtTime(0.01, now);
    mainGain.gain.linearRampToValueAtTime(0.14, now + 0.2);
    mainGain.gain.linearRampToValueAtTime(0.10, now + 0.8);
    mainGain.gain.exponentialRampToValueAtTime(0.001, now + 1.2);

    carrier.connect(filter);
    filter.connect(mainGain);
    mainGain.connect(this.ctx.destination);

    modulator.start(now);
    carrier.start(now);
    modulator.stop(now + 1.25);
    carrier.stop(now + 1.25);
  }
  playDoorClose() {
    this.init();
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    // 1. Solid wooden frame thump (sub-bass / impact)
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(95, now);
    osc.frequency.exponentialRampToValueAtTime(32, now + 0.22);

    gain.gain.setValueAtTime(0.35, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.36);

    // 2. Metallic latch bolt snapping shut
    const snapOsc = this.ctx.createOscillator();
    const snapGain = this.ctx.createGain();
    const snapFilter = this.ctx.createBiquadFilter();

    snapOsc.type = 'triangle';
    snapOsc.frequency.setValueAtTime(1800, now + 0.05);
    snapOsc.frequency.exponentialRampToValueAtTime(450, now + 0.16);

    snapFilter.type = 'bandpass';
    snapFilter.frequency.setValueAtTime(2200, now + 0.05);

    snapGain.gain.setValueAtTime(0.001, now);
    snapGain.gain.setValueAtTime(0.22, now + 0.05);
    snapGain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);

    snapOsc.connect(snapFilter);
    snapFilter.connect(snapGain);
    snapGain.connect(this.ctx.destination);

    snapOsc.start(now + 0.05);
    snapOsc.stop(now + 0.25);
  }
}
const sfx = new SoundFX();

// Safe DOM Event Listener helper (Prevents any TypeError if an element is missing)
function addSafeListener(id, event, handler) {
  const el = document.getElementById(id);
  if (el) {
    el.addEventListener(event, handler);
    return true;
  }
  return false;
}

// ==========================================================================
// Initialization
// ==========================================================================
async function init() {
  console.log('3D Smart Library initializing...');

  // 1. Initialize 3D Engine & Scene first
  let threeOk = false;
  try {
    threeOk = initThree();
  } catch (err) {
    console.error('initThree error:', err);
  }

  // 2. Setup safe UI listeners
  try {
    setupEventListeners();
  } catch (err) {
    console.error('setupEventListeners error:', err);
  }

  // 3. Load layout and book records
  try {
    await loadLayoutAndBooks();
  } catch (err) {
    console.error('loadLayoutAndBooks error:', err);
  }

  // 4. Load 3D model and start rendering loop
  if (threeOk) {
    try {
      loadLibraryModel();
    } catch (err) {
      console.error('loadLibraryModel error:', err);
    }

    try {
      animate();
    } catch (err) {
      console.error('animate error:', err);
    }
  }
}

function createRobustRenderer(container) {
  // Strategy 1: Standard Three.js WebGLRenderer with high-performance / default
  try {
    const r1 = new THREE.WebGLRenderer({ antialias: true, alpha: false, failIfMajorPerformanceCaveat: false });
    if (r1 && r1.getContext()) {
      container.appendChild(r1.domElement);
      return r1;
    }
  } catch (e) {
    console.warn('Strategy 1 (Antialiased WebGL) failed:', e);
  }

  // Strategy 2: Three.js WebGLRenderer with minimal compatibility attributes
  try {
    const r2 = new THREE.WebGLRenderer({ antialias: false, alpha: false, failIfMajorPerformanceCaveat: false });
    if (r2 && r2.getContext()) {
      container.appendChild(r2.domElement);
      return r2;
    }
  } catch (e) {
    console.warn('Strategy 2 (Minimal WebGL) failed:', e);
  }

  // Strategy 3: Directly create canvas and acquire WebGL2 / WebGL context manually
  try {
    const canvas = document.createElement('canvas');
    canvas.id = 'three-canvas';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.display = 'block';

    for (const ctxType of ['webgl2', 'webgl', 'experimental-webgl']) {
      try {
        const gl = canvas.getContext(ctxType, { alpha: false, depth: true, antialias: false, failIfMajorPerformanceCaveat: false });
        if (gl) {
          const r3 = new THREE.WebGLRenderer({ canvas: canvas, context: gl, antialias: false });
          if (r3) {
            container.appendChild(canvas);
            console.log(`Strategy 3: Acquired ${ctxType} context directly!`);
            return r3;
          }
        }
      } catch (errCtx) { /* ignored */ }
    }
  } catch (e) {
    console.warn('Strategy 3 (Manual context) failed:', e);
  }

  return null;
}

function initThree() {
  const container = document.getElementById('canvas-container');
  if (!container) return false;

  // Scene
  scene = new THREE.Scene();
  scene.background = new THREE.Color('#141722');
  scene.fog = new THREE.FogExp2('#181410', 0.0065);

  // Camera - Borderless angled entrance framing (starts slightly wider for arrival glide animation)
  camera = new THREE.PerspectiveCamera(41.5, window.innerWidth / window.innerHeight, 0.1, 80);
  camera.position.set(-0.76, 1.32, 10.22);

  // Group to hold all dynamic 3D books
  if (!booksGroup) booksGroup = new THREE.Group();
  booksGroup.name = 'BooksGroup';
  if (!scene.getObjectByName('BooksGroup')) scene.add(booksGroup);

  // Group to hold 3D floating illuminated category signs
  if (!categorySignsGroup) categorySignsGroup = new THREE.Group();
  categorySignsGroup.name = 'CategorySignsGroup';
  if (!scene.getObjectByName('CategorySignsGroup')) scene.add(categorySignsGroup);

  // Group for shelf direct click interactions
  if (!shelvesInteractionGroup) shelvesInteractionGroup = new THREE.Group();
  shelvesInteractionGroup.name = 'ShelvesInteractionGroup';
  if (!scene.getObjectByName('ShelvesInteractionGroup')) scene.add(shelvesInteractionGroup);

  // Architectural modern ceiling with LED light panels
  createArchitecturalCeiling();

  // Lighting
  setupLighting();

  // Raycaster for clicking books in 3D
  raycaster = new THREE.Raycaster();
  mouse = new THREE.Vector2();

  // Renderer with multi-strategy fallback
  renderer = createRobustRenderer(container);
  if (!renderer) {
    console.error('WebGL context could not be created on this browser session.');
    showLoadingError('നിങ്ങളുടെ ബ്രൗസറിൽ 3D ഗ്രാഫിക്സ് (WebGL) താൽക്കാലികമായി ലഭ്യമല്ല. 3D ലൈബ്രറി തുറക്കാൻ പ്രോജക്ട് ഫോൾഡറിലെ <b>run_library.bat</b> ഡബിൾ ക്ലിക്ക് ചെയ്യുക (അല്ലെങ്കിൽ ബ്രൗസർ സെറ്റിംഗ്സിൽ "Use graphics acceleration when available" ഓൺ ചെയ്യുക).');
    return false;
  }

  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
  renderer.outputEncoding = THREE.sRGBEncoding;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;

  // Controls
  if (THREE.OrbitControls) {
    controls = new THREE.OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.05;
    controls.minPolarAngle = 0.20; // Don't flip over head into roof
    controls.maxPolarAngle = Math.PI / 2 + 0.02; // Don't go below floor
    controls.minDistance = 0.4;
    controls.maxDistance = 22;
    controls.target.set(0.06, 1.32, 7.45); // Arrival initial target (settles to 0.10, 1.32, 7.45)
    
    window.applyCameraControlMode = function() {
      if (!controls) return;
      if (document.body.classList.contains('at-entrance')) {
        controls.enabled = false;
        return;
      }
      controls.enabled = true;
      controls.enableRotate = true; // Mouse rotation enabled so user can look around 360 degrees!
      controls.enableZoom = true;   // Smooth mouse zoom enabled!
      controls.enablePan = true;
      controls.dampingFactor = 0.08;
    };

    window.applyCameraControlMode();
    controls.update();
  }

  // Expose to window for debugging and extensions
  window.scene = scene;
  window.camera = camera;
  window.renderer = renderer;
  window.controls = controls;
  window.state = state;

  window.addEventListener('resize', onWindowResize);
  
  // Track pointerdown to distinguish between mouse rotation drag and clean floor click
  window.pointerDownPos = { x: 0, y: 0 };
  window.pointerDownTime = 0;
  let isPointerLooking = false;
  let pointerPrevX = 0;
  let pointerPrevY = 0;
  let pointerDragDist = 0;
  const camEuler = new THREE.Euler(0, 0, 0, 'YXZ');

  // 1. Mouse Wheel Walk: Walk smoothly down aisles in gaze direction
  renderer.domElement.addEventListener('wheel', (e) => {
    if (document.body.classList.contains('at-entrance')) return;
    if (state.isOverviewMode) return;
    e.preventDefault();

    const forward = new THREE.Vector3();
    camera.getWorldDirection(forward);
    forward.y = 0;
    if (forward.lengthSq() < 0.001) forward.set(0, 0, -1);
    forward.normalize();

    // Scroll UP (deltaY < 0) = Step forward; Scroll DOWN (deltaY > 0) = Step backward
    const step = e.deltaY < 0 ? 0.38 : -0.38;
    const delta = forward.clone().multiplyScalar(step);

    const maxX = (state.roomArchitecture.wallDistance || 0.80) + 6.3;
    const maxZ = 6.8;
    const minZ = -((state.roomArchitecture.wallLength || 0.00) + 7.1);

    const newX = THREE.MathUtils.clamp(camera.position.x + delta.x, -maxX, maxX);
    const newZ = THREE.MathUtils.clamp(camera.position.z + delta.z, minZ, maxZ);

    const actualMoveX = newX - camera.position.x;
    const actualMoveZ = newZ - camera.position.z;

    camera.position.x = newX;
    camera.position.z = newZ;
    if (controls && controls.target) {
      controls.target.x += actualMoveX;
      controls.target.z += actualMoveZ;
    }
  }, { passive: false });

  // 2. First-Person Head Look: Mouse Drag turns head 360° from current position without swinging in circles
  renderer.domElement.addEventListener('pointerdown', (e) => {
    window.pointerDownPos = { x: e.clientX, y: e.clientY };
    window.pointerDownTime = Date.now();
    pointerDragDist = 0;

    if (!document.body.classList.contains('at-entrance') && !state.isOverviewMode && !state.isNavigating) {
      isPointerLooking = true;
      pointerPrevX = e.clientX;
      pointerPrevY = e.clientY;
      camEuler.setFromQuaternion(camera.quaternion);
    }
  });

  let lastHoverCheckMs = 0;
  window.addEventListener('pointermove', (e) => {
    if (!isPointerLooking) {
      // Lightweight throttled hover check on visible white shelf stickers to show text cursor
      const nowMs = performance.now();
      if (nowMs - lastHoverCheckMs < 65) return;
      lastHoverCheckMs = nowMs;
      if (renderer && renderer.domElement && camera && raycaster && state.shelfLabelMeshList && state.shelfLabelMeshList.length > 0 && !document.body.classList.contains('at-entrance') && !state.isOverviewMode) {
        if (e.target === renderer.domElement) {
          const rect = renderer.domElement.getBoundingClientRect();
          mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
          mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
          raycaster.setFromCamera(mouse, camera);
          const hits = raycaster.intersectObjects(state.shelfLabelMeshList, false);
          const hoveredVisible = hits.some(h => {
            const sName = h.object.userData && h.object.userData.shelfName;
            const s = sName ? state.shelfMap[sName] : null;
            return s && !s.hidden;
          });
          renderer.domElement.style.cursor = hoveredVisible ? 'text' : 'grab';
        }
      }
      return;
    }
    const dx = e.clientX - pointerPrevX;
    const dy = e.clientY - pointerPrevY;
    pointerPrevX = e.clientX;
    pointerPrevY = e.clientY;
    pointerDragDist += Math.hypot(dx, dy);

    if (pointerDragDist > 3) {
      // Pause OrbitControls so it doesn't swing the camera around the room center!
      if (controls && controls.enabled) {
        controls.enabled = false;
      }

      camEuler.y -= dx * 0.0032; // Yaw: Look left / right
      camEuler.x -= dy * 0.0026; // Pitch: Look up / down
      camEuler.x = Math.max(-Math.PI * 0.36, Math.min(Math.PI * 0.36, camEuler.x));

      camera.quaternion.setFromEuler(camEuler);

      // Keep OrbitControls target aligned directly in front of gaze direction
      const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
      if (controls && controls.target) {
        controls.target.copy(camera.position).addScaledVector(forward, 2.0);
      }
    }
  });

  const stopPointerLook = () => {
    if (isPointerLooking) {
      isPointerLooking = false;
      if (controls && !document.body.classList.contains('at-entrance') && !state.isNavigating) {
        const forward = new THREE.Vector3();
        camera.getWorldDirection(forward);
        controls.target.copy(camera.position).addScaledVector(forward, 2.0);
        controls.enabled = true;
      }
    }
  };

  window.addEventListener('pointerup', stopPointerLook);
  window.addEventListener('pointercancel', stopPointerLook);

  renderer.domElement.addEventListener('click', onCanvasClick);
  return true;
}

function createArchitecturalCeiling() {
  const ceilingGroup = new THREE.Group();
  ceilingGroup.name = 'CeilingGroup';

  // Base acoustic architectural ceiling slab forming recessed cavity above wooden beams
  const ceilingGeo = new THREE.BoxGeometry(13.8, 0.06, 15.4);
  const ceilingMat = new THREE.MeshStandardMaterial({
    color: 0x181c26, // Deep architectural matte slab
    roughness: 0.88,
    metalness: 0.05,
    side: THREE.DoubleSide
  });
  ceilingMat.userData.origColorHex = ceilingMat.color.getHex();
  ceilingMat.userData.origRoughness = ceilingMat.roughness;
  ceilingMat.userData.origMetalness = ceilingMat.metalness;
  const ceilingMesh = new THREE.Mesh(ceilingGeo, ceilingMat);
  ceilingMesh.position.set(0, 2.70, 0); // bottom face at 2.67m
  ceilingMesh.receiveShadow = true;
  ceilingGroup.add(ceilingMesh);

  // Modern coffered acoustic beams (Teak wood finish matching shelves)
  const beamMat = new THREE.MeshStandardMaterial({
    color: 0x2b1e16, // Rich dark teak wood
    roughness: 0.35,
    metalness: 0.1
  });
  beamMat.userData.origColorHex = beamMat.color.getHex();
  beamMat.userData.origRoughness = beamMat.roughness;
  beamMat.userData.origMetalness = beamMat.metalness;

  state.materialTargets.ceilingSlab = ceilingMat;
  state.materialTargets.ceilingBeams = beamMat;

  // 6 Longitudinal beams running along Z — framing Left Aisle (-3.8), Center Aisle (0), Right Aisle (+3.8)
  // Notice: NO beam at X = 0 so center downlights & LED coffers sit inside open bays, never under wood!
  [-5.0, -2.6, -1.2, 1.2, 2.6, 5.0].forEach(x => {
    const beamGeo = new THREE.BoxGeometry(0.14, 0.06, 14.8);
    const beam = new THREE.Mesh(beamGeo, beamMat);
    beam.position.set(x, 2.640, 0); // top 2.67m flush with slab, bottom 2.61m
    beam.castShadow = true;
    ceilingGroup.add(beam);
  });

  // 6 Transverse cross beams running along X (creating 5 clean Z bays centered at -4.8, -2.4, 0, 2.4, 4.8)
  [-6.0, -3.6, -1.2, 1.2, 3.6, 6.0].forEach(z => {
    const beamGeo = new THREE.BoxGeometry(13.4, 0.06, 0.14);
    const beam = new THREE.Mesh(beamGeo, beamMat);
    beam.position.set(0, 2.640, z);
    beam.castShadow = true;
    ceilingGroup.add(beam);
  });

  // Lights placed STRICTLY inside each open coffer square (zero intersection with wood beams!)
  const ledGlowMat = new THREE.MeshBasicMaterial({ color: 0xfffaed });
  ledGlowMat.userData.origColorHex = ledGlowMat.color.getHex();
  const bezelMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.3, metalness: 0.7 });
  bezelMat.userData.origColorHex = bezelMat.color.getHex();
  bezelMat.userData.origRoughness = bezelMat.roughness;
  bezelMat.userData.origMetalness = bezelMat.metalness;
  const lensMat = new THREE.MeshBasicMaterial({ color: 0xfff6dd });
  lensMat.userData.origColorHex = lensMat.color.getHex();

  state.materialTargets.ceilingLed = ledGlowMat;
  state.materialTargets.ceilingBezels = bezelMat;
  state.materialTargets.ceilingBulbs = lensMat;

  const aisleXCenters = [-3.8, 0.0, 3.8];
  const bayZCenters = [-4.8, -2.4, 0.0, 2.4, 4.8];

  aisleXCenters.forEach(cx => {
    bayZCenters.forEach(cz => {
      // Recessed warm LED cove strips staying strictly inside the 2.26m x 2.26m open square coffer
      const leftStrip = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.012, 1.72), ledGlowMat);
      leftStrip.position.set(cx - 0.78, 2.664, cz);
      ceilingGroup.add(leftStrip);

      const rightStrip = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.012, 1.72), ledGlowMat);
      rightStrip.position.set(cx + 0.78, 2.664, cz);
      ceilingGroup.add(rightStrip);

      // Circular downlight centered dead-middle inside this open coffer square
      const bezel = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.018, 20), bezelMat);
      bezel.position.set(cx, 2.661, cz);
      ceilingGroup.add(bezel);

      const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.095, 0.020, 20), lensMat);
      lens.position.set(cx, 2.659, cz);
      ceilingGroup.add(lens);
    });
  });

  scene.add(ceilingGroup);
  state.ceilingGroup = ceilingGroup;
  state.roomArchitecture.ceiling = ceilingMesh;
}

function setupLighting() {
  // Realistic warm sky-to-wood bounce hemisphere lighting for natural shelf depth
  const hemiLight = new THREE.HemisphereLight(0xfff4e2, 0x2b2118, 0.72);
  hemiLight.position.set(0, 6, 0);
  scene.add(hemiLight);

  // Subtle warm ambient fill (low enough to preserve crisp shelf & book shadows)
  ambientLight = new THREE.AmbientLight(0xfff3e0, 0.30);
  scene.add(ambientLight);

  // Main warm architectural directional light with wide soft PCF shadows
  dirLight = new THREE.DirectionalLight(0xfff6e5, 1.18);
  dirLight.position.set(4, 8, 3);
  dirLight.castShadow = true;
  dirLight.shadow.mapSize.width = 2048;
  dirLight.shadow.mapSize.height = 2048;
  dirLight.shadow.camera.near = 0.5;
  dirLight.shadow.camera.far = 35;
  dirLight.shadow.camera.left = -16;
  dirLight.shadow.camera.right = 16;
  dirLight.shadow.camera.top = 14;
  dirLight.shadow.camera.bottom = -14;
  dirLight.shadow.bias = -0.0004;
  scene.add(dirLight);

  // Central corridor lighting fixtures along the ceiling
  aisleLights = [];
  const zPositions = [5.2, 2.6, 0.0, -2.6, -5.2];
  zPositions.forEach(z => {
    const pLight = new THREE.PointLight(0xfff1dc, 0.9, 11);
    pLight.position.set(0, 2.45, z);
    pLight.userData.origColorHex = 0xfff1dc;
    pLight.userData.origIntensity = 0.9;
    scene.add(pLight);
    aisleLights.push(pLight);
  });

  // Left aisle downlights
  [-4.0, 0.0, 4.0].forEach(z => {
    const pLight = new THREE.PointLight(0xffeed8, 0.7, 7);
    pLight.position.set(-3.8, 2.45, z);
    pLight.userData.origColorHex = 0xffeed8;
    pLight.userData.origIntensity = 0.7;
    scene.add(pLight);
    aisleLights.push(pLight);
  });

  // Right aisle downlights
  [-4.0, 0.0, 4.0].forEach(z => {
    const pLight = new THREE.PointLight(0xffeed8, 0.7, 7);
    pLight.position.set(3.8, 2.45, z);
    pLight.userData.origColorHex = 0xffeed8;
    pLight.userData.origIntensity = 0.7;
    scene.add(pLight);
    aisleLights.push(pLight);
  });

  // Exterior entrance architectural warm lighting (broad soft wash so no dark ring border appears at top)
  const entranceSpot = new THREE.SpotLight(0xfffaea, 2.8, 22, Math.PI * 0.48, 0.92, 1.0);
  entranceSpot.position.set(0.1, 3.2, 11.5);
  entranceSpot.target.position.set(0.1, 1.35, 7.41);
  scene.add(entranceSpot);
  scene.add(entranceSpot.target);

  const entranceFill = new THREE.PointLight(0xfff5e6, 1.45, 14);
  entranceFill.position.set(0.2, 1.6, 9.8);
  scene.add(entranceFill);

  // Memorial Plaque accent spotlight
  const plaqueSpot = new THREE.SpotLight(0xfff6e8, 2.4, 8, Math.PI / 3.5, 0.4, 1.0);
  plaqueSpot.position.set(1.68, 2.65, 8.8);
  plaqueSpot.target.position.set(1.68, 1.35, 7.52);
  scene.add(plaqueSpot);
  scene.add(plaqueSpot.target);
}

function onWindowResize() {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
}

// ==========================================================================
// Data Loading: Categories, Shelves Layout, Books
// ==========================================================================
async function loadLayoutAndBooks() {
  try {
    let layoutData;
    try {
      const layoutRes = await fetch('/api/layout');
      if (layoutRes.ok) layoutData = await layoutRes.json();
    } catch (e) { /* ignored */ }

    if (!layoutData || !layoutData.categories) {
      const localRes = await fetch('library_layout.json');
      layoutData = await localRes.json();
    }

    state.categories = layoutData.categories || [];
    state.shelves = layoutData.shelves || [];

    // Index shelves
    layoutData.shelves.forEach(s => {
      state.shelfMap[s.name] = s;
    });

    setupShelfInteractionBoxes();
    rebuild3DCategorySigns();
    renderCategoryPills();
    populateCategorySelect();
    populateAssignRowSelect();
    renderShelvesTable();

    // Load Books from backend API or fallback to books.json / localStorage
    let loadedBooks = [];
    try {
      const booksRes = await fetch('/api/books');
      if (booksRes.ok) {
        loadedBooks = await booksRes.json();
      }
    } catch (e) {
      console.warn('Backend API unavailable, loading books.json directly');
      const localRes = await fetch('books.json');
      loadedBooks = await localRes.json();
    }

    state.books = loadedBooks || [];
    updateTotalBooksBadge();
  } catch (err) {
    console.error('Failed to load library layout or books:', err);
  }
}

// ==========================================================================
// Entrance Door (5plank_door_light_oak.glb) & Gate Transition
// ==========================================================================
function createDoorFramingPanels(heightY = state.roomArchitecture.wallHeight || 2.68) {
  ['DoorHeaderPanel', 'DoorSidePanelLeft', 'DoorSidePanelRight', 'ExteriorFacadeUpperBand', 'ExteriorFacadeLowerSeal'].forEach(name => {
    const existing = scene.getObjectByName(name);
    if (existing) {
      scene.remove(existing);
      if (existing.geometry) existing.geometry.dispose();
      if (existing.material && existing.userData && existing.userData.ownsMat) existing.material.dispose();
    }
  });

  // Reuse front wall material so door framing & exterior facade blend seamlessly (zero mismatched borders)
  const frontWallMat = state.roomArchitecture.frontLeftWall && state.roomArchitecture.frontLeftWall.material;
  let wallMat = frontWallMat;
  let ownsMat = false;
  if (!wallMat) {
    ownsMat = true;
    wallMat = new THREE.MeshStandardMaterial({
      color: 0x9aa7b8,
      roughness: 0.85,
      metalness: 0.02
    });
    wallMat.userData.origMap = null;
    wallMat.userData.origColorHex = 0x9aa7b8;
    wallMat.userData.origRoughness = 0.85;
    wallMat.userData.origMetalness = 0.02;
  }
  state.materialTargets.doorWallMat = wallMat;

  // Flush depth 0.1596m centered at Z=7.41 (front 7.4898m) seals doorway without gaps or z-fighting against Mesh_522/523
  const scaledTopY = 2.64 * ((heightY || 2.68) / 2.68);
  const headerHeight = Math.max(0.31, scaledTopY - 2.33);
  const headerCenterY = 2.33 + headerHeight / 2;
  const headerMesh = new THREE.Mesh(new THREE.BoxGeometry(1.51, headerHeight, 0.1596), wallMat);
  headerMesh.name = 'DoorHeaderPanel';
  headerMesh.userData.ownsMat = ownsMat;
  headerMesh.position.set(0, headerCenterY, 7.41);
  headerMesh.receiveShadow = true;
  scene.add(headerMesh);

  const leftSideMesh = new THREE.Mesh(new THREE.BoxGeometry(0.240, scaledTopY, 0.1596), wallMat);
  leftSideMesh.name = 'DoorSidePanelLeft';
  leftSideMesh.position.set(-0.635, scaledTopY / 2, 7.41);
  leftSideMesh.receiveShadow = true;
  scene.add(leftSideMesh);

  const rightSideMesh = new THREE.Mesh(new THREE.BoxGeometry(0.240, scaledTopY, 0.1596), wallMat);
  rightSideMesh.name = 'DoorSidePanelRight';
  rightSideMesh.position.set(0.635, scaledTopY / 2, 7.41);
  rightSideMesh.receiveShadow = true;
  scene.add(rightSideMesh);

  // Exterior seamless facade bands above scaled wall top (Y>=scaledTopY) and below floor threshold (Y<=0)
  const upperBand = new THREE.Mesh(new THREE.BoxGeometry(20.0, 2.2, 0.160), wallMat);
  upperBand.name = 'ExteriorFacadeUpperBand';
  upperBand.position.set(0, scaledTopY + 1.10, 7.41);
  upperBand.receiveShadow = true;
  scene.add(upperBand);

  const lowerSeal = new THREE.Mesh(new THREE.BoxGeometry(20.0, 0.8, 0.160), wallMat);
  lowerSeal.name = 'ExteriorFacadeLowerSeal';
  lowerSeal.position.set(0, -0.4005, 7.41);
  lowerSeal.receiveShadow = true;
  scene.add(lowerSeal);

  if (window.applyMaterialStudioPart && typeof studioState !== 'undefined' && typeof isPartDefault === 'function' && !isPartDefault(studioState.walls)) {
    window.applyMaterialStudioPart('walls');
  }
}

function updateDoorButtonUI() {
  const btn = document.getElementById('entrance-cam-btn');
  const drawerStatus = document.getElementById('drawer-door-status');
  const label = !isDoorOpen ? (window.t ? window.t('door_open') : 'തുറക്കുക') : (window.t ? window.t('door_close') : 'അടയ്ക്കുക');
  if (drawerStatus) drawerStatus.textContent = label;
  if (!btn) return;
  if (!isDoorOpen) {
    btn.innerHTML = `<i data-lucide="door-open"></i><span>${label} (Open)</span>`;
    btn.title = "വാതിൽ തുറന്ന് ഉള്ളിലേക്ക് പ്രവേശിക്കുക";
  } else {
    btn.innerHTML = `<i data-lucide="door-closed"></i><span>${label} (Close)</span>`;
    btn.title = "വാതിൽ അടച്ച് പുറത്തേക്ക് ഇറങ്ങുക";
  }
  if (window.lucide && window.lucide.createIcons) {
    try { lucide.createIcons(); } catch (e) { /* ignored */ }
  }
}

function loadDoorModel() {
  if (!THREE.GLTFLoader) return;

  // Create architectural side & header panels to perfectly seal opening with slim tall door
  createDoorFramingPanels();

  const loader = new THREE.GLTFLoader();
  loader.load(
    'door.glb',
    (gltf) => {
      doorModel = gltf.scene;
      doorModel.name = 'EntranceDoorAssembly';

      doorModel.traverse((child) => {
        if (child.name === 'Door_Hinge_Pivot') {
          doorHingePivot = child;
        }
        if (child.name === 'Door_Handle_Pivot') {
          doorHandlePivot = child;
        }
        if (child.isMesh) {
          child.castShadow = true;
          child.receiveShadow = true;
          if (child.material) {
            // Check if metal hardware (handles, rosettes, hinges, latch)
            const isMetal = child.name.includes('Handle') || child.name.includes('Hinge') ||
              child.name.includes('Latch') || (child.material.name && (child.material.name.includes('Metal') || child.material.name.includes('Hardware') || child.material.name.includes('Steel')));
            if (isMetal) {
              child.material.metalness = 0.95;
              child.material.roughness = 0.18;
              if (child.material.color) {
                child.material.color.set('#24262b'); // Premium brushed architectural graphite steel
              }
            } else {
              // Rich natural golden oak wood finishing
              child.material.roughness = 0.30;
              child.material.metalness = 0.04;
              if (child.material.map) {
                child.material.map.encoding = THREE.sRGBEncoding;
              }
              if (child.material.color) {
                child.material.color.set('#dfc299'); // Natural golden honey oak warm wood tone
              }
            }
          }
        }
      });

      // User requested:
      // "വാതിലിന് നല്ല തടിയുണ്ട്, തടിയുള്ള വാതിലല്ല എനിക്ക് വേണ്ടേ. എനിക്ക് ഞാൻ ആദ്യം തന്ന പോലത്തെ മോഡലിൻ്റെ മതി, പക്ഷേ കുറച്ച് നീളം വേണം എനിക്ക് വാതിലിന്"
      // Natural casing width is 0.962m, height is 2.111m, depth is 0.120m.
      // scaleX: 1.10 -> width 1.058m (door leaf ~0.88m, natural single door proportion)
      // scaleY: 1.118 -> height 2.36m (tall, stately institutional door)
      // scaleZ: 0.85 -> slim depth (not bulky/thick)
      doorModel.scale.set(1.10, 1.118, 0.85);
      doorModel.position.set(0, 0.00, 7.426); // Keeps slim leaf while front casing sits 2.6mm proud of 7.490 facade

      scene.add(doorModel);
      updateDoorButtonUI();
      console.log('Entrance door fitted seamlessly into doorway with slim natural proportions and increased height!');
    },
    undefined,
    (err) => {
      console.warn('Could not load door.glb:', err);
    }
  );
}

function loadPlaqueModel() {
  if (!THREE.GLTFLoader) return;
  const loader = new THREE.GLTFLoader();
  loader.load(
    'plaque.glb',
    (gltf) => {
      plaqueModel = gltf.scene;
      plaqueModel.name = 'LibraryMemorialPlaque';

      plaqueModel.traverse((child) => {
        if (child.isMesh) {
          child.castShadow = true;
          child.receiveShadow = true;
          if (child.material) {
            child.material.roughness = 0.26;
            child.material.metalness = 0.08;
            if (child.material.map) {
              child.material.map.encoding = THREE.sRGBEncoding;
            }
          }
        }
      });

      // Mount to the right of the entrance door on the front wall
      // Door casing ends at X = +0.835, front wall surface is at Z = 7.490
      const scale = 0.54;
      plaqueModel.scale.set(scale, scale, scale);
      plaqueModel.position.set(1.72, 1.35, 7.525);

      scene.add(plaqueModel);
      console.log('CH Memorial Library Plaque mounted successfully on the entrance wall!');
    },
    undefined,
    (err) => {
      console.warn('Could not load plaque.glb:', err);
    }
  );
}

function playEntranceArrivalAnimation() {
  if (!camera || !controls) return;
  const overlay = document.getElementById('entrance-gate-overlay');
  state.isEntranceAnimating = true;

  if (overlay) {
    overlay.classList.remove('hero-revealed');
    setTimeout(() => {
      if (document.body.classList.contains('at-entrance') && !state.isInspectingPlaque && !isDoorOpen) {
        overlay.classList.add('hero-revealed');
      }
    }, 380);
  }

  gsap.to(camera, {
    fov: 41,
    duration: 1.65,
    ease: 'power3.out',
    onUpdate: () => camera.updateProjectionMatrix()
  });
  gsap.to(camera.position, {
    x: -0.68,
    y: 1.32,
    z: 10.12,
    duration: 1.65,
    ease: 'power3.out',
    onUpdate: () => controls.update(),
    onComplete: () => {
      state.isEntranceAnimating = false;
    }
  });
  gsap.to(controls.target, {
    x: 0.10,
    y: 1.32,
    z: 7.45,
    duration: 1.65,
    ease: 'power3.out',
    onUpdate: () => controls.update()
  });
}

function zoomToPlaque() {
  if (!camera || !controls || isDoorOpen || state.isDoorAnimating) return;
  state.isInspectingPlaque = true;
  state.isEntranceAnimating = true;
  sfx.playClick();

  const overlay = document.getElementById('entrance-gate-overlay');
  const hero = document.querySelector('#entrance-gate-overlay .entrance-hero');
  const backHint = document.getElementById('plaque-back-hint');
  if (overlay) overlay.classList.add('plaque-inspecting');
  if (hero) hero.classList.add('plaque-hidden');
  if (backHint) backHint.style.display = 'inline-flex';

  gsap.killTweensOf(camera);
  gsap.killTweensOf(camera.position);
  gsap.killTweensOf(controls.target);

  gsap.to(camera, {
    fov: 42,
    duration: 1.05,
    ease: 'power2.inOut',
    onUpdate: () => camera.updateProjectionMatrix()
  });
  gsap.to(camera.position, {
    x: 1.72,
    y: 1.35,
    z: 9.90,
    duration: 1.05,
    ease: 'power2.inOut',
    onUpdate: () => controls.update(),
    onComplete: () => {
      state.isEntranceAnimating = false;
    }
  });
  gsap.to(controls.target, {
    x: 1.72,
    y: 1.35,
    z: 7.525,
    duration: 1.05,
    ease: 'power2.inOut',
    onUpdate: () => controls.update()
  });
}

function zoomOutFromPlaque() {
  if (!camera || !controls || isDoorOpen || state.isDoorAnimating) return;
  state.isInspectingPlaque = false;
  state.isEntranceAnimating = true;
  sfx.playClick();

  const overlay = document.getElementById('entrance-gate-overlay');
  const hero = document.querySelector('#entrance-gate-overlay .entrance-hero');
  const backHint = document.getElementById('plaque-back-hint');
  if (overlay) overlay.classList.remove('plaque-inspecting');
  if (hero) hero.classList.remove('plaque-hidden');
  if (backHint) backHint.style.display = 'none';

  gsap.killTweensOf(camera);
  gsap.killTweensOf(camera.position);
  gsap.killTweensOf(controls.target);

  gsap.to(camera, {
    fov: 41,
    duration: 1.05,
    ease: 'power2.inOut',
    onUpdate: () => camera.updateProjectionMatrix()
  });
  gsap.to(camera.position, {
    x: -0.68,
    y: 1.32,
    z: 10.12,
    duration: 1.05,
    ease: 'power2.inOut',
    onUpdate: () => controls.update(),
    onComplete: () => {
      state.isEntranceAnimating = false;
    }
  });
  gsap.to(controls.target, {
    x: 0.10,
    y: 1.32,
    z: 7.45,
    duration: 1.05,
    ease: 'power2.inOut',
    onUpdate: () => controls.update()
  });
}

function handleEntrancePointerClick(clientX, clientY) {
  if (!document.body.classList.contains('at-entrance') || isDoorOpen || state.isDoorAnimating) return;

  if (plaqueModel && raycaster && camera && mouse) {
    mouse.x = (clientX / window.innerWidth) * 2 - 1;
    mouse.y = -(clientY / window.innerHeight) * 2 + 1;
    raycaster.setFromCamera(mouse, camera);
    const hits = raycaster.intersectObjects(plaqueModel.children, true);
    if (hits.length > 0) {
      if (state.isInspectingPlaque) zoomOutFromPlaque();
      else zoomToPlaque();
      return;
    }
  }

  if (state.isInspectingPlaque) {
    zoomOutFromPlaque();
    return;
  }

  openDoorAndEnter();
}

function openDoorAndEnter(callback) {
  if (state.isDoorAnimating) return;
  state.isDoorAnimating = true;
  state.isInspectingPlaque = false;
  state.isEntranceAnimating = false;
  isDoorOpen = true;
  state.isOverviewMode = false;
  updateDoorButtonUI();

  const overlay = document.getElementById('entrance-gate-overlay');
  const hero = document.querySelector('#entrance-gate-overlay .entrance-hero');
  const backHint = document.getElementById('plaque-back-hint');
  if (overlay) overlay.classList.remove('plaque-inspecting');
  if (hero) hero.classList.remove('plaque-hidden');
  if (backHint) backHint.style.display = 'none';
  if (overlay) overlay.classList.add('hidden');

  controls.enabled = false;
  gsap.killTweensOf(camera);
  gsap.killTweensOf(camera.position);
  gsap.killTweensOf(controls.target);

  const tl = gsap.timeline({
    onComplete: () => {
      state.isDoorAnimating = false;
      document.body.classList.remove('at-entrance');
      if (window.applyCameraControlMode) window.applyCameraControlMode();
      else controls.enabled = true;
      updateDoorButtonUI();
      const walkNav = document.getElementById('walk-nav-pad');
      if (walkNav) walkNav.style.display = 'flex';
      if (callback) callback();
    }
  });

  // Step 1: Straighten centered facing the FULL entrance door (top-to-bottom within borderless facade [0.004..2.626]) without zooming in
  tl.to(camera, {
    fov: 45.2,
    duration: 0.72,
    ease: 'power2.inOut',
    onUpdate: () => camera.updateProjectionMatrix()
  }, 0);

  tl.to(camera.position, {
    x: 0,
    y: 1.315,
    z: 10.64,
    duration: 0.72,
    ease: 'power2.inOut',
    onUpdate: () => controls.update()
  }, 0);

  tl.to(controls.target, {
    x: 0,
    y: 1.315,
    z: 7.45,
    duration: 0.72,
    ease: 'power2.inOut',
    onUpdate: () => controls.update()
  }, 0);

  // Step 2: Depress door handle lever & play mechanical latch click sound once centered
  tl.call(() => sfx.playDoorLatch(), null, 0.64);
  if (doorHandlePivot) {
    tl.to(doorHandlePivot.rotation, {
      z: -0.42, // handle rotates downward
      duration: 0.28,
      ease: 'power1.inOut'
    }, 0.64);
  }

  // Step 3: Full door swings open smoothly in complete view
  tl.call(() => sfx.playDoorCreak(), null, 0.84);
  if (doorHingePivot) {
    tl.to(doorHingePivot.rotation, {
      y: -Math.PI * 0.48, // Swing 86 degrees inward
      duration: 1.55,
      ease: 'power2.inOut'
    }, 0.84);
  }

  // Step 4: Handle springs back up cleanly
  if (doorHandlePivot) {
    tl.to(doorHandlePivot.rotation, {
      z: 0,
      duration: 0.25,
      ease: 'back.out(2)'
    }, 1.22);
  }

  // Step 5: Camera widens FOV smoothly and glides straight through the open door inside
  tl.to(camera, {
    fov: 50,
    duration: 1.85,
    ease: 'power2.inOut',
    onUpdate: () => camera.updateProjectionMatrix()
  }, 1.18);

  tl.to(camera.position, {
    x: 0,
    y: 1.55,
    z: 6.0,
    duration: 1.95,
    ease: 'power2.inOut',
    onUpdate: () => controls.update()
  }, 1.18);

  tl.to(controls.target, {
    x: 0,
    y: 1.25,
    z: 0,
    duration: 1.85,
    ease: 'power2.out',
    onUpdate: () => controls.update()
  }, 1.18);

  // Reveal top header bar ONLY once camera steps inside the doorway
  tl.call(() => document.body.classList.remove('at-entrance'), null, 2.52);
}

function closeDoorAndExit(callback) {
  if (state.isDoorAnimating) return;
  state.isDoorAnimating = true;
  state.isInspectingPlaque = false;
  state.isEntranceAnimating = false;
  isDoorOpen = false;
  updateDoorButtonUI();

  controls.enabled = false;
  gsap.killTweensOf(camera);
  gsap.killTweensOf(camera.position);
  gsap.killTweensOf(controls.target);

  const tl = gsap.timeline({
    onComplete: () => {
      state.isDoorAnimating = false;
      document.body.classList.add('at-entrance');
      controls.enabled = false; // Freeze orbit controls at entrance
      state.isOverviewMode = false;
      updateDoorButtonUI();
      const walkNav = document.getElementById('walk-nav-pad');
      if (walkNav) walkNav.style.display = 'none';
      const overlay = document.getElementById('entrance-gate-overlay');
      const hero = document.querySelector('#entrance-gate-overlay .entrance-hero');
      const backHint = document.getElementById('plaque-back-hint');
      if (hero) hero.classList.remove('plaque-hidden');
      if (backHint) backHint.style.display = 'none';
      if (overlay) {
        overlay.classList.remove('plaque-inspecting');
        overlay.classList.remove('hero-revealed');
        overlay.classList.remove('hidden');
        setTimeout(() => {
          if (document.body.classList.contains('at-entrance') && !state.isInspectingPlaque && !isDoorOpen) {
            overlay.classList.add('hero-revealed');
          }
        }, 120);
      }
      if (callback) callback();
    }
  });

  // Step 1: Camera glides back outside to borderless angled entrance view
  tl.to(camera, {
    fov: 41,
    duration: 1.8,
    ease: 'power2.inOut',
    onUpdate: () => camera.updateProjectionMatrix()
  }, 0);

  tl.to(camera.position, {
    x: -0.68,
    y: 1.32,
    z: 10.12,
    duration: 1.8,
    ease: 'power2.inOut',
    onUpdate: () => controls.update()
  }, 0);

  tl.to(controls.target, {
    x: 0.10,
    y: 1.32,
    z: 7.45,
    duration: 1.8,
    ease: 'power2.inOut',
    onUpdate: () => controls.update()
  }, 0);

  // Step 2: Handle presses down slightly as door swings shut
  if (doorHandlePivot) {
    tl.to(doorHandlePivot.rotation, {
      z: -0.32,
      duration: 0.25,
      ease: 'power1.inOut'
    }, 0.6);
  }

  // Step 3: Door swings closed
  if (doorHingePivot) {
    tl.to(doorHingePivot.rotation, {
      y: 0,
      duration: 1.4,
      ease: 'power2.in'
    }, 0.6);
  }

  // Step 4: Solid frame thud & latch snap sound when door seals, and handle springs shut!
  tl.call(() => sfx.playDoorClose(), null, 2.0);
  if (doorHandlePivot) {
    tl.to(doorHandlePivot.rotation, {
      z: 0,
      duration: 0.15,
      ease: 'power2.out'
    }, 2.0);
  }
}

// ==========================================================================
// Procedural Clean Default Floor Tile + Floor Studio Style Generators
// ==========================================================================
function createCleanDefaultFloorCanvas() {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#0a0d14';
  ctx.fillRect(0, 0, 1024, 1024);

  const tileSize = 512;
  const groutWidth = 2;
  const rand = (seed) => {
    const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
    return x - Math.floor(x);
  };

  for (let x = 0; x < 1024; x += tileSize) {
    for (let y = 0; y < 1024; y += tileSize) {
      const grad = ctx.createLinearGradient(x, y, x + tileSize, y + tileSize);
      grad.addColorStop(0, '#111824');
      grad.addColorStop(0.5, '#0e141f');
      grad.addColorStop(1, '#0b1019');
      ctx.fillStyle = grad;
      ctx.fillRect(x + groutWidth / 2, y + groutWidth / 2, tileSize - groutWidth, tileSize - groutWidth);

      for (let s = 0; s < 75; s++) {
        const seedBase = x * 13 + y * 29 + s * 7;
        const sx = x + 3 + rand(seedBase) * (tileSize - 6);
        const sy = y + 3 + rand(seedBase + 99) * (tileSize - 6);
        ctx.fillStyle = s % 2 === 0 ? 'rgba(255,255,255,0.04)' : 'rgba(56,189,248,0.022)';
        ctx.fillRect(sx, sy, 3, 2);
      }

      ctx.strokeStyle = 'rgba(255,255,255,0.04)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x + groutWidth / 2 + 1, y + groutWidth / 2 + 1, tileSize - groutWidth - 2, tileSize - groutWidth - 2);
    }
  }

  ctx.strokeStyle = '#05070c';
  ctx.lineWidth = groutWidth;
  for (let x = 0; x <= 1024; x += tileSize) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, 1024); ctx.stroke();
  }
  for (let y = 0; y <= 1024; y += tileSize) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(1024, y); ctx.stroke();
  }
  return canvas;
}

function createFloorTileTexture() {
  const canvas = createCleanDefaultFloorCanvas();
  state.materialTargets.origFloorCanvas = canvas;
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(6, 7);
  texture.encoding = THREE.sRGBEncoding;
  return texture;
}

function buildFloorStudioDesign(presetId, customImg = null) {
  const size = 512;
  const tileSize = 256;
  const groutWidth = 1.5;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  if (customImg) {
    ctx.fillStyle = '#0a0d14';
    ctx.fillRect(0, 0, size, size);
    for (let x = 0; x < size; x += tileSize) {
      for (let y = 0; y < size; y += tileSize) {
        ctx.drawImage(customImg, x + groutWidth / 2, y + groutWidth / 2, tileSize - groutWidth, tileSize - groutWidth);
        ctx.strokeStyle = 'rgba(255,255,255,0.08)';
        ctx.lineWidth = 1;
        ctx.strokeRect(x + groutWidth / 2, y + groutWidth / 2, tileSize - groutWidth, tileSize - groutWidth);
      }
    }
    return { canvas, bumpMap: null, roughness: 0.24, metalness: 0.28 };
  }

  if (presetId === 'default') {
    const clean = state.materialTargets.origFloorCanvas || createCleanDefaultFloorCanvas();
    ctx.drawImage(clean, 0, 0, size, size);
    return { canvas, bumpMap: null, roughness: 0.16, metalness: 0.36 };
  }

  const rand = (seed) => {
    const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
    return x - Math.floor(x);
  };

  const palettes = {
    marble_granite: { grout: '#070a10', c1: '#1f2937', c2: '#111827', vein: 'rgba(241,245,249,0.28)', vein2: 'rgba(253,230,138,0.18)', flecks: true, grip: false, r: 0.22, m: 0.30 },
    white_carrara: { grout: '#94a3b8', c1: '#f1f5f9', c2: '#e2e8f0', vein: 'rgba(71,85,105,0.28)', vein2: 'rgba(180,145,95,0.22)', flecks: false, grip: false, r: 0.18, m: 0.15 },
    warm_cream: { grout: '#8b7355', c1: '#e7dac6', c2: '#d5c1a3', vein: 'rgba(139,98,59,0.22)', vein2: 'rgba(255,255,255,0.25)', flecks: true, grip: false, r: 0.26, m: 0.12 },
    anti_slip: { grout: '#05070b', c1: '#18202f', c2: '#101622', vein: null, vein2: null, flecks: true, grip: true, r: 0.56, m: 0.18 }
  };
  const pal = palettes[presetId] || palettes.marble_granite;

  ctx.fillStyle = pal.grout;
  ctx.fillRect(0, 0, size, size);

  let bumpCanvas = null;
  let bCtx = null;
  if (pal.grip) {
    bumpCanvas = document.createElement('canvas');
    bumpCanvas.width = size;
    bumpCanvas.height = size;
    bCtx = bumpCanvas.getContext('2d');
    bCtx.fillStyle = '#303030';
    bCtx.fillRect(0, 0, size, size);
  }

  let slabIdx = 0;
  for (let x = 0; x < size; x += tileSize) {
    for (let y = 0; y < size; y += tileSize) {
      slabIdx++;
      const ix = x + groutWidth / 2;
      const iy = y + groutWidth / 2;
      const iw = tileSize - groutWidth;

      ctx.save();
      ctx.beginPath();
      ctx.rect(ix, iy, iw, iw);
      ctx.clip();

      const grad = ctx.createLinearGradient(ix, iy, ix + iw, iy + iw);
      grad.addColorStop(0, pal.c1);
      grad.addColorStop(1, pal.c2);
      ctx.fillStyle = grad;
      ctx.fillRect(ix, iy, iw, iw);
      if (bCtx) { bCtx.fillStyle = '#888888'; bCtx.fillRect(ix, iy, iw, iw); }

      if (pal.vein) {
        for (let v = 0; v < 4; v++) {
          const sx = ix + rand(slabIdx * 31 + v) * iw;
          const sy = iy + rand(slabIdx * 47 + v) * iw * 0.4;
          const ex = ix + rand(slabIdx * 59 + v) * iw;
          const ey = iy + iw * (0.55 + rand(slabIdx * 67 + v) * 0.45);
          ctx.strokeStyle = v === 1 ? pal.vein2 : pal.vein;
          ctx.lineWidth = 2.6 - v * 0.4;
          ctx.beginPath();
          ctx.moveTo(sx, sy);
          ctx.bezierCurveTo(ix + rand(slabIdx * 71 + v) * iw, iy + rand(slabIdx * 83 + v) * iw, ix + rand(slabIdx * 97 + v) * iw, iy + rand(slabIdx * 103 + v) * iw, ex, ey);
          ctx.stroke();
        }
      }

      if (pal.flecks) {
        for (let g = 0; g < 220; g++) {
          const gx = ix + rand(slabIdx * 401 + g) * iw;
          const gy = iy + rand(slabIdx * 503 + g) * iw;
          ctx.fillStyle = g % 3 === 0 ? 'rgba(255,255,255,0.16)' : (g % 3 === 1 ? 'rgba(212,175,55,0.10)' : 'rgba(0,0,0,0.22)');
          ctx.fillRect(gx, gy, 2, 2);
        }
      }

      if (pal.grip) {
        for (let gx = ix + 10; gx < ix + iw - 10; gx += 12) {
          for (let gy = iy + 10; gy < iy + iw - 10; gy += 12) {
            ctx.fillStyle = 'rgba(255,255,255,0.06)';
            ctx.fillRect(gx, gy, 2.5, 2.5);
            if (bCtx) { bCtx.fillStyle = '#ebebeb'; bCtx.fillRect(gx, gy, 3, 3); }
          }
        }
      }

      ctx.strokeStyle = 'rgba(255,255,255,0.12)';
      ctx.lineWidth = 1;
      ctx.strokeRect(ix + 0.5, iy + 0.5, iw - 1, iw - 1);
      ctx.restore();
    }
  }

  let bumpTex = null;
  if (bumpCanvas) {
    bumpTex = new THREE.CanvasTexture(bumpCanvas);
    bumpTex.wrapS = THREE.RepeatWrapping;
    bumpTex.wrapT = THREE.RepeatWrapping;
    bumpTex.repeat.set(6, 7);
  }
  return { canvas, bumpMap: bumpTex, roughness: pal.r, metalness: pal.m };
}

// ==========================================================================
// Load 3D Library Room Model (.GLB)
// ==========================================================================
function loadLibraryModel() {
  const loader = new THREE.GLTFLoader();
  const progressBar = document.getElementById('progress-bar');
  const loadingStatus = document.getElementById('loading-status');
  const loadingScreen = document.getElementById('loading-screen');

  const hideLoading = () => {
    if (loadingScreen && !loadingScreen.classList.contains('hidden')) {
      loadingScreen.classList.add('hidden');
    }
  };

  // Warning if loading takes unusually long
  let slowWarningTimer = setTimeout(() => {
    if (!state.modelLoaded && loadingStatus) {
      loadingStatus.innerHTML = 'ലൈബ്രറി 3D മോഡൽ ലോഡ് ചെയ്യാൻ അല്പം സമയം എടുക്കുന്നു... ദയവായി കാത്തിരിക്കുക...';
    }
  }, 8000);

  loader.load(
    'library.glb?v=2.2',
    (gltf) => {
      clearTimeout(slowWarningTimer);
      try {
        const model = gltf.scene;
        let standardShelfWoodMat = null;
        let standardShelfDarkSlotMat = null;
        let standardShelfLabelMat = null;
        let standardShelfSteelMat = null;

        const wallMatsSet = new Set();
        const woodMatsSet = new Set();
        const steelMatsSet = new Set();

        // Pass 1: Catalog ALL shelf wood, steel, slot, and wall materials cleanly
        model.traverse((child) => {
          if (child.isMesh && child.material) {
            const mats = Array.isArray(child.material) ? child.material : [child.material];
            mats.forEach((m) => {
              if (!m || !m.name) return;
              if (m.name.includes('Teak_Wood_Mat.006')) standardShelfWoodMat = m;
              if (m.name.includes('Adjustment_Slot_Dark_Mat.001')) standardShelfDarkSlotMat = m;
              if (m.name.includes('White_Category_Label_Mat.003')) standardShelfLabelMat = m;
              if (m.name.includes('Grey_Powder_Steel_Mat.006')) standardShelfSteelMat = m;
              if (m.name.includes('Teak_Wood')) woodMatsSet.add(m);
              if (m.name.includes('Grey_Powder_Steel') || m.name.includes('Adjustment_Slot')) steelMatsSet.add(m);
            });
          }
        });

        // Pre-clone standard materials once for efficiency (Teak wood, Dark slot, Steel)
        if (standardShelfWoodMat) {
          standardShelfWoodMat.roughness = 0.22;
          standardShelfWoodMat.metalness = 0.12;
          woodMatsSet.add(standardShelfWoodMat);
        }
        woodMatsSet.forEach(m => {
          m.userData.origMap = m.map || null;
          m.userData.origColorHex = m.color.getHex();
          m.userData.origRoughness = m.roughness;
          m.userData.origMetalness = m.metalness;
        });
        state.materialTargets.wood = Array.from(woodMatsSet);

        if (standardShelfSteelMat) steelMatsSet.add(standardShelfSteelMat);
        if (standardShelfDarkSlotMat) steelMatsSet.add(standardShelfDarkSlotMat);
        steelMatsSet.forEach(m => {
          m.userData.origMap = m.map || null;
          m.userData.origColorHex = m.color.getHex();
          m.userData.origRoughness = m.roughness;
          m.userData.origMetalness = m.metalness;
          m.userData.isDarkSlot = m.name && m.name.includes('Adjustment_Slot');
        });
        state.materialTargets.steel = Array.from(steelMatsSet);

        state.shelfMeshMap = {};
        state.shelfLabelMeshMap = {};
        state.shelfLabelMeshList = [];

        // Pass 2: Traverse to apply materials, shadows, floor grips, wall targets, and split Front/Back label plates
        model.traverse((child) => {
          if (child.isMesh) {
            child.castShadow = true;
            child.receiveShadow = true;

            // Room Floor (Mesh_518): Clean default dark vitrified tile (customizable inside Studio -> Tiles)
            if (child.name === 'Mesh_518') {
              state.roomArchitecture.floor = child;
              const floorTex = createFloorTileTexture();
              child.material = new THREE.MeshStandardMaterial({
                map: floorTex,
                roughness: 0.16,
                metalness: 0.36,
                color: new THREE.Color('#ffffff')
              });
              child.material.userData.origMap = floorTex;
              child.material.userData.origBumpMap = null;
              child.material.userData.origRoughnessMap = null;
              child.material.userData.origColorHex = 0xffffff;
              child.material.userData.origRoughness = 0.16;
              child.material.userData.origMetalness = 0.36;
              state.materialTargets.floorMat = child.material;
              child.receiveShadow = true;
            }

            // Room Walls: Soft architectural matte finish + register for Wall Paint studio
            if (['Mesh_519', 'Mesh_520', 'Mesh_521', 'Mesh_522', 'Mesh_523'].includes(child.name)) {
              if (child.material) {
                child.material.roughness = 0.85;
                child.material.metalness = 0.02;
                if (child.material.userData.origColorHex === undefined) {
                  child.material.userData.origMap = child.material.map || null;
                  child.material.userData.origColorHex = child.material.color.getHex();
                  child.material.userData.origRoughness = child.material.roughness;
                  child.material.userData.origMetalness = child.material.metalness;
                }
                wallMatsSet.add(child.material);
              }
            }

            // Catalog room architecture meshes for dynamic wall distance scaling
            if (child.name === 'Mesh_520') state.roomArchitecture.leftWall = child;
            if (child.name === 'Mesh_521') state.roomArchitecture.rightWall = child;
            if (child.name === 'Mesh_519') state.roomArchitecture.backWall = child;
            if (child.name === 'Mesh_522') state.roomArchitecture.frontLeftWall = child;
            if (child.name === 'Mesh_523') state.roomArchitecture.frontRightWall = child;
          }
        });

        state.materialTargets.walls = Array.from(wallMatsSet);

        // Perfectly fit and level half-shelf in the center gap between Shelf 1 and Shelf 3
        const halfShelfParent = model.getObjectByName('Right_Row3_Shelf2_HALF_SHELF_1Bay_5Rows');
        if (halfShelfParent) {
          halfShelfParent.position.set(4.263, -0.0575, -3.101); // -0.0575 perfectly levels top at 2.0425m, flush with 2mm clearance!
        }
        const halfShelfModelGroup = model.getObjectByName('Right_Row3_Shelf2_HALF_SHELF_1Bay_5Rows_Model');
        if (halfShelfModelGroup) {
          halfShelfModelGroup.position.set(0, 0, 0);
        }

        // Pass 3: Configure every shelf group's submeshes (including multi-primitive GLTFLoader Groups)
        model.traverse((node) => {
          if (!node.name) return;
          if ((node.name.startsWith('Left_') || node.name.startsWith('Right_')) && !node.name.endsWith('_Model')) {
            // Confirm this is a top-level shelf container (not a child primitive mesh)
            if (node.isMesh && !node.name.includes('Shelf')) return;
            const sName = node.name;
            const isHalf = sName.includes('HALF_SHELF');
            state.shelfMeshMap[sName] = node;

            node.traverse((sub) => {
              if (!sub.isMesh) return;
              sub.userData.shelfName = sName;

              const mat = Array.isArray(sub.material) ? sub.material[0] : sub.material;
              const matName = (mat && mat.name) ? mat.name : '';

              // Standardize Half Shelf wood/slot/steel materials to match full shelves
              if (isHalf && !Array.isArray(sub.material)) {
                if (matName.includes('Teak') && standardShelfWoodMat) sub.material = standardShelfWoodMat;
                else if (matName.includes('Adjustment_Slot') && standardShelfDarkSlotMat) sub.material = standardShelfDarkSlotMat;
                else if (matName.includes('Grey_Powder_Steel') && standardShelfSteelMat) sub.material = standardShelfSteelMat;
              }

              // Discover the White_Category_Label plate mesh inside this shelf
              if (matName.includes('White_Category_Label')) {
                state.shelfLabelMeshMap[sName] = sub;
                state.shelfLabelMeshList.push(sub);
                sub.userData.isLabelMesh = true;

                // Split geometry groups so Back plate (-Z, indices 0..35) and Front plate (+Z, indices 36..71)
                // render completely independent white stickers!
                if (sub.geometry && sub.geometry.index && sub.geometry.index.count === 72 && !sub.userData.isSplitLabelGeo) {
                  sub.geometry = sub.geometry.clone();
                  sub.geometry.clearGroups();
                  sub.geometry.addGroup(0, 36, 0);   // Material 0 = Back (-Z)
                  sub.geometry.addGroup(36, 36, 1);  // Material 1 = Front (+Z)
                  sub.userData.isSplitLabelGeo = true;

                  const baseMat = (standardShelfLabelMat || mat).clone();
                  const backMat = baseMat.clone();
                  const frontMat = baseMat.clone();
                  backMat.roughness = 0.35;
                  backMat.metalness = 0.0;
                  frontMat.roughness = 0.35;
                  frontMat.metalness = 0.0;
                  sub.material = [backMat, frontMat];
                }
              }
            });
          }
        });

        scene.add(model);
        state.libraryModel = model;
        state.modelLoaded = true;
        console.log('3D Library GLB loaded successfully! Cataloged label meshes:', Object.keys(state.shelfLabelMeshMap).length);

        // Apply saved hidden status and reordered shelf coordinates to 3D models
        syncAllShelvesFromState();
        updateBagCountersUI();

        // Load and fit entrance door
        loadDoorModel();
        loadPlaqueModel();

        // Apply initial room wall dimensions (Width, Length, Height)
        const savedDist = parseFloat(localStorage.getItem('smart_library_wall_distance')) || 0.80;
        const savedLen = parseFloat(localStorage.getItem('smart_library_wall_length')) || 0.00;
        const savedHeight = parseFloat(localStorage.getItem('smart_library_wall_height')) || 2.68;
        updateRoomDimensions(savedDist, savedLen, savedHeight, false);

        // Build dedicated Wall-Mounted Shelves on walls for uncategorized/unassigned books
        buildAllWallMountedShelves();

        // Populate 3D books on the shelves & wall shelf (applying any saved shelf scale & capacity)
        applyLibraryScaleAndCapacity(false);

        // Update the physical white category stickers directly on every shelf model (Front & Back)
        rebuildAllBuiltinShelfStickers();

        // Apply saved custom Material Studio settings only if customized (non-destructive!)
        if (window.applyAllMaterialStudio) {
          window.applyAllMaterialStudio();
        }

        // Re-render stickers once web fonts (Noto Sans Malayalam / Manrope) finish loading
        if (document.fonts && document.fonts.ready) {
          document.fonts.ready.then(() => rebuildAllBuiltinShelfStickers());
        }

        // Hide loading screen & trigger smooth entrance arrival animation
        setTimeout(() => {
          hideLoading();
          if (document.body.classList.contains('at-entrance') && !isDoorOpen) {
            playEntranceArrivalAnimation();
          }
        }, 320);
      } catch (err) {
        console.error('Error during library model post-processing:', err);
        showLoadingError('മോഡൽ തയ്യാറാക്കുന്നതിൽ പിശക്: ' + err.message);
      }
    },
    (xhr) => {
      if (xhr.lengthComputable) {
        const pct = Math.round((xhr.loaded / xhr.total) * 100);
        if (progressBar) progressBar.style.width = pct + '%';
        if (loadingStatus) loadingStatus.textContent = `ലൈബ്രറി 3D മോഡൽ ലോഡ് ചെയ്യുന്നു (${pct}%)...`;
      }
    },
    (err) => {
      clearTimeout(slowWarningTimer);
      console.error('Error loading library.glb:', err);
      showLoadingError('3D ലൈബ്രറി മോഡൽ (library.glb) ലോഡ് ചെയ്യാനായില്ല. സെർവർ റൺ ചെയ്യുന്നുണ്ടെന്ന് ഉറപ്പാക്കുക.');
    }
  );
}

function showLoadingError(message) {
  const loadingStatus = document.getElementById('loading-status');
  const progressBar = document.getElementById('progress-bar');
  if (progressBar) {
    progressBar.style.width = '100%';
    progressBar.style.backgroundColor = '#ef4444';
  }
  if (loadingStatus) {
    loadingStatus.innerHTML = `
      <div style="background: rgba(239, 68, 68, 0.15); border: 1px solid rgba(239, 68, 68, 0.4); border-radius: 10px; padding: 14px; margin-top: 10px; text-align: left;">
        <div style="color: #f87171; font-weight: 700; margin-bottom: 6px; font-size: 0.92rem;">
          ⚠️ ${message}
        </div>
        <div style="font-size: 0.82rem; color: #cbd5e1; margin-bottom: 12px; line-height: 1.5;">
          • സെർവർ റൺ ചെയ്യാൻ <b>run_library.bat</b> ഡബിൾ ക്ലിക്ക് ചെയ്യുക.<br>
          • തുടർന്ന് താഴെയുള്ള ബട്ടൺ ക്ലിക്ക് ചെയ്ത് പേജ് റീഫ്രഷ് ചെയ്യുക.
        </div>
        <button onclick="window.location.reload()" style="background: #3b82f6; color: white; border: none; padding: 7px 18px; border-radius: 6px; cursor: pointer; font-weight: 600; font-size: 0.85rem;">
          🔄 വീണ്ടും ശ്രമിക്കുക (Reload)
        </button>
      </div>
    `;
  }
  try {
    fetch('/api/client-log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'MODEL_LOAD_ERROR', message })
    });
  } catch (e) { /* ignored */ }
}

// ==========================================================================
// Dynamic Room & Wall Dimensions Controller (Width, Length, Height)
// ==========================================================================
function updateRoomDimensions(widthDist, lengthDist, heightDist, persist = true) {
  const distX = Math.max(0.088, Math.min(40.0, parseFloat(widthDist) ?? state.roomArchitecture.wallDistance ?? 0.80));
  const distZ = Math.max(0.00, Math.min(20.0, parseFloat(lengthDist) ?? state.roomArchitecture.wallLength ?? 0.00));
  const heightY = Math.max(2.40, Math.min(6.5, parseFloat(heightDist) ?? state.roomArchitecture.wallHeight ?? 2.68));

  state.roomArchitecture.wallDistance = distX;
  state.roomArchitecture.wallLength = distZ;
  state.roomArchitecture.wallHeight = heightY;
  state.roomArchitecture.ceilingY = heightY;

  const wallX = 6.642 + distX;
  const scaleRatioX = wallX / 6.73;
  const newFrontWidth = wallX - 0.75;
  const frontScale = newFrontWidth / 5.90; // Exact unscaled Mesh_522/523 width is 5.90m (avoids door-side gap)

  const wallZ = 7.41 + distZ;
  const scaleRatioZ = wallZ / 7.41;
  const heightScale = heightY / 2.64;

  const { leftWall, rightWall, floor, backWall, frontLeftWall, frontRightWall } = state.roomArchitecture;

  // X scaling (Width) & Z / Y scaling
  if (leftWall) {
    leftWall.position.x = -wallX;
    leftWall.scale.y = heightScale;
    leftWall.scale.z = scaleRatioZ;
    leftWall.position.y = 1.32 * heightScale;
  }
  if (rightWall) {
    rightWall.position.x = wallX;
    rightWall.scale.y = heightScale;
    rightWall.scale.z = scaleRatioZ;
    rightWall.position.y = 1.32 * heightScale;
  }
  if (floor) {
    floor.scale.x = scaleRatioX;
    floor.scale.z = scaleRatioZ;
  }
  if (backWall) {
    backWall.position.z = -wallZ;
    backWall.scale.x = scaleRatioX;
    backWall.scale.y = heightScale;
    backWall.position.y = 1.32 * heightScale;
  }
  if (frontLeftWall) {
    frontLeftWall.scale.x = frontScale;
    frontLeftWall.scale.y = heightScale;
    frontLeftWall.position.x = -0.75 - newFrontWidth / 2;
    frontLeftWall.position.y = 1.32 * heightScale;
  }
  if (frontRightWall) {
    frontRightWall.scale.x = frontScale;
    frontRightWall.scale.y = heightScale;
    frontRightWall.position.x = 0.75 + newFrontWidth / 2;
    frontRightWall.position.y = 1.32 * heightScale;
  }

  // Ceiling scaling & height
  if (state.ceilingGroup) {
    state.ceilingGroup.position.y = heightY - 2.68;
    state.ceilingGroup.scale.x = scaleRatioX;
    state.ceilingGroup.scale.z = scaleRatioZ;
  }

  // Seamless dynamic door framing (zero gaps above door or at side wall cuttings)
  createDoorFramingPanels(heightY);

  // Keep Wall-Mounted Shelf anchored flush against Right Wall inner surface
  if (typeof syncWallMountedShelfPosition === 'function') {
    const didMoveWallShelf = syncWallMountedShelfPosition();
    if (didMoveWallShelf && booksGroup && booksGroup.children.length > 0 && typeof rebuildAll3DBooks === 'function') {
      rebuildAll3DBooks();
    }
  }

  // Update slider displays
  const distSlider = document.getElementById('wall-distance-slider');
  const distVal = document.getElementById('wall-distance-value');
  if (distSlider) distSlider.value = distX;
  if (distVal) distVal.textContent = `${distX.toFixed(2)} m`;

  const lengthSlider = document.getElementById('wall-length-slider');
  const lengthVal = document.getElementById('wall-length-value');
  if (lengthSlider) lengthSlider.value = distZ;
  if (lengthVal) lengthVal.textContent = distZ > 0 ? `+${distZ.toFixed(2)} m` : `0.00 m`;

  const heightSlider = document.getElementById('wall-height-slider');
  const heightVal = document.getElementById('wall-height-value');
  if (heightSlider) heightSlider.value = heightY;
  if (heightVal) heightVal.textContent = `${heightY.toFixed(2)} m`;

  if (persist) {
    localStorage.setItem('smart_library_wall_distance', distX.toString());
    localStorage.setItem('smart_library_wall_length', distZ.toString());
    localStorage.setItem('smart_library_wall_height', heightY.toString());
  }
}

function resetRoomDimensions() {
  localStorage.removeItem('smart_library_wall_distance');
  localStorage.removeItem('smart_library_wall_length');
  localStorage.removeItem('smart_library_wall_height');
  localStorage.removeItem('smart_library_shelf_scale');
  localStorage.removeItem('smart_library_shelf_height_scale');
  localStorage.removeItem('smart_library_slots_auto');
  localStorage.removeItem('smart_library_slots_per_bay');
  localStorage.removeItem('smart_library_book_thickness');
  localStorage.removeItem('smart_library_book_height');
  localStorage.removeItem('smart_library_book_depth');
  state.libraryScaleConfig.shelfScale = 1.0;
  state.libraryScaleConfig.shelfHeightScale = 1.0;
  state.libraryScaleConfig.slotsPerBayAuto = true;
  state.libraryScaleConfig.slotsPerBay = 26;
  state.libraryScaleConfig.defaultBookThickness = 0.018;
  state.libraryScaleConfig.defaultBookHeight = 0.250;
  state.libraryScaleConfig.defaultBookDepth = 0.180;
  updateRoomDimensions(0.80, 0.00, 2.68, true);
  applyLibraryScaleAndCapacity(true);
  sfx.playSuccess();
}

function updateWallDistance(distanceInMeters, persist = true) {
  updateRoomDimensions(distanceInMeters, state.roomArchitecture.wallLength, state.roomArchitecture.wallHeight, persist);
}

// ==========================================================================
// Procedural 3D Books & Dynamic Canvas Texture Generation
// ==========================================================================

/**
 * Creates dynamic high-res textures for Book Spine & Cover
 * Draws title, author, barcode, and decorative lines on an HTML5 Canvas!
 */
function createBookTextures(book) {
  // Spine Canvas (width 128, height 512)
  const spineCanvas = document.createElement('canvas');
  spineCanvas.width = 128;
  spineCanvas.height = 512;
  const sCtx = spineCanvas.getContext('2d');

  // Background
  const baseColor = book.color || '#1e3a8a';
  sCtx.fillStyle = baseColor;
  sCtx.fillRect(0, 0, 128, 512);

  // Subtle gradient shading for 3D curvature look
  const grad = sCtx.createLinearGradient(0, 0, 128, 0);
  grad.addColorStop(0, 'rgba(0,0,0,0.4)');
  grad.addColorStop(0.2, 'rgba(255,255,255,0.15)');
  grad.addColorStop(0.8, 'rgba(255,255,255,0.05)');
  grad.addColorStop(1, 'rgba(0,0,0,0.5)');
  sCtx.fillStyle = grad;
  sCtx.fillRect(0, 0, 128, 512);

  // Decorative gold stripes at top and bottom
  sCtx.fillStyle = '#d4af37';
  sCtx.fillRect(8, 20, 112, 3);
  sCtx.fillRect(8, 26, 112, 1);
  sCtx.fillRect(8, 480, 112, 1);
  sCtx.fillRect(8, 484, 112, 3);

  // Title on Spine (Rotated 90 degrees vertically)
  sCtx.save();
  sCtx.translate(64, 240);
  sCtx.rotate(Math.PI / 2);
  sCtx.textAlign = 'center';
  sCtx.fillStyle = '#ffffff';
  sCtx.font = 'bold 24px "Noto Sans Malayalam", "Manrope", sans-serif';
  // truncate if very long
  const displayTitle = book.title.length > 20 ? book.title.substring(0, 18) + '..' : book.title;
  sCtx.fillText(displayTitle, 0, 6);
  sCtx.restore();

  // Author on Spine
  sCtx.save();
  sCtx.translate(64, 380);
  sCtx.rotate(Math.PI / 2);
  sCtx.textAlign = 'center';
  sCtx.fillStyle = '#cbd5e1';
  sCtx.font = '16px "Noto Sans Malayalam", "Manrope", sans-serif';
  const displayAuthor = book.author.length > 16 ? book.author.substring(0, 14) + '..' : book.author;
  sCtx.fillText(displayAuthor, 0, 4);
  sCtx.restore();

  // Draw Barcode on Bottom of Spine
  drawBarcodeOnCanvas(sCtx, book.barcode || '1234567890123', 14, 420, 100, 36);

  const spineTexture = new THREE.CanvasTexture(spineCanvas);
  spineTexture.encoding = THREE.sRGBEncoding;

  // Front Cover Canvas (width 512, height 512)
  const coverCanvas = document.createElement('canvas');
  coverCanvas.width = 512;
  coverCanvas.height = 512;
  const cCtx = coverCanvas.getContext('2d');

  cCtx.fillStyle = baseColor;
  cCtx.fillRect(0, 0, 512, 512);

  // Inner border
  cCtx.strokeStyle = '#d4af37';
  cCtx.lineWidth = 4;
  cCtx.strokeRect(24, 24, 464, 464);
  cCtx.strokeStyle = 'rgba(212, 175, 55, 0.4)';
  cCtx.lineWidth = 1;
  cCtx.strokeRect(32, 32, 448, 448);

  // Book Title on Front Cover
  cCtx.textAlign = 'center';
  cCtx.fillStyle = '#ffffff';
  cCtx.font = 'bold 36px "Noto Sans Malayalam", "Manrope", sans-serif';
  wrapText(cCtx, book.title, 256, 150, 420, 46);

  // Author on Front Cover
  cCtx.fillStyle = '#e2e8f0';
  cCtx.font = '24px "Noto Sans Malayalam", "Manrope", sans-serif';
  cCtx.fillText(book.author, 256, 320);

  // Category Tag (Localized)
  const catName = typeof getCategoryDisplayName === 'function'
    ? getCategoryDisplayName(book.category, true)
    : (book.category || 'GENERAL');
  cCtx.fillStyle = '#d4af37';
  cCtx.font = 'bold 18px "Noto Sans Malayalam", "Manrope", sans-serif';
  cCtx.fillText(`[ ${String(catName).toUpperCase()} ]`, 256, 380);

  // Barcode on Front Cover Bottom
  drawBarcodeOnCanvas(cCtx, book.barcode || '1234567890123', 156, 420, 200, 45);

  const coverTexture = new THREE.CanvasTexture(coverCanvas);
  coverTexture.encoding = THREE.sRGBEncoding;

  return { spineTexture, coverTexture };
}

/**
 * Draws realistic barcode lines on canvas
 */
function drawBarcodeOnCanvas(ctx, code, x, y, width, height) {
  ctx.save();
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(x - 2, y - 2, width + 4, height + 4);

  ctx.fillStyle = '#000000';
  let curX = x + 4;
  const barWidth = (width - 8) / (code.length * 2.8);

  for (let i = 0; i < code.length; i++) {
    const charCode = code.charCodeAt(i);
    const pattern = (charCode % 4) + 1;
    ctx.fillRect(curX, y, barWidth * pattern, height - 10);
    curX += barWidth * (pattern + 1);
  }

  // Barcode text below lines
  ctx.font = '9px monospace';
  ctx.textAlign = 'center';
  ctx.fillText(code, x + width / 2, y + height);
  ctx.restore();
}

/**
 * Helper to wrap long Malayalam or English titles on cover canvas
 */
function wrapText(ctx, text, x, y, maxWidth, lineHeight) {
  const words = text.split(' ');
  let line = '';
  let curY = y;

  for (let n = 0; n < words.length; n++) {
    const testLine = line + words[n] + ' ';
    const metrics = ctx.measureText(testLine);
    if (metrics.width > maxWidth && n > 0) {
      ctx.fillText(line, x, curY);
      line = words[n] + ' ';
      curY += lineHeight;
    } else {
      line = testLine;
    }
  }
  ctx.fillText(line, x, curY);
}

const SHARED_BOOK_CACHE = {
  unitGeo: null,
  pagesMat: null,
  colorMats: {}
};

function getSharedBookUnitGeometry() {
  if (!SHARED_BOOK_CACHE.unitGeo) {
    SHARED_BOOK_CACHE.unitGeo = new THREE.BoxGeometry(1, 1, 1);
    SHARED_BOOK_CACHE.unitGeo.userData = { isShared: true };
  }
  return SHARED_BOOK_CACHE.unitGeo;
}

function getSharedPagesMaterial() {
  if (!SHARED_BOOK_CACHE.pagesMat) {
    SHARED_BOOK_CACHE.pagesMat = new THREE.MeshLambertMaterial({
      color: 0xf5f0e6
    });
    SHARED_BOOK_CACHE.pagesMat.userData = { isShared: true };
  }
  return SHARED_BOOK_CACHE.pagesMat;
}

function getFastBookMaterials(baseColor) {
  const key = (baseColor || '#1e3a8a').toLowerCase();
  if (SHARED_BOOK_CACHE.colorMats[key]) return SHARED_BOOK_CACHE.colorMats[key];

  // Lightweight shared gold-striped spine texture (1 per color, NOT 1 per book!)
  const sc = document.createElement('canvas');
  sc.width = 64;
  sc.height = 256;
  const ctx = sc.getContext('2d');
  ctx.fillStyle = key;
  ctx.fillRect(0, 0, 64, 256);
  const grad = ctx.createLinearGradient(0, 0, 64, 0);
  grad.addColorStop(0, 'rgba(0,0,0,0.4)');
  grad.addColorStop(0.25, 'rgba(255,255,255,0.14)');
  grad.addColorStop(0.75, 'rgba(255,255,255,0.04)');
  grad.addColorStop(1, 'rgba(0,0,0,0.5)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 256);
  ctx.fillStyle = '#d4af37';
  ctx.fillRect(4, 12, 56, 2);
  ctx.fillRect(4, 240, 56, 2);
  const tex = new THREE.CanvasTexture(sc);
  tex.encoding = THREE.sRGBEncoding;

  const spineMat = new THREE.MeshLambertMaterial({ map: tex });
  spineMat.userData = { isShared: true };
  const coverMat = new THREE.MeshLambertMaterial({ color: key });
  coverMat.userData = { isShared: true };
  const pagesMat = getSharedPagesMaterial();

  const mats = [coverMat, coverMat, pagesMat, pagesMat, spineMat, pagesMat];
  SHARED_BOOK_CACHE.colorMats[key] = mats;
  return mats;
}

function upgradeBookMeshTextures(mesh) {
  if (!mesh || !mesh.userData || mesh.userData.hasHighResTextures || !mesh.userData.book) return;
  if (mesh.userData.hasSpineLabel && Array.isArray(mesh.material) && mesh.material[4] && !mesh.material[4].userData?.isShared) {
    if (mesh.material[4].map) mesh.material[4].map.dispose();
    mesh.material[4].dispose();
  }
  const { spineTexture, coverTexture } = createBookTextures(mesh.userData.book);
  const pagesMat = getSharedPagesMaterial();
  const spineMat = new THREE.MeshStandardMaterial({ map: spineTexture, roughness: 0.35, metalness: 0.1 });
  const coverMat = new THREE.MeshStandardMaterial({ map: coverTexture, roughness: 0.35, metalness: 0.1 });
  mesh.material = [coverMat, coverMat, pagesMat, pagesMat, spineMat, pagesMat];
  mesh.userData.hasHighResTextures = true;
  mesh.userData.hasSpineLabel = false;
}

function createCompactSpineTexture(book) {
  const c = document.createElement('canvas');
  c.width = 96;
  c.height = 384;
  const ctx = c.getContext('2d');
  const baseColor = (book && book.color) || '#1e3a8a';

  ctx.fillStyle = baseColor;
  ctx.fillRect(0, 0, 96, 384);

  const grad = ctx.createLinearGradient(0, 0, 96, 0);
  grad.addColorStop(0, 'rgba(0,0,0,0.42)');
  grad.addColorStop(0.25, 'rgba(255,255,255,0.16)');
  grad.addColorStop(0.75, 'rgba(255,255,255,0.04)');
  grad.addColorStop(1, 'rgba(0,0,0,0.52)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 96, 384);

  ctx.fillStyle = '#d4af37';
  ctx.fillRect(6, 14, 84, 3);
  ctx.fillRect(6, 366, 84, 3);

  const title = (book && book.title) ? String(book.title) : 'Untitled';
  const displayTitle = title.length > 22 ? title.substring(0, 20) + '..' : title;
  ctx.save();
  ctx.translate(48, 192);
  ctx.rotate(Math.PI / 2);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 20px "Noto Sans Malayalam", "Manrope", sans-serif';
  ctx.fillText(displayTitle, 0, 0);
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.encoding = THREE.sRGBEncoding;
  return tex;
}

function upgradeBookSpineLabel(mesh) {
  if (!mesh || !mesh.userData || mesh.userData.hasHighResTextures || mesh.userData.hasSpineLabel || !mesh.userData.book) return;
  const baseMats = getFastBookMaterials(mesh.userData.book.color);
  const spineTex = createCompactSpineTexture(mesh.userData.book);
  const spineMat = new THREE.MeshLambertMaterial({ map: spineTex });
  spineMat.userData = { isSpineLabel: true };
  mesh.material = [baseMats[0], baseMats[1], baseMats[2], baseMats[3], spineMat, baseMats[5]];
  mesh.userData.hasSpineLabel = true;
}

function downgradeBookSpineLabel(mesh) {
  if (!mesh || !mesh.userData || !mesh.userData.hasSpineLabel || mesh.userData.hasHighResTextures || !mesh.userData.book) return;
  if (Array.isArray(mesh.material) && mesh.material[4] && mesh.material[4].userData && mesh.material[4].userData.isSpineLabel) {
    if (mesh.material[4].map) mesh.material[4].map.dispose();
    mesh.material[4].dispose();
  }
  mesh.material = getFastBookMaterials(mesh.userData.book.color);
  mesh.userData.hasSpineLabel = false;
}

let _lastSpineLodTime = 0;
function updateNearbyBookSpineLabels() {
  if (!camera || !booksGroup || !booksGroup.children || booksGroup.children.length === 0) return;
  if (document.body.classList.contains('at-entrance') || state.isOverviewMode) return;
  const now = performance.now();
  if (now - _lastSpineLodTime < 220) return;
  _lastSpineLodTime = now;

  const cx = camera.position.x;
  const cy = camera.position.y;
  const cz = camera.position.z;
  const UPGRADE_DIST_SQ = 5.5 * 5.5;
  const DOWNGRADE_DIST_SQ = 10.0 * 10.0;
  const MAX_UPGRADES_PER_TICK = 24;

  const candidates = [];
  const children = booksGroup.children;
  for (let i = 0; i < children.length; i++) {
    const m = children[i];
    if (!m.visible || !m.userData || !m.userData.isBook || m.userData.hasHighResTextures) continue;
    const dx = m.position.x - cx;
    const dy = m.position.y - cy;
    const dz = m.position.z - cz;
    const d2 = dx * dx + dy * dy + dz * dz;

    if (m.userData.hasSpineLabel) {
      if (d2 > DOWNGRADE_DIST_SQ && state.focusedBook !== m) {
        downgradeBookSpineLabel(m);
      }
    } else if (d2 <= UPGRADE_DIST_SQ) {
      candidates.push({ mesh: m, d2 });
    }
  }

  if (candidates.length > 0) {
    candidates.sort((a, b) => a.d2 - b.d2);
    const limit = Math.min(MAX_UPGRADES_PER_TICK, candidates.length);
    for (let i = 0; i < limit; i++) {
      upgradeBookSpineLabel(candidates[i].mesh);
    }
  }
}

/**
 * Creates single 3D Book Mesh with shared geometry & fast materials for high book counts
 */
function createBook3DMesh(book, slot) {
  // Adjustable book dimensions: thin spine (default 1.8cm), taller height (default 25.0cm), depth (default 18.0cm)
  const bookWidth = getEffectiveBookThickness(book);
  const bookHeight = getEffectiveBookHeight();
  const bookDepth = getEffectiveBookDepth();

  const bulkMode = (state.books && state.books.length > 150);
  const geometry = getSharedBookUnitGeometry();
  const pagesMat = getSharedPagesMaterial();
  let materials;
  let hasHighResTextures = false;

  if (bulkMode) {
    materials = getFastBookMaterials(book.color);
  } else {
    const { spineTexture, coverTexture } = createBookTextures(book);
    const spineMat = new THREE.MeshStandardMaterial({ map: spineTexture, roughness: 0.35, metalness: 0.1 });
    const coverMat = new THREE.MeshStandardMaterial({ map: coverTexture, roughness: 0.35, metalness: 0.1 });
    materials = [coverMat, coverMat, pagesMat, pagesMat, spineMat, pagesMat];
    hasHighResTextures = true;
  }

  const mesh = new THREE.Mesh(geometry, materials);
  mesh.scale.set(bookWidth, bookHeight, bookDepth);
  mesh.castShadow = !bulkMode;
  mesh.receiveShadow = !bulkMode;

  // Set position & rotation from slot (preserving Euler order e.g. 'YXZ' for floor stacks)
  mesh.position.set(slot.position.x, slot.position.y, slot.position.z);
  if (slot.rotation && slot.rotation.order) {
    mesh.rotation.order = slot.rotation.order;
  }
  mesh.rotation.set(slot.rotation.x, slot.rotation.y, slot.rotation.z);
  if (bulkMode) {
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
  }

  // Store metadata
  mesh.userData = {
    isBook: true,
    book: book,
    slot: slot,
    shelfName: slot.shelfName,
    hasHighResTextures: hasHighResTextures,
    originalPosition: mesh.position.clone(),
    originalRotation: mesh.rotation.clone()
  };

  return mesh;
}

// ==========================================================================
// Sequential Shelf Placement Algorithm (Middle First -> Downwards -> Upwards)
// ==========================================================================
/**
 * Places books in their respective category shelves.
 * Rules:
 * 1. Books rest flat on the shelf plank with their back resting against the horizontal metal rods (കമ്പി) in the middle.
 * 2. Filling starts at the MIDDLE rack (Rack 3 - Level 3).
 *    When middle is full -> goes DOWNWARDS (Rack 2 -> Rack 1).
 *    When bottom is full -> goes UPWARDS (Rack 4 -> Rack 5).
 * 3. Each rack has 2 bays (Bay 1 Left, Bay 2 Right) separated by center divider post.
 * 4. Supports custom placement (customRack, customBay, customSlot) per book!
 */
const EXTRA_CATEGORY_NAMES = {
  science: { en: 'Science', ml: 'ശാസ്ത്രം (Science)', ar: 'العلوم', hi: 'विज्ञान', ta: 'அறிவியல்' },
  literature: { en: 'Literature', ml: 'സാഹിത്യം (Literature)', ar: 'الأدب', hi: 'साहित्य', ta: 'இலக்கியம்' },
  education: { en: 'Education', ml: 'വിദ്യാഭ്യാസം (Education)', ar: 'التعليم', hi: 'शिक्षा', ta: 'கல்வி' },
  technology: { en: 'Technology', ml: 'സാങ്കേതികം (Tech)', ar: 'التقنية', hi: 'प्रौद्योगिकी', ta: 'தொழில்நுட்பம்' }
};

function getCategoryDisplayName(catId, short = false, langOverride = null) {
  const lang = langOverride || state.lang || 'ml';
  if (!catId) return '';
  const catObj = (state.categories || []).find(c => c.id === catId);
  if (catObj) {
    if (lang === 'en') return catObj.name_en || (catObj.names && catObj.names.en) || catObj.name.split(' (')[0];
    if (catObj.names && catObj.names[lang]) {
      return short ? catObj.names[lang].split(' (')[0] : catObj.names[lang];
    }
    return short ? catObj.name.split(' (')[0] : catObj.name;
  }
  const extra = EXTRA_CATEGORY_NAMES[String(catId).toLowerCase()];
  if (extra) {
    const val = extra[lang] || extra.en;
    return short ? val.split(' (')[0] : val;
  }
  return String(catId);
}

function getRackName(rackNum) {
  const k = `rack_${rackNum}`;
  if (window.t) {
    const res = window.t(k);
    if (res && res !== k) return res;
  }
  return `Rack ${rackNum}`;
}

function getShelfFaceCategory(shelf, face = 'front') {
  if (shelf.category_mode === 'split') {
    return face === 'back' ? (shelf.category_back || null) : (shelf.category_front || null);
  }
  if (shelf.category) return shelf.category;
  const cat = state.categories.find(c => c.side === shelf.side && c.rows && c.rows.includes(shelf.row));
  return cat ? cat.id : null;
}

function computeShelfSlotCoordinates(targetShelf, rackNum, bayNum, slotInBay, face = 'front') {
  const rackLevels = {
    1: 0.202, // Bottom rack
    2: 0.585, // Lower middle
    3: 0.965, // Middle rack
    4: 1.344, // Upper middle
    5: 1.724  // Top rack
  };

  const sx = targetShelf._autoScaleX || getLibraryShelfScale();
  const sy = getLibraryShelfHeightScale();
  const levelY = ((rackLevels[rackNum] || 0.965) * sy) - 0.0175;
  const shelfBaseX = targetShelf._autoPosX !== undefined ? targetShelf._autoPosX : (targetShelf.three_pos[0] * sx);
  const shelfBaseY = targetShelf.three_pos[1];
  const shelfBaseZ = targetShelf.three_pos[2];

  const effectiveSlots = targetShelf._autoSlotsPerBay || getEffectiveSlotsPerBay(targetShelf.is_half);
  const safeBay = targetShelf.is_half ? 1 : (bayNum === 2 ? 2 : 1);
  const safeSlot = Math.max(1, Math.min(Math.max(15, effectiveSlots), parseInt(slotInBay, 10) || 1));

  let offsetX = 0;
  if (targetShelf.is_half) {
    const halfSpan = (14 * 0.044) * sx;
    const step = effectiveSlots > 1 ? halfSpan / (effectiveSlots - 1) : 0.044;
    offsetX = (-0.34 * sx) + (safeSlot - 1) * step;
  } else {
    const baySpan = (13 * 0.044) * sx;
    const step = effectiveSlots > 1 ? baySpan / (effectiveSlots - 1) : 0.044;
    if (safeBay === 1) {
      offsetX = (-0.74 * sx) + (safeSlot - 1) * step;
    } else {
      offsetX = (0.12 * sx) + (safeSlot - 1) * step;
    }
  }

  const isBack = face === 'back';
  const centerZ = shelfBaseZ + 0.279;
  const zPos = isBack ? (centerZ - 0.140) : (centerZ + 0.140);

  return {
    position: new THREE.Vector3(shelfBaseX + offsetX, shelfBaseY + levelY, zPos),
    rotation: new THREE.Euler(0, isBack ? Math.PI : 0, 0),
    face: face
  };
}

function findBookMesh(predicate) {
  if (!booksGroup || !booksGroup.children) return null;
  return booksGroup.children.find(predicate) || null;
}

// eslint-disable-next-line no-unused-vars
function computeFloorStackCoordinates(stackIndex) {
  const maxPerPile = 8;
  const pileIndex = Math.floor(stackIndex / maxPerPile);
  const level = stackIndex % maxPerPile;
  const col = pileIndex % 3;
  const depthRow = Math.floor(pileIndex / 3);

  // Clean unobstructed Front-Right corner between Row 8 and Front Wall
  const baseX = 5.38 + col * 0.36;
  const baseZ = 6.26 - depthRow * 0.34;
  const padTopY = 0.016;
  const bookThickness = 0.038;
  const yPos = padTopY + (bookThickness / 2) + level * 0.0386;

  // Gentle natural hand-stacked offset
  const jitterX = ((level % 2 === 0 ? 1 : -1) * 0.005);
  const jitterZ = ((level % 3 === 1 ? -1 : 1) * 0.004);
  const rotY = -0.40 + (((level * 7 + pileIndex * 3) % 5) - 2) * 0.05;

  return {
    pile: pileIndex + 1,
    level: level + 1,
    position: new THREE.Vector3(baseX + jitterX, yPos, baseZ + jitterZ),
    rotation: new THREE.Euler(0, rotY, -Math.PI / 2, 'YXZ')
  };
}

function disposeBooksGroupChildren() {
  if (!booksGroup) return;
  while (booksGroup.children.length > 0) {
    const obj = booksGroup.children[0];
    booksGroup.remove(obj);
    if (obj.geometry && (!obj.geometry.userData || !obj.geometry.userData.isShared)) {
      obj.geometry.dispose();
    }
    if (Array.isArray(obj.material)) {
      obj.material.forEach(m => {
        if (m && (!m.userData || !m.userData.isShared)) {
          if (m.map) m.map.dispose();
          m.dispose();
        }
      });
    } else if (obj.material && (!obj.material.userData || !obj.material.userData.isShared)) {
      if (obj.material.map) obj.material.map.dispose();
      obj.material.dispose();
    }
  }
  state.floorStackPadMesh = null;
}

function computeAutoFitShelfSizes(booksByCategory, catFacesMap) {
  const globalScaleX = getLibraryShelfScale();
  const autoFit = !state.libraryScaleConfig || state.libraryScaleConfig.autoFitShelves !== false;
  const shelves = (state.shelves || []).filter(s => !s.hidden && s.three_pos);

  // Uniform scaling: find the single largest required scale across ALL shelves so every shelf stays identical in size
  let uniformScaleX = globalScaleX;
  let uniformFullSlots = getEffectiveSlotsPerBay(false);
  let uniformHalfSlots = getEffectiveSlotsPerBay(true);

  if (autoFit) {
    shelves.forEach(s => {
      const globalSlots = getEffectiveSlotsPerBay(s.is_half);
      const fCat = getShelfFaceCategory(s, 'front');
      const bCat = getShelfFaceCategory(s, 'back');
      const fShare = (fCat && booksByCategory[fCat] && catFacesMap[fCat])
        ? Math.ceil(booksByCategory[fCat].length / catFacesMap[fCat].length)
        : 0;
      const bShare = (bCat && booksByCategory[bCat] && catFacesMap[bCat])
        ? Math.ceil(booksByCategory[bCat].length / catFacesMap[bCat].length)
        : 0;
      const maxFaceBooks = Math.max(fShare, bShare);
      const baysPerFace = s.is_half ? 1 : 2;
      const baseFaceCap = 5 * baysPerFace * globalSlots;

      if (maxFaceBooks > baseFaceCap) {
        const neededSlots = Math.ceil(maxFaceBooks / (5 * baysPerFace));
        const neededScaleX = neededSlots / (s.is_half ? 28 : 26);
        if (neededScaleX > uniformScaleX) {
          uniformScaleX = neededScaleX;
        }
      }
    });
    uniformFullSlots = Math.max(getEffectiveSlotsPerBay(false), Math.ceil(26 * uniformScaleX));
    uniformHalfSlots = Math.max(getEffectiveSlotsPerBay(true), Math.ceil(28 * uniformScaleX));
  }

  // Apply the exact same uniform scale and proportional X position to every visible shelf
  // Preserving three_pos[0] * uniformScaleX keeps every shelf in its exact original column & row order
  let maxOuterEdgeX = 6.642 * uniformScaleX;
  shelves.forEach(s => {
    s._autoScaleX = uniformScaleX;
    s._autoSlotsPerBay = s.is_half ? uniformHalfSlots : uniformFullSlots;
    s._autoPosX = s.three_pos[0] * uniformScaleX;
    const hw = (s.is_half ? 0.493 : 0.942) * uniformScaleX;
    const outerEdge = Math.abs(s._autoPosX) + hw;
    if (outerEdge > maxOuterEdgeX) maxOuterEdgeX = outerEdge;
  });

  syncAllShelvesFromState();
  if (state.roomArchitecture) {
    const minDist = Math.max(0.80, maxOuterEdgeX - 6.642 + 1.20);
    const minLen = Math.max(0.80, (uniformScaleX - 1.0) * 1.5);
    if (state.roomArchitecture.wallDistance < minDist || state.roomArchitecture.wallLength < minLen) {
      updateRoomDimensions(
        Math.max(state.roomArchitecture.wallDistance, minDist),
        Math.max(state.roomArchitecture.wallLength, minLen),
        state.roomArchitecture.wallHeight,
        false
      );
    }
  }
}

function rebuildAll3DBooks() {
  if (!booksGroup || !booksGroup.children) {
    booksGroup = new THREE.Group();
    booksGroup.name = 'BooksGroup';
  }
  if (scene && !scene.getObjectByName('BooksGroup')) {
    scene.add(booksGroup);
  }

  disposeBooksGroupChildren();

  // Group books by category (skip books currently checked out in Koha!)
  const booksByCategory = {};
  (state.books || []).forEach(book => {
    if (book.checkedOut) return;
    const cat = book.category || 'general';
    if (!booksByCategory[cat]) booksByCategory[cat] = [];
    booksByCategory[cat].push(book);
  });

  // Collect all visible (non-hidden) floor shelf faces grouped by assigned category ID
  const catFacesMap = {};
  (state.shelves || []).forEach(s => {
    if (s.hidden || s.type === 'wall' || !s.three_pos) return;
    const fCat = getShelfFaceCategory(s, 'front');
    const bCat = getShelfFaceCategory(s, 'back');
    if (fCat) {
      if (!catFacesMap[fCat]) catFacesMap[fCat] = [];
      catFacesMap[fCat].push({ shelf: s, face: 'front' });
    }
    if (bCat) {
      if (!catFacesMap[bCat]) catFacesMap[bCat] = [];
      catFacesMap[bCat].push({ shelf: s, face: 'back' });
    }
  });

  computeAutoFitShelfSizes(booksByCategory, catFacesMap);
  buildAllWallMountedShelves();

  const rackFillOrder = [3, 2, 1, 4, 5];
  const slotsPerBay = getEffectiveSlotsPerBay(false);
  const placedBookIds = new Set();
  const globalOccupied = new Set();

  // Pass 0: Place ALL explicitly moved / custom-assigned books FIRST (only on faces that have a category assigned!)
  (state.books || []).forEach(book => {
    if (book.checkedOut) return;
    if (!book.customRack || !book.customShelf) return;
    const customShelf = state.shelves.find(s => s.name === book.customShelf && !s.hidden);
    if (!customShelf) return;

    let face = book.customFace === 'back' ? 'back' : 'front';
    const faceCat = getShelfFaceCategory(customShelf, face);
    if (!faceCat) {
      const oppFace = face === 'back' ? 'front' : 'back';
      if (getShelfFaceCategory(customShelf, oppFace) === book.category) {
        face = oppFace;
      } else {
        return; // Do not place on a face without an assigned category
      }
    }
    const rackNum = Math.max(1, Math.min(5, parseInt(book.customRack, 10) || 3));
    const bayNum = customShelf.is_half ? 1 : (parseInt(book.customBay, 10) === 2 ? 2 : 1);
    const maxSlot = customShelf._autoSlotsPerBay || getEffectiveSlotsPerBay(customShelf.is_half);
    const slotInBay = Math.max(1, Math.min(maxSlot, parseInt(book.customSlot, 10) || 1));

    globalOccupied.add(`${customShelf.name}_${face}_${rackNum}_${bayNum}_${slotInBay}`);

    const coords = computeShelfSlotCoordinates(customShelf, rackNum, bayNum, slotInBay, face);
    const slot = {
      isFloorStack: false,
      shelfName: customShelf.name,
      row: customShelf.row,
      shelfNumber: customShelf.shelf,
      face: face,
      faceName: face === 'back' ? (window.t ? window.t('opt_back') : 'Back') : (window.t ? window.t('opt_front') : 'Front'),
      rack: rackNum,
      rackName: getRackName(rackNum),
      bay: bayNum,
      bayName: bayNum === 2 ? 'Bay 2' : 'Bay 1',
      slotInBay: slotInBay,
      side: customShelf.side,
      category: getCategoryDisplayName(book.category, true),
      position: coords.position,
      rotation: coords.rotation
    };

    const bookMesh = createBook3DMesh(book, slot);
    booksGroup.add(bookMesh);
    placedBookIds.add(book.id);
  });

  // Pass 1: Place remaining books whose category maps to visible shelf faces
  Object.keys(booksByCategory).forEach(catId => {
    const catFaces = catFacesMap[catId] || [];
    if (catFaces.length === 0) return;

    const booksInCat = booksByCategory[catId];
    let autoIndex = 0;

    const totalCapacity = catFaces.reduce((sum, cf) => {
      const sb = cf.shelf._autoSlotsPerBay || slotsPerBay;
      return sum + 5 * (cf.shelf.is_half ? 1 : 2) * sb;
    }, 0);

    booksInCat.forEach(book => {
      if (placedBookIds.has(book.id)) return;

      let targetFaceObj = catFaces[0];
      let rackNum = 3;
      let bayNum = 1;
      let slotInBay = 1;
      let face = catFaces[0].face;
      let canPlace = false;

      let safetySteps = 0;
      while (!canPlace && safetySteps < totalCapacity + 48) {
        const faceIdx = autoIndex % catFaces.length;
        targetFaceObj = catFaces[faceIdx];
        face = targetFaceObj.face;
        const targetShelf = targetFaceObj.shelf;
        const shelfSlots = targetShelf._autoSlotsPerBay || slotsPerBay;

        const slotPerFaceIndex = Math.floor(autoIndex / catFaces.length);
        const rackStep = Math.floor(slotPerFaceIndex / (shelfSlots * (targetShelf.is_half ? 1 : 2)));
        if (rackStep < rackFillOrder.length) {
          rackNum = rackFillOrder[rackStep];
          const perRack = targetShelf.is_half ? shelfSlots : shelfSlots * 2;
          const slotInRack = slotPerFaceIndex % perRack;
          bayNum = targetShelf.is_half ? 1 : (slotInRack < shelfSlots ? 1 : 2);
          slotInBay = (slotInRack % shelfSlots) + 1;

          const key = `${targetShelf.name}_${face}_${rackNum}_${bayNum}_${slotInBay}`;
          if (!globalOccupied.has(key)) {
            globalOccupied.add(key);
            canPlace = true;
          }
        }
        autoIndex++;
        safetySteps++;
      }

      if (!canPlace) return; // Spill over cleanly to corner floor stack if completely full

      const targetShelf = targetFaceObj.shelf;
      const coords = computeShelfSlotCoordinates(targetShelf, rackNum, bayNum, slotInBay, face);

      const slot = {
        isFloorStack: false,
        shelfName: targetShelf.name,
        row: targetShelf.row,
        shelfNumber: targetShelf.shelf,
        face: face,
        faceName: face === 'back' ? (window.t ? window.t('opt_back') : 'Back') : (window.t ? window.t('opt_front') : 'Front'),
        rack: rackNum,
        rackName: getRackName(rackNum),
        bay: targetShelf.is_half ? 1 : bayNum,
        bayName: (targetShelf.is_half || bayNum === 1) ? 'Bay 1' : 'Bay 2',
        slotInBay: slotInBay,
        side: targetShelf.side,
        category: getCategoryDisplayName(book.category, true),
        position: coords.position,
        rotation: coords.rotation
      };

      const bookMesh = createBook3DMesh(book, slot);
      booksGroup.add(bookMesh);
      placedBookIds.add(book.id);
    });
  });

  // 2. Place ALL unassigned books on dynamically-built Wall-Mounted Shelves (no cap!)
  const unassignedBooks = (state.books || []).filter(b => !b.checkedOut && !placedBookIds.has(b.id));
  if (unassignedBooks.length > 0) {
    // Group unassigned books by category
    const wallCatGroups = {};
    unassignedBooks.forEach(book => {
      const cat = book.category || 'uncategorized';
      if (!wallCatGroups[cat]) wallCatGroups[cat] = [];
      wallCatGroups[cat].push(book);
    });

    // Sort categories: largest first
    const sortedWallCats = Object.keys(wallCatGroups).sort((a, b) => wallCatGroups[b].length - wallCatGroups[a].length);

    // Place each category's unassigned books directly onto its exact Wall-Mounted Shelf section
    sortedWallCats.forEach(catId => {
      wallCatGroups[catId].forEach((book, localIdx) => {
        const wsCoords = computeWallShelfSlotCoordinates(catId, localIdx);
        const slot = {
          isFloorStack: false,
          isWallShelf: true,
          tier: wsCoords.tierNum,
          shelfName: 'WALL_MOUNTED_SHELF_' + catId,
          row: 9,
          shelfNumber: 1,
          face: 'front',
          faceName: 'Wall Shelf',
          rack: wsCoords.tierNum,
          rackName: `Tier ${wsCoords.tierNum}`,
          bay: wsCoords.sectionNum || 1,
          bayName: getCategoryDisplayName(catId, true) || 'Wall Shelf',
          slotInBay: wsCoords.slotInTier,
          side: 'right',
          category: getCategoryDisplayName(book.category, true),
          position: wsCoords.position,
          rotation: wsCoords.rotation
        };
        const bookMesh = createBook3DMesh(book, slot);
        booksGroup.add(bookMesh);
      });
    });
  }

  console.log(`Placed ${placedBookIds.size} books on library shelves, ${unassignedBooks.length} unassigned books on Wall-Mounted Shelves.`);
}

/**
 * Returns X coordinate of the Right Wall's inner room-facing surface
 */
function getRightInnerWallX() {
  const distX = (state.roomArchitecture && state.roomArchitecture.wallDistance) || 0.80;
  return (6.642 + distX) - 0.080;
}

/**
 * Keeps Wall-Mounted Shelves attached flush to the Right Wall
 */
function syncWallMountedShelfPosition() {
  if (!state.wallMountedShelfGroups || state.wallMountedShelfGroups.length === 0) {
    // Legacy single shelf fallback
    if (state.wallMountedShelfGroup) {
      const targetX = getRightInnerWallX();
      if (Math.abs(state.wallMountedShelfGroup.position.x - targetX) > 0.0005) {
        state.wallMountedShelfGroup.position.x = targetX;
        return true;
      }
    }
    return false;
  }
  // Dynamic wall shelves are positioned on the back wall (Z axis), no X sync needed
  return false;
}

/**
 * Builds multiple Wall-Mounted Floating Bracket Shelves along the Back Wall
 * for ALL books without an assigned floor shelf category.
 * Each category group gets its own labeled section, sized to fit all its books.
 */
function buildAllWallMountedShelves() {
  if (!scene) return;

  // Remove any existing wall-mounted shelf groups
  const existing = scene.getObjectByName('WallMountedUncatShelf');
  if (existing) scene.remove(existing);
  if (state.wallMountedShelfGroups) {
    state.wallMountedShelfGroups.forEach(g => { if (g && g.parent) g.parent.remove(g); });
  }
  state.wallMountedShelfGroups = [];

  // Count unassigned books per category
  const assignedCats = new Set();
  (state.shelves || []).forEach(s => {
    if (s.hidden || s.type === 'wall') return;
    const fc = getShelfFaceCategory(s, 'front');
    const bc = getShelfFaceCategory(s, 'back');
    if (fc) assignedCats.add(fc);
    if (bc) assignedCats.add(bc);
  });

  const wallCatCounts = {};
  (state.books || []).forEach(book => {
    if (book.checkedOut) return;
    const cat = book.category || 'uncategorized';
    if (!assignedCats.has(cat)) {
      wallCatCounts[cat] = (wallCatCounts[cat] || 0) + 1;
    }
  });

  const sortedCats = Object.keys(wallCatCounts).sort((a, b) => wallCatCounts[b] - wallCatCounts[a]);
  if (sortedCats.length === 0) return;

  // totalBooks computed from wallCatCounts (unused — kept for reference)

  // Wall shelf parameters (6 tiers fits all ~1,777 unassigned books cleanly inside back wall)
  const TIERS = 6;                    // 6 tiers per section
  const BOOK_THICKNESS = getEffectiveBookThickness(null);       // Adjustable thin book spine (default 1.8cm)
  const BOOK_GAP = 0.002;             // Gap between books
  const SLOT_PITCH = BOOK_THICKNESS + BOOK_GAP;
  const SHELF_DEPTH_X = 0.26;         // Depth of plank
  const TIER_SPACING = 0.29;          // Vertical spacing between tiers
  const BASE_Y = 0.26;                // Bottom tier Y
  const SECTION_GAP = 0.08;           // Gap between category sections
  const MIN_SECTION_LEN = 0.28;       // Minimum section length

  const woodMat = (state.materialTargets.wood && state.materialTargets.wood[0])
    || new THREE.MeshStandardMaterial({ color: 0xa66f3e, roughness: 0.28, metalness: 0.08 });
  const steelMat = (state.materialTargets.steel && state.materialTargets.steel[0])
    || new THREE.MeshStandardMaterial({ color: 0x6b7280, roughness: 0.4, metalness: 0.45 });

  // Calculate section lengths proportional to book counts
  const slotsPerTier = (count) => Math.max(1, Math.ceil(count / TIERS));
  const sectionLen = (count) => Math.max(MIN_SECTION_LEN, slotsPerTier(count) * SLOT_PITCH + 0.06);

  // Total length needed along the back wall
  let totalLen = 0;
  sortedCats.forEach((cat, idx) => {
    totalLen += sectionLen(wallCatCounts[cat]) + (idx < sortedCats.length - 1 ? SECTION_GAP : 0);
  });

  // Ensure room width (wallDistance) is wide enough for all back-wall shelves
  const currentDist = (state.roomArchitecture && state.roomArchitecture.wallDistance) || 0.80;
  const currentLen = (state.roomArchitecture && state.roomArchitecture.wallLength) || 0.00;
  const wallHeight = (state.roomArchitecture && state.roomArchitecture.wallHeight) || 2.68;
  const currentInnerWidth = 2 * ((6.642 + currentDist) - 0.080);
  if (totalLen + 0.6 > currentInnerWidth) {
    const neededDist = Math.ceil(((totalLen + 0.6) / 2 - 6.642 + 0.080) * 100) / 100;
    if (neededDist > currentDist) {
      updateRoomDimensions(neededDist, currentLen, wallHeight, false);
    }
  }

  // Back wall runs along X axis at the room's back Z boundary
  const backWallZ = -((state.roomArchitecture && state.roomArchitecture.wallLength) || 0.00) - 7.1 + 0.12;

  // Build wall shelves along back wall starting from center aisle outward
  const startX = -totalLen / 2;
  let cursorX = startX;
  let globalSlotBase = 0;

  sortedCats.forEach((catId, secIdx) => {
    const bookCount = wallCatCounts[catId];
    const secLen = sectionLen(bookCount);
    const group = new THREE.Group();
    group.name = 'WallShelf_' + catId;

    // Position flush against back wall
    const secCenterX = cursorX + secLen / 2;
    group.position.set(secCenterX, 0, backWallZ);

    // Build shelf tiers
    const tierYs = [];
    for (let t = 0; t < TIERS; t++) {
      tierYs.push(BASE_Y + t * TIER_SPACING);
    }

    tierYs.forEach(ty => {
      // Wooden plank
      const plank = new THREE.Mesh(new THREE.BoxGeometry(secLen, 0.022, SHELF_DEPTH_X), woodMat);
      plank.position.set(0, ty, SHELF_DEPTH_X / 2);
      plank.castShadow = false;
      plank.receiveShadow = false;
      group.add(plank);

      // Steel end-stops
      [-secLen / 2 + 0.01, secLen / 2 - 0.01].forEach(ex => {
        const stop = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.22, SHELF_DEPTH_X - 0.02), steelMat);
        stop.position.set(ex, ty + 0.12, SHELF_DEPTH_X / 2);
        group.add(stop);
      });

      // Wall bracket arms (lightweight spacing)
      const bracketCount = Math.max(2, Math.ceil(secLen / 0.9));
      for (let bi = 0; bi < bracketCount; bi++) {
        const bx = -secLen / 2 + 0.06 + (bi / (bracketCount - 1)) * (secLen - 0.12);
        const arm = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.016, SHELF_DEPTH_X - 0.03), steelMat);
        arm.position.set(bx, ty - 0.016, SHELF_DEPTH_X / 2);
        group.add(arm);
        const brace = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.08, 0.02), steelMat);
        brace.position.set(bx, ty - 0.05, 0.015);
        group.add(brace);
      }
    });

    // Vertical mounting rails
    [-secLen / 2 + 0.03, secLen / 2 - 0.03].forEach(rx => {
      const railH = (TIERS - 1) * TIER_SPACING + 0.40;
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.03, railH, 0.02), steelMat);
      rail.position.set(rx, BASE_Y + railH / 2 - 0.10, 0.012);
      group.add(rail);
    });

    // Category label plate on top
    const topY = BASE_Y + (TIERS - 1) * TIER_SPACING + 0.30;
    const plateCanvas = document.createElement('canvas');
    const plateW = Math.max(256, Math.min(1024, Math.round(secLen * 512)));
    plateCanvas.width = plateW;
    plateCanvas.height = 128;
    const pCtx = plateCanvas.getContext('2d');
    pCtx.fillStyle = '#ffffff';
    pCtx.fillRect(0, 0, plateW, 128);
    pCtx.strokeStyle = '#94a3b8';
    pCtx.lineWidth = 3;
    pCtx.strokeRect(2, 2, plateW - 4, 124);
    pCtx.textAlign = 'center';
    pCtx.textBaseline = 'middle';
    pCtx.fillStyle = '#0f172a';
    const fontSize = Math.max(16, Math.min(36, Math.round(plateW / 14)));
    pCtx.font = `700 ${fontSize}px "Manrope", sans-serif`;
    const displayName = getCategoryDisplayName(catId, true) || catId;
    pCtx.fillText(displayName.substring(0, 30), plateW / 2, 48);
    pCtx.fillStyle = '#64748b';
    pCtx.font = `500 ${Math.round(fontSize * 0.7)}px "Manrope", sans-serif`;
    pCtx.fillText(`${bookCount} books`, plateW / 2, 92);

    const plateTex = new THREE.CanvasTexture(plateCanvas);
    plateTex.encoding = THREE.sRGBEncoding;
    const plateMat = new THREE.MeshStandardMaterial({ map: plateTex, roughness: 0.35, metalness: 0.0 });
    const plateMesh = new THREE.Mesh(new THREE.BoxGeometry(secLen * 0.8, 0.07, 0.01), plateMat);
    plateMesh.position.set(0, topY, SHELF_DEPTH_X + 0.01);
    group.add(plateMesh);

    scene.add(group);
    state.wallMountedShelfGroups.push(group);

    // Store section info for coordinate calculation
    group.userData = {
      catId: catId,
      secIdx: secIdx,
      secLen: secLen,
      tierYs: tierYs,
      globalSlotBase: globalSlotBase,
      slotsPerTier: slotsPerTier(bookCount),
      centerX: secCenterX,
      backWallZ: backWallZ,
      shelfDepth: SHELF_DEPTH_X,
      slotPitch: SLOT_PITCH
    };

    globalSlotBase += bookCount;
    cursorX += secLen + SECTION_GAP;
  });

  // Store total slot info for coordinate lookup (both array and by-category map)
  const sections = state.wallMountedShelfGroups.map(g => g.userData);
  const sectionsByCat = {};
  sections.forEach(sec => { sectionsByCat[sec.catId] = sec; });
  state._wallShelfLayout = {
    tiers: TIERS,
    tierSpacing: TIER_SPACING,
    baseY: BASE_Y,
    slotPitch: SLOT_PITCH,
    shelfDepth: SHELF_DEPTH_X,
    backWallZ: backWallZ,
    sections: sections,
    sectionsByCat: sectionsByCat,
    totalSlots: globalSlotBase
  };

  console.log(`Built ${state.wallMountedShelfGroups.length} wall-mounted shelf sections for ${globalSlotBase} books along back wall.`);

  // Legacy compat
  state.wallMountedShelfGroup = state.wallMountedShelfGroups[0] || null;
}

/**
 * Computes standing coordinates for unassigned books on the dynamic Wall-Mounted Shelves.
 * Books stand upright with spines facing outward into the room (+Z).
 */
function computeWallShelfSlotCoordinates(catId, localIdx) {
  const layout = state._wallShelfLayout;
  if (!layout || !layout.sections || layout.sections.length === 0) {
    // Fallback: simple grid along back wall
    const tierOrder = [
      { tierNum: 3, yPlank: 0.84 },
      { tierNum: 2, yPlank: 0.55 },
      { tierNum: 1, yPlank: 0.26 },
      { tierNum: 4, yPlank: 1.13 },
      { tierNum: 5, yPlank: 1.42 },
      { tierNum: 6, yPlank: 1.71 }
    ];
    const slotsPerTier = 40;
    const idx = typeof catId === 'number' ? catId : (localIdx || 0);
    const tierIdx = Math.floor(idx / slotsPerTier) % tierOrder.length;
    const slotInTier = idx % slotsPerTier;
    const tier = tierOrder[tierIdx];
    return {
      tierNum: tier.tierNum,
      sectionNum: 1,
      slotInTier: slotInTier + 1,
      position: new THREE.Vector3(
        -3 + slotInTier * 0.038,
        tier.yPlank + 0.014 + 0.12,
        -7.0
      ),
      rotation: new THREE.Euler(0, 0, 0)
    };
  }

  let secData = (layout.sectionsByCat && layout.sectionsByCat[catId]) || layout.sections[0];
  let idxInSec = typeof localIdx === 'number' ? localIdx : 0;

  const tierIdx = Math.floor(idxInSec / secData.slotsPerTier) % layout.tiers;
  const slotInTier = idxInSec % secData.slotsPerTier;
  const tierY = layout.baseY + tierIdx * layout.tierSpacing;

  // X position within section: centered, spaced by slot pitch
  const halfSecLen = secData.secLen / 2;
  const xInSec = -halfSecLen + 0.03 + slotInTier * layout.slotPitch;
  const xWorld = secData.centerX + xInSec;
  const yWorld = tierY + 0.014 + 0.1025;
  const zWorld = secData.backWallZ + layout.shelfDepth / 2;

  return {
    tierNum: tierIdx + 1,
    sectionNum: secData.secIdx + 1,
    slotInTier: slotInTier + 1,
    position: new THREE.Vector3(xWorld, yWorld, zWorld),
    rotation: new THREE.Euler(0, 0, 0)  // Spine faces +Z (into room)
  };
}

// ==========================================================================
// Camera Flight Walkthrough & Book Lift Animation
// ==========================================================================
/**
 * Builds inflated 2D axis-aligned shelf obstacle rectangles (x, z) from all visible shelves.
 */
function getShelfObstacles2D(padX = 0.16, padZ = 0.14) {
  const obs = [];
  (state.shelves || []).forEach(s => {
    if (s.hidden || !s.three_pos) return;
    const hw = (s.is_half ? 0.493 : 0.942) + padX;
    const cx = s.three_pos[0];
    const zMin = s.three_pos[2] - 0.031 - padZ;
    const zMax = s.three_pos[2] + 0.589 + padZ;
    obs.push({ minX: cx - hw, maxX: cx + hw, minZ: zMin, maxZ: zMax });
  });
  return obs;
}

function isPointBlocked2D(x, z, obs) {
  for (let i = 0; i < obs.length; i++) {
    const b = obs[i];
    if (x > b.minX && x < b.maxX && z > b.minZ && z < b.maxZ) return true;
  }
  return false;
}

function segmentIntersectsBox2D(x1, z1, x2, z2, b) {
  let t0 = 0.0;
  let t1 = 1.0;
  const dx = x2 - x1;
  const dz = z2 - z1;
  const checks = [
    [-dx, x1 - b.minX],
    [dx, b.maxX - x1],
    [-dz, z1 - b.minZ],
    [dz, b.maxZ - z1]
  ];
  for (let i = 0; i < 4; i++) {
    const p = checks[i][0];
    const q = checks[i][1];
    if (Math.abs(p) < 1e-8) {
      if (q <= 0) return false;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return false;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return false;
        if (r < t1) t1 = r;
      }
    }
  }
  return t0 < t1;
}

function hasClearPath2D(x1, z1, x2, z2, obs) {
  for (let i = 0; i < obs.length; i++) {
    if (segmentIntersectsBox2D(x1, z1, x2, z2, obs[i])) return false;
  }
  return true;
}

/**
 * Context-aware shortest walkable path around shelf rows from ANY current camera position
 * (manual walk, another book, floor stack, or aisle) to finalCamPos.
 */
function computeSmartCameraWaypoints(startX, startZ, startY, endX, endZ, endY) {
  const obs = getShelfObstacles2D(0.15, 0.13);
  if (hasClearPath2D(startX, startZ, endX, endZ, obs)) {
    return [{ x: endX, y: endY, z: endZ }];
  }

  const aisleZs = [-6.95, -5.34, -3.85, -2.36, -0.87, 0.62, 2.11, 3.60, 5.09, 6.62];
  const corridorXs = [0, -2.25, 2.25, -4.75, 4.75];
  const findNearestOpenZ = (x, z) => {
    let bestZ = aisleZs[0];
    let bestD = Infinity;
    aisleZs.forEach(az => {
      if (!isPointBlocked2D(x, az, obs)) {
        const d = Math.abs(az - z);
        if (d < bestD) { bestD = d; bestZ = az; }
      }
    });
    return bestZ;
  };

  const nodes = [];
  const addNode = (x, z) => {
    for (let i = 0; i < nodes.length; i++) {
      if (Math.hypot(nodes[i].x - x, nodes[i].z - z) < 0.08) return i;
    }
    nodes.push({ x, z });
    return nodes.length - 1;
  };

  const startIdx = addNode(startX, startZ);
  const endIdx = addNode(endX, endZ);

  // Add start & end local aisle exits + central spine intersections
  const startAisleZ = findNearestOpenZ(startX, startZ);
  const endAisleZ = findNearestOpenZ(endX, endZ);
  addNode(startX, startAisleZ);
  addNode(endX, endAisleZ);
  addNode(0, startAisleZ);
  addNode(0, endAisleZ);
  addNode(0, startZ);
  addNode(0, endZ);

  aisleZs.forEach(az => {
    corridorXs.forEach(cx => {
      if (!isPointBlocked2D(cx, az, obs)) addNode(cx, az);
    });
  });

  // Relaxed exit obstacle check ONLY for direct boundary edges touching start/end
  const edgeObs = getShelfObstacles2D(0.08, 0.08);
  const n = nodes.length;
  const dist = new Array(n).fill(Infinity);
  const prev = new Array(n).fill(-1);
  const visited = new Array(n).fill(false);
  dist[startIdx] = 0;

  for (let step = 0; step < n; step++) {
    let u = -1;
    let minD = Infinity;
    for (let i = 0; i < n; i++) {
      if (!visited[i] && dist[i] < minD) {
        minD = dist[i];
        u = i;
      }
    }
    if (u === -1 || u === endIdx) break;
    visited[u] = true;

    for (let v = 0; v < n; v++) {
      if (visited[v] || u === v) continue;
      const d = Math.hypot(nodes[u].x - nodes[v].x, nodes[u].z - nodes[v].z);
      const isEndpoint = u === startIdx || u === endIdx || v === startIdx || v === endIdx;
      const checkObs = isEndpoint ? edgeObs : obs;
      if (hasClearPath2D(nodes[u].x, nodes[u].z, nodes[v].x, nodes[v].z, checkObs)) {
        if (dist[u] + d < dist[v]) {
          dist[v] = dist[u] + d;
          prev[v] = u;
        }
      }
    }
  }

  // Fallback corridor route if completely boxed in
  if (prev[endIdx] === -1) {
    return [
      { x: 0, y: 1.55, z: startAisleZ },
      { x: 0, y: 1.55, z: endZ },
      { x: endX, y: endY, z: endZ }
    ];
  }

  const rawPath = [];
  for (let at = endIdx; at !== -1; at = prev[at]) rawPath.unshift(nodes[at]);

  // String-pulling greedy shortcut pass so corners stay crisp with zero zigzags
  const cleanPts = [];
  let cursor = 0;
  while (cursor < rawPath.length - 1) {
    let nextIdx = cursor + 1;
    for (let probe = rawPath.length - 1; probe > cursor + 1; probe--) {
      if (hasClearPath2D(rawPath[cursor].x, rawPath[cursor].z, rawPath[probe].x, rawPath[probe].z, obs)) {
        nextIdx = probe;
        break;
      }
    }
    const pt = rawPath[nextIdx];
    const isFinal = nextIdx === rawPath.length - 1;
    cleanPts.push({
      x: pt.x,
      y: isFinal ? endY : 1.52,
      z: pt.z
    });
    cursor = nextIdx;
  }
  return cleanPts.length > 0 ? cleanPts : [{ x: endX, y: endY, z: endZ }];
}

/**
 * Context-aware animated camera flight from current position to any book (shelf OR floor stack),
 * routing smoothly around shelf rows and lifting the book out cleanly!
 */
function focusOnBook(bookMesh) {
  if (state.isNavigating) return;
  state.isNavigating = true;
  bookMesh.matrixAutoUpdate = true;

  if (state.focusedBookMesh && state.focusedBookMesh !== bookMesh) {
    putBackBook(false);
  }

  sfx.playSwoosh();
  upgradeBookMeshTextures(bookMesh);
  const bookData = bookMesh.userData.book;
  const slotData = bookMesh.userData.slot;

  const banner = document.getElementById('nav-banner');
  const navTitle = document.getElementById('nav-target-title');
  const navCoords = document.getElementById('nav-target-coords');
  const isWallShelf = Boolean(slotData && slotData.isWallShelf);
  const isFloorStack = Boolean(slotData && slotData.isFloorStack);
  const isBack = !isWallShelf && !isFloorStack && (slotData.face === 'back' || (bookMesh.rotation && Math.abs(bookMesh.rotation.y) > 1.5));

  const sideText = slotData.side === 'left'
    ? (window.t ? window.t('wing_left_short') : 'Left')
    : (window.t ? window.t('wing_right_short') : 'Right');
  const faceText = isBack
    ? (window.t ? window.t('opt_back') : 'Back')
    : (window.t ? window.t('opt_front') : 'Front');
  const movingSuffix = window.t ? window.t('moving_to_suffix') : '...';

  navTitle.textContent = `${bookData.title}`;
  if (isWallShelf) {
    const wsLbl = window.t ? window.t('wall_shelf_short') : 'Wall Shelf';
    const tierLbl = window.t ? window.t('tier_prefix') : 'Tier';
    navCoords.textContent = `${wsLbl} • ${tierLbl} ${slotData.tier || slotData.rack} • Slot ${slotData.slotInBay} ${movingSuffix}`;
  } else if (isFloorStack) {
    const stackLbl = window.t ? window.t('floor_stack_short') : 'Corner Floor Stack';
    navCoords.textContent = `${stackLbl} • Pile ${slotData.stackPile} • Level ${slotData.stackLevel} ${movingSuffix}`;
  } else {
    navCoords.textContent = `${sideText} • Row ${slotData.row} • ${faceText} • ${slotData.rackName} ${movingSuffix}`;
  }
  if (banner) banner.style.display = 'flex';

  const targetPos = bookMesh.userData.originalPosition.clone();

  let camY = 1.05;
  if (isWallShelf) {
    camY = THREE.MathUtils.clamp(targetPos.y + 0.04, 0.85, 1.95);
  } else if (isFloorStack) {
    camY = Math.max(0.84, targetPos.y + 0.56);
  } else {
    const rNum = slotData.rack || 3;
    if (rNum <= 1) camY = 0.42;
    else if (rNum === 2) camY = 0.72;
    else if (rNum === 3) camY = 1.05;
    else if (rNum === 4) camY = 1.42;
    else if (rNum >= 5) camY = 1.78;
  }

  let finalCamPos;
  if (isWallShelf) {
    // Stand comfortably in Front-Right open bay facing +X toward the Wall-Mounted Shelf
    finalCamPos = new THREE.Vector3(targetPos.x - 0.92, camY, targetPos.z);
  } else if (isFloorStack) {
    finalCamPos = new THREE.Vector3(Math.max(4.45, targetPos.x - 0.75), camY, Math.min(6.90, targetPos.z + 0.68));
  } else {
    const walkwayZ = isBack ? (targetPos.z - 0.85) : (targetPos.z + 0.85);
    finalCamPos = new THREE.Vector3(targetPos.x, camY, walkwayZ);
  }
  const lookAtTarget = targetPos.clone();

  controls.enabled = false;
  state.isOverviewMode = false;

  const tl = gsap.timeline({
    onComplete: () => {
      state.isNavigating = false;
      if (banner) banner.style.display = 'none';
      controls.enabled = true;
      controls.target.copy(lookAtTarget);
      animateBookLift(bookMesh);
    }
  });

  const isOutside = camera.position.z > 7.4;
  if (isOutside) {
    document.body.classList.remove('at-entrance');
    const overlay = document.getElementById('entrance-gate-overlay');
    if (overlay) overlay.classList.add('hidden');
    if (doorHingePivot && !isDoorOpen) {
      tl.call(() => sfx.playDoorLatch(), null, 0);
      if (doorHandlePivot) {
        tl.to(doorHandlePivot.rotation, { z: -0.42, duration: 0.25, ease: 'power1.inOut' }, 0);
        tl.to(doorHandlePivot.rotation, { z: 0, duration: 0.2, ease: 'back.out(2)' }, 0.5);
      }
      tl.call(() => sfx.playDoorCreak(), null, 0.25);
      tl.to(doorHingePivot.rotation, {
        y: -Math.PI * 0.48,
        duration: 1.0,
        ease: 'power2.inOut'
      }, 0.25);
      isDoorOpen = true;
      updateDoorButtonUI();
    }
    tl.to(camera.position, {
      x: 0, y: 1.60, z: 6.75,
      duration: 0.75,
      ease: 'power2.inOut',
      onUpdate: () => controls.update()
    }, 0.45);
    tl.to(controls.target, {
      x: 0, y: 1.40, z: 4.5,
      duration: 0.75,
      ease: 'power2.out',
      onUpdate: () => controls.update()
    }, 0.45);
  }

  if (state.cameraMode === 'free') {
    tl.to(camera.position, {
      x: finalCamPos.x,
      y: finalCamPos.y,
      z: finalCamPos.z,
      duration: 1.5,
      ease: 'power2.inOut',
      onUpdate: () => controls.update()
    }, isOutside ? '>0' : 0);

    tl.to(controls.target, {
      x: lookAtTarget.x,
      y: lookAtTarget.y,
      z: lookAtTarget.z,
      duration: 1.5,
      ease: 'power2.inOut',
      onUpdate: () => controls.update()
    }, '<');
  } else {
    const startX = isOutside ? 0 : camera.position.x;
    const startZ = isOutside ? 6.75 : camera.position.z;
    const startY = isOutside ? 1.60 : camera.position.y;
    const waypoints = computeSmartCameraWaypoints(startX, startZ, startY, finalCamPos.x, finalCamPos.z, finalCamPos.y);

    let prevX = startX;
    let prevZ = startZ;

    waypoints.forEach((wp, idx) => {
      const segDist = Math.hypot(wp.x - prevX, wp.z - prevZ);
      const isFinal = idx === waypoints.length - 1;
      const segDur = Math.max(0.38, Math.min(1.15, segDist * 0.24 + (isFinal ? 0.22 : 0)));

      // Look ahead in walking direction for turns, smoothly turn head onto the book on final approach
      let lookX = lookAtTarget.x;
      let lookY = lookAtTarget.y;
      let lookZ = lookAtTarget.z;
      if (!isFinal) {
        const dirLen = Math.max(0.01, segDist);
        lookX = wp.x + ((wp.x - prevX) / dirLen) * 1.4;
        lookY = 1.42;
        lookZ = wp.z + ((wp.z - prevZ) / dirLen) * 1.4;
      }

      // posLabel removed (unused)
      const easeType = waypoints.length === 1 ? 'power2.inOut' : (isFinal ? 'power2.out' : (idx === 0 ? 'power2.in' : 'none'));

      tl.to(camera.position, {
        x: wp.x,
        y: wp.y,
        z: wp.z,
        duration: segDur,
        ease: easeType,
        onUpdate: () => controls.update()
      }, (idx === 0 && isOutside) ? '>0' : (idx === 0 ? 0 : '>'));

      tl.to(controls.target, {
        x: lookX,
        y: lookY,
        z: lookZ,
        duration: Math.max(0.32, segDur * 0.9),
        ease: 'power2.out',
        onUpdate: () => controls.update()
      }, '<');

      prevX = wp.x;
      prevZ = wp.z;
    });
  }
}

/**
 * Lifts book out of the shelf row OR off the floor stack and rotates to face user!
 */
function animateBookLift(bookMesh) {
  state.focusedBookMesh = bookMesh;
  sfx.playSlide();

  const originalPos = bookMesh.userData.originalPosition.clone();
  const originalRot = bookMesh.userData.originalRotation.clone();
  const isFloor = Boolean(bookMesh.userData.slot && bookMesh.userData.slot.isFloorStack);
  const isWallShelf = Boolean(bookMesh.userData.slot && bookMesh.userData.slot.isWallShelf);
  const isBack = !isFloor && !isWallShelf && ((bookMesh.userData.slot && bookMesh.userData.slot.face === 'back') || Math.abs(originalRot.y) > 1.5);
  const zSign = isBack ? -1 : +1;

  const cameraDir = new THREE.Vector3();
  camera.getWorldDirection(cameraDir);

  const floatPos = camera.position.clone().add(cameraDir.clone().multiplyScalar(0.62));
  floatPos.y -= 0.04;

  bookMesh.rotation.order = 'XYZ';

  if (isWallShelf) {
    gsap.timeline()
      .to(bookMesh.position, {
        x: originalPos.x - 0.16, // slide straight inward off Right Wall shelf into room
        duration: 0.35,
        ease: 'power2.out'
      })
      .to(bookMesh.position, {
        y: originalPos.y + 0.10,
        duration: 0.32,
        ease: 'back.out(1.4)'
      }, '-=0.1')
      .to(bookMesh.position, {
        x: floatPos.x,
        y: floatPos.y,
        z: floatPos.z,
        duration: 0.72,
        ease: 'power3.out'
      }, '-=0.1')
      .to(bookMesh.rotation, {
        x: 0.05,
        y: camera.rotation.y + 0.55,
        z: 0.02,
        duration: 0.72,
        ease: 'power3.out'
      }, '-=0.72');
  } else if (isFloor) {
    gsap.timeline()
      .to(bookMesh.position, {
        y: originalPos.y + 0.18,
        duration: 0.35,
        ease: 'power2.out'
      })
      .to(bookMesh.position, {
        x: floatPos.x,
        y: floatPos.y,
        z: floatPos.z,
        duration: 0.72,
        ease: 'power3.out'
      })
      .to(bookMesh.rotation, {
        x: 0.06,
        y: camera.rotation.y + 0.55,
        z: 0.02,
        duration: 0.72,
        ease: 'power3.out'
      }, '<');
  } else {
    gsap.timeline()
      .to(bookMesh.position, {
        z: originalPos.z + zSign * 0.16,
        duration: 0.35,
        ease: 'power2.out'
      })
      .to(bookMesh.position, {
        y: originalPos.y + 0.14,
        duration: 0.35,
        ease: 'back.out(1.4)'
      }, '-=0.1')
      .to(bookMesh.position, {
        x: floatPos.x,
        y: floatPos.y,
        z: floatPos.z,
        duration: 0.75,
        ease: 'power3.out'
      }, '-=0.1')
      .to(bookMesh.rotation, {
        x: 0.05,
        y: camera.rotation.y + (isBack ? -0.55 : 0.55),
        z: 0.03,
        duration: 0.75,
        ease: 'power3.out'
      }, '-=0.75');
  }

  showBookInspectCard(bookMesh.userData.book, bookMesh.userData.slot);
}

/**
 * Returns the currently focused book smoothly back into its shelf slot OR floor pile
 */
function putBackBook(keepStandingNear = true) {
  if (!state.focusedBookMesh) return;

  const bookMesh = state.focusedBookMesh;
  const originalPos = bookMesh.userData.originalPosition;
  const originalRot = bookMesh.userData.originalRotation;
  const isFloor = Boolean(bookMesh.userData.slot && bookMesh.userData.slot.isFloorStack);
  const isWallShelf = Boolean(bookMesh.userData.slot && bookMesh.userData.slot.isWallShelf);
  const isBack = !isFloor && !isWallShelf && ((bookMesh.userData.slot && bookMesh.userData.slot.face === 'back') || Math.abs(originalRot.y) > 1.5);
  const zSign = isBack ? -1 : +1;

  sfx.playSlide();

  const finishPutBack = () => {
    if (originalRot.order) bookMesh.rotation.order = originalRot.order;
    if (state.books && state.books.length > 150) {
      bookMesh.matrixAutoUpdate = false;
      bookMesh.updateMatrix();
    }
    state.focusedBookMesh = null;
    hideBookInspectCard();
  };

  if (isWallShelf) {
    gsap.timeline({ onComplete: finishPutBack })
      .to(bookMesh.position, {
        x: originalPos.x - 0.16,
        y: originalPos.y + 0.10,
        z: originalPos.z,
        duration: 0.62,
        ease: 'power2.inOut'
      })
      .to(bookMesh.rotation, {
        x: originalRot.x,
        y: originalRot.y,
        z: originalRot.z,
        duration: 0.62,
        ease: 'power2.inOut'
      }, '-=0.62')
      .to(bookMesh.position, {
        y: originalPos.y,
        duration: 0.28,
        ease: 'power2.in'
      })
      .to(bookMesh.position, {
        x: originalPos.x,
        duration: 0.25,
        ease: 'power2.out'
      });
  } else if (isFloor) {
    gsap.timeline({ onComplete: finishPutBack })
      .to(bookMesh.position, {
        x: originalPos.x,
        y: originalPos.y + 0.18,
        z: originalPos.z,
        duration: 0.60,
        ease: 'power2.inOut'
      })
      .to(bookMesh.rotation, {
        x: originalRot.x,
        y: originalRot.y,
        z: originalRot.z,
        duration: 0.55,
        ease: 'power2.inOut',
        onComplete: () => { if (originalRot.order) bookMesh.rotation.order = originalRot.order; }
      }, '<')
      .to(bookMesh.position, {
        y: originalPos.y,
        duration: 0.28,
        ease: 'power2.in'
      });
  } else {
    gsap.timeline({ onComplete: finishPutBack })
      .to(bookMesh.position, {
        x: originalPos.x,
        y: originalPos.y + 0.14,
        z: originalPos.z + zSign * 0.16,
        duration: 0.65,
        ease: 'power2.inOut'
      })
      .to(bookMesh.rotation, {
        x: originalRot.x,
        y: originalRot.y,
        z: originalRot.z,
        duration: 0.65,
        ease: 'power2.inOut'
      }, '-=0.65')
      .to(bookMesh.position, {
        y: originalPos.y,
        duration: 0.3,
        ease: 'power2.in'
      })
      .to(bookMesh.position, {
        z: originalPos.z,
        duration: 0.25,
        ease: 'power2.out'
      });
  }

  // Stay right in the aisle comfortably at eye height (never forcefully yank camera back to the doorway!)
  if (keepStandingNear && !isFloor) {
    gsap.to(camera.position, {
      y: 1.48,
      duration: 0.85,
      ease: 'power2.out',
      onUpdate: () => controls && controls.update()
    });
  }
}

// ==========================================================================
// 3D Canvas Click Handler (Click book, shelf, or category sign)
// ==========================================================================
function onCanvasClick(event) {
  // If clicking on UI overlay, ignore
  if (event.target.closest('.top-bar, .category-bar, .entrance-hero, .modal-backdrop, .book-inspect-card, .shelf-inspect-card, .walk-nav-pad, .floating-bag-pill')) {
    return;
  }

  // If user was dragging mouse to rotate view, ignore click (prevents accidental jumps when looking around)
  const pPos = window.pointerDownPos || { x: event.clientX, y: event.clientY };
  const pTime = window.pointerDownTime || 0;
  const dragDist = Math.hypot(event.clientX - pPos.x, event.clientY - pPos.y);
  if (dragDist > 6 || (pTime > 0 && Date.now() - pTime > 600)) {
    return;
  }

  mouse.x = (event.clientX / window.innerWidth) * 2 - 1;
  mouse.y = -(event.clientY / window.innerHeight) * 2 + 1;

  raycaster.setFromCamera(mouse, camera);

  if (!raycaster || !camera) return;

  // At entrance: plaque click toggles close-up zoom; anywhere else opens door & enters
  if (document.body.classList.contains('at-entrance') || !isDoorOpen) {
    handleEntrancePointerClick(event.clientX, event.clientY);
    return;
  }

  // 0. Check if entrance door was clicked
  if (doorModel) {
    const doorIntersects = raycaster.intersectObjects(doorModel.children, true);
    if (doorIntersects.length > 0) {
      if (state.editingSticker) finishInlineStickerEdit(true);
      if (isDoorOpen && camera.position.z <= 7.4) {
        closeDoorAndExit();
      } else {
        openDoorAndEnter();
      }
      return;
    }
  }

  // 1. Check if a 3D book was clicked
  const bookIntersects = (booksGroup && booksGroup.children) ? raycaster.intersectObjects(booksGroup.children).filter(h => h.object.visible) : [];
  if (bookIntersects.length > 0) {
    const clickedMesh = bookIntersects[0].object;
    if (clickedMesh.userData && clickedMesh.userData.isBook) {
      if (state.editingSticker) finishInlineStickerEdit(true);
      if (state.focusedBookMesh === clickedMesh) {
        sfx.playClick();
        putBackBook(true);
        return;
      }
      if (state.focusedBookMesh) {
        putBackBook(false);
      }
      const shelfCard = document.getElementById('shelf-inspect-card');
      if (shelfCard) shelfCard.style.display = 'none';
      focusOnBook(clickedMesh);
      return;
    }
  }

  // 2. Check if a 3D white sticker was clicked FIRST (prioritize label meshes over wood trim on scaled shelves!)
  if (state.shelfLabelMeshList && state.shelfLabelMeshList.length > 0) {
    const labelHits = raycaster.intersectObjects(state.shelfLabelMeshList, false);
    for (let i = 0; i < labelHits.length; i++) {
      const hit = labelHits[i];
      const obj = hit.object;
      if (!obj || !obj.visible) continue;
      const sName = obj.userData && obj.userData.shelfName;
      const targetShelf = sName ? (state.shelfMap[sName] || state.shelves.find(s => s.name === sName)) : null;
      if (!targetShelf || targetShelf.hidden) continue;

      let clickedFace = 'front';
      if (hit.face && Array.isArray(obj.material)) {
        clickedFace = hit.face.materialIndex === 0 ? 'back' : 'front';
      } else {
        const centerZ = targetShelf.three_pos[2] + 0.279;
        clickedFace = hit.point.z >= centerZ ? 'front' : 'back';
      }
      sfx.playClick();
      if (state.focusedBookMesh) putBackBook(false);
      startInlineStickerEdit(targetShelf, clickedFace);
      return;
    }
  }

  // 2b. Fallback check on libraryModel (wood/shelf body clicked closes any active sticker edit)
  if (state.libraryModel) {
    const hits = raycaster.intersectObjects(state.libraryModel.children, true);
    for (let i = 0; i < hits.length; i++) {
      const hit = hits[i];
      const obj = hit.object;
      if (!obj || !obj.isMesh || !obj.visible) continue;

      let sName = obj.userData && obj.userData.shelfName;
      if (!sName) {
        let p = obj;
        while (p && p !== state.libraryModel) {
          if (p.name && (p.name.startsWith('Left_') || p.name.startsWith('Right_')) && !p.name.endsWith('_Model')) {
            sName = p.name;
            break;
          }
          p = p.parent;
        }
      }

      if (sName) {
        const targetShelf = state.shelves.find(s => s.name === sName || sName.startsWith(s.name) || s.name.startsWith(sName));
        if (targetShelf && targetShelf.hidden) continue; // Ignore hidden shelves cleanly

        if (targetShelf && obj.userData && obj.userData.isLabelMesh) {
          let clickedFace = 'front';
          if (hit.face && Array.isArray(obj.material)) {
            clickedFace = hit.face.materialIndex === 0 ? 'back' : 'front';
          } else {
            const centerZ = targetShelf.three_pos[2] + 0.279;
            clickedFace = hit.point.z >= centerZ ? 'front' : 'back';
          }
          sfx.playClick();
          if (state.focusedBookMesh) putBackBook(false);
          startInlineStickerEdit(targetShelf, clickedFace);
          return;
        }
        // Wood/shelf body clicked: do NOT open any side panel (handled via Miniature Settings)
        if (targetShelf) {
          if (state.editingSticker) finishInlineStickerEdit(true);
          return;
        }
      }
    }
  }

  // 3. Any other click closes active inline edit before floor walk
  if (state.editingSticker) {
    finishInlineStickerEdit(true);
  }

  // 4. Check if Floor Tile was clicked (Tap on tile to walk directly to that spot)
  if (state.roomArchitecture.floor) {
    const floorIntersects = raycaster.intersectObject(state.roomArchitecture.floor, false);
    if (floorIntersects.length > 0) {
      const pt = floorIntersects[0].point;
      // If outside, open door and walk in
      if (!isDoorOpen || camera.position.z > 7.4) {
        openDoorAndEnter();
        return;
      }
      sfx.playSlide();
      
      const maxX = (state.roomArchitecture.wallDistance || 0.80) + 6.2;
      const maxZ = 6.8;
      const minZ = -((state.roomArchitecture.wallLength || 0.00) + 7.1);
      const targetX = THREE.MathUtils.clamp(pt.x, -maxX, maxX);
      const targetZ = THREE.MathUtils.clamp(pt.z, minZ, maxZ);

      // Current camera view direction vector
      const currentDir = new THREE.Vector3();
      camera.getWorldDirection(currentDir);
      currentDir.y = 0;
      if (currentDir.lengthSq() < 0.01) currentDir.set(0, 0, -1);
      currentDir.normalize();

      gsap.to(camera.position, {
        x: targetX,
        y: 1.55,
        z: targetZ,
        duration: 1.1,
        ease: 'power2.inOut',
        onUpdate: () => controls.update()
      });
      gsap.to(controls.target, {
        x: targetX + currentDir.x * 2.5,
        y: 1.30,
        z: targetZ + currentDir.z * 2.5,
        duration: 1.1,
        ease: 'power2.out',
        onUpdate: () => controls.update()
      });

      const shelfCard = document.getElementById('shelf-inspect-card');
      if (shelfCard) shelfCard.style.display = 'none';
      highlightActiveShelf(null);
      return;
    }
  }

  // If clicked empty space, hide shelf card and remove active shelf highlight
  const shelfCard = document.getElementById('shelf-inspect-card');
  if (shelfCard) shelfCard.style.display = 'none';
  highlightActiveShelf(null);
}

// ==========================================================================
// 3-Line Menu Drawer Categories Population
// ==========================================================================
function navigateToCategory(catId) {
  const cat = state.categories.find(c => c.id === catId);
  let shelf = state.shelves.find(s =>
    !s.hidden && (
      getShelfFaceCategory(s, 'front') === catId ||
      getShelfFaceCategory(s, 'back') === catId ||
      s.category === catId
    )
  );
  if (!shelf && cat) {
    shelf = state.shelves.find(s => !s.hidden && s.side === cat.side && cat.rows && cat.rows.includes(s.row));
  }
  if (!shelf) {
    // If unassigned/wall-shelf books exist for this category, glide to the first book in that category
    const stackBook = findBookMesh(m => m.userData && m.userData.book && m.userData.book.category === catId);
    if (stackBook) {
      focusOnBook(stackBook);
    }
    return;
  }

  const sx = getLibraryShelfScale();
  const sy = getLibraryShelfHeightScale();
  const frontCat = getShelfFaceCategory(shelf, 'front');
  const backCat = getShelfFaceCategory(shelf, 'back');
  const isBack = backCat === catId && frontCat !== catId;
  const centerZ = shelf.three_pos[2] + 0.279;
  const camX = shelf._autoPosX !== undefined ? shelf._autoPosX : (shelf.three_pos[0] * sx);
  const camZ = isBack ? (centerZ - 0.85) : (centerZ + 0.85);
  const targetLook = new THREE.Vector3(camX, 1.45 * sy, centerZ);

  if (camera && controls) {
    state.isOverviewMode = false;
    const waypoints = state.cameraMode === 'free'
      ? [{ x: camX, y: 1.55, z: camZ }]
      : computeSmartCameraWaypoints(camera.position.x, camera.position.z, camera.position.y, camX, camZ, 1.55);
    const tl = gsap.timeline({ onComplete: () => { controls.target.copy(targetLook); } });
    let px = camera.position.x;
    let pz = camera.position.z;
    waypoints.forEach((wp, idx) => {
      const d = Math.hypot(wp.x - px, wp.z - pz);
      const dur = Math.max(0.35, Math.min(1.0, d * 0.22));
      const isFinal = idx === waypoints.length - 1;
      const lx = isFinal ? targetLook.x : wp.x + ((wp.x - px) / Math.max(0.01, d)) * 1.4;
      const lz = isFinal ? targetLook.z : wp.z + ((wp.z - pz) / Math.max(0.01, d)) * 1.4;
      tl.to(camera.position, { x: wp.x, y: wp.y, z: wp.z, duration: dur, ease: isFinal ? 'power2.out' : 'none', onUpdate: () => controls.update() });
      tl.to(controls.target, { x: lx, y: isFinal ? targetLook.y : 1.42, z: lz, duration: dur * 0.9, ease: 'power2.out', onUpdate: () => controls.update() }, '<');
      px = wp.x;
      pz = wp.z;
    });
  }
}

function populateDrawerCategories(filterText = '') {
  const container = document.getElementById('drawer-categories-list');
  if (!container) return;
  const searchEl = document.getElementById('drawer-category-search');
  const countEl = document.getElementById('drawer-cat-count');
  const q = (filterText || (searchEl ? searchEl.value : '') || '').trim().toLowerCase();

  const filtered = (state.categories || []).filter(cat => {
    if (!q) return true;
    const catTitle = getCategoryDisplayName(cat.id, false).toLowerCase();
    const shortCat = getCategoryDisplayName(cat.id, true).toLowerCase();
    const numStr = cat.diagram_number ? `#${cat.diagram_number}` : '';
    return catTitle.includes(q) || shortCat.includes(q) || numStr.includes(q);
  });

  if (countEl) countEl.textContent = String(filtered.length);

  container.innerHTML = filtered.map(cat => {
    const numText = cat.diagram_number ? `#${cat.diagram_number}` : '';
    const catTitle = getCategoryDisplayName(cat.id, false);
    const shortCat = getCategoryDisplayName(cat.id, true);
    const isActive = state.currentCategory === cat.id;
    return `
      <button type="button" class="drawer-cat-chip${isActive ? ' active' : ''}" data-category="${cat.id}" title="${catTitle}">
        <span class="drawer-cat-dot" style="background: ${cat.color || '#B45309'};"></span>
        <span class="drawer-cat-text">
          ${numText ? `<span class="drawer-cat-num">${numText}</span>` : ''}
          <span class="drawer-cat-name">${shortCat}</span>
        </span>
      </button>
    `;
  }).join('');

  container.querySelectorAll('.drawer-cat-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      sfx.playClick();
      const catId = chip.dataset.category;
      state.isOverviewMode = false;
      navigateToCategory(catId);
      populateDrawerCategories();
      const menuDrawer = document.getElementById('menu-drawer');
      const menuBackdrop = document.getElementById('menu-drawer-backdrop');
      if (menuDrawer) menuDrawer.classList.remove('active');
      if (menuBackdrop) menuBackdrop.classList.remove('active');
    });
  });
}

(function initEditorialDrawerControls() {
  const setup = () => {
    const drawer = document.getElementById('menu-drawer');
    const lightBtn = document.getElementById('theme-light-btn');
    const darkBtn = document.getElementById('theme-dark-btn');
    const fontSel = document.getElementById('font-family-select');
    const searchInput = document.getElementById('drawer-category-search');

    const applyDrawerTheme = (isNight, persist = true) => {
      document.documentElement.classList.toggle('ed-night-app', isNight);
      if (drawer) drawer.classList.toggle('ed-night', isNight);
      if (lightBtn) {
        lightBtn.classList.toggle('active', !isNight);
        lightBtn.setAttribute('aria-pressed', String(!isNight));
      }
      if (darkBtn) {
        darkBtn.classList.toggle('active', isNight);
        darkBtn.setAttribute('aria-pressed', String(isNight));
      }
      if (persist) localStorage.setItem('smart_library_drawer_theme', isNight ? 'night' : 'paper');
    };

    const savedTheme = localStorage.getItem('smart_library_drawer_theme');
    applyDrawerTheme(savedTheme === 'night', false);

    if (lightBtn) lightBtn.addEventListener('click', () => { sfx.playClick(); applyDrawerTheme(false, true); });
    if (darkBtn) darkBtn.addEventListener('click', () => { sfx.playClick(); applyDrawerTheme(true, true); });

    const applyDrawerFont = (fontName, persist = true) => {
      if (fontName) {
        document.documentElement.style.setProperty('--font-main', `"${fontName}", sans-serif`);
        document.body.style.fontFamily = `"${fontName}", sans-serif`;
      }
      if (drawer && fontName) {
        drawer.style.fontFamily = `"${fontName}", sans-serif`;
      }
      if (fontSel && fontName) fontSel.value = fontName;
      if (persist && fontName) localStorage.setItem('smart_library_drawer_font', fontName);
    };

    const savedFont = localStorage.getItem('smart_library_drawer_font');
    if (savedFont) applyDrawerFont(savedFont, false);

    if (fontSel) {
      fontSel.addEventListener('change', (e) => {
        sfx.playClick();
        applyDrawerFont(e.target.value, true);
      });
    }

    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        populateDrawerCategories(e.target.value);
      });
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', setup);
  } else {
    setup();
  }
})();

// ==========================================================================
// Data Ingestion Terminal & Smart Middle-Out Shelf Placement
// ==========================================================================
let parsedTerminalBooks = [];

function openDataTerminalModal() {
  const modal = document.getElementById('data-terminal-modal');
  if (!modal) return;
  modal.style.display = 'flex';
  if (window.lucide && window.lucide.createIcons) {
    try { lucide.createIcons(); } catch (e) { /* ignored */ }
  }
}

function parseTerminalData(rawText) {
  if (!rawText || !rawText.trim()) return [];
  const text = rawText.trim();
  const books = [];

  // 1. JSON Array
  if (text.startsWith('[') && text.endsWith(']')) {
    try {
      const arr = JSON.parse(text);
      if (Array.isArray(arr)) {
        arr.forEach(item => {
          if (item.title || item.name) {
            books.push({
              title: item.title || item.name || 'Untitled Book',
              author: item.author || item.writer || 'Unknown Author',
              category: item.category || item.genre || item.section || 'General',
              barcode: item.barcode || item.isbn || item.code || ('978' + Math.floor(1000000000 + Math.random() * 9000000000)),
              book_number: item.book_number || item.id || item.number || ('B-' + Math.floor(100 + Math.random() * 900))
            });
          }
        });
        if (books.length > 0) return books;
      }
    } catch (e) { /* ignored */ }
  }

  // 2. SQL INSERT INTO ... VALUES (...)
  const sqlValuesMatch = text.match(/VALUES\s*([\s\S]+)/i);
  const sqlText = sqlValuesMatch ? sqlValuesMatch[1] : text;
  const tupleRegex = /\(([^)]+)\)/g;
  let tupleMatch;
  while ((tupleMatch = tupleRegex.exec(sqlText)) !== null) {
    const rawFields = tupleMatch[1];
    const fields = [];
    const fieldRegex = /(?:'([^']*)'|"([^"]*)"|([^,]+))/g;
    let fm;
    while ((fm = fieldRegex.exec(rawFields)) !== null) {
      const val = (fm[1] !== undefined ? fm[1] : (fm[2] !== undefined ? fm[2] : fm[3])).trim();
      fields.push(val);
    }
    if (fields.length >= 2) {
      books.push({
        title: fields[0] || 'Untitled Book',
        author: fields[1] || 'Unknown Author',
        category: fields[2] || 'General',
        barcode: fields[3] || ('978' + Math.floor(1000000000 + Math.random() * 9000000000)),
        book_number: fields[4] || ('B-' + Math.floor(100 + Math.random() * 900))
      });
    }
  }
  if (books.length > 0) return books;

  // 3. Delimited text (CSV, Pipe, Tab)
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(l => l.length > 0);
  const isHeader = (l) => /title|author|book|പേര്|എഴുത്തുകാരൻ/i.test(l);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (i === 0 && isHeader(line)) continue;
    let cols = [];
    if (line.includes('|')) cols = line.split('|');
    else if (line.includes('\t')) cols = line.split('\t');
    else if (line.includes(',')) cols = line.split(',');
    else cols = [line];

    cols = cols.map(c => c.trim().replace(/^['"]|['"]$/g, ''));
    if (cols.length >= 1 && cols[0]) {
      books.push({
        title: cols[0],
        author: cols[1] || 'Unknown Author',
        category: cols[2] || 'General',
        barcode: cols[3] || ('978' + Math.floor(1000000000 + Math.random() * 9000000000)),
        book_number: cols[4] || ('B-' + Math.floor(100 + Math.random() * 900))
      });
    }
  }

  return books;
}

// Allocator: Fills middle rack (Rack 3) -> upper (4, 5) -> lower (2, 1)
function ensureCategoryExists(rawCatName) {
  const clean = (rawCatName || '').trim();
  if (!clean) return state.categories[0] || { id: 'general', name: 'General', side: 'left', rows: [] };
  const catLower = clean.toLowerCase();
  let matchedCat = state.categories.find(c => {
    if (c.id.toLowerCase() === catLower || (c.name || '').toLowerCase().includes(catLower)) return true;
    if (c.names && Object.values(c.names).some(n => (n || '').toLowerCase().includes(catLower))) return true;
    return false;
  });
  if (!matchedCat) {
    const slug = clean.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || `cat_${Date.now().toString().slice(-4)}`;
    const palette = ['#38bdf8', '#a855f7', '#10b981', '#f59e0b', '#ec4899', '#6366f1'];
    matchedCat = {
      id: slug,
      name: clean,
      color: palette[state.categories.length % palette.length],
      side: 'left',
      rows: [],
      isNewAuto: true
    };
    state.categories.push(matchedCat);
  }
  return matchedCat;
}

function allocateMiddleOutSlot(category, assignedSlots) {
  const matchedCat = ensureCategoryExists(category);

  const candidateShelves = state.shelves.filter(s => !s.hidden && (
    getShelfFaceCategory(s, 'front') === matchedCat.id ||
    getShelfFaceCategory(s, 'back') === matchedCat.id ||
    s.category === matchedCat.id
  ));

  // If no shelf is assigned to this category yet, leave it for Wall Shelf until a shelf is assigned!
  if (candidateShelves.length === 0) {
    return {
      unassignedShelf: true,
      shelf: 'Wall Shelf (Pending)',
      shelfObj: null,
      face: 'front',
      rack: 'Wall',
      bay: 1,
      slotInBay: 1,
      category: matchedCat.id,
      categoryName: matchedCat.name
    };
  }

  // Priority order: Rack 3 (middle) -> Rack 4 -> Rack 5 -> Rack 2 -> Rack 1
  const rackPriority = [3, 4, 5, 2, 1];
  const slotsPerBay = getEffectiveSlotsPerBay(false);

  for (const shelf of candidateShelves) {
    const validFaces = [];
    if (getShelfFaceCategory(shelf, 'front') === matchedCat.id) validFaces.push('front');
    if (getShelfFaceCategory(shelf, 'back') === matchedCat.id) validFaces.push('back');
    const faces = validFaces.length > 0 ? validFaces : ['front'];

    for (const face of faces) {
      for (const rack of rackPriority) {
        const totalBays = shelf.is_half ? 1 : 2;
        for (let bay = 1; bay <= totalBays; bay++) {
          for (let slot = 1; slot <= slotsPerBay; slot++) {
            const key = `${shelf.name}_${face}_${rack}_${bay}_${slot}`;
            const isOccupiedInState = state.books.some(b => {
              if (b.customShelf === shelf.name) {
                return b.customRack === rack && b.customBay === bay && b.customSlot === slot && (b.customFace || 'front') === face;
              }
              return false;
            });
            const isOccupiedInBatch = assignedSlots.has(key);

            if (!isOccupiedInState && !isOccupiedInBatch) {
              assignedSlots.add(key);
              return {
                unassignedShelf: false,
                shelf: shelf.name,
                shelfObj: shelf,
                face,
                rack,
                bay,
                slotInBay: slot,
                category: matchedCat.id,
                categoryName: matchedCat.name
              };
            }
          }
        }
      }
    }
  }

  return {
    unassignedShelf: true,
    shelf: 'Wall Shelf (Full)',
    shelfObj: null,
    face: 'front',
    rack: 'Wall',
    bay: 1,
    slotInBay: 1,
    category: matchedCat.id,
    categoryName: matchedCat.name
  };
}

// ==========================================================================
// Search & Filter System
// ==========================================================================
function setupEventListeners() {
  const searchInput = document.getElementById('search-input');
  const clearBtn = document.getElementById('clear-search-btn');
  const searchDropdown = document.getElementById('search-dropdown');

  // Live search input (optional if top bar has search removed)
  if (searchInput && clearBtn && searchDropdown) {
    searchInput.addEventListener('input', (e) => {
      const query = e.target.value.trim().toLowerCase();
      clearBtn.style.display = query ? 'flex' : 'none';

      if (!query) {
        searchDropdown.style.display = 'none';
        return;
      }

      performSearch(query);
    });

    clearBtn.addEventListener('click', () => {
      searchInput.value = '';
      clearBtn.style.display = 'none';
      searchDropdown.style.display = 'none';
    });

    // Close search dropdown on outside click
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.search-section')) {
        searchDropdown.style.display = 'none';
      }
    });

    // Keyboard "/" shortcut focuses header search cleanly when present
    document.addEventListener('keydown', (e) => {
      if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const ae = document.activeElement;
        if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT' || ae.isContentEditable)) return;
        if (state.editingSticker && state.editingSticker.active) return;
        e.preventDefault();
        searchInput.focus();
      }
    });
  }

  // Multi-Language i18n Dictionary (ML, EN, AR, HI, TA — 100% App-Wide)
  const I18N = {
    ml: {
      loading_title: 'സി.എച്ച്. മെമ്മോറിയൽ ലൈബ്രറി ലോഡ് ചെയ്യുന്നു...',
      loading_status: 'ബ്ലെൻഡർ മോഡലും ഷെൽഫുകളും ഒരുക്കുന്നു...',
      app_title: 'സി.എച്ച്. മെമ്മോറിയൽ',
      app_subtitle: 'ലൈബ്രറി',
      entrance_eyebrow: 'സി.എച്ച്. മുഹമ്മദ് കോയ',
      entrance_hero_line1: 'സി.എച്ച്. മെമ്മോറിയൽ',
      entrance_hero_line2: 'ലൈബ്രറി',
      entrance_brand: 'സി.എച്ച്. മെമ്മോറിയൽ ലൈബ്രറി',
      entrance_enter: 'ലൈബ്രറിയിൽ പ്രവേശിക്കുക',
      plaque_back_hint: '← തിരികെ പ്രവേശന കവാടത്തിലേക്ക് (ഫലകത്തിലോ പുറത്തോ തൊടുക)',
      stats_books_word: 'പുസ്തകങ്ങൾ',
      stats_collections_word: 'വിഭാഗങ്ങൾ',
      search_placeholder: 'പുസ്തകമോ രചയിതാവോ തിരയുക...',
      search_hint: 'ക്ലിക്ക് ചെയ്താൽ ക്യാമറ ആ ബുക്കിലേക്ക് പറക്കും',
      clear_btn: 'ക്ലിയർ',
      menu_title: 'മെനു & സെറ്റിംഗ്സ്',
      drawer_title: 'മെനു & സെറ്റിംഗ്സ്',
      drawer_subtitle: 'സി.എച്ച്. മെമ്മോറിയൽ ലൈബ്രറി',
      close: 'അടയ്ക്കുക',
      cancel: 'റദ്ദാക്കുക',
      lang_section_title: 'ഭാഷ തിരഞ്ഞെടുക്കുക (Language)',
      nav_section_title: 'നാവിഗേഷൻ & ക്യാമറ',
      door_toggle: 'വാതിൽ തുറക്കുക / അടയ്ക്കുക',
      header_exit_btn: 'പുറത്തേക്ക്',
      header_exit_title: 'തിരികെ C.H. മെമ്മോറിയൽ കവാടത്തിലേക്ക് പോകുക',
      door_open: 'തുറക്കുക',
      door_close: 'അടയ്ക്കുക',
      cam_path_mode: 'ക്യാമറ പാത്ത് മോഡ്',
      cam_systematic: 'സിസ്റ്റമാറ്റിക്',
      cam_free: 'ഫ്രീ ഫ്ലൈറ്റ്',
      overview_btn: 'മുകളിൽ നിന്നുള്ള വ്യൂ (Overview)',
      mgmt_section_title: 'ലൈബ്രറി മാനേജ്‌മെന്റ്',
      miniature_btn: 'മിനിയേച്ചർ ലൈബ്രറി & ഷെൽഫ് ബാഗ്',
      bag_count_suffix: 'ബാഗിൽ',
      terminal_btn: 'ഡാറ്റാ ടെർമിനൽ (SQL / Data)',
      add_book_btn: 'പുതിയ ബുക്ക് ചേർക്കുക',
      shelves_cat_btn: 'ഷെൽഫുകളും കാറ്റഗറികളും',
      room_dims_btn: 'റൂം അളവുകൾ (നീളം, വീതി, ഉയരം)',
      appearance_btn: 'കളർ ഗ്രേഡിംഗ് & ടെക്സ്ചർ (Shelf / Floor / Ceiling)',
      studio_tag: 'സ്റ്റുഡിയോ',
      jump_cat_title: 'കാറ്റഗറികളിലേക്ക് പോകുക',
      put_back: 'തിരികെ വെക്കുക',
      move_book: 'സ്ഥാനം മാറ്റുക',
      issue_book: 'ഇഷ്യൂ ചെയ്യുക',
      status_on_shelf: 'ഷെൽഫിൽ',
      status_floor_stack: 'മൂലയിലെ അടുക്ക്',
      status_wall_shelf: 'ചുമർ ഷെൽഫ്',
      book_location_label: 'കൃത്യമായ സ്ഥാനം',
      floor_stack_loc: 'മൂലയിലെ നിലം (Corner Floor Stack)',
      floor_stack_short: 'മൂലയിലെ നിലം',
      wall_shelf_loc: 'വലതു ചുമരിലെ അറ്റാച്ച്ഡ് ഷെൽഫ്',
      wall_shelf_short: 'ചുമർ ഷെൽഫ്',
      tier_prefix: 'തട്ട്',
      moving_to_suffix: 'ലേക്ക് ക്യാമറ നീങ്ങുന്നു...',
      no_desc: 'വിവരണം ലഭ്യമല്ല.',
      slot_prefix: 'സ്ലോട്ട്',
      lbl_target_shelf: 'ലക്ഷ്യ ഷെൽഫ് (Target Shelf) *',
      rack_1: 'റാക്ക് 1 (ഏറ്റവും താഴെ)',
      rack_2: 'റാക്ക് 2 (താഴത്തെ നടുവിൽ)',
      rack_3: 'റാക്ക് 3 (നടുവിലെ റാക്ക്)',
      rack_4: 'റാക്ക് 4 (മുകളിലെ നടുവിൽ)',
      rack_5: 'റാക്ക് 5 (ഏറ്റവും മുകളിൽ)',
      admin_add_title: 'ഷെൽഫിലേക്ക് പുതിയ ബുക്ക് ചേർക്കുക',
      admin_add_subtitle: 'വിവരങ്ങൾ നൽകിയാൽ 3D ഷെൽഫിൽ തനിയെ ബുക്ക് രൂപപ്പെടും',
      tab_new_book: 'പുതിയ ബുക്ക്',
      tab_manage_books: 'ലൈബ്രറി ബുക്കുകൾ',
      tab_shelves: 'ഷെൽഫുകളും കാറ്റഗറികളും',
      form_book_title: 'ബുക്കിന്റെ പേര് (Book Title) *',
      ph_book_title: 'ഉദാ: ആടുജീവിതം',
      form_book_author: 'എഴുതിയ ആളുടെ പേര് (Author) *',
      ph_book_author: 'ഉദാ: ബെന്യാമിൻ',
      form_book_barcode: 'ബാർകോഡ് നമ്പർ (Barcode) *',
      form_book_category: 'കാറ്റഗറി (Category) *',
      form_book_color: 'ബുക്കിന്റെ നിറം (Spine Color)',
      form_book_year: 'പ്രസിദ്ധീകരിച്ച വർഷം (Year)',
      form_custom_place: 'ഷെൽഫിലെ സ്ഥാനം കസ്റ്റമൈസ് ചെയ്യുക',
      lbl_face: 'ഷെൽഫ് വശം (Face)',
      lbl_rack: 'റാക്ക് ലെവൽ (Rack)',
      lbl_bay: 'അറ / ബേ (Bay)',
      lbl_slot: 'സ്ലോട്ട് (Slot 1-15)',
      opt_auto: 'Auto',
      opt_front: 'മുൻവശം (Front)',
      opt_back: 'പിൻവശം (Back)',
      opt_rack3: 'റാക്ക് 3 (Middle)',
      opt_rack2: 'റാക്ക് 2 (Lower)',
      opt_rack1: 'റാക്ക് 1 (Bottom)',
      opt_rack4: 'റാക്ക് 4 (Upper)',
      opt_rack5: 'റാക്ക് 5 (Top)',
      opt_bay1: 'ഇടതുഭാഗം (Bay 1)',
      opt_bay2: 'വലതുഭാഗം (Bay 2)',
      form_book_desc: 'ചെറിയ വിവരണം (Description)',
      ph_book_desc: 'ബുക്കിന്റെ ലഘുവിവരണം...',
      btn_create_book: '3D ഷെൽഫിൽ ബുക്ക് നിർമ്മിക്കുക',
      col_book: 'ബുക്ക്',
      col_title: 'ടൈറ്റിൽ',
      col_author: 'ഓതർ',
      col_category: 'കാറ്റഗറി',
      col_barcode: 'ബാർകോഡ്',
      col_location: 'ലൊക്കേഷൻ',
      col_action: 'ആക്ഷൻ',
      col_shelf_row: 'ഷെൽഫ് റോ (Row)',
      col_cur_cat: 'നിലവിലെ കാറ്റഗറി',
      col_assign_cat: 'കാറ്റഗറി മാറ്റുക',
      col_books: 'ബുക്കുകൾ',
      col_book_num: 'ബുക്ക് നമ്പർ',
      col_target_rack: 'ടാർഗറ്റ് റാക്ക്',
      lbl_categories: 'കാറ്റഗറികൾ',
      lbl_shelves_total: 'ഷെൽഫുകൾ (17 റോകൾ)',
      btn_new_cat: '+ പുതിയ കാറ്റഗറി ഉണ്ടാക്കുക',
      wing_all: 'എല്ലാ ഷെൽഫുകളും (All)',
      wing_left: 'ഇടതുഭാഗം (Left Wing)',
      wing_right: 'വലതുഭാഗം (Right Wing)',
      wing_left_short: 'ഇടത്',
      wing_right_short: 'വലത്',
      current_cats_title: 'നിലവിലെ കാറ്റഗറികൾ',
      edit_loc_title: 'ഷെൽഫിലെ സ്ഥാനം മാറ്റുക',
      edit_loc_sub: 'ബുക്കിന്റെ പുതിയ റാക്കും സ്ലോട്ടും തിരഞ്ഞെടുക്കുക',
      btn_move_submit: 'പുതിയ സ്ഥാനത്തേക്ക് മാറ്റുക',
      add_cat_title: 'പുതിയ കാറ്റഗറി ഉണ്ടാക്കുക',
      add_cat_sub: 'കാറ്റഗറി ഉണ്ടാക്കി ഷെൽഫുകളിലേക്ക് അസൈൻ ചെയ്യാം',
      lbl_cat_name: 'കാറ്റഗറിയുടെ പേര് *',
      ph_cat_name: 'ഉദാ: ശാസ്ത്രം (Science)',
      lbl_cat_id: 'ഐഡി / കോഡ് *',
      lbl_cat_color: 'നിറം',
      lbl_cat_side: 'വശം (Wing) *',
      lbl_cat_row: 'ഷെൽഫ് റോ (Row) *',
      btn_create_cat: 'കാറ്റഗറി ഉണ്ടാക്കുക',
      term_title: 'ഡാറ്റാ ടെർമിനൽ (SQL & സ്ട്രക്ചേർഡ് ഡാറ്റ)',
      term_sub: 'SQL INSERT, JSON അല്ലെങ്കിൽ CSV ലിസ്റ്റ് പേസ്റ്റ് ചെയ്യുക.',
      term_samples: 'സാമ്പിൾ ടെംപ്ലേറ്റുകൾ:',
      term_analyze: 'വിശകലനം ചെയ്യുക (Analyze)',
      term_import: 'ഷെൽഫിലേക്ക് ചേർക്കുക',
      term_preview_title: 'പരിശോധിച്ച വിവരങ്ങൾ (Preview)',
      room_modal_title: 'റൂം അളവുകൾ (നീളം, വീതി, ഉയരം)',
      room_modal_subtitle: 'ചുമരുകളുടെ ഉയരവും, റൂമിന്റെ നീളവും വീതിയും മാറ്റുക',
      room_width_label: 'റൂം വീതി / ഇടത്-വലത് അകലം (Width):',
      room_length_label: 'റൂം നീളം / ബാക്ക് വാൾ അകലം (Length):',
      room_height_label: 'ചുമരുകളുടെയും സീലിംഗിന്റെയും ഉയരം (Height):',
      room_slider_tip: '💡 സ്ലൈഡറുകൾ മാറ്റുമ്പോൾ റൂമിന്റെ അളവുകൾ തത്സമയം 3D-യിൽ കാണാം.',
      reset: 'റീസെറ്റ് ചെയ്യുക',
      save: 'സേവ് ചെയ്യുക (Done)',
      mini_title: 'മിനിയേച്ചർ ലൈബ്രറി & ഷെൽഫ് ബാഗ്',
      mini_subtitle: 'ഷെൽഫുകൾ ഹൈഡ് ചെയ്ത് ബാഗിൽ സൂക്ഷിക്കാനും, സ്ഥാനം മാറ്റി റീ-ഓർഡർ ചെയ്യാനും ക്ലിക്ക് ചെയ്യുക',
      mini_mode_hide: 'ബാഗിലേക്ക് (Hide)',
      mini_mode_swap: 'സ്ഥാനം മാറ്റുക (Reorder)',
      mini_mode_view: '3D-യിൽ കാണുക',
      mini_hint_hide: 'മറയ്ക്കേണ്ട ഷെൽഫിൽ ക്ലിക്ക് ചെയ്താൽ അത് ബാഗിലേക്ക് മാറും',
      mini_hint_swap_pick1: 'സ്ഥാനം മാറ്റാൻ ആദ്യത്തെ ഷെൽഫ് ക്ലിക്ക് ചെയ്യുക',
      mini_hint_swap_pick2: 'ഇനി രണ്ടാമത്തെ ഷെൽഫ് ക്ലിക്ക് ചെയ്യുക',
      mini_hint_place_bag: 'ബാഗിലെ ഷെൽഫ് വെക്കാൻ മാപ്പിൽ ഇഷ്ടമുള്ള സ്ഥലം ക്ലിക്ക് ചെയ്യുക',
      mini_hint_view: '3D-യിൽ കാണേണ്ട ഷെൽഫ് ക്ലിക്ക് ചെയ്യുക',
      bag_dock_title: 'സ്റ്റോറേജ് ബാഗ് (സൂക്ഷിച്ചുവെച്ച ഷെൽഫുകൾ)',
      bag_dock_hint: 'തിരികെ പഴയ സ്ഥലത്തോ മാപ്പിലെ വേറൊരു സ്ഥലത്തോ വെക്കാം',
      bag_empty: 'ബാഗിൽ ഷെൽഫുകളൊന്നുമില്ല',
      bag_restore_orig: '↩️ പഴയ സ്ഥലത്ത്',
      bag_place_other: '📍 വേറൊരു സ്ഥലത്ത്',
      mini_restore_all: 'എല്ലാം തിരികെ വെക്കുക (Restore All)',
      done: 'പൂർത്തിയായി (Done)',
      floating_bag_label: 'ബാഗ്',
      inline_typing_hint: '⌨️ സ്റ്റിക്കറിൽ നേരിട്ട് ടൈപ്പ് ചെയ്യുക • സേവ്: Enter • കാൻസൽ: Esc',
      bottom_helper: 'മൗസ് ഡ്രാഗ് ചെയ്ത് ചുറ്റും നോക്കാം • സ്റ്റിക്കറിൽ തൊട്ട് നേരിട്ട് ടൈപ്പ് ചെയ്യാം • തറയിൽ ക്ലിക്ക് ചെയ്ത് നടക്കാം',
      ms_title: 'കളർ ഗ്രേഡിംഗ് & ടെക്സ്ചർ സ്റ്റുഡിയോ',
      ms_subtitle: 'ഷെൽഫ്, ടൈൽ, ചുമർ, സീലിംഗിലെ ഓരോ ഭാഗവും വെവ്വേറെ മാറ്റാം',
      ms_grp_room: 'ഷെൽഫ്, ചുമർ & നിലത്തെ ടൈൽ',
      ms_grp_ceiling: 'സീലിംഗ് ഭാഗങ്ങൾ (വെവ്വേറെ മാറ്റാം)',
      ms_part_steel: 'സ്റ്റീൽ',
      ms_part_wood: 'തടി',
      ms_part_walls: 'ചുമർ',
      ms_part_floor: 'ടൈൽസ്',
      ms_part_cslab: 'റൂഫ് ബേസ്',
      ms_part_cbeams: 'ബീമുകൾ',
      ms_part_cled: 'LED സ്ട്രിപ്പ്',
      ms_part_cbezel: 'ലൈറ്റ് റിംഗ്',
      ms_part_cbulbs: 'ബൾബ്/വെളിച്ചം',
      ms_textures_label: 'ടെക്സ്ചർ തിരഞ്ഞെടുക്കുക / പുതിയത് ചേർക്കുക',
      ms_upload_btn: 'സ്വന്തം ടെക്സ്ചർ ചേർക്കുക',
      ms_custom_active: 'സ്വന്തം ടെക്സ്ചർ ഉപയോഗിക്കുന്നു',
      ms_remove_tex: 'നീക്കുക',
      ms_saturation: 'സാച്ചുറേഷൻ (Saturation)',
      ms_contrast: 'കോൺട്രാസ്റ്റ് (Contrast)',
      ms_brightness: 'വെളിച്ചം (Brightness)',
      ms_color_grade: 'കളർ ഗ്രേഡ്',
      ms_grade_mix: 'ഗ്രേഡ് അളവ് (Intensity)',
      ms_reset_part: 'ഈ ഭാഗം റീസെറ്റ്',
      ms_reset_all: 'എല്ലാം ഡിഫോൾട്ട്',
      found_books_suffix: 'ബുക്കുകൾ കണ്ടെത്തി',
      no_books_found: 'സാമ്യമുള്ള ബുക്കുകൾ ഒന്നും കണ്ടെത്താനായില്ല',
      all_cats_pill: 'എല്ലാം (All)',
      add_cat_chip: '+ കാറ്റഗറി',
      blank_label: 'ഒഴിവുണ്ട്',
      units_label: 'യൂണിറ്റുകൾ',
      books_word: 'ബുക്കുകൾ',
      view_3d_btn: '3D വ്യൂ',
      change_btn: 'മാറ്റുക',
      alert_issued: 'വിജയകരമായി ഇഷ്യൂ ചെയ്തു!',
      confirm_delete: 'ഈ ബുക്ക് ലൈബ്രറിയിൽ നിന്ന് നീക്കം ചെയ്യണമെന്നുറപ്പാണോ?'
    },
    en: {
      loading_title: 'Loading C.H. Memorial Library...',
      loading_status: 'Preparing shelves, books & interior...',
      app_title: 'C.H. Memorial',
      app_subtitle: 'LIBRARY',
      entrance_eyebrow: 'C.H. MUHAMMED KOYA',
      entrance_hero_line1: 'C.H. Memorial',
      entrance_hero_line2: 'Library',
      entrance_brand: 'C.H. Memorial Library',
      entrance_enter: 'Enter the library',
      plaque_back_hint: '← Back to entrance (Click plaque or outside)',
      stats_books_word: 'books',
      stats_collections_word: 'collections',
      search_placeholder: 'Search books or authors',
      search_hint: 'Click a result to navigate smoothly to that book',
      clear_btn: 'Clear',
      menu_title: 'Menu & Settings',
      drawer_title: 'Menu & Settings',
      drawer_subtitle: 'C.H. Memorial Library Controls',
      close: 'Close',
      cancel: 'Cancel',
      lang_section_title: 'Select Language',
      nav_section_title: 'Navigation & Camera',
      door_toggle: 'Open / Close Door',
      header_exit_btn: 'Exit',
      header_exit_title: 'Return outside to C.H. Memorial entrance',
      door_open: 'Open',
      door_close: 'Close',
      cam_path_mode: 'Camera Path Mode',
      cam_systematic: 'Systematic',
      cam_free: 'Free Flight',
      overview_btn: 'Top-Down Overview',
      mgmt_section_title: 'Library Management',
      miniature_btn: 'Miniature Library & Shelf Bag',
      bag_count_suffix: 'in Bag',
      terminal_btn: 'Data Terminal (SQL / Data)',
      add_book_btn: 'Add New Book',
      shelves_cat_btn: 'Shelves & Categories',
      room_dims_btn: 'Room Dimensions (W, L, H)',
      appearance_btn: 'Material Studio (Shelf / Floor / Ceiling)',
      studio_tag: 'Studio',
      jump_cat_title: 'Jump to Categories',
      put_back: 'Put Back',
      move_book: 'Move Slot',
      issue_book: 'Issue Book',
      status_on_shelf: 'On Shelf',
      status_floor_stack: 'Corner Floor Stack',
      status_wall_shelf: 'Wall Shelf',
      book_location_label: 'Exact Location',
      floor_stack_loc: 'Front-Right Corner Floor',
      floor_stack_short: 'Corner Floor Stack',
      wall_shelf_loc: 'Right Wall Mounted Shelf',
      wall_shelf_short: 'Wall Shelf',
      tier_prefix: 'Tier',
      moving_to_suffix: '— moving camera...',
      no_desc: 'No description available.',
      slot_prefix: 'Slot',
      lbl_target_shelf: 'Target Shelf *',
      rack_1: 'Rack 1 (Bottom)',
      rack_2: 'Rack 2 (Lower)',
      rack_3: 'Rack 3 (Middle)',
      rack_4: 'Rack 4 (Upper)',
      rack_5: 'Rack 5 (Top)',
      admin_add_title: 'Add New Book to Library',
      admin_add_subtitle: 'Fill details to place a 3D book automatically',
      tab_new_book: 'New Book',
      tab_manage_books: 'Library Books',
      tab_shelves: 'Shelves & Categories',
      form_book_title: 'Book Title *',
      ph_book_title: 'e.g. Aadujeevitham',
      form_book_author: 'Author Name *',
      ph_book_author: 'e.g. Benyamin',
      form_book_barcode: 'Barcode Number *',
      form_book_category: 'Category *',
      form_book_color: 'Spine Color',
      form_book_year: 'Publication Year',
      form_custom_place: 'Customize Shelf Placement',
      lbl_face: 'Shelf Face',
      lbl_rack: 'Rack Level',
      lbl_bay: 'Bay Section',
      lbl_slot: 'Slot (1-15)',
      opt_auto: 'Auto',
      opt_front: 'Front Face',
      opt_back: 'Back Face',
      opt_rack3: 'Rack 3 (Middle)',
      opt_rack2: 'Rack 2 (Lower)',
      opt_rack1: 'Rack 1 (Bottom)',
      opt_rack4: 'Rack 4 (Upper)',
      opt_rack5: 'Rack 5 (Top)',
      opt_bay1: 'Left (Bay 1)',
      opt_bay2: 'Right (Bay 2)',
      form_book_desc: 'Brief Description',
      ph_book_desc: 'Short summary about the book...',
      btn_create_book: 'Create 3D Book',
      col_book: 'Book',
      col_title: 'Title',
      col_author: 'Author',
      col_category: 'Category',
      col_barcode: 'Barcode',
      col_location: 'Location',
      col_action: 'Action',
      col_shelf_row: 'Shelf Row',
      col_cur_cat: 'Current Category',
      col_assign_cat: 'Assign Category',
      col_books: 'Books',
      col_book_num: 'Book No.',
      col_target_rack: 'Target Rack',
      lbl_categories: 'Categories',
      lbl_shelves_total: 'Shelves (17 Rows)',
      btn_new_cat: '+ New Category',
      wing_all: 'All Shelves',
      wing_left: 'Left Wing',
      wing_right: 'Right Wing',
      wing_left_short: 'Left',
      wing_right_short: 'Right',
      current_cats_title: 'Current Categories',
      edit_loc_title: 'Change Shelf Slot',
      edit_loc_sub: 'Choose the new rack and slot for this book',
      btn_move_submit: 'Move to New Slot',
      add_cat_title: 'Create New Category',
      add_cat_sub: 'Add a category and assign it to shelves',
      lbl_cat_name: 'Category Name *',
      ph_cat_name: 'e.g. Science',
      lbl_cat_id: 'ID / Slug *',
      lbl_cat_color: 'Theme Color',
      lbl_cat_side: 'Wing / Side *',
      lbl_cat_row: 'Assign Row *',
      btn_create_cat: 'Create Category',
      term_title: 'Data Terminal (SQL & Structured Data)',
      term_sub: 'Paste SQL INSERT, JSON, or CSV data to batch-import books.',
      term_samples: 'Sample Templates:',
      term_analyze: 'Analyze & Preview',
      term_import: 'Add Books to Shelves',
      term_preview_title: 'Parsed Books Preview',
      room_modal_title: 'Room Dimensions (Width, Length, Height)',
      room_modal_subtitle: 'Adjust wall height, room length and corridor width live',
      room_width_label: 'Room Width (Left / Right Distance):',
      room_length_label: 'Room Length (Back Wall Distance):',
      room_height_label: 'Wall & Ceiling Height:',
      room_slider_tip: '💡 Move sliders to resize room dimensions live in 3D.',
      reset: 'Reset Defaults',
      save: 'Save & Done',
      mini_title: 'Miniature Library & Shelf Bag',
      mini_subtitle: 'Hide shelves into your Storage Bag or reorder / swap shelf positions',
      mini_mode_hide: 'Hide to Bag',
      mini_mode_swap: 'Reorder / Swap',
      mini_mode_view: 'View in 3D',
      mini_hint_hide: 'Click any shelf in the map to pack & hide it into the Bag',
      mini_hint_swap_pick1: 'Click the first shelf slot to move or swap',
      mini_hint_swap_pick2: 'Now click the destination shelf/slot to swap positions',
      mini_hint_place_bag: 'Click any slot in the map to place the bagged shelf there',
      mini_hint_view: 'Click any shelf in the map to fly there in 3D',
      bag_dock_title: 'Storage Bag (Hidden Shelves)',
      bag_dock_hint: 'Restore to original spot or pick any slot on the map to place it',
      bag_empty: 'Storage bag is empty — all shelves are visible in 3D',
      bag_restore_orig: '↩️ Restore Spot',
      bag_place_other: '📍 Place Elsewhere',
      mini_restore_all: 'Restore All & Reset Positions',
      done: 'Done',
      floating_bag_label: 'Bag',
      inline_typing_hint: '⌨️ Type directly on the sticker • Enter to Save • Esc to Cancel',
      bottom_helper: 'Drag to look around • Tap any white sticker to type directly • Click floor to walk',
      ms_title: 'Material Grading & Texture Studio',
      ms_subtitle: 'Customize Shelves, Floor Tiles, Walls & every Ceiling item individually',
      ms_grp_room: 'Shelf, Wall & Floor Tiles',
      ms_grp_ceiling: 'Ceiling Items (Individual)',
      ms_part_steel: 'Steel',
      ms_part_wood: 'Wood',
      ms_part_walls: 'Walls',
      ms_part_floor: 'Tiles',
      ms_part_cslab: 'Roof Base',
      ms_part_cbeams: 'Beams',
      ms_part_cled: 'LED Strip',
      ms_part_cbezel: 'Light Ring',
      ms_part_cbulbs: 'Light Bulbs',
      ms_textures_label: 'Select Texture Preset or Upload Custom',
      ms_upload_btn: 'Add Custom Texture',
      ms_custom_active: 'Custom Texture Active',
      ms_remove_tex: 'Remove',
      ms_saturation: 'Saturation',
      ms_contrast: 'Contrast',
      ms_brightness: 'Brightness',
      ms_color_grade: 'Color Grade',
      ms_grade_mix: 'Grade Intensity',
      ms_reset_part: 'Reset Part',
      ms_reset_all: 'Reset All Defaults',
      found_books_suffix: 'books found',
      no_books_found: 'No matching books found',
      all_cats_pill: 'All',
      add_cat_chip: '+ Category',
      blank_label: 'Blank',
      units_label: 'units',
      books_word: 'books',
      view_3d_btn: '3D View',
      change_btn: 'Move',
      alert_issued: 'Book issued successfully!',
      confirm_delete: 'Are you sure you want to remove this book from the library?'
    },
    ar: {
      loading_title: 'جارٍ تحميل مكتبة سي إتش التذكارية...',
      loading_status: 'تجهيز الرفوف والكتب...',
      app_title: 'مكتبة سي إتش التذكارية',
      app_subtitle: 'LIBRARY',
      entrance_eyebrow: 'سي إتش محمد كويا',
      entrance_hero_line1: 'مكتبة سي إتش',
      entrance_hero_line2: 'التذكارية',
      entrance_brand: 'مكتبة سي إتش التذكارية',
      entrance_enter: 'دخول المكتبة',
      plaque_back_hint: '← العودة إلى البوابة',
      stats_books_word: 'كتاب',
      stats_collections_word: 'مجموعات',
      search_placeholder: 'ابحث عن كتاب أو مؤلف...',
      search_hint: 'انقر للانتقال مباشرة إلى الكتاب',
      clear_btn: 'مسح',
      menu_title: 'القائمة والإعدادات',
      drawer_title: 'القائمة والإعدادات',
      drawer_subtitle: 'مكتبة سي إتش التذكارية',
      close: 'إغلاق',
      cancel: 'إلغاء',
      lang_section_title: 'اختر اللغة (Language)',
      nav_section_title: 'التنقل والكاميرا',
      door_toggle: 'فتح / إغلاق الباب',
      header_exit_btn: 'خروج',
      header_exit_title: 'العودة إلى بوابة الدخول',
      door_open: 'فتح',
      door_close: 'إغلاق',
      cam_path_mode: 'مسار الكاميرا',
      cam_systematic: 'منهجي',
      cam_free: 'حر',
      overview_btn: 'نظرة عامة من الأعلى',
      mgmt_section_title: 'إدارة المكتبة',
      miniature_btn: 'الخريطة المصغرة وحقيبة الرفوف',
      bag_count_suffix: 'في الحقيبة',
      terminal_btn: 'محطة البيانات (SQL / JSON)',
      add_book_btn: 'إضافة كتاب جديد',
      shelves_cat_btn: 'الرفوف والتصنيفات',
      room_dims_btn: 'أبعاد الغرفة',
      appearance_btn: 'استوديو الألوان والخامات (Steel / Wood / Roof / Walls)',
      studio_tag: 'استوديو',
      jump_cat_title: 'الانتقال إلى الأقسام',
      put_back: 'إرجاع',
      move_book: 'نقل',
      issue_book: 'إعارة',
      status_on_shelf: 'على الرف',
      status_floor_stack: 'كومة الزاوية الأرضية',
      status_wall_shelf: 'رف الجدار',
      book_location_label: 'الموقع الدقيق',
      floor_stack_loc: 'الزاوية الأمامية اليمنى (الأرضية)',
      floor_stack_short: 'كومة الزاوية',
      wall_shelf_loc: 'رف الجدار الأيمن المعلق',
      wall_shelf_short: 'رف الجدار',
      tier_prefix: 'طابق',
      moving_to_suffix: '...',
      no_desc: 'لا يوجد وصف.',
      slot_prefix: 'خانة',
      rack_1: 'الرف 1 (أسفل)',
      rack_2: 'الرف 2 (منخفض)',
      rack_3: 'الرف 3 (وسط)',
      rack_4: 'الرف 4 (علوي)',
      rack_5: 'الرف 5 (أعلى)',
      admin_add_title: 'إضافة كتاب جديد',
      admin_add_subtitle: 'أدخل التفاصيل لإضافة الكتاب في 3D',
      tab_new_book: 'كتاب جديد',
      tab_manage_books: 'كتب المكتبة',
      tab_shelves: 'الرفوف والأقسام',
      form_book_title: 'عنوان الكتاب *',
      form_book_author: 'المؤلف *',
      form_book_barcode: 'الباركود *',
      form_book_category: 'التصنيف *',
      form_book_color: 'لون الغلاف',
      form_book_year: 'سنة النشر',
      form_custom_place: 'تخصيص الموقع على الرف',
      lbl_face: 'الجهة',
      lbl_rack: 'مستوى الرف',
      lbl_bay: 'القسم',
      lbl_slot: 'الخانة (1-15)',
      opt_auto: 'تلقائي',
      opt_front: 'أمامي',
      opt_back: 'خلفي',
      btn_create_book: 'إنشاء الكتاب في 3D',
      col_book: 'الكتاب',
      col_title: 'العنوان',
      col_author: 'المؤلف',
      col_category: 'القسم',
      col_barcode: 'الباركود',
      col_location: 'الموقع',
      col_action: 'إجراء',
      col_shelf_row: 'صف الرفوف',
      col_cur_cat: 'القسم الحالي',
      col_assign_cat: 'تعيين قسم',
      col_books: 'الكتب',
      lbl_categories: 'تصنيفات',
      lbl_shelves_total: 'رفوف (17 صفاً)',
      btn_new_cat: '+ قسم جديد',
      wing_all: 'كل الرفوف',
      wing_left: 'الجناح الأيسر',
      wing_right: 'الجناح الأيمن',
      wing_left_short: 'يسار',
      wing_right_short: 'يمين',
      current_cats_title: 'الأقسام الحالية',
      edit_loc_title: 'تغيير مكان الكتاب',
      edit_loc_sub: 'اختر الرف والخانة الجديدة',
      btn_move_submit: 'نقل للموقع الجديد',
      add_cat_title: 'قسم جديد',
      add_cat_sub: 'إنشاء قسم وتعيينه للرفوف',
      btn_create_cat: 'إنشاء القسم',
      room_modal_title: 'أبعاد الغرفة',
      room_modal_subtitle: 'تعديل الطول والعرض والارتفاع',
      reset: 'إعادة ضبط',
      save: 'حفظ وإنهاء',
      mini_title: 'الخريطة المصغرة وحقيبة الرفوف',
      mini_subtitle: 'إخفاء الرفوف في الحقيبة أو إعادة ترتيب مواقعها',
      mini_mode_hide: 'إخفاء في الحقيبة',
      mini_mode_swap: 'تبديل / إعادة ترتيب',
      mini_mode_view: 'عرض ثلاثي الأبعاد',
      mini_hint_hide: 'انقر على أي رف لإخفائه في الحقيبة',
      mini_hint_swap_pick1: 'اختر الرف الأول للتبديل',
      mini_hint_swap_pick2: 'اختر الموقع الثاني للتبديل',
      mini_hint_place_bag: 'اختر موقعاً في الخريطة لوضع الرف',
      mini_hint_view: 'انقر على الرف لعرضه',
      bag_dock_title: 'حقيبة التخزين (الرفوف المخفية)',
      bag_empty: 'الحقيبة فارغة — جميع الرفوف مرئية',
      bag_restore_orig: '↩️ استعادة المكان',
      bag_place_other: '📍 وضع في مكان آخر',
      mini_restore_all: 'استعادة الكل وإعادة الضبط',
      done: 'تم',
      floating_bag_label: 'الحقيبة',
      inline_typing_hint: '⌨️ اكتب على الملصق مباشرة • Enter للحفظ • Esc للإلغاء',
      bottom_helper: 'اسحب للنظر • انقر على الملصق للكتابة مباشرة • انقر على الأرض للمشي',
      ms_title: 'استوديو الألوان والخامات',
      ms_subtitle: 'تخصيص الحديد والخشب والسقف وطلاء الجدران',
      ms_grp_room: 'الرفوف والجدران والبلاط',
      ms_grp_ceiling: 'عناصر السقف (كل عنصر منفرد)',
      ms_part_steel: 'حديد',
      ms_part_wood: 'خشب',
      ms_part_walls: 'جدران',
      ms_part_floor: 'البلاط',
      ms_part_cslab: 'السقف',
      ms_part_cbeams: 'العوارض',
      ms_part_cled: 'شريط LED',
      ms_part_cbezel: 'الإطار',
      ms_part_cbulbs: 'الإضاءة',
      ms_textures_label: 'اختر خامة أو ارفع صورة',
      ms_upload_btn: 'رفع خامة خاصة',
      ms_custom_active: 'تم تطبيق خامة خاصة',
      ms_remove_tex: 'إزالة',
      ms_saturation: 'التشبع اللوني',
      ms_contrast: 'التباين',
      ms_brightness: 'السطوع',
      ms_color_grade: 'تدرج اللون',
      ms_grade_mix: 'نسبة التدرج',
      ms_reset_part: 'إعادة ضبط الجزء',
      ms_reset_all: 'إعادة ضبط الكل',
      found_books_suffix: 'كتب تم العثور عليها',
      no_books_found: 'لم يتم العثور على كتب',
      all_cats_pill: 'الكل',
      add_cat_chip: '+ قسم',
      blank_label: 'فارغ',
      units_label: 'وحدات',
      books_word: 'كتب',
      view_3d_btn: 'عرض 3D',
      change_btn: 'نقل',
      alert_issued: 'تمت إعارة الكتاب بنجاح!',
      confirm_delete: 'هل أنت متأكد من إزالة هذا الكتاب؟'
    },
    hi: {
      loading_title: 'C.H. मेमोरियल लाइब्रेरी लोड हो रही है...',
      loading_status: 'शेल्फ और किताबें तैयार हो रही हैं...',
      app_title: 'C.H. मेमोरियल',
      app_subtitle: 'LIBRARY',
      entrance_eyebrow: 'C.H. मुहम्मद कोया',
      entrance_hero_line1: 'C.H. मेमोरियल',
      entrance_hero_line2: 'लाइब्रेरी',
      entrance_brand: 'C.H. मेमोरियल लाइब्रेरी',
      entrance_enter: 'लाइब्रेरी में प्रवेश करें',
      plaque_back_hint: '← प्रवेश द्वार पर वापस जाएं',
      stats_books_word: 'किताबें',
      stats_collections_word: 'संग्रह',
      search_placeholder: 'किताब या लेखक खोजें...',
      search_hint: 'किताब तक जाने के लिए क्लिक करें',
      clear_btn: 'साफ़ करें',
      menu_title: 'मेनू और सेटिंग्स',
      drawer_title: 'मेनू और सेटिंग्स',
      drawer_subtitle: 'C.H. मेमोरियल लाइब्रेरी नियंत्रण',
      close: 'बंद करें',
      cancel: 'रद्द करें',
      lang_section_title: 'भाषा चुनें (Language)',
      nav_section_title: 'नेविगेशन और कैमरा',
      door_toggle: 'दरवाज़ा खोलें / बंद करें',
      header_exit_btn: 'बाहर जाएं',
      header_exit_title: 'प्रवेश द्वार पर वापस जाएं',
      door_open: 'खोलें',
      door_close: 'बंद करें',
      cam_path_mode: 'कैमरा मोड',
      cam_systematic: 'सिस्टमैटिक',
      cam_free: 'फ्री फ्लाइट',
      overview_btn: 'ऊपर से देखें (Overview)',
      mgmt_section_title: 'लाइब्रेरी प्रबंधन',
      miniature_btn: 'मिनी मैप और शेल्फ बैग',
      bag_count_suffix: 'बैग में',
      terminal_btn: 'डेटा टर्मिनल (SQL / Data)',
      add_book_btn: 'नई किताब जोड़ें',
      shelves_cat_btn: 'शेल्फ और श्रेणियाँ',
      room_dims_btn: 'कमरे का आकार (W, L, H)',
      appearance_btn: 'मटेरियल स्टूडियो (Steel / Wood / Roof / Walls)',
      studio_tag: 'स्टूडियो',
      jump_cat_title: 'श्रेणियों पर जाएं',
      put_back: 'वापस रखें',
      move_book: 'स्थान बदलें',
      issue_book: 'इशू करें',
      status_on_shelf: 'शेल्फ पर',
      status_floor_stack: 'कोने का ढेर (Floor Stack)',
      status_wall_shelf: 'वॉल शेल्फ (Wall Shelf)',
      book_location_label: 'सटीक स्थान',
      floor_stack_loc: 'आगे-दाएं कोने का फर्श',
      floor_stack_short: 'कोने का फर्श',
      wall_shelf_loc: 'दाईं दीवार की शेल्फ',
      wall_shelf_short: 'वॉल शेल्फ',
      tier_prefix: 'टियर',
      moving_to_suffix: 'की ओर जा रहा है...',
      no_desc: 'विवरण उपलब्ध नहीं है।',
      slot_prefix: 'स्लॉट',
      rack_1: 'रैक 1 (नीचे)',
      rack_2: 'रैक 2 (निचला मध्य)',
      rack_3: 'रैक 3 (मध्य)',
      rack_4: 'रैक 4 (ऊपरी मध्य)',
      rack_5: 'रैक 5 (शीर्ष)',
      admin_add_title: 'नई किताब जोड़ें',
      tab_new_book: 'नई किताब',
      tab_manage_books: 'लाइब्रेरी किताबें',
      tab_shelves: 'शेल्फ और श्रेणियाँ',
      opt_front: 'सामने (Front)',
      opt_back: 'पीछे (Back)',
      wing_all: 'सभी शेल्फ',
      wing_left: 'बायां विंग',
      wing_right: 'दायां विंग',
      wing_left_short: 'बायाँ',
      wing_right_short: 'दायाँ',
      room_modal_title: 'कमरे का आकार (W, L, H)',
      reset: 'रीसेट करें',
      save: 'सेव और पूर्ण',
      mini_title: 'मिनी लाइब्रेरी और शेल्फ बैग',
      mini_mode_hide: 'बैग में छिपाएं',
      mini_mode_swap: 'स्थान बदलें (Reorder)',
      mini_mode_view: '3D में देखें',
      bag_dock_title: 'स्टोरेज बैग (छिपी शेल्फ)',
      bag_empty: 'बैग खाली है — सभी शेल्फ दिख रही हैं',
      bag_restore_orig: '↩️ पुरानी जगह रखें',
      bag_place_other: '📍 नई जगह रखें',
      mini_restore_all: 'सब वापस रखें (Restore All)',
      done: 'पूर्ण',
      floating_bag_label: 'बैग',
      inline_typing_hint: '⌨️ स्टिकर पर सीधे टाइप करें • सेव: Enter • रद्द: Esc',
      bottom_helper: 'घूमने के लिए ड्रैग करें • टाइप करने के लिए स्टिकर पर क्लिक करें • चलने के लिए फर्श पर क्लिक करें',
      ms_title: 'मटेरियल ग्रेडिंग और टेक्सचर स्टूडियो',
      ms_subtitle: 'स्टील, लकड़ी, छत और दीवार के रंग व टेक्सचर अलग-अलग नियंत्रित करें',
      ms_grp_room: 'शेल्फ, दीवार और टाइल्स',
      ms_grp_ceiling: 'छत के हिस्से (अलग-अलग)',
      ms_part_steel: 'स्टील',
      ms_part_wood: 'लकड़ी',
      ms_part_walls: 'दीवार',
      ms_part_floor: 'टाइल्स',
      ms_part_cslab: 'छत बेस',
      ms_part_cbeams: 'बीम',
      ms_part_cled: 'LED पट्टी',
      ms_part_cbezel: 'लाइट रिंग',
      ms_part_cbulbs: 'बल्ब / रोशनी',
      ms_textures_label: 'टेक्सचर चुनें या नया जोड़ें',
      ms_upload_btn: 'कस्टम टेक्सचर अपलोड',
      ms_custom_active: 'कस्टम टेक्सचर सक्रिय',
      ms_remove_tex: 'हटाएँ',
      ms_saturation: 'सैचुरेशन (Saturation)',
      ms_contrast: 'कॉन्ट्रास्ट (Contrast)',
      ms_brightness: 'चमक (Brightness)',
      ms_color_grade: 'कलर ग्रेड',
      ms_grade_mix: 'तीव्रता (Intensity)',
      ms_reset_part: 'यह हिस्सा रीसेट',
      ms_reset_all: 'सभी डिफ़ॉल्ट करें',
      found_books_suffix: 'किताबें मिलीं',
      no_books_found: 'कोई किताब नहीं मिली',
      all_cats_pill: 'सभी (All)',
      add_cat_chip: '+ श्रेणी',
      blank_label: 'खाली',
      units_label: 'यूनिट',
      books_word: 'किताबें',
      view_3d_btn: '3D दृश्य',
      change_btn: 'बदलें',
      alert_issued: 'किताब सफलतापूर्वक इशू हो गई!',
      confirm_delete: 'क्या आप इस किताब को हटाना चाहते हैं?'
    },
    ta: {
      loading_title: 'C.H. நினைவு நூலகம் ஏற்றப்படுகிறது...',
      loading_status: 'ஷெல்ஃப்கள் மற்றும் புத்தகங்கள் தயாராகின்றன...',
      app_title: 'C.H. மெமோரியல்',
      app_subtitle: 'LIBRARY',
      entrance_eyebrow: 'C.H. முஹம்மது கோயா',
      entrance_hero_line1: 'C.H. மெமோரியல்',
      entrance_hero_line2: 'நூலகம்',
      entrance_brand: 'C.H. நினைவு நூலகம்',
      entrance_enter: 'நூலகத்திற்குள் செல்லவும்',
      plaque_back_hint: '← நுழைவாயிலுக்குத் திரும்பு',
      stats_books_word: 'புத்தகங்கள்',
      stats_collections_word: 'பிரிவுகள்',
      search_placeholder: 'புத்தகம் அல்லது ஆசிரியரைத் தேடவும்...',
      search_hint: 'புத்தகத்திற்குச் செல்ல கிளிக் செய்யவும்',
      clear_btn: 'அழி',
      menu_title: 'மெனு & அமைப்புகள்',
      drawer_title: 'மெனு & அமைப்புகள்',
      drawer_subtitle: 'C.H. நினைவு நூலகக் கட்டுப்பாடுகள்',
      close: 'மூடு',
      cancel: 'ரத்து',
      lang_section_title: 'மொழியைத் தேர்ந்தெடுக்கவும் (Language)',
      nav_section_title: 'வழிசெலுத்தல் & கேமரா',
      door_toggle: 'கதவைத் திற / மூடு',
      header_exit_btn: 'வெளியேறு',
      header_exit_title: 'நுழைவாயிலுக்குத் திரும்பு',
      door_open: 'திற',
      door_close: 'மூடு',
      cam_path_mode: 'கேமரா முறை',
      cam_systematic: 'முறையான',
      cam_free: 'சுதந்திரமான',
      overview_btn: 'மேல் பார்வை (Overview)',
      mgmt_section_title: 'நூலக மேலாண்மை',
      miniature_btn: 'மினி வரைபடம் & ஷெல்ஃப் பை',
      bag_count_suffix: 'பையில்',
      terminal_btn: 'டேட்டா டெர்மினல்',
      add_book_btn: 'புதிய புத்தகம் சேர்',
      shelves_cat_btn: 'ஷெல்ஃப் & பிரிவுகள்',
      room_dims_btn: 'அறை அளவுகள்',
      appearance_btn: 'நிறம் & டெக்ஸ்சர் ஸ்டுடியோ (Steel / Wood / Roof / Walls)',
      studio_tag: 'ஸ்டுடியோ',
      jump_cat_title: 'பிரிவுகளுக்குச் செல்',
      put_back: 'திரும்ப வை',
      move_book: 'இடம் மாற்று',
      issue_book: 'வழங்கு',
      status_on_shelf: 'ஷெல்ஃபில்',
      status_floor_stack: 'மூலைத் தரை அடுக்கு',
      status_wall_shelf: 'சுவர் ஷெல்ஃப்',
      book_location_label: 'சரியான இடம்',
      floor_stack_loc: 'முன்-வலது மூலைத் தரை',
      floor_stack_short: 'மூலைத் தரை',
      wall_shelf_loc: 'வலது சுவரில் பொருத்திய ஷெல்ஃப்',
      wall_shelf_short: 'சுவர் ஷெல்ஃப்',
      tier_prefix: 'அடுக்கு',
      moving_to_suffix: '...',
      no_desc: 'விவரம் இல்லை.',
      slot_prefix: 'இடம்',
      rack_1: 'ரேக் 1 (கீழ்)',
      rack_2: 'ரேக் 2',
      rack_3: 'ரேக் 3 (நடு)',
      rack_4: 'ரேக் 4',
      rack_5: 'ரேக் 5 (மேல்)',
      admin_add_title: 'புதிய புத்தகம் சேர்க்க',
      tab_new_book: 'புதிய புத்தகம்',
      tab_manage_books: 'நூலக புத்தகங்கள்',
      tab_shelves: 'ஷெல்ஃப் & பிரிவுகள்',
      opt_front: 'முன்பக்கம்',
      opt_back: 'பின்பக்கம்',
      wing_all: 'அனைத்து ஷெல்ஃப்களும்',
      wing_left: 'இடது பக்கம்',
      wing_right: 'வலது பக்கம்',
      wing_left_short: 'இடது',
      wing_right_short: 'வலது',
      room_modal_title: 'அறை அளவுகள்',
      reset: 'மீட்டமை',
      save: 'சேமி & முடி',
      mini_title: 'மினி நூலகம் & ஷெல்ஃப் பை',
      mini_mode_hide: 'பையில் மறை',
      mini_mode_swap: 'இடம் மாற்று (Reorder)',
      mini_mode_view: '3D-யில் பார்',
      bag_dock_title: 'சேமிப்புப் பை (மறைக்கப்பட்டவை)',
      bag_empty: 'பை காலியாக உள்ளது',
      bag_restore_orig: '↩️ பழைய இடம்',
      bag_place_other: '📍 வேறு இடம்',
      mini_restore_all: 'அனைத்தையும் மீட்டமை (Restore All)',
      done: 'முடிந்தது',
      floating_bag_label: 'பை',
      inline_typing_hint: '⌨️ ஸ்டிக்கரில் நேரடியாக டைப் செய்யவும் • Enter = சேமி • Esc = ரத்து',
      bottom_helper: 'சுற்றிப் பார்க்க இழுக்கவும் • ஸ்டிக்கரைத் தொட்டு டைப் செய்யவும் • நடக்க தரையைத் தொடவும்',
      ms_title: 'நிறம் & டெக்ஸ்சர் ஸ்டுடியோ',
      ms_subtitle: 'எஃகு, மரம், கூரை மற்றும் சுவரின் நிறம் மற்றும் டெக்ஸ்சரை மாற்றவும்',
      ms_grp_room: 'ஷெல்ஃப், சுவர் & தரை டைல்ஸ்',
      ms_grp_ceiling: 'சீலிங் பகுதிகள் (தனித்தனியாக)',
      ms_part_steel: 'எஃகு',
      ms_part_wood: 'மரம்',
      ms_part_walls: 'சுவர்',
      ms_part_floor: 'டைல்ஸ்',
      ms_part_cslab: 'கூரை தளம்',
      ms_part_cbeams: 'பீம்கள்',
      ms_part_cled: 'LED பட்டை',
      ms_part_cbezel: 'லைட் வளையம்',
      ms_part_cbulbs: 'பல்ப்/ஒளி',
      ms_textures_label: 'டெக்ஸ்சர் தேர்வு அல்லது பதிவேற்றம்',
      ms_upload_btn: 'புதிய டெக்ஸ்சர் சேர்',
      ms_custom_active: 'சொந்த டெக்ஸ்சர் செயலில்',
      ms_remove_tex: 'நீக்கு',
      ms_saturation: 'நிற செறிவு (Saturation)',
      ms_contrast: 'மாறுபாடு (Contrast)',
      ms_brightness: 'ஒளிர்வு (Brightness)',
      ms_color_grade: 'நிற தரம்',
      ms_grade_mix: 'அளவு (Intensity)',
      ms_reset_part: 'பகுதியை மீட்டமை',
      ms_reset_all: 'அனைத்தும் இயல்புநிலை',
      found_books_suffix: 'புத்தகங்கள் கிடைத்தன',
      no_books_found: 'பொருத்தமான புத்தகங்கள் இல்லை',
      all_cats_pill: 'அனைத்தும்',
      add_cat_chip: '+ பிரிவு',
      blank_label: 'காலி',
      units_label: 'யூனிட்கள்',
      books_word: 'புத்தகங்கள்',
      view_3d_btn: '3D பார்வை',
      change_btn: 'மாற்று',
      alert_issued: 'புத்தகம் வெற்றிகரமாக வழங்கப்பட்டது!',
      confirm_delete: 'இந்தப் புத்தகத்தை நீக்க வேண்டுமா?'
    }
  };

  function t(key) {
    const lang = state.lang || 'ml';
    return (I18N[lang] && I18N[lang][key]) || I18N.en[key] || I18N.ml[key] || key;
  }
  window.t = t;

  // Language Switcher (ML / EN / AR / HI / TA across whole app)
  function setLanguage(lang) {
    if (!I18N[lang]) lang = 'ml';
    state.lang = lang;
    localStorage.setItem('smart_lib_lang', lang);
    document.documentElement.lang = lang;

    const mlBtn = document.getElementById('lang-ml-btn');
    const enBtn = document.getElementById('lang-en-btn');
    if (mlBtn && enBtn) {
      mlBtn.classList.toggle('active', lang === 'ml');
      enBtn.classList.toggle('active', lang === 'en');
    }

    const entranceSel = document.getElementById('entrance-lang-select');
    const drawerSel = document.getElementById('drawer-lang-select');
    if (entranceSel) entranceSel.value = lang;
    if (drawerSel) drawerSel.value = lang;

    const brandText = document.getElementById('entrance-brand-text');
    const enterText = document.getElementById('entrance-enter-text');
    if (brandText) brandText.textContent = t('entrance_brand');
    if (enterText) enterText.textContent = t('entrance_enter');

    document.querySelectorAll('[data-i18n]').forEach(el => {
      const k = el.getAttribute('data-i18n');
      if (k) el.textContent = t(k);
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
      const k = el.getAttribute('data-i18n-placeholder');
      if (k) el.placeholder = t(k);
    });
    document.querySelectorAll('[data-i18n-title]').forEach(el => {
      const k = el.getAttribute('data-i18n-title');
      if (k) el.title = t(k);
    });

    updateBagCountersUI();
    updateDoorButtonUI();
    updateEntranceStatsUI();
    if (typeof updateCameraModeUI === 'function') updateCameraModeUI();
    if (typeof renderCategoryPills === 'function') renderCategoryPills();
    if (typeof populateCategorySelect === 'function') populateCategorySelect();
    if (typeof populateDrawerCategories === 'function') populateDrawerCategories();
    if (state.focusedBookMesh && document.getElementById('book-inspect-card')?.style.display !== 'none') {
      showBookInspectCard(state.focusedBookMesh.userData.book, state.focusedBookMesh.userData.slot);
    }
    if (document.getElementById('admin-modal')?.style.display === 'flex') {
      if (typeof renderManageBooksTable === 'function') renderManageBooksTable();
      if (typeof renderShelvesTable === 'function') renderShelvesTable();
    }
    if (document.getElementById('miniature-library-modal')?.style.display === 'flex') {
      renderMiniatureFloorMap();
    }
    if (document.getElementById('material-studio-modal')?.style.display === 'flex' && typeof renderMaterialPresets === 'function') {
      renderMaterialPresets();
    }
  }
  window.setLanguage = setLanguage;

  addSafeListener('lang-ml-btn', 'click', () => {
    sfx.playClick();
    setLanguage('ml');
  });
  addSafeListener('lang-en-btn', 'click', () => {
    sfx.playClick();
    setLanguage('en');
  });
  const entranceLangSel = document.getElementById('entrance-lang-select');
  if (entranceLangSel) {
    entranceLangSel.addEventListener('change', (e) => {
      sfx.playClick();
      setLanguage(e.target.value);
    });
  }
  const drawerLangSel = document.getElementById('drawer-lang-select');
  if (drawerLangSel) {
    drawerLangSel.addEventListener('change', (e) => {
      sfx.playClick();
      setLanguage(e.target.value);
    });
  }

  const savedLang = localStorage.getItem('smart_lib_lang') || 'ml';
  setLanguage(savedLang);

  // Entrance Gate: clicking plaque zooms up close/out; clicking anywhere else straightens, opens door & enters
  addSafeListener('gate-enter-btn', 'click', (e) => {
    e.stopPropagation();
    openDoorAndEnter();
  });
  addSafeListener('plaque-back-hint', 'click', (e) => {
    e.stopPropagation();
    zoomOutFromPlaque();
  });
  addSafeListener('entrance-gate-overlay', 'click', (e) => {
    if (document.body.classList.contains('at-entrance') && !isDoorOpen) {
      handleEntrancePointerClick(e.clientX, e.clientY);
    }
  });
  addSafeListener('header-exit-btn', 'click', () => {
    sfx.playClick();
    if (state.focusedBookMesh) putBackBook(false);
    closeDoorAndExit();
  });

  // On-screen walk navigation pad buttons
  const bindWalkBtn = (id, key) => {
    const el = document.getElementById(id);
    if (!el) return;
    const start = (e) => { e.preventDefault(); walkKeys[key] = true; };
    const stop = (e) => { e.preventDefault(); walkKeys[key] = false; };
    el.addEventListener('pointerdown', start);
    el.addEventListener('pointerup', stop);
    el.addEventListener('pointerleave', stop);
    el.addEventListener('pointercancel', stop);
  };
  bindWalkBtn('walk-forward-btn', 'forward');
  bindWalkBtn('walk-backward-btn', 'backward');
  bindWalkBtn('walk-left-btn', 'left');
  bindWalkBtn('walk-right-btn', 'right');

  // Camera Action Buttons
  function updateCameraModeUI() {
    const drawerStatus = document.getElementById('drawer-camera-mode-status');
    const modeLabel = state.cameraMode === 'systematic'
      ? (window.t ? window.t('cam_systematic') : 'സിസ്റ്റമാറ്റിക്')
      : (window.t ? window.t('cam_free') : 'ഫ്രീ ഫ്ലൈറ്റ്');
    if (drawerStatus) drawerStatus.textContent = modeLabel;

    const btn = document.getElementById('camera-mode-btn');
    const label = document.getElementById('camera-mode-label');
    if (!btn || !label) return;
    if (state.cameraMode === 'systematic') {
      label.textContent = modeLabel;
      btn.title = modeLabel;
      btn.innerHTML = `<i data-lucide="footprints"></i><span id="camera-mode-label">${modeLabel}</span>`;
    } else {
      label.textContent = modeLabel;
      btn.title = modeLabel;
      btn.innerHTML = `<i data-lucide="zap"></i><span id="camera-mode-label">${modeLabel}</span>`;
    }
    if (window.applyCameraControlMode) {
      window.applyCameraControlMode();
    }
    if (window.lucide && window.lucide.createIcons) {
      try { lucide.createIcons(); } catch (e) { /* ignored */ }
    }
  }

  // 3-Line Hamburger Menu & Slide-out Drawer
  const menuToggleBtn = document.getElementById('menu-toggle-btn');
  const menuDrawer = document.getElementById('menu-drawer');
  const menuBackdrop = document.getElementById('menu-drawer-backdrop');
  const closeDrawerBtn = document.getElementById('close-drawer-btn');

  function openDrawer() {
    sfx.playClick();
    if (menuDrawer) menuDrawer.classList.add('active');
    if (menuBackdrop) menuBackdrop.classList.add('active');
    populateDrawerCategories();
    updateCameraModeUI();
    updateDoorButtonUI();
  }

  function closeDrawer() {
    sfx.playClick();
    if (menuDrawer) menuDrawer.classList.remove('active');
    if (menuBackdrop) menuBackdrop.classList.remove('active');
  }

  if (menuToggleBtn) menuToggleBtn.addEventListener('click', openDrawer);
  if (closeDrawerBtn) closeDrawerBtn.addEventListener('click', closeDrawer);
  if (menuBackdrop) menuBackdrop.addEventListener('click', closeDrawer);

  addSafeListener('drawer-door-btn', 'click', () => {
    sfx.playClick();
    if (state.focusedBookMesh) putBackBook(false);
    if (!isDoorOpen) {
      openDoorAndEnter();
    } else {
      closeDoorAndExit();
    }
    closeDrawer();
  });

  addSafeListener('drawer-camera-mode-btn', 'click', () => {
    state.cameraMode = state.cameraMode === 'systematic' ? 'free' : 'systematic';
    localStorage.setItem('lib_camera_mode', state.cameraMode);
    sfx.playClick();
    updateCameraModeUI();
  });

  addSafeListener('drawer-overview-btn', 'click', () => {
    sfx.playClick();
    if (state.focusedBookMesh) putBackBook(false);
    state.isOverviewMode = true;
    gsap.to(camera.position, { x: 0, y: 8.5, z: 8.0, duration: 1.8, ease: 'power2.inOut' });
    gsap.to(controls.target, { x: 0, y: 0.5, z: 0, duration: 1.8, ease: 'power2.inOut' });
    closeDrawer();
  });

  addSafeListener('drawer-miniature-btn', 'click', () => {
    sfx.playClick();
    openMiniatureLibraryModal();
    closeDrawer();
  });

  addSafeListener('drawer-terminal-btn', 'click', () => {
    sfx.playClick();
    openDataTerminalModal();
    closeDrawer();
  });

  addSafeListener('drawer-add-book-btn', 'click', () => {
    sfx.playClick();
    const adminModal = document.getElementById('admin-modal');
    if (adminModal) {
      adminModal.style.display = 'flex';
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      const formTab = document.querySelector('.tab-btn[data-tab="form"]');
      if (formTab) formTab.classList.add('active');
      document.getElementById('add-book-form').style.display = 'flex';
      document.getElementById('manage-books-tab').style.display = 'none';
      document.getElementById('shelves-tab').style.display = 'none';
      if (window.lucide && window.lucide.createIcons) lucide.createIcons();
    }
    closeDrawer();
  });

  addSafeListener('drawer-shelves-btn', 'click', () => {
    sfx.playClick();
    const adminModal = document.getElementById('admin-modal');
    if (adminModal) {
      adminModal.style.display = 'flex';
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      const shelvesTabBtn = document.querySelector('.tab-btn[data-tab="shelves"]');
      if (shelvesTabBtn) shelvesTabBtn.classList.add('active');
      document.getElementById('add-book-form').style.display = 'none';
      document.getElementById('manage-books-tab').style.display = 'none';
      document.getElementById('shelves-tab').style.display = 'flex';
      renderShelvesTable();
      if (window.lucide && window.lucide.createIcons) lucide.createIcons();
    }
    closeDrawer();
  });

  addSafeListener('drawer-room-btn', 'click', () => {
    sfx.playClick();
    const roomModal = document.getElementById('room-settings-modal');
    if (roomModal) roomModal.style.display = 'flex';
    closeDrawer();
  });

  addSafeListener('drawer-appearance-btn', 'click', () => {
    sfx.playClick();
    if (typeof openMaterialStudioModal === 'function') openMaterialStudioModal();
    closeDrawer();
  });

  // Room Wall Sliders
  const wallDistSlider = document.getElementById('wall-distance-slider');
  const wallLengthSlider = document.getElementById('wall-length-slider');
  const wallHeightSlider = document.getElementById('wall-height-slider');

  if (wallDistSlider) {
    wallDistSlider.addEventListener('input', (e) => {
      updateRoomDimensions(e.target.value, state.roomArchitecture.wallLength, state.roomArchitecture.wallHeight);
    });
  }
  if (wallLengthSlider) {
    wallLengthSlider.addEventListener('input', (e) => {
      updateRoomDimensions(state.roomArchitecture.wallDistance, e.target.value, state.roomArchitecture.wallHeight);
    });
  }
  if (wallHeightSlider) {
    wallHeightSlider.addEventListener('input', (e) => {
      updateRoomDimensions(state.roomArchitecture.wallDistance, state.roomArchitecture.wallLength, e.target.value);
    });
  }
  addSafeListener('close-room-modal-btn', 'click', () => {
    const roomModal = document.getElementById('room-settings-modal');
    if (roomModal) roomModal.style.display = 'none';
  });
  addSafeListener('done-room-modal-btn', 'click', () => {
    const roomModal = document.getElementById('room-settings-modal');
    if (roomModal) roomModal.style.display = 'none';
  });
  addSafeListener('reset-room-modal-btn', 'click', () => {
    resetRoomDimensions();
  });

  const autoFitCb = document.getElementById('auto-fit-shelves-cb');
  if (autoFitCb) {
    autoFitCb.checked = state.libraryScaleConfig.autoFitShelves !== false;
    autoFitCb.addEventListener('change', (e) => {
      state.libraryScaleConfig.autoFitShelves = e.target.checked;
      localStorage.setItem('smart_library_auto_fit_shelves', e.target.checked.toString());
      applyLibraryScaleAndCapacity(true);
    });
  }

  // Library / Shelf Scale, Height, Bay Capacity & Book Thickness sliders
  const shelfScaleSlider = document.getElementById('shelf-scale-slider');
  const shelfHeightSlider = document.getElementById('shelf-height-slider');
  const slotsPerBaySlider = document.getElementById('slots-per-bay-slider');
  const slotsPerBayAuto = document.getElementById('slots-per-bay-auto');
  const bookThicknessSlider = document.getElementById('book-thickness-slider');

  if (shelfScaleSlider) {
    shelfScaleSlider.addEventListener('input', (e) => {
      state.libraryScaleConfig.shelfScale = parseFloat(e.target.value) || 1.0;
      applyLibraryScaleAndCapacity(true);
    });
  }
  if (shelfHeightSlider) {
    shelfHeightSlider.addEventListener('input', (e) => {
      state.libraryScaleConfig.shelfHeightScale = parseFloat(e.target.value) || 1.0;
      applyLibraryScaleAndCapacity(true);
    });
  }
  if (slotsPerBayAuto) {
    slotsPerBayAuto.addEventListener('change', (e) => {
      state.libraryScaleConfig.slotsPerBayAuto = e.target.checked;
      applyLibraryScaleAndCapacity(true);
    });
  }
  if (slotsPerBaySlider) {
    slotsPerBaySlider.addEventListener('input', (e) => {
      state.libraryScaleConfig.slotsPerBayAuto = false;
      state.libraryScaleConfig.slotsPerBay = parseInt(e.target.value, 10) || 14;
      applyLibraryScaleAndCapacity(true);
    });
  }
  if (bookThicknessSlider) {
    bookThicknessSlider.addEventListener('input', (e) => {
      const cm = parseFloat(e.target.value) || 1.8;
      state.libraryScaleConfig.defaultBookThickness = cm / 100;
      applyLibraryScaleAndCapacity(true);
    });
  }

  const bookHeightSlider = document.getElementById('book-height-slider');
  if (bookHeightSlider) {
    bookHeightSlider.addEventListener('input', (e) => {
      const cm = parseFloat(e.target.value) || 25.0;
      state.libraryScaleConfig.defaultBookHeight = cm / 100;
      applyLibraryScaleAndCapacity(true);
    });
  }

  const bookDepthSlider = document.getElementById('book-depth-slider');
  if (bookDepthSlider) {
    bookDepthSlider.addEventListener('input', (e) => {
      const cm = parseFloat(e.target.value) || 18.0;
      state.libraryScaleConfig.defaultBookDepth = cm / 100;
      applyLibraryScaleAndCapacity(true);
    });
  }

  const addBookCatSel = document.getElementById('book-category');
  if (addBookCatSel) {
    addBookCatSel.addEventListener('change', syncAddBookFaceOptions);
  }

  const addBookThickSel = document.getElementById('book-thickness');
  const addBookThickCustom = document.getElementById('book-thickness-custom-cm');
  if (addBookThickSel && addBookThickCustom) {
    addBookThickSel.addEventListener('change', () => {
      addBookThickCustom.style.display = addBookThickSel.value === 'custom' ? 'block' : 'none';
    });
  }

  // Data Terminal Modal listeners
  addSafeListener('close-terminal-modal-btn', 'click', () => {
    const termModal = document.getElementById('data-terminal-modal');
    if (termModal) termModal.style.display = 'none';
  });

  const termInput = document.getElementById('terminal-data-input');
  const analyzeBtn = document.getElementById('analyze-terminal-data-btn');
  const importBtn = document.getElementById('import-terminal-books-btn');
  const previewSection = document.getElementById('terminal-preview-section');
  const previewTbody = document.getElementById('terminal-preview-tbody');
  const parsedCountEl = document.getElementById('parsed-books-count');

  addSafeListener('template-sql-btn', 'click', () => {
    if (termInput) {
      termInput.value = `INSERT INTO books (title, author, category, barcode, book_number) VALUES
('ആടുജീവിതം', 'ബെന്യാമിൻ', 'നോവലുകൾ', '978817208101', 'B-101'),
('രണ്ടാമൂഴം', 'എം.ടി. വാസുദേവൻ നായർ', 'നോവലുകൾ', '978817208102', 'B-102'),
('ഭൂമിയുടെ അവകാശികൾ', 'വൈക്കം മുഹമ്മദ് ബഷീർ', 'സാഹിത്യം', '978817208103', 'B-103'),
('ബ്രീഫ് ഹിസ്റ്ററി ഓഫ് ടൈം', 'സ്റ്റീഫൻ ഹോക്കിംഗ്', 'സയൻസ് & ടെക്നോളജി', '978817208104', 'B-104');`;
    }
  });

  addSafeListener('template-csv-btn', 'click', () => {
    if (termInput) {
      termInput.value = `Title, Author, Category, Barcode, Book Number
മയ്യഴിപ്പുഴയുടെ തീരങ്ങളിൽ, എം. മുകുന്ദൻ, നോവലുകൾ, 978817208105, B-105
ഖസാക്കിന്റെ ഇതിഹാസം, ഒ.വി. വിജയൻ, സാഹിത്യം, 978817208106, B-106
കോസ്‌മോസ്, കാൾ സാഗൻ, സയൻസ് & ടെക്നോളജി, 978817208107, B-107`;
    }
  });

  addSafeListener('template-json-btn', 'click', () => {
    if (termInput) {
      termInput.value = `[
  { "title": "ഒരു സങ്കീർത്തനം പോലെ", "author": "പെരുമ്പടവം ശ്രീധരൻ", "category": "നോവലുകൾ", "barcode": "978817208108", "book_number": "B-108" },
  { "title": "ഐൻസ്റ്റീന്റെ സിദ്ധാന്തം", "author": "ഡോ. എ.പി.ജെ", "category": "സയൻസ് & ടെക്നോളജി", "barcode": "978817208109", "book_number": "B-109" }
]`;
    }
  });

  addSafeListener('clear-terminal-btn', 'click', () => {
    if (termInput) termInput.value = '';
    if (previewSection) previewSection.style.display = 'none';
    if (importBtn) {
      importBtn.disabled = true;
      if (parsedCountEl) parsedCountEl.textContent = '0';
    }
    parsedTerminalBooks = [];
  });

  if (analyzeBtn) {
    analyzeBtn.addEventListener('click', () => {
      sfx.playClick();
      const raw = termInput ? termInput.value : '';
      const list = parseTerminalData(raw);
      if (list.length === 0) {
        alert('ഡാറ്റ കണ്ടെത്തിയില്ല! ദയവായി സാധുവായ SQL, CSV, അല്ലെങ്കിൽ JSON ഫോർമാറ്റിൽ നൽകുക.');
        return;
      }

      // Middle-out slot allocation
      const assignedSlots = new Set();
      const defaultThick = getEffectiveBookThickness(null);
      parsedTerminalBooks = list.map(b => {
        const alloc = allocateMiddleOutSlot(b.category, assignedSlots);
        return { ...b, alloc, thickness: defaultThick };
      });

      if (parsedCountEl) parsedCountEl.textContent = parsedTerminalBooks.length;
      if (importBtn) importBtn.disabled = false;

      // Render preview table with per-book thickness selector
      if (previewTbody) {
        previewTbody.innerHTML = parsedTerminalBooks.map((b, idx) => {
          return `
            <tr>
              <td><strong>${b.title}</strong></td>
              <td>${b.author}</td>
              <td><span style="background: rgba(56, 189, 248, 0.15); color: #38bdf8; padding: 2px 6px; border-radius: 4px; font-size: 0.76rem;">${b.alloc.categoryName}</span></td>
              <td><code>${b.barcode}</code></td>
              <td>${b.book_number}</td>
              <td><span style="color: #34d399; font-weight: 700;">${b.alloc.shelf} • Rack ${b.alloc.rack}</span></td>
              <td>
                <select class="term-row-thickness" data-idx="${idx}" style="font-size: 0.74rem; padding: 3px 6px; background: #0f172a; color: #f1f5f9; border: 1px solid rgba(255,255,255,0.2); border-radius: 5px;">
                  <option value="0.020" ${Math.abs(b.thickness - 0.020) < 0.002 ? 'selected' : ''}>2.0 cm (Very Thin)</option>
                  <option value="0.026" ${Math.abs(b.thickness - 0.026) < 0.002 ? 'selected' : ''}>2.6 cm (Thin)</option>
                  <option value="0.038" ${Math.abs(b.thickness - 0.038) < 0.002 ? 'selected' : ''}>3.8 cm (Normal)</option>
                  <option value="0.052" ${Math.abs(b.thickness - 0.052) < 0.002 ? 'selected' : ''}>5.2 cm (Thick)</option>
                </select>
              </td>
            </tr>
          `;
        }).join('');

        previewTbody.querySelectorAll('.term-row-thickness').forEach(sel => {
          sel.addEventListener('change', (e) => {
            const idx = parseInt(e.target.dataset.idx, 10);
            if (parsedTerminalBooks[idx]) {
              parsedTerminalBooks[idx].thickness = parseFloat(e.target.value) || 0.038;
            }
          });
        });
      }
      if (previewSection) previewSection.style.display = 'block';
    });
  }

  const bulkThickSel = document.getElementById('terminal-bulk-thickness');
  const bulkThickCm = document.getElementById('terminal-bulk-thickness-cm');
  if (bulkThickSel && bulkThickCm) {
    bulkThickSel.addEventListener('change', () => {
      bulkThickCm.style.display = bulkThickSel.value === 'custom' ? 'inline-block' : 'none';
    });
  }

  addSafeListener('apply-terminal-thickness-btn', 'click', () => {
    if (!parsedTerminalBooks.length) return;
    sfx.playClick();
    let meters = 0.038;
    if (bulkThickSel) {
      if (bulkThickSel.value === 'custom' && bulkThickCm) {
        const cm = Math.max(1.5, Math.min(7.0, parseFloat(bulkThickCm.value) || 3.8));
        meters = cm / 100;
      } else {
        meters = parseFloat(bulkThickSel.value) || 0.038;
      }
    }
    const scopeEl = document.getElementById('terminal-bulk-scope');
    const scope = scopeEl ? scopeEl.value : 'all';
    const halfIdx = Math.ceil(parsedTerminalBooks.length / 2);

    parsedTerminalBooks.forEach((b, idx) => {
      const match = scope === 'all'
        || (scope === 'first_half' && idx < halfIdx)
        || (scope === 'second_half' && idx >= halfIdx)
        || (scope === 'alternate' && idx % 2 === 0);
      if (match) {
        b.thickness = meters;
      }
    });

    if (previewTbody) {
      previewTbody.querySelectorAll('.term-row-thickness').forEach(sel => {
        const idx = parseInt(sel.dataset.idx, 10);
        const val = parsedTerminalBooks[idx] ? parsedTerminalBooks[idx].thickness : 0.038;
        const valStr = val.toFixed(3);
        if (!Array.from(sel.options).some(o => o.value === valStr)) {
          const opt = document.createElement('option');
          opt.value = valStr;
          opt.textContent = `${(val * 100).toFixed(1)} cm (Custom)`;
          sel.appendChild(opt);
        }
        sel.value = valStr;
      });
    }
  });

  if (importBtn) {
    importBtn.addEventListener('click', async () => {
      if (parsedTerminalBooks.length === 0) return;
      sfx.playClick();

      // Persist any newly auto-created categories first
      const newCats = state.categories.filter(c => c.isNewAuto);
      for (const nc of newCats) {
        delete nc.isNewAuto;
        try {
          await fetch('/api/categories', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(nc)
          });
        } catch (e) { /* ignored */ }
      }

      const palette = ['#1e3a8a', '#991b1b', '#065f46', '#854d0e', '#581c87', '#155e75', '#831843'];
      const importedBooks = [];
      parsedTerminalBooks.forEach((b, idx) => {
        const newBook = {
          id: b.book_number || `BK-${Date.now()}-${idx}`,
          title: b.title,
          author: b.author,
          category: b.alloc.category,
          barcode: b.barcode,
          color: palette[idx % palette.length],
          thickness: b.thickness || getEffectiveBookThickness(null)
        };
        if (!b.alloc.unassignedShelf && b.alloc.shelfObj) {
          newBook.customShelf = b.alloc.shelf;
          newBook.customFace = b.alloc.face;
          newBook.customRack = b.alloc.rack;
          newBook.customBay = b.alloc.bay;
          newBook.customSlot = b.alloc.slotInBay;
        }
        state.books.push(newBook);
        importedBooks.push(newBook);
      });

      for (const nb of importedBooks) {
        try {
          await fetch('/api/books', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(nb)
          });
        } catch (e) { /* ignored */ }
      }

      try {
        localStorage.setItem('smart_library_custom_books', JSON.stringify(state.books));
      } catch (e) { /* ignored */ }

      renderCategoryPills();
      populateCategorySelect();
      populateDrawerCategories();
      rebuildAll3DBooks();
      renderManageBooksTable();

      const modal = document.getElementById('data-terminal-modal');
      if (modal) modal.style.display = 'none';

      const pendingCount = parsedTerminalBooks.filter(b => b.alloc && b.alloc.unassignedShelf).length;
      if (pendingCount > 0) {
        alert(`${parsedTerminalBooks.length} ബുക്കുകൾ ചേർത്തു! (${pendingCount} എണ്ണം ഷെൽഫ് കാറ്റഗറി സെറ്റ് ചെയ്യുന്നതുവരെ Wall Shelf-ൽ ഇരിക്കും—ഷെൽഫിൽ കാറ്റഗറി സെറ്റ് ചെയ്യുമ്പോൾ തനിയെ ആ ഷെൽഫിലേക്ക് മാറും!)`);
      } else {
        alert(`${parsedTerminalBooks.length} ബുക്കുകൾ ഷെൽഫിൽ മിഡിൽ-ഔട്ട് ഓർഡറിൽ (Rack 3 നടുവിൽ നിന്ന്) വിജയകരമായി ചേർത്തു!`);
      }

      if (parsedTerminalBooks.length > 0 && parsedTerminalBooks[0].alloc) {
        const firstShelf = parsedTerminalBooks[0].alloc.shelfObj;
        if (firstShelf) {
          state.isOverviewMode = false;
          const targetX = firstShelf.side === 'left' ? -2.2 : 2.2;
          gsap.to(camera.position, { x: 0, y: 1.6, z: firstShelf.three_pos[2], duration: 1.4, ease: 'power2.inOut' });
          gsap.to(controls.target, { x: targetX, y: 1.1, z: firstShelf.three_pos[2], duration: 1.5, ease: 'power2.inOut' });
        }
      }
      parsedTerminalBooks = [];
    });
  }

  addSafeListener('camera-mode-btn', 'click', () => {
    state.cameraMode = state.cameraMode === 'systematic' ? 'free' : 'systematic';
    localStorage.setItem('lib_camera_mode', state.cameraMode);
    sfx.playClick();
    updateCameraModeUI();
  });

  updateCameraModeUI();
  updateDoorButtonUI();

  addSafeListener('entrance-cam-btn', 'click', () => {
    sfx.playClick();
    if (state.focusedBookMesh) putBackBook(false);
    if (!isDoorOpen) {
      openDoorAndEnter();
    } else {
      closeDoorAndExit();
    }
  });

  addSafeListener('overview-cam-btn', 'click', () => {
    sfx.playClick();
    if (state.focusedBookMesh) putBackBook(false);
    state.isOverviewMode = true;
    gsap.to(camera.position, { x: 0, y: 8.5, z: 8.0, duration: 1.8, ease: 'power2.inOut' });
    gsap.to(controls.target, { x: 0, y: 0.5, z: 0, duration: 1.8, ease: 'power2.inOut' });
  });

  // Book Inspect Card buttons
  addSafeListener('close-inspect-btn', 'click', () => putBackBook(true));
  addSafeListener('put-back-btn', 'click', () => putBackBook(true));
  addSafeListener('issue-btn', 'click', () => {
    sfx.playClick();
    if (state.focusedBookMesh && state.focusedBookMesh.userData.book) {
      const msg = window.t ? window.t('alert_issued') : 'Issued!';
      alert(`"${state.focusedBookMesh.userData.book.title}" — ${msg}`);
    }
    putBackBook(true);
  });

  // Move book button from Inspect Card
  const moveBookBtn = document.getElementById('move-book-btn');
  if (moveBookBtn) {
    moveBookBtn.addEventListener('click', () => {
      sfx.playClick();
      if (state.focusedBookMesh && state.focusedBookMesh.userData.book) {
        openEditLocationModal(state.focusedBookMesh.userData.book.id);
      }
    });
  }

  // Edit Location Modal close buttons & form
  const editModal = document.getElementById('edit-location-modal');
  const closeEditModalBtn = document.getElementById('close-edit-modal-btn');
  const cancelEditBtn = document.getElementById('cancel-edit-btn');
  if (closeEditModalBtn) {
    closeEditModalBtn.addEventListener('click', () => {
      if (editModal) editModal.style.display = 'none';
    });
  }
  if (cancelEditBtn) {
    cancelEditBtn.addEventListener('click', () => {
      if (editModal) editModal.style.display = 'none';
    });
  }

  const editLocationForm = document.getElementById('edit-location-form');
  if (editLocationForm) {
    editLocationForm.addEventListener('submit', onEditLocationSubmit);
  }

  // Admin Modal Buttons
  const adminModal = document.getElementById('admin-modal');
  addSafeListener('admin-panel-btn', 'click', () => {
    sfx.playClick();
    if (adminModal) {
      adminModal.style.display = 'flex';
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      const formTab = document.querySelector('.tab-btn[data-tab="form"]');
      if (formTab) formTab.classList.add('active');
      const addBookForm = document.getElementById('add-book-form');
      if (addBookForm) addBookForm.style.display = 'flex';
      const mBooksTab = document.getElementById('manage-books-tab');
      if (mBooksTab) mBooksTab.style.display = 'none';
      const sTab = document.getElementById('shelves-tab');
      if (sTab) sTab.style.display = 'none';
      if (window.lucide) lucide.createIcons();
    }
  });

  // Shelf & Category Manager button in top bar
  const shelfMgrBtn = document.getElementById('shelf-mgr-btn');
  if (shelfMgrBtn) {
    shelfMgrBtn.addEventListener('click', () => {
      sfx.playClick();
      adminModal.style.display = 'flex';
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      const shelvesTabBtn = document.querySelector('.tab-btn[data-tab="shelves"]');
      if (shelvesTabBtn) shelvesTabBtn.classList.add('active');

      document.getElementById('add-book-form').style.display = 'none';
      document.getElementById('manage-books-tab').style.display = 'none';
      document.getElementById('shelves-tab').style.display = 'flex';
      renderShelvesTable();
      lucide.createIcons();
    });
  }

  addSafeListener('close-modal-btn', 'click', () => {
    if (adminModal) adminModal.style.display = 'none';
  });
  addSafeListener('cancel-add-btn', 'click', () => {
    if (adminModal) adminModal.style.display = 'none';
  });

  // Admin Modal Tabs
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      sfx.playClick();
      const tab = e.currentTarget.dataset.tab;
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      e.currentTarget.classList.add('active');

      document.getElementById('add-book-form').style.display = tab === 'form' ? 'flex' : 'none';
      document.getElementById('manage-books-tab').style.display = tab === 'manage' ? 'block' : 'none';
      document.getElementById('shelves-tab').style.display = tab === 'shelves' ? 'flex' : 'none';

      if (tab === 'manage') renderManageBooksTable();
      if (tab === 'shelves') renderShelvesTable();
      lucide.createIcons();
    });
  });

  // Add Category Modal triggers & handlers
  const openAddCatBtn = document.getElementById('open-add-cat-btn');
  if (openAddCatBtn) {
    openAddCatBtn.addEventListener('click', () => {
      sfx.playClick();
      populateAssignRowSelect();
      document.getElementById('add-category-modal').style.display = 'flex';
      lucide.createIcons();
    });
  }

  const closeAddCatBtn = document.getElementById('close-add-cat-modal-btn');
  const cancelAddCatBtn = document.getElementById('cancel-add-cat-btn');
  if (closeAddCatBtn) {
    closeAddCatBtn.addEventListener('click', () => {
      document.getElementById('add-category-modal').style.display = 'none';
    });
  }
  if (cancelAddCatBtn) {
    cancelAddCatBtn.addEventListener('click', () => {
      document.getElementById('add-category-modal').style.display = 'none';
    });
  }

  const addCatForm = document.getElementById('add-category-form');
  if (addCatForm) {
    addCatForm.addEventListener('submit', onAddCategorySubmit);
  }

  const catSideSelect = document.getElementById('cat-side');
  if (catSideSelect) {
    catSideSelect.addEventListener('change', populateAssignRowSelect);
  }

  const catColorInput = document.getElementById('cat-color');
  if (catColorInput) {
    catColorInput.addEventListener('input', (e) => {
      document.getElementById('cat-color-hex').textContent = e.target.value;
    });
  }

  // Shelf Wing Filter Buttons
  document.querySelectorAll('.shelf-wing-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      sfx.playClick();
      document.querySelectorAll('.shelf-wing-btn').forEach(b => b.classList.remove('active'));
      e.currentTarget.classList.add('active');
      const wing = e.currentTarget.dataset.wing;
      renderShelvesTable(wing);
    });
  });

  // Shelf Direct Inspect Card buttons
  const closeShelfInspectBtn = document.getElementById('close-shelf-inspect-btn');
  if (closeShelfInspectBtn) {
    closeShelfInspectBtn.addEventListener('click', () => {
      document.getElementById('shelf-inspect-card').style.display = 'none';
      state.inspectedShelf = null;
      highlightActiveShelf(null);
    });
  }

  // Category mode radio toggles
  const modeSingleRadio = document.getElementById('mode-single');
  const modeSplitRadio = document.getElementById('mode-split');
  const singleCatWrap = document.getElementById('single-cat-wrap');
  const splitCatWrap = document.getElementById('split-cat-wrap');

  if (modeSingleRadio && modeSplitRadio) {
    modeSingleRadio.addEventListener('change', () => {
      if (singleCatWrap) singleCatWrap.style.display = 'block';
      if (splitCatWrap) splitCatWrap.style.display = 'none';
    });
    modeSplitRadio.addEventListener('change', () => {
      if (singleCatWrap) singleCatWrap.style.display = 'none';
      if (splitCatWrap) splitCatWrap.style.display = 'block';
    });
  }

  const shelfSaveCatBtn = document.getElementById('shelf-save-cat-btn');
  if (shelfSaveCatBtn) {
    shelfSaveCatBtn.addEventListener('click', async () => {
      if (!state.inspectedShelf) return;
      const shelf = state.inspectedShelf;
      const isSplit = modeSplitRadio && modeSplitRadio.checked;
      const activeFace = state.inspectedFace === 'back' ? 'back' : 'front';

      let singleCatId = document.getElementById('shelf-quick-cat-select').value;
      let frontCatId = document.getElementById('shelf-front-cat-select') ? document.getElementById('shelf-front-cat-select').value : singleCatId;
      let backCatId = document.getElementById('shelf-back-cat-select') ? document.getElementById('shelf-back-cat-select').value : singleCatId;

      const customNameInput = document.getElementById('shelf-cat-custom-name');
      const customName = customNameInput ? customNameInput.value.trim() : '';

      if (isSplit) {
        if (activeFace === 'back') {
          shelf.custom_sticker_back = customName;
        } else {
          shelf.custom_sticker_front = customName;
        }
        shelf.custom_sticker_text = '';

        // If user typed custom text and active face dropdown is blank, auto-match or create category
        const activeFaceCatId = activeFace === 'back' ? backCatId : frontCatId;
        if (customName && !activeFaceCatId) {
          const singleLineName = customName.replace(/\s*\n\s*/g, ' ').trim();
          let found = state.categories.find(c =>
            c.name.toLowerCase() === singleLineName.toLowerCase() ||
            singleLineName.toLowerCase().includes(c.id.toLowerCase())
          );
          if (!found) {
            const newId = 'cat_' + Date.now();
            found = {
              id: newId,
              name: singleLineName,
              color: '#38bdf8',
              side: shelf.side,
              rows: [shelf.row],
              diagram_number: activeFace === 'back' ? shelf.diagram_back : shelf.diagram_front
            };
            state.categories.push(found);
            populateCategorySelect();
            populateDrawerCategories();
          }
          if (activeFace === 'back') backCatId = found.id;
          else frontCatId = found.id;
        }
      } else {
        shelf.custom_sticker_text = customName;
        if (customName) {
          const singleLineName = customName.replace(/\s*\n\s*/g, ' ').trim();
          let found = state.categories.find(c =>
            c.name.toLowerCase() === singleLineName.toLowerCase() ||
            c.name.toLowerCase().includes(singleLineName.toLowerCase()) ||
            singleLineName.toLowerCase().includes(c.id.toLowerCase())
          );
          if (!found) {
            const newId = 'cat_' + Date.now();
            found = {
              id: newId,
              name: singleLineName,
              color: '#38bdf8',
              side: shelf.side,
              rows: [shelf.row]
            };
            state.categories.push(found);
            populateCategorySelect();
            populateDrawerCategories();
          }
          singleCatId = found.id;
        }
      }

      shelf.category_mode = isSplit ? 'split' : 'single';
      shelf.category = isSplit ? (frontCatId || backCatId || '') : singleCatId;
      shelf.category_front = frontCatId;
      shelf.category_back = backCatId;

      sfx.playSuccess();

      try {
        await fetch('/api/shelves/category', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            shelfName: shelf.name,
            categoryMode: shelf.category_mode,
            categoryId: shelf.category,
            categoryFront: shelf.category_front,
            categoryBack: shelf.category_back,
            customStickerText: shelf.custom_sticker_text,
            customStickerFront: shelf.custom_sticker_front,
            customStickerBack: shelf.custom_sticker_back
          })
        });
      } catch (err) {
        console.warn('Backend update failed:', err);
      }

      rebuildAll3DBooks();
      rebuild3DCategorySigns();
      rebuildAllBuiltinShelfStickers();
      renderCategoryPills();
      populateDrawerCategories();
      renderShelvesTable();
      document.getElementById('shelf-inspect-card').style.display = 'none';
      highlightActiveShelf(null);

      const navCat = shelf.category_front || shelf.category_back || shelf.category;
      if (navCat) {
        state.activeCategory = navCat;
        renderCategoryPills();
        navigateToCategory(navCat);
      }
    });
  }

  const shelfAddBookBtn = document.getElementById('shelf-add-book-btn');
  if (shelfAddBookBtn) {
    shelfAddBookBtn.addEventListener('click', () => {
      if (!state.inspectedShelf) return;
      const shelf = state.inspectedShelf;
      document.getElementById('shelf-inspect-card').style.display = 'none';
      highlightActiveShelf(null);
      adminModal.style.display = 'flex';
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      document.querySelector('.tab-btn[data-tab="form"]').classList.add('active');
      document.getElementById('add-book-form').style.display = 'flex';
      document.getElementById('manage-books-tab').style.display = 'none';
      document.getElementById('shelves-tab').style.display = 'none';

      if (shelf.category) {
        document.getElementById('book-category').value = shelf.category;
        syncAddBookFaceOptions();
      }
      lucide.createIcons();
    });
  }

  // Interactive Shelf Movement Nudge Listeners
  document.querySelectorAll('.shelf-step-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      sfx.playClick();
      document.querySelectorAll('.shelf-step-btn').forEach(b => b.classList.remove('active'));
      e.currentTarget.classList.add('active');
      currentShelfMoveStep = parseFloat(e.currentTarget.dataset.step) || 0.10;
    });
  });

  addSafeListener('shelf-move-x-neg', 'click', () => moveInspectedShelf(-currentShelfMoveStep, 0));
  addSafeListener('shelf-move-x-pos', 'click', () => moveInspectedShelf(currentShelfMoveStep, 0));
  addSafeListener('shelf-move-z-neg', 'click', () => moveInspectedShelf(0, -currentShelfMoveStep));
  addSafeListener('shelf-move-z-pos', 'click', () => moveInspectedShelf(0, currentShelfMoveStep));
  addSafeListener('shelf-reset-pos-btn', 'click', () => resetInspectedShelfPosition());

  // Add Book Form Submit
  document.getElementById('add-book-form').addEventListener('submit', onAddBookSubmit);

  // Color picker hex update
  document.getElementById('book-color').addEventListener('input', (e) => {
    document.getElementById('color-hex').textContent = e.target.value;
  });

  // Room & Wall Settings Modal Event Listeners
  const roomSettingsModal = document.getElementById('room-settings-modal');
  const roomSettingsBtn = document.getElementById('room-settings-btn');
  const closeRoomModalBtn = document.getElementById('close-room-modal-btn');
  const doneRoomModalBtn = document.getElementById('done-room-modal-btn');
  const wallSlider = document.getElementById('wall-distance-slider');

  if (roomSettingsBtn) {
    roomSettingsBtn.addEventListener('click', () => {
      sfx.playClick();
      if (roomSettingsModal) roomSettingsModal.style.display = 'flex';
      const curDist = state.roomArchitecture.wallDistance || 0.80;
      updateWallDistance(curDist, false);
      lucide.createIcons();
    });
  }

  if (closeRoomModalBtn) {
    closeRoomModalBtn.addEventListener('click', () => {
      if (roomSettingsModal) roomSettingsModal.style.display = 'none';
    });
  }

  if (doneRoomModalBtn) {
    doneRoomModalBtn.addEventListener('click', () => {
      sfx.playSuccess();
      if (roomSettingsModal) roomSettingsModal.style.display = 'none';
    });
  }

  const resetRoomModalBtn = document.getElementById('reset-room-modal-btn');
  if (resetRoomModalBtn) {
    resetRoomModalBtn.addEventListener('click', () => {
      resetRoomDimensions();
    });
  }

  if (wallSlider) {
    wallSlider.addEventListener('input', (e) => {
      updateWallDistance(parseFloat(e.target.value), true);
    });
  }

  document.querySelectorAll('.preset-dist-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      sfx.playClick();
      const dist = parseFloat(e.currentTarget.dataset.dist);
      updateWallDistance(dist, true);
    });
  });
}

function malayalamToRoman(text) {
  if (!text) return '';
  const cons = {
    'ക':'k','ഖ':'kh','ഗ':'g','ഘ':'gh','ങ':'ng',
    'ച':'ch','ഛ':'ch','ജ':'j','ഝ':'jh','ഞ':'nj',
    'ട':'t','ഠ':'t','ഡ':'d','ഢ':'d','ണ':'n',
    'ത':'th','ഥ':'th','ദ':'d','ധ':'dh','ന':'n','ഩ':'n',
    'പ':'p','ഫ':'f','ബ':'b','ഭ':'bh','മ':'m',
    'യ':'y','ര':'r','ല':'l','വ':'v','ശ':'sh','ഷ':'sh','സ':'s','ഹ':'h',
    'ള':'l','ഴ':'zh','റ':'r'
  };
  const indepVowels = {
    'അ':'a','ആ':'aa','ഇ':'i','ഈ':'ee','ഉ':'u','ഊ':'oo','ഋ':'ri',
    'എ':'e','ഏ':'e','ഐ':'ai','ഒ':'o','ഓ':'o','ഔ':'au','അം':'am'
  };
  const depVowels = {
    'ാ':'aa','ി':'i','ീ':'ee','ു':'u','ൂ':'oo','ൃ':'ri',
    'െ':'e','േ':'e','ൈ':'ai','ൊ':'o','ോ':'o','ൗ':'au','ം':'m','ഃ':'h'
  };
  const chillu = { 'ൺ':'n','ൻ':'n','ർ':'r','ൽ':'l','ൾ':'l','ൿ':'k' };
  const virama = '്';

  let out = '';
  const chars = Array.from(text.toLowerCase());
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (chillu[ch]) {
      out += chillu[ch];
    } else if (indepVowels[ch]) {
      out += indepVowels[ch];
    } else if (cons[ch]) {
      const next = chars[i + 1];
      if (next === virama) {
        out += cons[ch];
        i++;
      } else if (next && depVowels[next]) {
        out += cons[ch] + depVowels[next];
        i++;
      } else {
        out += cons[ch] + 'a';
      }
    } else if (depVowels[ch]) {
      out += depVowels[ch];
    } else if (ch !== virama && ch !== '\u200d' && ch !== '\u200c') {
      out += ch;
    }
  }
  return out;
}

function normalizeSearchFuzzy(text) {
  return malayalamToRoman(text || '')
    .toLowerCase()
    .replace(/aa/g, 'a')
    .replace(/ee|ii/g, 'i')
    .replace(/oo|uu/g, 'u')
    .replace(/th/g, 't')
    .replace(/dh/g, 'd')
    .replace(/kh/g, 'k')
    .replace(/gh/g, 'g')
    .replace(/bh/g, 'b')
    .replace(/ph/g, 'f')
    .replace(/sh/g, 's')
    .replace(/zh/g, 'z')
    .replace(/([a-z])\1+/g, '$1')
    .replace(/[^a-z0-9]/g, '');
}

function performSearch(query) {
  const searchDropdown = document.getElementById('search-dropdown');
  const resultsList = document.getElementById('search-results-list');
  const resultsCount = document.getElementById('results-count');

  const qRaw = (query || '').trim().toLowerCase();
  const qFuzzy = normalizeSearchFuzzy(qRaw);

  // Match Title, Author, Barcode, or Category in BOTH Malayalam and English/Manglish
  const matches = state.books.filter(b => {
    const catObj = state.categories.find(c => c.id === b.category);
    const catNames = catObj && catObj.names ? Object.values(catObj.names).join(' ') : '';
    const catDisplay = getCategoryDisplayName(b.category, false);
    const combinedRaw = `${b.title || ''} ${b.author || ''} ${b.barcode || ''} ${b.category || ''} ${catDisplay} ${catNames}`.toLowerCase();

    if (combinedRaw.includes(qRaw)) return true;
    if (qFuzzy.length >= 2) {
      const combinedFuzzy = normalizeSearchFuzzy(combinedRaw);
      if (combinedFuzzy.includes(qFuzzy)) return true;
    }
    return false;
  });

  resultsCount.textContent = `${matches.length} ${window.t ? window.t('found_books_suffix') : 'books found'}`;

  if (matches.length === 0) {
    resultsList.innerHTML = `<div class="no-results">${window.t ? window.t('no_books_found') : 'No matching books found'}</div>`;
  } else {
    resultsList.innerHTML = matches.slice(0, 60).map(book => {
      const catObj = state.categories.find(c => c.id === book.category);
      const catLabel = getCategoryDisplayName(book.category, true);
      const showCard = state.kohaShowCardPublic !== false || document.body.classList.contains('admin-mode');
      const cardTag = showCard && book.borrowerCardNumber ? ` • Card: ${book.borrowerCardNumber}` : '';
      const checkoutBadge = book.checkedOut
        ? `<span class="item-badge" style="background: rgba(239,68,68,0.2); color: #fca5a5;">Issued: ${book.borrowerName || 'Member'}${cardTag}</span>`
        : '';
      return `
        <div class="search-item" data-id="${book.id}">
          <div class="item-spine-thumb" style="background-color: ${book.color || '#3b82f6'};"></div>
          <div class="item-info">
            <div class="item-title">${book.title}</div>
            <div class="item-meta">
              <span>${book.author}</span>
              <span class="item-badge">${book.barcode || ''}</span>
              <span class="item-badge" style="color: ${catObj ? catObj.color : '#fff'}">${catLabel}</span>
              ${checkoutBadge}
            </div>
          </div>
          <i data-lucide="arrow-right" style="width: 16px; height: 16px; color: #94a3b8;"></i>
        </div>
      `;
    }).join('');

    resultsList.querySelectorAll('.search-item').forEach(item => {
      item.addEventListener('click', () => {
        const bookId = item.dataset.id;
        const bookObj = state.books.find(b => b.id === bookId);
        const targetMesh = findBookMesh(m => m.userData && m.userData.book && m.userData.book.id === bookId);
        if (targetMesh) {
          searchDropdown.style.display = 'none';
          document.getElementById('search-input').value = '';
          document.getElementById('clear-search-btn').style.display = 'none';
          focusOnBook(targetMesh);
        } else if (bookObj && bookObj.checkedOut) {
          searchDropdown.style.display = 'none';
          document.getElementById('search-input').value = '';
          document.getElementById('clear-search-btn').style.display = 'none';
          showBookInspectCard(bookObj, { isCheckedOut: true });
        }
      });
    });
  }

  searchDropdown.style.display = 'block';
  lucide.createIcons();
}

// ==========================================================================
// Category Pills Navigation & Dynamic Updates
// ==========================================================================
function renderCategoryPills() {
  const container = document.getElementById('category-pills');
  if (!container) return;

  const allLabel = window.t ? window.t('all_cats_pill') : 'All';
  const addCatChip = window.t ? window.t('add_cat_chip') : '+ Category';

  let html = `
    <button class="pill ${state.activeCategory === 'all' ? 'active' : ''}" data-category="all">
      <i data-lucide="layers" style="width:14px;height:14px;"></i>
      <span>${allLabel}</span>
    </button>
  `;

  html += state.categories.map(cat => {
    const isActive = state.activeCategory === cat.id ? 'active' : '';
    const displayCat = getCategoryDisplayName(cat.id, false);
    return `
      <button class="pill ${isActive}" data-category="${cat.id}">
        <span class="cat-dot" style="width: 8px; height: 8px; border-radius: 50%; background: ${cat.color}; display: inline-block;"></span>
        <span>${displayCat}</span>
      </button>
    `;
  }).join('');

  html += `
    <button id="add-category-pill-btn" class="pill" style="border: 1px dashed rgba(99, 102, 241, 0.45); background: rgba(99, 102, 241, 0.08); color: #a5b4fc;" title="${addCatChip}">
      <i data-lucide="plus" style="width:14px;height:14px;"></i>
      <span>${addCatChip}</span>
    </button>
  `;

  container.innerHTML = html;

  container.querySelectorAll('.pill[data-category]').forEach(pill => {
    pill.addEventListener('click', () => {
      sfx.playClick();
      container.querySelectorAll('.pill').forEach(p => p.classList.remove('active'));
      pill.classList.add('active');

      const catId = pill.dataset.category;
      state.activeCategory = catId;

      if (catId === 'all') {
        if (camera) gsap.to(camera.position, { x: 0, y: 1.8, z: 7.2, duration: 1.5, ease: 'power2.inOut' });
        if (controls && controls.target) gsap.to(controls.target, { x: 0, y: 1.2, z: 0, duration: 1.5, ease: 'power2.inOut' });
      } else {
        navigateToCategory(catId);
      }
    });
  });

  const addCatPill = document.getElementById('add-category-pill-btn');
  if (addCatPill) {
    addCatPill.addEventListener('click', () => {
      sfx.playClick();
      populateAssignRowSelect();
      document.getElementById('add-category-modal').style.display = 'flex';
      lucide.createIcons();
    });
  }

  lucide.createIcons();
}

function populateCategorySelect() {
  const select = document.getElementById('book-category');
  if (!select) return;
  const knownIds = new Set(state.categories.map(c => c.id));
  const opts = state.categories.map(cat => `<option value="${cat.id}">${getCategoryDisplayName(cat.id, false)}</option>`);
  Object.keys(EXTRA_CATEGORY_NAMES).forEach(eid => {
    if (!knownIds.has(eid)) {
      opts.push(`<option value="${eid}">${getCategoryDisplayName(eid, false)}</option>`);
    }
  });
  opts.push(`<option value="__new__">+ പുതിയ കാറ്റഗറി ചേർക്കുക (New Category)...</option>`);
  select.innerHTML = opts.join('');
  syncAddBookFaceOptions();
}

// ==========================================================================
// 3D Shelf Interaction Boxes & Illuminated Category Signboards
// ==========================================================================
function setupShelfInteractionBoxes() {
  if (!shelvesInteractionGroup || !shelvesInteractionGroup.children) {
    shelvesInteractionGroup = new THREE.Group();
    shelvesInteractionGroup.name = 'ShelvesInteractionGroup';
  }
  if (scene && !scene.getObjectByName('ShelvesInteractionGroup')) {
    scene.add(shelvesInteractionGroup);
  }

  while (shelvesInteractionGroup.children.length > 0) {
    const obj = shelvesInteractionGroup.children[0];
    shelvesInteractionGroup.remove(obj);
    if (obj.geometry) obj.geometry.dispose();
  }

  state.shelves.forEach(shelf => {
    const width = shelf.is_half ? 0.98 : 1.85;
    const boxGeo = new THREE.BoxGeometry(width, 2.2, 0.65);
    const boxMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false
    });
    const boxMesh = new THREE.Mesh(boxGeo, boxMat);
    boxMesh.position.set(shelf.three_pos[0], shelf.three_pos[1] + 1.1, shelf.three_pos[2] + 0.1);
    boxMesh.userData = { isShelf: true, shelf: shelf };
    shelvesInteractionGroup.add(boxMesh);
  });
}

// eslint-disable-next-line no-unused-vars
function getDeweyPresetForCategory(catId, catName) {
  const map = {
    novels: { code: '800 - 899', title: 'LITERATURE' },
    stories: { code: '800 - 899', title: 'LITERATURE' },
    literature: { code: '800 - 899', title: 'LITERATURE' },
    science: { code: '500 - 599', title: 'PURE SCIENCES' },
    technology: { code: '600 - 699', title: 'TECHNOLOGY' },
    history: { code: '900 - 999', title: 'HISTORY' },
    education: { code: '300 - 399', title: 'EDUCATION' },
    islamic: { code: '200 - 299', title: 'RELIGION' },
    religion: { code: '200 - 299', title: 'RELIGION' },
    poetry: { code: '800 - 899', title: 'POETRY' },
    biography: { code: '900 - 999', title: 'BIOGRAPHY' },
    kids_stories: { code: '800 - 899', title: 'CHILDREN' },
    general: { code: '000 - 099', title: 'GENERAL' }
  };
  if (catId && map[catId.toLowerCase()]) return map[catId.toLowerCase()];
  const lower = (catName || '').toLowerCase();
  for (const k of Object.keys(map)) {
    if (lower.includes(k)) return map[k];
  }
  return { code: '800 - 899', title: (catName || 'LITERATURE').toUpperCase() };
}

function createBuiltinShelfStickerCanvas(shelf, face = 'front') {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');

  const isEditingThisFace = Boolean(
    state.editingSticker &&
    state.editingSticker.shelf &&
    state.editingSticker.shelf.name === shelf.name &&
    state.editingSticker.face === face
  );

  // 1. Crisp clean white acrylic background (Option B: stays clean white even while editing!)
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // 2. Border: glowing blue active border during inline typing, subtle light grey normally
  if (isEditingThisFace) {
    ctx.strokeStyle = '#2563eb';
    ctx.lineWidth = 14;
    ctx.strokeRect(7, 7, canvas.width - 14, canvas.height - 14);
  } else {
    ctx.strokeStyle = '#cccccc';
    ctx.lineWidth = 6;
    ctx.strokeRect(3, 3, canvas.width - 6, canvas.height - 6);

    ctx.strokeStyle = '#f1f5f9';
    ctx.lineWidth = 2;
    ctx.strokeRect(8, 8, canvas.width - 16, canvas.height - 16);
  }

  const hasArabicText = (s) => /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/.test(s || '');
  const stickerFontFamily = '"Manrope", "Noto Sans Arabic", "Noto Sans Malayalam", "Amiri", "Tahoma", sans-serif';

  // Inline Live Editing Mode with Blinking Caret Line (|) directly on the white sticker
  if (isEditingThisFace) {
    const editText = state.editingSticker.text || '';
    const caretPos = Math.min(Math.max(0, state.editingSticker.caretPos ?? editText.length), editText.length);
    const caretVisible = state.editingSticker.caretVisible !== false;
    const isRtlEdit = hasArabicText(editText);

    ctx.direction = isRtlEdit ? 'rtl' : 'ltr';
    let fontSize = 78;
    ctx.font = `700 ${fontSize}px ${stickerFontFamily}`;
    while (fontSize > 34 && ctx.measureText(editText).width > (canvas.width - 90)) {
      fontSize -= 3;
      ctx.font = `700 ${fontSize}px ${stickerFontFamily}`;
    }

    ctx.textBaseline = 'middle';
    const totalW = ctx.measureText(editText).width;
    const midY = canvas.height / 2 + 2;
    const prefixW = ctx.measureText(editText.slice(0, caretPos)).width;
    let caretX;

    if (isRtlEdit) {
      const startX = Math.min(canvas.width - 40, (canvas.width + totalW) / 2);
      if (editText) {
        ctx.textAlign = 'right';
        ctx.fillStyle = '#0f172a';
        ctx.fillText(editText, startX, midY);
      }
      caretX = editText ? Math.max(36, startX - prefixW - 3) : (canvas.width / 2);
    } else {
      const startX = Math.max(40, (canvas.width - totalW) / 2);
      if (editText) {
        ctx.textAlign = 'left';
        ctx.fillStyle = '#0f172a';
        ctx.fillText(editText, startX, midY);
      }
      caretX = editText ? Math.min(canvas.width - 36, startX + prefixW + 3) : (canvas.width / 2);
    }

    if (caretVisible) {
      const caretH = Math.max(62, fontSize * 1.15);
      ctx.fillStyle = '#2563eb';
      ctx.fillRect(caretX - 3, midY - caretH / 2, 7, caretH);
    }
    ctx.direction = 'ltr';
    return canvas;
  }

  // 3. Category & Text determination (Respect split front/back cleanly — no leaking blank faces!)
  let catId = '';
  let customText = '';
  if (shelf.category_mode === 'split') {
    catId = (face === 'back') ? (shelf.category_back || '') : (shelf.category_front || '');
    customText = (face === 'back') ? (shelf.custom_sticker_back || '') : (shelf.custom_sticker_front || '');
  } else {
    catId = shelf.category || '';
    if (!catId) {
      const defaultCat = state.categories.find(c => c.side === shelf.side && c.rows && c.rows.includes(shelf.row));
      if (defaultCat) catId = defaultCat.id;
    }
    customText = shelf.custom_sticker_text || '';
  }

  const catObj = catId ? state.categories.find(c => c.id === catId) : null;

  let displayText = '';
  if (customText && customText.trim()) {
    displayText = customText.trim();
  } else if (catObj) {
    const m = catObj.name.match(/^(.+?)\s*\(([^)]+)\)\s*$/);
    if (m) {
      displayText = `${m[2].trim().toUpperCase()}\n${m[1].trim()}`;
    } else {
      displayText = catObj.name.trim();
    }
  } else if (catId) {
    displayText = catId.toUpperCase();
  }

  if (!displayText) {
    return canvas;
  }

  // 4. Draw crisp single-line or two-line high-contrast dark text (supports Arabic RTL & Malayalam)
  let lines = displayText.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (lines.length === 1 && lines[0].length > 18 && lines[0].includes(' ')) {
    const words = lines[0].split(/\s+/);
    const mid = Math.ceil(words.length / 2);
    lines = [words.slice(0, mid).join(' '), words.slice(mid).join(' ')].filter(Boolean);
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  if (lines.length === 1) {
    const txt = lines[0];
    ctx.direction = hasArabicText(txt) ? 'rtl' : 'ltr';
    let fontSize = hasArabicText(txt) ? 92 : 86;
    ctx.font = `800 ${fontSize}px ${stickerFontFamily}`;
    while (fontSize > 34 && ctx.measureText(txt).width > (canvas.width - 70)) {
      fontSize -= 3;
      ctx.font = `800 ${fontSize}px ${stickerFontFamily}`;
    }
    ctx.fillStyle = '#0f172a';
    ctx.fillText(txt, canvas.width / 2, canvas.height / 2 + 2);
  } else {
    const line1 = lines[0];
    const line2 = lines.slice(1).join(' ');

    ctx.direction = hasArabicText(line1) ? 'rtl' : 'ltr';
    let fs1 = hasArabicText(line1) ? 80 : 74;
    ctx.font = `800 ${fs1}px ${stickerFontFamily}`;
    while (fs1 > 32 && ctx.measureText(line1).width > (canvas.width - 64)) {
      fs1 -= 3;
      ctx.font = `800 ${fs1}px ${stickerFontFamily}`;
    }
    ctx.fillStyle = '#0f172a';
    ctx.fillText(line1, canvas.width / 2, 88);

    ctx.direction = hasArabicText(line2) ? 'rtl' : 'ltr';
    let fs2 = hasArabicText(line2) ? 62 : 56;
    ctx.font = `600 ${fs2}px ${stickerFontFamily}`;
    while (fs2 > 28 && ctx.measureText(line2).width > (canvas.width - 64)) {
      fs2 -= 2;
      ctx.font = `600 ${fs2}px ${stickerFontFamily}`;
    }
    ctx.fillStyle = '#334155';
    ctx.fillText(line2, canvas.width / 2, 174);
  }

  ctx.direction = 'ltr';
  return canvas;
}

// Compatibility wrapper
// eslint-disable-next-line no-unused-vars
function createShelfStickerCanvas(shelf, face) {
  return createBuiltinShelfStickerCanvas(shelf, face);
}

function makeStickerTexture(canvas) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.encoding = THREE.sRGBEncoding;
  tex.flipY = true;
  if (renderer && renderer.capabilities) {
    tex.anisotropy = Math.min(renderer.capabilities.getMaxAnisotropy(), 8);
  }
  tex.needsUpdate = true;
  return tex;
}

function updateBuiltinShelfSticker(shelf, onlyFace = null) {
  if (!state.libraryModel) return;

  let labelMesh = (state.shelfLabelMeshMap && state.shelfLabelMeshMap[shelf.name]) || null;
  if (!labelMesh) {
    const shelfObj = state.libraryModel.getObjectByName(shelf.name);
    if (shelfObj) {
      shelfObj.traverse(c => {
        if (c.isMesh && !labelMesh) {
          const mat = Array.isArray(c.material) ? c.material[0] : c.material;
          if ((c.userData && c.userData.isLabelMesh) || (mat && mat.name && mat.name.includes('White_Category_Label'))) {
            labelMesh = c;
          }
        }
      });
    }
  }
  if (!labelMesh) return;

  if (labelMesh.geometry && labelMesh.geometry.index && labelMesh.geometry.index.count === 72 && !labelMesh.userData.isSplitLabelGeo) {
    labelMesh.geometry = labelMesh.geometry.clone();
    labelMesh.geometry.clearGroups();
    labelMesh.geometry.addGroup(0, 36, 0);
    labelMesh.geometry.addGroup(36, 36, 1);
    labelMesh.userData.isSplitLabelGeo = true;

    const baseMat = (Array.isArray(labelMesh.material) ? labelMesh.material[0] : labelMesh.material).clone();
    const backMat = baseMat.clone();
    const frontMat = baseMat.clone();
    backMat.roughness = 0.35;
    backMat.metalness = 0.0;
    frontMat.roughness = 0.35;
    frontMat.metalness = 0.0;
    labelMesh.material = [backMat, frontMat];
  }

  if (Array.isArray(labelMesh.material) && labelMesh.material.length >= 2) {
    if (!onlyFace || onlyFace === 'back') {
      const backTex = makeStickerTexture(createBuiltinShelfStickerCanvas(shelf, 'back'));
      if (labelMesh.material[0].map) labelMesh.material[0].map.dispose();
      labelMesh.material[0].map = backTex;
      labelMesh.material[0].color.setHex(0xffffff);
      labelMesh.material[0].needsUpdate = true;
    }
    if (!onlyFace || onlyFace === 'front') {
      const frontTex = makeStickerTexture(createBuiltinShelfStickerCanvas(shelf, 'front'));
      if (labelMesh.material[1].map) labelMesh.material[1].map.dispose();
      labelMesh.material[1].map = frontTex;
      labelMesh.material[1].color.setHex(0xffffff);
      labelMesh.material[1].needsUpdate = true;
    }
  } else if (labelMesh.material) {
    const frontTex = makeStickerTexture(createBuiltinShelfStickerCanvas(shelf, onlyFace || 'front'));
    if (labelMesh.material.map) labelMesh.material.map.dispose();
    labelMesh.material.map = frontTex;
    labelMesh.material.needsUpdate = true;
  }
}

// ==========================================================================
// Inline Direct 3D Sticker Typing (Blinking Caret + Enter to Save)
// ==========================================================================
let inlineListenersBound = false;

function startInlineStickerEdit(shelf, face = 'front') {
  if (!shelf || shelf.hidden) return;
  if (state.editingSticker) {
    if (state.editingSticker.shelf.name === shelf.name && state.editingSticker.face === face) {
      const inp = document.getElementById('inline-sticker-input');
      if (inp) inp.focus();
      return;
    }
    finishInlineStickerEdit(true);
  }

  const isSplit = shelf.category_mode === 'split';
  let currentText = '';
  if (isSplit) {
    currentText = (face === 'back') ? (shelf.custom_sticker_back || '') : (shelf.custom_sticker_front || '');
    if (!currentText) {
      const cid = face === 'back' ? shelf.category_back : shelf.category_front;
      const cat = cid ? state.categories.find(c => c.id === cid) : null;
      if (cat) currentText = cat.name;
    }
  } else {
    currentText = shelf.custom_sticker_text || '';
    if (!currentText && shelf.category) {
      const cat = state.categories.find(c => c.id === shelf.category);
      if (cat) currentText = cat.name;
    }
  }
  currentText = currentText.replace(/\r?\n/g, ' ').trim();

  state.editingSticker = {
    shelf,
    face,
    text: currentText,
    caretPos: currentText.length,
    caretVisible: true,
    lastBlink: performance.now()
  };

  // Show hint bar
  const hint = document.getElementById('inline-edit-hint');
  const hintTxt = document.getElementById('inline-edit-hint-text');
  if (hint) hint.style.display = 'flex';
  if (hintTxt && window.t) hintTxt.textContent = window.t('inline_typing_hint');

  // Gently frame the sticker ONLY if far away (> 2.2m) so typing is effortless to read
  const sy = getLibraryShelfHeightScale();
  const centerZ = shelf.three_pos[2] + 0.279;
  const stickerX = shelf._autoPosX !== undefined ? shelf._autoPosX : (shelf.three_pos[0] * (shelf._autoScaleX || getLibraryShelfScale()));
  const stickerY = 1.98 * sy;
  const stickerZ = face === 'back' ? (centerZ - 0.30) : (centerZ + 0.30);
  const stickerPos = new THREE.Vector3(stickerX, stickerY, stickerZ);
  if (camera && camera.position.distanceTo(stickerPos) > 2.2) {
    const camZ = face === 'back' ? (centerZ - 0.85) : (centerZ + 0.85);
    gsap.to(camera.position, { x: stickerX, y: Math.max(1.4, stickerY - 0.14), z: camZ, duration: 0.75, ease: 'power2.out', onUpdate: () => controls && controls.update() });
    if (controls && controls.target) {
      gsap.to(controls.target, { x: stickerX, y: stickerY, z: stickerZ, duration: 0.75, ease: 'power2.out', onUpdate: () => controls && controls.update() });
    }
  }

  // Bind and focus hidden input
  const inp = document.getElementById('inline-sticker-input');
  if (inp) {
    if (!inlineListenersBound) {
      inlineListenersBound = true;
      const syncFromInput = () => {
        if (!state.editingSticker) return;
        state.editingSticker.text = inp.value;
        state.editingSticker.caretPos = inp.selectionStart ?? inp.value.length;
        state.editingSticker.caretVisible = true;
        state.editingSticker.lastBlink = performance.now();
        updateBuiltinShelfSticker(state.editingSticker.shelf, state.editingSticker.face);
      };
      inp.addEventListener('input', syncFromInput);
      inp.addEventListener('compositionend', syncFromInput);
      inp.addEventListener('keyup', (e) => {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Home' || e.key === 'End') {
          syncFromInput();
        }
      });
      inp.addEventListener('keydown', (e) => {
        if (!state.editingSticker) return;
        if (e.key === 'Enter') {
          e.preventDefault();
          finishInlineStickerEdit(true);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          finishInlineStickerEdit(false);
        }
      });
    }
    inp.value = currentText;
    inp.focus();
    try { inp.setSelectionRange(currentText.length, currentText.length); } catch (e) { /* ignored */ }
  }

  updateBuiltinShelfSticker(shelf, face);
}

async function finishInlineStickerEdit(save = true) {
  const edit = state.editingSticker;
  if (!edit) return;
  state.editingSticker = null;

  const hint = document.getElementById('inline-edit-hint');
  if (hint) hint.style.display = 'none';
  const inp = document.getElementById('inline-sticker-input');
  if (inp && document.activeElement === inp) inp.blur();

  const { shelf, face } = edit;
  if (save) {
    const newText = (edit.text || '').trim();
    shelf.category_mode = 'split';
    if (face === 'back') {
      shelf.custom_sticker_back = newText;
    } else {
      shelf.custom_sticker_front = newText;
    }
    shelf.custom_sticker_text = '';

    // Match or create category for search & books placement cleanly
    if (newText) {
      const lower = newText.toLowerCase();
      let found = state.categories.find(c =>
        c.name.toLowerCase() === lower ||
        c.name.toLowerCase().includes(lower) ||
        lower.includes(c.id.toLowerCase())
      );
      if (!found) {
        found = {
          id: 'cat_' + Date.now(),
          name: newText,
          color: '#38bdf8',
          side: shelf.side,
          rows: [shelf.row],
          diagram_number: face === 'back' ? shelf.diagram_back : shelf.diagram_front,
          shelf: shelf.name,
          face: face
        };
        state.categories.push(found);
        populateCategorySelect();
        populateDrawerCategories();
      }
      if (face === 'back') shelf.category_back = found.id;
      else shelf.category_front = found.id;
    } else {
      if (face === 'back') shelf.category_back = '';
      else shelf.category_front = '';
    }
    shelf.category = shelf.category_front || shelf.category_back || '';

    sfx.playSuccess();
    try {
      await fetch('/api/shelves/category', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shelfName: shelf.name,
          categoryMode: shelf.category_mode,
          categoryId: shelf.category,
          categoryFront: shelf.category_front,
          categoryBack: shelf.category_back,
          customStickerText: shelf.custom_sticker_text,
          customStickerFront: shelf.custom_sticker_front,
          customStickerBack: shelf.custom_sticker_back
        })
      });
    } catch (err) {
      console.warn('Inline save failed:', err);
    }

    rebuildAll3DBooks();
    rebuild3DCategorySigns();
    renderCategoryPills();
    populateDrawerCategories();
    renderShelvesTable();
  }

  updateBuiltinShelfSticker(shelf, face);
}

function rebuildAllBuiltinShelfStickers() {
  if (!state.libraryModel || !state.shelves) return;
  state.shelves.forEach(shelf => {
    updateBuiltinShelfSticker(shelf);
  });
}

function rebuild3DCategorySigns() {
  // Clear any existing floating signs from 3D scene (NO floating boxes above shelves!)
  if (categorySignsGroup) {
    while (categorySignsGroup.children.length > 0) {
      const child = categorySignsGroup.children[0];
      categorySignsGroup.remove(child);
      if (child.geometry) child.geometry.dispose();
      if (child.material) {
        if (child.material.map) child.material.map.dispose();
        child.material.dispose();
      }
    }
  }

  // Update the physical white category stickers directly on every shelf model
  rebuildAllBuiltinShelfStickers();
}

// ==========================================================================
// Interactive Shelf Repositioning & Movement Logic
// ==========================================================================
let currentShelfMoveStep = 0.10;
let activeShelfHighlightMesh = null;

function highlightActiveShelf(shelf) {
  if (activeShelfHighlightMesh) {
    scene.remove(activeShelfHighlightMesh);
    if (activeShelfHighlightMesh.geometry) activeShelfHighlightMesh.geometry.dispose();
    activeShelfHighlightMesh = null;
  }
  if (!shelf) return;
  const width = shelf.is_half ? 1.05 : 1.95;
  const geo = new THREE.BoxGeometry(width, 2.15, 0.70);
  const edges = new THREE.EdgesGeometry(geo);
  activeShelfHighlightMesh = new THREE.LineSegments(
    edges,
    new THREE.LineBasicMaterial({ color: 0x38bdf8, linewidth: 2 })
  );
  activeShelfHighlightMesh.name = 'ActiveShelfHighlight';
  activeShelfHighlightMesh.position.set(shelf.three_pos[0], shelf.three_pos[1] + 1.075, shelf.three_pos[2]);
  scene.add(activeShelfHighlightMesh);
}

async function moveInspectedShelf(dx, dz) {
  if (!state.inspectedShelf) return;
  const shelf = state.inspectedShelf;
  shelf.three_pos[0] = Math.round((shelf.three_pos[0] + dx) * 100) / 100;
  shelf.three_pos[2] = Math.round((shelf.three_pos[2] + dz) * 100) / 100;

  // 1. Move 3D Shelf GLTF model
  if (state.libraryModel) {
    const shelfObj = state.libraryModel.getObjectByName(shelf.name);
    if (shelfObj) {
      shelfObj.position.x = shelf.three_pos[0];
      shelfObj.position.z = shelf.three_pos[2];
    }
  }

  // 2. Move interaction box
  if (shelvesInteractionGroup) {
    shelvesInteractionGroup.children.forEach(box => {
      if (box.userData && box.userData.shelf && box.userData.shelf.name === shelf.name) {
        box.position.set(shelf.three_pos[0], shelf.three_pos[1] + 1.1, shelf.three_pos[2] + 0.1);
      }
    });
  }

  // 3. Move shelf stickers
  if (categorySignsGroup) {
    categorySignsGroup.children.forEach(stk => {
      if (stk.userData && stk.userData.shelf && stk.userData.shelf.name === shelf.name) {
        const zOff = stk.userData.face === 'back' ? -0.315 : 0.315;
        stk.position.set(shelf.three_pos[0], 2.06, shelf.three_pos[2] + zOff);
      }
    });
  }

  // 4. Update highlight
  highlightActiveShelf(shelf);

  // 5. Update book coordinates and re-render
  rebuildAll3DBooks();

  // 6. Update coordinates label
  const coordsEl = document.getElementById('shelf-current-coords');
  if (coordsEl) {
    coordsEl.textContent = `X: ${shelf.three_pos[0].toFixed(2)}m | Z: ${shelf.three_pos[2].toFixed(2)}m`;
  }

  sfx.playSlide();

  // 7. Persist to backend server
  try {
    await fetch('/api/shelves/position', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shelfName: shelf.name,
        threePos: shelf.three_pos
      })
    });
  } catch (e) {
    console.warn('Could not persist shelf position to server:', e);
  }
}

async function resetInspectedShelfPosition() {
  if (!state.inspectedShelf) return;
  const shelf = state.inspectedShelf;
  try {
    const res = await fetch('/api/shelves/position', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shelfName: shelf.name,
        reset: true
      })
    });
    const data = await res.json();
    if (data && data.shelf && data.shelf.three_pos) {
      shelf.three_pos = data.shelf.three_pos;
      if (state.libraryModel) {
        const shelfObj = state.libraryModel.getObjectByName(shelf.name);
        if (shelfObj) {
          shelfObj.position.x = shelf.three_pos[0];
          shelfObj.position.z = shelf.three_pos[2];
        }
      }
      if (shelvesInteractionGroup) {
        shelvesInteractionGroup.children.forEach(box => {
          if (box.userData && box.userData.shelf && box.userData.shelf.name === shelf.name) {
            box.position.set(shelf.three_pos[0], shelf.three_pos[1] + 1.1, shelf.three_pos[2] + 0.1);
          }
        });
      }
      if (categorySignsGroup) {
        categorySignsGroup.children.forEach(stk => {
          if (stk.userData && stk.userData.shelf && stk.userData.shelf.name === shelf.name) {
            const zOff = stk.userData.face === 'back' ? -0.315 : 0.315;
            stk.position.set(shelf.three_pos[0], 2.06, shelf.three_pos[2] + zOff);
          }
        });
      }
      highlightActiveShelf(shelf);
      rebuildAll3DBooks();
      const coordsEl = document.getElementById('shelf-current-coords');
      if (coordsEl) {
        coordsEl.textContent = `X: ${shelf.three_pos[0].toFixed(2)}m | Z: ${shelf.three_pos[2].toFixed(2)}m`;
      }
      sfx.playSuccess();
    }
  } catch (e) {
    console.error('Error resetting shelf position:', e);
  }
}

// ==========================================================================
// Shelf Direct Click Inspection
// ==========================================================================
// eslint-disable-next-line no-unused-vars
function openShelfInspectCard(shelf, face = 'front') {
  state.inspectedShelf = shelf;
  state.inspectedFace = face || 'front';
  sfx.playClick();

  const card = document.getElementById('shelf-inspect-card');
  const title = document.getElementById('shelf-inspect-title');
  const subtitle = document.getElementById('shelf-inspect-subtitle');
  const currentBadge = document.getElementById('shelf-current-cat-badge');
  const quickSelect = document.getElementById('shelf-quick-cat-select');
  const frontSelect = document.getElementById('shelf-front-cat-select');
  const backSelect = document.getElementById('shelf-back-cat-select');
  const countEl = document.getElementById('shelf-books-count');
  const singleRadio = document.getElementById('mode-single');
  const splitRadio = document.getElementById('mode-split');
  const singleWrap = document.getElementById('single-cat-wrap');
  const splitWrap = document.getElementById('split-cat-wrap');

  const sideLabel = shelf.side === 'left' ? 'ഇടതുഭാഗം (Left Wing)' : 'വലതുഭാഗം (Right Wing)';
  const faceLabel = state.inspectedFace === 'back' ? 'പിൻവശം (Back)' : 'മുൻവശം (Front)';
  const diagNum = state.inspectedFace === 'back' ? shelf.diagram_back : shelf.diagram_front;
  const diagText = diagNum ? ` • നമ്പർ #${diagNum}` : '';
  title.textContent = `${sideLabel} - Row ${shelf.row}`;
  subtitle.textContent = `ഷെൽഫ്: ${shelf.name} • ${faceLabel}${diagText}`;

  const isSplit = shelf.category_mode === 'split';
  if (singleRadio) singleRadio.checked = !isSplit;
  if (splitRadio) splitRadio.checked = isSplit;
  if (singleWrap) singleWrap.style.display = isSplit ? 'none' : 'block';
  if (splitWrap) splitWrap.style.display = isSplit ? 'block' : 'none';

  const singleCatId = shelf.category || '';
  const frontCatId = isSplit ? (shelf.category_front || '') : (shelf.category_front || singleCatId);
  const backCatId = isSplit ? (shelf.category_back || '') : (shelf.category_back || singleCatId);

  const currentCat = state.categories.find(c => c.id === singleCatId);
  const frontCat = state.categories.find(c => c.id === frontCatId);
  const backCat = state.categories.find(c => c.id === backCatId);

  const customNameInput = document.getElementById('shelf-cat-custom-name');
  if (customNameInput) {
    const activeCat = state.inspectedFace === 'back' ? backCat : frontCat;
    const existingSticker = isSplit
      ? (state.inspectedFace === 'back' ? (shelf.custom_sticker_back || '') : (shelf.custom_sticker_front || ''))
      : (shelf.custom_sticker_text || '');
    customNameInput.value = existingSticker || (isSplit ? (activeCat ? activeCat.name : '') : (currentCat ? currentCat.name : ''));
    setTimeout(() => {
      customNameInput.focus();
      customNameInput.select();
    }, 60);
  }

  // Bind DDC Preset chips
  document.querySelectorAll('.ddc-chip').forEach(chip => {
    chip.onclick = (e) => {
      e.preventDefault();
      sfx.playClick();
      if (customNameInput) {
        customNameInput.value = chip.dataset.text;
        customNameInput.focus();
      }
    };
  });

  if (isSplit) {
    const fText = frontCat ? frontCat.name.split(' (')[0] : 'ഒഴിവുണ്ട്';
    const bText = backCat ? backCat.name.split(' (')[0] : 'ഒഴിവുണ്ട്';
    currentBadge.textContent = `F: ${fText} | B: ${bText}`;
    currentBadge.style.color = '#38bdf8';
    currentBadge.style.borderColor = '#38bdf8';
    currentBadge.style.background = 'rgba(56, 189, 248, 0.15)';
  } else if (currentCat) {
    currentBadge.textContent = currentCat.name.split(' (')[0];
    currentBadge.style.color = currentCat.color;
    currentBadge.style.borderColor = currentCat.color;
    currentBadge.style.background = `${currentCat.color}22`;
  } else {
    currentBadge.textContent = 'കാറ്റഗറി നിശ്ചയിച്ചിട്ടില്ല';
    currentBadge.style.color = '#fff';
    currentBadge.style.borderColor = '#666';
    currentBadge.style.background = 'transparent';
  }

  const optionsHtml = '<option value="">— ഒഴിവുണ്ട് (Blank) —</option>' +
    state.categories.map(c => `<option value="${c.id}">${c.name}</option>`).join('');
  if (quickSelect) {
    quickSelect.innerHTML = optionsHtml;
    quickSelect.value = singleCatId;
  }
  if (frontSelect) {
    frontSelect.innerHTML = optionsHtml;
    frontSelect.value = frontCatId;
    frontSelect.onchange = () => {
      if (state.inspectedFace !== 'back' && customNameInput) {
        const c = state.categories.find(cat => cat.id === frontSelect.value);
        customNameInput.value = c ? c.name.split(' (')[0] : '';
      }
    };
  }
  if (backSelect) {
    backSelect.innerHTML = optionsHtml;
    backSelect.value = backCatId;
    backSelect.onchange = () => {
      if (state.inspectedFace === 'back' && customNameInput) {
        const c = state.categories.find(cat => cat.id === backSelect.value);
        customNameInput.value = c ? c.name.split(' (')[0] : '';
      }
    };
  }

  const booksOnShelf = state.books.filter(b => {
    return b.customShelf === shelf.name ||
      (!b.customShelf && ((singleCatId && b.category === singleCatId) || (isSplit && ((frontCatId && b.category === frontCatId) || (backCatId && b.category === backCatId)))));
  });
  countEl.textContent = `${booksOnShelf.length} പുസ്തകങ്ങൾ`;

  highlightActiveShelf(shelf);
  const coordsEl = document.getElementById('shelf-current-coords');
  if (coordsEl && shelf.three_pos) {
    coordsEl.textContent = `X: ${shelf.three_pos[0].toFixed(2)}m | Z: ${shelf.three_pos[2].toFixed(2)}m`;
  }

  card.style.display = 'block';
  lucide.createIcons();
}

async function assignCategoryToShelfRow(side, row, categoryId) {
  sfx.playClick();
  const rowInt = parseInt(row, 10);

  state.shelves.forEach(s => {
    if (s.side === side && s.row === rowInt) {
      s.category_mode = 'single';
      s.category = categoryId;
      s.category_front = categoryId;
      s.category_back = categoryId;
    }
  });

  state.categories.forEach(c => {
    if (c.side === side) {
      if (c.id === categoryId) {
        if (!c.rows) c.rows = [];
        if (!c.rows.includes(rowInt)) {
          c.rows.push(rowInt);
          c.rows.sort((a, b) => a - b);
        }
      } else {
        if (c.rows && c.rows.includes(rowInt)) {
          c.rows = c.rows.filter(r => r !== rowInt);
        }
      }
    }
  });

  try {
    await fetch('/api/shelves/category', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        side,
        row: rowInt,
        categoryId,
        categoryMode: 'single',
        categoryFront: categoryId,
        categoryBack: categoryId
      })
    });
  } catch (err) {
    console.warn('Backend update failed:', err);
  }

  rebuildAll3DBooks();
  rebuild3DCategorySigns();
  rebuildAllBuiltinShelfStickers();
  state.activeCategory = categoryId;
  renderCategoryPills();
  populateCategorySelect();
  populateDrawerCategories();
  renderShelvesTable();
  navigateToCategory(categoryId);
}

function renderShelvesTable(wingFilter = 'all') {
  const tbody = document.getElementById('shelves-tbody');
  if (!tbody) return;

  const rowMap = new Map();
  state.shelves.forEach(s => {
    const key = `${s.side}_${s.row}`;
    if (!rowMap.has(key)) {
      rowMap.set(key, {
        side: s.side,
        row: s.row,
        shelves: [],
        z: s.three_pos[2]
      });
    }
    rowMap.get(key).shelves.push(s);
  });

  const rows = Array.from(rowMap.values()).filter(r => {
    if (wingFilter === 'all') return true;
    return r.side === wingFilter;
  });

  tbody.innerHTML = rows.map(r => {
    const sideLabel = r.side === 'left'
      ? (window.t ? window.t('wing_left_short') : 'Left')
      : (window.t ? window.t('wing_right_short') : 'Right');
    const rowCatIds = [];
    r.shelves.forEach(s => {
      if (s.category_mode === 'split') {
        if (s.category_front && !rowCatIds.includes(s.category_front)) rowCatIds.push(s.category_front);
        if (s.category_back && !rowCatIds.includes(s.category_back)) rowCatIds.push(s.category_back);
      } else if (s.category && !rowCatIds.includes(s.category)) {
        rowCatIds.push(s.category);
      }
    });
    const currentCatId = rowCatIds[0] || '';
    const blankLabel = window.t ? window.t('blank_label') : 'Blank';
    const unitsLabel = window.t ? window.t('units_label') : 'units';
    const booksWord = window.t ? window.t('books_word') : 'books';
    const view3dLabel = window.t ? window.t('view_3d_btn') : '3D View';

    const badgesHtml = rowCatIds.length > 0
      ? rowCatIds.map(id => {
          const c = state.categories.find(x => x.id === id);
          const cname = getCategoryDisplayName(id, true);
          const ccolor = c ? c.color : '#94a3b8';
          return `<span class="cat-pill-badge" style="color: ${ccolor}; border-color: ${ccolor}; background: ${ccolor}18; margin: 2px;">
            <span style="width:7px; height:7px; border-radius:50%; background:${ccolor}; display:inline-block;"></span>
            ${cname}
          </span>`;
        }).join(' ')
      : `<span class="cat-pill-badge" style="color: #94a3b8; border-color: #64748b;">${blankLabel}</span>`;

    const bookCount = state.books.filter(b => rowCatIds.includes(b.category)).length;

    const selectOptions = `<option value="">— ${blankLabel} —</option>` + state.categories.map(c => {
      const isSel = c.id === currentCatId ? 'selected' : '';
      return `<option value="${c.id}" ${isSel}>${getCategoryDisplayName(c.id, false)}</option>`;
    }).join('');

    return `
      <tr>
        <td>
          <strong>${sideLabel} - Row ${r.row}</strong>
          <div style="font-size:0.75rem; color:var(--text-muted);">${r.shelves.length} ${unitsLabel}</div>
        </td>
        <td>${badgesHtml}</td>
        <td>
          <select class="row-cat-select" data-side="${r.side}" data-row="${r.row}">
            ${selectOptions}
          </select>
        </td>
        <td>
          <span class="location-chip">${bookCount} ${booksWord}</span>
        </td>
        <td>
          <button class="view-shelf-btn edit-btn" data-side="${r.side}" data-row="${r.row}" data-z="${r.z}">
            <i data-lucide="eye" style="width:13px;height:13px;display:inline-block;vertical-align:middle;"></i> ${view3dLabel}
          </button>
        </td>
      </tr>
    `;
  }).join('');

  tbody.querySelectorAll('.row-cat-select').forEach(sel => {
    sel.addEventListener('change', () => {
      const side = sel.dataset.side;
      const row = parseInt(sel.dataset.row, 10);
      const newCatId = sel.value;
      assignCategoryToShelfRow(side, row, newCatId);
    });
  });

  tbody.querySelectorAll('.view-shelf-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      sfx.playClick();
      const side = btn.dataset.side;
      const z = parseFloat(btn.dataset.z);
      document.getElementById('admin-modal').style.display = 'none';

      const targetX = side === 'left' ? -2.2 : 2.2;
      gsap.to(camera.position, { x: 0, y: 1.6, z: z, duration: 1.3, ease: 'power2.inOut' });
      gsap.to(controls.target, { x: targetX, y: 1.1, z: z, duration: 1.5, ease: 'power2.inOut' });
    });
  });

  const countBadge = document.getElementById('total-categories-count');
  if (countBadge) countBadge.textContent = state.categories.length;

  renderCategoriesSummaryList();
  lucide.createIcons();
}

function renderCategoriesSummaryList() {
  const container = document.getElementById('categories-summary-list');
  if (!container) return;

  container.innerHTML = state.categories.map(cat => {
    const shelfCount = state.shelves.filter(s =>
      s.category === cat.id ||
      (s.category_mode === 'split' && (s.category_front === cat.id || s.category_back === cat.id))
    ).length;
    const bookCount = state.books.filter(b => b.category === cat.id).length;
    const numTag = cat.diagram_number ? `#${cat.diagram_number} • ` : '';
    return `
      <div class="cat-summary-chip">
        <span class="chip-dot" style="background: ${cat.color};"></span>
        <strong>${numTag}${cat.name}</strong>
        <span style="color: var(--text-dim); font-size: 0.74rem;">(${shelfCount} ഷെൽഫ് • ${bookCount} ബുക്കുകൾ)</span>
      </div>
    `;
  }).join('');
}

function populateAssignRowSelect() {
  const sideSelect = document.getElementById('cat-side');
  const rowSelect = document.getElementById('cat-assign-row');
  if (!sideSelect || !rowSelect) return;

  const side = sideSelect.value;
  const maxRows = side === 'left' ? 9 : 8;

  let options = '';
  for (let r = 1; r <= maxRows; r++) {
    const existingCat = state.categories.find(c => c.side === side && c.rows && c.rows.includes(r));
    const label = existingCat ? `Row ${r} (${existingCat.name.split(' ')[0]})` : `Row ${r} (ഒഴിവുണ്ട്)`;
    options += `<option value="${r}">${label}</option>`;
  }
  rowSelect.innerHTML = options;
}

async function onAddCategorySubmit(e) {
  e.preventDefault();

  const name = document.getElementById('cat-name').value.trim();
  let id = document.getElementById('cat-id').value.trim();
  const color = document.getElementById('cat-color').value;
  const side = document.getElementById('cat-side').value;
  const row = parseInt(document.getElementById('cat-assign-row').value, 10);

  if (!id) {
    id = name.toLowerCase().replace(/[^a-z0-9]/g, '_').slice(0, 18);
  }

  const newCat = {
    id,
    name,
    color,
    side,
    rows: [row]
  };

  try {
    const res = await fetch('/api/categories', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newCat)
    });
    if (res.ok) {
      const saved = await res.json();
      const idx = state.categories.findIndex(c => c.id === saved.id);
      if (idx >= 0) state.categories[idx] = saved;
      else state.categories.push(saved);
    } else {
      state.categories.push(newCat);
    }
  } catch (err) {
    state.categories.push(newCat);
  }

  state.shelves.forEach(s => {
    if (s.side === side && s.row === row) {
      s.category = id;
    }
  });

  rebuildAll3DBooks();
  rebuild3DCategorySigns();
  renderCategoryPills();
  populateCategorySelect();
  renderShelvesTable();

  document.getElementById('add-category-form').reset();
  document.getElementById('add-category-modal').style.display = 'none';

  sfx.playClick();

  const targetShelf = state.shelves.find(s => s.side === side && s.row === row);
  if (targetShelf) {
    const z = targetShelf.three_pos[2];
    const targetX = side === 'left' ? -2.2 : 2.2;
    gsap.to(camera.position, { x: 0, y: 1.6, z: z, duration: 1.4, ease: 'power2.inOut' });
    gsap.to(controls.target, { x: targetX, y: 1.1, z: z, duration: 1.6, ease: 'power2.inOut' });
  }
}

// ==========================================================================
// Book Inspect Card Presentation
// ==========================================================================
function showBookInspectCard(book, slot) {
  const card = document.getElementById('book-inspect-card');
  const catObj = state.categories.find(c => c.id === book.category);
  const catDisplay = getCategoryDisplayName(book.category, false);
  const accentColor = book.color || (catObj ? catObj.color : '#6366f1');

  const catTag = document.getElementById('inspect-category');
  if (catTag) {
    catTag.textContent = catDisplay;
    catTag.style.borderColor = (catObj && catObj.color) || '#6366f1';
  }

  const statusPill = document.getElementById('inspect-status-pill');
  if (statusPill) {
    if (book.checkedOut || (slot && slot.isCheckedOut)) {
      statusPill.textContent = 'Checked Out (Issued)';
      statusPill.classList.add('floor-stack');
    } else if (slot && slot.isWallShelf) {
      statusPill.textContent = window.t ? window.t('status_wall_shelf') : 'Wall Shelf';
      statusPill.classList.add('floor-stack');
    } else if (slot && slot.isFloorStack) {
      statusPill.textContent = window.t ? window.t('status_floor_stack') : 'Floor Corner Stack';
      statusPill.classList.add('floor-stack');
    } else {
      statusPill.textContent = window.t ? window.t('status_on_shelf') : 'On Shelf';
      statusPill.classList.remove('floor-stack');
    }
  }

  const checkoutBox = document.getElementById('inspect-checkout-box');
  if (checkoutBox) {
    if (book.checkedOut) {
      const showCard = state.kohaShowCardPublic !== false || document.body.classList.contains('admin-mode');
      const nameEl = document.getElementById('inspect-borrower-name');
      const cardEl = document.getElementById('inspect-borrower-card');
      const dueEl = document.getElementById('inspect-due-date');
      if (nameEl) nameEl.textContent = book.borrowerName || 'Koha Member';
      if (cardEl) cardEl.textContent = showCard ? (book.borrowerCardNumber || 'N/A') : 'Hidden (Admin Only)';
      if (dueEl) dueEl.textContent = book.dueDate || 'N/A';
      checkoutBox.style.display = 'block';
    } else {
      checkoutBox.style.display = 'none';
    }
  }

  document.getElementById('inspect-title').textContent = book.title;
  document.getElementById('inspect-author').textContent = book.author;
  document.getElementById('inspect-barcode').textContent = book.barcode || 'N/A';
  document.getElementById('inspect-desc').textContent = book.description || (window.t ? window.t('no_desc') : '—');

  const yearWrap = document.getElementById('inspect-year-wrap');
  const yearEl = document.getElementById('inspect-year');
  if (yearWrap && yearEl) {
    if (book.year) {
      yearEl.textContent = book.year;
      yearWrap.style.display = 'inline-flex';
    } else {
      yearWrap.style.display = 'none';
    }
  }

  const locEl = document.getElementById('inspect-location');
  const slotPrefix = window.t ? window.t('slot_prefix') : 'Slot';
  if (slot && slot.isCheckedOut) {
    locEl.textContent = 'Koha-യിൽ എടുത്തതിനാൽ ഷെൽഫിൽ നിന്ന് മാറ്റിയിരിക്കുന്നു (Checked Out)';
  } else if (slot && slot.isWallShelf) {
    const wsLoc = window.t ? window.t('wall_shelf_loc') : 'Right Wall Mounted Shelf';
    const tierLbl = window.t ? window.t('tier_prefix') : 'Tier';
    locEl.textContent = `${wsLoc} • ${tierLbl} ${slot.tier || slot.rack} • ${slotPrefix} ${slot.slotInBay}`;
  } else if (slot && slot.isFloorStack) {
    const cornerLbl = window.t ? window.t('floor_stack_loc') : 'Front-Right Floor Corner';
    locEl.textContent = `${cornerLbl} • Pile ${slot.stackPile} • Level ${slot.stackLevel}`;
  } else if (slot) {
    const sideText = slot.side === 'left'
      ? (window.t ? window.t('wing_left_short') : 'Left')
      : (window.t ? window.t('wing_right_short') : 'Right');
    const faceText = slot.face === 'back'
      ? (window.t ? window.t('opt_back') : 'Back')
      : (window.t ? window.t('opt_front') : 'Front');
    locEl.textContent = `${sideText} • Row ${slot.row} • ${faceText} • ${getRackName(slot.rack)} • Bay ${slot.bay} • ${slotPrefix} ${slot.slotInBay}`;
  }

  const badge = document.getElementById('inspect-cover-badge');
  if (badge) {
    badge.style.background = `linear-gradient(145deg, ${accentColor}, #0f172a)`;
  }
  const coverTitle = document.getElementById('inspect-cover-title');
  if (coverTitle) coverTitle.textContent = book.title;

  const glow = document.getElementById('inspect-accent-glow');
  if (glow) {
    glow.style.background = `radial-gradient(circle, ${accentColor}55, transparent 70%)`;
  }

  card.style.display = 'block';
  if (window.lucide && window.lucide.createIcons) lucide.createIcons();
}

function hideBookInspectCard() {
  document.getElementById('book-inspect-card').style.display = 'none';
}

// ==========================================================================
// Custom Placement: Open Edit Modal & Handle Submit
// ==========================================================================
function openEditLocationModal(bookId) {
  const book = state.books.find(b => b.id === bookId);
  if (!book) return;

  const mesh = findBookMesh(m => m.userData && m.userData.book && m.userData.book.id === bookId);
  const slot = mesh ? mesh.userData.slot : null;

  document.getElementById('edit-book-id').value = book.id;
  document.getElementById('edit-modal-book-title').textContent = `"${book.title}" (${book.author})`;

  const shelfSel = document.getElementById('edit-book-shelf');
  const visibleShelves = (state.shelves || []).filter(s => !s.hidden);
  if (shelfSel) {
    shelfSel.innerHTML = visibleShelves.map(s => {
      const sideLabel = s.side === 'right' ? (window.t ? window.t('wing_right_short') : 'Right') : (window.t ? window.t('wing_left_short') : 'Left');
      const fTxt = getShelfShortFaceLabel(s, 'front', false);
      const bTxt = getShelfShortFaceLabel(s, 'back', false);
      const tag = [fTxt, bTxt].filter(Boolean).join(' / ') || (window.t ? window.t('blank_label') : 'Blank');
      const numTag = s.diagram_front ? `#${s.diagram_front}${s.diagram_back ? '/#' + s.diagram_back : ''}` : '';
      return `<option value="${s.name}">${sideLabel} R${s.row} S${s.shelf} ${numTag} — ${tag}</option>`;
    }).join('');

    let defaultShelf = book.customShelf && visibleShelves.some(s => s.name === book.customShelf)
      ? book.customShelf
      : (slot && slot.shelfName && visibleShelves.some(s => s.name === slot.shelfName) ? slot.shelfName : '');
    if (!defaultShelf && book.category) {
      const matched = visibleShelves.find(s => getShelfFaceCategory(s, 'front') === book.category || getShelfFaceCategory(s, 'back') === book.category);
      if (matched) defaultShelf = matched.name;
    }
    if (!defaultShelf && visibleShelves.length > 0) defaultShelf = visibleShelves[0].name;
    shelfSel.value = defaultShelf;

    const syncBayAndFaceOptions = () => {
      const selShelf = state.shelfMap[shelfSel.value];
      const baySel = document.getElementById('edit-book-bay');
      if (baySel) {
        const opt2 = baySel.querySelector('option[value="2"]');
        if (selShelf && selShelf.is_half) {
          if (opt2) opt2.disabled = true;
          baySel.value = '1';
        } else {
          if (opt2) opt2.disabled = false;
        }
      }
      const faceSel = document.getElementById('edit-book-face');
      if (faceSel && selShelf) {
        const hasFront = Boolean(getShelfFaceCategory(selShelf, 'front'));
        const hasBack = Boolean(getShelfFaceCategory(selShelf, 'back'));
        const fOpt = faceSel.querySelector('option[value="front"]');
        const bOpt = faceSel.querySelector('option[value="back"]');
        if (fOpt) fOpt.disabled = !hasFront && hasBack;
        if (bOpt) bOpt.disabled = !hasBack && hasFront;
        if (faceSel.value === 'front' && !hasFront && hasBack) faceSel.value = 'back';
        if (faceSel.value === 'back' && !hasBack && hasFront) faceSel.value = 'front';
      }
    };
    shelfSel.onchange = syncBayAndFaceOptions;
    syncBayAndFaceOptions();
  }

  const faceVal = book.customFace || (slot ? slot.face : 'front');
  const rackVal = book.customRack || (slot ? slot.rack : 3);
  const bayVal = book.customBay || (slot ? slot.bay : 1);
  const slotVal = book.customSlot || (slot ? slot.slotInBay : 1);

  const faceEl = document.getElementById('edit-book-face');
  if (faceEl) faceEl.value = faceVal;
  document.getElementById('edit-book-rack').value = String(rackVal);
  document.getElementById('edit-book-bay').value = String(bayVal);
  document.getElementById('edit-book-slot').value = String(slotVal);

  document.getElementById('edit-location-modal').style.display = 'flex';
  lucide.createIcons();
}

async function onEditLocationSubmit(e) {
  e.preventDefault();
  const bookId = document.getElementById('edit-book-id').value;
  const shelfEl = document.getElementById('edit-book-shelf');
  const targetShelfName = shelfEl ? shelfEl.value : '';
  const face = document.getElementById('edit-book-face') ? document.getElementById('edit-book-face').value : 'front';
  const rack = parseInt(document.getElementById('edit-book-rack').value, 10) || 3;
  const targetShelf = targetShelfName ? state.shelfMap[targetShelfName] : null;
  const bay = (targetShelf && targetShelf.is_half) ? 1 : (parseInt(document.getElementById('edit-book-bay').value, 10) || 1);
  const slot = parseInt(document.getElementById('edit-book-slot').value, 10) || 1;

  const book = state.books.find(b => b.id === bookId);
  if (!book) return;

  if (targetShelfName) book.customShelf = targetShelfName;
  book.customFace = face;
  book.customRack = rack;
  book.customBay = bay;
  book.customSlot = slot;

  try {
    await fetch(`/api/books/${bookId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customShelf: book.customShelf,
        customFace: face,
        customRack: rack,
        customBay: bay,
        customSlot: slot
      })
    });
  } catch (err) {
    console.warn('Backend update failed, kept in local state:', err);
  }

  document.getElementById('edit-location-modal').style.display = 'none';
  const adminModal = document.getElementById('admin-modal');
  if (adminModal && adminModal.style.display === 'flex') {
    adminModal.style.display = 'none';
  }
  sfx.playClick();

  // If this book was currently lifted/focused, reset focus before rebuilding
  if (state.focusedBookMesh && state.focusedBookMesh.userData.book.id === bookId) {
    hideBookInspectCard();
    state.focusedBookMesh = null;
    state.originalBookTransform = null;
  }

  // Rebuild 3D shelves & wall shelf cleanly with the new placement
  rebuildAll3DBooks();
  renderManageBooksTable();

  // Fly camera to its new shelf & lift it cleanly
  setTimeout(() => {
    const targetMesh = findBookMesh(m => m.userData && m.userData.book && m.userData.book.id === bookId);
    if (targetMesh) {
      focusOnBook(targetMesh);
    }
  }, 280);
}

// ==========================================================================
// Admin Panel: Add & Delete Books
// ==========================================================================
async function onAddBookSubmit(e) {
  e.preventDefault();

  const title = document.getElementById('book-title').value.trim();
  const author = document.getElementById('book-author').value.trim();
  const barcode = document.getElementById('book-barcode').value.trim();
  let category = document.getElementById('book-category').value;
  if (category === '__new__') {
    const newCatNameEl = document.getElementById('book-new-category-name');
    const newCatName = newCatNameEl ? newCatNameEl.value.trim() : '';
    if (!newCatName) {
      alert('ദയവായി പുതിയ കാറ്റഗറിയുടെ പേര് നൽകുക!');
      return;
    }
    const createdCat = ensureCategoryExists(newCatName);
    if (createdCat.isNewAuto) {
      delete createdCat.isNewAuto;
      try {
        await fetch('/api/categories', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(createdCat)
        });
      } catch (err) { /* ignored */ }
    }
    category = createdCat.id;
    renderCategoryPills();
    populateDrawerCategories();
    populateCategorySelect();
    if (newCatNameEl) {
      newCatNameEl.value = '';
      newCatNameEl.style.display = 'none';
    }
  }
  const color = document.getElementById('book-color').value;
  const year = document.getElementById('book-year').value.trim();
  const description = document.getElementById('book-desc').value.trim();

  const customFaceRaw = document.getElementById('book-face') ? document.getElementById('book-face').value : 'auto';
  const availFaces = getAvailableFacesForCategory(category);
  let customFace = customFaceRaw;
  if (customFace === 'front' && !availFaces.front) customFace = availFaces.back ? 'back' : 'auto';
  if (customFace === 'back' && !availFaces.back) customFace = availFaces.front ? 'front' : 'auto';

  const customRack = document.getElementById('book-rack').value;
  const customBay = document.getElementById('book-bay').value;
  const customSlot = document.getElementById('book-slot').value;
  const customThicknessEl = document.getElementById('book-thickness');
  const customThicknessCmEl = document.getElementById('book-thickness-custom-cm');
  let customThickness = customThicknessEl ? customThicknessEl.value : '0.038';
  if (customThickness === 'custom' && customThicknessCmEl) {
    const cm = Math.max(1.5, Math.min(7.0, parseFloat(customThicknessCmEl.value) || 3.8));
    customThickness = (cm / 100).toFixed(3);
  }

  const newBook = {
    id: `BK-${Date.now().toString().slice(-4)}`,
    barcode,
    title,
    author,
    category,
    color,
    year: year || '2024',
    description: description || 'സ്മാർട്ട് ലൈബ്രറിയിൽ പുതിയതായി ചേർത്ത ബുക്ക്.'
  };

  if (customThickness && customThickness !== 'auto') {
    newBook.thickness = parseFloat(customThickness);
  }
  if (customFace !== 'auto') newBook.customFace = customFace;
  if (customRack !== 'auto') {
    newBook.customRack = parseInt(customRack, 10);
    const matchedShelf = (state.shelves || []).find(s => !s.hidden && (
      customFace !== 'auto'
        ? getShelfFaceCategory(s, customFace) === category
        : (getShelfFaceCategory(s, 'front') === category || getShelfFaceCategory(s, 'back') === category)
    ));
    if (matchedShelf) newBook.customShelf = matchedShelf.name;
  }
  if (customBay !== 'auto') newBook.customBay = parseInt(customBay, 10);
  if (customSlot !== 'auto') newBook.customSlot = parseInt(customSlot, 10);

  // Save to backend or local array
  try {
    const res = await fetch('/api/books', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newBook)
    });
    if (res.ok) {
      const saved = await res.json();
      state.books.push(saved);
    } else {
      state.books.push(newBook);
    }
  } catch (err) {
    state.books.push(newBook);
  }

  // Update 3D Shelves
  rebuildAll3DBooks();
  renderManageBooksTable();
  updateTotalBooksBadge();

  // Reset form & close modal
  document.getElementById('add-book-form').reset();
  document.getElementById('admin-modal').style.display = 'none';

  sfx.playClick();

  // Find the newly placed book mesh and fly camera right to it!
  const targetMesh = findBookMesh(m => m.userData && m.userData.book && m.userData.book.id === newBook.id);
  if (targetMesh) {
    setTimeout(() => {
      focusOnBook(targetMesh);
    }, 400);
  }
}

function renderManageBooksTable() {
  const tbody = document.getElementById('manage-books-tbody');
  if (!tbody) return;
  const changeLabel = window.t ? window.t('change_btn') : 'Move';
  const slotPrefix = window.t ? window.t('slot_prefix') : 'Slot';
  const confirmDelMsg = window.t ? window.t('confirm_delete') : 'Remove this book?';

  const meshByBookId = new Map();
  if (booksGroup && booksGroup.children) {
    booksGroup.children.forEach(m => {
      if (m.userData && m.userData.book) meshByBookId.set(m.userData.book.id, m);
    });
  }

  const displayBooks = state.books.slice(0, 120);
  tbody.innerHTML = displayBooks.map(b => {
    const catObj = state.categories.find(c => c.id === b.category);
    const catLabel = getCategoryDisplayName(b.category, true);
    const mesh = meshByBookId.get(b.id);
    const slot = mesh ? mesh.userData.slot : null;

    let locDisplay = '';
    if (slot && slot.isWallShelf) {
      const wsShort = window.t ? window.t('wall_shelf_short') : 'Wall Shelf';
      const tierLbl = window.t ? window.t('tier_prefix') : 'Tier';
      locDisplay = `${wsShort} • ${tierLbl} ${slot.tier || slot.rack} • ${slotPrefix} ${slot.slotInBay}`;
    } else if (slot && slot.isFloorStack) {
      const floorShort = window.t ? window.t('floor_stack_short') : 'Corner Floor';
      locDisplay = `${floorShort} • Pile ${slot.stackPile} • Lv ${slot.stackLevel}`;
    } else {
      const rackText = slot ? getRackName(slot.rack) : (b.customRack ? getRackName(b.customRack) : getRackName(3));
      const bayText = slot ? `Bay ${slot.bay}` : (b.customBay === 2 ? 'Bay 2' : 'Bay 1');
      const slotText = slot ? `${slotPrefix} ${slot.slotInBay}` : (b.customSlot ? `${slotPrefix} ${b.customSlot}` : `${slotPrefix} 1`);
      locDisplay = `${rackText} • ${bayText} • ${slotText}`;
    }

    return `
      <tr>
        <td><strong>${b.title}</strong></td>
        <td>${b.author}</td>
        <td><span style="color: ${catObj ? catObj.color : '#fbbf24'}; font-weight:600;">${catLabel}</span></td>
        <td><code>${b.barcode}</code></td>
        <td>
          <span class="location-chip">
            <i data-lucide="map-pin" style="width:12px;height:12px;display:inline-block;vertical-align:middle;margin-right:2px;"></i>
            ${locDisplay}
          </span>
        </td>
        <td>
          <div style="display:flex; gap:6px;">
            <button class="edit-btn" data-id="${b.id}" title="${changeLabel}">
              <i data-lucide="map-pin" style="width:13px;height:13px;display:inline-block;vertical-align:middle;"></i> ${changeLabel}
            </button>
            <button class="del-btn" data-id="${b.id}" title="Delete">
              <i data-lucide="trash-2" style="width:13px;height:13px;display:inline-block;vertical-align:middle;"></i>
            </button>
          </div>
        </td>
      </tr>
    `;
  }).join('');

  tbody.querySelectorAll('.edit-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      sfx.playClick();
      openEditLocationModal(btn.dataset.id);
    });
  });

  tbody.querySelectorAll('.del-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.id;
      if (confirm(confirmDelMsg)) {
        try {
          await fetch(`/api/books/${id}`, { method: 'DELETE' });
        } catch (e) { /* ignored */ }

        state.books = state.books.filter(b => b.id !== id);
        rebuildAll3DBooks();
        renderManageBooksTable();
        updateTotalBooksBadge();
        sfx.playClick();
      }
    });
  });

  lucide.createIcons();
}

function updateEntranceStatsUI() {
  const statsEl = document.getElementById('entrance-hero-stats');
  if (!statsEl) return;
  const bookCount = (state.books && state.books.length) || 0;
  const activeCatSet = new Set();
  (state.shelves || []).forEach(s => {
    if (s.hidden) return;
    if (s.category_mode === 'split') {
      if (s.category_front) activeCatSet.add(s.category_front);
      if (s.category_back) activeCatSet.add(s.category_back);
    } else if (s.category) {
      activeCatSet.add(s.category);
    }
  });
  const colCount = activeCatSet.size || ((state.categories && state.categories.length) || 0);
  const bWord = window.t ? window.t('stats_books_word') : 'books';
  const cWord = window.t ? window.t('stats_collections_word') : 'collections';
  statsEl.textContent = `${bookCount} ${bWord} · ${colCount} ${cWord}`;
}

function updateTotalBooksBadge() {
  const countEl = document.getElementById('total-books-count');
  if (countEl) countEl.textContent = state.books.length;
  updateEntranceStatsUI();
}

// ==========================================================================
// Miniature Library Map, Shelf Hide, Storage Bag Flight Animation & Reorder
// ==========================================================================
function syncShelfTransform3D(shelf) {
  if (!state.libraryModel || !shelf || !shelf.three_pos) return;
  const shelfObj = state.libraryModel.getObjectByName(shelf.name);
  if (!shelfObj) return;

  const sx = shelf._autoScaleX || getLibraryShelfScale();
  const sy = getLibraryShelfHeightScale();
  const posX = shelf._autoPosX !== undefined ? shelf._autoPosX : (shelf.three_pos[0] * sx);

  if (shelf.is_half) {
    shelfObj.position.set(posX, -0.0575 * sy, shelf.three_pos[2] + 0.279);
  } else {
    shelfObj.position.set(posX, shelf.three_pos[1] * sy, shelf.three_pos[2]);
  }
  shelfObj.visible = !shelf.hidden;
  shelfObj.scale.set(sx, sy, 1);
  shelfObj.updateMatrixWorld(true);
}

function syncAllShelvesFromState() {
  if (!state.libraryModel || !state.shelves) return;
  state.shelves.forEach(s => syncShelfTransform3D(s));
  if (renderer && renderer.shadowMap) renderer.shadowMap.needsUpdate = true;
}

function getHiddenBagShelves() {
  return (state.shelves || [])
    .filter(s => s.hidden)
    .sort((a, b) => (a.bag_order || 999) - (b.bag_order || 999));
}

function updateBagCountersUI() {
  const hiddenCount = (state.shelves || []).filter(s => s.hidden).length;
  const drawerBadge = document.getElementById('drawer-bag-count');
  if (drawerBadge) {
    const suffix = window.t ? window.t('bag_count_suffix') : 'ബാഗിൽ';
    drawerBadge.textContent = `${hiddenCount} ${suffix}`;
  }
  const dockCount = document.getElementById('bag-dock-count');
  if (dockCount) dockCount.textContent = hiddenCount;
}

async function persistShelvesState(shelvesList) {
  try {
    await fetch('/api/shelves/state', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shelves: shelvesList.map(s => ({
          name: s.name,
          hidden: !!s.hidden,
          bag_order: s.bag_order ?? null,
          three_pos: s.three_pos
        }))
      })
    });
  } catch (err) {
    console.warn('Persist shelves state failed:', err);
  }
}

function spawnFlyingBagGhost(sourceEl, targetEl, labelText) {
  if (!sourceEl || !targetEl) return;
  const sRect = sourceEl.getBoundingClientRect();
  const tRect = targetEl.getBoundingClientRect();
  if (sRect.width === 0 || tRect.width === 0) return;

  const ghost = document.createElement('div');
  ghost.className = 'flying-shelf-ghost';
  ghost.textContent = labelText || '📚';
  ghost.style.left = sRect.left + 'px';
  ghost.style.top = sRect.top + 'px';
  ghost.style.width = sRect.width + 'px';
  ghost.style.height = sRect.height + 'px';
  document.body.appendChild(ghost);

  requestAnimationFrame(() => {
    ghost.style.transition = 'all 0.48s cubic-bezier(0.22, 1, 0.36, 1)';
    ghost.style.left = (tRect.left + tRect.width / 2 - 14) + 'px';
    ghost.style.top = (tRect.top + tRect.height / 2 - 14) + 'px';
    ghost.style.width = '28px';
    ghost.style.height = '28px';
    ghost.style.opacity = '0.2';
    ghost.style.transform = 'scale(0.35) rotate(12deg)';
  });

  setTimeout(() => {
    ghost.remove();
    targetEl.classList.remove('bag-pop', 'bag-bounce');
    void targetEl.offsetWidth;
    targetEl.classList.add('bag-pop', 'bag-bounce');
  }, 470);
}

function getShelfShortFaceLabel(shelf, face, forceEnglish = false) {
  const catId = face === 'back' ? shelf.category_back : shelf.category_front;
  const custom = face === 'back' ? shelf.custom_sticker_back : shelf.custom_sticker_front;
  const cat = catId ? state.categories.find(c => c.id === catId) : null;

  if (forceEnglish) {
    if (cat && cat.name_en) return cat.name_en;
    if (cat && cat.names && cat.names.en) return cat.names.en;
    if (custom && custom.trim()) {
      const asciiOnly = custom.replace(/[^\x20-\x7E\n]/g, ' ').replace(/\s+/g, ' ').trim();
      if (asciiOnly) return asciiOnly;
    }
    return catId ? catId.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase()) : '';
  }

  if (custom && custom.trim()) return custom.replace(/\r?\n/g, ' ').trim();
  return cat ? getCategoryDisplayName(cat.id, true) : '';
}

function updateMiniHintText() {
  const hint = document.getElementById('mini-mode-hint');
  if (!hint || !window.t) return;
  if (state.miniPlaceBagShelf) {
    hint.textContent = window.t('mini_hint_place_bag');
  } else if (state.miniMode === 'swap') {
    hint.textContent = state.miniSwapSource ? window.t('mini_hint_swap_pick2') : window.t('mini_hint_swap_pick1');
  } else if (state.miniMode === 'view') {
    hint.textContent = window.t('mini_hint_view');
  } else {
    hint.textContent = window.t('mini_hint_hide');
  }
}

async function hideShelfToBagWithAnim(shelf, sourceCellEl = null) {
  if (!shelf || shelf.hidden) return;
  if (state.editingSticker && state.editingSticker.shelf.name === shelf.name) {
    finishInlineStickerEdit(false);
  }
  sfx.playSwoosh();

  const maxOrder = (state.shelves || []).reduce((m, s) => Math.max(m, s.bag_order || 0), 0);
  shelf.hidden = true;
  shelf.bag_order = maxOrder + 1;

  const bagDockIcon = document.getElementById('bag-dock-icon');
  spawnFlyingBagGhost(sourceCellEl, bagDockIcon, shelf.name.replace(/_/g, ' ').slice(0, 10));

  // Animate 3D shelf shrinking into bag & hide its books
  if (state.libraryModel) {
    const shelfObj = state.libraryModel.getObjectByName(shelf.name);
    if (shelfObj) {
      gsap.to(shelfObj.scale, {
        x: 0.05, y: 0.05, z: 0.05,
        duration: 0.42,
        ease: 'power2.in',
        onComplete: () => {
          shelfObj.visible = false;
          shelfObj.scale.set(1, 1, 1);
        }
      });
    }
  }
  if (booksGroup) {
    booksGroup.children.forEach(bm => {
      if (bm.userData && bm.userData.shelfName === shelf.name) {
        gsap.to(bm.scale, {
          x: 0.05, y: 0.05, z: 0.05,
          duration: 0.36,
          ease: 'power2.in',
          onComplete: () => { bm.visible = false; }
        });
      }
    });
  }

  updateBagCountersUI();
  renderMiniatureFloorMap();
  setTimeout(() => rebuildAll3DBooks(), 450);
  await persistShelvesState([shelf]);
}

async function restoreShelfFromBagWithAnim(shelf, targetThreePos = null) {
  if (!shelf) return;
  sfx.playSlide();

  if (targetThreePos && Array.isArray(targetThreePos)) {
    shelf.three_pos = [...targetThreePos];
  } else if (shelf.default_three_pos) {
    shelf.three_pos = [...shelf.default_three_pos];
  }
  shelf.hidden = false;
  shelf.bag_order = null;
  state.miniPlaceBagShelf = null;

  if (state.libraryModel) {
    const shelfObj = state.libraryModel.getObjectByName(shelf.name);
    if (shelfObj) {
      syncShelfTransform3D(shelf);
      shelfObj.visible = true;
      shelfObj.scale.set(0.05, 0.05, 0.05);
      gsap.to(shelfObj.scale, { x: 1, y: 1, z: 1, duration: 0.5, ease: 'back.out(1.4)' });
    }
  }

  updateBagCountersUI();
  updateMiniHintText();
  renderMiniatureFloorMap();
  rebuildAll3DBooks();
  setupShelfInteractionBoxes();
  await persistShelvesState([shelf]);
}

async function swapTwoShelvesPositions(shelfA, shelfB) {
  if (!shelfA || !shelfB || shelfA.name === shelfB.name) return;
  sfx.playSlide();

  const posA = [...shelfA.three_pos];
  const posB = [...shelfB.three_pos];

  shelfA.three_pos = posB;
  shelfB.three_pos = posA;

  // If shelfA was hidden in the bag and placed onto shelfB's slot, unpack shelfA & pack shelfB (unless B was already empty/hidden)
  const changed = [shelfA, shelfB];
  if (shelfA.hidden && !shelfB.hidden) {
    shelfA.hidden = false;
    shelfA.bag_order = null;
    const maxOrder = (state.shelves || []).reduce((m, s) => Math.max(m, s.bag_order || 0), 0);
    shelfB.hidden = true;
    shelfB.bag_order = maxOrder + 1;
  } else if (shelfA.hidden && shelfB.hidden) {
    shelfA.hidden = false;
    shelfA.bag_order = null;
  }

  changed.forEach(s => {
    if (!state.libraryModel) return;
    const obj = state.libraryModel.getObjectByName(s.name);
    if (obj) {
      const targetY = s.is_half ? -0.0575 : s.three_pos[1];
      const targetZ = s.is_half ? s.three_pos[2] + 0.279 : s.three_pos[2];
      obj.visible = !s.hidden;
      gsap.to(obj.position, { x: s.three_pos[0], y: targetY, z: targetZ, duration: 0.55, ease: 'power2.inOut' });
    }
  });

  state.miniSwapSource = null;
  state.miniPlaceBagShelf = null;
  updateBagCountersUI();
  updateMiniHintText();
  renderMiniatureFloorMap();
  rebuildAll3DBooks();
  setupShelfInteractionBoxes();
  await persistShelvesState(changed);
}

async function reorderBagShelf(shelfName, delta) {
  const bagged = getHiddenBagShelves();
  const idx = bagged.findIndex(s => s.name === shelfName);
  const newIdx = idx + delta;
  if (idx < 0 || newIdx < 0 || newIdx >= bagged.length) return;
  sfx.playClick();

  const temp = bagged[idx];
  bagged[idx] = bagged[newIdx];
  bagged[newIdx] = temp;
  bagged.forEach((s, i) => { s.bag_order = i + 1; });
  renderStorageBagList();
  await persistShelvesState(bagged);
}

async function restoreAllShelvesReset() {
  sfx.playSuccess();
  const changed = [];
  (state.shelves || []).forEach(s => {
    s.hidden = false;
    s.bag_order = null;
    if (s.default_three_pos) s.three_pos = [...s.default_three_pos];
    syncShelfTransform3D(s);
    changed.push(s);
  });
  state.miniSwapSource = null;
  state.miniPlaceBagShelf = null;
  updateBagCountersUI();
  updateMiniHintText();
  renderMiniatureFloorMap();
  rebuildAll3DBooks();
  setupShelfInteractionBoxes();
  await persistShelvesState(changed);
}

function renderStorageBagList() {
  const listEl = document.getElementById('bag-shelves-list');
  if (!listEl) return;
  const bagged = getHiddenBagShelves();
  updateBagCountersUI();

  if (bagged.length === 0) {
    const emptyMsg = window.t ? window.t('bag_empty') : 'ബാഗിൽ ഷെൽഫുകളൊന്നുമില്ല';
    listEl.innerHTML = `<div class="bag-empty-msg">${emptyMsg}</div>`;
    return;
  }

  const restoreText = window.t ? window.t('bag_restore_orig') : '↩️ പഴയ സ്ഥലത്ത്';
  const placeText = window.t ? window.t('bag_place_other') : '📍 വേറൊരു സ്ഥലത്ത്';

  listEl.innerHTML = bagged.map((s, idx) => {
    const fLabel = getShelfShortFaceLabel(s, 'front');
    const bLabel = getShelfShortFaceLabel(s, 'back');
    const summary = [bLabel, fLabel].filter(Boolean).join(' / ') || s.name.replace(/_/g, ' ');
    const isPlacing = state.miniPlaceBagShelf && state.miniPlaceBagShelf.name === s.name;
    const nums = [s.diagram_front && `#${s.diagram_front}`, s.diagram_back && `#${s.diagram_back}`].filter(Boolean).join(',');
    return `
      <div class="bag-item-card ${isPlacing ? 'is-place-selected' : ''}" data-shelf="${s.name}">
        <div>
          <div style="font-weight: 700;">${nums ? `[${nums}] ` : ''}${summary}</div>
          <div style="font-size: 0.68rem; color: #94a3b8;">${s.side.toUpperCase()} • Row ${s.row} • Shelf ${s.shelf}</div>
        </div>
        <div class="bag-item-actions">
          <button type="button" class="bag-act-btn bag-up-btn" data-shelf="${s.name}" ${idx === 0 ? 'disabled' : ''} title="മുകളിലേക്ക്">↑</button>
          <button type="button" class="bag-act-btn bag-down-btn" data-shelf="${s.name}" ${idx === bagged.length - 1 ? 'disabled' : ''} title="താഴേക്ക്">↓</button>
          <button type="button" class="bag-act-btn bag-restore-btn" data-shelf="${s.name}">${restoreText}</button>
          <button type="button" class="bag-act-btn bag-place-btn" data-shelf="${s.name}">${placeText}</button>
        </div>
      </div>
    `;
  }).join('');

  listEl.querySelectorAll('.bag-up-btn').forEach(b => b.addEventListener('click', () => reorderBagShelf(b.dataset.shelf, -1)));
  listEl.querySelectorAll('.bag-down-btn').forEach(b => b.addEventListener('click', () => reorderBagShelf(b.dataset.shelf, +1)));
  listEl.querySelectorAll('.bag-restore-btn').forEach(b => {
    b.addEventListener('click', () => {
      const s = state.shelfMap[b.dataset.shelf];
      if (s) restoreShelfFromBagWithAnim(s);
    });
  });
  listEl.querySelectorAll('.bag-place-btn').forEach(b => {
    b.addEventListener('click', () => {
      const s = state.shelfMap[b.dataset.shelf];
      if (!s) return;
      sfx.playClick();
      state.miniPlaceBagShelf = (state.miniPlaceBagShelf && state.miniPlaceBagShelf.name === s.name) ? null : s;
      updateMiniHintText();
      renderStorageBagList();
    });
  });
}

function renderMiniatureFloorMap() {
  const container = document.getElementById('miniature-floor-map');
  if (!container) return;

  const renderCell = (s) => {
    if (!s) return '<div></div>';
    // Strictly crisp English-only labels inside Miniature Floor Map
    const fLabel = getShelfShortFaceLabel(s, 'front', true);
    const bLabel = getShelfShortFaceLabel(s, 'back', true);
    const bText = (s.diagram_back ? `#${s.diagram_back} ` : '') + (bLabel || '—');
    const fText = (s.diagram_front ? `#${s.diagram_front} ` : '') + (fLabel || '—');
    const isSwapSrc = state.miniSwapSource && state.miniSwapSource.name === s.name;
    const cls = [
      'mini-shelf-cell',
      s.is_half ? 'is-half' : '',
      s.hidden ? 'is-hidden-slot' : '',
      isSwapSrc ? 'is-swap-selected' : ''
    ].filter(Boolean).join(' ');

    return `
      <div class="${cls}" data-shelf="${s.name}" title="${s.name}">
        <div class="mini-face-tag back">${bText}</div>
        <div style="font-size:0.58rem; color:#64748b;">${s.hidden ? '🎒 Hidden' : `R${s.row}·S${s.shelf}`}</div>
        <div class="mini-face-tag front">${fText}</div>
      </div>
    `;
  };

  // Build rows sorted visually from Back Wall (Row 1 at top) down to Door (Row 9/8 at bottom)
  // Using live spatial X order so even after Reorder/Swap, map reflects actual 3D positions!
  const buildWingHtml = (side, maxRow) => {
    const rowZs = [-6.36, -4.87, -3.38, -1.89, -0.40, 1.09, 2.58, 4.07, 5.56];
    const rowsHtml = [];
    for (let r = 1; r <= maxRow; r++) {
      const targetZ = rowZs[r - 1];
      const rowShelves = state.shelves
        .filter(s => {
          const isLeftPos = s.three_pos[0] < 0;
          const matchesWing = side === 'left' ? isLeftPos : !isLeftPos;
          const matchesRowZ = Math.abs(s.three_pos[2] - targetZ) < 0.72;
          return matchesWing && matchesRowZ;
        })
        .sort((a, b) => a.three_pos[0] - b.three_pos[0]);
      let cells = ['', '', ''];
      if (rowShelves.length >= 3) {
        cells = rowShelves.slice(0, 3).map(renderCell);
      } else if (side === 'left') {
        cells = [renderCell(rowShelves[0]), renderCell(rowShelves[1]), '<div></div>'];
      } else {
        cells = ['<div></div>', renderCell(rowShelves[0]), renderCell(rowShelves[1])];
      }
      rowsHtml.push(`<div class="mini-row">${cells.join('')}</div>`);
    }
    return rowsHtml.join('');
  };

  container.innerHTML = `
    <div class="mini-map-grid">
      <div class="mini-wing mini-wing-left">${buildWingHtml('left', 9)}</div>
      <div class="mini-aisle">AISLE</div>
      <div class="mini-wing mini-wing-right">${buildWingHtml('right', 8)}</div>
    </div>
    <div class="mini-door-bar">🚪 ENTRANCE DOOR</div>
  `;

  container.querySelectorAll('.mini-shelf-cell').forEach(cell => {
    cell.addEventListener('click', () => {
      const shelf = state.shelfMap[cell.dataset.shelf];
      if (!shelf) return;

      // Priority 1: If user picked a bagged shelf to place into this slot
      if (state.miniPlaceBagShelf) {
        swapTwoShelvesPositions(state.miniPlaceBagShelf, shelf);
        return;
      }

      if (state.miniMode === 'hide') {
        if (shelf.hidden) restoreShelfFromBagWithAnim(shelf);
        else hideShelfToBagWithAnim(shelf, cell);
      } else if (state.miniMode === 'swap') {
        sfx.playClick();
        if (!state.miniSwapSource) {
          state.miniSwapSource = shelf;
          updateMiniHintText();
          renderMiniatureFloorMap();
        } else if (state.miniSwapSource.name === shelf.name) {
          state.miniSwapSource = null;
          updateMiniHintText();
          renderMiniatureFloorMap();
        } else {
          swapTwoShelvesPositions(state.miniSwapSource, shelf);
        }
      } else if (state.miniMode === 'view') {
        sfx.playClick();
        document.getElementById('miniature-library-modal').style.display = 'none';
        if (shelf.hidden) return;
        const centerZ = shelf.three_pos[2] + 0.279;
        state.isOverviewMode = false;
        gsap.to(camera.position, { x: shelf.three_pos[0], y: 1.55, z: centerZ + 0.78, duration: 1.2, ease: 'power2.inOut' });
        if (controls && controls.target) gsap.to(controls.target, { x: shelf.three_pos[0], y: 1.45, z: centerZ, duration: 1.3, ease: 'power2.inOut' });
      }
    });
  });

  renderStorageBagList();
  updateMiniHintText();
}

function openMiniatureLibraryModal() {
  const modal = document.getElementById('miniature-library-modal');
  if (!modal) return;
  state.miniSwapSource = null;
  state.miniPlaceBagShelf = null;
  modal.style.display = 'flex';
  renderMiniatureFloorMap();
  if (window.lucide && window.lucide.createIcons) lucide.createIcons();
}

// Bind Miniature Library Modal Controls
(function bindMiniatureControls() {
  const modal = document.getElementById('miniature-library-modal');
  const closeBtn = document.getElementById('close-miniature-modal-btn');
  const doneBtn = document.getElementById('mini-done-btn');
  const restoreAllBtn = document.getElementById('mini-restore-all-btn');

  if (closeBtn) closeBtn.addEventListener('click', () => { if (modal) modal.style.display = 'none'; });
  if (doneBtn) doneBtn.addEventListener('click', () => { if (modal) modal.style.display = 'none'; });
  if (restoreAllBtn) restoreAllBtn.addEventListener('click', restoreAllShelvesReset);

  document.querySelectorAll('.mini-mode-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      sfx.playClick();
      document.querySelectorAll('.mini-mode-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      state.miniMode = btn.dataset.miniMode || 'hide';
      state.miniSwapSource = null;
      state.miniPlaceBagShelf = null;
      updateMiniHintText();
      renderMiniatureFloorMap();
    });
  });
})();

// ==========================================================================
// Keyboard & On-Screen D-Pad Walk System (Go wherever you want)
// ==========================================================================
const walkKeys = { forward: false, backward: false, left: false, right: false };

window.addEventListener('keydown', (e) => {
  if (state.editingSticker) return;
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) return;
  if (document.body.classList.contains('at-entrance')) return;
  if (state.isOverviewMode) return;

  if (e.code === 'KeyW' || e.code === 'ArrowUp') walkKeys.forward = true;
  if (e.code === 'KeyS' || e.code === 'ArrowDown') walkKeys.backward = true;
  if (e.code === 'KeyA' || e.code === 'ArrowLeft') walkKeys.left = true;
  if (e.code === 'KeyD' || e.code === 'ArrowRight') walkKeys.right = true;
});

window.addEventListener('keyup', (e) => {
  if (e.code === 'KeyW' || e.code === 'ArrowUp') walkKeys.forward = false;
  if (e.code === 'KeyS' || e.code === 'ArrowDown') walkKeys.backward = false;
  if (e.code === 'KeyA' || e.code === 'ArrowLeft') walkKeys.left = false;
  if (e.code === 'KeyD' || e.code === 'ArrowRight') walkKeys.right = false;
});

function updateKeyboardWalk() {
  if (!camera || !controls || !isDoorOpen) return;
  if (state.editingSticker) return;
  if (document.body.classList.contains('at-entrance')) return;
  if (state.isOverviewMode) return;
  if (!walkKeys.forward && !walkKeys.backward && !walkKeys.left && !walkKeys.right) return;

  const moveSpeed = 0.08;
  const forward = new THREE.Vector3();
  camera.getWorldDirection(forward);
  forward.y = 0;
  if (forward.lengthSq() < 0.01) forward.set(0, 0, -1);
  forward.normalize();

  const right = new THREE.Vector3();
  right.crossVectors(forward, new THREE.Vector3(0, 1, 0)).normalize();

  const delta = new THREE.Vector3();
  if (walkKeys.forward) delta.add(forward);
  if (walkKeys.backward) delta.sub(forward);
  if (walkKeys.right) delta.add(right);
  if (walkKeys.left) delta.sub(right);

  if (delta.lengthSq() > 0) {
    delta.normalize().multiplyScalar(moveSpeed);

    const maxX = (state.roomArchitecture.wallDistance || 0.80) + 6.3;
    const maxZ = 6.8;
    const minZ = -((state.roomArchitecture.wallLength || 0.00) + 7.1);

    const newX = THREE.MathUtils.clamp(camera.position.x + delta.x, -maxX, maxX);
    const newZ = THREE.MathUtils.clamp(camera.position.z + delta.z, minZ, maxZ);

    const actualMoveX = newX - camera.position.x;
    const actualMoveZ = newZ - camera.position.z;

    camera.position.x = newX;
    camera.position.z = newZ;
    controls.target.x += actualMoveX;
    controls.target.z += actualMoveZ;
  }
}

// ==========================================================================
// Animation Loop
// ==========================================================================
function animate() {
  requestAnimationFrame(animate);

  // Smooth walk motion via WASD / Arrow keys or On-screen D-pad
  updateKeyboardWalk();

  if (controls && controls.enabled) {
    controls.update();
  }

  // Render crisp book titles on spines of nearby books on the shelves
  updateNearbyBookSpineLabels();

  // Gentle breathing arrival sway at entrance idle (stops cleanly when animating, zoomed on plaque, or inside)
  if (camera && controls && document.body.classList.contains('at-entrance') && !isDoorOpen && !state.isDoorAnimating && !state.isInspectingPlaque && !state.isEntranceAnimating) {
    const t = Date.now() * 0.0008;
    camera.position.x = -0.68 + Math.sin(t) * 0.024;
    camera.position.y = 1.32 + Math.cos(t * 0.78) * 0.010;
    controls.update();
  }

  // Camera ceiling confinement inside the library
  if (camera && !document.body.classList.contains('at-entrance') && !state.isOverviewMode) {
    if (camera.position.z <= 7.2) {
      const ceilLimit = (state.roomArchitecture.ceilingY || 2.68) - 0.22;
      if (camera.position.y > ceilLimit) {
        camera.position.y = ceilLimit;
      }
      if (camera.position.y < 0.35) {
        camera.position.y = 0.35;
      }
    }
  }

  // Dynamic ceiling & exterior facade seam visibility
  if (state.ceilingGroup && camera) {
    state.ceilingGroup.visible = !state.isOverviewMode;
  }
  if (scene && camera) {
    const showExtSeams = !state.isOverviewMode && camera.position.z > 6.8;
    const extTop = scene.getObjectByName('ExteriorFacadeUpperBand');
    const extBot = scene.getObjectByName('ExteriorFacadeLowerSeal');
    if (extTop) extTop.visible = showExtSeams;
    if (extBot) extBot.visible = showExtSeams;
  }

  // Gentle floating animation on focused book
  if (state.focusedBookMesh && !state.isNavigating) {
    const time = Date.now() * 0.002;
    state.focusedBookMesh.position.y += Math.sin(time) * 0.0004;
  }

  // Blinking caret timer for live inline 3D sticker typing
  if (state.editingSticker) {
    const now = performance.now();
    if (now - state.editingSticker.lastBlink > 480) {
      state.editingSticker.lastBlink = now;
      state.editingSticker.caretVisible = !state.editingSticker.caretVisible;
      updateBuiltinShelfSticker(state.editingSticker.shelf, state.editingSticker.face);
    }
  }

  if (renderer && scene && camera) {
    renderer.render(scene, camera);
  }
}

// ==========================================================================
// Material Grading & Custom Texture Studio (Shelf, Wall, Floor & All Ceiling Parts)
// ==========================================================================
const MATERIAL_STUDIO_KEY = 'smart_library_material_studio_v3';

const ALL_STUDIO_PARTS = [
  'steel', 'wood', 'walls', 'floor',
  'ceiling_slab', 'ceiling_beams', 'ceiling_led', 'ceiling_bezels', 'ceiling_bulbs'
];

const MATERIAL_PRESETS = {
  steel: [
    { id: 'default', label: 'Default Steel', swatch: 'linear-gradient(135deg, #94a3b8, #475569)', hex: '#889190', roughness: null, metalness: null, pattern: 'brushed' },
    { id: 'brushed_silver', label: 'Brushed Silver', swatch: 'linear-gradient(135deg, #e2e8f0, #94a3b8)', hex: '#cbd5e1', roughness: 0.25, metalness: 0.78, pattern: 'brushed' },
    { id: 'matte_noir', label: 'Matte Noir', swatch: 'linear-gradient(135deg, #27272a, #09090b)', hex: '#262932', roughness: 0.58, metalness: 0.35, pattern: 'powder' },
    { id: 'champagne', label: 'Champagne Gold', swatch: 'linear-gradient(135deg, #fde68a, #b45309)', hex: '#d6b48a', roughness: 0.3, metalness: 0.65, pattern: 'brushed' },
    { id: 'cobalt_steel', label: 'Royal Cobalt', swatch: 'linear-gradient(135deg, #3b82f6, #1e3a8a)', hex: '#2f5aa8', roughness: 0.36, metalness: 0.52, pattern: 'powder' }
  ],
  wood: [
    { id: 'default', label: 'Default Teak', swatch: 'linear-gradient(135deg, #d99b52, #854d1e)', hex: '#b67942', roughness: null, metalness: null, pattern: 'grain' },
    { id: 'dark_walnut', label: 'Dark Walnut', swatch: 'linear-gradient(135deg, #5c3a21, #2e180a)', hex: '#4a2c18', roughness: 0.28, metalness: 0.08, pattern: 'grain' },
    { id: 'golden_oak', label: 'Golden Oak', swatch: 'linear-gradient(135deg, #f3c683, #b97d3b)', hex: '#cfa062', roughness: 0.26, metalness: 0.08, pattern: 'grain' },
    { id: 'nordic_ash', label: 'Nordic Ash', swatch: 'linear-gradient(135deg, #ede0cc, #c4ad8d)', hex: '#d9ccb4', roughness: 0.34, metalness: 0.04, pattern: 'grain' },
    { id: 'mahogany', label: 'Mahogany', swatch: 'linear-gradient(135deg, #8b2e2e, #4a1212)', hex: '#762420', roughness: 0.24, metalness: 0.1, pattern: 'grain' }
  ],
  walls: [
    { id: 'default', label: 'Default Paint', swatch: 'linear-gradient(135deg, #cfd7e3, #98a8c0)', hex: '#aab8cb', roughness: null, metalness: null, pattern: 'plaster' },
    { id: 'warm_cream', label: 'Warm Ivory', swatch: 'linear-gradient(135deg, #faf4e6, #e6dcc8)', hex: '#f0e7d5', roughness: 0.88, metalness: 0.02, pattern: 'plaster' },
    { id: 'sage_mint', label: 'Sage Mint', swatch: 'linear-gradient(135deg, #b8d4c8, #7ca395)', hex: '#9abeb0', roughness: 0.85, metalness: 0.02, pattern: 'plaster' },
    { id: 'sky_plaster', label: 'Soft Sky', swatch: 'linear-gradient(135deg, #bfdbfe, #60a5fa)', hex: '#93c5fd', roughness: 0.84, metalness: 0.02, pattern: 'plaster' },
    { id: 'terracotta', label: 'Sand Blush', swatch: 'linear-gradient(135deg, #e7bba3, #b97c5d)', hex: '#d49a7e', roughness: 0.86, metalness: 0.02, pattern: 'plaster' },
    { id: 'charcoal_wall', label: 'Modern Grey', swatch: 'linear-gradient(135deg, #475569, #1e293b)', hex: '#334155', roughness: 0.88, metalness: 0.04, pattern: 'concrete' }
  ],
  floor: [
    { id: 'default', label: 'Default Clean', swatch: 'linear-gradient(135deg, #161f30, #0a0e17)', hex: '#111824', pattern: 'tile' },
    { id: 'marble_granite', label: 'Marble Granite', swatch: 'linear-gradient(135deg, #374151, #111827, #cbd5e1)', hex: '#1f2937', pattern: 'tile' },
    { id: 'white_carrara', label: 'White Carrara', swatch: 'linear-gradient(135deg, #f8fafc, #cbd5e1)', hex: '#e2e8f0', pattern: 'tile' },
    { id: 'warm_cream', label: 'Cream Porcelain', swatch: 'linear-gradient(135deg, #efe4d2, #c4aa89)', hex: '#decbb0', pattern: 'tile' },
    { id: 'anti_slip', label: 'Anti-Slip Grip', swatch: 'radial-gradient(circle, #334155 2px, #111827 3px)', hex: '#18202f', pattern: 'tile' }
  ],
  ceiling_slab: [
    { id: 'default', label: 'Default Acoustic', swatch: 'linear-gradient(135deg, #232a3a, #111520)', hex: '#181c26', roughness: 0.88, pattern: 'plaster' },
    { id: 'warm_ivory', label: 'Warm Plaster', swatch: 'linear-gradient(135deg, #e5dfd5, #c8bfb2)', hex: '#dcd5c9', roughness: 0.86, pattern: 'plaster' },
    { id: 'concrete', label: 'Exposed Concrete', swatch: 'linear-gradient(135deg, #64748b, #475569)', hex: '#4b5563', roughness: 0.9, pattern: 'concrete' },
    { id: 'midnight', label: 'Deep Night', swatch: 'linear-gradient(135deg, #0f172a, #020617)', hex: '#0b1120', roughness: 0.82, pattern: 'plaster' },
    { id: 'soft_sage', label: 'Acoustic Sage', swatch: 'linear-gradient(135deg, #718f84, #4c645c)', hex: '#5f7d72', roughness: 0.86, pattern: 'plaster' }
  ],
  ceiling_beams: [
    { id: 'default', label: 'Default Dark Teak', swatch: 'linear-gradient(135deg, #4b3324, #21150e)', hex: '#2b1e16', roughness: 0.35, pattern: 'grain' },
    { id: 'golden_oak', label: 'Natural Oak', swatch: 'linear-gradient(135deg, #d4a36a, #946331)', hex: '#b6834c', roughness: 0.32, pattern: 'grain' },
    { id: 'matte_white', label: 'Crisp White', swatch: 'linear-gradient(135deg, #f8fafc, #cbd5e1)', hex: '#e2e8f0', roughness: 0.52, pattern: 'plaster' },
    { id: 'espresso', label: 'Dark Espresso', swatch: 'linear-gradient(135deg, #271a14, #0f0906)', hex: '#1a110d', roughness: 0.3, pattern: 'grain' },
    { id: 'brushed_alu', label: 'Graphite Metal', swatch: 'linear-gradient(135deg, #64748b, #334155)', hex: '#475569', roughness: 0.35, pattern: 'brushed' }
  ],
  ceiling_led: [
    { id: 'default', label: 'Warm Ivory LED', swatch: 'linear-gradient(135deg, #fffbe8, #fde68a)', hex: '#fffaed', pattern: 'glow' },
    { id: 'daylight', label: 'Cool Daylight', swatch: 'linear-gradient(135deg, #ffffff, #bae6fd)', hex: '#e0f2fe', pattern: 'glow' },
    { id: 'amber_gold', label: 'Amber Gold', swatch: 'linear-gradient(135deg, #fcd34d, #d97706)', hex: '#fbbf24', pattern: 'glow' },
    { id: 'sky_cyan', label: 'Neon Cyan', swatch: 'linear-gradient(135deg, #67e8f9, #0284c7)', hex: '#38bdf8', pattern: 'glow' },
    { id: 'violet_cove', label: 'Royal Violet', swatch: 'linear-gradient(135deg, #c4b5fd, #7c3aed)', hex: '#a78bfa', pattern: 'glow' }
  ],
  ceiling_bezels: [
    { id: 'default', label: 'Graphite Ring', swatch: 'linear-gradient(135deg, #475569, #1e293b)', hex: '#334155', roughness: 0.3, metalness: 0.7, pattern: 'brushed' },
    { id: 'chrome', label: 'Bright Chrome', swatch: 'linear-gradient(135deg, #f8fafc, #94a3b8)', hex: '#cbd5e1', roughness: 0.18, metalness: 0.88, pattern: 'brushed' },
    { id: 'brass_ring', label: 'Satin Brass', swatch: 'linear-gradient(135deg, #fde047, #a16207)', hex: '#d4af37', roughness: 0.25, metalness: 0.78, pattern: 'brushed' },
    { id: 'copper_ring', label: 'Warm Copper', swatch: 'linear-gradient(135deg, #fb923c, #9a3412)', hex: '#c26b3d', roughness: 0.28, metalness: 0.75, pattern: 'brushed' },
    { id: 'matte_black', label: 'Matte Black', swatch: 'linear-gradient(135deg, #1f2937, #030712)', hex: '#111827', roughness: 0.55, metalness: 0.35, pattern: 'powder' }
  ],
  ceiling_bulbs: [
    { id: 'default', label: 'Warm 3000K', swatch: 'radial-gradient(circle, #fffef5, #fde68a)', hex: '#fff6dd', lightHex: '#fff1dc', pattern: 'glow' },
    { id: 'daylight_5k', label: 'Pure 5500K', swatch: 'radial-gradient(circle, #ffffff, #dbeafe)', hex: '#f0f7ff', lightHex: '#f1f5f9', pattern: 'glow' },
    { id: 'golden_2700', label: 'Cozy Amber', swatch: 'radial-gradient(circle, #fef3c7, #f59e0b)', hex: '#fde68a', lightHex: '#fed7aa', pattern: 'glow' },
    { id: 'cool_ice', label: 'Ice Blue', swatch: 'radial-gradient(circle, #ecfeff, #38bdf8)', hex: '#bae6fd', lightHex: '#bae6fd', pattern: 'glow' },
    { id: 'emerald_spot', label: 'Mint Accent', swatch: 'radial-gradient(circle, #ecfdf5, #34d399)', hex: '#a7f3d0', lightHex: '#a7f3d0', pattern: 'glow' }
  ]
};

const DEFAULT_PART_COLORS = {
  steel: '#3b82f6',
  wood: '#b45309',
  walls: '#cbd5e1',
  floor: '#94a3b8',
  ceiling_slab: '#64748b',
  ceiling_beams: '#92400e',
  ceiling_led: '#fde047',
  ceiling_bezels: '#d4af37',
  ceiling_bulbs: '#fef08a'
};

function getDefaultPartSettings(part = 'steel') {
  return {
    preset: 'default',
    saturation: 100,
    contrast: 100,
    brightness: 100,
    colorGrade: DEFAULT_PART_COLORS[part] || '#3b82f6',
    gradeStrength: 0,
    customDataUrl: null
  };
}

let activeStudioPart = 'steel';
let studioState = (() => {
  const initObj = {};
  ALL_STUDIO_PARTS.forEach(p => { initObj[p] = getDefaultPartSettings(p); });
  try {
    const raw = localStorage.getItem(MATERIAL_STUDIO_KEY) || localStorage.getItem('smart_library_material_studio_v2');
    if (raw) {
      const parsed = JSON.parse(raw);
      ALL_STUDIO_PARTS.forEach(p => {
        if (parsed[p]) initObj[p] = { ...getDefaultPartSettings(p), ...parsed[p] };
      });
    }
  } catch (e) { /* ignored */ }
  return initObj;
})();

function saveStudioState() {
  try {
    localStorage.setItem(MATERIAL_STUDIO_KEY, JSON.stringify(studioState));
  } catch (e) {
    console.warn('Could not save material settings to storage:', e);
  }
}

function isPartDefault(cfg) {
  return (
    cfg &&
    cfg.preset === 'default' &&
    cfg.saturation === 100 &&
    cfg.contrast === 100 &&
    cfg.brightness === 100 &&
    cfg.gradeStrength === 0 &&
    !cfg.customDataUrl
  );
}

function drawProceduralBaseCanvas(ctx, w, h, pattern, baseHex) {
  ctx.fillStyle = baseHex || '#889190';
  ctx.fillRect(0, 0, w, h);

  if (pattern === 'grain') {
    for (let i = 0; i < 95; i++) {
      const y = (i / 95) * h;
      ctx.strokeStyle = i % 3 === 0 ? 'rgba(0,0,0,0.16)' : 'rgba(255,255,255,0.07)';
      ctx.lineWidth = 1 + (i % 4);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.bezierCurveTo(w * 0.33, y + Math.sin(i) * 8, w * 0.66, y - Math.cos(i) * 8, w, y);
      ctx.stroke();
    }
  } else if (pattern === 'brushed') {
    for (let i = 0; i < 180; i++) {
      const y = (i / 180) * h;
      ctx.strokeStyle = i % 2 === 0 ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.10)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
  } else if (pattern === 'glow') {
    const gr = ctx.createRadialGradient(w / 2, h / 2, 16, w / 2, h / 2, w * 0.7);
    gr.addColorStop(0, '#ffffff');
    gr.addColorStop(0.55, baseHex || '#fffaed');
    gr.addColorStop(1, baseHex || '#fde68a');
    ctx.fillStyle = gr;
    ctx.fillRect(0, 0, w, h);
  } else if (pattern === 'powder' || pattern === 'plaster' || pattern === 'concrete') {
    for (let i = 0; i < 650; i++) {
      const rx = (Math.sin(i * 12.9898) * 43758.5453) % 1;
      const ry = (Math.sin(i * 78.233) * 43758.5453) % 1;
      const px = Math.abs(rx) * w;
      const py = Math.abs(ry) * h;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.07)';
      ctx.fillRect(px, py, pattern === 'concrete' ? 4 : 2, pattern === 'concrete' ? 4 : 2);
    }
  }
}

function buildGradedCanvas(baseImageOrNull, pattern, baseHex, cfg) {
  const stage1 = document.createElement('canvas');
  stage1.width = 512;
  stage1.height = 512;
  const sCtx = stage1.getContext('2d');

  if (baseImageOrNull) {
    sCtx.drawImage(baseImageOrNull, 0, 0, 512, 512);
  } else {
    drawProceduralBaseCanvas(sCtx, 512, 512, pattern || 'plaster', baseHex);
  }

  const mixAmt = Math.max(0, Math.min(1, (cfg.gradeStrength || 0) / 100));
  if (mixAmt > 0 && cfg.colorGrade) {
    sCtx.save();
    sCtx.globalCompositeOperation = 'source-over';
    sCtx.globalAlpha = mixAmt * 0.78;
    sCtx.fillStyle = cfg.colorGrade;
    sCtx.fillRect(0, 0, 512, 512);

    sCtx.globalCompositeOperation = 'soft-light';
    sCtx.globalAlpha = mixAmt * 0.45;
    sCtx.fillStyle = cfg.colorGrade;
    sCtx.fillRect(0, 0, 512, 512);
    sCtx.restore();
  }

  const out = document.createElement('canvas');
  out.width = 512;
  out.height = 512;
  const oCtx = out.getContext('2d');
  oCtx.filter = `saturate(${cfg.saturation}%) contrast(${cfg.contrast}%) brightness(${cfg.brightness}%)`;
  oCtx.drawImage(stage1, 0, 0);
  return out;
}

function canvasToThreeTexture(canvas, repeatX = 1, repeatY = 1) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.encoding = THREE.sRGBEncoding;
  tex.needsUpdate = true;
  return tex;
}

function restoreMaterialDefault(mat) {
  if (!mat) return;
  if (mat.map && mat.map !== mat.userData.origMap && mat.userData.isStudioMap) {
    mat.map.dispose();
  }
  mat.map = mat.userData.origMap || null;
  if (mat.userData.origBumpMap !== undefined) mat.bumpMap = mat.userData.origBumpMap;
  if (mat.userData.origRoughnessMap !== undefined) mat.roughnessMap = mat.userData.origRoughnessMap;
  if (mat.userData.origColorHex !== undefined) mat.color.setHex(mat.userData.origColorHex);
  if (mat.userData.origRoughness !== undefined) mat.roughness = mat.userData.origRoughness;
  if (mat.userData.origMetalness !== undefined) mat.metalness = mat.userData.origMetalness;
  mat.userData.isStudioMap = false;
  mat.needsUpdate = true;
}

/**
 * Computes effective graded RGB color from a canvas center pixel so MeshBasicMaterial LEDs/bulbs & PointLights match 100%
 */
function sampleCanvasHex(canvas) {
  try {
    const d = canvas.getContext('2d').getImageData(256, 256, 1, 1).data;
    return `#${((1 << 24) + (d[0] << 16) + (d[1] << 8) + d[2]).toString(16).slice(1)}`;
  } catch (e) {
    return '#ffffff';
  }
}

/**
 * Draws an unblurred architectural closeup preview inside #ms-live-preview-canvas for EVERY part tab!
 */
function drawStudioPartPreview(part, primaryCanvas, secondaryCanvas = null) {
  const preview = document.getElementById('ms-live-preview-canvas');
  if (!preview) return;
  const ctx = preview.getContext('2d');
  const W = preview.width;
  const H = preview.height;

  ctx.clearRect(0, 0, W, H);
  const cfg = studioState[part] || getDefaultPartSettings(part);

  const titleMap = {
    steel: '⚙️ Steel Frame, Upright & Perforated Panel',
    wood: '🪵 Teak Wood Shelf Plank & Wall Shelf',
    walls: '🧱 Library Wall Paint & Architectural Trim',
    floor: '🪟 Floor Vitrified Tile Design & Grout',
    ceiling_slab: '🏛️ Ceiling Acoustic Base Slab',
    ceiling_beams: '🪵 Ceiling Coffered Beams Grid',
    ceiling_led: '💡 Ceiling Recessed LED Cove Strips',
    ceiling_bezels: '🔘 Ceiling Downlight Trim Bezels',
    ceiling_bulbs: '✨ Ceiling Downlight Bulbs & Room Illumination'
  };
  const titleEl = document.getElementById('ms-preview-part-title');
  const metEl = document.getElementById('ms-preview-metrics');
  if (titleEl) titleEl.textContent = titleMap[part] || 'Preview';
  if (metEl) metEl.textContent = `Sat ${cfg.saturation}% • Con ${cfg.contrast}% • Bri ${cfg.brightness}% • Tint ${cfg.gradeStrength}%`;

  const makePat = (c, scale = 0.55) => {
    if (!c) return '#64748b';
    const pat = ctx.createPattern(c, 'repeat');
    if (pat && pat.setTransform) {
      const m = new DOMMatrix();
      m.scaleSelf(scale, scale);
      pat.setTransform(m);
    }
    return pat || '#64748b';
  };

  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#172033');
  bg.addColorStop(1, '#0e1525');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  if (part === 'steel') {
    const steelPat = makePat(primaryCanvas, 0.45);
    ctx.fillStyle = steelPat;
    ctx.fillRect(70, 22, 430, 226);
    const sheen = ctx.createLinearGradient(70, 22, 500, 248);
    sheen.addColorStop(0, 'rgba(255,255,255,0.22)');
    sheen.addColorStop(0.5, 'rgba(255,255,255,0.02)');
    sheen.addColorStop(1, 'rgba(0,0,0,0.34)');
    ctx.fillStyle = sheen;
    ctx.fillRect(70, 22, 430, 226);
    ctx.fillStyle = steelPat;
    ctx.strokeStyle = 'rgba(255,255,255,0.28)';
    ctx.lineWidth = 2;
    [52, 128, 204].forEach(y => { ctx.fillRect(88, y, 394, 16); ctx.strokeRect(88, y, 394, 16); });
    [130, 280, 430].forEach(ux => {
      ctx.fillStyle = secondaryCanvas ? makePat(secondaryCanvas, 0.4) : '#141820';
      ctx.fillRect(ux, 22, 22, 226);
      for (let sy = 36; sy < 236; sy += 20) { ctx.fillStyle = '#07090e'; ctx.fillRect(ux + 7, sy, 8, 10); }
    });
    ctx.save(); ctx.beginPath(); ctx.roundRect(545, 34, 178, 202, 14); ctx.clip();
    ctx.fillStyle = steelPat; ctx.fillRect(545, 34, 178, 202); ctx.restore();
    ctx.strokeStyle = 'rgba(255,255,255,0.28)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.roundRect(545, 34, 178, 202, 14); ctx.stroke();
  } else if (part === 'wood') {
    const woodPat = makePat(primaryCanvas, 0.5);
    ctx.fillStyle = woodPat;
    ctx.fillRect(72, 24, 428, 30); ctx.fillRect(72, 24, 28, 224); ctx.fillRect(472, 24, 28, 224);
    ctx.fillRect(98, 118, 376, 22); ctx.fillRect(98, 204, 376, 22);
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.fillRect(98, 118, 376, 3); ctx.fillRect(98, 204, 376, 3);
    ['#1e3a8a', '#991b1b', '#065f46', '#92400e', '#4c1d95', '#0f766e'].forEach((bc, idx) => {
      ctx.fillStyle = bc; ctx.fillRect(126 + idx * 24, 58, 20, 60);
    });
    ctx.save(); ctx.beginPath(); ctx.roundRect(545, 34, 178, 202, 14); ctx.clip();
    ctx.fillStyle = woodPat; ctx.fillRect(545, 34, 178, 202); ctx.restore();
    ctx.strokeStyle = 'rgba(255,255,255,0.28)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.roundRect(545, 34, 178, 202, 14); ctx.stroke();
  } else if (part === 'walls') {
    const wallPat = makePat(primaryCanvas, 0.55);
    ctx.fillStyle = wallPat; ctx.fillRect(44, 22, 456, 202);
    ctx.save(); ctx.fillStyle = wallPat; ctx.fillRect(500, 22, 216, 202);
    ctx.fillStyle = 'rgba(0,0,0,0.16)'; ctx.fillRect(500, 22, 216, 202); ctx.restore();
    const wash = ctx.createRadialGradient(272, 22, 12, 272, 145, 220);
    wash.addColorStop(0, 'rgba(255, 250, 232, 0.34)'); wash.addColorStop(1, 'transparent');
    ctx.fillStyle = wash; ctx.fillRect(44, 22, 456, 202);
    ctx.fillStyle = '#0a0e17'; ctx.fillRect(44, 224, 672, 26);
  } else if (part === 'floor') {
    // Crisp closeup tiled perspective view directly using live Floor Canvas!
    const tilePat = makePat(primaryCanvas, 0.45);
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(44, 22, 672, 226, 14);
    ctx.clip();
    ctx.fillStyle = tilePat;
    ctx.fillRect(44, 22, 672, 226);
    const floorSheen = ctx.createRadialGradient(260, 120, 20, 380, 135, 340);
    floorSheen.addColorStop(0, 'rgba(255, 250, 235, 0.20)');
    floorSheen.addColorStop(1, 'rgba(0, 0, 0, 0.25)');
    ctx.fillStyle = floorSheen;
    ctx.fillRect(44, 22, 672, 226);
    ctx.restore();
    ctx.strokeStyle = 'rgba(255,255,255,0.22)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.roundRect(44, 22, 672, 226, 14); ctx.stroke();
  } else {
    // Ceiling Coffer Preview (highlights whichever of the 5 ceiling parts is active!)
    const slabMat = state.materialTargets.ceilingSlab;
    const beamMat = state.materialTargets.ceilingBeams;
    const ledMat = state.materialTargets.ceilingLed;
    const bezelMat = state.materialTargets.ceilingBezels;
    const bulbMat = state.materialTargets.ceilingBulbs;

    const slabPat = part === 'ceiling_slab'
      ? makePat(primaryCanvas, 0.5)
      : `#${new THREE.Color((slabMat && slabMat.color) || 0x181c26).getHexString()}`;
    const beamPat = part === 'ceiling_beams'
      ? makePat(primaryCanvas, 0.5)
      : `#${new THREE.Color((beamMat && beamMat.color) || 0x2b1e16).getHexString()}`;
    const ledColor = part === 'ceiling_led' ? sampleCanvasHex(primaryCanvas) : `#${new THREE.Color((ledMat && ledMat.color) || 0xfffaed).getHexString()}`;
    const bezelPat = part === 'ceiling_bezels'
      ? makePat(primaryCanvas, 0.4)
      : `#${new THREE.Color((bezelMat && bezelMat.color) || 0x334155).getHexString()}`;
    const bulbColor = part === 'ceiling_bulbs' ? sampleCanvasHex(primaryCanvas) : `#${new THREE.Color((bulbMat && bulbMat.color) || 0xfff6dd).getHexString()}`;

    // Slab background
    ctx.fillStyle = slabPat;
    ctx.fillRect(44, 20, 672, 230);

    // Cove LED strips
    ctx.save();
    ctx.shadowColor = ledColor;
    ctx.shadowBlur = part === 'ceiling_led' ? 22 : 10;
    ctx.strokeStyle = ledColor;
    ctx.lineWidth = part === 'ceiling_led' ? 9 : 6;
    ctx.strokeRect(112, 54, 536, 162);
    ctx.restore();

    // Raised timber coffer beams around perimeter
    ctx.fillStyle = beamPat;
    ctx.fillRect(44, 20, 672, 24);
    ctx.fillRect(44, 226, 672, 24);
    ctx.fillRect(44, 20, 28, 230);
    ctx.fillRect(688, 20, 28, 230);
    ctx.strokeStyle = part === 'ceiling_beams' ? '#fbbf24' : 'rgba(255,255,255,0.16)';
    ctx.lineWidth = part === 'ceiling_beams' ? 2 : 1;
    ctx.strokeRect(72, 44, 616, 182);

    // 3 Downlight fixtures (Bezel ring + Glowing Lens Bulb)
    [230, 380, 530].forEach(lx => {
      const glow = ctx.createRadialGradient(lx, 135, 8, lx, 135, part === 'ceiling_bulbs' ? 68 : 44);
      glow.addColorStop(0, bulbColor);
      glow.addColorStop(0.5, `${bulbColor}88`);
      glow.addColorStop(1, 'transparent');
      ctx.fillStyle = glow;
      ctx.beginPath(); ctx.arc(lx, 135, 68, 0, Math.PI * 2); ctx.fill();

      // Bezel trim ring
      ctx.fillStyle = bezelPat;
      ctx.beginPath(); ctx.arc(lx, 135, part === 'ceiling_bezels' ? 40 : 32, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      ctx.lineWidth = 2;
      ctx.stroke();

      // Inner lens bulb
      ctx.fillStyle = bulbColor;
      ctx.beginPath(); ctx.arc(lx, 135, 21, 0, Math.PI * 2); ctx.fill();
    });
  }
}

function getBaseCanvasForPart(part, customImg = null) {
  const cfg = studioState[part] || getDefaultPartSettings(part);
  const presetObj = (MATERIAL_PRESETS[part] || []).find(p => p.id === cfg.preset) || MATERIAL_PRESETS[part][0];

  if (part === 'floor') {
    const design = buildFloorStudioDesign(cfg.preset, customImg);
    const outCanvas = buildGradedCanvas(design.canvas, 'tile', presetObj.hex, cfg);
    return { canvas: outCanvas, bumpMap: design.bumpMap, roughness: design.roughness, metalness: design.metalness };
  }
  if (part === 'wood') {
    const woodMat = state.materialTargets.wood && state.materialTargets.wood[0];
    const origImg = (woodMat && woodMat.userData.origMap && woodMat.userData.origMap.image) ? woodMat.userData.origMap.image : null;
    const baseImg = customImg || (cfg.preset === 'default' ? origImg : null);
    return { canvas: buildGradedCanvas(baseImg, presetObj.pattern || 'grain', presetObj.hex || '#b67942', cfg) };
  }
  const matRefMap = {
    steel: state.materialTargets.steel && state.materialTargets.steel[0],
    walls: state.materialTargets.walls && state.materialTargets.walls[0],
    ceiling_slab: state.materialTargets.ceilingSlab,
    ceiling_beams: state.materialTargets.ceilingBeams,
    ceiling_led: state.materialTargets.ceilingLed,
    ceiling_bezels: state.materialTargets.ceilingBezels,
    ceiling_bulbs: state.materialTargets.ceilingBulbs
  };
  const m = matRefMap[part];
  const fallbackHex = presetObj.hex || '#889190';
  const defaultHex = (m && m.userData.origColorHex !== undefined)
    ? `#${new THREE.Color(m.userData.origColorHex).getHexString()}`
    : fallbackHex;
  const baseHex = presetObj.id === 'default' ? defaultHex : (presetObj.hex || defaultHex);
  return { canvas: buildGradedCanvas(customImg, presetObj.pattern || 'plaster', baseHex, cfg) };
}

function applyMaterialStudioPart(part) {
  const cfg = studioState[part];
  if (!cfg) return;
  const presetObj = (MATERIAL_PRESETS[part] || []).find(p => p.id === cfg.preset) || MATERIAL_PRESETS[part][0];

  const applyWithImage = (customImg) => {
    const res = getBaseCanvasForPart(part, customImg);
    const primaryCanvas = res.canvas;
    let secondaryCanvas = null;

    if (part === 'steel') {
      (state.materialTargets.steel || []).forEach(mat => {
        if (!mat) return;
        if (isPartDefault(cfg)) { restoreMaterialDefault(mat); return; }
        const isSlot = Boolean(mat.userData.isDarkSlot);
        let texCanvas = primaryCanvas;
        if (isSlot) {
          secondaryCanvas = buildGradedCanvas(customImg, 'powder', '#1a1e26', { ...cfg, gradeStrength: Math.round(cfg.gradeStrength * 0.5) });
          texCanvas = secondaryCanvas;
        }
        if (mat.map && mat.map !== mat.userData.origMap && mat.userData.isStudioMap) mat.map.dispose();
        mat.map = canvasToThreeTexture(texCanvas);
        mat.color.setHex(0xffffff);
        mat.roughness = presetObj.roughness ?? mat.userData.origRoughness ?? 0.42;
        mat.metalness = presetObj.metalness ?? mat.userData.origMetalness ?? 0.35;
        mat.userData.isStudioMap = true;
        mat.needsUpdate = true;
      });
    } else if (part === 'wood') {
      (state.materialTargets.wood || []).forEach(mat => {
        if (!mat) return;
        if (isPartDefault(cfg)) { restoreMaterialDefault(mat); return; }
        if (mat.map && mat.map !== mat.userData.origMap && mat.userData.isStudioMap) mat.map.dispose();
        mat.map = canvasToThreeTexture(primaryCanvas);
        mat.color.setHex(0xffffff);
        mat.roughness = presetObj.roughness ?? mat.userData.origRoughness ?? 0.25;
        mat.metalness = presetObj.metalness ?? mat.userData.origMetalness ?? 0.1;
        mat.userData.isStudioMap = true;
        mat.needsUpdate = true;
      });
    } else if (part === 'walls') {
      const wallList = [...(state.materialTargets.walls || [])];
      if (state.materialTargets.doorWallMat) wallList.push(state.materialTargets.doorWallMat);
      wallList.forEach(mat => {
        if (!mat) return;
        if (isPartDefault(cfg)) { restoreMaterialDefault(mat); return; }
        if (mat.map && mat.map !== mat.userData.origMap && mat.userData.isStudioMap) mat.map.dispose();
        mat.map = canvasToThreeTexture(primaryCanvas);
        mat.color.setHex(0xffffff);
        mat.roughness = presetObj.roughness ?? mat.userData.origRoughness ?? 0.86;
        mat.metalness = presetObj.metalness ?? mat.userData.origMetalness ?? 0.02;
        mat.userData.isStudioMap = true;
        mat.needsUpdate = true;
      });
    } else if (part === 'floor') {
      const mat = state.materialTargets.floorMat;
      if (mat) {
        if (isPartDefault(cfg)) {
          restoreMaterialDefault(mat);
        } else {
          if (mat.map && mat.map !== mat.userData.origMap && mat.userData.isStudioMap) mat.map.dispose();
          mat.map = canvasToThreeTexture(primaryCanvas, 6, 7);
          mat.bumpMap = res.bumpMap || null;
          mat.bumpScale = res.bumpMap ? 0.015 : 0;
          mat.roughness = res.roughness ?? 0.24;
          mat.metalness = res.metalness ?? 0.26;
          mat.color.setHex(0xffffff);
          mat.userData.isStudioMap = true;
          mat.needsUpdate = true;
        }
      }
    } else if (part === 'ceiling_slab') {
      const mat = state.materialTargets.ceilingSlab;
      if (mat) {
        if (isPartDefault(cfg)) restoreMaterialDefault(mat);
        else {
          if (mat.map && mat.map !== mat.userData.origMap && mat.userData.isStudioMap) mat.map.dispose();
          mat.map = canvasToThreeTexture(primaryCanvas, 2, 2);
          mat.color.setHex(0xffffff);
          mat.roughness = presetObj.roughness ?? 0.88;
          mat.userData.isStudioMap = true;
          mat.needsUpdate = true;
        }
      }
    } else if (part === 'ceiling_beams') {
      const mat = state.materialTargets.ceilingBeams;
      if (mat) {
        if (isPartDefault(cfg)) restoreMaterialDefault(mat);
        else {
          if (mat.map && mat.map !== mat.userData.origMap && mat.userData.isStudioMap) mat.map.dispose();
          mat.map = canvasToThreeTexture(primaryCanvas, 3, 3);
          mat.color.setHex(0xffffff);
          mat.roughness = presetObj.roughness ?? 0.35;
          mat.userData.isStudioMap = true;
          mat.needsUpdate = true;
        }
      }
    } else if (part === 'ceiling_bezels') {
      const mat = state.materialTargets.ceilingBezels;
      if (mat) {
        if (isPartDefault(cfg)) restoreMaterialDefault(mat);
        else {
          if (mat.map && mat.map !== mat.userData.origMap && mat.userData.isStudioMap) mat.map.dispose();
          mat.map = canvasToThreeTexture(primaryCanvas);
          mat.color.setHex(0xffffff);
          mat.roughness = presetObj.roughness ?? 0.3;
          mat.metalness = presetObj.metalness ?? 0.7;
          mat.userData.isStudioMap = true;
          mat.needsUpdate = true;
        }
      }
    } else if (part === 'ceiling_led') {
      const mat = state.materialTargets.ceilingLed;
      if (mat) {
        if (isPartDefault(cfg)) restoreMaterialDefault(mat);
        else {
          mat.map = customImg ? canvasToThreeTexture(primaryCanvas) : null;
          mat.color.set(customImg ? '#ffffff' : sampleCanvasHex(primaryCanvas));
          mat.userData.isStudioMap = true;
          mat.needsUpdate = true;
        }
      }
    } else if (part === 'ceiling_bulbs') {
      const mat = state.materialTargets.ceilingBulbs;
      if (mat) {
        if (isPartDefault(cfg)) {
          restoreMaterialDefault(mat);
          (aisleLights || []).forEach(pl => {
            if (pl.userData.origColorHex !== undefined) pl.color.setHex(pl.userData.origColorHex);
            if (pl.userData.origIntensity !== undefined) pl.intensity = pl.userData.origIntensity;
          });
        } else {
          const sampledHex = sampleCanvasHex(primaryCanvas);
          mat.map = customImg ? canvasToThreeTexture(primaryCanvas) : null;
          mat.color.set(customImg ? '#ffffff' : sampledHex);
          mat.userData.isStudioMap = true;
          mat.needsUpdate = true;
          const intensityScale = Math.max(0.35, Math.min(1.8, (cfg.brightness || 100) / 100));
          (aisleLights || []).forEach(pl => {
            pl.color.set(presetObj.id !== 'default' && cfg.gradeStrength === 0 && presetObj.lightHex ? presetObj.lightHex : sampledHex);
            if (pl.userData.origIntensity !== undefined) pl.intensity = pl.userData.origIntensity * intensityScale;
          });
        }
      }
    }

    if (activeStudioPart === part) {
      drawStudioPartPreview(part, primaryCanvas, secondaryCanvas);
    }
  };

  if (cfg.customDataUrl) {
    const img = new Image();
    img.onload = () => applyWithImage(img);
    img.src = cfg.customDataUrl;
  } else {
    applyWithImage(null);
  }
}
window.applyMaterialStudioPart = applyMaterialStudioPart;

function applyAllMaterialStudio() {
  ALL_STUDIO_PARTS.forEach(part => {
    if (!isPartDefault(studioState[part])) {
      applyMaterialStudioPart(part);
    }
  });
}
window.applyAllMaterialStudio = applyAllMaterialStudio;

function refreshStudioPreviewOnly() {
  const cfg = studioState[activeStudioPart];
  if (!cfg) return;
  if (cfg.customDataUrl) {
    const img = new Image();
    img.onload = () => drawStudioPartPreview(activeStudioPart, getBaseCanvasForPart(activeStudioPart, img).canvas, null);
    img.src = cfg.customDataUrl;
  } else {
    const res = getBaseCanvasForPart(activeStudioPart, null);
    let sec = null;
    if (activeStudioPart === 'steel') {
      sec = buildGradedCanvas(null, 'powder', '#1a1e26', { ...cfg, gradeStrength: Math.round(cfg.gradeStrength * 0.5) });
    }
    drawStudioPartPreview(activeStudioPart, res.canvas, sec);
  }
}

function renderMaterialPresets() {
  const grid = document.getElementById('ms-presets-grid');
  if (!grid) return;
  const cfg = studioState[activeStudioPart];
  const presets = MATERIAL_PRESETS[activeStudioPart] || [];

  grid.innerHTML = presets.map(p => `
    <button type="button" class="ms-preset-chip ${cfg.preset === p.id && !cfg.customDataUrl ? 'active' : ''}" data-preset="${p.id}">
      <span class="ms-swatch" style="background: ${p.swatch};"></span>
      <span>${p.label}</span>
    </button>
  `).join('');

  grid.querySelectorAll('.ms-preset-chip').forEach(btn => {
    btn.addEventListener('click', () => {
      sfx.playClick();
      studioState[activeStudioPart].preset = btn.dataset.preset;
      studioState[activeStudioPart].customDataUrl = null;
      syncMaterialStudioControlsUI();
      saveStudioState();
      applyMaterialStudioPart(activeStudioPart);
    });
  });
}

function syncMaterialStudioControlsUI() {
  const cfg = studioState[activeStudioPart];
  if (!cfg) return;
  const satEl = document.getElementById('ms-saturation');
  const conEl = document.getElementById('ms-contrast');
  const briEl = document.getElementById('ms-brightness');
  const colEl = document.getElementById('ms-color-grade');
  const strEl = document.getElementById('ms-grade-strength');

  if (satEl) satEl.value = cfg.saturation;
  if (conEl) conEl.value = cfg.contrast;
  if (briEl) briEl.value = cfg.brightness;
  if (colEl) colEl.value = cfg.colorGrade || DEFAULT_PART_COLORS[activeStudioPart] || '#3b82f6';
  if (strEl) strEl.value = cfg.gradeStrength;

  const setText = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  setText('ms-val-saturation', `${cfg.saturation}%`);
  setText('ms-val-contrast', `${cfg.contrast}%`);
  setText('ms-val-brightness', `${cfg.brightness}%`);
  setText('ms-val-strength', `${cfg.gradeStrength}%`);
  setText('ms-grade-hex', cfg.colorGrade || '#ffffff');

  const previewBar = document.getElementById('ms-custom-preview-bar');
  const thumb = document.getElementById('ms-custom-thumb');
  if (previewBar && thumb) {
    if (cfg.customDataUrl) {
      thumb.src = cfg.customDataUrl;
      previewBar.style.display = 'flex';
    } else {
      previewBar.style.display = 'none';
    }
  }
  renderMaterialPresets();
  refreshStudioPreviewOnly();
}

function openMaterialStudioModal() {
  const modal = document.getElementById('material-studio-modal');
  if (!modal) return;
  modal.style.display = 'flex';
  syncMaterialStudioControlsUI();
  if (window.lucide && window.lucide.createIcons) lucide.createIcons();
}

(function bindMaterialStudioControls() {
  const modal = document.getElementById('material-studio-modal');
  const closeBtn = document.getElementById('close-material-modal-btn');
  const doneBtn = document.getElementById('ms-done-btn');
  if (closeBtn) closeBtn.addEventListener('click', () => { if (modal) modal.style.display = 'none'; });
  if (doneBtn) doneBtn.addEventListener('click', () => { sfx.playSuccess(); if (modal) modal.style.display = 'none'; });

  document.querySelectorAll('.ms-part-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      sfx.playClick();
      document.querySelectorAll('.ms-part-tab').forEach(tEl => tEl.classList.remove('active'));
      tab.classList.add('active');
      activeStudioPart = tab.dataset.msPart || 'steel';
      syncMaterialStudioControlsUI();
    });
  });

  const bindRange = (id, field, suffix, valId) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('input', (e) => {
      const v = parseInt(e.target.value, 10);
      studioState[activeStudioPart][field] = v;
      if (field === 'saturation' && studioState[activeStudioPart].gradeStrength === 0 && ['steel', 'walls', 'floor', 'ceiling_slab', 'ceiling_bezels'].includes(activeStudioPart) && v !== 100) {
        studioState[activeStudioPart].gradeStrength = 40;
        const sEl = document.getElementById('ms-grade-strength');
        const sVal = document.getElementById('ms-val-strength');
        if (sEl) sEl.value = 40;
        if (sVal) sVal.textContent = '40%';
      }
      const badge = document.getElementById(valId);
      if (badge) badge.textContent = `${v}${suffix}`;
      saveStudioState();
      applyMaterialStudioPart(activeStudioPart);
    });
  };
  bindRange('ms-saturation', 'saturation', '%', 'ms-val-saturation');
  bindRange('ms-contrast', 'contrast', '%', 'ms-val-contrast');
  bindRange('ms-brightness', 'brightness', '%', 'ms-val-brightness');
  bindRange('ms-grade-strength', 'gradeStrength', '%', 'ms-val-strength');

  const colorInp = document.getElementById('ms-color-grade');
  if (colorInp) {
    colorInp.addEventListener('input', (e) => {
      studioState[activeStudioPart].colorGrade = e.target.value;
      if (studioState[activeStudioPart].gradeStrength < 50) {
        studioState[activeStudioPart].gradeStrength = 60;
        const strEl = document.getElementById('ms-grade-strength');
        const strVal = document.getElementById('ms-val-strength');
        if (strEl) strEl.value = 60;
        if (strVal) strVal.textContent = '60%';
      }
      const hex = document.getElementById('ms-grade-hex');
      if (hex) hex.textContent = e.target.value;
      saveStudioState();
      applyMaterialStudioPart(activeStudioPart);
    });
  }

  const uploadInp = document.getElementById('ms-texture-file');
  if (uploadInp) {
    uploadInp.addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (ev) => {
        const img = new Image();
        img.onload = () => {
          const c = document.createElement('canvas');
          c.width = 512;
          c.height = 512;
          c.getContext('2d').drawImage(img, 0, 0, 512, 512);
          studioState[activeStudioPart].customDataUrl = c.toDataURL('image/jpeg', 0.86);
          studioState[activeStudioPart].preset = 'custom';
          syncMaterialStudioControlsUI();
          saveStudioState();
          applyMaterialStudioPart(activeStudioPart);
          sfx.playSuccess();
        };
        img.src = ev.target.result;
      };
      reader.readAsDataURL(file);
      uploadInp.value = '';
    });
  }

  const clearCustomBtn = document.getElementById('ms-clear-custom-tex');
  if (clearCustomBtn) {
    clearCustomBtn.addEventListener('click', () => {
      sfx.playClick();
      studioState[activeStudioPart].customDataUrl = null;
      studioState[activeStudioPart].preset = 'default';
      syncMaterialStudioControlsUI();
      saveStudioState();
      applyMaterialStudioPart(activeStudioPart);
    });
  }

  const resetPartBtn = document.getElementById('ms-reset-part-btn');
  if (resetPartBtn) {
    resetPartBtn.addEventListener('click', () => {
      sfx.playClick();
      studioState[activeStudioPart] = getDefaultPartSettings(activeStudioPart);
      syncMaterialStudioControlsUI();
      saveStudioState();
      applyMaterialStudioPart(activeStudioPart);
    });
  }

  const resetAllBtn = document.getElementById('ms-reset-all-btn');
  if (resetAllBtn) {
    resetAllBtn.addEventListener('click', () => {
      sfx.playSuccess();
      ALL_STUDIO_PARTS.forEach(p => { studioState[p] = getDefaultPartSettings(p); });
      syncMaterialStudioControlsUI();
      saveStudioState();
      ALL_STUDIO_PARTS.forEach(p => applyMaterialStudioPart(p));
    });
  }
})();

// ==========================================================================
// Plan B: Koha ILS Integration, Dataset Matcher, Notifications & Live Sync
// ==========================================================================
(function initKohaIntegration() {
  let kohaConfig = { enabled: false, authMode: 'oauth2', showCardNumberPublic: true };
  let lastBooksHash = '';
  let lastPendingCount = 0;

  function buildCategoryOptionsHtml() {
    const known = new Set();
    const opts = [];
    (state.categories || []).forEach(cat => {
      known.add(cat.id);
      opts.push(`<option value="${cat.id}">${getCategoryDisplayName(cat.id, false)}</option>`);
    });
    Object.keys(EXTRA_CATEGORY_NAMES || {}).forEach(eid => {
      if (!known.has(eid)) opts.push(`<option value="${eid}">${getCategoryDisplayName(eid, false)}</option>`);
    });
    return opts.join('');
  }

  function updateAuthFieldVisibility() {
    const modeEl = document.getElementById('koha-auth-mode');
    const oauthEl = document.getElementById('koha-oauth-fields');
    const basicEl = document.getElementById('koha-basic-fields');
    const urlEl = document.getElementById('koha-url');
    if (!modeEl) return;
    const mode = modeEl.value;
    if (oauthEl) oauthEl.style.display = mode === 'oauth2' ? 'grid' : 'none';
    if (basicEl) basicEl.style.display = mode === 'basic' ? 'grid' : 'none';
    if (urlEl) urlEl.disabled = mode === 'mock';
  }

  function readFormConfig() {
    return {
      enabled: Boolean(document.getElementById('koha-enabled')?.checked),
      authMode: document.getElementById('koha-auth-mode')?.value || 'oauth2',
      kohaUrl: (document.getElementById('koha-url')?.value || '').trim(),
      clientId: (document.getElementById('koha-client-id')?.value || '').trim(),
      clientSecret: document.getElementById('koha-client-secret')?.value || '',
      username: (document.getElementById('koha-username')?.value || '').trim(),
      password: document.getElementById('koha-password')?.value || '',
      pollIntervalSec: parseInt(document.getElementById('koha-poll-sec')?.value, 10) || 30,
      showCardNumberPublic: Boolean(document.getElementById('koha-show-card-public')?.checked)
    };
  }

  function writeFormConfig(cfg) {
    kohaConfig = cfg || kohaConfig;
    state.kohaShowCardPublic = kohaConfig.showCardNumberPublic !== false;
    if (document.getElementById('koha-enabled')) document.getElementById('koha-enabled').checked = Boolean(cfg.enabled);
    if (document.getElementById('koha-auth-mode')) document.getElementById('koha-auth-mode').value = cfg.authMode || 'oauth2';
    if (document.getElementById('koha-url')) document.getElementById('koha-url').value = cfg.kohaUrl || 'http://localhost:8080';
    if (document.getElementById('koha-client-id')) document.getElementById('koha-client-id').value = cfg.clientId || '';
    if (document.getElementById('koha-client-secret')) document.getElementById('koha-client-secret').value = cfg.clientSecret || '';
    if (document.getElementById('koha-username')) document.getElementById('koha-username').value = cfg.username || '';
    if (document.getElementById('koha-password')) document.getElementById('koha-password').value = cfg.password || '';
    if (document.getElementById('koha-poll-sec')) document.getElementById('koha-poll-sec').value = cfg.pollIntervalSec || 30;
    if (document.getElementById('koha-show-card-public')) document.getElementById('koha-show-card-public').checked = cfg.showCardNumberPublic !== false;
    const tagEl = document.getElementById('drawer-koha-status-tag');
    if (tagEl) tagEl.textContent = cfg.enabled ? (cfg.authMode === 'mock' ? 'Simulator ON' : 'Live ON') : 'Plan B';
    const qBtn = document.getElementById('koha-quick-toggle');
    const qDot = document.getElementById('koha-quick-dot');
    const qLbl = document.getElementById('koha-quick-label');
    if (qBtn && qDot && qLbl) {
      const isOn = Boolean(cfg.enabled);
      qDot.style.background = isOn ? '#10b981' : '#64748b';
      qLbl.textContent = isOn ? 'Koha ON' : 'Koha OFF';
      qBtn.style.borderColor = isOn ? 'rgba(16, 185, 129, 0.5)' : 'rgba(255,255,255,0.14)';
      qBtn.style.color = isOn ? '#6ee7b7' : '#cbd5e1';
      qBtn.style.background = isOn ? 'rgba(16, 185, 129, 0.14)' : 'rgba(255,255,255,0.06)';
    }
    updateAuthFieldVisibility();
  }

  async function refreshBooksAndLayoutFromServer() {
    try {
      const [booksRes, layoutRes] = await Promise.all([fetch('/api/books'), fetch('/api/layout')]);
      if (layoutRes.ok) {
        const layout = await layoutRes.json();
        if (Array.isArray(layout.categories)) {
          state.categories = layout.categories;
          renderCategoryPills();
          populateCategorySelect();
          populateDrawerCategories();
        }
      }
      if (booksRes.ok) {
        const nextBooks = await booksRes.json();
        const hash = JSON.stringify(nextBooks.map(b => `${b.id}:${b.category}:${b.checkedOut ? 1 : 0}:${b.borrowerCardNumber || ''}`));
        if (hash !== lastBooksHash) {
          lastBooksHash = hash;
          state.books = nextBooks;
          rebuildAll3DBooks();
          renderManageBooksTable();
        }
      }
    } catch (e) { /* ignored */ }
  }

  async function approvePendingBook(pendingId, categoryId) {
    try {
      const res = await fetch('/api/koha/approve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pendingId, categoryId })
      });
      if (res.ok) {
        sfx.playSuccess();
        await refreshBooksAndLayoutFromServer();
        await refreshKohaStatusAndPending(false);
        if (categoryId) navigateToCategory(categoryId);
      }
    } catch (e) { /* ignored */ }
  }

  async function dismissPendingBook(pendingId) {
    try {
      await fetch('/api/koha/dismiss', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pendingId })
      });
      await refreshKohaStatusAndPending(false);
    } catch (e) { /* ignored */ }
  }

  function renderPendingItems(pendingList, containerEl, compact = false) {
    if (!containerEl) return;
    if (!pendingList || pendingList.length === 0) {
      containerEl.innerHTML = compact ? '<div style="color:#94a3b8;font-size:0.8rem;">പുതിയ നോട്ടിഫിക്കേഷനുകൾ ഇല്ല.</div>' : 'പുതിയ ബുക്കുകൾ ഒന്നുമില്ല.';
      return;
    }
    const catOpts = buildCategoryOptionsHtml();
    containerEl.innerHTML = pendingList.map(p => `
      <div style="padding: 10px; border-radius: 8px; background: rgba(30, 41, 59, 0.75); border: 1px solid rgba(255,255,255,0.1); display: flex; flex-direction: column; gap: 6px;">
        <div style="display: flex; justify-content: space-between; gap: 8px;">
          <div>
            <div style="font-weight: 700; color: #f8fafc; font-size: 0.84rem;">${p.title}</div>
            <div style="font-size: 0.76rem; color: #cbd5e1;">${p.author} • <code>${p.barcode || 'No Barcode'}</code></div>
          </div>
          ${p.checkedOut ? '<span style="font-size:0.7rem;color:#fca5a5;">Issued</span>' : ''}
        </div>
        <div style="display: flex; gap: 6px; align-items: center;">
          <select class="koha-pending-cat-sel" data-pid="${p.pendingId}" style="flex: 1; font-size: 0.76rem; padding: 4px 6px; background: #0f172a; color: #f1f5f9; border: 1px solid rgba(255,255,255,0.2); border-radius: 6px;">
            ${catOpts}
          </select>
          <button type="button" class="btn primary small-btn koha-approve-btn" data-pid="${p.pendingId}" style="padding: 4px 10px; font-size: 0.75rem;">Add</button>
          <button type="button" class="btn secondary small-btn koha-dismiss-btn" data-pid="${p.pendingId}" style="padding: 4px 8px; font-size: 0.75rem; color: #fca5a5;">✕</button>
        </div>
      </div>
    `).join('');

    containerEl.querySelectorAll('.koha-approve-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const pid = btn.dataset.pid;
        const sel = containerEl.querySelector(`.koha-pending-cat-sel[data-pid="${pid}"]`);
        approvePendingBook(pid, sel ? sel.value : 'novels');
      });
    });
    containerEl.querySelectorAll('.koha-dismiss-btn').forEach(btn => {
      btn.addEventListener('click', () => dismissPendingBook(btn.dataset.pid));
    });
  }

  async function refreshStagedSummary() {
    try {
      const res = await fetch('/api/koha/staged');
      if (!res.ok) return;
      const st = await res.json();
      const infoEl = document.getElementById('koha-staged-info');
      const vBtn = document.getElementById('koha-verify-staged-btn');
      if (infoEl) {
        if (st.count > 0) {
          infoEl.textContent = `📦 Staged Dataset: ${st.count} books (${st.categoriesCount} categories) — Koha Verify ആകുന്നതുവരെ ഷെൽഫിൽ വരില്ല`;
        } else {
          infoEl.textContent = '📦 Staged Dataset: 0 books';
        }
      }
      if (vBtn) vBtn.disabled = !st.count;
    } catch (e) { /* ignored */ }
  }

  let _cachedNotifPending = [];
  let _cachedNotifOverdue = [];

  function renderOverdueItems(overdueList, containerEl, limit = 20) {
    if (!containerEl) return;
    if (!overdueList || overdueList.length === 0) {
      containerEl.innerHTML = '';
      return;
    }
    const showCard = state.kohaShowCardPublic !== false || document.body.classList.contains('admin-mode');
    const slice = overdueList.slice(0, limit);
    const remaining = Math.max(0, overdueList.length - limit);
    containerEl.innerHTML = `
      <div style="font-size:0.78rem; font-weight:700; color:#dc2626; margin-bottom:6px;">
        ⏰ റിന്യൂ / തിരികെ നൽകേണ്ട സമയം കഴിഞ്ഞവ (${overdueList.length})
      </div>
      ${slice.map(o => `
        <div class="koha-overdue-card">
          <div style="display:flex; justify-content:space-between; gap:6px; align-items:center;">
            <strong style="font-size:0.82rem; color:var(--ed-ink);">${o.title}</strong>
            <span class="koha-overdue-badge">${o.daysOverdue}d overdue</span>
          </div>
          <div style="font-size:0.74rem; color:var(--ed-muted); margin-top:3px;">
            Barcode: <code>${o.barcode}</code> • Due: <strong style="color:var(--ed-ochre);">${o.dueDate}</strong>
          </div>
          <div style="font-size:0.75rem; color:var(--ed-ink); margin-top:3px;">
            👤 ${o.borrowerName}${showCard ? ` • 🪪 Card: <b>${o.borrowerCardNumber}</b>` : ''}
          </div>
        </div>
      `).join('')}
      ${remaining > 0 ? `
        <div style="display:flex; gap:6px; margin-top:6px;">
          <button type="button" class="koha-overdue-more-btn" style="flex:1; padding:7px 10px; border-radius:8px; border:1px solid rgba(220,38,38,0.35); background:rgba(220,38,38,0.12); color:#dc2626; font-size:0.75rem; font-weight:700; cursor:pointer;">
            See More (+${Math.min(20, remaining)} of ${remaining})
          </button>
          <button type="button" class="koha-overdue-all-btn" style="padding:7px 10px; border-radius:8px; border:1px solid var(--ed-border); background:var(--ed-card); color:var(--ed-ink); font-size:0.75rem; font-weight:600; cursor:pointer;">
            Show All (${overdueList.length})
          </button>
        </div>
      ` : ''}
    `;

    const moreBtn = containerEl.querySelector('.koha-overdue-more-btn');
    if (moreBtn) {
      moreBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        renderOverdueItems(overdueList, containerEl, limit + 20);
      });
    }
    const allBtn = containerEl.querySelector('.koha-overdue-all-btn');
    if (allBtn) {
      allBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        renderOverdueItems(overdueList, containerEl, overdueList.length);
      });
    }
  }

  function renderKohaNotifFiltered() {
    const searchEl = document.getElementById('koha-notif-search');
    const q = (searchEl ? searchEl.value : '').trim().toLowerCase();
    const matchFn = (item) => {
      if (!q) return true;
      const t = String(item.title || '').toLowerCase();
      const bc = String(item.barcode || '').toLowerCase();
      const bn = String(item.borrowerName || '').toLowerCase();
      const cn = String(item.borrowerCardNumber || '').toLowerCase();
      return t.includes(q) || bc.includes(q) || bn.includes(q) || cn.includes(q);
    };
    const filteredPending = _cachedNotifPending.filter(matchFn);
    const filteredOverdue = _cachedNotifOverdue.filter(matchFn);
    renderPendingItems(filteredPending, document.getElementById('koha-notif-items'), true);
    renderOverdueItems(filteredOverdue, document.getElementById('koha-notif-overdue-section'), q ? 50 : 12);
    if (q && filteredPending.length === 0 && filteredOverdue.length === 0) {
      const ov = document.getElementById('koha-notif-overdue-section');
      if (ov) ov.innerHTML = `<div style="padding:14px; text-align:center; font-size:0.8rem; color:var(--ed-muted);">"${q}" എന്നതിൽ ഫലങ്ങളൊന്നുമില്ല.</div>`;
    }
  }

  const kohaNotifSearchEl = document.getElementById('koha-notif-search');
  if (kohaNotifSearchEl) {
    kohaNotifSearchEl.addEventListener('input', () => renderKohaNotifFiltered());
  }

  async function refreshKohaStatusAndPending(autoShowPopup = true) {
    try {
      await refreshStagedSummary();
      const [statusRes, pendingRes, overdueRes] = await Promise.all([
        fetch('/api/koha/status'),
        fetch('/api/koha/pending'),
        fetch('/api/koha/overdue')
      ]);
      if (statusRes.ok) {
        const st = await statusRes.json();
        const stEl = document.getElementById('koha-status-text');
        if (stEl) {
          stEl.textContent = st.lastSyncAt ? `${st.message} (${st.lastSyncAt})` : st.message;
          stEl.style.color = st.ok ? '#34d399' : '#f87171';
        }
      }
      const pending = pendingRes.ok ? await pendingRes.json() : [];
      const overdue = overdueRes.ok ? await overdueRes.json() : [];
      _cachedNotifPending = Array.isArray(pending) ? pending : [];
      _cachedNotifOverdue = Array.isArray(overdue) ? overdue : [];
      const pCount = _cachedNotifPending.length;
      const oCount = _cachedNotifOverdue.length;
      const totalAlerts = pCount + oCount;

      const badge = document.getElementById('koha-notif-badge');
      const countEl = document.getElementById('koha-pending-count');
      const overdueCountEl = document.getElementById('koha-overdue-count');
      if (badge) {
        badge.textContent = String(totalAlerts);
        badge.style.display = totalAlerts > 0 ? 'inline-block' : 'none';
      }
      if (countEl) countEl.textContent = String(pCount);
      if (overdueCountEl) overdueCountEl.textContent = String(oCount);

      renderPendingItems(_cachedNotifPending, document.getElementById('koha-pending-list'), false);
      renderOverdueItems(_cachedNotifOverdue, document.getElementById('koha-overdue-list'), 50);
      renderKohaNotifFiltered();

      if (autoShowPopup && pCount > lastPendingCount && pCount > 0) {
        const popup = document.getElementById('koha-notif-popup');
        if (popup) popup.style.display = 'block';
      }
      lastPendingCount = pCount;
    } catch (e) { /* ignored */ }
  }

  async function loadKohaConfig() {
    try {
      const res = await fetch('/api/koha/config');
      if (res.ok) {
        const cfg = await res.json();
        writeFormConfig(cfg);
      }
    } catch (e) { /* ignored */ }
    await refreshKohaStatusAndPending(false);
  }

  async function openKohaModal() {
    await loadKohaConfig();
    const modal = document.getElementById('koha-modal');
    if (modal) modal.style.display = 'flex';
    if (window.lucide && window.lucide.createIcons) lucide.createIcons();
  }

  const drawerKohaBtn = document.getElementById('drawer-koha-btn');
  if (drawerKohaBtn) {
    drawerKohaBtn.addEventListener('click', () => {
      if (typeof window.closeDrawer === 'function') window.closeDrawer();
      openKohaModal();
    });
  }

  const quickToggleBtn = document.getElementById('koha-quick-toggle');
  if (quickToggleBtn) {
    quickToggleBtn.addEventListener('click', async () => {
      sfx.playClick();
      const nextEnabled = !kohaConfig.enabled;
      const qLbl = document.getElementById('koha-quick-label');
      if (qLbl) qLbl.textContent = nextEnabled ? 'Connecting...' : 'Koha OFF';
      try {
        const res = await fetch('/api/koha/config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ enabled: nextEnabled })
        });
        if (res.ok) {
          const data = await res.json();
          writeFormConfig(data.config || { ...kohaConfig, enabled: nextEnabled });
        }
        if (nextEnabled) {
          await fetch('/api/koha/sync', { method: 'POST', body: '{}' });
          await refreshBooksAndLayoutFromServer();
          await refreshKohaStatusAndPending(true);
          sfx.playSuccess();
        }
      } catch (e) {
        writeFormConfig(kohaConfig);
      }
    });
  }

  const notifBtn = document.getElementById('koha-notif-btn');
  if (notifBtn) {
    notifBtn.addEventListener('click', () => {
      sfx.playClick();
      const popup = document.getElementById('koha-notif-popup');
      if (popup) {
        const willOpen = popup.style.display === 'none' || !popup.style.display;
        popup.style.display = willOpen ? 'block' : 'none';
        if (willOpen) {
          refreshKohaStatusAndPending(false);
        }
      }
    });
  }

  const closeNotifBtn = document.getElementById('close-koha-notif-btn');
  if (closeNotifBtn) {
    closeNotifBtn.addEventListener('click', () => {
      const popup = document.getElementById('koha-notif-popup');
      if (popup) popup.style.display = 'none';
    });
  }

  const closeKohaModalBtn = document.getElementById('close-koha-modal-btn');
  if (closeKohaModalBtn) {
    closeKohaModalBtn.addEventListener('click', () => {
      const modal = document.getElementById('koha-modal');
      if (modal) modal.style.display = 'none';
    });
  }

  const modeSel = document.getElementById('koha-auth-mode');
  if (modeSel) modeSel.addEventListener('change', updateAuthFieldVisibility);

  const saveCfgBtn = document.getElementById('koha-save-config-btn');
  if (saveCfgBtn) {
    saveCfgBtn.addEventListener('click', async () => {
      const cfg = readFormConfig();
      const res = await fetch('/api/koha/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cfg)
      });
      if (res.ok) {
        const data = await res.json();
        writeFormConfig(data.config || cfg);
        sfx.playSuccess();
        const stEl = document.getElementById('koha-status-text');
        if (stEl) {
          stEl.textContent = 'Configuration saved!';
          stEl.style.color = '#34d399';
        }
      }
    });
  }

  const testBtn = document.getElementById('koha-test-btn');
  if (testBtn) {
    testBtn.addEventListener('click', async () => {
      const cfg = readFormConfig();
      const stEl = document.getElementById('koha-status-text');
      if (stEl) { stEl.textContent = 'Testing Koha connection...'; stEl.style.color = '#38bdf8'; }
      const res = await fetch('/api/koha/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cfg)
      });
      const data = await res.json();
      if (stEl) {
        stEl.textContent = data.message || (data.ok ? 'Connected!' : 'Connection failed');
        stEl.style.color = data.ok ? '#34d399' : '#f87171';
      }
    });
  }

  const syncNowBtn = document.getElementById('koha-sync-now-btn');
  if (syncNowBtn) {
    syncNowBtn.addEventListener('click', async () => {
      const cfg = readFormConfig();
      await fetch('/api/koha/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cfg)
      });
      const res = await fetch('/api/koha/sync', { method: 'POST', body: '{}' });
      if (res.ok) sfx.playSuccess();
      await refreshBooksAndLayoutFromServer();
      await refreshKohaStatusAndPending(true);
    });
  }

  const dsFileInput = document.getElementById('koha-dataset-file');
  if (dsFileInput) {
    dsFileInput.addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (ev) => {
        const ta = document.getElementById('koha-dataset-input');
        if (ta) ta.value = ev.target.result;
      };
      reader.readAsText(file);
    });
  }

  async function runDatasetMatch(datasetText, stageOnly = false) {
    const cfg = readFormConfig();
    await fetch('/api/koha/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(cfg)
    });
    const resEl = document.getElementById('koha-match-result');
    const res = await fetch('/api/koha/match-dataset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dataset: datasetText, stageOnly })
    });
    const data = await res.json();
    if (data.ok) {
      sfx.playSuccess();
      if (stageOnly) {
        if (resEl) {
          resEl.style.color = '#38bdf8';
          resEl.textContent = `Staged ${data.stagedCount} books (Koha verify ആകുന്നതുവരെ ഷെൽഫിൽ വരില്ല)`;
        }
        await refreshStagedSummary();
      } else {
        if (resEl) {
          resEl.style.color = '#34d399';
          resEl.textContent = `Verified & Matched ${data.matchedCount}/${data.totalDatasetRows} (Added: ${data.addedCount}, Updated: ${data.updatedCount})`;
        }
        await refreshBooksAndLayoutFromServer();
        await refreshKohaStatusAndPending(true);
      }
    } else if (resEl) {
      resEl.textContent = `Error: ${data.error || 'Match failed'}`;
      resEl.style.color = '#f87171';
    }
  }

  const stageOnlyBtn = document.getElementById('koha-stage-only-btn');
  if (stageOnlyBtn) {
    stageOnlyBtn.addEventListener('click', () => {
      const dataset = document.getElementById('koha-dataset-input')?.value || '';
      runDatasetMatch(dataset, true);
    });
  }

  const verifyStagedBtn = document.getElementById('koha-verify-staged-btn');
  if (verifyStagedBtn) {
    verifyStagedBtn.addEventListener('click', () => {
      runDatasetMatch('', false);
    });
  }

  const matchBtn = document.getElementById('koha-match-btn');
  if (matchBtn) {
    matchBtn.addEventListener('click', () => {
      const dataset = document.getElementById('koha-dataset-input')?.value || '';
      runDatasetMatch(dataset, false);
    });
  }

  const mockAddBtn = document.getElementById('mock-add-btn');
  if (mockAddBtn) {
    mockAddBtn.addEventListener('click', async () => {
      const title = document.getElementById('mock-add-title')?.value.trim();
      const author = document.getElementById('mock-add-author')?.value.trim();
      const barcode = document.getElementById('mock-add-barcode')?.value.trim();
      if (!title || !barcode) return;
      await fetch('/api/koha/mock/add', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, author: author || 'Unknown', barcode })
      });
      sfx.playSuccess();
      await refreshBooksAndLayoutFromServer();
      await refreshKohaStatusAndPending(true);
    });
  }

  const mockCheckoutBtn = document.getElementById('mock-checkout-btn');
  if (mockCheckoutBtn) {
    mockCheckoutBtn.addEventListener('click', async () => {
      const barcode = document.getElementById('mock-co-barcode')?.value.trim();
      const patronName = document.getElementById('mock-co-name')?.value.trim();
      const cardNumber = document.getElementById('mock-co-card')?.value.trim();
      if (!barcode) return;
      const res = await fetch('/api/koha/mock/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ barcode, patronName, cardNumber })
      });
      if (res.ok) {
        sfx.playSuccess();
        await refreshBooksAndLayoutFromServer();
        await refreshKohaStatusAndPending(false);
      }
    });
  }

  const mockCheckinBtn = document.getElementById('mock-checkin-btn');
  if (mockCheckinBtn) {
    mockCheckinBtn.addEventListener('click', async () => {
      const barcode = document.getElementById('mock-co-barcode')?.value.trim();
      if (!barcode) return;
      const res = await fetch('/api/koha/mock/checkin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ barcode })
      });
      if (res.ok) {
        sfx.playSuccess();
        await refreshBooksAndLayoutFromServer();
        await refreshKohaStatusAndPending(false);
      }
    });
  }

  loadKohaConfig();
  setInterval(async () => {
    if (kohaConfig && kohaConfig.enabled) {
      await refreshBooksAndLayoutFromServer();
      await refreshKohaStatusAndPending(true);
    }
  }, 15000);
})();

// ==========================================================================
// Start application safely regardless of when script is parsed
function startApplication() {
  init();
  if (window.lucide && window.lucide.createIcons) {
    try { lucide.createIcons(); } catch (e) { /* ignored */ }
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', startApplication);
} else {
  // DOM is already ready (or script loaded defer/async) - execute immediately!
  startApplication();
}
