import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { Sky } from 'three/addons/objects/Sky.js';

// ---------------------------------------------------------------- basics
const $ = id => document.getElementById(id);
const V3 = THREE.Vector3;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const damp = (a, b, k, dt) => lerp(a, b, 1 - Math.exp(-k * dt));
const angDiff = (a, b) => { let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; };
let seed = 7; const rnd = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const pick = a => a[Math.floor(rnd() * a.length)];

// world layout
const S = 64, N = 3, RW = 7, SW = 4, CELL = 14, EXT = N * S;
// model orientation offsets (radians) – Kenney models face +Z
const CAR_ROT = 0, CHAR_ROT = 0, BLD_ROT = 0;

const renderer = new THREE.WebGLRenderer({ canvas: $('c'), antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.62;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, 1, 0.3, 900);
function resize() { const w = innerWidth, h = innerHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); }
addEventListener('resize', resize); resize();

// sky: golden hour gradient
function gradTex(stops, h = 256) {
  const c = document.createElement('canvas'); c.width = 4; c.height = h; const g = c.getContext('2d');
  const gr = g.createLinearGradient(0, 0, 0, h); stops.forEach(([o, col]) => gr.addColorStop(o, col));
  g.fillStyle = gr; g.fillRect(0, 0, 4, h); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
// physically based sky + matching image based lighting
const SUN_DIR = new V3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - 24), THREE.MathUtils.degToRad(-125));
function makeSky(scale) { const k = new Sky(); k.scale.setScalar(scale); const U = k.material.uniforms; U.turbidity.value = 5; U.rayleigh.value = 1.6; U.mieCoefficient.value = .005; U.mieDirectionalG.value = .82; U.sunPosition.value.copy(SUN_DIR); return k; }
const sky = makeSky(820); scene.add(sky);
{ const pm = new THREE.PMREMGenerator(renderer); const es = new THREE.Scene(); es.add(makeSky(10)); scene.environment = pm.fromScene(es, 0, 0.1, 100).texture; scene.environmentIntensity = .9; }
const HORIZON = new THREE.Color('#c4cfd8');
const outFog = new THREE.Fog(HORIZON, 150, 480); scene.fog = outFog;
const hemi = new THREE.HemisphereLight(0xdfe9f5, 0x5e5446, .5); scene.add(hemi);
const SUN_I = 4.2;
const sun = new THREE.DirectionalLight(0xffe2c0, SUN_I);
sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -80, right: 80, top: 80, bottom: -80, near: 1, far: 400 });
sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.04;
scene.add(sun, sun.target);
const SUN_OFF = SUN_DIR.clone().multiplyScalar(180);
// interior lights (re-used, so shaders never recompile)
const iLights = [0, 1, 2].map(() => { const l = new THREE.PointLight(0xffffff, 0, 40, 1.4); scene.add(l); return l; });

// ---------------------------------------------------------------- textures & materials
function canvasTex(w, h, draw, rep) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  if (rep) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rep[0], rep[1]); }
  return t;
}
const noiseFill = (g, w, h, base, amt, n = 3000) => { g.fillStyle = base; g.fillRect(0, 0, w, h); for (let i = 0; i < n; i++) { const v = Math.random() * amt | 0; g.fillStyle = `rgba(${Math.random() < .5 ? '0,0,0' : '255,255,255'},${v / 100})`; g.fillRect(Math.random() * w, Math.random() * h, 2, 2); } };
const R0 = Math.random;
function specks(g, w, h, n, cols, smin = 1, smax = 3) { for (let i = 0; i < n; i++) { g.fillStyle = cols[i % cols.length]; const z = smin + R0() * (smax - smin); g.fillRect(R0() * w, R0() * h, z, z); } }
function blotches(g, w, h, n, col, rmin, rmax) { for (let i = 0; i < n; i++) { const x = R0() * w, y = R0() * h, r = rmin + R0() * (rmax - rmin); const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, col); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(x - r, y - r, 2 * r, 2 * r); } }
function crack(g, x, y, len, col, wdt) { g.strokeStyle = col; g.lineWidth = wdt; g.beginPath(); g.moveTo(x, y); let a = R0() * 6.28; for (let i = 0; i < len; i++) { a += (R0() - .5) * .9; x += Math.cos(a) * 6; y += Math.sin(a) * 6; g.lineTo(x, y); } g.stroke(); }
const asphaltTex = canvasTex(1024, 1024, (g, w, h) => {
  g.fillStyle = '#35363a'; g.fillRect(0, 0, w, h);
  blotches(g, w, h, 60, 'rgba(20,20,22,.35)', 40, 160); blotches(g, w, h, 40, 'rgba(90,90,95,.18)', 30, 120);
  specks(g, w, h, 60000, ['rgba(255,255,255,.08)', 'rgba(0,0,0,.25)', 'rgba(140,135,125,.18)', 'rgba(20,20,20,.3)'], 1, 2.6);
  for (let i = 0; i < 4; i++) { g.fillStyle = 'rgba(25,25,27,.45)'; const x = R0() * w, y = R0() * h; g.fillRect(x, y, 60 + R0() * 140, 40 + R0() * 90); }
  for (let i = 0; i < 14; i++) crack(g, R0() * w, R0() * h, 10 + R0() * 30, 'rgba(10,10,10,.55)', 1.5);
}, [60, 60]);
const sidewalkTex = canvasTex(512, 512, (g, w, h) => {
  const n = 4, c = w / n;
  for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) { const v = 178 + R0() * 22 | 0; g.fillStyle = `rgb(${v},${v - 3},${v - 9})`; g.fillRect(a * c, b * c, c, c); }
  blotches(g, w, h, 30, 'rgba(60,55,50,.12)', 10, 60);
  specks(g, w, h, 16000, ['rgba(0,0,0,.12)', 'rgba(255,255,255,.12)', 'rgba(120,110,100,.15)'], 1, 2);
  g.strokeStyle = 'rgba(60,55,50,.75)'; g.lineWidth = 3; for (let i = 0; i <= n; i++) { g.beginPath(); g.moveTo(i * c, 0); g.lineTo(i * c, h); g.moveTo(0, i * c); g.lineTo(w, i * c); g.stroke(); }
  for (let i = 0; i < 3; i++) crack(g, R0() * w, R0() * h, 6 + R0() * 8, 'rgba(40,40,40,.5)', 1);
}, [25, 25]);
const grassTex = canvasTex(512, 512, (g, w, h) => {
  g.fillStyle = '#4f7a34'; g.fillRect(0, 0, w, h); blotches(g, w, h, 50, 'rgba(110,140,60,.35)', 20, 90); blotches(g, w, h, 40, 'rgba(40,70,25,.35)', 20, 80);
  for (let i = 0; i < 30000; i++) { const x = R0() * w, y = R0() * h; g.strokeStyle = ['#3d6527', '#5f8f3c', '#6f9d46', '#2f5520', '#87a85a'][i % 5]; g.lineWidth = 1; g.beginPath(); g.moveTo(x, y); g.lineTo(x + (R0() - .5) * 3, y - 3 - R0() * 4); g.stroke(); }
}, [200, 200]);
const parkTex = grassTex.clone(); parkTex.repeat.set(8, 8);
const plazaTex = canvasTex(512, 512, (g, w, h) => {
  const n = 8, c = w / n;
  for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) { const v = 196 + R0() * 26 | 0; g.fillStyle = `rgb(${v},${v - 8},${v - 20})`; g.fillRect(a * c + 1, b * c + 1, c - 2, c - 2); }
  specks(g, w, h, 12000, ['rgba(0,0,0,.1)', 'rgba(255,255,255,.12)'], 1, 2); blotches(g, w, h, 20, 'rgba(70,60,50,.12)', 10, 50);
}, [10, 10]);
const bumpOf = t => t; // canvas colour doubles as bump height
// ---- building facades: one texture = 4 window bays x 4 floors
const FAC = { tw: 4, th: 4 };
function facade(st) {
  const W = 512, C = 128; const col = document.createElement('canvas'); col.width = col.height = W; const g = col.getContext('2d');
  const rc = document.createElement('canvas'); rc.width = rc.height = W; const r = rc.getContext('2d');
  g.fillStyle = st.wall; g.fillRect(0, 0, W, W); r.fillStyle = '#e0e0e0'; r.fillRect(0, 0, W, W);
  if (st.brick) { for (let y = 0; y < W; y += 8) for (let x = ((y / 8) % 2) * 9 - 9; x < W; x += 18) { const v = (R0() - .5) * 30; g.fillStyle = `rgba(${v > 0 ? '255,255,255' : '0,0,0'},${Math.abs(v) / 200})`; g.fillRect(x, y, 17, 7); } g.fillStyle = 'rgba(210,200,190,.35)'; for (let y = 7; y < W; y += 8) g.fillRect(0, y, W, 1); }
  else { specks(g, W, W, 9000, ['rgba(0,0,0,.06)', 'rgba(255,255,255,.07)'], 1, 2); blotches(g, W, W, 14, 'rgba(0,0,0,.06)', 20, 80); }
  if (st.glass) { // curtain wall
    for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) {
      const x = a * C, y = b * C; const gr = g.createLinearGradient(x, y, x + C * .6, y + C); gr.addColorStop(0, st.g1); gr.addColorStop(1, st.g2); g.fillStyle = gr; g.fillRect(x + 4, y + 4, C - 8, C - 8);
      if (R0() < .18) { g.fillStyle = 'rgba(255,230,180,.18)'; g.fillRect(x + 4, y + 4, C - 8, C - 8); }
      r.fillStyle = '#0c0c0c'; r.fillRect(x + 4, y + 4, C - 8, C - 8);
      g.fillStyle = st.frame; g.fillRect(x, y, C, 4); g.fillRect(x, y, 4, C); g.fillRect(x, y + C * .72, C, 3);
    }
  } else {
    for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) {
      const x = a * C + 30, y = b * C + 22, ww = 68, hh = 80;
      g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(x - 2, y - 2, ww + 8, hh + 8);
      g.fillStyle = st.frame; g.fillRect(x - 4, y - 4, ww + 8, hh + 8);
      const gr = g.createLinearGradient(x, y, x + ww * .3, y + hh); gr.addColorStop(0, '#9fb3c6'); gr.addColorStop(.5, '#4d6378'); gr.addColorStop(1, '#22303d'); g.fillStyle = gr; g.fillRect(x, y, ww, hh);
      const k = R0();
      if (k < .2) { g.fillStyle = 'rgba(255,214,150,.55)'; g.fillRect(x, y, ww, hh); }
      else if (k < .45) { g.fillStyle = pick(['rgba(235,225,205,.9)', 'rgba(200,190,170,.85)', 'rgba(170,60,50,.6)']); g.fillRect(x, y, ww * (.3 + R0() * .4), hh); }
      else if (k < .6) { g.fillStyle = 'rgba(230,230,225,.8)'; for (let yy = y; yy < y + hh * R0(); yy += 5) g.fillRect(x, yy, ww, 3); }
      g.fillStyle = st.frame; g.fillRect(x + ww / 2 - 2, y, 4, hh); g.fillRect(x, y + hh * .35, ww, 3);
      g.fillStyle = st.sill; g.fillRect(x - 8, y + hh + 4, ww + 16, 7);
      r.fillStyle = '#121212'; r.fillRect(x, y, ww, hh);
      if (st.balcony && b % 2 === 0) { g.fillStyle = 'rgba(40,40,40,.85)'; for (let i = 0; i < ww + 16; i += 6) g.fillRect(x - 8 + i, y + hh - 26, 2, 30); g.fillRect(x - 8, y + hh - 28, ww + 16, 3); }
    }
  }
  const map = new THREE.CanvasTexture(col); map.colorSpace = THREE.SRGBColorSpace; map.wrapS = map.wrapT = THREE.RepeatWrapping; map.anisotropy = 8;
  const rough = new THREE.CanvasTexture(rc); rough.wrapS = rough.wrapT = THREE.RepeatWrapping;
  // night: lit windows, drawn from the roughness canvas (glass is dark there)
  const ec = document.createElement('canvas'); ec.width = ec.height = W; const e = ec.getContext('2d'); e.fillStyle = '#000'; e.fillRect(0, 0, W, W);
  const id = r.getImageData(0, 0, W, W).data; const C2 = st.glass ? C : C;
  for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) { if (R0() < .45) continue; e.fillStyle = pick(['#ffcf8a', '#ffe2b0', '#fff1d0', '#bfe0ff', '#ffb36b']); const x = st.glass ? a * C + 4 : a * C + 30, y = st.glass ? b * C + 4 : b * C + 22; e.fillRect(x, y, st.glass ? C - 8 : 68, st.glass ? C - 8 : 80); }
  const emis = new THREE.CanvasTexture(ec); emis.colorSpace = THREE.SRGBColorSpace; emis.wrapS = emis.wrapT = THREE.RepeatWrapping;
  const m = new THREE.MeshStandardMaterial({ map, roughnessMap: rough, roughness: 1, metalness: st.glass ? .5 : .05, emissiveMap: emis, emissive: '#000000' });
  return m;
}
function storefront() {
  const W = 1024, H = 256; return canvasTex(W, H, (g) => {
    g.fillStyle = '#3b3b3d'; g.fillRect(0, 0, W, H);
    for (let a = 0; a < 4; a++) { const x = a * 256; const sc = pick(['#7a1f1f', '#1f3d7a', '#2a5a3a', '#6a4a1a', '#333', '#8a6a2a']); g.fillStyle = sc; g.fillRect(x + 6, 10, 244, 46);
      g.fillStyle = 'rgba(255,255,255,.85)'; g.font = 'bold 30px "Barlow Semi Condensed", sans-serif'; g.textAlign = 'center'; g.fillText(pick(['CAFÉ', 'MODE', 'PIZZA', 'OPTIK', 'BÄCKER', 'BLUMEN', 'SHOES', 'HANDY', 'SALON', 'BAR']), x + 128, 44);
      const gr = g.createLinearGradient(x, 66, x + 120, 250); gr.addColorStop(0, '#a7b9c9'); gr.addColorStop(.6, '#3c4d5c'); gr.addColorStop(1, '#202a33'); g.fillStyle = gr; g.fillRect(x + 14, 68, 228, 180);
      if (R0() < .6) { g.fillStyle = 'rgba(255,220,160,.35)'; g.fillRect(x + 14, 68, 228, 180); }
      g.fillStyle = '#1c1c1c'; g.fillRect(x + 126, 68, 5, 180); g.fillRect(x + 14, 68, 228, 4); }
  });
}
const roofTex = canvasTex(256, 256, (g, w, h) => { g.fillStyle = '#6d6b68'; g.fillRect(0, 0, w, h); specks(g, w, h, 9000, ['rgba(0,0,0,.2)', 'rgba(255,255,255,.12)'], 1, 2.5); blotches(g, w, h, 10, 'rgba(0,0,0,.15)', 10, 50); }, [3, 3]);
const STYLES = [
  { wall: '#8e4a36', frame: '#e8e2d6', sill: '#d8d0c0', brick: true }, { wall: '#b07a52', frame: '#f2eee6', sill: '#e6ddd0', brick: true, balcony: true },
  { wall: '#d9ccb4', frame: '#5b5148', sill: '#efe7d6' }, { wall: '#e9e6df', frame: '#3a3d42', sill: '#ffffff', balcony: true },
  { wall: '#9da3a8', frame: '#2c2f33', sill: '#c8ccd0' }, { wall: '#c86f4a', frame: '#f4efe6', sill: '#f4efe6' },
  { wall: '#2f3a44', frame: '#9aa4ad', sill: '#9aa4ad', glass: true, g1: '#7fa6c4', g2: '#1e3346' }, { wall: '#3a4a3e', frame: '#c0c8c0', sill: '#c0c8c0', glass: true, g1: '#8fb8a8', g2: '#1f3a33' },
];
let FACADES, STORE, ROOF;
function initFacades() { FACADES = STYLES.map(facade); STORE = new THREE.MeshStandardMaterial({ map: storefront(), roughness: .45, metalness: .1 }); ROOF = new THREE.MeshStandardMaterial({ map: roofTex, roughness: 1 }); }
function boxUV(w, h, d, colW, floorH) { // uv in "texture tiles" so windows keep their real size
  const geo = new THREE.BoxGeometry(w, h, d); const uv = geo.attributes.uv; const fw = [d, d, w, w, w, w], fh = [h, h, d, d, h, h];
  for (let f = 0; f < 6; f++) for (let v = 0; v < 4; v++) { const i = f * 4 + v; const cols = Math.max(1, Math.round(fw[f] / colW)), rows = Math.max(1, Math.round(fh[f] / floorH)); uv.setXY(i, uv.getX(i) * cols / FAC.tw, uv.getY(i) * rows / FAC.th); }
  return geo;
}
const matCache = {};
const mat = (color, o = {}) => { const k = color + JSON.stringify(o); return matCache[k] || (matCache[k] = new THREE.MeshStandardMaterial({ color, roughness: 0.8, ...o })); };
const box = (w, h, d, m, x = 0, y = 0, z = 0, parent) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(x, y, z); b.castShadow = b.receiveShadow = true; if (parent) parent.add(b); return b; };
const cyl = (r1, r2, h, m, x = 0, y = 0, z = 0, parent, seg = 16) => { const b = new THREE.Mesh(new THREE.CylinderGeometry(r1, r2, h, seg), m); b.position.set(x, y, z); b.castShadow = b.receiveShadow = true; if (parent) parent.add(b); return b; };

function signTex(text, sub, bg, fg, neon) {
  return canvasTex(1024, 256, (g, w, h) => {
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `${sub ? 120 : 150}px "Russo One", Impact, sans-serif`;
    if (neon) { g.shadowColor = fg; g.shadowBlur = 30; }
    g.fillStyle = fg; g.fillText(text, w / 2, sub ? h * 0.42 : h / 2);
    g.shadowBlur = 0;
    if (sub) { g.font = '600 46px "Barlow Semi Condensed", sans-serif'; g.globalAlpha = .85; g.fillText(sub, w / 2, h * 0.82); }
  });
}

// ---------------------------------------------------------------- model loading
const MODELS = {
  trees: 'models/city/grass-trees.glb', trees_tall: 'models/city/grass-trees-tall.glb', fountain: 'models/city/pavement-fountain.glb',
};
const M = {}; const failed = [];
const loader = new GLTFLoader();
async function loadModels() {
  const keys = Object.keys(MODELS); let done = 0;
  // models are shipped as base64 GLB inside .json files (the host only serves web file types)
  const loadGLB = async url => {
    const r = await fetch(url + '.json'); if (!r.ok) throw new Error(r.status + ' ' + url);
    const bin = Uint8Array.from(atob((await r.json()).glb), c => c.charCodeAt(0)).buffer;
    return loader.parseAsync(bin, url.slice(0, url.lastIndexOf('/') + 1));
  };
  await Promise.all(keys.map(k => loadGLB(MODELS[k]).then(g => {
    g.scene.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    M[k] = g;
  }).catch(e => { console.warn('Modell nicht geladen:', k, e); failed.push(k); })
    .finally(() => { done++; $('loadbar').firstElementChild.style.width = (done / keys.length * 100) + '%'; })));
}
// placeholder fallbacks, used when a GLB is missing
function makeSedan(color) {
  const g = new THREE.Group();
  const paint = new THREE.MeshPhysicalMaterial({ color, metalness: .55, roughness: .32, clearcoat: 1, clearcoatRoughness: .06 });
  const glass = new THREE.MeshPhysicalMaterial({ color: '#0e161d', metalness: .3, roughness: .04, clearcoat: 1 });
  const dark = mat('#141414', { roughness: .7 });
  const ext = (shape, depth, m, bevel = .06) => { const geo = new THREE.ExtrudeGeometry(shape, { depth: depth - 2 * bevel, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3, curveSegments: 10 }); geo.translate(0, 0, -(depth - 2 * bevel) / 2); geo.rotateY(-Math.PI / 2); const me = new THREE.Mesh(geo, m); me.castShadow = me.receiveShadow = true; g.add(me); return me; };
  const b = new THREE.Shape(); b.moveTo(-2.2, .36); b.lineTo(-2.25, .74); b.quadraticCurveTo(-2.22, .96, -1.95, .98); b.lineTo(-1.15, 1.0); b.lineTo(1.12, .98); b.quadraticCurveTo(1.9, .93, 2.2, .78); b.quadraticCurveTo(2.32, .6, 2.24, .38); b.lineTo(1.82, .33);
  b.absarc(1.35, .36, .45, 0, Math.PI, false); b.lineTo(-.9, .33); b.absarc(-1.35, .36, .45, 0, Math.PI, false); b.lineTo(-2.2, .36);
  const body = ext(b, 1.84, paint); body.name = 'body';
  const c = new THREE.Shape(); c.moveTo(-1.12, .98); c.lineTo(-.55, 1.39); c.lineTo(.42, 1.42); c.lineTo(1.12, .98); c.lineTo(-1.12, .98);
  ext(c, 1.62, glass, .04);
  box(1.0, .05, 1.42, paint, 0, 1.43, -.05, g).rotation.x = .02; // roof panel
  [-1, 1].forEach(sx => { box(.06, .48, .08, paint, sx * .76, 1.2, -.05, g); box(.1, .08, .16, paint, sx * .98, 1.06, .95, g); }); // b-pillars, mirrors
  box(1.5, .2, .06, dark, 0, .55, 2.3, g); // grille
  const head = new THREE.MeshStandardMaterial({ color: '#fff', emissive: '#fff6e0', emissiveIntensity: 1.2 }), tail = new THREE.MeshStandardMaterial({ color: '#600', emissive: '#ff2020', emissiveIntensity: .8 });
  [-1, 1].forEach(sx => { box(.4, .12, .06, head, sx * .62, .74, 2.24, g); box(.42, .12, .06, tail, sx * .66, .82, -2.26, g); });
  box(.5, .14, .03, mat('#f4f4f4'), 0, .5, -2.27, g); box(.5, .14, .03, mat('#f4f4f4'), 0, .42, 2.32, g);
  box(1.7, .2, 4.2, dark, 0, .32, 0, g);
  const tire = mat('#161616', { roughness: .9 }), rim = mat('#c9ccd1', { metalness: .9, roughness: .25 });
  [['wheel-front-left', .8, 1.35], ['wheel-front-right', -.8, 1.35], ['wheel-back-left', .8, -1.35], ['wheel-back-right', -.8, -1.35]].forEach(([n, x, z]) => {
    const p = new THREE.Group(); p.name = n; p.position.set(x, .36, z); g.add(p);
    const t = cyl(.36, .36, .24, tire, 0, 0, 0, p, 22); t.rotation.z = Math.PI / 2;
    const r = cyl(.23, .23, .25, rim, 0, 0, 0, p, 10); r.rotation.z = Math.PI / 2;
  });
  return g;
}
function getModel(key, fb) { return M[key] ? SkeletonUtils.clone(M[key].scene) : fb(); }

// ---------------------------------------------------------------- collision
const colliders = { out: [] };
const addBox = (loc, x0, x1, z0, z1) => (colliders[loc] ||= []).push({ x0, x1, z0, z1 });
const addBoxC = (loc, cx, cz, hx, hz) => addBox(loc, cx - hx, cx + hx, cz - hz, cz + hz);
const _p = new V3();
function pushOut(pos, r, loc) { // circle vs AABBs, returns collision normal or null
  let hit = null; const list = colliders[loc] || [];
  for (const b of list) {
    const cx = clamp(pos.x, b.x0, b.x1), cz = clamp(pos.z, b.z0, b.z1);
    let dx = pos.x - cx, dz = pos.z - cz; const d2 = dx * dx + dz * dz;
    if (d2 < r * r) {
      let d = Math.sqrt(d2);
      if (d < 1e-4) { // inside box: push out along smallest axis
        const opts = [[pos.x - b.x0, -1, 0], [b.x1 - pos.x, 1, 0], [pos.z - b.z0, 0, -1], [b.z1 - pos.z, 0, 1]].sort((a, b2) => a[0] - b2[0])[0];
        dx = opts[1]; dz = opts[2]; d = 0; pos.x += dx * (opts[0] + r); pos.z += dz * (opts[0] + r);
      } else { dx /= d; dz /= d; pos.x += dx * (r - d); pos.z += dz * (r - d); }
      hit = { x: dx, z: dz };
    }
  }
  return hit;
}
const inBlock = (x, z) => { if (Math.abs(x) > EXT || Math.abs(z) > EXT) return false; const lx = ((x % S) + S) % S, lz = ((z % S) + S) % S; return lx > RW && lx < S - RW && lz > RW && lz < S - RW; };
const groundY = (x, z, loc) => loc !== 'out' ? 0 : inBlock(x, z) ? 0.15 : waterAt(x, z) ? (isWinter() ? WATER_Y + .05 : WATER_Y - 1.3) : 0;

// ---------------------------------------------------------------- shops
const SHOPS = [
  { id: 'gym', name: 'POWER GYM', sub: 'Fitness · 24/7', block: [-1, -1], side: [0, 1], cells: 3, h: 10, wall: '#e9e4dc', accent: '#e4572e', sign: ['#16161d', '#ff7a45'], icon: 'G' },
  { id: 'disco', name: 'NEON CLUB', sub: 'Disco · Bar', block: [0, -1], side: [0, 1], cells: 3, h: 9, wall: '#2a1846', accent: '#ff3d8b', sign: ['#140822', '#ff3d8b'], neon: true, icon: 'D' },
  { id: 'kiosk', name: 'KIOSK 24', sub: 'Snacks · Getränke', block: [-1, 0], side: [0, -1], cells: 1, h: 6, wall: '#f1e3c6', accent: '#2a9d8f', sign: ['#2a9d8f', '#ffffff'], icon: 'K' },
  { id: 'bank', name: 'STADTBANK', sub: 'Seit 1898', block: [0, 0], side: [0, -1], cells: 3, h: 14, wall: '#d9d4c7', accent: '#1d3557', sign: ['#1d3557', '#f1d18a'], bank: true, icon: 'B' },
];
const GAS_BLOCK = [1, 0];
const PARKS = [[-2, 1], [1, -2], [-3, -2]];
const interacts = []; // {loc, pos, r, label, fn, car?}
const shopDoors = {};

// ---------------------------------------------------------------- world build
const world = new THREE.Group(); scene.add(world);
function buildWorld() {
  const grass = new THREE.Mesh(new THREE.PlaneGeometry(1200 + SHORE, 2400), new THREE.MeshStandardMaterial({ map: grassTex, bumpMap: grassTex, bumpScale: 2, roughness: 1 }));
  grass.rotation.x = -Math.PI / 2; grass.position.set((SHORE - 1200) / 2, -0.12, 0); regGround(grass.material, snowTex); grass.receiveShadow = true; world.add(grass);
  const A = 2 * (EXT + RW);
  const asphalt = new THREE.Mesh(new THREE.PlaneGeometry(A, A), new THREE.MeshStandardMaterial({ map: asphaltTex, bumpMap: asphaltTex, bumpScale: 1.2, roughness: .92 }));
  asphalt.rotation.x = -Math.PI / 2; asphalt.receiveShadow = true; world.add(asphalt); regGround(asphalt.material, slushTex);
  asphaltTex.repeat.set(A / 14, A / 14);
  // blocks (raised sidewalks)
  const swMat = new THREE.MeshStandardMaterial({ map: sidewalkTex, bumpMap: sidewalkTex, bumpScale: 1.5, roughness: .88 });
  sidewalkTex.repeat.set(12, 12); regGround(swMat, snowTex);
  const blockGeo = new THREE.BoxGeometry(S - 2 * RW, 0.15, S - 2 * RW);
  for (let i = -N; i < N; i++) for (let j = -N; j < N; j++) {
    const cx = i * S + S / 2, cz = j * S + S / 2;
    const b = new THREE.Mesh(blockGeo, swMat); b.position.set(cx, 0.075, cz); b.receiveShadow = true; world.add(b);
    const isPark = PARKS.some(p => p[0] === i && p[1] === j);
    const isGas = i === GAS_BLOCK[0] && j === GAS_BLOCK[1];
    const top = new THREE.Mesh(new THREE.PlaneGeometry(42, 42), new THREE.MeshStandardMaterial({ map: isPark ? parkTex : plazaTex, bumpMap: isPark ? parkTex : plazaTex, bumpScale: 1.5, roughness: 1 }));
    regGround(top.material, snowTex); top.rotation.x = -Math.PI / 2; top.position.set(cx, 0.152, cz); top.receiveShadow = true; world.add(top);
    if (isGas) buildGasStation(i, j);
    else if (isPark) buildPark(cx, cz);
    else buildBlock(i, j);
  }
  buildRoadMarks();
  buildTrafficLights();
  buildLamps();
  buildPalms();
  buildNeon();
}

const neonSpots = [];
function placeBuilding(x, z, face) {
  const w = CELL * .96, d = CELL * .96, dist = Math.hypot(x, z);
  const floors = Math.max(2, Math.round((3 + rnd() * 6) * (dist < 110 ? 1.8 : 1) + (rnd() < .12 ? 8 : 0)));
  const si = Math.floor(rnd() * STYLES.length); const fac = FACADES[si]; const glassy = STYLES[si].glass;
  const gh = 4.2, h = floors * 3.4;
  const ground = new THREE.Mesh(boxUV(w + .1, gh, d + .1, 6.4, gh * 4 / FAC.th * 0 + gh), [STORE, STORE, ROOF, ROOF, STORE, STORE]);
  // storefront uv: one store per 6.4 m, full height
  { const uv = ground.geometry.attributes.uv; const fw = [d, d, w, w, w, w]; for (let f = 0; f < 6; f++) for (let v = 0; v < 4; v++) { const i = f * 4 + v; uv.setXY(i, (v % 2) * Math.max(1, Math.round(fw[f] / 6.4)) / 4, v < 2 ? 1 : 0); } }
  ground.position.set(x, .15 + gh / 2, z); ground.castShadow = ground.receiveShadow = true; world.add(ground);
  const body = new THREE.Mesh(boxUV(w, h, d, 3.2, 3.4), [fac, fac, ROOF, ROOF, fac, fac]);
  body.position.set(x, .15 + gh + h / 2, z); body.castShadow = body.receiveShadow = true; world.add(body);
  const top = .15 + gh + h;
  box(w + .5, .35, d + .5, mat(glassy ? '#9aa4ad' : STYLES[si].sill), x, .15 + gh + .1, z, world); // ledge above shops
  neonSpots.push([x, .15 + gh + .45, z, w + .6], [x, .15 + gh + h + .6, z, w + .5]);
  box(w + .4, .5, d + .4, mat(glassy ? '#5b6670' : STYLES[si].sill), x, top + .25, z, world); // cornice
  for (let k = 0; k < 1 + rnd() * 3; k++) box(1.5 + rnd() * 2, 1 + rnd(), 1.5 + rnd() * 2, mat('#8a8d90', { metalness: .4, roughness: .5 }), x + (rnd() - .5) * 8, top + 1, z + (rnd() - .5) * 8, world);
  if (rnd() < .3) { cyl(1.2, 1.2, 2.4, mat('#7a5b3a'), x + (rnd() - .5) * 6, top + 2.2, z + (rnd() - .5) * 6, world, 12); }
  addBoxC('out', x, z, CELL * .49, CELL * .49);
}
function buildBlock(i, j) {
  const ox = i * S + RW + SW, oz = j * S + RW + SW;
  const shop = SHOPS.find(s => s.block[0] === i && s.block[1] === j);
  for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) {
    const x = ox + CELL / 2 + a * CELL, z = oz + CELL / 2 + b * CELL;
    if (a === 1 && b === 1) { // inner courtyard
      const t = getModel(rnd() < .5 ? 'trees' : 'trees_tall', () => new THREE.Group()); t.scale.setScalar(CELL); t.position.set(x, 0.15, z); world.add(t); continue;
    }
    if (shop) { // the row on the shop's side is replaced by the shop
      const sx = shop.side[0], sz = shop.side[1];
      const onRow = (sz === 1 && b === 2) || (sz === -1 && b === 0) || (sx === 1 && a === 2) || (sx === -1 && a === 0);
      const along = sz ? a : b;
      if (onRow && (shop.cells === 3 || along === 1)) continue;
    }
    const faces = []; if (a === 0) faces.push([-1, 0]); if (a === 2) faces.push([1, 0]); if (b === 0) faces.push([0, -1]); if (b === 2) faces.push([0, 1]);
    placeBuilding(x, z, pick(faces));
  }
  if (shop) buildShop(shop, i, j);
}
function buildPark(cx, cz) {
  const f = getModel('fountain', () => new THREE.Group()); f.scale.setScalar(12); f.position.set(cx, 0.15, cz); world.add(f); addBoxC('out', cx, cz, 4.5, 4.5);
  [[-14, -14], [14, -14], [-14, 14], [14, 14], [0, -15], [15, 0]].forEach(([dx, dz]) => {
    const t = getModel(rnd() < .5 ? 'trees' : 'trees_tall', () => new THREE.Group()); t.scale.setScalar(11); t.position.set(cx + dx, 0.15, cz + dz); t.rotation.y = rnd() * 6; world.add(t); addBoxC('out', cx + dx, cz + dz, 2.5, 2.5);
  });
  // benches
  [[-7, 0], [7, 0], [0, 7]].forEach(([dx, dz]) => { const g = new THREE.Group(); box(3, .15, .8, mat('#8b5a2b'), 0, .6, 0, g); box(3, .7, .12, mat('#8b5a2b'), 0, .95, -.4, g); box(.15, .6, .7, mat('#333'), -1.3, .3, 0, g); box(.15, .6, .7, mat('#333'), 1.3, .3, 0, g); g.position.set(cx + dx, .15, cz + dz); g.lookAt(cx, .15, cz); world.add(g); });
}

function buildShop(shop, i, j) {
  const cx = i * S + S / 2, cz = j * S + S / 2;
  const n = new V3(shop.side[0], 0, shop.side[1]);
  const row = new V3(cx, 0, cz).addScaledVector(n, CELL);
  const W = shop.cells * CELL - 1, D = CELL - 1, H = shop.h;
  const g = new THREE.Group(); g.position.copy(row).setY(0.15); g.rotation.y = Math.atan2(n.x, n.z); world.add(g);
  const wallMat = new THREE.MeshStandardMaterial({ color: shop.wall, roughness: .85 });
  box(W, H, D, wallMat, 0, H / 2, 0, g);
  box(W + .4, .6, D + .4, mat(shop.accent), 0, H + .3, 0, g); // roof rim
  const glass = new THREE.MeshStandardMaterial({ color: '#1b2a3a', roughness: .1, metalness: .6, emissive: shop.neon ? '#3a0a3a' : '#0d1a26' });
  const fz = D / 2 + .05;
  // shop windows & door
  const winW = (W - 6) / 2 - 1;
  if (winW > 1) { box(winW, 3.2, .15, glass, -(3 + winW / 2 + .5), 2.1, fz, g); box(winW, 3.2, .15, glass, 3 + winW / 2 + .5, 2.1, fz, g); }
  box(3.2, 3.8, .2, mat('#2b2b2b'), 0, 1.9, fz, g);
  box(2.6, 3.4, .25, new THREE.MeshStandardMaterial({ color: '#9fd8ff', roughness: .1, metalness: .4, emissive: '#2a4a60' }), 0, 1.8, fz + .02, g);
  // upper floor windows
  for (let fl = 1; fl * 4 + 3 < H; fl++) for (let x = -W / 2 + 2.5; x < W / 2 - 1.5; x += 4) box(2, 2.2, .12, glass, x, fl * 4 + 2.6, fz, g);
  // sign
  const sm = new THREE.MeshStandardMaterial({ map: signTex(shop.name, shop.sub, shop.sign[0], shop.sign[1], shop.neon), emissive: '#ffffff', emissiveIntensity: shop.neon ? .9 : .35 });
  sm.emissiveMap = sm.map;
  const sw = Math.min(W - 1, 16); const sign = new THREE.Mesh(new THREE.PlaneGeometry(sw, sw / 4), sm); sign.position.set(0, 4.9, fz + .25); g.add(sign);
  // awning
  const aw = box(Math.min(W - 2, 12), .25, 2.2, mat(shop.accent), 0, 3.95, fz + 1.1, g); aw.rotation.x = .18;
  if (shop.neon) { [-W / 2 + .3, W / 2 - .3].forEach(x => box(.25, H - .5, .25, new THREE.MeshStandardMaterial({ color: '#ff3d8b', emissive: '#ff3d8b', emissiveIntensity: 2 }), x, H / 2, fz + .1, g)); box(W, .25, .25, new THREE.MeshStandardMaterial({ color: '#19e3c6', emissive: '#19e3c6', emissiveIntensity: 2 }), 0, H - .3, fz + .1, g); }
  if (shop.bank) { for (let x = -W / 2 + 3; x <= W / 2 - 3; x += 5.6) if (Math.abs(x) > 2.5) cyl(.55, .55, 7, mat('#f2efe8'), x, 3.5, fz + 1.2, g); box(W, .8, 2.6, mat('#f2efe8'), 0, 7.2, fz + 1.1, g); box(W, .3, 3, mat('#cfc9bb'), 0, .15, fz + 1.4, g); }
  // collision
  const hx = n.x ? D / 2 : W / 2, hz = n.x ? W / 2 : D / 2;
  addBoxC('out', row.x, row.z, hx, hz);
  const door = row.clone().addScaledVector(n, D / 2 + 2.2);
  shopDoors[shop.id] = { pos: door, n };
  interacts.push({ loc: 'out', pos: door, r: 2.6, label: `${shop.name} betreten`, fn: () => enterShop(shop.id) });
}

const pumps = [];
function buildGasStation(i, j) {
  const cx = i * S + S / 2, cz = j * S + S / 2;
  // forecourt asphalt
  const fc = new THREE.Mesh(new THREE.PlaneGeometry(42, 26), new THREE.MeshStandardMaterial({ map: asphaltTex.clone(), roughness: .9 }));
  fc.material.map.repeat.set(5, 3); fc.rotation.x = -Math.PI / 2; fc.position.set(cx, .155, cz - 8); fc.receiveShadow = true; world.add(fc);
  // canopy
  const cz0 = cz - 10;
  box(30, 1, 14, mat('#f4f4f4'), cx, 6.5, cz0, world);
  box(30.4, .6, 14.4, new THREE.MeshStandardMaterial({ color: '#e63946', emissive: '#e63946', emissiveIntensity: .3 }), cx, 6.1, cz0, world);
  const under = new THREE.Mesh(new THREE.PlaneGeometry(29, 13), new THREE.MeshStandardMaterial({ color: '#fff', emissive: '#fff8e0', emissiveIntensity: .6 })); under.rotation.x = Math.PI / 2; under.position.set(cx, 5.98, cz0); world.add(under);
  [[-12, -5], [12, -5], [-12, 5], [12, 5]].forEach(([dx, dz]) => { cyl(.35, .35, 6, mat('#ddd'), cx + dx, 3, cz0 + dz, world); addBoxC('out', cx + dx, cz0 + dz, .4, .4); });
  [-6, 6].forEach(dx => {
    const p = new THREE.Group(); p.position.set(cx + dx, .15, cz0);
    box(1.6, .3, 3.4, mat('#bbb'), 0, .15, 0, p);
    box(1, 2.2, .8, mat('#e63946'), 0, 1.4, 0, p);
    box(.8, .6, .05, new THREE.MeshStandardMaterial({ color: '#111', emissive: '#7dffb0', emissiveIntensity: .5 }), 0, 1.9, .43, p);
    box(.8, .6, .05, new THREE.MeshStandardMaterial({ color: '#111', emissive: '#7dffb0', emissiveIntensity: .5 }), 0, 1.9, -.43, p);
    cyl(.08, .08, 1, mat('#222'), .55, 1.2, 0, p, 6);
    world.add(p); addBoxC('out', cx + dx, cz0, .9, 1.8);
    for (const side of [-1, 1]) { const pos = new V3(cx + dx + side * 3.2, 0, cz0); pumps.push(pos); interacts.push({ loc: 'out', pos, r: 3.2, car: true, label: 'Tanken (1,89 €/L)', fn: refuel }); }
  });
  // shop
  const shop = { id: 'tanke', name: 'TANKE', sub: 'Shop · Kaffee · Snacks', cells: 2, h: 5.5, wall: '#f4f4f4', accent: '#e63946', sign: ['#e63946', '#ffffff'] };
  SHOPS.push({ ...shop, block: [i, j], side: [0, -1], icon: 'T' });
  const g = new THREE.Group(); g.position.set(cx, .15, cz + 13); world.add(g); g.rotation.y = Math.PI;
  const W = 24, D = 12;
  box(W, shop.h, D, mat('#f4f4f4'), 0, shop.h / 2, 0, g);
  box(W + .3, .8, D + .3, mat('#e63946'), 0, shop.h + .1, 0, g);
  const glass = new THREE.MeshStandardMaterial({ color: '#1b2a3a', roughness: .1, metalness: .6, emissive: '#0d1a26' });
  box(8, 3, .15, glass, -7, 1.9, D / 2 + .05, g); box(8, 3, .15, glass, 7, 1.9, D / 2 + .05, g);
  box(2.6, 3.4, .25, new THREE.MeshStandardMaterial({ color: '#9fd8ff', roughness: .1, metalness: .4, emissive: '#2a4a60' }), 0, 1.8, D / 2 + .08, g);
  const sm = new THREE.MeshStandardMaterial({ map: signTex('TANKE', 'Shop · Kaffee · Snacks', '#e63946', '#fff'), emissive: '#fff', emissiveIntensity: .35 }); sm.emissiveMap = sm.map;
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(10, 2.5), sm); sign.position.set(0, 4.3, D / 2 + .3); g.add(sign);
  addBoxC('out', cx, cz + 13, W / 2, D / 2);
  const door = new V3(cx, 0, cz + 13 - D / 2 - 2.2);
  shopDoors.tanke = { pos: door, n: new V3(0, 0, -1) };
  interacts.push({ loc: 'out', pos: door, r: 2.6, label: 'TANKE-Shop betreten', fn: () => enterShop('tanke') });
  // price pylon
  const pyl = new THREE.Group(); pyl.position.set(cx + 18, .15, cz - 19); world.add(pyl);
  box(.5, 7, .5, mat('#999'), 0, 3.5, 0, pyl);
  const pm = new THREE.MeshStandardMaterial({ map: canvasTex(256, 512, (g2, w, h) => { g2.fillStyle = '#e63946'; g2.fillRect(0, 0, w, h); g2.fillStyle = '#fff'; g2.textAlign = 'center'; g2.font = '64px "Russo One"'; g2.fillText('TANKE', w / 2, 90); g2.fillStyle = '#111'; g2.fillRect(20, 150, w - 40, 320); g2.fillStyle = '#ffcf4a'; g2.font = '44px "Russo One"'; ['Super 1,89', 'Diesel 1,72', 'E10  1,83'].forEach((t, k) => g2.fillText(t, w / 2, 230 + k * 95)); }), emissive: '#fff', emissiveIntensity: .3 });
  pm.emissiveMap = pm.map;
  const pp = new THREE.Mesh(new THREE.BoxGeometry(3, 6, .5), pm); pp.position.set(0, 8, 0); pp.castShadow = true; pyl.add(pp);
  addBoxC('out', cx + 18, cz - 19, .5, .5);
}

function buildRoadMarks() {
  const white = new THREE.MeshBasicMaterial({ color: '#f2f2f2' }), yellow = new THREE.MeshBasicMaterial({ color: '#f2c14e' });
  const dashes = [], zebra = [];
  for (let k = -N; k <= N; k++) for (let i = -N; i < N; i++) {
    for (let t = i * S + RW + 3; t < (i + 1) * S - RW - 3; t += 6) { dashes.push([t + 1.5, k * S, 0]); dashes.push([k * S, t + 1.5, Math.PI / 2]); }
  }
  for (let a = -N; a <= N; a++) for (let b = -N; b <= N; b++) {
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const px = a * S + dx * (RW + 2), pz = b * S + dz * (RW + 2);
      if (Math.abs(px) > EXT || Math.abs(pz) > EXT) continue;
      for (let s = -RW + 1; s <= RW - 1; s += 1.6) zebra.push(dx ? [px, pz + s, 0] : [px + s, pz, Math.PI / 2]);
    }
  }
  const mk = (list, w, l, m) => {
    const im = new THREE.InstancedMesh(new THREE.PlaneGeometry(l, w), m, list.length); const o = new THREE.Object3D();
    list.forEach(([x, z, r], k) => { o.position.set(x, 0.02, z); o.rotation.set(-Math.PI / 2, 0, r); o.updateMatrix(); im.setMatrixAt(k, o.matrix); });
    im.receiveShadow = true; world.add(im);
  };
  mk(dashes, .25, 3, yellow); mk(zebra, .8, 3.2, white);
}
function buildTrafficLights() {
  const pts = [];
  for (let a = -N; a <= N; a++) for (let b = -N; b <= N; b++) for (const [sx, sz] of [[1, 1], [-1, -1]]) { const x = a * S + sx * (RW + .8), z = b * S + sz * (RW + .8); if (Math.abs(x) < EXT && Math.abs(z) < EXT) pts.push([x, z, sx]); }
  const pole = new THREE.InstancedMesh(new THREE.CylinderGeometry(.09, .11, 4.2, 8), mat('#2b2e33', { metalness: .6, roughness: .4 }), pts.length);
  const head = new THREE.InstancedMesh(new THREE.BoxGeometry(.4, 1.1, .35), mat('#1b1d20', { roughness: .5 }), pts.length);
  const lampG = new THREE.InstancedMesh(new THREE.SphereGeometry(.11, 10, 8), new THREE.MeshStandardMaterial({ color: '#0f3', emissive: '#2f6', emissiveIntensity: 2 }), pts.length);
  const lampR = new THREE.InstancedMesh(new THREE.SphereGeometry(.11, 10, 8), new THREE.MeshStandardMaterial({ color: '#300', emissive: '#f22', emissiveIntensity: 2 }), pts.length);
  const o = new THREE.Object3D(), gs = [], rs = [];
  pts.forEach(([x, z, sx], k) => { o.position.set(x, 2.25, z); o.updateMatrix(); pole.setMatrixAt(k, o.matrix); o.position.set(x, 4.3, z); o.updateMatrix(); head.setMatrixAt(k, o.matrix);
    const f = -sx * .19; o.position.set(x + f, k % 2 ? 4.0 : 4.6, z + f); o.updateMatrix(); (k % 2 ? gs : rs).push(o.matrix.clone()); addBoxC('out', x, z, .15, .15); });
  gs.forEach((m, k) => lampG.setMatrixAt(k, m)); rs.forEach((m, k) => lampR.setMatrixAt(k, m)); lampG.count = gs.length; lampR.count = rs.length; pole.castShadow = head.castShadow = true; world.add(pole, head, lampG, lampR);
}
let neonMesh;
function buildNeon() {
  const cols = ['#ff2d95', '#19e3ff', '#b14dff', '#ffe14d', '#2dff9b'];
  const n = neonSpots.length * 4; neonMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, .14, .14), new THREE.MeshBasicMaterial({ color: '#fff' }), n);
  const o = new THREE.Object3D(); let k = 0; const c = new THREE.Color();
  for (const [x, y, z, w] of neonSpots) { const col = pick(cols); for (const [dx, dz, ry] of [[0, w / 2, 0], [0, -w / 2, 0], [w / 2, 0, Math.PI / 2], [-w / 2, 0, Math.PI / 2]]) { o.position.set(x + dx, y, z + dz); o.rotation.set(0, ry, 0); o.scale.set(w, 1, 1); o.updateMatrix(); neonMesh.setMatrixAt(k, o.matrix); neonMesh.setColorAt(k++, c.set(col).multiplyScalar(2.2)); } }
  neonMesh.visible = false; world.add(neonMesh);
}
const lampHeads = [];
const LAMP_MAT = new THREE.MeshStandardMaterial({ color: '#fff6d8', emissive: '#ffe7a8', emissiveIntensity: .6 });
function buildLamps() {
  const pts = [];
  for (let i = -N; i < N; i++) for (let j = -N; j < N; j++) {
    const x0 = i * S + RW + .7, x1 = (i + 1) * S - RW - .7, z0 = j * S + RW + .7, z1 = (j + 1) * S - RW - .7;
    for (const t of [16, 32, 48]) { pts.push([i * S + t, z0, 0]); pts.push([i * S + t, z1, Math.PI]); pts.push([x0, j * S + t, Math.PI / 2]); pts.push([x1, j * S + t, -Math.PI / 2]); }
  }
  const pole = new THREE.InstancedMesh(new THREE.CylinderGeometry(.1, .14, 6.5, 8), mat('#3a3f47', { metalness: .5 }), pts.length);
  const arm = new THREE.InstancedMesh(new THREE.BoxGeometry(.12, .12, 1.8), mat('#3a3f47', { metalness: .5 }), pts.length);
  const head = new THREE.InstancedMesh(new THREE.BoxGeometry(.5, .18, .9), LAMP_MAT, pts.length);
  const o = new THREE.Object3D();
  pts.forEach(([x, z, r], k) => {
    // r: rotate so arm points to the road
    const dx = -Math.sin(r + Math.PI), dz = -Math.cos(r + Math.PI);
    o.rotation.set(0, 0, 0); o.position.set(x, 3.4, z); o.updateMatrix(); pole.setMatrixAt(k, o.matrix);
    o.rotation.set(0, Math.atan2(dx, dz), 0); o.position.set(x + dx * .8, 6.6, z + dz * .8); o.updateMatrix(); arm.setMatrixAt(k, o.matrix);
    o.position.set(x + dx * 1.6, 6.5, z + dz * 1.6); o.updateMatrix(); head.setMatrixAt(k, o.matrix);
    addBoxC('out', x, z, .2, .2);
  });
  pole.castShadow = arm.castShadow = true; world.add(pole, arm, head);
}
function makePalm(h) {
  const g = new THREE.Group(); const tm = mat('#8a6a48'); let y = 0, x = 0; const bend = (rnd() - .5) * .5;
  for (let k = 0; k < 6; k++) { const s = cyl(.32 - k * .03, .36 - k * .03, h / 6 + .05, tm, x, y + h / 12, 0, g, 7); s.rotation.z = -bend * k * .3; x += Math.sin(bend * k * .3) * h / 6; y += h / 6; }
  const lm = new THREE.MeshStandardMaterial({ color: '#3f8f3a', roughness: .8, side: THREE.DoubleSide });
  for (let k = 0; k < 8; k++) {
    const leaf = new THREE.Mesh(new THREE.PlaneGeometry(.9, 4.2, 1, 4), lm); const pos = leaf.geometry.attributes.position;
    for (let v = 0; v < pos.count; v++) { const yy = pos.getY(v) + 2.1; pos.setZ(v, -0.12 * yy * yy); pos.setY(v, yy); }
    leaf.geometry.computeVertexNormals(); leaf.castShadow = true;
    const p = new THREE.Group(); p.position.set(x, y, 0); p.rotation.y = k / 8 * Math.PI * 2; leaf.rotation.x = -1.0; p.add(leaf); g.add(p);
  }
  return g;
}
function buildPalms() {
  // palms on the main boulevard (z = 0) and around the outer ring
  for (let i = -N; i < N; i++) for (const t of [8, 24, 40, 56]) for (const sz of [-1, 1]) {
    const x = i * S + t, z = sz * (RW + 2.6);
    if (Math.abs(x % S) < RW + 2 || Math.abs((x % S) - S) < RW + 2) continue;
    const p = makePalm(7 + rnd() * 3); p.position.set(x, .15, z); world.add(p); addBoxC('out', x, z, .35, .35);
  }
  for (let k = -EXT - 20; k <= EXT + 20; k += 18) for (const [x, z] of [[k, -EXT - 16], [k, EXT + 16], [-EXT - 16, k], [EXT + 16, k]]) {
    if (x === EXT + 16 && Math.abs(z) < 16) continue; // keep the road to the bridge free
    const p = makePalm(8 + rnd() * 4); p.position.set(x + (rnd() - .5) * 4, 0, z + (rnd() - .5) * 4); world.add(p);
  }
}

// ---------------------------------------------------------------- interiors
const rooms = {};
function room(id, idx, W, D, H, floorMat, wallMat, lights, noExit) {
  const base = new V3(2000 + idx * 120, 0, 2000);
  const g = new THREE.Group(); g.position.copy(base); scene.add(g);
  const fl = new THREE.Mesh(new THREE.PlaneGeometry(W, D), floorMat); fl.rotation.x = -Math.PI / 2; g.add(fl);
  const walls = new THREE.Mesh(new THREE.BoxGeometry(W, H, D), wallMat); walls.position.y = H / 2; g.add(walls);
  const door = new THREE.Mesh(new THREE.PlaneGeometry(3, 3.6), mat('#9fd8ff', { emissive: '#bfe8ff', emissiveIntensity: .6 })); door.position.set(0, 1.8, D / 2 - .05); door.rotation.y = Math.PI; g.add(door);
  const r = { id, base, W, D, H, g, lights, spawn: base.clone().add(new V3(0, 0, D / 2 - 3.2)) };
  rooms[id] = r; colliders[id] = [];
  if (!noExit) interacts.push({ loc: id, pos: base.clone().add(new V3(0, 0, D / 2 - 1)), r: 2.2, label: 'Laden verlassen', fn: exitShop });
  return r;
}
const rb = (r, w, h, d, m, x, y, z, solid = true) => { const b = box(w, h, d, m, x, y, z, r.g); if (solid) addBoxC(r.id, r.base.x + x, r.base.z + z, w / 2 + .1, d / 2 + .1); return b; };
const at = (r, x, z) => r.base.clone().add(new V3(x, 0, z));
const roomNPCs = [];
function npcAt(r, x, z, yaw, anim = 'idle', tint, speed = 1) { const n = makeCharacter(tint); n.root.position.copy(at(r, x, z)); n.root.rotation.y = yaw + CHAR_ROT; n.play(anim, speed); roomNPCs.push(n); return n; }

function buildInteriors() {
  // --- GYM
  {
    const r = room('gym', 0, 28, 20, 6, mat('#2d2f36', { roughness: 1 }), new THREE.MeshStandardMaterial({ color: '#e8e4dc', side: THREE.BackSide }), [[0, 5, 0, '#fff4e0', 60], [-8, 5, -4, '#fff', 35], [8, 5, -4, '#fff', 35]]);
    const mirror = new THREE.Mesh(new THREE.PlaneGeometry(26, 3.5), new THREE.MeshStandardMaterial({ color: '#b9d4e6', metalness: .9, roughness: .05 })); mirror.position.set(0, 2.2, -9.95); r.g.add(mirror);
    const st = new THREE.Mesh(new THREE.PlaneGeometry(10, 1.4), new THREE.MeshBasicMaterial({ map: signTex('POWER GYM', 'No pain, no gain', '#16161d', '#ff7a45') })); st.position.set(0, 4.8, -9.9); r.g.add(st);
    // bench press
    const bench = (x, z) => { rb(r, .7, .5, 2.2, mat('#222'), x, .5, z); rb(r, .1, 1.6, .1, mat('#888', { metalness: .7 }), x - .9, .8, z - .6, false); rb(r, .1, 1.6, .1, mat('#888', { metalness: .7 }), x + .9, .8, z - .6, false); const bar = cyl(.04, .04, 2.6, mat('#bbb', { metalness: .8, roughness: .3 }), x, 1.55, z - .6, r.g); bar.rotation.z = Math.PI / 2;[-1.15, 1.15].forEach(o => { const p = cyl(.4, .4, .12, mat('#111'), x + o, 1.55, z - .6, r.g); p.rotation.z = Math.PI / 2; }); };
    bench(-9, -4); bench(-4, -4);
    interacts.push({ loc: 'gym', pos: at(r, -6.5, -2), r: 2.5, label: 'Bankdrücken (Kraft +3, Energie −12)', fn: () => train('Bankdrücken', 'strength', 3, 12) });
    // treadmills
    for (const x of [4, 7.5, 11]) { rb(r, 1.2, .35, 2.6, mat('#1b1b1b'), x, .18, -6); rb(r, 1.2, 1.3, .2, mat('#333'), x, 1.1, -7.2, false); box(.9, .4, .05, mat('#0a0a0a', { emissive: '#19e3c6', emissiveIntensity: .7 }), x, 1.6, -7.05, r.g); }
    interacts.push({ loc: 'gym', pos: at(r, 7.5, -3.6), r: 2.6, label: 'Laufband (Ausdauer +3, Energie −10)', fn: () => train('Laufband', 'stamina', 3, 10) });
    npcAt(r, 11, -6, Math.PI, 'walk', '#7fb3ff', 1.6);
    // dumbbell rack
    rb(r, 6, .9, 1, mat('#333'), -9, .45, 6);
    for (let k = 0; k < 8; k++) { const d = cyl(.12, .12, .6, mat('#111'), -11.5 + k * .7, 1.05, 6, r.g, 8); d.rotation.z = Math.PI / 2; }
    interacts.push({ loc: 'gym', pos: at(r, -9, 4), r: 2.5, label: 'Hanteln (Kraft +2, Energie −8)', fn: () => train('Hanteln', 'strength', 2, 8) });
    // counter with shakes
    rb(r, 5, 1.1, 1.2, mat('#ff7a45'), 9, .55, 5.5);
    npcAt(r, 9, 7, Math.PI, 'idle', '#ffd166');
    interacts.push({ loc: 'gym', pos: at(r, 9, 3.6), r: 2.4, label: 'Theke: Proteinshake', fn: () => openMenu('Gym-Theke', 'Frisch gemixt.', [['Proteinshake', 4, () => eat(30, 'Shake getrunken')], ['Wasser', 1, () => eat(8, 'Wasser getrunken')]]) });
    // mats & plants
    box(5, .05, 3, mat('#e4572e'), 2, .03, 4, r.g);
  }
  // --- DISCO
  {
    const r = room('disco', 1, 26, 22, 7, mat('#0c0a14', { roughness: .4 }), new THREE.MeshStandardMaterial({ color: '#1a1030', side: THREE.BackSide, roughness: 1 }), [[0, 6, 0, '#ff3d8b', 160], [-8, 6, -5, '#19e3c6', 120], [8, 6, -5, '#7b5cff', 120]]);
    r.dark = true;
    const tiles = new THREE.InstancedMesh(new THREE.BoxGeometry(1.45, .1, 1.45), new THREE.MeshStandardMaterial({ color: '#fff', emissive: '#fff', emissiveIntensity: .9, roughness: .3 }), 64);
    const o = new THREE.Object3D(); let k = 0;
    for (let a = 0; a < 8; a++) for (let b = 0; b < 8; b++) { o.position.set(-5.6 + a * 1.6, .05, -6 + b * 1.6); o.updateMatrix(); tiles.setMatrixAt(k, o.matrix); tiles.setColorAt(k++, new THREE.Color('#ff3d8b')); }
    r.g.add(tiles); r.tiles = tiles;
    const ball = new THREE.Mesh(new THREE.IcosahedronGeometry(.9, 1), new THREE.MeshStandardMaterial({ color: '#ddd', metalness: .9, roughness: .15, flatShading: true, emissive: '#555' })); ball.position.set(0, 5.6, -.4); r.g.add(ball); r.ball = ball;
    r.beams = [];
    for (let b = 0; b < 4; b++) { const c = new THREE.Mesh(new THREE.ConeGeometry(1.4, 6.5, 16, 1, true), new THREE.MeshBasicMaterial({ color: ['#ff3d8b', '#19e3c6', '#ffe14d', '#7b5cff'][b], transparent: true, opacity: .18, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })); c.geometry.translate(0, -3.25, 0); const p = new THREE.Group(); p.position.set(-9 + b * 6, 6.9, -9); p.add(c); r.g.add(p); r.beams.push(p); }
    // DJ booth
    rb(r, 6, 1.4, 1.8, mat('#111'), 0, .7, -9.3);
    box(5.6, .3, .05, mat('#000', { emissive: '#19e3c6', emissiveIntensity: 2 }), 0, 1.2, -8.38, r.g);
    npcAt(r, 0, -10.2, 0, 'jump', '#ff3d8b', .9);
    const dj = new THREE.Mesh(new THREE.PlaneGeometry(10, 2.5), new THREE.MeshBasicMaterial({ map: signTex('NEON CLUB', null, '#140822', '#ff3d8b', true) })); dj.position.set(0, 4.4, -10.95); r.g.add(dj);
    // bar
    rb(r, 1.4, 1.2, 9, mat('#2a1846', { emissive: '#3a0a3a' }), 11, .6, 3);
    for (let b2 = 0; b2 < 10; b2++) box(.18, .5, .18, mat(pick(['#19e3c6', '#ff3d8b', '#ffe14d', '#7dffb0']), { emissive: pick(['#19e3c6', '#ff3d8b', '#ffe14d']), emissiveIntensity: .8 }), 12.6, 1.8, -1 + b2 * .9, r.g);
    rb(r, .4, 3, 10, mat('#140822'), 12.8, 1.5, 3, false);
    npcAt(r, 12.2, 3, -Math.PI / 2, 'idle', '#19e3c6');
    interacts.push({ loc: 'disco', pos: at(r, 9.2, 3), r: 2.4, label: 'Bar', fn: () => openMenu('Bar', 'Was darf es sein?', [['Neon-Cocktail (alkoholfrei)', 8, () => { stats.fun = Math.min(100, stats.fun + 15); toast('Spaß +15'); }], ['Energy-Mate', 4, () => eat(20, 'Energy-Mate getrunken')], ['Wasser', 2, () => eat(6, 'Wasser getrunken')]]) });
    interacts.push({ loc: 'disco', pos: at(r, 0, -1), r: 3.5, label: 'Tanzen', fn: () => train('Tanzen', 'fun', 12, 6) });
    interacts.push({ loc: 'disco', pos: at(r, 0, -7.6), r: 2, label: 'DJ: Song wechseln', fn: () => { music.song = (music.song + 1) % 3; toast('Neuer Track: ' + ['Neon Nights', 'Bay Bounce', 'Sunset Drive'][music.song]); } });
    r.dancers = [];
    for (let d = 0; d < 7; d++) r.dancers.push(npcAt(r, -4.5 + rnd() * 9, -5 + rnd() * 8, rnd() * 6, 'jump', pick(['#ff9ecb', '#9ee8ff', '#ffe08a', '#c3a6ff', '#a6ffcf']), .7 + rnd() * .5));
    // lounge
    rb(r, 6, .6, 1.6, mat('#ff3d8b'), -9, .3, 7); rb(r, 1.6, .6, 4, mat('#ff3d8b'), -11.8, .3, 4.5);
  }
  // --- KIOSK
  {
    const r = room('kiosk', 2, 12, 10, 4.5, mat('#d9d0bf'), new THREE.MeshStandardMaterial({ color: '#f4ecd8', side: THREE.BackSide }), [[0, 4, 0, '#fff4e0', 25], [-3, 4, -2, '#fff', 10], [3, 4, -2, '#fff', 10]]);
    shelves(r, -5.4, 0, Math.PI / 2, 6); shelves(r, 5.4, 0, -Math.PI / 2, 6);
    rb(r, 4, 1.1, 1, mat('#2a9d8f'), 0, .55, -2.2);
    npcAt(r, 0, -3.4, 0, 'idle', '#a6ffcf');
    rb(r, 2, 2.4, .9, mat('#ddd'), -3.2, 1.2, -4.4); box(1.8, 2, .05, mat('#9fd8ff', { emissive: '#bfe8ff', emissiveIntensity: .6 }), -3.2, 1.2, -3.93, r.g);
    interacts.push({ loc: 'kiosk', pos: at(r, 0, -.6), r: 2.2, label: 'Kasse', fn: () => openMenu('Kiosk 24', 'Alles, was man unterwegs braucht.', [
      ['Cola', 2, () => eat(10, 'Cola getrunken')], ['Chips', 3, () => eat(14, 'Chips gegessen')], ['Döner', 6, () => eat(40, 'Döner gegessen. Lecker!')],
      ['Rubbellos', 2, scratch], ['Zeitung', 1.5, news], ['Lieferjob annehmen', 0, startJob]]) });
  }
  // --- BANK
  {
    const r = room('bank', 3, 26, 20, 8, mat('#e9e4da', { roughness: .25 }), new THREE.MeshStandardMaterial({ color: '#efe9dc', side: THREE.BackSide }), [[0, 7, 0, '#fff4e0', 60], [-8, 7, -4, '#fff', 30], [8, 7, -4, '#fff', 30]]);
    for (const x of [-9, -3, 3, 9]) for (const z of [-2, 6]) { cyl(.55, .6, 8, mat('#f6f3ec'), x, 4, z, r.g, 20); addBoxC('bank', r.base.x + x, r.base.z + z, .6, .6); }
    rb(r, 18, 1.2, 1, mat('#5b3a29'), 0, .6, -5);
    rb(r, 18, 1.6, .05, mat('#cfe7ff', { transparent: true, opacity: .25, roughness: .05 }), 0, 2, -5, false);
    for (const x of [-6, 0, 6]) npcAt(r, x, -6.2, 0, 'idle', pick(['#1d3557', '#457b9d', '#e9c46a']));
    const vault = cyl(2.2, 2.2, .6, mat('#9aa3ad', { metalness: .8, roughness: .3 }), 0, 2.6, -9.6, r.g, 32); vault.rotation.x = Math.PI / 2;
    const wheel = cyl(.7, .7, .3, mat('#c9ced4', { metalness: .9, roughness: .2 }), 0, 2.6, -9.2, r.g, 6); wheel.rotation.x = Math.PI / 2;
    const st = new THREE.Mesh(new THREE.PlaneGeometry(9, 2.2), new THREE.MeshBasicMaterial({ map: signTex('STADTBANK', 'Ihr Geld in guten Händen', '#1d3557', '#f1d18a') })); st.position.set(0, 6.4, -9.9); r.g.add(st);
    const bankMenu = () => openMenu('Stadtbank', `Kontostand: ${fmt(stats.bank)} · 1 % Zinsen pro Minute`, [
      ['100 € einzahlen', 0, () => transfer(100)], ['Alles einzahlen', 0, () => transfer(stats.cash)],
      ['100 € abheben', 0, () => transfer(-100)], ['Alles abheben', 0, () => transfer(-stats.bank)]]);
    interacts.push({ loc: 'bank', pos: at(r, 0, -3.4), r: 3.5, label: 'Schalter', fn: bankMenu });
    rb(r, 1, 2, .8, mat('#1d3557'), 11, 1, 7); box(.7, .5, .05, mat('#000', { emissive: '#7dffb0', emissiveIntensity: .7 }), 11, 1.5, 6.58, r.g);
    interacts.push({ loc: 'bank', pos: at(r, 11, 5.6), r: 1.8, label: 'Geldautomat', fn: bankMenu });
    interacts.push({ loc: 'bank', pos: at(r, 0, -7.6), r: 2, label: 'Tresor ansehen', fn: () => toast('Der Tresor ist zeitgesteuert verschlossen.') });
  }
  // --- TANKE shop
  {
    const r = room('tanke', 4, 14, 10, 4.5, mat('#e6e6e6', { roughness: .4 }), new THREE.MeshStandardMaterial({ color: '#fafafa', side: THREE.BackSide }), [[0, 4, 0, '#ffffff', 25], [-4, 4, -2, '#fff', 10], [4, 4, -2, '#fff', 10]]);
    shelves(r, -6.4, 1.5, Math.PI / 2, 4.5); shelves(r, 6.4, 1.5, -Math.PI / 2, 4); shelves(r, 2, -1.5, 0, 4);
    rb(r, 4, 1.1, 1, mat('#e63946'), -3.5, .55, -2.6);
    npcAt(r, -3.5, -3.8, 0, 'idle', '#ffadad');
    rb(r, 1, 1.6, .8, mat('#333'), 5.6, .8, -4.2); box(.6, .3, .05, mat('#000', { emissive: '#ffb347', emissiveIntensity: .8 }), 5.6, 1.3, -3.78, r.g);
    interacts.push({ loc: 'tanke', pos: at(r, -3.5, -1.1), r: 2.2, label: 'Kasse', fn: () => openMenu('TANKE Shop', 'Kaffee, Snacks, Kleinkram.', [['Kaffee', 2.5, () => eat(15, 'Kaffee getrunken')], ['Sandwich', 4, () => eat(25, 'Sandwich gegessen')], ['Kanister (10 L)', 21, () => { const c = cars[playerCarIdx]; c.fuel = Math.min(60, c.fuel + 10); toast('Kanister ins Auto gekippt: +10 L'); }], ['Duftbaum', 2, () => toast('Duftbaum „Neon Vanille“ gekauft')]]) });
    interacts.push({ loc: 'tanke', pos: at(r, 5.6, -2.8), r: 1.8, label: 'Kaffeeautomat', fn: () => openMenu('Kaffeeautomat', '', [['Espresso', 1.5, () => eat(10, 'Espresso!')], ['Cappuccino', 2.5, () => eat(15, 'Cappuccino getrunken')]]) });
  }
}
function buildJail() {
  const r = room('jail', 5, 10, 8, 4, mat('#7d7d7a', { roughness: 1 }), new THREE.MeshStandardMaterial({ color: '#b8b4aa', side: THREE.BackSide, roughness: 1 }), [[0, 3.6, 0, '#e8f0ff', 25], [0, 3.6, -2, '#e8f0ff', 0], [0, 3.6, 2, '#e8f0ff', 0]], true);
  for (let x = -4.6; x <= 4.6; x += .4) cyl(.03, .03, 4, mat('#555', { metalness: .8, roughness: .4 }), x, 2, 3.7, r.g, 6);
  interacts.push({ loc: 'jail', admin: true, pos: r.base.clone().add(new V3(0, 0, 2.2)), r: 2.4, label: 'Bannraum verlassen (Chef)', fn: () => { if (!net.admin) return; fade(() => { applyLocation('out'); player.pos.copy(player.outsidePos?.pos || shopDoors.bank.pos); player.y = .15; camYaw = player.yaw; }); } });
  rb(r, 2.2, .45, .9, mat('#6b4a2b'), -3.5, .25, -3.3); rb(r, .5, .45, .5, mat('#ddd'), 3.8, .25, -3.4);
  const st = new THREE.Mesh(new THREE.PlaneGeometry(4, 1), new THREE.MeshBasicMaterial({ map: signTex('BANNRAUM', 'Warte auf den Chef', '#3a0d0d', '#ff6b6b') })); st.position.set(0, 3, -3.95); r.g.add(st);
}
function shelves(r, x, z, rot, len) {
  const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = rot; r.g.add(g);
  box(len, 2.2, .7, mat('#8d99ae'), 0, 1.1, 0, g);
  const cols = ['#e63946', '#ffb703', '#2a9d8f', '#8ecae6', '#f4a261', '#9b5de5', '#06d6a0'];
  for (let lv = 0; lv < 3; lv++) for (let k = -len / 2 + .3; k < len / 2 - .2; k += .32) box(.26, .35, .25, mat(pick(cols)), k, .55 + lv * .62, .42, g);
  const hx = Math.abs(Math.cos(rot)) > .5 ? len / 2 : .5, hz = Math.abs(Math.cos(rot)) > .5 ? .5 : len / 2;
  addBoxC(r.id, r.base.x + x, r.base.z + z, hx, hz);
}

// ---------------------------------------------------------------- sea, bridge, island villa, winter
const SHORE = 262, WATER_Y = -2.4, BR_END = 652, ISL = { x0: 652, x1: 812, z0: -80, z1: 80 }, VILLA = new V3(748, 0, 0);
const onBridge = (x, z) => x >= SHORE - 1 && x <= BR_END + 1 && Math.abs(z) < 9.2;
const onIsland = (x, z) => x >= ISL.x0 && x <= ISL.x1 && z >= ISL.z0 && z <= ISL.z1;
const isWinter = () => curEvent === 'winter';
function waterAt(x, z) { return x > SHORE && !onBridge(x, z) && !onIsland(x, z); }
const groundMats = []; // ground materials that get snow in the winter event
const regGround = (m, w) => { const t = w.clone(); if (m.map) t.repeat.copy(m.map.repeat); t.needsUpdate = true; groundMats.push({ m, map: m.map, bump: m.bumpMap || null, w: t }); };
function normalTex(size, waves) { // procedural water normal map (tileable sum of waves)
  const c = document.createElement('canvas'); c.width = c.height = size; const g = c.getContext('2d'); const img = g.createImageData(size, size);
  const hgt = (x, y) => { let v = 0; for (const [a, b, amp, ph] of waves) v += amp * Math.sin((a * x + b * y) * 2 * Math.PI / size + ph); return v; };
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const dx = hgt(x + 1, y) - hgt(x - 1, y), dy = hgt(x, y + 1) - hgt(x, y - 1); const nx = -dx, ny = -dy, nz = 1, l = Math.hypot(nx, ny, nz); const i = (y * size + x) * 4;
    img.data[i] = (nx / l * .5 + .5) * 255; img.data[i + 1] = (ny / l * .5 + .5) * 255; img.data[i + 2] = (nz / l * .5 + .5) * 255; img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0); const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}
const snowTex = canvasTex(256, 256, (g, w, h) => { noiseFill(g, w, h, '#eef3f9', 6, 2500); specks(g, w, h, 500, ['#d6e2ef', '#ffffff', '#c9d6e6'], 1, 3); }, [1, 1]);
const slushTex = canvasTex(512, 512, (g, w, h) => { noiseFill(g, w, h, '#d9e0e8', 8, 5000); specks(g, w, h, 900, ['#c3ccd6', '#f4f7fb', '#aeb8c4'], 1, 3); }, [1, 1]);
let water, waterN, snow, ripple;
function buildSea() {
  const sea = new THREE.Group(); scene.add(sea);
  // road from the city edge to the shore
  const rl = SHORE - (EXT + RW); const road = new THREE.Mesh(new THREE.PlaneGeometry(rl, 2 * RW), new THREE.MeshStandardMaterial({ map: asphaltTex.clone(), roughness: .92 }));
  road.material.map.repeat.set(rl / 14, 1); road.material.map.needsUpdate = true; road.rotation.x = -Math.PI / 2; road.position.set(EXT + RW + rl / 2, .004, 0); road.receiveShadow = true; sea.add(road); regGround(road.material, slushTex);
  // promenade + quay wall along the shore
  const prom = new THREE.Mesh(new THREE.PlaneGeometry(16, 2400), new THREE.MeshStandardMaterial({ map: plazaTex.clone(), roughness: 1 })); prom.material.map.repeat.set(1.5, 220); prom.material.map.needsUpdate = true;
  prom.rotation.x = -Math.PI / 2; prom.position.set(SHORE - 8, .006, 0); prom.receiveShadow = true; sea.add(prom); regGround(prom.material, snowTex);
  const stone = mat('#8f8a80', { roughness: .95 });
  box(1.2, 10, 2400, stone, SHORE + .6, -5, 0, sea);
  for (let z = -300; z <= 300; z += 16) if (Math.abs(z) > 14) { cyl(.06, .06, 1.1, mat('#cfd6dc', { metalness: .8, roughness: .3 }), SHORE - .3, .55, z, sea, 6); }
  // the sea: deep blue, glossy, reflecting the sky, two scrolling wave layers
  waterN = normalTex(256, [[1, 2, 1.2, 0], [3, -1, .8, 1], [-2, 3, .6, 2], [5, 4, .35, .5], [-6, 2, .3, 3], [9, -7, .18, 1.2]]);
  waterN.repeat.set(90, 160);
  const wm = new THREE.MeshPhysicalMaterial({ color: '#0d4f6b', roughness: .06, metalness: 0, normalMap: waterN, normalScale: new THREE.Vector2(.55, .55), clearcoat: 1, clearcoatRoughness: .08, envMapIntensity: 1.25, transparent: true, opacity: .93 });
  water = new THREE.Mesh(new THREE.PlaneGeometry(1500, 2400), wm); water.rotation.x = -Math.PI / 2; water.position.set(SHORE + 750, WATER_Y, 0); water.receiveShadow = true; sea.add(water);
  const bed = new THREE.Mesh(new THREE.PlaneGeometry(1500, 2400), mat('#3b6f73', { roughness: 1 })); bed.rotation.x = -Math.PI / 2; bed.position.set(SHORE + 750, WATER_Y - 6, 0); sea.add(bed);
  // bridge: deck, sidewalks, railings with lamps, pillars and two suspension towers
  const L = BR_END - SHORE, mid = (SHORE + BR_END) / 2;
  box(L, 1.6, 18, mat('#9aa0a6', { roughness: .8 }), mid, -.8, 0, sea);
  const deck = new THREE.Mesh(new THREE.PlaneGeometry(L, 14), new THREE.MeshStandardMaterial({ map: asphaltTex.clone(), roughness: .9 })); deck.material.map.repeat.set(L / 14, 1); deck.material.map.needsUpdate = true;
  deck.rotation.x = -Math.PI / 2; deck.position.set(mid, .01, 0); deck.receiveShadow = true; sea.add(deck); regGround(deck.material, slushTex);
  for (const s of [-1, 1]) {
    box(L, .25, 2, mat('#c9c4b8'), mid, .12, s * 8, sea);
    box(L, .12, .12, mat('#e8eef2', { metalness: .7, roughness: .3 }), mid, 1.15, s * 9, sea);
    addBox('out', SHORE - 1, BR_END + 1, s > 0 ? 8.9 : -9.6, s > 0 ? 9.6 : -8.9);
    for (let x = SHORE + 4; x < BR_END; x += 8) cyl(.06, .06, 1.15, mat('#e8eef2', { metalness: .7, roughness: .3 }), x, .58, s * 9, sea, 6);
    for (let x = SHORE + 15; x < BR_END; x += 30) { cyl(.1, .12, 6, mat('#555b61', { metalness: .6 }), x, 3, s * 9.3, sea, 8); box(.5, .25, 1.4, LAMP_MAT, x, 6, s * 8.8, sea); }
  }
  for (let x = SHORE + 25; x < BR_END; x += 40) for (const s of [-1, 1]) cyl(1.1, 1.3, 12, mat('#8c8f93', { roughness: .9 }), x, -7.4, s * 5, sea, 12);
  for (let x = SHORE + 6; x < BR_END - 4; x += 7) box(.2, .02, 3, mat('#f2f2f2'), x, .02, 0, sea).rotation.y = Math.PI / 2;
  const towerM = mat('#c0392b', { roughness: .6, metalness: .2 }); const tx = [SHORE + 110, SHORE + 280];
  for (const x of tx) { for (const s of [-1, 1]) { box(1.6, 38, 1.6, towerM, x, 17, s * 10.4, sea); addBoxC('out', x, s * 10.4, 1, 1); } box(1.6, 2, 22.4, towerM, x, 34, 0, sea); box(1.6, 1.4, 22.4, towerM, x, 22, 0, sea); }
  const cableM = mat('#d0d4d8', { metalness: .8, roughness: .35 });
  for (const s of [-1, 1]) {
    const pts = []; const xa = SHORE + 10, xb = BR_END - 10;
    const yAt = x => x < tx[0] ? 1.5 + (x - xa) / (tx[0] - xa) * 34 : x > tx[1] ? 35.5 - (x - tx[1]) / (xb - tx[1]) * 34 : 6 + Math.pow((x - (tx[0] + tx[1]) / 2) / ((tx[1] - tx[0]) / 2), 2) * 29.5;
    for (let x = xa; x <= xb; x += 6) pts.push(new V3(x, yAt(x), s * 10.4));
    const cab = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 120, .18, 6), cableM); sea.add(cab);
    for (let x = xa + 6; x < xb; x += 8) { const hy = yAt(x); if (hy > 2) cyl(.04, .04, hy - 1.1, cableM, x, 1.1 + (hy - 1.1) / 2, s * 10.4, sea, 4); }
  }
  // island with sand beach, lawn, palms and the Chef villa
  const iw = ISL.x1 - ISL.x0, idp = ISL.z1 - ISL.z0, icx = (ISL.x0 + ISL.x1) / 2;
  box(iw, 10, idp, mat('#d8c59a', { roughness: 1 }), icx, -5.02, 0, sea);
  const lawn = new THREE.Mesh(new THREE.PlaneGeometry(iw - 24, idp - 24), new THREE.MeshStandardMaterial({ map: parkTex.clone(), roughness: 1 })); lawn.material.map.repeat.set(10, 10); lawn.material.map.needsUpdate = true;
  lawn.rotation.x = -Math.PI / 2; lawn.position.set(icx, .01, 0); lawn.receiveShadow = true; sea.add(lawn); regGround(lawn.material, snowTex);
  const path = new THREE.Mesh(new THREE.PlaneGeometry(VILLA.x - 14 - ISL.x0, 8), new THREE.MeshStandardMaterial({ map: plazaTex.clone(), roughness: 1 })); path.rotation.x = -Math.PI / 2; path.position.set((ISL.x0 + VILLA.x - 14) / 2, .02, 0); sea.add(path);
  for (let k = 0; k < 14; k++) { const a = k / 14 * Math.PI * 2; const p = makePalm(7 + rnd() * 3); p.position.set(icx + Math.cos(a) * 66, 0, Math.sin(a) * 66); if (Math.abs(p.position.z) > 10 || p.position.x > icx) sea.add(p); }
  // villa: white modern house, glass front, gold sign
  const vg = new THREE.Group(); vg.position.copy(VILLA); sea.add(vg);
  const white = mat('#f4f1ea', { roughness: .6 }), glass = new THREE.MeshPhysicalMaterial({ color: '#9fc7d8', roughness: .05, metalness: .1, transparent: true, opacity: .55, envMapIntensity: 1.5 });
  box(28, 6, 22, white, 0, 3, 0, vg); box(20, 5, 16, white, 3, 8.5, 0, vg); box(30, .5, 24, mat('#2c2c2c'), 0, 6.1, 0, vg); box(22, .5, 18, mat('#2c2c2c'), 3, 11.2, 0, vg);
  box(.2, 4.6, 16, glass, -14.05, 2.6, 0, vg); box(.2, 3.8, 12, glass, -7.05, 8.4, 0, vg);
  box(.3, 4, 4, mat('#1a1a1a', { metalness: .5 }), -14.1, 2, 0, vg);
  const gold = mat('#e0b23c', { metalness: 1, roughness: .25, emissive: '#5a3c00', emissiveIntensity: .4 });
  const sg = new THREE.Mesh(new THREE.PlaneGeometry(10, 2.5), new THREE.MeshStandardMaterial({ map: signTex('CHEF VILLA', 'Nur Chef & Admins', '#14110a', '#f1c84b', true), emissive: '#ffffff', emissiveIntensity: .35 }));
  sg.material.emissiveMap = sg.material.map; sg.position.set(-14.4, 5, 0); sg.rotation.y = -Math.PI / 2; vg.add(sg);
  for (const s of [-1, 1]) { cyl(.5, .5, 5.5, gold, -16, 2.75, s * 4, vg); }
  const pool = new THREE.Mesh(new THREE.PlaneGeometry(10, 18), new THREE.MeshPhysicalMaterial({ color: '#2bb6d6', roughness: .05, normalMap: waterN, normalScale: new THREE.Vector2(.3, .3), clearcoat: 1, emissive: '#0a4a5a', emissiveIntensity: .4 }));
  pool.rotation.x = -Math.PI / 2; pool.position.set(VILLA.x + 22, .03, 0); sea.add(pool); box(11, .3, 19, white, VILLA.x + 22, -.1, 0, sea);
  addBoxC('out', VILLA.x, 0, 14, 11);
  const door = new V3(VILLA.x - 16.6, 0, 0); shopDoors.villa = { pos: door, n: new V3(-1, 0, 0) };
  interacts.push({ loc: 'out', pos: door, r: 3, label: 'Chefvilla betreten (nur Chef & Admins)', fn: () => net.admin ? enterShop('villa') : toast('Die Chefvilla ist nur für den Chef und Admins.', '#ffb347') });
  // villa interior
  const r = room('villa', 6, 24, 18, 5.5, new THREE.MeshPhysicalMaterial({ color: '#f2efe9', roughness: .15, clearcoat: .6 }), new THREE.MeshStandardMaterial({ color: '#ede6da', side: THREE.BackSide, roughness: .7 }), [[0, 5, 0, '#fff1d6', 60], [-7, 4.5, -4, '#ffd28a', 25], [7, 4.5, -4, '#ffd28a', 25]]);
  rb(r, 6, .9, 2.4, mat('#1d1d1f', { roughness: .5 }), -6, .45, -5); rb(r, 2.4, .9, 2.4, mat('#1d1d1f', { roughness: .5 }), -9.6, .45, -2.8);
  box(7, 3.4, .15, mat('#050505', { emissive: '#2a6cff', emissiveIntensity: .35 }), -6, 2.4, -8.9, r.g);
  rb(r, 1.6, 2.4, 1.6, gold, 8, 1.2, -6); box(1, 1.4, 1, gold, 8, 3.1, -6, r.g);
  rb(r, 6, 1.1, 1, mat('#3b2a1a', { roughness: .4 }), 6, .55, 2); for (let k = 0; k < 5; k++) box(.15, .45, .15, mat(pick(['#2d6a4f', '#9d0208', '#ffba08'])), 3.6 + k * 1.1, 1.33, 2, r.g);
  const rug = new THREE.Mesh(new THREE.PlaneGeometry(9, 6), mat('#7a1f2b', { roughness: 1 })); rug.rotation.x = -Math.PI / 2; rug.position.set(-5, .01, -2); r.g.add(rug);
  npcAt(r, 6, 3.4, Math.PI, 'idle', '#1d1d1f');
  interacts.push({ loc: 'villa', pos: at(r, 6, 3.2), r: 2.4, label: 'Champagner-Bar', fn: () => openMenu('Champagner-Bar', 'Geht aufs Haus, Chef.', [['Champagner', 0, () => { stats.fun = Math.min(100, stats.fun + 15); toast('Prost! Spaß +15', '#f1c84b'); }], ['Espresso', 0, () => eat(20, 'Espresso vom Butler')]]) });
  interacts.push({ loc: 'villa', pos: at(r, 8, -4.4), r: 2.2, label: 'Goldene Statue', fn: () => toast('Eine Statue von dir. Aus purem Gold.', '#f1c84b') });
  interacts.push({ loc: 'villa', pos: at(r, -6, -3), r: 3, label: 'Fernsehen', fn: () => { stats.fun = Math.min(100, stats.fun + 8); toast('Du schaust Neon-News. Spaß +8'); } });
  // falling snow (winter event), ripple ring for swimming
  const n = 4000, sp = new Float32Array(n * 3); for (let i = 0; i < n; i++) { sp[i * 3] = (Math.random() - .5) * 120; sp[i * 3 + 1] = Math.random() * 50; sp[i * 3 + 2] = (Math.random() - .5) * 120; }
  const sgeo = new THREE.BufferGeometry(); sgeo.setAttribute('position', new THREE.BufferAttribute(sp, 3));
  snow = new THREE.Points(sgeo, new THREE.PointsMaterial({ color: '#ffffff', size: .22, transparent: true, opacity: .9, depthWrite: false })); snow.visible = false; snow.frustumCulled = false; scene.add(snow);
  ripple = new THREE.Mesh(new THREE.RingGeometry(.6, .85, 32), new THREE.MeshBasicMaterial({ color: '#e8f6ff', transparent: true, opacity: .5, depthWrite: false })); ripple.rotation.x = -Math.PI / 2; ripple.visible = false; scene.add(ripple);
}
function applyWinter(on) {
  for (const g of groundMats) { g.m.map = on ? g.w : g.map; g.m.bumpMap = on ? null : g.bump; g.m.needsUpdate = true; }
  if (ROOF) { ROOF.userData.map ||= ROOF.map; ROOF.map = on ? snowTex : ROOF.userData.map; ROOF.needsUpdate = true; }
  const wm = water.material; wm.color.set(on ? '#d4ecf7' : '#0d4f6b'); wm.roughness = on ? .25 : .06; wm.opacity = on ? 1 : .93; wm.normalScale.set(on ? .08 : .55, on ? .08 : .55);
  snow.visible = on;
}
function updateSea(dt) {
  const t = performance.now() / 1000;
  waterN.offset.set(t * .006, t * .004); sky.position.set(camera.position.x, 0, camera.position.z);
  if (snow.visible) { const p = snow.geometry.attributes.position, a = p.array, c = camera.position; for (let i = 0; i < a.length; i += 3) { a[i + 1] -= dt * (2.2 + (i % 7) * .15); a[i] += Math.sin(t + i) * dt * .3; if (a[i + 1] < 0) a[i + 1] += 50; } p.needsUpdate = true; snow.position.set(Math.round(c.x / 4) * 4, c.y - 20, Math.round(c.z / 4) * 4); }
  const me = player; ripple.visible = !!me.swim && me.loc === 'out';
  if (ripple.visible) { ripple.position.set(me.pos.x, WATER_Y + .03, me.pos.z); const s = 1 + (t * 1.5 % 1) * .8; ripple.scale.set(s, s, s); ripple.material.opacity = .55 - (t * 1.5 % 1) * .4; }
}

// ---------------------------------------------------------------- characters
const SKIN = ['#f1c27d', '#e0ac69', '#c68642', '#8d5524', '#ffdbac', '#a8693a'], HAIR = ['#2b1d14', '#4a2f1b', '#0e0e0e', '#b5895a', '#7a4b2a', '#d9c27a', '#8a8a8a'], PANTS = ['#1f2a44', '#2e2e2e', '#4b4f54', '#5a4632', '#253b2f', '#6b7280', '#2b3e5c'];
const capsule = (r, l, m, x, y, z, parent) => { const me = new THREE.Mesh(new THREE.CapsuleGeometry(r, l, 4, 10), m); me.position.set(x, y, z); me.castShadow = true; parent.add(me); return me; };
function makeCharacter(shirt, rng = Math.random) {
  const P = a => a[Math.floor(rng() * a.length)];
  const skin = new THREE.MeshStandardMaterial({ color: P(SKIN), roughness: .6 }), cloth = new THREE.MeshStandardMaterial({ color: shirt || P(['#d9d9d9', '#b23a48', '#3a6ea5', '#f2c14e', '#2a9d8f', '#ffffff', '#333']), roughness: .85 });
  const pants = new THREE.MeshStandardMaterial({ color: P(PANTS), roughness: .9 }), hair = new THREE.MeshStandardMaterial({ color: P(HAIR), roughness: .8 }), shoe = mat('#1a1a1a', { roughness: .6 });
  const root = new THREE.Group(); scene.add(root); const body = new THREE.Group(); root.add(body);
  const hips = new THREE.Group(); hips.position.y = .9; body.add(hips);
  const torso = capsule(.16, .3, cloth, 0, .33, 0, hips); torso.scale.set(1.05, 1, .62);
  box(.32, .16, .19, pants, 0, .02, 0, hips);
  cyl(.05, .055, .1, skin, 0, .66, 0, hips, 8);
  const head = new THREE.Mesh(new THREE.SphereGeometry(.112, 16, 12), skin); head.scale.set(.95, 1.12, 1.02); head.position.set(0, .79, .01); head.castShadow = true; hips.add(head);
  const hcap = new THREE.Mesh(new THREE.SphereGeometry(.12, 16, 8, 0, Math.PI * 2, 0, Math.PI / 1.9), hair); hcap.position.set(0, .81, -.005); hcap.scale.set(.98, 1.1, 1.06); hcap.rotation.x = -.25; hips.add(hcap);
  box(.025, .04, .03, skin, 0, .78, .115, hips);
  const legs = [], arms = [];
  for (const sx of [-1, 1]) {
    const hip = new THREE.Group(); hip.position.set(sx * .09, 0, 0); hips.add(hip); capsule(.075, .32, pants, 0, -.22, 0, hip);
    const knee = new THREE.Group(); knee.position.y = -.44; hip.add(knee); capsule(.06, .32, pants, 0, -.2, 0, knee); box(.1, .07, .24, shoe, 0, -.42, .045, knee);
    const sh = new THREE.Group(); sh.position.set(sx * .22, .56, 0); hips.add(sh); capsule(.055, .22, cloth, 0, -.15, 0, sh);
    const el = new THREE.Group(); el.position.y = -.3; sh.add(el); capsule(.045, .2, skin, 0, -.13, 0, el); const hand = new THREE.Mesh(new THREE.SphereGeometry(.05, 8, 6), skin); hand.position.y = -.28; el.add(hand);
    legs.push({ hip, knee, sx }); arms.push({ sh, el, sx });
  }
  let t = rng() * 10;
  const ch = { root, anim: 'idle', ts: 1,
    play(name, ts = 1) { ch.anim = name; ch.ts = ts; },
    mixer: { update(dt) {
      t += dt * Math.abs(ch.ts || 1); const a = ch.anim, dir = (ch.ts || 1) < 0 ? -1 : 1;
      let bob = 0;
      if (a === 'walk') { const ph = t * 5.2 * dir; legs.forEach((l, k) => { const s2 = Math.sin(ph + k * Math.PI); l.hip.rotation.x = s2 * .55; l.knee.rotation.x = Math.max(0, -Math.cos(ph + k * Math.PI)) * .8; }); arms.forEach((m, k) => { m.sh.rotation.x = -Math.sin(ph + k * Math.PI) * .45; m.sh.rotation.z = m.sx * .06; m.el.rotation.x = -.35; }); bob = Math.abs(Math.sin(ph)) * .04; }
      else if (a === 'jump') { const ph = t * 7; legs.forEach((l, k) => { l.hip.rotation.x = Math.sin(ph + k) * .25; l.knee.rotation.x = .3 + Math.sin(ph * 2) * .2; }); arms.forEach((m, k) => { m.sh.rotation.x = -2.5 + Math.sin(ph + k * 1.5) * .5; m.sh.rotation.z = m.sx * (.3 + Math.sin(ph) * .2); m.el.rotation.x = -.4; }); bob = Math.abs(Math.sin(ph)) * .09; body.rotation.y = Math.sin(ph * .5) * .3; }
      else { legs.forEach(l => { l.hip.rotation.x = 0; l.knee.rotation.x = 0; }); arms.forEach(m => { m.sh.rotation.x = Math.sin(t * 1.5) * .03; m.sh.rotation.z = m.sx * .08; m.el.rotation.x = -.12; }); bob = Math.sin(t * 2) * .006; body.rotation.y = 0; }
      if (a !== 'jump') body.rotation.y = 0;
      body.position.y = bob;
    } } };
  const roles = new Map([[skin, 'skin'], [cloth, 'cloth'], [pants, 'pants'], [hair, 'hair'], [shoe, 'shoe']]);
  const parts = []; root.traverse(o => { if (o.isMesh) parts.push([o, roles.get(o.material) || 'cloth', o.material]); });
  ch.look = '';
  ch.setLook = (sk, ice) => { const key = (ice ? 'ice' : '') + '|' + (sk || 'normal'); if (ch.look === key) return; ch.look = key; ch.ice = !!ice;
    for (const [o, role, base] of parts) o.material = ice ? ICE : (SKINS[sk]?.[role] || base); };
  return ch;
}
// skins: role -> material (missing role keeps the person's own look)
const M2 = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: .7, ...o });
const GOLD = M2('#e0b23c', { metalness: 1, roughness: .22 });
const SKINS = {
  normal: {},
  gold: { skin: GOLD, cloth: GOLD, pants: GOLD, hair: GOLD, shoe: GOLD },
  neon: { cloth: M2('#200a2e', { emissive: '#ff2d95', emissiveIntensity: 1.4 }), pants: M2('#08202a', { emissive: '#19e3ff', emissiveIntensity: 1.2 }), shoe: M2('#111', { emissive: '#ffe14d', emissiveIntensity: 1 }), hair: M2('#1a0a2a', { emissive: '#b14dff', emissiveIntensity: 1 }) },
  polizei: { cloth: M2('#27466e'), pants: M2('#141c2b'), shoe: M2('#0a0a0a', { roughness: .3 }) },
  anzug: { cloth: M2('#15171a', { roughness: .5 }), pants: M2('#15171a', { roughness: .5 }), shoe: M2('#2a1608', { roughness: .25 }) },
  sportler: { cloth: M2('#e4572e'), pants: M2('#222'), shoe: M2('#f4f4f4') },
  astronaut: { cloth: M2('#f2f2f2'), pants: M2('#e8e8e8'), shoe: M2('#9aa0a6'), hair: M2('#cfd8e3', { metalness: .6, roughness: .2 }) },
};
const SKIN_NAMES = { normal: 'Normal', gold: 'Gold', neon: 'Neon', polizei: 'Polizei', anzug: 'Anzug', sportler: 'Sportler', astronaut: 'Astronaut' };
const ICE = new THREE.MeshPhysicalMaterial({ color: '#bfe9ff', roughness: .08, metalness: .1, clearcoat: 1, emissive: '#3a7fb0', emissiveIntensity: .35, transparent: true, opacity: .9 });
function setCarIce(c, on) {
  if (!!c.iced === on) return; c.iced = on;
  c.g.traverse(o => { if (!o.isMesh) return; if (on) { o.userData.base = o.material; o.material = ICE; } else if (o.userData.base) o.material = o.userData.base; });
}
function hashRng(str) { let h = 2166136261; for (const c of String(str)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); let st = h >>> 0; return () => { st = st + 0x6D2B79F5 | 0; let x = Math.imul(st ^ st >>> 15, 1 | st); x = x + Math.imul(x ^ x >>> 7, 61 | x) ^ x; return ((x ^ x >>> 14) >>> 0) / 4294967296; }; }

// ---------------------------------------------------------------- cars
const cars = [];
function makeCar(key, color, x, z, heading) {
  const g = new THREE.Group(); scene.add(g);
  const m = makeSedan(color); m.rotation.y = CAR_ROT; g.add(m);
  const wheels = {}; ['wheel-front-left', 'wheel-front-right', 'wheel-back-left', 'wheel-back-right'].forEach(n => { const w = m.getObjectByName(n); if (w) { w.rotation.order = 'YXZ'; wheels[n] = w; } });
  const c = { g, model: m, wheels, pos: new V3(x, 0, z), vel: new V3(), heading, yawRate: 0, steer: 0, spin: 0, fuel: 40, y: 0, drift: 0, key, color };
  g.position.copy(c.pos); g.rotation.y = heading; cars.push(c); return c;
}
let playerCarIdx = 0;
const traffic = [];

// ---------------------------------------------------------------- pedestrians
const peds = [];
const RING = S - 18;
function ringPoint(p, out) {
  const L = RING * 4; let s = ((p.s % L) + L) % L; const seg = Math.floor(s / RING), t = s - seg * RING;
  const x0 = p.bi * S + 9, z0 = p.bj * S + 9, x1 = x0 + RING, z1 = z0 + RING;
  const P = [[x0 + t, z0, 1, 0, 0, -1], [x1, z0 + t, 0, 1, 1, 0], [x1 - t, z1, -1, 0, 0, 1], [x0, z1 - t, 0, -1, -1, 0]][seg];
  out.pos.set(P[0], .15, P[1]); out.dx = P[2] * p.dir; out.dz = P[3] * p.dir; out.nx = P[4]; out.nz = P[5];
  return out;
}
function spawnPeds(n) {
  const tints = ['#ff9ecb', '#9ee8ff', '#ffe08a', '#c3a6ff', '#a6ffcf', '#ffb38a', '#d0d0d0', '#8ab4ff'];
  for (let k = 0; k < n; k++) {
    const ch = makeCharacter(pick(tints));
    const p = { ch, bi: Math.floor(rnd() * 6) - 3, bj: Math.floor(rnd() * 6) - 3, s: rnd() * RING * 4, dir: rnd() < .5 ? 1 : -1, speed: 1.3 + rnd() * .9, state: 'walk', t: 0, off: 0, tmp: { pos: new V3() } };
    ch.play('walk', p.speed * .8); peds.push(p);
  }
}

// ---------------------------------------------------------------- player & state
const stats = { cash: 250, bank: 500, energy: 80, strength: 10, stamina: 10, fun: 20 };
const player = { pos: new V3(), yaw: 0, mode: 'car', loc: 'out', vy: 0, y: 0, busy: 0, ch: null, outsidePos: null };
let camYaw = 0, camPitch = 0.32, camOrbit = 0;
const keys = {};
let menuOpen = false, started = false, action = null, job = null;

// UI helpers
const fmt = v => (Math.round(v * 100) / 100).toLocaleString('de-DE', { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 }) + ' €';
function toast(t, col) { const d = document.createElement('div'); d.textContent = t; if (col) d.style.borderColor = col; $('toasts').append(d); setTimeout(() => d.remove(), 3300); }
function pay(p) { if (stats.cash < p) { toast('Nicht genug Bargeld! Hol Geld bei der Bank.', '#ff3d8b'); return false; } stats.cash -= p; return true; }
function eat(e, msg) { stats.energy = Math.min(100, stats.energy + e); toast(`${msg} · Energie +${e}`); }
function transfer(v) {
  if (v > 0) { v = Math.min(v, stats.cash); if (v <= 0) return toast('Kein Bargeld zum Einzahlen.'); stats.cash -= v; stats.bank += v; toast(`${fmt(v)} eingezahlt`); }
  else { v = Math.min(-v, stats.bank); if (v <= 0) return toast('Konto ist leer.'); stats.bank -= v; stats.cash += v; toast(`${fmt(v)} abgehoben`); }
}
function scratch() { const w = pick([0, 0, 0, 0, 1, 2, 2, 5, 10, 50]); stats.cash += w; toast(w ? `Rubbellos: ${w} € gewonnen!` : 'Rubbellos: leider eine Niete.', w ? '#7dffb0' : '#ff3d8b'); }
function news() { toast(pick(['Schlagzeile: „Neon Club feiert 10. Geburtstag“', 'Schlagzeile: „Stadtbank erhöht Zinsen“', 'Schlagzeile: „Drift-Videos aus der Innenstadt gehen viral“', 'Schlagzeile: „Neue Palmen für die Hafenstraße“'])); }
function openMenu(title, sub, items) {
  menuOpen = true; const el = $('menu');
  el.innerHTML = `<h2></h2><p></p>` + items.map((it, k) => `<button data-k="${k}"><b>${k + 1}  ${it[0]}</b><span>${it[1] ? fmt(it[1]) : ''}</span></button>`).join('') + `<button data-k="x"><b>Esc  Schließen</b><span></span></button>`;
  el.querySelector('h2').textContent = title; el.querySelector('p').textContent = sub;
  el.style.display = 'block';
  el._items = items;
  el.onclick = e => { const b = e.target.closest('button'); if (!b) return; choose(b.dataset.k); };
}
function choose(k) {
  const el = $('menu'); if (k === 'x') return closeMenu();
  const it = el._items[+k]; if (!it) return;
  if (it[1] && !pay(it[1])) return;
  closeMenu(); it[2](); updateHUD();
}
function closeMenu() { menuOpen = false; $('menu').style.display = 'none'; }
function train(label, stat, gain, cost) {
  if (stats.energy < cost) return toast('Zu erschöpft. Iss etwas im Kiosk oder an der Tanke!', '#ff3d8b');
  action = { label, t: 0, dur: 2.6, done: () => { stats.energy -= cost; stats[stat] = Math.min(100, stats[stat] + gain); toast(`${label} geschafft! ${({ strength: 'Kraft', stamina: 'Ausdauer', fun: 'Spaß' })[stat]} +${gain}`, '#7dffb0'); } };
}
function refuel() {
  const c = cars[playerCarIdx]; const need = 60 - c.fuel;
  if (need < 0.5) return toast('Der Tank ist schon voll.');
  const afford = Math.min(need, stats.cash / 1.89); if (afford < 0.5) return toast('Kein Bargeld zum Tanken!', '#ff3d8b');
  action = { label: 'Tanken …', t: 0, dur: 2, done: () => { c.fuel += afford; const cost = Math.round(afford * 1.89 * 100) / 100; stats.cash -= cost; toast(`${afford.toFixed(1)} L getankt für ${fmt(cost)}`, '#ffb347'); } };
}
function startJob() {
  if (job) return toast('Du hast schon einen Lieferjob.');
  const bi = Math.floor(rnd() * 6) - 3, bj = Math.floor(rnd() * 6) - 3; const side = Math.floor(rnd() * 4);
  const t = 16 + rnd() * 32; const P = [[bi * S + t, bj * S + 9], [bi * S + S - 9, bj * S + t], [bi * S + t, bj * S + S - 9], [bi * S + 9, bj * S + t]][side];
  const target = new V3(P[0], 0, P[1]); const dist = target.distanceTo(shopDoors.kiosk.pos);
  job = { target, reward: Math.round(30 + dist * .35), time: 25 + dist / 7 };
  beam.position.copy(target); beam.visible = true;
  toast(`Lieferjob: Paket zum Marker bringen (${job.reward} €)`, '#ffb347');
}
const beam = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.2, 60, 24, 1, true), new THREE.MeshBasicMaterial({ color: '#ffb347', transparent: true, opacity: .35, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
beam.geometry.translate(0, 30, 0); beam.visible = false; scene.add(beam);

// enter / exit shops
function fade(fn) { $('fade').style.opacity = 1; setTimeout(() => { fn(); $('fade').style.opacity = 0; }, 260); }
// --- frozen world & events (state comes from the admin)
let iceOn = false, curEvent = null;
function updateIce() {
  const on = !!net.state.frozen; if (on === iceOn) return; iceOn = on;
  for (const p of peds) p.ch.setLook(null, on);
  for (const n of roomNPCs) n.setLook(null, on);
  for (const c of traffic) setCarIce(c, on);
  $('frost').style.opacity = on && !net.admin ? 1 : 0;
}
const coins = []; const coinGeo = new THREE.CylinderGeometry(.55, .55, .12, 24); coinGeo.rotateX(Math.PI / 2);
const coinMat = new THREE.MeshStandardMaterial({ color: '#ffcf33', metalness: 1, roughness: .18, emissive: '#7a5200', emissiveIntensity: .6 });
function setEvent(ev, seedN) {
  if (curEvent === ev) return; curEvent = ev;
  coins.forEach(c => scene.remove(c)); coins.length = 0;
  if (ev === 'gold') {
    let st = (seedN | 0) || 1; const r = () => { st = st * 16807 % 2147483647; return st / 2147483647; };
    for (let k = 0; k < 45; k++) { const i = Math.floor(r() * 6) - 3, j = Math.floor(r() * 7) - 3; const along = i * S + 10 + r() * (S - 20); const c = new THREE.Mesh(coinGeo, coinMat); const lane = (r() < .5 ? -1 : 1) * (1.5 + r() * 4);
      if (r() < .5) c.position.set(along, 1.2, j * S + lane); else c.position.set(j * S + lane, 1.2, along);
      c.castShadow = true; scene.add(c); coins.push(c); }
    toast('GOLD-EVENT! Sammle die Goldmünzen in der Stadt: je 25 €', '#ffcf33');
  } else if (ev === 'neon') toast('NEON-EVENT! Die Stadt leuchtet die ganze Nacht.', '#ff2d95');
  else if (ev === 'winter') toast('WINTER-EVENT! Schnee und Eis überall. Vorsicht, glatt! Das Meer ist zugefroren.', '#bfe9ff');
  else toast('Event beendet.');
  $('evbanner').textContent = ev === 'gold' ? 'GOLD-EVENT · Münzen sammeln' : ev === 'neon' ? 'NEON-EVENT' : ev === 'winter' ? 'WINTER-EVENT · Glatteis' : '';
  if (water) applyWinter(ev === 'winter');
  $('evbanner').style.display = ev ? 'block' : 'none'; $('evbanner').className = 'panel ev-' + (ev || '');
  if (player.loc === 'out') applyOutdoor();
}
function applyOutdoor() {
  const U = sky.material.uniforms; const night = curEvent === 'neon', gold = curEvent === 'gold', wint = curEvent === 'winter';
  U.sunPosition.value.copy(gold ? new V3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - 7), THREE.MathUtils.degToRad(-125)) : SUN_DIR);
  U.turbidity.value = gold ? 10 : wint ? 14 : 5; U.rayleigh.value = gold ? 3 : wint ? .6 : 1.6; U.mieCoefficient.value = gold ? .012 : wint ? .02 : .005;
  sky.visible = !night; scene.background = night ? new THREE.Color('#070418') : null;
  outFog.color.set(night ? '#140a2a' : gold ? '#d9a35b' : wint ? '#e3eaf1' : '#c4cfd8'); outFog.near = night ? 60 : wint ? 50 : 150; outFog.far = night ? 300 : wint ? 330 : 480;
  sun.color.set(night ? '#7f8cff' : gold ? '#ffb347' : wint ? '#eef4ff' : '#ffe2c0'); sun.intensity = night ? .35 : gold ? 3.6 : wint ? 2.4 : SUN_I;
  hemi.color.set(night ? '#3b2a7a' : gold ? '#ffd9a0' : '#dfe9f5'); hemi.intensity = night ? .18 : wint ? .8 : .5;
  scene.environmentIntensity = night ? .06 : gold ? 1 : .9;
  renderer.toneMappingExposure = night ? .75 : gold ? .7 : .62;
  FACADES.forEach(m => { m.emissive.set(night ? '#ffffff' : '#000000'); m.emissiveIntensity = night ? 1.1 : 0; });
  LAMP_MAT.emissiveIntensity = night ? 4 : .6; neonMesh.visible = night;
  music.outside = night;
}
function applyLocation(id) {
  player.loc = id;
  if (id === 'out') { iLights.forEach(l => l.intensity = 0); music.on = false; scene.fog = outFog; applyOutdoor(); return; }
  const r = rooms[id];
  if (shopDoors[id]) player.outsidePos = { pos: shopDoors[id].pos.clone(), yaw: Math.atan2(shopDoors[id].n.x, shopDoors[id].n.z) };
  r.lights.forEach(([x, y, z, col, int], k) => { iLights[k].position.copy(r.base).add(new V3(x, y, z)); iLights[k].color.set(col); iLights[k].intensity = int; });
  const dark = !!r.dark; hemi.intensity = dark ? .1 : .5; sun.intensity = dark ? 0 : 1.2; scene.environmentIntensity = dark ? .15 : .6;
  music.on = id === 'disco'; sky.visible = false; renderer.toneMappingExposure = .62;
  scene.background = new THREE.Color(dark ? '#05030a' : '#1c1a22'); scene.fog = null;
}
function enterShop(id) {
  const r = rooms[id]; if (!r || net.jailed) return;
  fade(() => {
    applyLocation(id); player.pos.copy(r.spawn); player.yaw = Math.PI; camYaw = player.yaw;
    toast(({ gym: 'Willkommen im Power Gym', disco: 'Willkommen im Neon Club', kiosk: 'Kiosk 24 – immer offen', bank: 'Stadtbank – Guten Tag!', tanke: 'TANKE-Shop', villa: 'Willkommen in der Chefvilla, Chef!' })[id]);
  });
}
function exitShop() {
  if (net.jailed) return toast('Du sitzt im Bannraum. Nur der Chef kann dich freilassen.', '#ff3d8b');
  fade(() => { applyLocation('out'); player.pos.copy(player.outsidePos.pos); player.yaw = player.outsidePos.yaw; camYaw = player.yaw; });
}
function toggleCar() {
  const me = player; if (net.jailed || frozenMe()) return;
  if (me.mode === 'car') {
    const c = cars[playerCarIdx]; const sp = c.vel.length(); if (sp > 6) return toast('Erst bremsen!');
    const r = new V3(Math.cos(c.heading), 0, -Math.sin(c.heading)); // car's left side (driver side)
    const out = c.pos.clone().addScaledVector(r, 2.4);
    const test = out.clone(); if (pushOut(test, .5, 'out') || inCar(test)) out.copy(c.pos).addScaledVector(r, -2.4);
    me.mode = 'foot'; me.pos.copy(out); me.yaw = c.heading; me.ch.root.visible = true; camYaw = me.yaw;
  } else {
    if (player.loc !== 'out') return;
    let best = -1, bd = 4.2; cars.forEach((c, k) => { if (c.traffic) return; const d = c.pos.distanceTo(me.pos); if (d < bd) { bd = d; best = k; } });
    if (best < 0) return toast('Kein Auto in der Nähe.');
    playerCarIdx = best; me.mode = 'car'; me.ch.root.visible = false; camYaw = cars[best].heading;
  }
}
function inCar(p) { return allCars().some(c => c.pos.distanceTo(p) < 2.2); }

// ---------------------------------------------------------------- multiplayer & admin
const net = { room: null, user: null, admin: false, myId: null, myPeer: null, remotes: new Map(), names: {}, state: { frozen: false, jail: [], kick: [], event: null, es: 1, skin: null }, jailed: false, kicked: false, sendT: 0, online: 1 };
const frozenMe = () => net.state.frozen && !net.admin;
let ownSkin = 'normal'; try { const v = localStorage.getItem('inc-skin'); if (SKINS[v]) ownSkin = v; } catch (e) { }
const mySkin = () => (net.admin ? ownSkin : net.state.skin) || (hasSkin(ownSkin) ? ownSkin : 'normal');
const SKIN_PRICE = { normal: 0, sportler: 50, polizei: 100, anzug: 150, astronaut: 250, neon: 400, gold: 1000 };
let owned = ['normal']; try { const v = JSON.parse(localStorage.getItem('inc-owned') || '[]'); if (Array.isArray(v)) owned = [...new Set(['normal', ...v.filter(k => SKINS[k])])]; } catch (e) { }
const hasSkin = k => net.admin || owned.includes(k) || !SKIN_PRICE[k];
function skinMenu() {
  if (net.state.skin && !net.admin) return toast(`Der Chef hat „${SKIN_NAMES[net.state.skin]}“ für alle festgelegt.`);
  openMenu('Skins', net.admin ? 'Als Chef hast du alle Skins gratis.' : 'Gekaufte Skins gehören dir. Alle Mitspieler sehen sie.', Object.keys(SKINS).map(k => {
    const have = hasSkin(k);
    return [SKIN_NAMES[k] + (k === ownSkin ? ' (aktiv)' : have ? '' : ' kaufen'), have ? 0 : SKIN_PRICE[k], () => {
      if (!have) { owned.push(k); try { localStorage.setItem('inc-owned', JSON.stringify(owned)); } catch (e) { } toast(`Skin „${SKIN_NAMES[k]}“ gekauft!`, '#7dffb0'); }
      ownSkin = k; try { localStorage.setItem('inc-skin', k); } catch (e) { } toast('Skin: ' + SKIN_NAMES[k]); }];
  }));
}
const isMe = k => k && (k === net.myId || k === net.myPeer);
const keyOf = p => p.by || p.peer;
function allCars() { const a = cars.slice(); for (const r of net.remotes.values()) if (r.car.g.visible) a.push(r.car); return a; }
async function initNet() {
  net.status = 'Verbinde …'; updateNetUI();
  for (let i = 0; i < 8 && !(window.claude && window.claude.use); i++) await new Promise(r => setTimeout(r, 250));
  const c = window.claude; if (!c || !c.use) return initPeerNet();
  // user and room are requested at the same time, so a slow answer of one never blocks the other
  c.use('user').then(async u => {
    net.user = u; if (!u) return updateNetUI();
    net.admin = !!(await u.canEdit?.().catch(() => false)); updateNetUI();
    if (u.id) net.myId = await u.id().catch(() => null);
    const me = await u.me?.().catch(() => null); net.meName = me?.name || ''; updateNetUI();
    if (net.admin && !net.adminTimer) { net.adminTimer = setInterval(broadcastState, 3000); broadcastState(); }
    resolveNames();
  }).catch(e => console.warn('user', e));
  try {
    net.status = 'Verbinde mit Raum …'; updateNetUI();
    const room = await c.use('room');
    if (!room) { net.status = 'Kein Mehrspieler-Zugang (Raum nicht verfügbar)'; return updateNetUI(); }
    wireRoom(room);
  } catch (e) { console.warn('Mehrspieler nicht verfügbar', e); net.status = 'Mehrspieler-Fehler: ' + (e.code || e.message); }
  updateNetUI();
}
function wireRoom(room) {
  net.room = room;
  room.onConnection(ok => { net.connected = ok; net.status = ok ? '' : (net.lostMsg || 'Verbindung unterbrochen …'); updateNetUI(); }, e => { net.status = ({ not_granted: 'Kein Zugang zum Mehrspieler (nicht eingeladen?)', revoked: 'Zugang wurde entzogen', capability_disabled: 'Mehrspieler ist abgeschaltet' })[e.code] || 'Mehrspieler-Fehler: ' + e.code; net.room = null; updateNetUI(); });
  room.onPeers(onPeers, e => { net.status = 'Raum-Fehler: ' + e.code; updateNetUI(); });
  room.on('admin.state', m => applyAdminState(m.data));
  room.on('admin.money', m => { const d = m.data; if (!d || !isMe(d.to) || (net.admin && !net.coAdmin)) return; const a = Math.round(clamp(+d.amount || 0, 0, 100000)); if (a > 0) { stats.cash += a; toast(`Der Chef hat dir ${fmt(a)} geschenkt!`, '#7dffb0'); } });
  room.on('admin.granted', () => { if (net.admin) return; net.admin = true; net.coAdmin = true; updateNetUI(); freezePeds(5); toast('Der Chef hat dir das Admin-Panel gegeben! Öffnen mit P oder oben am Knopf.', '#ffb347'); });
  room.on('admin.npcfreeze', m => { if (!net.admin || net.coAdmin) freezePeds(clamp(+m.data?.s || 5, 1, 10)); });
  room.on('admin.revoked', () => { if (!net.coAdmin) return; net.admin = false; net.coAdmin = false; if (adminOpen) toggleAdmin(); if (player.loc === 'villa') { applyLocation('out'); player.pos.copy(shopDoors.villa.pos); } player.fly = false; player.vy = 0; updateNetUI(); toast('Deine Admin-Rechte wurden entzogen. Mit dem neuen Code kommst du wieder rein.', '#ff6b6b'); codePad(true); });
  room.on('admin.tp', m => { const d = m.data; if (d && isMe(d.to)) teleportTo(d); });
}
// ---- outside claude.ai: direct browser-to-browser multiplayer (PeerJS). The host is the Chef.
function loadScript(src) { return new Promise((res, rej) => { const el = document.createElement('script'); el.src = src; el.onload = res; el.onerror = () => rej(new Error('Skript nicht ladbar')); document.head.append(el); }); }
// One shared world for everybody: the Chef's browser hosts it under a fixed id. Only whoever knows the Chef-PIN can host.
const MAIN_ID = 'inc-irons-neon-city-main', OWNER_HASH = '5bb6a570b384f20d020ffb3bafb1f30720c1f9a2ce99d20be0381fe4f90a85df';
async function pinHash(pin) {
  if (!crypto?.subtle) return '';
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: new TextEncoder().encode('irons-neon-city-chef'), iterations: 200000, hash: 'SHA-256' }, k, 256);
  return [...new Uint8Array(bits)].map(b => b.toString(16).padStart(2, '0')).join('');
}
async function isOwnerDevice() { let pin = ''; try { pin = localStorage.getItem('inc-owner-pin') || ''; } catch (e) { } return !!pin && await pinHash(pin) === OWNER_HASH; }
async function initPeerNet() {
  net.peerMode = true; net.nick = nickName(); net.meName = net.nick; net.code = 'main';
  try { if (!window.Peer) await loadScript(window.PEERJS_URL || 'https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js'); }
  catch (e) { net.status = 'Einzelspieler (Mehrspieler-Dienst nicht erreichbar)'; return updateNetUI(); }
  if (location.hash) history.replaceState(null, '', location.pathname + location.search); // old invite links lead to the same world
  const owner = await isOwnerDevice(); net.admin = owner;
  net.status = owner ? 'Starte deine Welt …' : 'Verbinde mit der Welt des Chefs …'; updateNetUI();
  const peer = owner ? new Peer(MAIN_ID, window.PEER_CFG) : new Peer(window.PEER_CFG); net.peer = peer;
  const join = () => { net.lostMsg = 'Chef nicht online: Du spielst allein und wirst automatisch verbunden'; if (net.coAdmin) { net.admin = net.coAdmin = false; if (adminOpen) toggleAdmin(); } const room = peerRoom(peer, false, MAIN_ID); wireRoom(room); };
  peer.on('error', e => {
    if (e.type === 'peer-unavailable') { net.status = 'Chef nicht online: Du spielst allein und wirst automatisch verbunden'; net.room = null; }
    else if (e.type === 'unavailable-id') { net.status = 'Deine Welt ist schon auf einem anderen Gerät oder Tab offen'; net.admin = false; }
    else if (['network', 'server-error', 'socket-error', 'socket-closed', 'disconnected'].includes(e.type)) { net.status = 'Verbindung zum Mehrspieler-Dienst weg, versuche neu …'; setTimeout(() => { if (peer.disconnected && !peer.destroyed) peer.reconnect(); }, 4000); }
    else net.status = 'Mehrspieler-Fehler: ' + e.type;
    updateNetUI();
  });
  peer.on('disconnected', () => setTimeout(() => { if (peer.disconnected && !peer.destroyed) peer.reconnect(); }, 3000));
  let opened = false;
  peer.on('open', () => {
    if (opened) return; opened = true;
    if (owner) { const room = peerRoom(peer, true, MAIN_ID); wireRoom(room); if (!net.adminTimer) net.adminTimer = setInterval(broadcastState, 3000); toast('Deine Welt läuft. Deine Freunde öffnen einfach denselben Link.', '#ffb347'); }
    else { join(); setInterval(() => { if (!net.kicked && peer.open && (!net.room || !net.connected)) join(); }, 15000); }
    updateNetUI();
  });
}
async function ownerLogin(pin) {
  codeBusy = true; $('cpSub').textContent = 'Prüfe Chef-PIN …'; const ok = await pinHash(pin) === OWNER_HASH; codeBusy = false;
  if (!ok) return codeWrong('Falsche Chef-PIN');
  try { localStorage.setItem('inc-owner-pin', pin); } catch (e) { }
  $('cpSub').textContent = 'Richtig! Lade neu …'; setTimeout(() => location.reload(), 600);
}
function nickName() { let n = ''; try { n = localStorage.getItem('inc-nick') || ''; } catch (e) { } const inp = $('nick'); if (inp && inp.value.trim()) n = inp.value.trim().slice(0, 20); try { localStorage.setItem('inc-nick', n); } catch (e) { } return n || 'Spieler'; }
function peerRoom(peer, isHost, hostId) {
  const L = { admins: new Set(), granted: new Set(), authCb: null, isAdmin: false, banned: new Set(), peers: new Map(), on: {}, peerFns: [], connFns: [], ok: false, me: peer.id, conns: new Map(), host: null, mine: {} };
  const P = (id, pres, me) => ({ peer: id, by: null, isMe: !!me, sameTab: !!me, kind: 'viewer', guest: false, presence: pres || {} });
  const snap = () => [P(L.me, L.mine, true), ...[...L.peers].map(([id, pr]) => P(id, pr))];
  const fire = (joined = [], left = []) => { const ps = snap(); L.peerFns.forEach(f => f({ peers: ps, joined, left, updated: [] })); };
  const setOk = ok => { L.ok = ok; L.connFns.forEach(f => f(ok)); };
  const deliver = (topic, data, from) => (L.on[topic] || []).forEach(f => f({ topic, data, peer: from, by: null, isMe: from === L.me, sameTab: from === L.me, kind: 'viewer', guest: false }));
  const bcast = (msg, except) => { for (const [id, c] of L.conns) if (id !== except && c.open) c.send(msg); };
  const okObj = o => o && typeof o === 'object' && !Array.isArray(o);
  if (isHost) {
    peer.on('connection', conn => {
      conn.on('open', () => { L.conns.set(conn.peer, conn); L.peers.set(conn.peer, {}); conn.send({ t: 'hello', peers: [[L.me, L.mine], ...[...L.peers].filter(([id]) => id !== conn.peer)] }); bcast({ t: 'join', id: conn.peer }, conn.peer); fire([P(conn.peer)]); });
      conn.on('data', m => { if (okObj(m) && m.t === 'pres' && okObj(m.p) && typeof m.p.nick === 'string' && L.banned.has(m.p.nick)) { conn.send({ t: 'ev', topic: 'admin.state', data: { kick: [conn.peer] }, from: L.me }); setTimeout(() => conn.close(), 800); return; }
        if (okObj(m) && m.t === 'auth') { const ok = !!net.hostCode && m.code === net.hostCode; if (ok) { L.admins.add(conn.peer); L.granted.delete(conn.peer); } conn.send({ t: ok ? 'authok' : 'authno' }); return; }
        if (okObj(m) && L.admins.has(conn.peer)) {
          if (m.t === 'emit' && typeof m.topic === 'string' && m.topic.startsWith('admin.')) { if (m.topic === 'admin.state' && okObj(m.data)) m.data = { ...m.data, kick: net.state.kick }; // code-admins cannot kick
            bcast({ t: 'ev', topic: m.topic, data: m.data, from: L.me }, conn.peer); deliver(m.topic, m.data, conn.peer); return; }
        }
        if (okObj(m) && m.t === 'pres' && okObj(m.p) && JSON.stringify(m.p).length < 4096) { L.peers.set(conn.peer, m.p); bcast({ t: 'pres', id: conn.peer, p: m.p }, conn.peer); fire(); } });
      const gone = () => { if (!L.conns.delete(conn.peer)) return; L.peers.delete(conn.peer); bcast({ t: 'leave', id: conn.peer }); fire([], [P(conn.peer)]); };
      conn.on('close', gone); conn.on('error', gone);
    });
    setTimeout(() => setOk(true));
  } else {
    const conn = peer.connect(hostId, { reliable: true }); L.host = conn;
    conn.on('open', () => { setOk(true); conn.send({ t: 'pres', p: L.mine }); });
    conn.on('data', m => {
      if (!okObj(m)) return;
      if (m.t === 'grant') { L.isAdmin = true; deliver('admin.granted', {}, hostId); return; }
      if (m.t === 'revoke' && m.from !== L.me) { L.isAdmin = false; deliver('admin.revoked', {}, hostId); return; }
      if (m.t === 'authok' || m.t === 'authno') { L.isAdmin = m.t === 'authok'; L.authCb?.(L.isAdmin); L.authCb = null; return; }
      if (m.t === 'hello' && Array.isArray(m.peers)) { L.peers.clear(); for (const [id, pr] of m.peers) if (typeof id === 'string') L.peers.set(id, okObj(pr) ? pr : {}); fire(m.peers.map(([id]) => P(id))); }
      else if (m.t === 'join' && typeof m.id === 'string') { L.peers.set(m.id, {}); fire([P(m.id)]); }
      else if (m.t === 'leave') { L.peers.delete(m.id); fire([], [P(m.id)]); }
      else if (m.t === 'pres' && typeof m.id === 'string' && okObj(m.p)) { L.peers.set(m.id, m.p); fire(); }
      else if (m.t === 'ev' && typeof m.topic === 'string' && m.from === hostId) deliver(m.topic, m.data, m.from); // only the Chef sends events
    });
    conn.on('close', () => { net.lostMsg = 'Der Chef hat das Spiel verlassen'; L.peers.clear(); fire(); setOk(false); });
  }
  const api = {
    auth(code) { return new Promise(res => { if (isHost) return res(true); const send = () => L.host.send({ t: 'auth', code }); L.authCb = res; if (L.host.open) send(); else L.host.on('open', send); setTimeout(() => { if (L.authCb === res) { L.authCb = null; res(null); } }, 8000); }); },
    presence(patch) { for (const k in patch) { if (patch[k] === null) delete L.mine[k]; else L.mine[k] = patch[k]; } if (isHost) bcast({ t: 'pres', id: L.me, p: L.mine }); else if (L.host?.open) L.host.send({ t: 'pres', p: L.mine }); return Promise.resolve(); },
    emit(topic, data) { if (!isHost) { if (!L.isAdmin || !L.host?.open) return Promise.reject({ code: 'not_permitted' }); L.host.send({ t: 'emit', topic, data }); deliver(topic, data, L.me); return Promise.resolve(); } bcast({ t: 'ev', topic, data, from: L.me }); deliver(topic, data, L.me); return Promise.resolve(); },
    on(topic, fn) { (L.on[topic] ||= []).push(fn); return () => { L.on[topic] = L.on[topic].filter(f => f !== fn); }; },
    onPeers(fn) { L.peerFns.push(fn); setTimeout(() => fn({ peers: snap(), joined: snap(), left: [], updated: [] })); return () => { }; },
    onConnection(fn) { L.connFns.push(fn); setTimeout(() => fn(L.ok)); return () => { }; },
    peers: snap, connected: () => L.ok,
    kick(id) { if (!isHost) { if (L.isAdmin && L.host?.open) L.host.send({ t: 'kick', id }); return; } const pr = L.peers.get(id); if (pr && typeof pr.nick === 'string') L.banned.add(pr.nick); const c = L.conns.get(id); if (c) setTimeout(() => c.close(), 1500); },
    revokeAdmins() { for (const id of [...L.admins]) if (!L.granted.has(id)) { const c = L.conns.get(id); if (c?.open) c.send({ t: 'revoke' }); L.admins.delete(id); } },
    grant(id) { const c = L.conns.get(id); if (!isHost || !c?.open) return false; L.admins.add(id); L.granted.add(id); c.send({ t: 'grant' }); return true; },
    take(id) { const c = L.conns.get(id); L.admins.delete(id); L.granted.delete(id); if (c?.open) c.send({ t: 'revoke' }); },
    isAdminPeer(id) { return L.admins.has(id); },
    unban() { if (!isHost) { if (L.isAdmin && L.host?.open) L.host.send({ t: 'unban' }); return; } L.banned.clear(); },
  };
  return api;
}
// ---- Admin-Code (digits 1 to 9): the Chef creates it in the Chef-Panel; a player who enters it gets the Admin-Panel (without kick). The host checks it.
try { net.hostCode = localStorage.getItem('inc-admin-set') || ''; } catch (e) { net.hostCode = ''; }
let codeOpen = false, codeBuf = '', codeBusy = false, codeMode = 'enter';
function codePad(open, mode = 'enter') {
  codeOpen = open; codeMode = mode; codeBuf = ''; $('cpDots').textContent = '\u00a0';
  $('cpTitle').textContent = mode === 'set' ? 'Admin-Code erstellen' : mode === 'owner' ? 'Chef-Login' : 'Admin-Code';
  $('cpSub').textContent = mode === 'set' ? 'Tippe 4 bis 9 Zahlen für deine Spieler' : mode === 'owner' ? 'Nur für den Ersteller: deine Chef-PIN' : 'Tippe den Code vom Chef (Zahlen 1 bis 9)';
  $('codePad').style.display = open ? 'grid' : 'none';
}
function codeKey(d) { if (codeBuf.length < 12) codeBuf += d; $('cpDots').textContent = (codeMode === 'set' ? codeBuf : '•'.repeat(codeBuf.length)) || '\u00a0'; }
function codeDel() { codeBuf = codeBuf.slice(0, -1); $('cpDots').textContent = (codeMode === 'set' ? codeBuf : '•'.repeat(codeBuf.length)) || '\u00a0'; }
const codeWrong = t => { $('cpSub').textContent = t; codeBuf = ''; $('cpDots').textContent = '\u00a0'; };
async function submitAdminCode(c) {
  if (codeBusy) return;
  if (codeMode === 'owner') return ownerLogin(c);
  if (codeMode === 'set') {
    if (!/^[1-9]{4,9}$/.test(c)) return codeWrong('Bitte 4 bis 9 Zahlen eintippen');
    net.hostCode = c; try { localStorage.setItem('inc-admin-set', c); } catch (e) { } net.room?.revokeAdmins?.();
    codePad(false); adminSig = ''; renderAdmin(); return toast(`Admin-Code ist jetzt ${c}. Gib ihn deinen Spielern.`, '#ffb347');
  }
  if (net.admin) return codePad(false);
  if (!net.peerMode || !net.room?.auth) { codePad(false); return toast('Admin werden geht nur, wenn der Chef online ist.'); }
  codeBusy = true; $('cpSub').textContent = 'Prüfe Code …'; const ok = await net.room.auth(c); codeBusy = false;
  if (ok === null) return codeWrong('Der Chef antwortet nicht, nochmal versuchen');
  if (!ok) return codeWrong('Falscher Code, nochmal versuchen');
  net.admin = true; net.coAdmin = true; if (net.jailed) releaseFromJail(); if (net.state.jail.some(isMe)) { net.state.jail = net.state.jail.filter(k => !isMe(k)); broadcastState(); }
  codePad(false); updateNetUI(); toast('Code richtig: Du bist jetzt Admin!', '#ffb347'); if (!adminOpen) toggleAdmin();
}
$('aCodeSet').onclick = () => codePad(true, 'set');
$('ownerLogin').onclick = () => codePad(true, 'owner');
$('aLogout').onclick = () => { try { localStorage.removeItem('inc-owner-pin'); } catch (e) { } location.reload(); };
$('aCodeDel').onclick = () => { net.hostCode = ''; try { localStorage.removeItem('inc-admin-set'); } catch (e) { } net.room?.revokeAdmins?.(); adminSig = ''; renderAdmin(); toast('Admin-Code gelöscht. Spieler mit Code sind keine Admins mehr.'); };
$('cpClose').onclick = () => codePad(false); $('cpDel').onclick = codeDel; $('cpOk').onclick = () => submitAdminCode(codeBuf);
document.querySelectorAll('#codePad [data-d]').forEach(b => b.onclick = () => codeKey(b.dataset.d));
function inviteLink() { return location.href.split('#')[0]; }
function onPeers(ch) {
  const seen = new Set();
  for (const p of ch.peers) {
    if (p.sameTab) { net.myPeer = p.peer; continue; }
    const pr = p.presence || {};
    if (p.kind === 'agent' || !pr.s || pr.kicked) continue;
    seen.add(p.peer);
    let r = net.remotes.get(p.peer);
    if (!r) {
      const rng = hashRng(keyOf(p));
      const car = { g: new THREE.Group(), pos: new V3(), heading: 0, traffic: true, remote: true, color: null };
      scene.add(car.g);
      r = { peer: p.peer, by: p.by, ch: makeCharacter(null, rng), car, tag: makeTag('…'), name: '', pres: pr, first: true };
      r.ch.root.add(r.tag); net.remotes.set(p.peer, r);
    }
    r.pres = pr; r.by = p.by;
  }
  for (const [k, r] of net.remotes) if (!seen.has(k)) { scene.remove(r.ch.root, r.car.g); net.remotes.delete(k); }
  net.online = 1 + net.remotes.size; net.allPeers = ch.peers.length; net.peerList = ch.peers; if (dbgOpen) renderDbg();
  if (net.admin && ch.joined.some(p => !p.sameTab)) broadcastState();
  resolveNames(); updateNetUI(); if (adminOpen) renderAdmin();
}
async function resolveNames() {
  const ids = [...net.remotes.values()].map(r => r.by).filter(Boolean);
  let ps = {}; if (ids.length && net.user?.profiles) ps = await net.user.profiles(ids).catch(() => ({})) || {};
  for (const r of net.remotes.values()) {
    const nm = (r.by && ps[r.by]?.name) || (typeof r.pres.nick === 'string' ? r.pres.nick.slice(0, 24) : '') || 'Spieler ' + r.peer.slice(0, 4);
    if (nm !== r.name) { r.name = nm; r.ch.root.remove(r.tag); r.tag = makeTag(nm); r.ch.root.add(r.tag); }
  }
  if (adminOpen) renderAdmin();
}
function makeTag(text) {
  const t = canvasTex(256, 64, (g) => { g.fillStyle = 'rgba(10,8,25,.65)'; g.beginPath(); g.roundRect(4, 8, 248, 48, 14); g.fill(); g.fillStyle = '#fff'; g.font = '600 30px "Barlow Semi Condensed", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, 128, 33); });
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true })); sp.scale.set(2.2, .55, 1); sp.position.y = 2.35; sp.renderOrder = 10; return sp;
}
function ensureRemoteCar(r, color) {
  if (r.car.color === color) return; r.car.color = color;
  r.car.g.clear(); const m = makeSedan(color || '#888'); r.car.g.add(m); r.car.model = m;
  r.car.wheels = {}; ['wheel-front-left', 'wheel-front-right', 'wheel-back-left', 'wheel-back-right'].forEach(n => { const w = m.getObjectByName(n); if (w) { w.rotation.order = 'YXZ'; r.car.wheels[n] = w; } });
  r.car.spin = 0;
}
function updateNet(dt) {
  // remote players: smooth towards their latest presence
  for (const r of net.remotes.values()) {
    const s2 = r.pres.s; if (!s2 || !Array.isArray(s2.p)) continue;
    const [x, y, z] = s2.p.map(Number); if (![x, y, z].every(Number.isFinite)) continue;
    const k = r.first ? 1 : 1 - Math.exp(-12 * dt); r.first = false;
    const foot = s2.m === 'foot'; r.foot = foot;
    r.ch.root.visible = foot; r.ch.root.position.lerp(_t.set(x, y, z), k);
    r.ch.root.rotation.y += angDiff(r.ch.root.rotation.y, +s2.yaw || 0) * k;
    r.ch.setLook(SKINS[s2.sk] ? s2.sk : 'normal', !!s2.ice); r.ch.play(['idle', 'walk', 'jump'].includes(s2.a) ? s2.a : 'idle', clamp(+s2.ts || 1, -3, 3)); if (!s2.ice) r.ch.mixer.update(dt);
    if (Array.isArray(s2.c)) {
      const [cx, cy, cz, ch2, st] = s2.c.map(Number); ensureRemoteCar(r, typeof s2.col === 'string' && /^#[0-9a-f]{6}$/i.test(s2.col) ? s2.col : '#888');
      if ([cx, cz, ch2].every(Number.isFinite)) {
        const car = r.car; const old = car.pos.clone(); car.pos.lerp(_t.set(cx, 0, cz), k); car.heading += angDiff(car.heading, ch2) * k;
        car.g.position.set(car.pos.x, cy || 0, car.pos.z); car.g.rotation.y = car.heading; car.g.visible = s2.l === 'out';
        car.spin += old.distanceTo(car.pos) / .36 * (Math.cos(car.heading) * (car.pos.z - old.z) + Math.sin(car.heading) * (car.pos.x - old.x) < 0 ? -1 : 1);
        for (const n in car.wheels) { car.wheels[n].rotation.x = car.spin; if (n.includes('front')) car.wheels[n].rotation.y = (+st || 0) * .5; }
      }
    } else r.car.g.visible = false;
  }
  // my own state, about 12 times a second
  net.sendT += dt; if (!net.room || net.kicked || net.sendT < .08) return; net.sendT = 0;
  const pc = cars[playerCarIdx], me = player; const r2 = v => Math.round(v * 100) / 100;
  const pos = me.mode === 'car' ? pc.pos : me.pos;
  net.room.presence({ s: { p: [r2(pos.x), r2(me.mode === 'car' ? pc.y : me.y), r2(pos.z)], yaw: r2(me.mode === 'car' ? pc.heading : me.yaw), m: me.mode, l: me.loc, a: me.ch.anim, ts: r2(me.ch.ts || 1), c: [r2(pc.pos.x), r2(pc.y), r2(pc.pos.z), r2(pc.heading), r2(pc.steer)], col: pc.color, sk: mySkin(), ice: frozenMe() }, nick: net.peerMode ? net.nick : undefined }).then(() => { net.sent = (net.sent || 0) + 1; if (net.presErr) { net.presErr = ''; updateNetUI(); } }).catch(e => { if (net.presErr !== e.code) { net.presErr = e.code || 'Fehler'; updateNetUI(); } });
}
function applyAdminState(d) {
  if (!d || typeof d !== 'object') return;
  const st = { auto: !!d.auto, event: ['gold', 'neon', 'winter'].includes(d.event) ? d.event : null, es: Number.isFinite(+d.es) ? +d.es : 1, skin: SKINS[d.skin] ? d.skin : null, frozen: !!d.frozen, jail: Array.isArray(d.jail) ? d.jail.filter(x => typeof x === 'string') : [], kick: Array.isArray(d.kick) ? d.kick.filter(x => typeof x === 'string') : [] };
  const wasFrozen = net.state.frozen, oldSkin = net.state.skin; net.state = st; setEvent(st.event, st.es);
  if (!net.admin && st.skin !== oldSkin) toast(st.skin ? `Der Chef hat allen den Skin „${SKIN_NAMES[st.skin]}“ gegeben` : 'Ihr könnt eure Skins wieder selbst wählen');
  if (!net.admin && st.frozen !== wasFrozen) toast(st.frozen ? 'Der Chef hat alle eingefroren!' : 'Ihr seid wieder aufgetaut.', '#8ecae6');
  if (net.coAdmin && st.kick.some(isMe) && !net.kicked) { kickMe(); return; }
  if (net.admin) { if (adminOpen) renderAdmin(); updateNetUI(); return; }
  const j = st.jail.some(isMe);
  if (j && !net.jailed) sendToJail(); else if (!j && net.jailed) releaseFromJail();
  if (st.kick.some(isMe) && !net.kicked) kickMe();
  updateNetUI();
}
function broadcastState() { if (net.room && net.admin) net.room.emit('admin.state', { ...net.state, e: Date.now() }).catch(() => { }); }
function leaveCar() { const me = player; if (me.mode !== 'car') return; const c = cars[playerCarIdx]; c.vel.set(0, 0, 0); me.mode = 'foot'; me.pos.copy(c.pos).add(new V3(Math.cos(c.heading) * 2.4, 0, -Math.sin(c.heading) * 2.4)); me.yaw = c.heading; me.ch.root.visible = true; }
function sendToJail() {
  net.jailed = true; action = null; closeMenu(); leaveCar(); player.fly = false;
  fade(() => { applyLocation('jail'); player.pos.copy(rooms.jail.spawn); player.y = 0; player.yaw = Math.PI; camYaw = player.yaw; });
  toast('Der Chef hat dich in den Bannraum gesperrt!', '#ff3d8b');
}
function releaseFromJail() {
  net.jailed = false;
  fade(() => { applyLocation('out'); player.pos.copy(shopDoors.bank.pos).add(new V3(4, 0, -3)); player.y = .15; camYaw = player.yaw; });
  toast('Du bist wieder frei. Benimm dich!', '#7dffb0');
}
function teleportTo(d) {
  if (net.jailed || typeof d.loc !== 'string' || !(d.loc === 'out' || rooms[d.loc]) || d.loc === 'jail') return;
  const x = +d.x, y = +d.y, z = +d.z; if (![x, y, z].every(Number.isFinite)) return;
  leaveCar(); action = null; closeMenu();
  fade(() => { applyLocation(d.loc); player.pos.set(x + 1.6, 0, z + 1.6); player.y = Math.max(0, d.loc === 'out' ? groundY(x, z, 'out') : 0); camYaw = player.yaw; });
  toast('Der Chef hat dich zu sich geholt.', '#ffb347');
}
function kickMe() {
  net.kicked = true; started = false; music.on = false; if (audio.eng) audio.eng.g.gain.value = 0;
  net.room?.presence({ s: null, kicked: true }).catch(() => { });
  $('kicked').style.display = 'grid';
}
function toggleFly() {
  if (!net.admin) return; if (player.mode === 'car') leaveCar();
  player.fly = !player.fly; if (!player.fly) { player.vy = 0; }
  toast(player.fly ? 'Fliegen an: Leertaste hoch, Q runter, Shift schnell' : 'Fliegen aus', '#19e3c6'); if (adminOpen) renderAdmin();
}
// --- admin panel
let adminOpen = false;
function toggleAdmin() { if (!adminOpen && !net.admin) return codePad(true); adminOpen = !adminOpen; $('admin').style.display = adminOpen ? 'block' : 'none'; if (adminOpen) renderAdmin(); }
function adminTp(k) { const me = player; const p = me.mode === 'car' ? cars[playerCarIdx].pos : me.pos; net.room?.emit('admin.tp', { to: k, x: Math.round(p.x * 100) / 100, y: 0, z: Math.round(p.z * 100) / 100, loc: me.loc }).catch(e => toast('Teleport ging nicht: ' + e.code)); toast('Spieler wird zu dir geholt …'); }
function adminMoney(k, a) { net.room?.emit('admin.money', { to: k, amount: a }).then(() => toast(`${fmt(a)} verschickt`)).catch(e => toast('Ging nicht: ' + e.code)); }
function adminJail(k) { const j = net.state.jail; const i = j.indexOf(k); if (i >= 0) j.splice(i, 1); else j.push(k); broadcastState(); renderAdmin(); toast(i >= 0 ? 'Spieler freigelassen' : 'Spieler in den Bannraum gesperrt', '#ffb347'); }
function adminKick(k) { if (net.coAdmin) return; if (!net.state.kick.includes(k)) net.state.kick.push(k); broadcastState(); net.room?.kick?.(k); renderAdmin(); toast('Spieler wurde rausgeschmissen.'); }
let adminSig = '';
function adminGrant(k) {
  const room = net.room; if (!room?.grant) return;
  if (room.isAdminPeer(k)) { room.take(k); toast('Admin-Panel wieder weggenommen.'); }
  else if (room.grant(k)) { freezePeds(5); room.emit('admin.npcfreeze', { s: 5 }).catch(() => { }); toast('Admin-Panel weitergegeben! Die NPCs frieren 5 Sekunden ein.', '#ffb347'); }
  adminSig = ''; renderAdmin();
}
function freezePeds(sec) { for (const p of peds) if (!p.admin) { p.frozenT = sec; p.ch.setLook(null, true); } }
let npcAdmin = null, autoT = 0;
function adminNpc() {
  if (npcAdmin) { const p = npcAdmin; p.admin = false; p.ch.root.remove(p.crown); npcAdmin = null; net.state.auto = false; broadcastState(); renderAdmin(); return toast('Der NPC ist kein Admin mehr. Auto-Events aus.'); }
  const me = player.mode === 'car' ? cars[playerCarIdx].pos : player.pos; let best = null, bd = 1e9;
  for (const p of peds) { const d = p.ch.root.position.distanceTo(me); if (d < bd) { bd = d; best = p; } } if (!best) return;
  best.admin = true; npcAdmin = best; best.frozenT = 0; best.ch.setLook(null, false);
  const crown = new THREE.Group(); const gm = mat('#f1c84b', { metalness: 1, roughness: .25, emissive: '#6a4a00', emissiveIntensity: .6 });
  cyl(.24, .24, .16, gm, 0, 0, 0, crown, 12); for (let k = 0; k < 5; k++) { const a = k / 5 * Math.PI * 2; const sp = new THREE.Mesh(new THREE.ConeGeometry(.06, .2, 6), gm); sp.position.set(Math.cos(a) * .2, .16, Math.sin(a) * .2); crown.add(sp); }
  const tag = makeTag('Admin-NPC'); tag.position.y = .6; crown.add(tag); crown.position.y = 2.05; best.ch.root.add(crown); best.crown = crown;
  freezePeds(5); net.room?.emit('admin.npcfreeze', { s: 5 }).catch(() => { });
  net.state.auto = true; autoT = 0; broadcastState(); renderAdmin();
  toast('Admin-Panel an den NPC gegeben (Test). Alle anderen NPCs frieren 5 Sekunden ein. Er startet jetzt alle 5 Minuten ein Event.', '#ffb347');
}
const AUTO_EVERY = 300;
function updateAutoEvents(dt) {
  if (!net.state.auto || !net.admin || net.coAdmin) return; // only the Chef's game runs the timer
  autoT += dt; if (autoT < AUTO_EVERY) return; autoT = 0;
  const pool = ['gold', 'neon', 'winter'].filter(e => e !== net.state.event); const ev = pool[Math.floor(Math.random() * pool.length)];
  net.state.event = ev; net.state.es = Date.now() % 100000 + 1; setEvent(ev, net.state.es); broadcastState(); if (adminOpen) renderAdmin();
  toast(npcAdmin ? 'Der Admin-NPC startet ein neues Event!' : 'Automatisches Event gestartet!', '#ffb347');
}
function renderAdmin() {
  const el = $('adminList');
  $('aFreeze').textContent = net.state.frozen ? 'Alle auftauen' : 'Alle einfrieren';
  $('aFly').textContent = player.fly ? 'Fliegen aus (G)' : 'Fliegen an (G)';
  $('aGold').textContent = net.state.event === 'gold' ? 'Gold-Event beenden' : 'Gold-Event starten';
  $('aNeon').textContent = net.state.event === 'neon' ? 'Neon-Event beenden' : 'Neon-Event starten';
  $('aWinter').textContent = net.state.event === 'winter' ? 'Winter-Event beenden' : 'Winter-Event starten';
  $('aAuto').textContent = net.state.auto ? 'Auto-Events alle 5 Min: AN' : 'Auto-Events alle 5 Min: AUS';
  $('aNpc').textContent = npcAdmin ? 'NPC-Admin wegnehmen' : 'Admin an NPC geben (Test)';
  $('aNpc').style.display = $('aAuto').style.display = net.coAdmin ? 'none' : 'block';
  if (document.activeElement !== $('aSkin')) $('aSkin').value = net.state.skin || '';
  $('aUnkick').style.display = net.state.kick.length && !net.coAdmin ? 'block' : 'none';
  $('aCodeBox').style.display = net.peerMode && !net.coAdmin ? 'grid' : 'none'; $('aLogout').style.display = net.peerMode && !net.coAdmin ? 'block' : 'none';
  $('aCodeTxt').textContent = net.hostCode ? `Admin-Code für Spieler: ${net.hostCode}` : 'Noch kein Admin-Code erstellt';
  $('aCodeDel').style.display = net.hostCode ? 'block' : 'none';
  $('aInvite').style.display = net.peerMode && net.code ? 'grid' : 'none'; if (net.code && $('aLink').value !== inviteLink()) $('aLink').value = inviteLink();
  $('aStatus').textContent = net.peerMode ? (net.remotes.size ? `${net.remotes.size} Mitspieler online` : 'Schick den Einladungslink an deine Freunde.') : !net.room ? 'Mehrspieler nicht verbunden: Mitspieler müssen eingeladen und bei Claude angemeldet sein.' : net.remotes.size ? `${net.remotes.size} Mitspieler online` : 'Noch keine Mitspieler online.';
  const locName = l => ({ out: 'Straße', gym: 'Gym', disco: 'Disco', kiosk: 'Kiosk', bank: 'Bank', tanke: 'Tanke', jail: 'Bannraum' })[l] || '?';
  // rebuild the player rows only when something visible changed, so clicks are never lost
  const sig = [...net.remotes.values()].map(r => [r.by || r.peer, r.name, r.pres.s?.l, r.pres.s?.m, net.state.jail.includes(r.by || r.peer), net.room?.isAdminPeer?.(r.peer)].join('|')).join(';');
  if (sig === adminSig) return; adminSig = sig; el.textContent = '';
  for (const r of net.remotes.values()) {
    const k = r.by || r.peer; const row = document.createElement('div'); row.className = 'arow';
    const nm = document.createElement('div'); nm.className = 'anm'; const b = document.createElement('b'); b.textContent = r.name || 'Spieler'; const sm = document.createElement('small'); sm.textContent = locName(r.pres.s?.l) + (r.pres.s?.m === 'car' ? ' · fährt' : ''); nm.append(b, sm);
    const mk = (t, fn, cls) => { const bt = document.createElement('button'); bt.textContent = t; if (cls) bt.className = cls; bt.onclick = fn; return bt; };
    row.append(nm, mk('+500 €', () => adminMoney(k, 500)), mk('Zu mir', () => adminTp(k)), mk(net.state.jail.includes(k) ? 'Freilassen' : 'Bannraum', () => adminJail(k)), ...(net.coAdmin ? [] : [mk('Kicken', () => adminKick(k), 'warn')]), ...(!net.coAdmin && net.room?.grant ? [mk(net.room.isAdminPeer(r.peer) ? 'Admin weg' : 'Admin geben', () => adminGrant(r.peer))] : []));
    el.append(row);
  }
}
let dbgOpen = false;
function renderDbg() {
  const el = $('dbg'); el.textContent = '';
  const add = t => { const d = document.createElement('div'); d.textContent = t; el.append(d); };
  add(`Raum: ${net.room ? (net.connected ? 'verbunden' : 'getrennt') : 'keiner'} · Status: ${net.status || 'ok'} · Chef: ${net.admin ? 'ja' : 'nein'}`);
  add(`Meine Kennung: ${(net.myPeer || '?').slice(0, 6)} · Konto-ID: ${net.myId ? 'ja' : 'nein'} · Senden: ${net.presErr || 'ok'} · gesendet: ${net.sent || 0}`);
  for (const p of (net.peerList || [])) add(`• ${p.peer.slice(0, 6)} ${p.sameTab ? '(dieser Tab)' : p.isMe ? '(dein anderer Tab)' : ''} ${p.kind}${p.guest ? ' Gast' : ''} · spielt: ${p.presence && p.presence.s ? 'ja' : 'nein'}`);
}
$('online').onclick = () => { dbgOpen = !dbgOpen; $('dbg').style.display = dbgOpen ? 'block' : 'none'; if (dbgOpen) renderDbg(); };
setInterval(() => { if (dbgOpen) renderDbg(); }, 1000);
function updateNetUI() {
  $('online').textContent = (net.room && net.connected ? `Mehrspieler: ${net.online} online` + (net.allPeers > net.online ? ` (${net.allPeers} verbunden)` : '') : net.status || 'Einzelspieler') + (net.presErr ? ' · Sendefehler: ' + net.presErr : '') + (net.meName ? ` · Du: ${net.meName}` : '') + (net.admin ? (net.coAdmin ? ' · Admin' : ' · Chef') : '');
  $('adminBtn').style.display = started && !net.kicked ? 'block' : 'none';
  $('frozen').style.display = frozenMe() ? 'block' : 'none';
}
$('adminBtn').onclick = toggleAdmin; $('aClose').onclick = toggleAdmin;
$('aFreeze').onclick = () => { net.state.frozen = !net.state.frozen; broadcastState(); renderAdmin(); toast(net.state.frozen ? 'Alle Spieler eingefroren' : 'Alle Spieler aufgetaut'); };
$('aFly').onclick = toggleFly;
$('aGold').onclick = () => { net.state.event = net.state.event === 'gold' ? null : 'gold'; net.state.es = Date.now() % 100000 + 1; setEvent(net.state.event, net.state.es); broadcastState(); renderAdmin(); };
$('aWinter').onclick = () => { net.state.event = net.state.event === 'winter' ? null : 'winter'; setEvent(net.state.event, net.state.es); broadcastState(); renderAdmin(); };
$('aAuto').onclick = () => { net.state.auto = !net.state.auto; autoT = 0; broadcastState(); renderAdmin(); toast(net.state.auto ? 'Ab jetzt startet alle 5 Minuten automatisch ein Event.' : 'Auto-Events aus.'); };
$('aNpc').onclick = adminNpc;
$('aNeon').onclick = () => { net.state.event = net.state.event === 'neon' ? null : 'neon'; setEvent(net.state.event, net.state.es); broadcastState(); renderAdmin(); };
$('aSkin').onchange = e => { const v = e.target.value; net.state.skin = SKINS[v] ? v : null; broadcastState(); toast(net.state.skin ? `Alle tragen jetzt „${SKIN_NAMES[v]}“` : 'Jeder wählt seinen Skin wieder selbst'); };
$('aCopy').onclick = () => { navigator.clipboard?.writeText(inviteLink()).then(() => toast('Einladungslink kopiert!'), () => { $('aLink').select(); toast('Link markiert: jetzt kopieren'); }); };
$('aCash').onclick = () => { stats.cash += 1000; updateHUD(); toast('+1.000 € für den Chef', '#7dffb0'); };
$('aJailGo').onclick = () => { if (player.loc === 'jail') return; leaveCar(); player.fly = false; const back = player.loc; fade(() => { if (back === 'out') player.outsidePos = { pos: player.pos.clone(), yaw: player.yaw }; applyLocation('jail'); player.pos.copy(rooms.jail.spawn); player.y = 0; player.yaw = Math.PI; camYaw = player.yaw; }); };
$('aUnkick').onclick = () => { net.room?.unban?.(); net.state.kick = []; broadcastState(); renderAdmin(); toast('Kick-Liste geleert, alle dürfen wieder rein.'); };

// ---------------------------------------------------------------- input
addEventListener('keydown', e => {
  const k = e.key.toLowerCase(); keys[k] = true; keys[e.code] = true;
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
  if (codeOpen) { if (/^[1-9]$/.test(k)) codeKey(k); else if (k === 'backspace') codeDel(); else if (k === 'enter') submitAdminCode(codeBuf); else if (k === 'escape') codePad(false); keys[k] = false; return; }
  if (!started) return;
  if (net.kicked) return;
  if (menuOpen) { if (/^[1-9]$/.test(k)) choose(+k - 1); else if (k === 'escape' || k === 'e' || k === 'backspace') closeMenu(); return; }
  if (e.repeat) return;
  if (k === 'f' && !action) toggleCar();
  if (k === 'p' && !action) toggleAdmin();
  if (k === 'g' && net.admin) toggleFly();
  if (k === 'k' && !action && !net.jailed) skinMenu();
  if (k === 'e' && !action && currentInteract) currentInteract.fn();
  if (k === 'm') { audio.muted = !audio.muted; toast(audio.muted ? 'Ton aus' : 'Ton an'); }
  if (k === 'h') $('help').style.display = $('help').style.display === 'none' ? 'block' : 'none';
  if (k === 'c') camFar = !camFar;
});
addEventListener('keyup', e => { keys[e.key.toLowerCase()] = false; keys[e.code] = false; });
const releaseAll = () => { for (const k in keys) keys[k] = false; };
addEventListener('blur', releaseAll);
document.addEventListener('visibilitychange', () => { if (document.hidden) releaseAll(); });
addEventListener('contextmenu', releaseAll);
// Mac: while Cmd is held the browser swallows the keyup of other keys
addEventListener('keyup', e => { if (e.key === 'Meta') releaseAll(); });
let dragging = false, lastX = 0;
$('c').addEventListener('pointerdown', e => { dragging = true; lastX = e.clientX; });
addEventListener('pointerup', () => dragging = false);
addEventListener('pointermove', e => { if (dragging) { camOrbit -= (e.clientX - lastX) * .006; lastX = e.clientX; } });
let camFar = false;
// ---- touch controls (iPad / phones)
function initTouch() {
  document.body.classList.add('touch'); $('touch').style.display = 'block';
  const joy = $('joy'), knob = $('knob'); let jid = null;
  const setJ = (dx, dy) => { const r = 56, d = Math.hypot(dx, dy), k = d > r ? r / d : 1; dx *= k; dy *= k; knob.style.transform = `translate(${dx}px,${dy}px)`;
    const x = dx / r, y = dy / r; keys.w = y < -.3; keys.s = y > .3; keys.a = x < -.3; keys.d = x > .3; };
  const center = () => { const b = joy.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; };
  joy.addEventListener('pointerdown', e => { jid = e.pointerId; joy.setPointerCapture(jid); const [cx, cy] = center(); setJ(e.clientX - cx, e.clientY - cy); e.preventDefault(); });
  joy.addEventListener('pointermove', e => { if (e.pointerId !== jid) return; const [cx, cy] = center(); setJ(e.clientX - cx, e.clientY - cy); });
  const end = e => { if (e.pointerId !== jid) return; jid = null; setJ(0, 0); };
  joy.addEventListener('pointerup', end); joy.addEventListener('pointercancel', end); joy.addEventListener('lostpointercapture', end);
  for (const b of document.querySelectorAll('#tbtns button')) {
    const hold = b.dataset.hold, tap = b.dataset.tap;
    b.addEventListener('pointerdown', e => { e.preventDefault(); b.setPointerCapture(e.pointerId); b.classList.add('on');
      if (hold) keys[hold] = true; if (tap) dispatchEvent(new KeyboardEvent('keydown', { key: tap })); });
    const up = () => { b.classList.remove('on'); if (hold) keys[hold] = false; if (tap) dispatchEvent(new KeyboardEvent('keyup', { key: tap })); };
    b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up); b.addEventListener('lostpointercapture', () => { if (b.classList.contains('on')) up(); });
  }
  // safety net: when no finger touches the screen any more, nothing may stay pressed
  addEventListener('touchend', e => { if (e.touches.length) return; jid = null; setJ(0, 0); for (const b of document.querySelectorAll('#tbtns button.on')) { b.classList.remove('on'); if (b.dataset.hold) keys[b.dataset.hold] = false; } }, { passive: true });
  addEventListener('touchcancel', () => { jid = null; setJ(0, 0); }, { passive: true });
}
if (matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window) initTouch();
addEventListener('touchstart', () => { if (!document.body.classList.contains('touch')) initTouch(); }, { once: true, passive: true });
const pad = {}; const padPrev = {};
function pollPad() {
  for (const k in pad) pad[k] = false;
  const gp = [...(navigator.getGamepads?.() || [])].find(g => g && g.connected); if (!gp) return;
  const ax = i => { const v = gp.axes[i] || 0; return Math.abs(v) > .35 ? v : 0; }, bt = i => { const b = gp.buttons[i]; return !!b && (b.pressed || b.value > .3); };
  pad.w = bt(7) || ax(1) < 0; pad.s = bt(6) || ax(1) > 0; pad.a = ax(0) < 0 || bt(14); pad.d = ax(0) > 0 || bt(15); pad[' '] = bt(0); pad.shift = bt(10) || bt(5);
  // single presses: B = ein/aus, X = benutzen, Y = Skins, Start = Admin-Panel, Back = Kamera
  for (const [i, key] of [[1, 'f'], [2, 'e'], [3, 'k'], [9, 'p'], [8, 'c']]) { const now = bt(i); if (now && !padPrev[i]) dispatchEvent(new KeyboardEvent('keydown', { key })); if (!now && padPrev[i]) dispatchEvent(new KeyboardEvent('keyup', { key })); padPrev[i] = now; }
}
const K = (...n) => n.some(x => keys[x] || pad[x]);

// ---------------------------------------------------------------- audio
const audio = { ctx: null, muted: false };
const music = { on: false, song: 0, next: 0, step: 0 };
function initAudio() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)(); audio.ctx = ctx;
    const master = ctx.createGain(); master.gain.value = .5; master.connect(ctx.destination); audio.master = master;
    // engine
    const o1 = ctx.createOscillator(), o2 = ctx.createOscillator(); o1.type = 'sawtooth'; o2.type = 'square';
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 600;
    const g = ctx.createGain(); g.gain.value = 0; o1.connect(f); o2.connect(f); f.connect(g); g.connect(master); o1.start(); o2.start();
    audio.eng = { o1, o2, f, g };
    // tyre squeal: filtered noise
    const nb = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate); const d = nb.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    audio.noise = nb;
    const ns = ctx.createBufferSource(); ns.buffer = nb; ns.loop = true; const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1800; bp.Q.value = 3;
    const sg = ctx.createGain(); sg.gain.value = 0; ns.connect(bp); bp.connect(sg); sg.connect(master); ns.start(); audio.skid = sg;
    audio.music = ctx.createGain(); audio.music.gain.value = .0; audio.music.connect(master);
  } catch (e) { console.warn('Audio nicht verfügbar', e); }
}
function note(t, type, freq, dur, vol, sweepTo) {
  const ctx = audio.ctx, o = ctx.createOscillator(), g = ctx.createGain(); o.type = type; o.frequency.setValueAtTime(freq, t);
  if (sweepTo) o.frequency.exponentialRampToValueAtTime(sweepTo, t + dur);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.001, t + dur); o.connect(g); g.connect(audio.music); o.start(t); o.stop(t + dur + .02);
}
function hat(t, vol) { const ctx = audio.ctx, s = ctx.createBufferSource(); s.buffer = audio.noise; const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 7000; const g = ctx.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.001, t + .05); s.connect(f); f.connect(g); g.connect(audio.music); s.start(t, Math.random() * .5, .06); }
const SONGS = [{ bpm: 124, bass: [45, 45, 57, 45, 48, 48, 60, 50] }, { bpm: 118, bass: [41, 53, 41, 48, 43, 55, 43, 50] }, { bpm: 128, bass: [38, 38, 50, 38, 45, 45, 57, 43] }];
let beatPulse = 0;
function updateMusic() {
  const ctx = audio.ctx; if (!ctx) return;
  const playing = music.on || (music.outside && player.loc === 'out');
  audio.music.gain.setTargetAtTime(playing && !audio.muted ? (music.on ? .55 : .3) : 0, ctx.currentTime, .2);
  if (!playing) { music.next = 0; return; }
  const song = SONGS[music.song], sp = 60 / song.bpm / 2;
  if (music.next < ctx.currentTime) music.next = ctx.currentTime + .05;
  while (music.next < ctx.currentTime + .2) {
    const t = music.next, s = music.step % 16;
    if (s % 2 === 0) { note(t, 'sine', 150, .18, .9, 40); setTimeout(() => beatPulse = 1, Math.max(0, (t - ctx.currentTime) * 1000)); }
    hat(t, s % 2 ? .25 : .08);
    const m = 440 * 2 ** ((song.bass[Math.floor(s / 2)] - 69) / 12); if (s % 2) note(t, 'sawtooth', m, sp * .9, .18);
    if (s === 0 || s === 6 || s === 12) [0, 3, 7].forEach(iv => note(t, 'triangle', m * 4 * 2 ** (iv / 12), .25, .05));
    music.next += sp; music.step++;
  }
}

// ---------------------------------------------------------------- effects: skid marks & smoke
const SKID_N = 900; const skid = new THREE.InstancedMesh(new THREE.PlaneGeometry(.45, .9), new THREE.MeshBasicMaterial({ color: '#111', transparent: true, opacity: .45, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }), SKID_N);
skid.count = 0; skid.frustumCulled = false; scene.add(skid); let skidI = 0; const _o = new THREE.Object3D();
function addSkid(x, y, z, yaw) { _o.position.set(x, y + .03, z); _o.rotation.set(-Math.PI / 2, 0, yaw); _o.updateMatrix(); skid.setMatrixAt(skidI, _o.matrix); skidI = (skidI + 1) % SKID_N; skid.count = Math.min(SKID_N, skid.count + 1); skid.instanceMatrix.needsUpdate = true; }
const smokeTex = canvasTex(64, 64, (g, w) => { const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,255,255,.9)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 64); });
const smoke = []; for (let k = 0; k < 60; k++) { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: smokeTex, transparent: true, depthWrite: false, opacity: 0, color: '#e8e2dc' })); s.visible = false; scene.add(s); smoke.push({ s, life: 0 }); }
let smokeI = 0; function puff(p) { const o = smoke[smokeI++ % smoke.length]; o.s.position.copy(p).add(new V3((Math.random() - .5) * .5, .3, (Math.random() - .5) * .5)); o.life = 1; o.s.visible = true; o.v = new V3((Math.random() - .5), 1.2, (Math.random() - .5)); }

// ---------------------------------------------------------------- simulation
const _f = new V3(), _r = new V3(), _t = new V3();
let shake = 0, driftScore = 0, driftShow = 0;
function updateCar(c, dt, input) {
  const h = c.heading; _f.set(Math.sin(h), 0, Math.cos(h)); _r.set(Math.cos(h), 0, -Math.sin(h)); // _r: car's left in our convention
  let vF = c.vel.dot(_f), vR = c.vel.dot(_r);
  const hb = input.hand, gas = input.up && c.fuel > 0, brk = input.down;
  const wint = isWinter() && c.pos.x < 900, ACC = (16 + stats.stamina * .02) * (wint ? .7 : 1), MAXF = 42, MAXR = 12; const px = c.pos.x, pz = c.pos.z;
  if (gas) { if (vF < -.5) vF += 30 * dt; else vF += ACC * (1 - Math.max(0, vF) / MAXF) * dt; }
  if (brk) { if (vF > .5) vF -= 32 * dt; else vF = Math.max(-MAXR, vF - 10 * dt); }
  if (!gas && !brk) vF -= Math.sign(vF) * Math.min(Math.abs(vF), (6 + Math.abs(vF) * .12) * dt); // engine braking: rolls out by itself
  if (hb) vF -= Math.sign(vF) * Math.min(Math.abs(vF), 7 * dt);
  vF -= vF * Math.abs(vF) * 0.0009 * dt * 60 * dt; // light drag
  if (gas) c.fuel = Math.max(0, c.fuel - dt * 0.09); else c.fuel = Math.max(0, c.fuel - dt * .004);
  // steering
  const target = (input.left ? 1 : 0) - (input.right ? 1 : 0);
  c.steer = damp(c.steer, target, 8, dt);
  const maxSteer = 0.6 / (1 + Math.abs(vF) / 14);
  let yaw = vF / 2.9 * Math.tan(c.steer * maxSteer);
  if (hb) yaw *= 1.55;
  // drift: lateral slide keeps rotating a bit
  c.yawRate = damp(c.yawRate, yaw, hb ? 5 : 10, dt);
  const grip = (hb ? 0.9 : (Math.abs(vR) > 4 ? 2.6 : 9)) * (wint ? .35 : 1);
  vR *= Math.exp(-grip * dt);
  c.vel.copy(_f).multiplyScalar(vF).addScaledVector(_r, vR);
  c.heading += c.yawRate * dt;
  c.pos.addScaledVector(c.vel, dt);
  if (waterAt(c.pos.x, c.pos.z)) { c.pos.x = px; c.pos.z = pz; if (c === cars[playerCarIdx] && c.vel.length() > 6) { shake = .4; thud(c.vel.length()); } c.vel.set(0, 0, 0); }
  c.drift = Math.abs(vR);
  // collisions: 3 circles along the body
  for (const o of [-1.5, 0, 1.5]) {
    _t.copy(c.pos).addScaledVector(_f, o); const before = _t.clone();
    const hit = pushOut(_t, 1.35, 'out');
    if (hit) {
      c.pos.add(_t.sub(before));
      const vn = c.vel.x * hit.x + c.vel.z * hit.z;
      if (vn < 0) { c.vel.x -= hit.x * vn * 1.35; c.vel.z -= hit.z * vn * 1.35; c.vel.multiplyScalar(.75); if (c === cars[playerCarIdx] && -vn > 6) { shake = Math.min(1, -vn / 25); thud(-vn); } }
    }
  }
  // other cars
  for (const o of allCars()) if (o !== c) {
    const dx = c.pos.x - o.pos.x, dz = c.pos.z - o.pos.z, d = Math.hypot(dx, dz);
    if (d < 3.2 && d > .01) { const nx = dx / d, nz = dz / d; c.pos.x += nx * (3.2 - d); c.pos.z += nz * (3.2 - d); const vn = c.vel.x * nx + c.vel.z * nz; if (vn < 0) { c.vel.x -= nx * vn * 1.3; c.vel.z -= nz * vn * 1.3; if (-vn > 6) { shake = Math.min(1, -vn / 25); thud(-vn); } } if (!o.traffic) { o.pos.x -= nx * .3; o.pos.z -= nz * .3; } }
  }
  const lim = EXT + 30; c.pos.x = clamp(c.pos.x, -lim, ISL.x1 + 20); c.pos.z = clamp(c.pos.z, -lim, lim);
  c.y = damp(c.y, groundY(c.pos.x, c.pos.z, 'out'), 14, dt);
  // effects
  if (c.drift > 3.5 && c.vel.length() > 6) {
    for (const sx of [-.8, .8]) { const p = c.pos.clone().addScaledVector(_f, -1.3).addScaledVector(_r, sx); if (Math.random() < .5) puff(p); addSkid(p.x, c.y, p.z, c.heading); }
  }
  c.spin += vF * dt / .5;
  c.lastVF = vF;
}
function syncCar(c) {
  c.g.position.set(c.pos.x, c.y, c.pos.z);
  c.g.rotation.y = c.heading; c.g.rotation.z = -clamp(c.yawRate * (c.lastVF || 0) * .004, -.08, .08);
  for (const n in c.wheels) { const w = c.wheels[n]; w.rotation.x = c.spin; if (n.includes('front')) w.rotation.y = c.steer * .5; }
}
function ding() { const ctx = audio.ctx; if (!ctx || audio.muted) return; const t = ctx.currentTime; [1318, 1760].forEach((f, i) => { const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'triangle'; o.frequency.value = f; g.gain.setValueAtTime(.15, t + i * .07); g.gain.exponentialRampToValueAtTime(.001, t + i * .07 + .25); o.connect(g); g.connect(audio.master); o.start(t + i * .07); o.stop(t + i * .07 + .3); }); }
function thud(v) {
  const ctx = audio.ctx; if (!ctx || audio.muted) return; const t = ctx.currentTime;
  const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'triangle'; o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(40, t + .25); g.gain.setValueAtTime(Math.min(.8, v / 20), t); g.gain.exponentialRampToValueAtTime(.001, t + .3); o.connect(g); g.connect(audio.master); o.start(t); o.stop(t + .35);
}

// traffic AI along the road grid
function nodePos(a, b) { return new V3(a * S, 0, b * S); }
function planLeg(tc) {
  const A = nodePos(...tc.from), B = nodePos(...tc.to); const d = B.clone().sub(A).normalize(); const r = new V3(-d.z, 0, d.x);
  tc.d = d; tc.r = r;
  tc.p0 = A.clone().addScaledVector(d, RW + 3).addScaledVector(r, 3.5); tc.p1 = B.clone().addScaledVector(d, -(RW + 3)).addScaledVector(r, 3.5);
  tc.kind = 'line'; tc.u = 0; tc.len = tc.p0.distanceTo(tc.p1);
}
function planTurn(tc) {
  const [a, b] = tc.to; const opts = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dx, dz]) => Math.abs(a + dx) <= N && Math.abs(b + dz) <= N);
  const back = [Math.round(-tc.d.x), Math.round(-tc.d.z)];
  let choices = opts.filter(o => !(o[0] === back[0] && o[1] === back[1])); if (!choices.length) choices = opts;
  const [dx, dz] = pick(choices); const B = nodePos(a, b); const d2 = new V3(dx, 0, dz), r2 = new V3(-dz, 0, dx);
  const s = tc.p1.clone(), e = B.clone().addScaledVector(d2, RW + 3).addScaledVector(r2, 3.5);
  let ctrl;
  if (d2.dot(tc.d) > .5) ctrl = s.clone().add(e).multiplyScalar(.5);
  else if (d2.dot(tc.d) < -.5) ctrl = B.clone().addScaledVector(tc.d, 4);
  else ctrl = B.clone().addScaledVector(tc.r, 3.5).addScaledVector(r2, 3.5);
  tc.kind = 'turn'; tc.b0 = s; tc.b1 = ctrl; tc.b2 = e; tc.u = 0; tc.len = s.distanceTo(ctrl) + ctrl.distanceTo(e);
  tc.next = [a + dx, b + dz];
}
function spawnTraffic(n) {
  const keys2 = ['a', 'b', 'c', 'd'], cols = ['#e8e8e8', '#111214', '#8a9099', '#1d3557', '#7a1414', '#2f4f3a', '#c9b48a', '#d0d3d6'];
  for (let k = 0; k < n; k++) {
    const a = Math.floor(rnd() * 7) - 3, b = Math.floor(rnd() * 7) - 3; const ki = k % 4;
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dx, dz]) => Math.abs(a + dx) <= N && Math.abs(b + dz) <= N); const [dx, dz] = pick(dirs);
    const c = makeCar(keys2[ki], pick(cols), 0, 0, 0); c.traffic = { from: [a, b], to: [a + dx, b + dz], speed: 0, wait: 0, max: 9 + rnd() * 4 };
    planLeg(c.traffic); c.traffic.u = rnd() * c.traffic.len * .8; traffic.push(c);
  }
}
const _q = new V3();
function updateTraffic(c, dt) {
  const tc = c.traffic;
  // look ahead for obstacles
  let block = false; const f = new V3(Math.sin(c.heading), 0, Math.cos(c.heading));
  const obs = allCars().filter(o => o !== c).map(o => o.pos); for (const r of net.remotes.values()) if (r.foot) obs.push(r.ch.root.position); if (player.mode === 'foot' && player.loc === 'out') obs.push(player.pos);
  for (const p of obs) { _q.copy(p).sub(c.pos); const ahead = _q.dot(f); if (ahead > 0 && ahead < 9 && Math.abs(_q.x * f.z - _q.z * f.x) < 2.4) { block = true; break; } }
  if (block) { tc.wait += dt; if (tc.wait > 4 && tc.wait < 6) block = false; else if (tc.wait >= 6) tc.wait = 0; } else tc.wait = 0;
  tc.speed = damp(tc.speed, block ? 0 : (tc.kind === 'turn' ? tc.max * .55 : tc.max), block ? 6 : 1.5, dt);
  tc.u += tc.speed * dt;
  let p;
  if (tc.kind === 'line') { const t = Math.min(1, tc.u / tc.len); p = tc.p0.clone().lerp(tc.p1, t); if (t >= 1) planTurn(tc); }
  else { const t = Math.min(1, tc.u / tc.len), it = 1 - t; p = tc.b0.clone().multiplyScalar(it * it).addScaledVector(tc.b1, 2 * it * t).addScaledVector(tc.b2, t * t); if (t >= 1) { tc.from = tc.to; tc.to = tc.next; planLeg(tc); } }
  const dx = p.x - c.pos.x, dz = p.z - c.pos.z;
  if (dx * dx + dz * dz > 1e-5) { const target = Math.atan2(dx, dz); c.heading += angDiff(c.heading, target) * Math.min(1, dt * 10); }
  c.spin += Math.hypot(dx, dz) / .5; c.pos.copy(p); c.steer = 0; c.y = 0;
}

function updatePeds(dt) {
  const pc = player.mode === 'car' ? cars[playerCarIdx] : null;
  const threats = traffic.map(c => c).concat(pc ? [pc] : []);
  for (const p of peds) {
    if (p.frozenT > 0) { p.frozenT -= dt; if (p.frozenT <= 0) p.ch.setLook(null, iceOn); continue; }
    const o = ringPoint(p, p.tmp);
    if (p.state === 'walk') {
      p.s += p.dir * p.speed * dt; p.off = damp(p.off, 0, 2, dt);
      for (const c of threats) { const d = c.pos.distanceTo(p.ch.root.position); const sp = c.traffic ? 0 : c.vel.length(); if (d < 2.4 && sp > 4) { p.state = 'down'; p.t = 3.5; p.ch.play('static'); toast('Ein Passant wurde umgestoßen! Pass auf!', '#ff3d8b'); break; } if (!c.traffic && d < 9 && sp > 5) { p.state = 'dodge'; p.t = 1.4; p.ch.play('jump', 1.2); break; } }
    } else if (p.state === 'dodge') { p.off = damp(p.off, 2.6, 6, dt); p.t -= dt; if (p.t <= 0) { p.state = 'walk'; p.ch.play('walk', p.speed * .8); } }
    else if (p.state === 'down') { p.t -= dt; if (p.t <= 0) { p.state = 'walk'; p.ch.play('walk', p.speed * .8); } }
    // pedestrians avoid the player on foot
    const root = p.ch.root;
    root.position.copy(o.pos).addScaledVector(new V3(o.nx, 0, o.nz), -p.off);
    if (p.state === 'down') { root.rotation.set(-Math.PI / 2, Math.atan2(o.dx, o.dz), 0, 'YXZ'); root.position.y = .3; }
    else { root.rotation.set(0, Math.atan2(o.dx, o.dz) + CHAR_ROT, 0); }
    p.ch.mixer.update(dt);
  }
}

function updateFoot(dt) {
  const me = player, ch = me.ch;
  if (frozenMe()) { ch.play('idle'); return; }
  if (action || menuOpen) { ch.play(action ? (action.label === 'Tanzen' ? 'jump' : 'walk') : 'idle', action ? 1.4 : 1); return; }
  if (me.fly) { // admin flight: W/S forward/back, A/D turn, Space up, Q down, Shift fast
    const turn = (K('a', 'arrowleft') ? 1 : 0) - (K('d', 'arrowright') ? 1 : 0), mv = (K('w', 'arrowup') ? 1 : 0) - (K('s', 'arrowdown') ? 1 : 0), up = (K(' ') ? 1 : 0) - (K('q') ? 1 : 0);
    const sp = K('shift', 'ShiftLeft') ? 45 : 16; me.yaw += turn * 2.4 * dt;
    me.pos.x += Math.sin(me.yaw) * mv * sp * dt; me.pos.z += Math.cos(me.yaw) * mv * sp * dt; me.y = clamp(me.y + up * sp * .7 * dt, 0, 160); me.vy = 0;
    ch.play('jump', .5); return;
  }
  const turn = (K('a', 'arrowleft') ? 1 : 0) - (K('d', 'arrowright') ? 1 : 0);
  const mv = (K('w', 'arrowup') ? 1 : 0) - (K('s', 'arrowdown') ? 1 : 0);
  me.yaw += turn * 2.8 * dt;
  const sprint = K('shift', 'ShiftLeft') && stats.energy > 3 && mv > 0;
  const swim = me.loc === 'out' && waterAt(me.pos.x, me.pos.z) && !isWinter() && me.y < WATER_Y - .5; me.swim = swim;
  const sp = mv * (swim ? (sprint ? 4.2 : 2.6) : sprint ? 7 + stats.stamina * .04 : 3.6) * (mv < 0 ? .6 : 1);
  me.pos.x += Math.sin(me.yaw) * sp * dt; me.pos.z += Math.cos(me.yaw) * sp * dt;
  if (sprint) stats.energy = Math.max(0, stats.energy - dt * .5);
  // collisions
  if (me.loc === 'out') {
    pushOut(me.pos, .45, 'out');
    if (!me.fly) for (const c of allCars()) { const dx = me.pos.x - c.pos.x, dz = me.pos.z - c.pos.z, d = Math.hypot(dx, dz); if (d < 2 && d > .01) { me.pos.x += dx / d * (2 - d); me.pos.z += dz / d * (2 - d); } }
    const lim = EXT + 30; me.pos.x = clamp(me.pos.x, -lim, ISL.x1 + 60); me.pos.z = clamp(me.pos.z, -lim - 60, lim + 60);
  } else {
    const r = rooms[me.loc]; pushOut(me.pos, .45, me.loc);
    me.pos.x = clamp(me.pos.x, r.base.x - r.W / 2 + .6, r.base.x + r.W / 2 - .6); me.pos.z = clamp(me.pos.z, r.base.z - r.D / 2 + .6, r.base.z + r.D / 2 - .6);
  }
  // jump
  const gy = groundY(me.pos.x, me.pos.z, me.loc);
  if (K(' ') && me.y <= gy + .01 && !me.swim) me.vy = 6;
  if (me.swim && gy > me.y + .5) me.vy = Math.max(me.vy, 7); // climb out at the quay
  me.vy -= 20 * dt; me.y += me.vy * dt; if (me.y < gy) { me.y = gy; me.vy = 0; }
  ch.play(me.swim ? 'walk' : me.y > gy + .05 ? 'jump' : mv ? 'walk' : 'idle', me.swim ? (mv ? 1.6 : .7) : mv ? (sprint ? 2.2 : 1.1) * (mv < 0 ? -1 : 1) : 1);
}

// camera
const camPos = new V3(), camLook = new V3();
function updateCamera(dt) {
  if (!dragging) camOrbit = damp(camOrbit, 0, 1.5, dt);
  let target, look, dist, height;
  if (player.mode === 'car') {
    const c = cars[playerCarIdx]; const velYaw = c.vel.length() > 3 ? Math.atan2(c.vel.x, c.vel.z) : c.heading;
    const dirYaw = c.lastVF < -1 ? c.heading : c.heading + angDiff(c.heading, velYaw) * .5;
    camYaw += angDiff(camYaw, dirYaw) * Math.min(1, dt * 3.2);
    dist = camFar ? 15 : 9.5; height = camFar ? 6.5 : 3.8;
    target = c.pos.clone().setY(c.y); look = target.clone().add(new V3(Math.sin(c.heading) * 3, 1.4, Math.cos(c.heading) * 3));
    camera.fov = damp(camera.fov, 62 + Math.min(18, c.vel.length() * .45), 3, dt);
  } else {
    camYaw += angDiff(camYaw, player.yaw) * Math.min(1, dt * 4);
    const inside = player.loc !== 'out';
    dist = inside ? 6.5 : 6.5; height = inside ? 3.4 : 3;
    target = player.pos.clone().setY(player.y); look = target.clone().add(new V3(0, 1.6, 0));
    camera.fov = damp(camera.fov, 60, 3, dt);
  }
  const y = camYaw + camOrbit;
  const want = target.clone().add(new V3(-Math.sin(y) * dist, height, -Math.cos(y) * dist));
  if (player.loc !== 'out') { const r = rooms[player.loc]; want.x = clamp(want.x, r.base.x - r.W / 2 + .3, r.base.x + r.W / 2 - .3); want.z = clamp(want.z, r.base.z - r.D / 2 + .3, r.base.z + r.D / 2 + 8); want.y = Math.min(want.y, r.H - .4); }
  if (camPos.distanceTo(want) > 30) { camPos.copy(want); camLook.copy(look); }
  camPos.lerp(want, 1 - Math.exp(-8 * dt)); camLook.lerp(look, 1 - Math.exp(-12 * dt));
  camera.position.copy(camPos);
  if (shake > 0) { camera.position.x += (Math.random() - .5) * shake; camera.position.y += (Math.random() - .5) * shake; shake = Math.max(0, shake - dt * 2.5); }
  camera.lookAt(camLook); camera.updateProjectionMatrix();
  const focus = player.mode === 'car' ? cars[playerCarIdx].pos : player.pos;
  sun.target.position.copy(focus); sun.position.copy(focus).add(SUN_OFF);
}

// interactions
let currentInteract = null;
function findInteract() {
  const inCarNow = player.mode === 'car'; const p = inCarNow ? cars[playerCarIdx].pos : player.pos; let best = null, bd = 1e9;
  for (const it of interacts) {
    if (it.loc !== player.loc || (it.admin && !net.admin)) continue; if (!!it.car !== inCarNow) continue;
    const d = Math.hypot(p.x - it.pos.x, p.z - it.pos.z); if (d < it.r && d < bd) { bd = d; best = it; }
  }
  if (inCarNow && best && cars[playerCarIdx].vel.length() > 1.5) best = null;
  return best;
}

// ---------------------------------------------------------------- HUD
const BARS = [['energy', 'Energie', '#7dffb0'], ['strength', 'Kraft', '#ff7a45'], ['stamina', 'Ausdauer', '#19e3c6'], ['fun', 'Spaß', '#ff3d8b']];
$('bars').innerHTML = BARS.map(([k, l, c]) => `<div class="bar"><span>${l}</span><i><b id="b_${k}" style="background:${c}"></b></i><span id="t_${k}"></span></div>`).join('');
$('help').innerHTML = '<kbd>F</kbd>Ein-/Aussteigen <kbd>E</kbd>Benutzen <kbd>Leertaste</kbd>Drift/Springen <kbd>C</kbd>Kamera <kbd>K</kbd>Skin <kbd>M</kbd>Ton <kbd>H</kbd>Hilfe';
const mapCv = $('map'), mg = mapCv.getContext('2d'); let mapBg;
const MS = 380 / (2 * (EXT + 40)); const mx = x => (x + EXT + 40) * MS;
function drawMapBg() {
  mapBg = document.createElement('canvas'); mapBg.width = mapBg.height = 380; const g = mapBg.getContext('2d');
  g.fillStyle = '#5b8a3f'; g.fillRect(0, 0, 380, 380); g.fillStyle = '#3a3d45'; g.fillRect(mx(-EXT - RW), mx(-EXT - RW), (2 * EXT + 2 * RW) * MS, (2 * EXT + 2 * RW) * MS);
  for (let i = -N; i < N; i++) for (let j = -N; j < N; j++) {
    const park = PARKS.some(p => p[0] === i && p[1] === j);
    g.fillStyle = '#c9c3b6'; g.fillRect(mx(i * S + RW), mx(j * S + RW), (S - 2 * RW) * MS, (S - 2 * RW) * MS);
    g.fillStyle = park ? '#78b04f' : '#9a8f86'; g.fillRect(mx(i * S + RW + SW), mx(j * S + RW + SW), 42 * MS, 42 * MS);
  }
  g.font = 'bold 9px "Russo One", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  for (const s of SHOPS) { const d = shopDoors[s.id]; if (!d) continue; const c = { gym: '#ff7a45', disco: '#ff3d8b', kiosk: '#2a9d8f', bank: '#1d3557', tanke: '#e63946' }[s.id]; g.fillStyle = c; g.beginPath(); g.arc(mx(d.pos.x), mx(d.pos.z), 6, 0, 7); g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.stroke(); g.fillStyle = '#fff'; g.fillText(s.icon, mx(d.pos.x), mx(d.pos.z) + 1); }
}
function drawMap() {
  const p = player.loc !== 'out' ? player.outsidePos.pos : player.mode === 'car' ? cars[playerCarIdx].pos : player.pos;
  const yaw = player.mode === 'car' ? cars[playerCarIdx].heading : player.yaw;
  const Z = 1.9;
  mg.fillStyle = '#5b8a3f'; mg.fillRect(0, 0, 380, 380);
  mg.save(); mg.translate(190, 190); mg.scale(Z, Z); mg.translate(-mx(p.x), -mx(p.z));
  mg.drawImage(mapBg, 0, 0);
  for (const c of cars) { if (c === cars[playerCarIdx] && player.mode === 'car') continue; mg.fillStyle = c.traffic ? '#eee' : '#ffd166'; mg.fillRect(mx(c.pos.x) - 2, mx(c.pos.z) - 2, 4, 4); }
  if (player.mode === 'foot') { const c = cars[playerCarIdx]; mg.fillStyle = '#ffd166'; mg.strokeStyle = '#000'; mg.lineWidth = 1; mg.beginPath(); mg.arc(mx(c.pos.x), mx(c.pos.z), 4, 0, 7); mg.fill(); mg.stroke(); }
  for (const r of net.remotes.values()) { const s3 = r.pres.s; if (!s3 || s3.l !== 'out' || !Array.isArray(s3.p)) continue; mg.fillStyle = '#19e3c6'; mg.strokeStyle = '#000'; mg.lineWidth = 1; mg.beginPath(); mg.arc(mx(+s3.p[0]), mx(+s3.p[2]), 4, 0, 7); mg.fill(); mg.stroke(); }
  mg.restore();
  if (job) { // marker, clamped to the map edge
    let x = 190 + (mx(job.target.x) - mx(p.x)) * Z, y = 190 + (mx(job.target.z) - mx(p.z)) * Z; x = clamp(x, 12, 368); y = clamp(y, 12, 368);
    mg.fillStyle = '#ffb347'; mg.strokeStyle = '#fff'; mg.lineWidth = 3; mg.beginPath(); mg.arc(x, y, 11 + Math.sin(performance.now() / 150) * 3, 0, 7); mg.fill(); mg.stroke();
  }
  mg.save(); mg.translate(190, 190); mg.rotate(-yaw + Math.PI); mg.fillStyle = '#fff'; mg.strokeStyle = '#ff3d8b'; mg.lineWidth = 4; mg.beginPath(); mg.moveTo(0, -16); mg.lineTo(11, 12); mg.lineTo(0, 5); mg.lineTo(-11, 12); mg.closePath(); mg.fill(); mg.stroke(); mg.restore();
}
function placeName() {
  if (player.loc !== 'out') return ({ jail: 'Bannraum', gym: 'Power Gym', disco: 'Neon Club', kiosk: 'Kiosk 24', bank: 'Stadtbank', tanke: 'TANKE' })[player.loc];
  const p = player.mode === 'car' ? cars[playerCarIdx].pos : player.pos;
  const streets = ['Hafenstraße', 'Palmenallee', 'Sonnenweg', 'Boulevard', 'Neonstraße', 'Strandweg', 'Lagunenweg'];
  const lx = ((p.x % S) + S) % S, lz = ((p.z % S) + S) % S; const nearX = Math.min(lx, S - lx) < RW, nearZ = Math.min(lz, S - lz) < RW;
  if (nearZ && !nearX) return streets[(Math.round(p.z / S) + 3) % 7]; if (nearX && !nearZ) return streets[(Math.round(p.x / S) + 6) % 7].replace('straße', 'ring');
  if (nearX && nearZ) return 'Kreuzung'; return 'Bürgersteig';
}
let hudT = 0;
function updateHUD() {
  $('cash').textContent = fmt(stats.cash); $('bank').textContent = 'Konto: ' + fmt(stats.bank);
  for (const [k] of BARS) { $('b_' + k).style.width = stats[k] + '%'; $('t_' + k).textContent = Math.round(stats[k]); }
  const inCarNow = player.mode === 'car'; $('speedo').style.display = inCarNow ? 'block' : 'none';
  if (inCarNow) { const c = cars[playerCarIdx]; $('kmh').textContent = Math.round(c.vel.length() * 3.6); $('fuelb').style.width = (c.fuel / 60 * 100) + '%'; $('fuelb').style.background = c.fuel < 8 ? '#ff3d8b' : '#ffb347'; $('fuelt').textContent = Math.round(c.fuel) + ' L'; $('drift').textContent = driftShow > 0 ? `DRIFT ${Math.round(driftScore)}` : ''; }
  $('place').textContent = placeName();
  const pr = $('prompt');
  if (currentInteract && !menuOpen && !action) { pr.style.display = 'block'; pr.innerHTML = '<kbd>E</kbd>'; pr.append(currentInteract.label); }
  else if (player.mode === 'foot' && player.loc === 'out' && !menuOpen && cars.some(c => !c.traffic && c.pos.distanceTo(player.pos) < 4.2)) { pr.style.display = 'block'; pr.innerHTML = '<kbd>F</kbd>Einsteigen'; }
  else if (player.mode === 'car' && Object.values(shopDoors).some(d => d.pos.distanceTo(cars[playerCarIdx].pos) < 7)) { pr.style.display = 'block'; pr.innerHTML = '<kbd>F</kbd>Aussteigen, um den Laden zu betreten'; }
  else pr.style.display = 'none';
  const mi = $('mission');
  if (job) { mi.style.display = 'block'; const p = player.mode === 'car' ? cars[playerCarIdx].pos : player.pos; mi.innerHTML = `<b>Lieferjob</b><br>Ziel: ${Math.round(p.distanceTo(job.target))} m · Zeit: ${Math.ceil(job.time)} s<br>Lohn: ${job.reward} €`; }
  else mi.style.display = 'none';
  $('progress').style.display = action ? 'block' : 'none';
  if (action) { $('progt').textContent = action.label; $('progb').style.width = (action.t / action.dur * 100) + '%'; }
}

// ---------------------------------------------------------------- main loop
const clock = new THREE.Clock(); let interestT = 0, energyT = 0;
function frame() {
  const dt = Math.min(clock.getDelta(), 1 / 30);
  pollPad();
  if (started) step(dt);
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
function step(dt) {
  const me = player;
  // player car
  const pc = cars[playerCarIdx];
  const driving = me.mode === 'car' && !menuOpen && !action && !frozenMe();
  const inp = driving ? { up: K('w', 'arrowup'), down: K('s', 'arrowdown'), left: K('a', 'arrowleft'), right: K('d', 'arrowright'), hand: K(' ') } : { hand: me.mode === 'car' };
  for (const c of cars) if (!c.traffic) { if (c === pc && me.mode === 'car') updateCar(c, dt, inp); else if (c.vel.lengthSq() > .01) updateCar(c, dt, { hand: true }); }
  if (!net.state.frozen) for (const c of traffic) updateTraffic(c, dt);
  for (const c of cars) syncCar(c);
  // drift score
  if (me.mode === 'car' && pc.drift > 4 && pc.vel.length() > 8) { driftScore += pc.drift * dt * 10; driftShow = 1.2; }
  else if (driftShow > 0) { driftShow -= dt; if (driftShow <= 0) { if (driftScore > 150) { const bonus = Math.round(driftScore / 50); stats.cash += bonus; stats.fun = Math.min(100, stats.fun + 2); toast(`Drift! ${Math.round(driftScore)} Punkte · +${bonus} €`, '#ff3d8b'); } driftScore = 0; } }
  // player on foot
  if (me.mode === 'foot') updateFoot(dt);
  else { me.pos.copy(pc.pos); }
  me.ch.root.position.set(me.pos.x, me.y, me.pos.z); me.ch.root.rotation.y = me.yaw + CHAR_ROT; me.ch.mixer.update(dt);
  if (!net.state.frozen) { updatePeds(dt); for (const n of roomNPCs) n.mixer.update(dt); }
  updateIce(); updateSea(dt); updateAutoEvents(dt);
  me.ch.setLook(mySkin(), frozenMe());
  if (coins.length) { const p = me.mode === 'car' ? pc.pos : me.pos; const t2 = performance.now() / 1000;
    for (let k = coins.length - 1; k >= 0; k--) { const c = coins[k]; c.rotation.y = t2 * 2.5 + k; c.position.y = 1.2 + Math.sin(t2 * 3 + k) * .2;
      if (me.loc === 'out' && Math.hypot(p.x - c.position.x, p.z - c.position.z) < (me.mode === 'car' ? 2.8 : 1.6) && Math.abs((me.mode === 'car' ? pc.y : me.y) - c.position.y) < 3) { scene.remove(c); coins.splice(k, 1); stats.cash += 25; toast(`+25 € Goldmünze · noch ${coins.length}`, '#ffcf33'); ding(); } } }
  // actions
  if (action) { action.t += dt; if (action.t >= action.dur) { const a = action; action = null; a.done(); } }
  // interiors animation
  const disco = rooms.disco; if (disco && me.loc === 'disco') {
    beatPulse = Math.max(0, beatPulse - dt * 4); const tt = performance.now() / 1000;
    const cols = ['#ff3d8b', '#19e3c6', '#ffe14d', '#7b5cff', '#ff7a45']; const c = new THREE.Color();
    for (let k = 0; k < 64; k++) { const a = k >> 3, b = k & 7; c.set(cols[(a + b + Math.floor(tt * 2.07 * (1 + music.song * .1))) % cols.length]).multiplyScalar(.35 + beatPulse * .9 * ((a + b) % 2 ? 1 : .6)); disco.tiles.setColorAt(k, c); }
    disco.tiles.instanceColor.needsUpdate = true; disco.ball.rotation.y += dt * .8;
    disco.beams.forEach((b, k) => { b.rotation.z = Math.sin(tt * 1.3 + k) * .6; b.rotation.x = Math.cos(tt * .9 + k * 2) * .4; });
    iLights[0].intensity = 80 + beatPulse * 200; iLights[1].color.setHSL((tt * .1) % 1, 1, .5);
    disco.dancers.forEach((d, k) => d.root.rotation.y += Math.sin(tt + k) * dt);
  }
  // job
  if (job) {
    job.time -= dt; beam.material.opacity = .25 + Math.sin(performance.now() / 200) * .1;
    const p = me.mode === 'car' ? pc.pos : me.pos;
    if (me.loc === 'out' && Math.hypot(p.x - job.target.x, p.z - job.target.z) < 6) { stats.cash += job.reward; toast(`Lieferung angekommen! +${job.reward} €`, '#7dffb0'); job = null; beam.visible = false; }
    else if (job.time <= 0) { toast('Lieferjob abgelaufen.', '#ff3d8b'); job = null; beam.visible = false; }
  }
  // economy
  interestT += dt; if (interestT > 60) { interestT = 0; const z = Math.round(stats.bank * .01 * 100) / 100; if (z > 0) { stats.bank += z; toast(`Zinsen gutgeschrieben: +${fmt(z)}`, '#7dffb0'); } }
  energyT += dt; if (energyT > 20) { energyT = 0; stats.energy = Math.max(0, stats.energy - 1); stats.fun = Math.max(0, stats.fun - .5); }
  if (me.mode === 'car' && pc.fuel <= 0 && !pc.warned) { pc.warned = true; toast('Tank leer! Schieb … oder kauf an der Tanke einen Kanister.', '#ff3d8b'); } if (pc.fuel > 1) pc.warned = false;
  // smoke
  for (const o of smoke) if (o.life > 0) { o.life -= dt * .9; o.s.position.addScaledVector(o.v, dt); const s = 1.2 + (1 - o.life) * 3; o.s.scale.set(s, s, s); o.s.material.opacity = Math.max(0, o.life * .5); if (o.life <= 0) o.s.visible = false; }
  // audio
  if (audio.ctx) {
    const t = audio.ctx.currentTime; const inC = me.mode === 'car' && me.loc === 'out'; const sp = Math.abs(pc.lastVF || 0);
    const gear = sp < 10 ? sp / 10 : sp < 22 ? (sp - 10) / 12 : (sp - 22) / 20;
    audio.eng.o1.frequency.setTargetAtTime(45 + gear * 70 + (K('w', 'arrowup') && inC ? 12 : 0), t, .05); audio.eng.o2.frequency.setTargetAtTime(46.5 + gear * 70, t, .05);
    audio.eng.f.frequency.setTargetAtTime(400 + gear * 900, t, .1);
    audio.eng.g.gain.setTargetAtTime(inC && !audio.muted ? .09 : 0, t, .1);
    audio.skid.gain.setTargetAtTime(inC && !audio.muted && pc.drift > 4 && pc.vel.length() > 6 ? .12 : 0, t, .05);
    updateMusic();
  }
  updateCamera(dt);
  currentInteract = findInteract();
  updateNet(dt);
  hudT += dt; if (hudT > .1) { hudT = 0; updateHUD(); drawMap(); }
}

// ---------------------------------------------------------------- boot
async function boot() {
  await document.fonts?.load?.('40px "Russo One"').catch(() => { });
  await loadModels();
  initFacades();
  buildWorld();
  buildInteriors();
  buildJail();
  buildSea();
  // the player's car and a few parked cars
  makeCar('car_red', '#b3121b', -30, 3.5, Math.PI / 2);
  makeCar('car_yellow', '#f2b705', -S - 24, -RW - 1.2 + 9.5, Math.PI / 2).fuel = 25;
  makeCar('car_purple', '#1e3a8a', S + 8 + 3.5, S + 30, 0).fuel = 50;
  makeCar('car_green', '#e9e9e9', -2 * S + 3.5, -S + 20, Math.PI).fuel = 30;
  spawnTraffic(10);
  spawnPeds(46);
  player.ch = makeCharacter(null); player.ch.root.visible = false; player.ch.play('idle');
  player.pos.copy(cars[0].pos); camYaw = cars[0].heading;
  player.outsidePos = { pos: shopDoors.bank.pos.clone(), yaw: 0 };
  drawMapBg(); updateHUD();
  const btn = $('play'); btn.disabled = false; btn.textContent = 'Spielen';
  if (failed.length) toast(`${failed.length} Modelle fehlen, Platzhalter aktiv`);
  window.__game = { net, setEvent, broadcastState, onPeers, updateNetUI, applyAdminState, teleportTo, toggleFly, player, cars, stats, rooms, enterShop, exitShop, toggleCar, step, keys, peds, traffic, failed, camera, scene, renderer, shopDoors, setStarted: v => started = v };
}
function start() {
  if (started || $('play').disabled) return;
  started = true; $('start').style.display = 'none'; $('hud').style.display = 'block';
  initAudio(); clock.getDelta(); updateNetUI();
  toast("Willkommen in iron´s neon city! Fahr los mit W, drifte mit der Leertaste.");
  initNet();
}
$('play').addEventListener('click', start);
addEventListener('keydown', e => { if (!started && e.key === 'Enter') start(); });
boot().catch(e => { console.error(e); $('play').textContent = 'Fehler: ' + e.message; });
requestAnimationFrame(frame);
