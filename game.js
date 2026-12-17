import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { Sky } from 'three/addons/objects/Sky.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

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

// graphics quality: low (fast), mid, ultra. Chosen on the start screen or with the ⚙ button.
const QUAL = { low: { name: 'Niedrig', pr: 1, sh: 0, post: false, ao: false, photo: false, rain: 1200, pl: 0, peds: 16, traffic: 6, cull: 55 }, mid: { name: 'Mittel', pr: 1.25, sh: 2048, post: true, ao: false, photo: true, rain: 4000, pl: 2, peds: 24, traffic: 9, cull: 75 }, ultra: { name: 'Ultra', pr: 1.5, sh: 2048, post: true, ao: true, photo: true, rain: 9000, pl: 4, peds: 32, traffic: 10, cull: 110 } };
const IS_MOBILE = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && innerWidth < 1100);
let qName = IS_MOBILE ? 'low' : 'mid'; try { qName = localStorage.getItem('inc-quality') || qName; } catch (e) { } if (!QUAL[qName]) qName = 'mid';
// ?bench (or ?bench=low|mid|ultra) runs a fixed 30 s camera route and prints a one-line performance summary
const BENCH_Q = new URLSearchParams(location.search).get('bench'); const BENCH_ON = BENCH_Q !== null; if (BENCH_ON && QUAL[BENCH_Q]) qName = BENCH_Q;
const Q = { ...QUAL[qName] }; if (window.claude) Q.photo = false; // the claude.ai copy ships without the photo textures and the sports car
const renderer = new THREE.WebGLRenderer({ canvas: $('c'), antialias: !Q.post, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, Q.pr));
renderer.shadowMap.enabled = Q.sh > 0;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.62;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, 1, 0.3, Q.sh ? 900 : 620);
let composer = null, bloom = null, gtao = null, grade = null;
function resize() { const w = innerWidth, h = innerHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); if (composer) { composer.setPixelRatio(renderer.getPixelRatio()); composer.setSize(w, h); } }
const GradeShader = { uniforms: { tDiffuse: { value: null }, uSat: { value: 1.08 }, uCon: { value: 1.06 }, uVig: { value: .32 }, uTint: { value: new THREE.Vector3(1, 1, 1) }, uTime: { value: 0 }, uGrain: { value: .025 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform float uSat, uCon, uVig, uTime, uGrain; uniform vec3 uTint; varying vec2 vUv;
    void main(){ vec3 c = texture2D(tDiffuse, vUv).rgb; float l = dot(c, vec3(.2126, .7152, .0722)); c = mix(vec3(l), c, uSat); c = (c - .5) * uCon + .5; c *= uTint;
      vec2 d = vUv - .5; c *= 1. - uVig * dot(d, d) * 2.2; float n = fract(sin(dot(vUv * vec2(12.9898, 78.233) + uTime, vec2(1.))) * 43758.5453); c += (n - .5) * uGrain;
      gl_FragColor = vec4(clamp(c, 0., 1.), 1.); }` };
function setupPost() {
  if (!Q.post) return;
  const rt = new THREE.WebGLRenderTarget(innerWidth, innerHeight, { type: THREE.HalfFloatType, samples: 4 });
  composer = new EffectComposer(renderer, rt);
  composer.addPass(new RenderPass(scene, camera));
  if (Q.ao) { gtao = new GTAOPass(scene, camera, innerWidth, innerHeight); gtao.blendIntensity = .85; gtao.updateGtaoMaterial({ radius: .6, distanceExponent: 1.5, thickness: 1, scale: 1 }); composer.addPass(gtao); }
  bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth / 2, innerHeight / 2), .3, .55, .9); composer.addPass(bloom);
  composer.addPass(new OutputPass());
  grade = new ShaderPass(GradeShader); composer.addPass(grade);
  resize();
}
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
const pmrem = new THREE.PMREMGenerator(renderer), envScene = new THREE.Scene(), envSky = makeSky(10); envScene.add(envSky); let envRT = null;
function bakeEnv() { const old = envRT; envRT = pmrem.fromScene(envScene, 0, 0.1, 100); scene.environment = envRT.texture; if (old) old.dispose(); }
bakeEnv(); scene.environmentIntensity = .9;
const HORIZON = new THREE.Color('#c4cfd8');
const outFog = new THREE.Fog(HORIZON, 150, 480); scene.fog = outFog;
const hemi = new THREE.HemisphereLight(0xdfe9f5, 0x5e5446, .5); scene.add(hemi);
const SUN_I = 4.2;
const sun = new THREE.DirectionalLight(0xffe2c0, SUN_I);
sun.castShadow = Q.sh > 0; sun.shadow.mapSize.set(Q.sh || 512, Q.sh || 512);
Object.assign(sun.shadow.camera, { left: -60, right: 60, top: 60, bottom: -60, near: 1, far: 400 });
sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.04;
scene.add(sun, sun.target);
const SUN_OFF = SUN_DIR.clone().multiplyScalar(180);
// interior lights (re-used, so shaders never recompile)
const iLights = [0, 1, 2].map(() => { const l = new THREE.PointLight(0xffffff, 0, 40, 1.4); scene.add(l); return l; });
const outLights = [], statueLights = [];
// lights are never switched on/off by visibility (that changes the light count and recompiles every shader = the freeze when entering a shop); unused ones get intensity 0
function lightsFor(inside) { iLights.forEach(l => { if (!inside) l.intensity = 0; }); outLights.forEach(l => { if (inside) l.intensity = 0; }); if (inside) statueLights.forEach(l => l.intensity = 0); }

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
function shrink(c, n) { const o = document.createElement('canvas'); o.width = o.height = n; const x = o.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(c, 0, 0, n, n); return o; }
function heightToNormal(hc, strength = 2.5) { // canvas height map -> tangent-space normal map texture
  const W = hc.width, H = hc.height, src = hc.getContext('2d').getImageData(0, 0, W, H).data, out = new ImageData(W, H), o = out.data;
  const h = (x, y) => src[(((y + H) % H) * W + ((x + W) % W)) * 4] / 255;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const dx = (h(x + 1, y) - h(x - 1, y)) * strength, dy = (h(x, y + 1) - h(x, y - 1)) * strength; const l = Math.hypot(dx, dy, 1), i = (y * W + x) * 4; o[i] = (-dx / l * .5 + .5) * 255; o[i + 1] = (dy / l * .5 + .5) * 255; o[i + 2] = (1 / l * .5 + .5) * 255; o[i + 3] = 255; }
  const c = document.createElement('canvas'); c.width = W; c.height = H; c.getContext('2d').putImageData(out, 0, 0); const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; return t;
}
function facade(st) {
  const W = 1024, C = 256; const mk = () => { const c = document.createElement('canvas'); c.width = c.height = W; return [c, c.getContext('2d')]; };
  const [col, g] = mk(), [rc, r] = mk(), [hc, hg] = mk(), [ec, e] = mk();
  g.fillStyle = st.wall; g.fillRect(0, 0, W, W); r.fillStyle = '#e6e6e6'; r.fillRect(0, 0, W, W); hg.fillStyle = '#808080'; hg.fillRect(0, 0, W, W); e.fillStyle = '#000'; e.fillRect(0, 0, W, W);
  const [mc, mg] = mk(); mg.fillStyle = '#fff'; mg.fillRect(0, 0, W, W); let maskOn = false;
  const H = (x, y, w, h, v) => { hg.fillStyle = `rgb(${v},${v},${v})`; hg.fillRect(x, y, w, h); if (maskOn) { mg.fillStyle = '#000'; mg.fillRect(x, y, w, h); } };
  if (st.brick) { for (let y = 0; y < W; y += 14) for (let x = ((y / 14) % 2) * 15 - 15; x < W; x += 30) { const v = (R0() - .5) * 40; g.fillStyle = `rgba(${v > 0 ? '255,255,255' : '0,0,0'},${Math.abs(v) / 220})`; g.fillRect(x, y, 29, 13); }
    g.fillStyle = 'rgba(215,205,190,.45)'; for (let y = 13; y < W; y += 14) g.fillRect(0, y, W, 2); for (let y = 0; y < W; y += 14) for (let x = ((y / 14) % 2) * 15 - 15; x < W; x += 30) g.fillRect(x + 28, y, 2, 13);
    hg.fillStyle = '#5a5a5a'; for (let y = 13; y < W; y += 14) hg.fillRect(0, y, W, 2); for (let y = 0; y < W; y += 14) for (let x = ((y / 14) % 2) * 15 - 15; x < W; x += 30) hg.fillRect(x + 28, y, 2, 13); }
  else if (st.panel) { g.strokeStyle = 'rgba(0,0,0,.18)'; g.lineWidth = 2; for (let y = 0; y < W; y += 64) { g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); H(0, y, W, 2, 90); } for (let x = 0; x < W; x += 128) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, W); g.stroke(); H(x, 0, 2, W, 90); } specks(g, W, W, 6000, ['rgba(0,0,0,.05)', 'rgba(255,255,255,.06)'], 1, 2); }
  else { specks(g, W, W, 26000, ['rgba(0,0,0,.07)', 'rgba(255,255,255,.08)'], 1, 2.5); blotches(g, W, W, 26, 'rgba(0,0,0,.05)', 30, 120); for (let k = 0; k < 9000; k++) { const v = 118 + R0() * 20; hg.fillStyle = `rgb(${v},${v},${v})`; hg.fillRect(R0() * W, R0() * W, 2, 2); } }
  maskOn = true;
  // floor bands / pilasters
  if (!st.glass) for (let b = 0; b < 4; b++) { g.fillStyle = 'rgba(0,0,0,.08)'; g.fillRect(0, b * C + C - 10, W, 10); g.fillStyle = st.sill; g.globalAlpha = .55; g.fillRect(0, b * C + C - 8, W, 5); g.globalAlpha = 1; H(0, b * C + C - 8, W, 5, 170); }
  const sky = (x, y, w, h) => { const gr = g.createLinearGradient(x, y, x + w * .4, y + h); gr.addColorStop(0, st.g1 || '#b9cde0'); gr.addColorStop(.45, st.g2 ? st.g1 : '#6f87a0'); gr.addColorStop(1, st.g2 || '#24323f'); g.fillStyle = gr; g.fillRect(x, y, w, h);
    g.fillStyle = 'rgba(255,255,255,.10)'; g.beginPath(); g.moveTo(x + w * .15, y); g.lineTo(x + w * .45, y); g.lineTo(x + w * .1, y + h); g.lineTo(x - w * .2, y + h); g.closePath(); g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip(); g.fill(); g.restore();
    for (let k = 0; k < 3; k++) { g.fillStyle = 'rgba(255,255,255,.06)'; g.beginPath(); g.ellipse(x + R0() * w, y + R0() * h * .5, w * .3, h * .08, 0, 0, 7); g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip(); g.fill(); g.restore(); } };
  const interior = (x, y, w, h) => { const k = R0();
    if (k < .22) { g.fillStyle = 'rgba(255,210,140,.5)'; g.fillRect(x, y, w, h); g.fillStyle = 'rgba(60,40,30,.35)'; g.fillRect(x + w * .1, y + h * .55, w * .35, h * .45); }
    else if (k < .45) { const cc = pick(['rgba(240,232,214,.92)', 'rgba(205,195,175,.9)', 'rgba(160,55,48,.7)', 'rgba(70,90,120,.7)']); g.fillStyle = cc; const cw = w * (.2 + R0() * .25); g.fillRect(x, y, cw, h); g.fillRect(x + w - cw * (.5 + R0() * .5), y, cw, h); g.fillStyle = 'rgba(0,0,0,.12)'; for (let i = 0; i < cw; i += 7) g.fillRect(x + i, y, 2, h); }
    else if (k < .6) { g.fillStyle = 'rgba(232,232,226,.85)'; const bh = h * (.2 + R0() * .7); for (let yy = y; yy < y + bh; yy += 6) g.fillRect(x, yy, w, 4); }
    else if (k < .66) { g.fillStyle = 'rgba(40,120,60,.85)'; g.beginPath(); g.ellipse(x + w * .5, y + h * .85, w * .3, h * .14, 0, 0, 7); g.fill(); } };
  if (st.glass) {
    for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) { const x = a * C, y = b * C;
      sky(x + 6, y + 6, C - 12, C - 12); if (R0() < .25) { g.fillStyle = 'rgba(255,232,190,.16)'; g.fillRect(x + 6, y + 6, C - 12, C - 12); } if (R0() < .2) interior(x + 6, y + C * .5, C - 12, C * .45);
      r.fillStyle = '#0a0a0a'; r.fillRect(x + 6, y + 6, C - 12, C - 12); H(x + 6, y + 6, C - 12, C - 12, 110);
      g.fillStyle = st.frame; g.fillRect(x, y, C, 6); g.fillRect(x, y, 6, C); g.fillRect(x, y + C * .72, C, 5); H(x, y, C, 6, 200); H(x, y, 6, C, 200); H(x, y + C * .72, C, 5, 190);
      if (R0() < .5) { e.fillStyle = pick(['#ffcf8a', '#ffe2b0', '#fff1d0', '#bfe0ff']); e.fillRect(x + 6, y + 6, C - 12, C - 12); } }
  } else {
    for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) {
      const ww = st.tall ? 112 : 136, hh = st.tall ? 176 : 150, x = a * C + (C - ww) / 2, y = b * C + (st.tall ? 30 : 44);
      if (st.arch) { g.fillStyle = st.frame; g.beginPath(); g.ellipse(x + ww / 2, y + 4, ww / 2 + 10, 34, 0, Math.PI, 0); g.fill(); }
      g.fillStyle = 'rgba(0,0,0,.28)'; g.fillRect(x - 10, y - 10, ww + 20, hh + 20);           // reveal shadow
      g.fillStyle = st.frame; g.fillRect(x - 8, y - 8, ww + 16, hh + 16); H(x - 8, y - 8, ww + 16, hh + 16, 175);
      sky(x, y, ww, hh); interior(x, y, ww, hh); H(x, y, ww, hh, 70);
      g.fillStyle = 'rgba(0,0,0,.35)'; g.fillRect(x, y, ww, 7); g.fillRect(x, y, 6, hh);      // inner reveal
      g.fillStyle = st.frame; g.fillRect(x + ww / 2 - 4, y, 8, hh); g.fillRect(x, y + hh * .32, ww, 6); H(x + ww / 2 - 4, y, 8, hh, 160); H(x, y + hh * .32, ww, 6, 160);
      g.fillStyle = st.sill; g.fillRect(x - 16, y + hh + 6, ww + 32, 12); g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(x - 16, y + hh + 18, ww + 32, 4); H(x - 16, y + hh + 6, ww + 32, 12, 220);
      g.fillStyle = 'rgba(0,0,0,.07)'; for (let k = 0; k < 4; k++) g.fillRect(x - 6 + R0() * (ww + 12), y + hh + 22, 2 + R0() * 3, 20 + R0() * 50); // rain streaks
      if (st.shutters) for (const s of [-1, 1]) { const sx = s < 0 ? x - 8 - 46 : x + ww + 8; g.fillStyle = st.shutters; g.fillRect(sx, y - 8, 46, hh + 16); mg.fillStyle = '#000'; mg.fillRect(sx, y - 8, 46, hh + 16); g.fillStyle = 'rgba(0,0,0,.18)'; for (let yy = y; yy < y + hh; yy += 9) g.fillRect(sx + 4, yy, 38, 3); H(sx, y - 8, 46, hh + 16, 185); }
      r.fillStyle = '#101010'; r.fillRect(x, y, ww, hh);
      if (st.balcony && b % 2 === 0) { g.fillStyle = 'rgba(35,35,38,.92)'; for (let i = 0; i < ww + 40; i += 9) g.fillRect(x - 20 + i, y + hh - 40, 3, 50); g.fillRect(x - 20, y + hh - 44, ww + 40, 5); g.fillRect(x - 20, y + hh + 8, ww + 40, 8); H(x - 20, y + hh - 44, ww + 40, 60, 210);
        if (R0() < .5) { g.fillStyle = 'rgba(46,125,50,.9)'; for (let k = 0; k < 6; k++) { g.beginPath(); g.arc(x - 10 + R0() * (ww + 20), y + hh - 46 + R0() * 8, 7 + R0() * 6, 0, 7); g.fill(); } } }
      if (R0() < .08) { g.fillStyle = '#d7d7d2'; g.fillRect(x + ww - 40, y + hh + 22, 46, 30); g.fillStyle = '#9a9a96'; g.beginPath(); g.arc(x + ww - 17, y + hh + 37, 10, 0, 7); g.fill(); H(x + ww - 40, y + hh + 22, 46, 30, 230); } // AC unit
      if (R0() < .55) { e.fillStyle = pick(['#ffcf8a', '#ffe2b0', '#fff1d0', '#bfe0ff', '#ffb36b']); e.fillRect(x, y, ww, hh); }
    }
  }
  // dirt gradient towards the ground of each tile (weathering)
  const dg = g.createLinearGradient(0, 0, 0, W); dg.addColorStop(0, 'rgba(0,0,0,0)'); dg.addColorStop(1, 'rgba(30,20,10,.06)'); g.fillStyle = dg; g.fillRect(0, 0, W, W);
  const map = new THREE.CanvasTexture(shrink(col, Q.ao ? Math.min(1536, col.width) : 768)); map.colorSpace = THREE.SRGBColorSpace; map.wrapS = map.wrapT = THREE.RepeatWrapping; map.anisotropy = Q.ao ? 16 : 8;
  const rough = new THREE.CanvasTexture(shrink(rc, Q.ao ? 512 : 256)); rough.wrapS = rough.wrapT = THREE.RepeatWrapping;
  const emis = new THREE.CanvasTexture(shrink(ec, 256)); emis.colorSpace = THREE.SRGBColorSpace; emis.wrapS = emis.wrapT = THREE.RepeatWrapping;
  if (Q.photo && st.ph) { mg.globalCompositeOperation = 'multiply'; mg.drawImage(rc, 0, 0); mg.globalCompositeOperation = 'source-over'; }
  const fm = new THREE.MeshStandardMaterial({ map, roughnessMap: rough, roughness: 1, metalness: st.glass ? .55 : .04, normalMap: heightToNormal(shrink(hc, 512), 2.2), normalScale: new THREE.Vector2(1, 1), emissiveMap: emis, emissive: '#000000', envMapIntensity: st.glass ? 1.3 : .8 });
  if (Q.photo && st.ph) { const mt = new THREE.CanvasTexture(shrink(mc, 256)); mt.wrapS = mt.wrapT = THREE.RepeatWrapping; wallPhoto(fm, st, mt); }
  return fm;
}
// ---- real scanned surfaces (Poly Haven, CC0) for mid/ultra quality
const texLoader = new THREE.TextureLoader(), photoCache = {};
const PH_AVG = { red_brick: [142, 103, 80], factory_brick: [135, 108, 86], whitewashed_brick: [166, 153, 140], painted_plaster_wall: [171, 163, 160], white_plaster_02: [142, 135, 122], red_plaster_weathered: [149, 103, 82], plastered_wall_05: [69, 73, 77], concrete_tile_facade: [54, 56, 60], asphalt_pit_lane: [66, 59, 53], concrete_pavement: [127, 116, 102], brick_pavement_02: [80, 73, 65], leafy_grass: [151, 131, 89], tarred_gravel: [64, 60, 54] };
function photoTex(name, kind) {
  const k = name + kind; if (photoCache[k]) return photoCache[k];
  const t = texLoader.load(`tex/${name}_${kind}.jpg`); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = Math.min(16, renderer.capabilities.getMaxAnisotropy());
  if (kind === 'diff') t.colorSpace = THREE.SRGBColorSpace; return photoCache[k] = t;
}
const linCol = a => new THREE.Color().setRGB(a[0] / 255, a[1] / 255, a[2] / 255, THREE.SRGBColorSpace);
function wallPhoto(m, st, maskTex) {
  const base = new THREE.Color(st.wall), avg = linCol(PH_AVG[st.ph]);
  const tint = st.phNatural ? new THREE.Vector3(st.phNatural, st.phNatural, st.phNatural) : new THREE.Vector3(clamp(base.r / avg.r, .3, 2.6), clamp(base.g / avg.g, .3, 2.6), clamp(base.b / avg.b, .3, 2.6));
  const U = { wDiff: { value: photoTex(st.ph, 'diff') }, wNor: { value: photoTex(st.ph, 'nor_gl') }, wRough: { value: photoTex(st.ph, 'rough') }, wMask: { value: maskTex }, wTint: { value: tint }, wBase: { value: new THREE.Vector3(base.r, base.g, base.b) }, wScale: { value: new THREE.Vector2(FAC.tw * 6.4 / (st.phM || 2.5), FAC.th * 3.4 / (st.phM || 2.5)) } };
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, U);
    sh.fragmentShader = 'uniform sampler2D wDiff, wNor, wRough, wMask; uniform vec3 wTint, wBase; uniform vec2 wScale;\n' + sh.fragmentShader
      .replace('#include <map_fragment>', `#include <map_fragment>
        vec2 wUv = vMapUv * wScale; float wM = smoothstep(.35, .65, texture2D(wMask, vMapUv).r);
        float wSh = clamp(dot(diffuseColor.rgb, vec3(.333)) / max(.02, dot(wBase, vec3(.333))), .6, 1.2);
        diffuseColor.rgb = mix(diffuseColor.rgb, texture2D(wDiff, wUv).rgb * wTint * wSh, wM);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, texture2D(wRough, wUv).g, wM);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        { vec3 wn = texture2D(wNor, wUv).xyz * 2. - 1.; wn.xy *= 1.3; normal = normalize(mix(normal, normalize(tbn * wn), wM)); }`);
  };
  m.customProgramCacheKey = () => 'wallphoto';
}
// ground: photo maps + a second, rotated large-scale sample that breaks up visible tiling
function groundPhoto(name, rx, ry, extra = {}) {
  const d = photoTex(name, 'diff').clone(), n = photoTex(name, 'nor_gl').clone(), r = photoTex(name, 'rough').clone();
  for (const t of [d, n, r]) { t.repeat.set(rx, ry); t.needsUpdate = true; }
  const m = new THREE.MeshStandardMaterial({ map: d, normalMap: n, roughnessMap: r, roughness: 1, normalScale: new THREE.Vector2(1.2, 1.2), ...extra });
  const avg = linCol(PH_AVG[name]); const L = (avg.r + avg.g + avg.b) / 3;
  m.onBeforeCompile = sh => { sh.uniforms.gAvg = { value: L };
    sh.fragmentShader = 'uniform float gAvg;\n' + sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
      { vec2 bu = mat2(.8, -.6, .6, .8) * vMapUv * .093 + .37; vec3 big = texture2D(map, bu).rgb; diffuseColor.rgb *= clamp(dot(big, vec3(.333)) / gAvg, .72, 1.3); }`); };
  m.customProgramCacheKey = () => 'groundphoto';
  m.userData.wetBase = { rough: 1, env: m.envMapIntensity }; return m;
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
  { wall: '#8e4a36', frame: '#e8e2d6', sill: '#d8d0c0', brick: true, ph: 'red_brick', phNatural: 1, phM: 1.6 }, { wall: '#b07a52', frame: '#f2eee6', sill: '#e6ddd0', brick: true, balcony: true, ph: 'factory_brick', phNatural: 1.1, phM: 1.8 },
  { wall: '#d9ccb4', frame: '#5b5148', sill: '#efe7d6', shutters: '#3f6b4f', ph: 'white_plaster_02', phM: 3 }, { wall: '#e9e6df', frame: '#3a3d42', sill: '#ffffff', balcony: true, ph: 'painted_plaster_wall', phM: 3 },
  { wall: '#9da3a8', frame: '#2c2f33', sill: '#c8ccd0', panel: true, ph: 'painted_plaster_wall', phM: 3 }, { wall: '#c86f4a', frame: '#f4efe6', sill: '#f4efe6', arch: true, tall: true, ph: 'red_plaster_weathered', phM: 3 },
  { wall: '#efe1c3', frame: '#ffffff', sill: '#ffffff', shutters: '#3b5f8a', tall: true, ph: 'white_plaster_02', phM: 3 }, { wall: '#5f6b73', frame: '#1f2326', sill: '#a9b2b8', panel: true, balcony: true, ph: 'plastered_wall_05', phM: 3 },
  { wall: '#6e3b2e', frame: '#1e1e1e', sill: '#bfb3a3', brick: true, tall: true, ph: 'whitewashed_brick', phM: 1.6 },
  { wall: '#2f3a44', frame: '#9aa4ad', sill: '#9aa4ad', glass: true, g1: '#7fa6c4', g2: '#1e3346' }, { wall: '#3a4a3e', frame: '#c0c8c0', sill: '#c0c8c0', glass: true, g1: '#8fb8a8', g2: '#1f3a33' },
];
let FACADES, STORE, ROOF;
function initFacades() { FACADES = STYLES.map(facade); STORE = new THREE.MeshStandardMaterial({ map: storefront(), roughness: .45, metalness: .1 }); ROOF = Q.photo ? groundPhoto('tarred_gravel', 9, 9) : new THREE.MeshStandardMaterial({ map: roofTex, roughness: 1 }); }
function boxUV(w, h, d, colW, floorH) { // uv in "texture tiles" so windows keep their real size
  const geo = new THREE.BoxGeometry(w, h, d); const uv = geo.attributes.uv; const fw = [d, d, w, w, w, w], fh = [h, h, d, d, h, h];
  for (let f = 0; f < 6; f++) for (let v = 0; v < 4; v++) { const i = f * 4 + v; const cols = Math.max(1, Math.round(fw[f] / colW)), rows = Math.max(1, Math.round(fh[f] / floorH)); uv.setXY(i, uv.getX(i) * cols / FAC.tw, uv.getY(i) * rows / FAC.th); }
  return geo;
}
const matCache = {};
// materials: clearcoat / sheen / iridescence / transmission cost extra shader work, and transmission even renders the scene a second time.
// physMat() makes a MeshStandardMaterial that looks close: glass = transparent + stronger reflections, clearcoat = a bit smoother.
// Car paint keeps the real clearcoat (few materials, very visible).
const PHYS_ONLY = ['clearcoat', 'clearcoatRoughness', 'clearcoatMap', 'clearcoatNormalMap', 'clearcoatNormalScale', 'clearcoatRoughnessMap', 'sheen', 'sheenColor', 'sheenRoughness', 'sheenColorMap', 'sheenRoughnessMap', 'iridescence', 'iridescenceIOR', 'iridescenceThicknessRange', 'iridescenceMap', 'iridescenceThicknessMap', 'transmission', 'transmissionMap', 'thickness', 'thicknessMap', 'attenuationColor', 'attenuationDistance', 'ior', 'reflectivity', 'specularIntensity', 'specularColor', 'specularIntensityMap', 'specularColorMap', 'dispersion', 'anisotropy', 'anisotropyRotation', 'anisotropyMap'];
function physMat(o = {}) {
  const tr = o.transmission || 0, cc = o.clearcoat || 0, s = {}; for (const k in o) if (!PHYS_ONLY.includes(k)) s[k] = o[k];
  if (tr > 0) { s.transparent = true; s.opacity = Math.min(s.opacity ?? 1, Math.max(.18, 1 - tr * .7)); s.depthWrite = false; s.envMapIntensity = (s.envMapIntensity ?? 1) * 1.6; }
  if (cc > 0) { s.roughness = Math.max(.03, (s.roughness ?? 1) * (1 - cc * .45)); s.envMapIntensity = (s.envMapIntensity ?? 1) * (1 + cc * .35); }
  if (o.iridescence) s.envMapIntensity = (s.envMapIntensity ?? 1) * 1.3;
  return new THREE.MeshStandardMaterial(s);
}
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
  ...(Q.photo ? { sports: 'models/cars/sports.glb' } : {}),
  trees: 'models/city/grass-trees.glb', trees_tall: 'models/city/grass-trees-tall.glb', fountain: 'models/city/pavement-fountain.glb',
};
const M = {}; const failed = [];
const loader = new GLTFLoader();
try { const dl = new DRACOLoader(); dl.setDecoderPath(import.meta.resolve('three/addons/libs/draco/gltf/')); loader.setDRACOLoader(dl); } catch (e) { console.warn('Draco nicht verfügbar', e); }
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
  const paint = new THREE.MeshPhysicalMaterial({ color, metalness: .55, roughness: .32, clearcoat: 1, clearcoatRoughness: .06 }); paint.userData.paint = true;
  const glass = physMat({ color: '#0e161d', metalness: .3, roughness: .04, clearcoat: 1 }); glass.userData.glass = true;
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
    const r = cyl(.23, .23, .25, rim, 0, 0, 0, p, 10); r.rotation.z = Math.PI / 2; r.name = 'rim';
  });
  return g;
}
// realistic sports car (mid/ultra): body paint per car, wheels on pivots so the game can spin and steer them
let sportsAO = null;
function makeSports(color) {
  if (!M.sports) return makeSedan(color);
  const g = new THREE.Group(), src = M.sports.scene.clone(true), inner = new THREE.Group(); inner.rotation.y = Math.PI; inner.add(src); g.add(inner);
  const paint = new THREE.MeshPhysicalMaterial({ color, metalness: .6, roughness: .28, clearcoat: 1, clearcoatRoughness: .04 }); paint.userData.paint = true;
  src.traverse(o => { if (!o.isMesh) return; o.castShadow = true; o.receiveShadow = false; const n = o.material.name;
    if (n === 'Body_Color') o.material = paint;
    else if (n === 'Glass_Gray') o.material = SPORT_GLASS;
    else if (n === 'metal_chrome') o.material = SPORT_CHROME;
    else if (n === 'Taillight_Glass') o.material = SPORT_TAIL;
    else if (n === 'Ferrari_Yellow') o.material = SPORT_CHROME; });
  src.updateMatrixWorld(true); g.updateMatrixWorld(true);
  for (const [nm, key] of [['wheel_fl', 'wheel-front-left'], ['wheel_fr', 'wheel-front-right'], ['wheel_rl', 'wheel-back-left'], ['wheel_rr', 'wheel-back-right']]) {
    const w = src.getObjectByName(nm); if (!w) continue; const wp = new V3(); w.getWorldPosition(wp); g.worldToLocal(wp);
    const piv = new THREE.Group(); piv.name = key; piv.position.copy(wp); g.add(piv);
    const hold = new THREE.Group(); hold.rotation.y = Math.PI; piv.add(hold); w.position.set(0, 0, 0); hold.add(w);
  }
  sportsAO ||= texLoader.load('tex/sports_ao.png');
  const ao = new THREE.Mesh(new THREE.PlaneGeometry(.655 * 4, 1.3 * 4), new THREE.MeshBasicMaterial({ map: sportsAO, blending: THREE.MultiplyBlending, toneMapped: false, transparent: true, depthWrite: false, premultipliedAlpha: true }));
  ao.rotation.x = -Math.PI / 2; ao.position.y = .02; ao.renderOrder = 2; g.add(ao);
  g.userData.sports = true; return g;
}
const SPORT_GLASS = physMat({ color: '#0a0e12', metalness: .2, roughness: .02, clearcoat: 1, transparent: true, opacity: .82 });
const SPORT_CHROME = new THREE.MeshStandardMaterial({ color: '#ffffff', metalness: 1, roughness: .08 });
const SPORT_TAIL = physMat({ color: '#7a0000', emissive: '#ff1a1a', emissiveIntensity: .6, roughness: .1, transparent: true, opacity: .9 });
function getModel(key, fb) { return M[key] ? SkeletonUtils.clone(M[key].scene) : fb(); }

// ---------------------------------------------------------------- collision
const colliders = { out: [] };
const addBox = (loc, x0, x1, z0, z1) => (colliders[loc] ||= []).push({ x0, x1, z0, z1 });
const addBoxC = (loc, cx, cz, hx, hz) => addBox(loc, cx - hx, cx + hx, cz - hz, cz + hz);
const _p = new V3();
// spatial hash over the collider boxes (rebuilt when boxes are added), so a query only tests nearby boxes
const _cg = {}, CG = 16, CGM = 2.5, _cgEmpty = [];
function colGrid(loc, x, z) {
  const list = colliders[loc] || _cgEmpty; if (list.length < 40) return list;
  let g = _cg[loc];
  if (!g || g.n !== list.length) {
    g = _cg[loc] = { n: list.length, m: new Map() };
    for (const b0 of list) {
      const b = b0.k || b0, i0 = Math.floor((b.x0 - CGM) / CG), i1 = Math.floor((b.x1 + CGM) / CG), j0 = Math.floor((b.z0 - CGM) / CG), j1 = Math.floor((b.z1 + CGM) / CG);
      if ((i1 - i0 + 1) * (j1 - j0 + 1) > 400) { (g.big ||= []).push(b0); continue; }
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) { const k = i * 65536 + j; let c = g.m.get(k); if (!c) g.m.set(k, c = []); c.push(b0); }
    }
    if (g.big) for (const c of g.m.values()) c.push(...g.big);
  }
  return g.m.get(Math.floor(x / CG) * 65536 + Math.floor(z / CG)) || g.big || _cgEmpty;
}
function pushOut(pos, r, loc) { // circle vs AABBs, returns collision normal or null
  let hit = null; const list = colGrid(loc, pos.x, pos.z);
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
const groundY = (x, z, loc) => { if (loc !== 'out') return 0; if (inBlock(x, z)) return .15; if (waterAt(x, z)) return isWinter() ? WATER_Y + .05 : WATER_Y - 1.3; if (x > 1000) { const pl = poolAt(x, z); if (pl) return pl.deep ? pl.surf - 1.3 : 0; } return 0; };

// ---------------------------------------------------------------- shops
const SHOPS = [
  { id: 'gym', name: 'POWER GYM', sub: 'Fitness · 24/7', block: [-1, -1], side: [0, 1], cells: 3, h: 10, wall: '#e9e4dc', accent: '#e4572e', sign: ['#16161d', '#ff7a45'], icon: 'G' },
  { id: 'disco', name: 'NEON CLUB', sub: 'Disco · Bar', block: [0, -1], side: [0, 1], cells: 3, h: 9, wall: '#2a1846', accent: '#ff3d8b', sign: ['#140822', '#ff3d8b'], neon: true, icon: 'D' },
  { id: 'kiosk', name: 'KIOSK 24', sub: 'Snacks · Getränke', block: [-1, 0], side: [0, -1], cells: 1, h: 6, wall: '#f1e3c6', accent: '#2a9d8f', sign: ['#2a9d8f', '#ffffff'], icon: 'K' },
  { id: 'vip', name: 'VIP TOWER', sub: 'Lounge · Arcade · 42. Etage', block: [1, -1], side: [0, 1], cells: 3, h: 30, wall: '#15121f', accent: '#ffd23f', sign: ['#0d0a16', '#ffd23f'], neon: true, icon: 'V' },
  { id: 'bank', name: 'STADTBANK', sub: 'Seit 1898', block: [0, 0], side: [0, -1], cells: 3, h: 14, wall: '#d9d4c7', accent: '#1d3557', sign: ['#1d3557', '#f1d18a'], bank: true, icon: 'B' },
];
const GAS_BLOCK = [1, 0];
const PARKS = [[-2, 1], [1, -2], [-3, -2]];
const interacts = []; // {loc, pos, r, label, fn, car?}
const shopDoors = {};

// ---------------------------------------------------------------- world build
const world = new THREE.Group(); world.name = 'world'; scene.add(world);
function buildWorld() {
  const grass = new THREE.Mesh(new THREE.PlaneGeometry(1200 + SHORE, 2400), Q.photo ? groundPhoto('leafy_grass', (1200 + SHORE) / 5, 2400 / 5) : new THREE.MeshStandardMaterial({ map: grassTex, bumpMap: grassTex, bumpScale: 2, roughness: 1 }));
  grass.rotation.x = -Math.PI / 2; grass.position.set((SHORE - 1200) / 2, -0.12, 0); regGround(grass.material, snowTex); grass.receiveShadow = true; world.add(grass);
  const A = 2 * (EXT + RW);
  asphaltTex.repeat.set(A / 14, A / 14);
  const asphalt = new THREE.Mesh(new THREE.PlaneGeometry(A, A), Q.photo ? groundPhoto('asphalt_pit_lane', A / 4.5, A / 4.5) : new THREE.MeshStandardMaterial({ map: asphaltTex, bumpMap: asphaltTex, bumpScale: 1.2, roughness: .92 }));
  asphalt.rotation.x = -Math.PI / 2; asphalt.receiveShadow = true; world.add(asphalt); regGround(asphalt.material, slushTex); wetMats.push(asphalt.material);
  // blocks (raised sidewalks)
  sidewalkTex.repeat.set(12, 12);
  const swMat = Q.photo ? groundPhoto('concrete_pavement', 16, 16) : new THREE.MeshStandardMaterial({ map: sidewalkTex, bumpMap: sidewalkTex, bumpScale: 1.5, roughness: .88 });
  regGround(swMat, snowTex); wetMats.push(swMat);
  const plazaMat = Q.photo ? groundPhoto('brick_pavement_02', 17, 17) : null, parkMat = Q.photo ? groundPhoto('leafy_grass', 9, 9) : null;
  if (Q.photo) { regGround(plazaMat, snowTex); regGround(parkMat, snowTex); wetMats.push(plazaMat); }
  const blockGeo = new THREE.BoxGeometry(S - 2 * RW, 0.15, S - 2 * RW);
  for (let i = -N; i < N; i++) for (let j = -N; j < N; j++) {
    const cx = i * S + S / 2, cz = j * S + S / 2;
    const b = new THREE.Mesh(blockGeo, swMat); b.position.set(cx, 0.075, cz); b.receiveShadow = true; world.add(b);
    const isPark = PARKS.some(p => p[0] === i && p[1] === j);
    const isGas = i === GAS_BLOCK[0] && j === GAS_BLOCK[1];
    const top = new THREE.Mesh(new THREE.PlaneGeometry(42, 42), Q.photo ? (isPark ? parkMat : plazaMat) : new THREE.MeshStandardMaterial({ map: isPark ? parkTex : plazaTex, bumpMap: isPark ? parkTex : plazaTex, bumpScale: 1.5, roughness: 1 }));
    if (!Q.photo) regGround(top.material, snowTex); top.rotation.x = -Math.PI / 2; top.position.set(cx, 0.152, cz); top.receiveShadow = true; world.add(top);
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
      const t = getModel(rnd() < .5 ? 'trees' : 'trees_tall', () => new THREE.Group()); t.scale.setScalar(CELL); t.position.set(x, 0.15, z); world.add(t); addBoxC('out', x, z, 2.2, 2.2); continue;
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
  if (shop) (shop.site ? buildSite : buildShop)(shop, i, j);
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
  { const hrs = SHOP_HOURS[shop.id], txt = hrs ? hoursTxt(hrs) : shop.id === 'kiosk' || shop.id === 'gym' ? '24/7 geöffnet' : null; if (txt) { const hm = new THREE.MeshStandardMaterial({ map: signTex(txt, hrs ? 'Öffnungszeiten' : 'Immer offen', '#111', '#ffd23f', false), emissive: '#fff', emissiveIntensity: .35 }); hm.emissiveMap = hm.map; const hp = new THREE.Mesh(new THREE.PlaneGeometry(1.6, .45), hm); hp.position.set(2.6, 1.9, D / 2 + .1); g.add(hp); } }
  const door = row.clone().addScaledVector(n, D / 2 + 2.2);
  shopDoors[shop.id] = { pos: door, n };
  interacts.push({ loc: 'out', door: true, dr: 2.1, dir: n.clone().negate(), pos: door, r: 2.6, label: shop.id === 'vip' ? 'Fahrstuhl zur VIP-Lounge (nur VIPs)' : `${shop.name} betreten`, fn: () => shop.id === 'vip' ? vipEnter() : enterShop(shop.id) });
}

const pumps = [];
function buildGasStation(i, j) {
  const cx = i * S + S / 2, cz = j * S + S / 2;
  // forecourt asphalt
  const fc = new THREE.Mesh(new THREE.PlaneGeometry(42, 26), Q.photo ? groundPhoto('asphalt_pit_lane', 42 / 4.5, 26 / 4.5) : new THREE.MeshStandardMaterial({ map: asphaltTex.clone(), roughness: .9 })); wetMats.push(fc.material);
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
  interacts.push({ loc: 'out', door: true, dr: 2.1, dir: new V3(0, 0, 1), pos: door, r: 2.6, label: 'TANKE-Shop betreten', fn: () => enterShop('tanke') });
  // price pylon
  const pyl = new THREE.Group(); pyl.position.set(cx + 18, .15, cz - 19); world.add(pyl);
  box(.5, 7, .5, mat('#999'), 0, 3.5, 0, pyl);
  const pm = new THREE.MeshStandardMaterial({ map: canvasTex(256, 512, (g2, w, h) => { g2.fillStyle = '#e63946'; g2.fillRect(0, 0, w, h); g2.fillStyle = '#fff'; g2.textAlign = 'center'; g2.font = '64px "Russo One"'; g2.fillText('TANKE', w / 2, 90); g2.fillStyle = '#111'; g2.fillRect(20, 150, w - 40, 320); g2.fillStyle = '#ffcf4a'; g2.font = '44px "Russo One"'; ['Super 1,89', 'Diesel 1,72', 'E10  1,83'].forEach((t, k) => g2.fillText(t, w / 2, 230 + k * 95)); }), emissive: '#fff', emissiveIntensity: .3 });
  pm.emissiveMap = pm.map;
  const pp = new THREE.Mesh(new THREE.BoxGeometry(3, 6, .5), pm); pp.position.set(0, 8, 0); pp.castShadow = true; pyl.add(pp);
  addBoxC('out', cx + 18, cz - 19, .5, .5);
}

function buildRoadMarks() {
  const white = new THREE.MeshStandardMaterial({ color: '#e8e8e4', roughness: .75, polygonOffset: true, polygonOffsetFactor: -2 }), yellow = new THREE.MeshStandardMaterial({ color: '#e8b84a', roughness: .75, polygonOffset: true, polygonOffsetFactor: -2 }); wetMats.push(white, yellow);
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
    const f = -sx * .19; o.position.set(x + f, k % 2 ? 4.0 : 4.6, z + f); o.updateMatrix(); (k % 2 ? gs : rs).push(o.matrix.clone()); addBoxC('out', x, z, .15, .15);
    const parts = [[pole, k, new THREE.Matrix4()], [head, k, new THREE.Matrix4()], [k % 2 ? lampG : lampR, (k % 2 ? gs : rs).length - 1, o.matrix.clone()]]; pole.getMatrixAt(k, parts[0][2]); head.getMatrixAt(k, parts[1][2]);
    addProp(x, z, colliders.out[colliders.out.length - 1], parts); });
  gs.forEach((m, k) => lampG.setMatrixAt(k, m)); rs.forEach((m, k) => lampR.setMatrixAt(k, m)); lampG.count = gs.length; lampR.count = rs.length; pole.castShadow = head.castShadow = true; world.add(pole, head, lampG, lampR);
}
let neonMesh;
function buildNeon() {
  const cols = ['#ff2d95', '#19e3ff', '#b14dff', '#ffe14d', '#2dff9b'];
  const n = neonSpots.length * 4; neonMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, .14, .14), new THREE.MeshBasicMaterial({ color: '#fff' }), n);
  const o = new THREE.Object3D(); let k = 0; const c = new THREE.Color();
  for (const [x, y, z, w] of neonSpots) { const col = pick(cols); for (const [dx, dz, ry] of [[0, w / 2, 0], [0, -w / 2, 0], [w / 2, 0, Math.PI / 2], [-w / 2, 0, Math.PI / 2]]) { o.position.set(x + dx, y, z + dz); o.rotation.set(0, ry, 0); o.scale.set(w, 1, 1); o.updateMatrix(); neonMesh.setMatrixAt(k, o.matrix); neonMesh.setColorAt(k++, c.set(col).multiplyScalar(2.2)); } }
  neonMesh.visible = false; neonMesh.userData.dyn = true; world.add(neonMesh);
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
    o.position.set(x + dx * 1.6, 6.5, z + dz * 1.6); o.updateMatrix(); head.setMatrixAt(k, o.matrix); lampHeads.push([x + dx * 1.6, z + dz * 1.6]);
    addBoxC('out', x, z, .2, .2); const parts = [[pole, k, new THREE.Matrix4()], [arm, k, new THREE.Matrix4()], [head, k, new THREE.Matrix4()]]; for (const pt of parts) pt[0].getMatrixAt(k, pt[2]);
    addProp(x, z, colliders.out[colliders.out.length - 1], parts);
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
    const p = makePalm(8 + rnd() * 4); p.position.set(x + (rnd() - .5) * 4, 0, z + (rnd() - .5) * 4); world.add(p); addBoxC('out', p.position.x, p.position.z, .4, .4);
  }
}

// ---------------------------------------------------------------- interiors
const rooms = {};
function room(id, idx, W, D, H, floorMat, wallMat, lights, noExit) {
  const base = new V3(2000 + idx * 120, 0, 2000);
  const g = new THREE.Group(); g.position.copy(base); g.userData.area = idx; scene.add(g);
  const fl = new THREE.Mesh(new THREE.PlaneGeometry(W, D), floorMat); fl.rotation.x = -Math.PI / 2; g.add(fl);
  const walls = new THREE.Mesh(new THREE.BoxGeometry(W, H + .1, D), wallMat); walls.position.y = H / 2 - .05; g.add(walls); // bottom face sits below the floor: no z-fighting
  const door = new THREE.Mesh(new THREE.PlaneGeometry(3, 3.6), mat('#9fd8ff', { emissive: '#bfe8ff', emissiveIntensity: .6 })); door.position.set(0, 1.8, D / 2 - .05); door.rotation.y = Math.PI; g.add(door);
  const r = { id, base, W, D, H, g, lights, spawn: base.clone().add(new V3(0, 0, D / 2 - 3.2)) };
  rooms[id] = r; colliders[id] = [];
  if (!noExit) interacts.push({ loc: id, door: true, dir: new V3(0, 0, 1), pos: base.clone().add(new V3(0, 0, D / 2 - 1)), r: 2.2, label: 'Laden verlassen', fn: exitShop });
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
    interacts.push({ loc: 'gym', pos: at(r, 9, 3.6), r: 2.4, label: 'Theke: Proteinshake', fn: () => drinkMenu('Gym-Theke', 'Frisch gemixt.', ['shake', 'water', 'mate'], false) });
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
    interacts.push({ loc: 'disco', pos: at(r, 9.2, 3), r: 2.4, label: 'Bar', fn: () => drinkMenu('Bar', 'Was darf es sein? (🍸 = mit Alkohol, nur im Spiel)', ['beer', 'sekt', 'mojito', 'sunrise', 'whisky', 'champ', 'virgin', 'mate', 'water'], false) });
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
      ...drinkItems(['cola', 'beer', 'mate']), ...foodMenuItems(['chips', 'doener']),
      ['Rubbellos', 2, scratch], ['Zeitung', 1.5, news], ['Tabak & Vapes …', 0, () => setTimeout(() => openMenu('Tabak & Vapes', 'Nur im Spiel. Mit Z anzünden.', tobaccoItems()), 50)], ['Lieferjob annehmen', 0, startJob]]) });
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
    interacts.push({ loc: 'tanke', pos: at(r, -3.5, -1.1), r: 2.2, label: 'Kasse', fn: () => openMenu('TANKE Shop', 'Kaffee, Snacks, Kleinkram.', [...drinkItems(['coffee']), ...foodMenuItems(['sandwich']), ['Tabak & Vapes …', 0, () => setTimeout(() => openMenu('Tabak & Vapes', 'Nur im Spiel. Mit Z anzünden.', tobaccoItems()), 50)], ['Kanister (10 L)', 21, () => { const c = cars[playerCarIdx]; c.fuel = Math.min(60, c.fuel + 10); toast('Kanister ins Auto gekippt: +10 L'); }], ['Duftbaum', 2, () => toast('Duftbaum „Neon Vanille“ gekauft')]]) });
    interacts.push({ loc: 'tanke', pos: at(r, 5.6, -2.8), r: 1.8, label: 'Kaffeeautomat', fn: () => drinkMenu('Kaffeeautomat', '', ['espresso', 'cappu'], false) });
  }
}
function buildJail() { // Bannraum = Knast-Disco: bigger, with dance floor, DJ, mirror ball and a countdown board; no admin PIN in here
  const W = 28, D = 22, H = 6.5;
  const r = room('jail', 5, W, D, H, mat('#2c2a30', { roughness: .9 }), new THREE.MeshStandardMaterial({ color: '#3b3542', side: THREE.BackSide, roughness: 1 }), [[0, 6, -1, '#ff3d8b', 60], [-9, 6, -5, '#19e3c6', 45], [9, 6, -5, '#7b5cff', 45]], true); r.dark = true;
  const tiles = new THREE.InstancedMesh(new THREE.BoxGeometry(1.45, .1, 1.45), new THREE.MeshStandardMaterial({ color: '#fff', emissive: '#fff', emissiveIntensity: .4, roughness: .3 }), 60); const o = new THREE.Object3D(); let k = 0;
  for (let b = 0; b < 6; b++) for (let a = 0; a < 10; a++) { o.position.set(-7.2 + a * 1.6, .05, -7 + b * 1.6); o.updateMatrix(); tiles.setMatrixAt(k, o.matrix); tiles.setColorAt(k++, new THREE.Color('#ff3d8b')); } r.g.add(tiles); r.tiles = tiles;
  const ball = new THREE.Mesh(new THREE.IcosahedronGeometry(.9, 1), new THREE.MeshStandardMaterial({ color: '#ddd', metalness: .9, roughness: .15, flatShading: true, emissive: '#555' })); ball.position.set(0, 5.3, -3); r.g.add(ball); r.ball = ball;
  r.beams = []; for (let b = 0; b < 4; b++) { const c = new THREE.Mesh(new THREE.ConeGeometry(1.4, 6, 16, 1, true), new THREE.MeshBasicMaterial({ color: ['#ff3d8b', '#19e3c6', '#ffe14d', '#7b5cff'][b], transparent: true, opacity: .16, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })); c.geometry.translate(0, -3, 0); c.position.set(-7.5 + b * 5, 6.2, -4); r.g.add(c); r.beams.push(c); }
  // DJ booth + dancing DJ + speakers
  rb(r, 6, 1.4, 1.6, mat('#111'), 0, .7, -D / 2 + 1.4); box(5.6, .3, .05, mat('#000', { emissive: '#19e3c6', emissiveIntensity: 2 }), 0, 1.2, -D / 2 + 2.22, r.g); npcAt(r, 0, -D / 2 + .7, 0, 'dance', '#ff3d8b', .9);
  for (const s of [-1, 1]) for (let q = 0; q < 2; q++) rb(r, 1.6, 1.5, 1.4, mat('#0b0b0d', { roughness: .8 }), s * 5, .75 + q * 1.5, -D / 2 + 1.2, q === 0);
  { const st = new THREE.Mesh(new THREE.PlaneGeometry(8, 1.6), new THREE.MeshBasicMaterial({ map: signTex('BANNRAUM', 'Knast-Disco · Zeit absitzen', '#3a0d0d', '#ff6b6b'), toneMapped: false })); st.position.set(0, 4.3, -D / 2 + .06); r.g.add(st); }
  // countdown board on the left wall
  { const cv = document.createElement('canvas'); cv.width = 512; cv.height = 256; r.tg = cv.getContext('2d'); r.tt = new THREE.CanvasTexture(cv); r.tt.colorSpace = THREE.SRGBColorSpace; const bm = new THREE.Mesh(new THREE.PlaneGeometry(5, 2.5), new THREE.MeshBasicMaterial({ map: r.tt, toneMapped: false })); bm.position.set(-W / 2 + .06, 3, 0); bm.rotation.y = Math.PI / 2; r.g.add(bm); }
  // prison bars across the front + guard behind them
  { const n = Math.floor(W / .4), bars = new THREE.InstancedMesh(new THREE.CylinderGeometry(.03, .03, H, 6), mat('#555', { metalness: .8, roughness: .4 }), n), m4 = new THREE.Matrix4(); for (let i = 0; i < n; i++) bars.setMatrixAt(i, m4.makeTranslation(-W / 2 + .2 + i * .4, H / 2, D / 2 - .4)); bars.instanceMatrix.needsUpdate = true; r.g.add(bars); }
  // bunks, benches and a bar for water
  for (const z of [-2, 2, 6]) { rb(r, 1, .5, 2.2, mat('#6b4a2b'), W / 2 - 1, .25, z); box(1, .12, 2.1, mat('#d6d0c4'), W / 2 - 1, .56, z, r.g); }
  for (const x of [-11, -8]) { rb(r, 2.2, .45, .7, mat('#5a5f6a'), x, .23, 6); const wp = at(r, x, 6); addSeat('jail', wp.x, wp.z - .3, 0, 'sit', 'Hinsetzen', .03); }
  rb(r, 4, 1.1, 1, mat('#1a1a22'), 9, .55, -6); box(4.1, .05, 1.05, mat('#ff3d8b', { emissive: '#ff3d8b', emissiveIntensity: .6 }), 9, 1.12, -6, r.g); npcAt(r, 9, -7, 0, 'idle', '#444');
  interacts.push({ loc: 'jail', pos: at(r, 9, -4.8), r: 2.4, label: '🥤 Knast-Bar (nur Wasser & Cola)', fn: () => drinkMenu('Knast-Bar', 'Hier gibt es nur Alkoholfreies', ['water', 'cola', 'mate'], true) });
  interacts.push({ loc: 'jail', pos: at(r, -W / 2 + 2, 0), r: 2.6, label: '⏱ Meine Zeit', fn: () => toast(net.jailed ? jailLeftTxt() : 'Du bist nicht eingesperrt.', '#ff3d8b') });
  interacts.push({ loc: 'jail', admin: true, pos: at(r, 0, D / 2 - 2), r: 2.4, label: 'Bannraum verlassen (Chef)', fn: () => { if (!net.admin) return; fade(() => { applyLocation('out'); player.pos.copy(player.outsidePos?.pos || shopDoors.bank.pos); player.y = .15; camYaw = player.yaw; }); } });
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
const SHORE = 262, WATER_Y = -2.4, BR_END = 652, ISL = { x0: 652, x1: 952, z0: -150, z1: 150 }, VILLA = new V3(748, 0, 0);
const onBridge = (x, z) => x >= SHORE - 1 && x <= BR_END + 1 && Math.abs(z) < 9.2;
const onIsland = (x, z) => (x >= ISL.x0 && x <= ISL.x1 && z >= ISL.z0 && z <= ISL.z1) || inOwn(x, z) || inNci(x, z) || inWald(x, z) || (x >= SPA.x0 && x <= SPA.x1 && z >= SPA.z0 && z <= SPA.z1);
const isWinter = () => curEvent === 'winter';
function waterAt(x, z) { return x > SHORE && !onBridge(x, z) && !onIsland(x, z) && !onWalkway(x, z); }
const wetMats = []; // ground that gets wet and shiny in the rain
const groundMats = []; // ground materials that get snow in the winter event
const regGround = (m, w) => { const t = w.clone(); if (m.map) t.repeat.copy(m.map.repeat); t.needsUpdate = true; groundMats.push({ m, map: m.map, bump: m.bumpMap || null, nor: m.normalMap || null, rough: m.roughnessMap || null, w: t }); };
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
// ---- Neon TV: 24/7 AI DJ / AI singer livestream on the villa TV
const tv = { on: false, c: null, tex: null, t0: 0, last: 0, show: -1, shout: 0 };
const TV_SHOWS = [{ kind: 'dj', name: 'DJ NOVA', col: '#19e3c6', hair: '#ff3d8b' }, { kind: 'sing', name: 'LUNA', col: '#ff3d8b', hair: '#ffd166' }, { kind: 'dj', name: 'MC VOLT', col: '#ffd166', hair: '#7b5cff' }, { kind: 'sing', name: 'AURORA', col: '#7b5cff', hair: '#bfe9ff' }];
const LYRICS = ['Neon-Lichter in der Nacht…', 'Wir fahren bis die Sonne lacht', 'Iron City, du bist mein Zuhaus', 'Hände hoch, wir drehen auf!', 'Über die Brücke, raus aufs Meer', 'Gib mir den Beat, ich will noch mehr', 'Oh-oh-oh, Neon Bay', 'Heute Nacht geht keiner heim'];
function drawTV(t) {
  if (!tv.c) return; const g = tv.c.getContext('2d'), W = 640, H = 320;
  if (!tv.on) { g.fillStyle = '#050508'; g.fillRect(0, 0, W, H); g.fillStyle = 'rgba(255,255,255,.08)'; g.font = 'bold 28px "Russo One", sans-serif'; g.textAlign = 'center'; g.fillText('NEON TV', W / 2, H / 2); g.font = '16px sans-serif'; g.fillText('Mit E einschalten', W / 2, H / 2 + 28); tv.tex.needsUpdate = true; return; }
  const si = Math.floor(t / 45) % TV_SHOWS.length, sh = TV_SHOWS[si], beat = beatPulse;
  const bg = g.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, '#120624'); bg.addColorStop(1, '#2a0d3a'); g.fillStyle = bg; g.fillRect(0, 0, W, H);
  for (let k = 0; k < 6; k++) { const a = Math.sin(t * .9 + k * 1.3) * .6; g.save(); g.translate(60 + k * 104, 0); g.rotate(a); const lg = g.createLinearGradient(0, 0, 0, H); lg.addColorStop(0, ['#ff3d8b', '#19e3c6', '#ffd166'][k % 3] + 'aa'); lg.addColorStop(1, 'transparent'); g.fillStyle = lg; g.beginPath(); g.moveTo(-6, 0); g.lineTo(6, 0); g.lineTo(60, H); g.lineTo(-60, H); g.fill(); g.restore(); }
  // LED wall + equalizer
  for (let k = 0; k < 32; k++) { const h = (Math.sin(t * 6 + k * .7) * .5 + .5) * 60 * (.5 + beat * .8) + 8; g.fillStyle = `hsl(${(k * 11 + t * 40) % 360},90%,60%)`; g.fillRect(8 + k * 19.6, 210 - h, 14, h); }
  // performer
  const cx = W / 2, bob = Math.sin(t * 8.2) * 4 * (.4 + beat), baseY = 230;
  g.fillStyle = sh.col; g.beginPath(); g.ellipse(cx, baseY - 40 + bob, 46, 62, 0, 0, 7); g.fill();               // body
  g.fillStyle = '#e0ac69'; g.beginPath(); g.arc(cx, baseY - 128 + bob, 30, 0, 7); g.fill();                         // head
  g.fillStyle = sh.hair; g.beginPath(); g.arc(cx, baseY - 136 + bob, 32, Math.PI, 0); g.fill(); if (sh.kind === 'sing') { g.fillRect(cx - 32, baseY - 136 + bob, 12, 70); g.fillRect(cx + 20, baseY - 136 + bob, 12, 70); }
  g.fillStyle = '#19e3c6'; g.fillRect(cx - 18, baseY - 134 + bob, 36, 9); g.fillStyle = '#0b0b18'; g.fillRect(cx - 14, baseY - 132 + bob, 10, 5); g.fillRect(cx + 4, baseY - 132 + bob, 10, 5); // visor eyes (AI look)
  g.strokeStyle = '#e0ac69'; g.lineWidth = 11; g.lineCap = 'round';
  if (sh.kind === 'dj') { g.strokeStyle = '#222'; g.lineWidth = 7; g.beginPath(); g.arc(cx, baseY - 132 + bob, 34, Math.PI * 1.05, Math.PI * 1.95); g.stroke(); g.strokeStyle = '#e0ac69'; g.lineWidth = 11;
    const a1 = Math.sin(t * 8.2) * .5; g.beginPath(); g.moveTo(cx - 36, baseY - 70 + bob); g.lineTo(cx - 80, baseY - 30 + Math.sin(a1) * 20); g.stroke(); g.beginPath(); g.moveTo(cx + 36, baseY - 70 + bob); g.lineTo(cx + 90, baseY - 110 - beat * 40); g.stroke();
    g.fillStyle = '#1a1a22'; g.fillRect(cx - 150, baseY - 14, 300, 50); for (const dx of [-90, 90]) { g.fillStyle = '#333'; g.beginPath(); g.arc(cx + dx, baseY + 4, 28, 0, 7); g.fill(); g.strokeStyle = sh.col; g.lineWidth = 3; g.beginPath(); g.arc(cx + dx, baseY + 4, 20, t * 6, t * 6 + 4); g.stroke(); } }
  else { g.beginPath(); g.moveTo(cx - 36, baseY - 70 + bob); g.lineTo(cx - 14, baseY - 112 + bob); g.stroke(); g.fillStyle = '#ccc'; g.beginPath(); g.arc(cx - 10, baseY - 116 + bob, 7, 0, 7); g.fill(); g.beginPath(); g.moveTo(cx + 36, baseY - 70 + bob); g.lineTo(cx + 80, baseY - 100 + Math.sin(t * 2) * 30); g.stroke();
    g.fillStyle = '#7a1f2b'; g.beginPath(); g.ellipse(cx, baseY - 114 + bob, 7, 3 + beat * 5, 0, 0, 7); g.fill();
    g.fillStyle = 'rgba(0,0,0,.55)'; g.fillRect(0, H - 46, W, 46); g.fillStyle = '#fff'; g.font = 'bold 22px "Barlow Semi Condensed", sans-serif'; g.textAlign = 'center'; g.fillText('♪ ' + LYRICS[Math.floor(t / 3.2) % LYRICS.length] + ' ♪', cx, H - 16); }
  // crowd
  g.fillStyle = '#05030a'; for (let k = 0; k < 22; k++) { const x = k * 30 + 5, y = H - (sh.kind === 'sing' ? 46 : 0) - 18 - Math.abs(Math.sin(t * 8.2 + k)) * 8 * beat; g.beginPath(); g.arc(x, y, 13, 0, 7); g.fill(); g.fillRect(x - 13, y, 26, 30); if (k % 3 === 0) { g.fillRect(x + 8, y - 30 - beat * 10, 5, 30); } }
  // badges
  g.fillStyle = '#e53935'; g.fillRect(14, 12, 76, 28); g.fillStyle = '#fff'; g.font = 'bold 18px "Russo One", sans-serif'; g.textAlign = 'left'; g.fillText('● LIVE', 20, 33);
  g.fillStyle = 'rgba(0,0,0,.5)'; g.fillRect(98, 12, 250, 28); g.fillStyle = sh.col; g.fillText(`${sh.kind === 'dj' ? 'KI-DJ' : 'KI-Sängerin'} ${sh.name}`, 106, 33);
  g.fillStyle = 'rgba(255,255,255,.8)'; g.font = '15px sans-serif'; g.textAlign = 'right'; g.fillText(`NEON TV 24/7 · 👁 ${12000 + Math.floor(t * 3) % 900 + si * 777}`, W - 14, 31);
  tv.tex.needsUpdate = true;
}
function updateTV() {
  if (player.loc !== 'disco' && player.loc !== 'jail') beatPulse *= .86;
  const here = player.loc === 'villa', t = Date.now() / 1000; // shared "live" clock: everyone sees the same show
  music.on = player.loc === 'disco' || player.loc === 'jail' || player.loc === 'nci_club' || (tv.on && here); const si = Math.floor(t / 45) % TV_SHOWS.length;
  music.vocal = tv.on && here && TV_SHOWS[si].kind === 'sing';
  if (tv.on && here && si !== tv.show) { tv.show = si; music.song = si % SONGS.length; }
  if (here && performance.now() - tv.last > 66) { tv.last = performance.now(); drawTV(t); }
  if (tv.on && here && TV_SHOWS[si].kind === 'dj' && t - tv.shout > 35 && window.speechSynthesis && !audio.muted) { tv.shout = t; const u = new SpeechSynthesisUtterance(pick(['Hey Neon City! Hände in die Luft!', 'Hier ist ' + TV_SHOWS[si].name + ', live und rund um die Uhr!', 'Lauter! Ich will euch hören!', 'Der nächste Drop kommt jetzt!'])); u.lang = 'de-DE'; u.pitch = 1.3; u.rate = 1.05; u.volume = .8; speechSynthesis.speak(u); }
}
// ---------------------------------------------------------------- sea shader: gerstner-like waves, foam at shores, clean turquoise at the islands, murky harbour water near the city
const seaU = { uTime: { value: 0 }, uAmp: { value: 1 }, uIce: { value: 0 } };
function seaShader(m, waves) {
  seaU.uAmp.value = waves;
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, seaU);
    sh.vertexShader = 'uniform float uTime, uAmp, uIce;\nvarying vec3 vWp; varying float vH;\n' + sh.vertexShader
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
        vec4 wp0 = modelMatrix * vec4(position, 1.0); vec2 P = wp0.xz; float H = 0.0, dx = 0.0, dz = 0.0;
        float calm = 1.0 - uIce;
        #define WV(A, KX, KZ, W) { float ph = dot(vec2(KX, KZ), P) + W * uTime; H += A * sin(ph); dx += A * KX * cos(ph); dz += A * KZ * cos(ph); }
        WV(.32, .045, .021, 1.1) WV(.18, -.03, .062, 1.45) WV(.09, .11, -.07, 2.2) WV(.05, -.16, -.12, 2.9) WV(.025, .26, .19, 3.8)
        H *= uAmp * calm; dx *= uAmp * calm; dz *= uAmp * calm;
        objectNormal = normalize(vec3(-dx, dz, 1.0)); vH = H;`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n transformed.z += H; vWp = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = 'uniform float uTime, uIce;\nvarying vec3 vWp; varying float vH;\n' + `
      float rectD(vec2 p, vec4 r) { vec2 c = (r.xy + r.zw) * .5, h = (r.zw - r.xy) * .5; vec2 q = abs(p - c) - h; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0); }
      float hsh(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(hsh(i), hsh(i + vec2(1, 0)), f.x), mix(hsh(i + vec2(0, 1)), hsh(i + vec2(1, 1)), f.x), f.y); }
    ` + sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      {
        vec2 p = vWp.xz;
        float dIsl = min(min(rectD(p, vec4(${ISL.x0}., ${ISL.z0}., ${ISL.x1}., ${ISL.z1}.)), rectD(p, vec4(${OWN.x0}., ${OWN.z0}., ${OWN.x1}., ${OWN.z1}.))), min(rectD(p, vec4(${SPA.x0}., ${SPA.z0}., ${SPA.x1}., ${SPA.z1}.)), rectD(p, vec4(${NCI.x0}., ${NCI.z0}., ${NCI.x1}., ${NCI.z1}.))));
        float dShore = p.x - ${SHORE}.;
        float shallow = 1.0 - smoothstep(0.0, 38.0, dIsl);
        float dirty = smoothstep(150.0, 25.0, dShore) * (1.0 - shallow) * (.75 + .25 * vn(p * .05 + uTime * .01));
        vec3 deep = diffuseColor.rgb, turq = vec3(.05, .6, .62), murk = vec3(.12, .16, .08);
        vec3 col = mix(deep, turq, shallow * .85);
        col = mix(col, murk, dirty * .92);
        float n = vn(p * .35 + vec2(uTime * .3, uTime * .2)) * .6 + vn(p * 1.3 - uTime * .4) * .4;
        float foamEdge = (1.0 - smoothstep(0.0, 5.5, min(dIsl, dShore))) * smoothstep(.35, .75, n + .25 * sin(uTime * 1.5 + min(dIsl, dShore)));
        float crest = smoothstep(.48, .62, vH) * smoothstep(.55, .85, n) * .5;
        float scum = dirty * smoothstep(.62, .8, vn(p * .6 + uTime * .05)) * .5;
        col = mix(col, vec3(.95, .97, 1.0), clamp(foamEdge + crest * .6, 0.0, 1.0) * (1.0 - uIce));
        col = mix(col, vec3(.35, .32, .22), scum * (1.0 - uIce));
        diffuseColor.rgb = mix(col, diffuseColor.rgb, uIce);
      }`).replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
      { vec2 p = vWp.xz; float dirty = smoothstep(150.0, 25.0, p.x - ${SHORE}.); roughnessFactor = mix(roughnessFactor, roughnessFactor + .38, dirty * (1.0 - uIce)); }`);
  };
  m.customProgramCacheKey = () => 'sea' + waves;
}
function waveH(x, z) { // CPU copy of the waves (for floating objects)
  if (!seaU.uAmp.value || seaU.uIce.value) return 0; const t = seaU.uTime.value; let H = 0;
  for (const [A, kx, kz, w] of [[.32, .045, .021, 1.1], [.18, -.03, .062, 1.45], [.09, .11, -.07, 2.2], [.05, -.16, -.12, 2.9], [.025, .26, .19, 3.8]]) H += A * Math.sin(kx * x + kz * z + w * t);
  return H;
}
let trash = null;
function buildFloatingTrash(sea) { // bottles, cans and bags drifting in the murky harbour water
  if (!Q.photo) return; const geo = [new THREE.CylinderGeometry(.06, .06, .3, 8), new THREE.CylinderGeometry(.05, .05, .14, 8), new THREE.BoxGeometry(.35, .04, .3)];
  const cols = ['#2d6a4f', '#c8102e', '#e8e8e8', '#7a5b3a', '#3d7ab8']; trash = [];
  const rr = hashRng('trash');
  for (let k = 0; k < 70; k++) { const m = new THREE.Mesh(geo[k % 3], new THREE.MeshStandardMaterial({ color: cols[k % 5], roughness: .5, metalness: k % 3 === 1 ? .7 : 0 })); let x, z; do { x = SHORE + 6 + rr() * 110; z = (rr() - .5) * 700; } while (Math.abs(z) < 14); m.position.set(x, WATER_Y, z); m.rotation.set(Math.PI / 2 * (k % 3 < 2), rr() * 6, 0); m.userData.dyn = true; sea.add(m); trash.push(m); }
}
function updateWater(dt) {
  seaU.uTime.value += dt; seaU.uIce.value = isWinter() ? 1 : 0;
  if (trash && player.loc === 'out' && camera.position.x > SHORE - 120 && camera.position.x < SHORE + 260) for (const m of trash) { m.position.y = WATER_Y + waveH(m.position.x, m.position.z) + .02; m.position.z += Math.sin(seaU.uTime.value * .1 + m.id) * dt * .05; }
}
function buildSea() {
  const sea = new THREE.Group(); sea.name = 'sea'; scene.add(sea);
  // road from the city edge to the shore
  const rl = SHORE - (EXT + RW); const road = new THREE.Mesh(new THREE.PlaneGeometry(rl, 2 * RW), Q.photo ? groundPhoto('asphalt_pit_lane', rl / 4.5, 2 * RW / 4.5) : new THREE.MeshStandardMaterial({ map: asphaltTex.clone(), roughness: .92 })); wetMats.push(road.material);
  if (!Q.photo) { road.material.map.repeat.set(rl / 14, 1); road.material.map.needsUpdate = true; } road.rotation.x = -Math.PI / 2; road.position.set(EXT + RW + rl / 2, .004, 0); road.receiveShadow = true; sea.add(road); regGround(road.material, slushTex);
  // promenade + quay wall along the shore
  const prom = new THREE.Mesh(new THREE.PlaneGeometry(16, 2400), Q.photo ? groundPhoto('brick_pavement_02', 16 / 2.5, 2400 / 2.5) : new THREE.MeshStandardMaterial({ map: plazaTex.clone(), roughness: 1 })); if (!Q.photo) { prom.material.map.repeat.set(1.5, 220); prom.material.map.needsUpdate = true; } wetMats.push(prom.material);
  prom.rotation.x = -Math.PI / 2; prom.position.set(SHORE - 8, .006, 0); prom.receiveShadow = true; sea.add(prom); regGround(prom.material, snowTex);
  const stone = mat('#8f8a80', { roughness: .95 });
  box(1.2, 10, 2400, stone, SHORE + .6, -5, 0, sea);
  for (let z = -300; z <= 300; z += 16) if (Math.abs(z) > 14) { cyl(.06, .06, 1.1, mat('#cfd6dc', { metalness: .8, roughness: .3 }), SHORE - .3, .55, z, sea, 6); }
  // the sea: deep blue, glossy, reflecting the sky, two scrolling wave layers
  waterN = normalTex(256, [[1, 2, 1.2, 0], [3, -1, .8, 1], [-2, 3, .6, 2], [5, 4, .35, .5], [-6, 2, .3, 3], [9, -7, .18, 1.2]]);
  waterN.repeat.set(90, 160);
  const wm = physMat({ color: '#0a4560', roughness: .07, metalness: 0, normalMap: waterN, normalScale: new THREE.Vector2(.55, .55), clearcoat: .55, clearcoatRoughness: .12, envMapIntensity: .85, transparent: true, opacity: .95 });
  const wseg = Q.ao ? [450, 720] : Q.photo ? [300, 480] : [1, 1];
  water = new THREE.Mesh(new THREE.PlaneGeometry(1500, 2400, wseg[0], wseg[1]), wm); water.rotation.x = -Math.PI / 2; water.position.set(SHORE + 750, WATER_Y, 0); water.receiveShadow = true; water.userData.dyn = true; water.frustumCulled = false; sea.add(water);
  seaShader(wm, Q.photo ? 1 : 0); buildFloatingTrash(sea);
  const bed = new THREE.Mesh(new THREE.PlaneGeometry(1500, 2400), mat('#3b6f73', { roughness: 1 })); bed.rotation.x = -Math.PI / 2; bed.position.set(SHORE + 750, WATER_Y - 6, 0); sea.add(bed);
  // bridge: deck, sidewalks, railings with lamps, pillars and two suspension towers
  const L = BR_END - SHORE, mid = (SHORE + BR_END) / 2;
  box(L, 1.6, 18, mat('#9aa0a6', { roughness: .8 }), mid, -.8, 0, sea);
  const deck = new THREE.Mesh(new THREE.PlaneGeometry(L, 14), Q.photo ? groundPhoto('asphalt_pit_lane', L / 4.5, 14 / 4.5) : new THREE.MeshStandardMaterial({ map: asphaltTex.clone(), roughness: .9 })); if (!Q.photo) { deck.material.map.repeat.set(L / 14, 1); deck.material.map.needsUpdate = true; } wetMats.push(deck.material);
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
  for (let x = ISL.x0 + 8; x < ISL.x1; x += 22) for (const z of [ISL.z0 + 7, ISL.z1 - 7]) { const p = makePalm(7 + rnd() * 3); p.position.set(x, 0, z); sea.add(p); addBoxC('out', x, z, .4, .4); }
  for (let z = ISL.z0 + 20; z < ISL.z1 - 10; z += 24) if (Math.abs(z) > 14) for (const x of [ISL.x0 + 6, ISL.x1 - 6]) { const p = makePalm(7 + rnd() * 3); p.position.set(x, 0, z); sea.add(p); addBoxC('out', x, z, .4, .4); }
  // villa: white modern house, glass front, gold sign
  const vg = new THREE.Group(); vg.position.copy(VILLA); sea.add(vg);
  const white = mat('#f4f1ea', { roughness: .6 }), glass = physMat({ color: '#9fc7d8', roughness: .05, metalness: .1, transparent: true, opacity: .55, envMapIntensity: 1.5 });
  box(28, 6, 22, white, 0, 3, 0, vg); box(20, 5, 16, white, 3, 8.5, 0, vg); box(30, .5, 24, mat('#2c2c2c'), 0, 6.1, 0, vg); box(22, .5, 18, mat('#2c2c2c'), 3, 11.2, 0, vg);
  box(.2, 4.6, 16, glass, -14.05, 2.6, 0, vg); box(.2, 3.8, 12, glass, -7.05, 8.4, 0, vg);
  box(.3, 4, 4, mat('#1a1a1a', { metalness: .5 }), -14.1, 2, 0, vg);
  const gold = mat('#e0b23c', { metalness: 1, roughness: .25, emissive: '#5a3c00', emissiveIntensity: .4 });
  const sg = new THREE.Mesh(new THREE.PlaneGeometry(10, 2.5), new THREE.MeshStandardMaterial({ map: signTex('CHEF VILLA', 'Nur Chef & Admins', '#14110a', '#f1c84b', true), emissive: '#ffffff', emissiveIntensity: .35 }));
  sg.material.emissiveMap = sg.material.map; sg.position.set(-14.4, 5, 0); sg.rotation.y = -Math.PI / 2; vg.add(sg);
  for (const s of [-1, 1]) { cyl(.5, .5, 5.5, gold, -16, 2.75, s * 4, vg); }
  const pool = new THREE.Mesh(new THREE.PlaneGeometry(10, 18), physMat({ color: '#2bb6d6', roughness: .05, normalMap: waterN, normalScale: new THREE.Vector2(.3, .3), clearcoat: 1, emissive: '#0a4a5a', emissiveIntensity: .4 }));
  pool.rotation.x = -Math.PI / 2; pool.position.set(VILLA.x + 22, .03, 0); sea.add(pool); box(11, .3, 19, white, VILLA.x + 22, -.1, 0, sea);
  addBoxC('out', VILLA.x, 0, 14, 11);
  const door = new V3(VILLA.x - 16.6, 0, 0); shopDoors.villa = { pos: door, n: new V3(-1, 0, 0) };
  interacts.push({ loc: 'out', door: true, dr: 2.2, dir: new V3(1, 0, 0), pos: door, r: 3, label: 'Chefvilla betreten (nur Chef & Admins)', fn: () => net.admin ? enterShop('villa') : toast('Die Chefvilla ist nur für den Chef und Admins.', '#ffb347') });
  // villa interior
  const r = room('villa', 6, 24, 18, 5.5, physMat({ color: '#f2efe9', roughness: .15, clearcoat: .6 }), new THREE.MeshStandardMaterial({ color: '#ede6da', side: THREE.BackSide, roughness: .7 }), [[0, 5, 0, '#fff1d6', 60], [-7, 4.5, -4, '#ffd28a', 25], [7, 4.5, -4, '#ffd28a', 25]]);
  rb(r, 6, .9, 2.4, mat('#1d1d1f', { roughness: .5 }), -6, .45, -5); rb(r, 2.4, .9, 2.4, mat('#1d1d1f', { roughness: .5 }), -9.6, .45, -2.8);
  box(7.3, 3.7, .15, mat('#050505', { roughness: .3 }), -6, 2.4, -8.9, r.g);
  { const c = document.createElement('canvas'); c.width = 640; c.height = 320; const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(7, 3.4), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false })); scr.position.set(-6, 2.4, -8.81); r.g.add(scr); tv.c = c; tv.tex = tex; drawTV(0); }
  rb(r, 1.6, 2.4, 1.6, gold, 8, 1.2, -6); box(1, 1.4, 1, gold, 8, 3.1, -6, r.g);
  rb(r, 6, 1.1, 1, mat('#3b2a1a', { roughness: .4 }), 6, .55, 2); for (let k = 0; k < 5; k++) box(.15, .45, .15, mat(pick(['#2d6a4f', '#9d0208', '#ffba08'])), 3.6 + k * 1.1, 1.33, 2, r.g);
  const rug = new THREE.Mesh(new THREE.PlaneGeometry(9, 6), mat('#7a1f2b', { roughness: 1 })); rug.rotation.x = -Math.PI / 2; rug.position.set(-5, .01, -2); r.g.add(rug);
  npcAt(r, 6, 3.4, Math.PI, 'idle', '#1d1d1f');
  interacts.push({ loc: 'villa', pos: at(r, 6, 3.2), r: 2.4, label: 'Champagner-Bar', fn: () => drinkMenu('Champagner-Bar', 'Geht aufs Haus, Chef.', ['champ', 'sekt', 'whisky', 'espresso']) });
  interacts.push({ loc: 'villa', pos: at(r, 8, -4.4), r: 2.2, label: 'Goldene Statue', fn: () => toast('Eine Statue von dir. Aus purem Gold.', '#f1c84b') });
  interacts.push({ loc: 'villa', pos: at(r, -6, -3), r: 3, label: 'Fernseher an/aus (24/7 KI-DJ Livestream)', fn: () => { tv.on = !tv.on; tv.t0 = performance.now() / 1000; if (tv.on) { stats.fun = Math.min(100, stats.fun + 8); toast('NEON TV LIVE: KI-DJs und KI-Sängerinnen, rund um die Uhr. Spaß +8', '#ff3d8b'); } else toast('Fernseher aus'); } });
  // falling snow (winter event), ripple ring for swimming
  const n = 4000, sp = new Float32Array(n * 3); for (let i = 0; i < n; i++) { sp[i * 3] = (Math.random() - .5) * 120; sp[i * 3 + 1] = Math.random() * 50; sp[i * 3 + 2] = (Math.random() - .5) * 120; }
  const sgeo = new THREE.BufferGeometry(); sgeo.setAttribute('position', new THREE.BufferAttribute(sp, 3));
  snow = new THREE.Points(sgeo, new THREE.PointsMaterial({ color: '#ffffff', size: .22, transparent: true, opacity: .9, depthWrite: false })); snow.visible = false; snow.frustumCulled = false; scene.add(snow);
  ripple = new THREE.Mesh(new THREE.RingGeometry(.6, .85, 32), new THREE.MeshBasicMaterial({ color: '#e8f6ff', transparent: true, opacity: .5, depthWrite: false })); ripple.rotation.x = -Math.PI / 2; ripple.visible = false; scene.add(ripple);
}
function applyWinter(on) {
  for (const g of groundMats) { g.m.map = on ? g.w : g.map; g.m.bumpMap = on ? null : g.bump; g.m.normalMap = on ? null : g.nor; g.m.roughnessMap = on ? null : g.rough; g.m.needsUpdate = true; }
  if (ROOF) { ROOF.userData.map ||= ROOF.map; ROOF.map = on ? snowTex : ROOF.userData.map; ROOF.needsUpdate = true; }
  const wm = water.material; wm.color.set(on ? '#d4ecf7' : '#0a4560'); wm.roughness = on ? .25 : .06; wm.opacity = on ? 1 : .93; wm.normalScale.set(on ? .08 : .55, on ? .08 : .55);
  snow.visible = on;
}
function updateSea(dt) {
  const t = performance.now() / 1000;
  waterN.offset.set(t * .006, t * .004); sky.position.set(camera.position.x, 0, camera.position.z);
  if (snow.visible) { const p = snow.geometry.attributes.position, a = p.array, c = camera.position; for (let i = 0; i < a.length; i += 3) { a[i + 1] -= dt * (2.2 + (i % 7) * .15); a[i] += Math.sin(t + i) * dt * .3; if (a[i + 1] < 0) a[i + 1] += 50; } p.needsUpdate = true; snow.position.set(Math.round(c.x / 4) * 4, c.y - 20, Math.round(c.z / 4) * 4); }
  const me = player; ripple.visible = !!me.swim && me.loc === 'out';
  if (ripple.visible) { ripple.position.set(me.pos.x, (me.swimY ?? WATER_Y) + .03, me.pos.z); const s = 1 + (t * 1.5 % 1) * .8; ripple.scale.set(s, s, s); ripple.material.opacity = .55 - (t * 1.5 % 1) * .4; }
}


// ---------------------------------------------------------------- KAIJU REX: original giant monster-lizard statue in the villa front yard
function buildStatue() {
  const S0 = new V3(VILLA.x - 36, 0, -17), g = new THREE.Group(); g.name = 'statue'; g.position.copy(S0); g.rotation.y = -Math.PI * .4; scene.add(g);
  const bronze = physMat({ color: '#4a6b58', metalness: .75, roughness: .42, clearcoat: .4, clearcoatRoughness: .5 });
  const belly = physMat({ color: '#8a7a4a', metalness: .85, roughness: .35 });
  const gold = mat('#e0b23c', { metalness: 1, roughness: .22 }), marble = physMat({ color: '#efece6', roughness: .25, clearcoat: .5 });
  const crystal = physMat({ color: '#7af0ff', emissive: '#19e3ff', emissiveIntensity: 1.6, roughness: .1, metalness: 0, transmission: .3 });
  const eyeM = new THREE.MeshStandardMaterial({ color: '#ff6a00', emissive: '#ff4a00', emissiveIntensity: 3 });
  const cap = (r, l, m, x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sz = 1) => { const o = new THREE.Mesh(new THREE.CapsuleGeometry(r, l, 8, 16), m); o.position.set(x, y, z); o.rotation.set(rx, ry, rz); o.scale.set(sx, 1, sz); o.castShadow = o.receiveShadow = true; g.add(o); return o; };
  const cone = (r, h, m, x, y, z, rx = 0, ry = 0, rz = 0, seg = 8) => { const o = new THREE.Mesh(new THREE.ConeGeometry(r, h, seg), m); o.position.set(x, y, z); o.rotation.set(rx, ry, rz); o.castShadow = true; g.add(o); return o; };
  // pedestal
  const ped = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 4.6, 1.4, 40), marble); ped.position.y = .7; ped.castShadow = ped.receiveShadow = true; g.add(ped);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(4.25, .08, 8, 60), gold); rim.rotation.x = Math.PI / 2; rim.position.y = 1.4; g.add(rim);
  const pl = new THREE.MeshStandardMaterial({ map: signTex('KAIJU REX', 'Wächter der Insel', '#14110a', '#f1c84b', true), emissive: '#ffffff', emissiveIntensity: .3 }); pl.emissiveMap = pl.map;
  const plaque = new THREE.Mesh(new THREE.PlaneGeometry(3.2, .8), pl); plaque.position.set(0, .72, 4.62); plaque.rotation.x = -.08; g.add(plaque);
  const Y = 1.4;
  // legs and feet
  for (const s of [-1, 1]) {
    cap(1.05, 1.6, bronze, s * 1.35, Y + 2.6, -.2, .35, 0, s * .12);
    cap(.7, 1.6, bronze, s * 1.45, Y + 1.15, .25, -.35);
    const foot = cap(.6, 1.1, bronze, s * 1.5, Y + .35, .75, Math.PI / 2, 0, 0, 1.2, .8);
    for (const t of [-.35, 0, .35]) cone(.14, .5, gold, s * 1.5 + t, Y + .25, 1.75, Math.PI / 2);
  }
  // body leaning slightly forward
  cap(1.9, 3.4, bronze, 0, Y + 5.2, -.3, -.28);
  cap(1.35, 2.8, belly, 0, Y + 5, .55, -.28, 0, 0, 1, .6);
  // neck + head with open jaw, four horns
  cap(1.05, 1.6, bronze, 0, Y + 8.1, .55, -.5);
  const head = new THREE.Group(); head.position.set(0, Y + 9.3, 1.35); head.rotation.x = -.35; g.add(head);
  const hcap = (r, l, m, x, y, z, rx, sx = 1, sz = 1) => { const o = new THREE.Mesh(new THREE.CapsuleGeometry(r, l, 8, 16), m); o.position.set(x, y, z); o.rotation.x = rx; o.scale.set(sx, 1, sz); o.castShadow = true; head.add(o); return o; };
  hcap(.85, 1.3, bronze, 0, .2, .4, Math.PI / 2, 1.1, .85);
  hcap(.6, 1.4, bronze, 0, .15, 1.3, Math.PI / 2 - .05, 1, .8);
  hcap(.5, 1.3, belly, 0, -.55, 1.1, Math.PI / 2 + .45, .95, .6);
  const mouth = new THREE.Mesh(new THREE.SphereGeometry(.45, 12, 8), new THREE.MeshStandardMaterial({ color: '#3a0a08', emissive: '#ff3a10', emissiveIntensity: 1.2 })); mouth.position.set(0, -.2, 1.5); mouth.scale.set(1, .5, 1.4); head.add(mouth);
  for (let k = 0; k < 6; k++) for (const s of [-1, 1]) { const t = new THREE.Mesh(new THREE.ConeGeometry(.07, .26, 6), mat('#f4efe0', { roughness: .4 })); t.position.set(s * (.42 - k * .03), -.05, .9 + k * .2); t.rotation.x = Math.PI; head.add(t); }
  for (const s of [-1, 1]) {
    const e = new THREE.Mesh(new THREE.SphereGeometry(.15, 12, 8), eyeM); e.position.set(s * .55, .55, .95); head.add(e);
    for (const [hx, hy, len, tilt] of [[.45, .7, 1.4, .5], [.75, .35, 1, .9]]) { const h = new THREE.Mesh(new THREE.ConeGeometry(.16, len, 8), gold); h.position.set(s * hx, hy + .3, -.2); h.rotation.set(-1.0, 0, -s * tilt); head.add(h); }
  }
  // arms with claws
  for (const s of [-1, 1]) {
    cap(.5, 1.3, bronze, s * 2, Y + 6.3, .9, -.9, 0, s * .5);
    cap(.4, 1.1, bronze, s * 2.3, Y + 5.6, 1.9, -1.9, 0, s * .2);
    for (const t of [-.2, 0, .2]) cone(.08, .4, gold, s * 2.4 + t, Y + 5.2, 2.55, Math.PI / 2 + .6);
  }
  // tail curling on the ground behind
  const tailPts = [[0, 3.2, -2.2], [0, 2.2, -3.8], [.6, 1.4, -5.4], [1.8, .9, -6.6], [3.4, .7, -7.0], [4.8, .7, -6.2], [5.4, .8, -4.8]].map(([x, y, z]) => new V3(x, Y + y, z));
  const curve = new THREE.CatmullRomCurve3(tailPts), N = 26;
  for (let k = 0; k <= N; k++) {
    const u = k / N, p = curve.getPointAt(u), r = 1.35 * (1 - u) + .18;
    const sp = new THREE.Mesh(new THREE.SphereGeometry(r, 16, 12), bronze); sp.position.copy(p); sp.castShadow = true; g.add(sp);
    if (k % 2 === 0 && k < N) { const c = new THREE.Mesh(new THREE.OctahedronGeometry(r * .55 + .1, 0), crystal); c.position.copy(p).add(new V3(0, r * .95, 0)); c.scale.set(.5, 1.6, .9); g.add(c); }
  }
  // glowing crystal spines along the back
  for (let k = 0; k < 9; k++) { const t = k / 8, y = Y + 9.3 - t * 6.2, z = -.2 - t * 1.6 - Math.sin(t * Math.PI) * .6, sz = 1.25 - Math.abs(t - .45) * 1.2; const c = new THREE.Mesh(new THREE.OctahedronGeometry(.45 * sz + .15, 0), crystal); c.position.set(0, y, z); c.scale.set(.45, 1.9, 1); c.rotation.x = -.6 - t * .5; g.add(c); }
  addBoxC('out', S0.x, S0.z, 4.8, 4.8);
  const glow = new THREE.PointLight('#19e3ff', 0, 18, 1.6); glow.position.set(0, Y + 6, -2.5); g.add(glow);
  const spot = new THREE.SpotLight('#ffe2b0', 0, 30, .5, .5, 1.2); spot.position.set(0, .2, 10); spot.target.position.set(0, Y + 8.5, 0); glow.visible = Q.pl > 0; outLights.push(glow);
  let roarT = 0;
  spinners.push((dt, t) => { if (player.loc !== 'out') return; const near = player.pos.distanceTo(S0) < 140 && Q.pl > 0; const night = atmo.lampOn || 0; glow.intensity = near ? night * 30 + 4 : 0; roarT = Math.max(0, roarT - dt); crystal.emissiveIntensity = 1.2 + Math.sin(t * 2) * .4 + roarT * 6; eyeM.emissiveIntensity = 3 + roarT * 10; });
  interacts.push({ loc: 'out', pos: S0.clone().add(new V3(0, 0, 0)), r: 7.5, label: 'KAIJU REX bewundern', fn: () => { roarT = 1.5; roar(); toast('🦖 KAIJU REX, Wächter der Insel. Aus Bronze, Gold und Neon-Kristall.', '#19e3ff'); } });
}
function roar() {
  const ctx = audio.ctx; if (!ctx || audio.muted) return; const t = ctx.currentTime;
  const s = ctx.createBufferSource(); s.buffer = audio.noise; const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(900, t); f.frequency.exponentialRampToValueAtTime(180, t + 1.6);
  const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(45, t + 1.6);
  const gn = ctx.createGain(); gn.gain.setValueAtTime(.0001, t); gn.gain.exponentialRampToValueAtTime(.35, t + .15); gn.gain.exponentialRampToValueAtTime(.0001, t + 1.8);
  s.connect(f); o.connect(f); f.connect(gn).connect(audio.master || ctx.destination); s.start(t); o.start(t); s.stop(t + 1.9); o.stop(t + 1.9);
}

// ---------------------------------------------------------------- jump parcours over the sea: checkpoints, timer, 100 € coins
const PK = { plats: [], coins: [], cps: [], active: false, t: 0, running: false, cp: 0, got: 0, best: +(localStorage.getItem('inc-pk-best') || 0), on: null, done: false };
function buildParkour() {
  let x = 330, z = 92, y = 14, dir = 0; const DIRS = [[1, 0], [.7, .7], [1, 0], [.7, -.7]];
  const cols = ['#19e3c6', '#ff3d8b', '#ffd23f', '#b66bff'];
  const add = (cx, cz, cy, w, d, opt = {}) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, .5, d), new THREE.MeshStandardMaterial({ color: opt.cp ? '#1c1430' : '#12101c', roughness: .35, metalness: .4, emissive: opt.col || '#19e3c6', emissiveIntensity: .08 }));
    m.position.set(cx, cy - .25, cz); m.castShadow = m.receiveShadow = true; scene.add(m);
    const e = new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry), new THREE.LineBasicMaterial({ color: opt.col || '#19e3c6' })); m.add(e);
    const pl = { m, x: cx, z: cz, y: cy, w, d, x0: cx, z0: cz, mv: opt.mv || 0, ax: opt.ax || [0, 0], ph: opt.ph || 0, dx: 0, dz: 0, i: PK.plats.length, cp: opt.cp };
    PK.plats.push(pl); return pl;
  };
  const start = add(x, z, y, 7, 7, { col: '#7dffb0', cp: true }); PK.cps.push(start); PK.start = start;
  const sg = new THREE.MeshStandardMaterial({ map: signTex('JUMP PARCOURS', 'Leertaste springen · Shift sprinten', '#0d0a16', '#7dffb0', true), emissive: '#ffffff', emissiveIntensity: .8 }); sg.emissiveMap = sg.map;
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(6, 1.5), sg); sign.position.set(x - 3.4, y + 2.4, z); sign.rotation.y = Math.PI / 2; scene.add(sign);
  let prev = start, k = 0;
  const N = 36;
  for (let i = 1; i <= N; i++) {
    if (i % 6 === 0) dir = (dir + 1) % 4;
    const [ux, uz] = DIRS[dir], cp = i % 12 === 0, last = i === N;
    const w = cp || last ? 6 : i % 5 === 2 ? 2 : 3.2, d = cp || last ? 6 : i % 5 === 2 ? 2 : 3.2, gap = 1.6 + ((i * 37) % 10) / 10 * 1.4;
    const dist = Math.max(prev.w, prev.d) / 2 + Math.max(w, d) / 2 + gap;
    x += ux * dist; z += uz * dist; y += ((i * 53) % 7) / 10;
    const mv = !cp && !last && i % 7 === 3 ? 1 : 0;
    const pl = add(x, z, y, w, d, { col: cp ? '#7dffb0' : last ? '#ffd23f' : cols[i % 4], cp: cp || last, mv, ax: [-uz, ux], ph: i });
    if (cp) PK.cps.push(pl);
    // coin over the gap, and one on every third platform
    const mx = (prev.x + x) / 2, mz = (prev.z + z) / 2, my = Math.max(prev.y, y) + 1.1;
    const placeCoin = (cx, cy, cz) => { const c = new THREE.Mesh(coinGeo, coinMat); c.position.set(cx, cy, cz); c.scale.setScalar(.7); scene.add(c); PK.coins.push({ m: c, got: false }); };
    placeCoin(mx, my, mz); if (i % 3 === 0 && !mv) placeCoin(x, y + 1, z);
    prev = pl; k++;
    if (last) { PK.goal = pl; const cup = new THREE.Group(); const gold = mat('#e0b23c', { metalness: 1, roughness: .2, emissive: '#5a3c00', emissiveIntensity: .5 }); cyl(.5, .3, .6, gold, 0, .3, 0, cup); cyl(.15, .15, .6, gold, 0, .9, 0, cup); const bowl = new THREE.Mesh(new THREE.SphereGeometry(.6, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2), gold); bowl.rotation.x = Math.PI; bowl.position.y = 1.7; cup.add(bowl); cup.position.set(x + 1.5, y, z + 1.5); scene.add(cup); PK.cup = cup; }
  }
  // checkpoint rings
  for (const c of PK.cps.slice(1)) { const r = new THREE.Mesh(new THREE.TorusGeometry(2.2, .12, 8, 40), new THREE.MeshStandardMaterial({ color: '#7dffb0', emissive: '#7dffb0', emissiveIntensity: 2 })); r.position.set(c.x, c.y + 2.4, c.z); r.rotation.y = Math.PI / 2; scene.add(r); c.ring = r; }
  const b = PK.plats.reduce((a, p) => ({ x0: Math.min(a.x0, p.x), x1: Math.max(a.x1, p.x), z0: Math.min(a.z0, p.z), z1: Math.max(a.z1, p.z) }), { x0: 1e9, x1: -1e9, z0: 1e9, z1: -1e9 }); PK.box = b;
  TP_SPOTS.parkour = () => ['out', new V3(start.x + 1.5, 0, start.z)];
}
function platAt(x, z, y) { // top of the platform under (x,z) that is not above the feet
  let best = -1e9, hit = null;
  for (const p of PK.plats) if (Math.abs(x - p.x) < p.w / 2 + .25 && Math.abs(z - p.z) < p.d / 2 + .25 && p.y <= y + .4 && p.y > best) { best = p.y; hit = p; }
  PK.on = hit; return best;
}
function nearParkour(x, z) { const b = PK.box; return b && x > b.x0 - 30 && x < b.x1 + 30 && z > b.z0 - 30 && z < b.z1 + 30; }
function pkHud() {
  const el = $('pkHud'); if (!PK.active) { el.style.display = 'none'; return; }
  el.style.display = 'block'; const t = PK.t, f = v => `${Math.floor(v / 60)}:${(v % 60).toFixed(1).padStart(4, '0')}`;
  el.innerHTML = `<b>🏃 Parcours</b> ⏱ ${f(t)}${PK.best ? ` · Rekord ${f(PK.best)}` : ''}<br>🪙 ${PK.got}/${PK.coins.length} · Checkpoint ${PK.cp + 1}/${PK.cps.length}${PK.running ? '' : PK.done ? ' · 🏆 Ziel!' : ' · Los geht’s, wenn du springst'}`;
}
function pkReset() { PK.t = 0; PK.running = false; PK.done = false; PK.cp = 0; PK.got = 0; for (const c of PK.coins) { c.got = false; c.m.visible = true; } }
function updateParkour(dt) {
  const me = player, t = performance.now() / 1000;
  for (const p of PK.plats) if (p.mv) { const o = Math.sin(t * .9 + p.ph) * 2.6, nx = p.x0 + p.ax[0] * o, nz = p.z0 + p.ax[1] * o; p.dx = nx - p.x; p.dz = nz - p.z; p.x = nx; p.z = nz; p.m.position.set(nx, p.y - .25, nz); }
  for (const c of PK.coins) if (!c.got) c.m.rotation.y = t * 3;
  if (PK.cup) PK.cup.rotation.y = t;
  const inArea = me.loc === 'out' && me.mode !== 'car' && !me.fly && nearParkour(me.pos.x, me.pos.z);
  if (inArea !== PK.active) { PK.active = inArea; if (inArea) pkReset(); pkHud(); }
  if (!PK.active) return;
  const cp = PK.cps[PK.cp];
  if (PK.on && PK.on.mv && me.y <= PK.on.y + .05) { me.pos.x += PK.on.dx; me.pos.z += PK.on.dz; }
  if (PK.on && me.y <= PK.on.y + .05) {
    if (PK.on === PK.start && !PK.running && PK.done) pkReset();
    if (PK.on !== PK.start && !PK.running && !PK.done) { PK.running = true; }
    const ci = PK.cps.indexOf(PK.on); if (ci > PK.cp) { PK.cp = ci; sfx('pling'); toast(`✅ Checkpoint ${ci + 1} erreicht!`, '#7dffb0'); }
    if (PK.on === PK.goal && PK.running) { PK.running = false; PK.done = true; const rec = !PK.best || PK.t < PK.best; if (rec) { PK.best = PK.t; try { localStorage.setItem('inc-pk-best', PK.t.toFixed(2)); } catch (e) { } } toast(`🏆 Ziel! Zeit ${PK.t.toFixed(1)} s · ${PK.got} Münzen${rec ? ' · NEUER REKORD!' : ''}`, '#ffd23f'); sfx('ding'); }
  }
  if (PK.running) PK.t += dt;
  for (const c of PK.coins) if (!c.got && c.m.position.distanceTo(_t.set(me.pos.x, me.y + 1, me.pos.z)) < 1.25) { c.got = true; c.m.visible = false; PK.got++; stats.cash += 100; sfx('pling'); toast('🪙 +100 €', '#ffd23f'); }
  if (me.y < cp.y - 7) { // fell: back to the last checkpoint
    fade(() => { me.pos.set(cp.x, 0, cp.z); me.y = cp.y; me.vy = 0; }); me.vy = 0; me.y = cp.y; toast('Runtergefallen! Zurück zum Checkpoint.', '#ff6b6b');
  }
  pkHud();
}

// ---------------------------------------------------------------- VIP lounge (42nd floor of the VIP tower): elevator, couches, bar, arcade
const ARCADE = [
  { id: 'race', name: 'NEON RUSH', sub: 'Autorennen', col: '#19e3c6' },
  { id: 'snake', name: 'NEON SNAKE', sub: 'Schlange', col: '#7dffb0' },
  { id: 'maze', name: 'MAMPF-LABYRINTH', sub: 'Punkte futtern', col: '#ffd23f' },
  { id: 'ufo', name: 'UFO-ALARM', sub: 'Weltraum-Abwehr', col: '#ff3d8b' },
  { id: 'pinball', name: 'NEON FLIPPER', sub: 'Flipper', col: '#b66bff' },
  { id: 'pool', name: 'LOUNGE BILLARD', sub: 'Billard', col: '#3ddc84' },
];
let arcadeMod = null, arcadeOn = false;
async function playArcade(id) {
  if (arcadeOn) return; arcadeOn = true; closeMenu(); for (const k in keys) keys[k] = false;
  try { arcadeMod ||= await import('./arcade.js'); } catch (e) { arcadeOn = false; return toast('Automat startet nicht: ' + e.message, '#ff6b6b'); }
  const g = ARCADE.find(a => a.id === id);
  arcadeMod.openArcade(id, { name: g.name, col: g.col, best: +(localStorage.getItem('inc-arc-' + id) || 0), muted: () => audio.muted,
    onExit: score => { arcadeOn = false; const b = +(localStorage.getItem('inc-arc-' + id) || 0); if (score > b) { try { localStorage.setItem('inc-arc-' + id, score); } catch (e) { } if (score > 0) toast(`🏆 Neuer Rekord in ${g.name}: ${score}`, g.col); } if (score > 0) { stats.fun = Math.min(100, stats.fun + 10); } } });
}
function elevator(text, done) {
  const el = $('elev'); el.style.display = 'grid'; el.style.opacity = 1; let f = text === 'up' ? 0 : 42; const t0 = performance.now();
  $('elevDir').textContent = text === 'up' ? '▲' : '▼'; 
  const tick = () => { const k = Math.min(1, (performance.now() - t0) / 1900); f = Math.round(text === 'up' ? 42 * k * k : 42 * (1 - k) * (1 - k)); $('elevFloor').textContent = f === 0 ? 'EG' : f; if (k < 1) requestAnimationFrame(tick); else { sfx('ding'); setTimeout(() => { done(); setTimeout(() => { el.style.opacity = 0; setTimeout(() => el.style.display = 'none', 400); }, 300); }, 250); } };
  requestAnimationFrame(tick);
}
function vipEnter() {
  if (!(net.admin || isVip())) return toast('⭐ Der VIP TOWER ist nur für VIPs. VIP bekommst du vom Chef oder einem Admin.', '#ffd23f');
  if (net.jailed) return; leaveCar(); player.outsidePos = { pos: shopDoors.vip.pos.clone(), yaw: Math.atan2(shopDoors.vip.n.x, shopDoors.vip.n.z) };
  elevator('up', () => { const r = rooms.vip; applyLocation('vip'); player.pos.copy(r.spawn); player.yaw = Math.PI; camYaw = player.yaw; toast('⭐ Willkommen in der VIP-Lounge, 42. Etage', '#ffd23f'); });
}
function vipLeave() { elevator('down', () => { applyLocation('out'); player.pos.copy(player.outsidePos.pos); player.yaw = player.outsidePos.yaw; camYaw = player.yaw; }); }
function cabinetScreen(a) {
  return canvasTex(512, 400, (g, w, h) => {
    g.fillStyle = '#05040c'; g.fillRect(0, 0, w, h);
    g.strokeStyle = a.col; g.globalAlpha = .25; for (let y = 0; y < h; y += 4) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); } g.globalAlpha = 1;
    const c = a.col; g.fillStyle = c; g.strokeStyle = c; g.lineWidth = 4;
    if (a.id === 'race') { g.beginPath(); g.moveTo(w * .42, 120); g.lineTo(w * .1, h); g.moveTo(w * .58, 120); g.lineTo(w * .9, h); g.stroke(); for (let k = 0; k < 5; k++) g.fillRect(w / 2 - 4, 150 + k * 50, 8, 26); g.fillStyle = '#ff3d8b'; g.fillRect(w / 2 - 30, h - 90, 60, 70); }
    if (a.id === 'snake') { const pts = [[3, 8], [4, 8], [5, 8], [6, 8], [6, 7], [6, 6], [7, 6], [8, 6], [9, 6]]; for (const [x, y] of pts) g.fillRect(x * 36 + 40, y * 36 - 20, 32, 32); g.fillStyle = '#ff3d8b'; g.beginPath(); g.arc(13 * 36 + 56, 6 * 36 - 4, 14, 0, 7); g.fill(); }
    if (a.id === 'maze') { g.strokeStyle = '#4d5bff'; g.lineWidth = 6; g.strokeRect(30, 110, w - 60, h - 140); g.strokeRect(110, 180, 110, 60); g.strokeRect(w - 220, 180, 110, 60); g.fillStyle = '#ffd23f'; for (let k = 0; k < 10; k++) { g.beginPath(); g.arc(70 + k * 40, h - 60, 5, 0, 7); g.fill(); } g.beginPath(); g.arc(w / 2, 300, 24, 0, 7); g.fill(); g.fillStyle = '#ff3d8b'; g.fillRect(140, 280, 36, 36); g.fillStyle = '#19e3c6'; g.fillRect(w - 180, 280, 36, 36); }
    if (a.id === 'ufo') { for (let k = 0; k < 5; k++) { const x = 70 + k * 90, y = 150 + Math.sin(k) * 30; g.beginPath(); g.ellipse(x, y, 32, 11, 0, 0, 7); g.fill(); g.beginPath(); g.arc(x, y - 8, 12, Math.PI, 0); g.fill(); } g.fillStyle = '#19e3c6'; g.fillRect(w / 2 - 26, h - 50, 52, 20); g.fillRect(w / 2 - 5, h - 66, 10, 18); g.fillRect(w / 2 - 2, 240, 4, 30); }
    if (a.id === 'pinball') { g.beginPath(); g.arc(w / 2, 200, 28, 0, 7); g.stroke(); g.beginPath(); g.arc(150, 170, 22, 0, 7); g.stroke(); g.beginPath(); g.arc(w - 150, 170, 22, 0, 7); g.stroke(); g.lineWidth = 10; g.beginPath(); g.moveTo(140, h - 40); g.lineTo(220, h - 20); g.moveTo(w - 140, h - 40); g.lineTo(w - 220, h - 20); g.stroke(); g.fillStyle = '#fff'; g.beginPath(); g.arc(300, 290, 10, 0, 7); g.fill(); }
    if (a.id === 'pool') { g.fillStyle = '#0d5c3a'; g.fillRect(40, 120, w - 80, h - 150); g.fillStyle = '#fff'; g.beginPath(); g.arc(150, 260, 11, 0, 7); g.fill(); const cols = ['#ffd23f', '#1d4ed8', '#dc2626', '#7c3aed', '#f97316', '#16a34a', '#111']; let k = 0; for (let row = 0; row < 3; row++) for (let i = 0; i <= row; i++) { g.fillStyle = cols[k++ % 7]; g.beginPath(); g.arc(330 + row * 20, 260 - row * 11 + i * 22, 10, 0, 7); g.fill(); } }
    g.textAlign = 'center'; g.font = '44px "Russo One", Impact'; g.shadowColor = c; g.shadowBlur = 16; g.fillStyle = '#fff'; g.fillText(a.name, w / 2, 62); g.shadowBlur = 0;
    g.font = '600 24px "Barlow Semi Condensed"'; g.fillStyle = c; g.fillText('DRÜCKE E ZUM SPIELEN', w / 2, 96);
  });
}
function cabinet(r, a, x, z, yaw) {
  const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = yaw; r.g.add(g);
  const body = mat('#16131f', { roughness: .45, metalness: .3 }), trim = mat(a.col, { emissive: a.col, emissiveIntensity: 1.6 });
  box(1.4, 1.1, .9, body, 0, .55, 0, g); box(1.4, 1.2, .55, body, 0, 1.7, -.18, g); box(1.4, .5, .75, body, 0, 2.5, -.1, g);
  box(1.46, .05, .95, trim, 0, 1.12, 0, g); for (const sx of [-.72, .72]) box(.04, 2.7, .96, trim, sx, 1.38, -.02, g);
  const pnl = box(1.3, .08, .5, mat('#0d0b14'), 0, 1.18, .25, g); pnl.rotation.x = -.15;
  for (const [bx, bc] of [[-.3, '#ff3d8b'], [.1, '#ffd23f'], [.32, '#19e3c6']]) cyl(.06, .06, .06, mat(bc, { emissive: bc, emissiveIntensity: 1.2 }), bx, 1.25, .28, g, 10);
  cyl(.03, .03, .22, mat('#222'), -.45, 1.3, .25, g, 8); const knob = new THREE.Mesh(new THREE.SphereGeometry(.07, 12, 8), mat('#e11d48')); knob.position.set(-.45, 1.43, .25); g.add(knob);
  const sm = new THREE.MeshBasicMaterial({ map: cabinetScreen(a), toneMapped: false }); const scr = new THREE.Mesh(new THREE.PlaneGeometry(1.15, .9), sm); scr.position.set(0, 1.78, .1); scr.rotation.x = -.18; g.add(scr);
  const mq = new THREE.MeshStandardMaterial({ map: signTex(a.name, null, '#0d0a16', a.col, true), emissive: '#ffffff', emissiveIntensity: .9 }); mq.emissiveMap = mq.map;
  const marq = new THREE.Mesh(new THREE.PlaneGeometry(1.3, .34), mq); marq.position.set(0, 2.55, .29); g.add(marq);
  const wp = at(r, x, z); addBoxC('vip', wp.x, wp.z, .8, .65);
  interacts.push({ loc: 'vip', pos: at(r, x + Math.sin(yaw) * 1.3, z + Math.cos(yaw) * 1.3), r: 1.4, label: `${a.name} spielen (${a.sub})`, fn: () => playArcade(a.id) });
}
function sofa(r, x, z, len, yaw, col) {
  const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = yaw; r.g.add(g);
  const vel = physMat({ color: col, roughness: .9, sheen: 1, sheenColor: new THREE.Color('#ffffff'), sheenRoughness: .5 }), gold = mat('#d4a94a', { metalness: 1, roughness: .3 });
  box(len, .45, 1.1, vel, 0, .42, 0, g); box(len, .8, .3, vel, 0, .95, -.42, g); for (const sx of [-1, 1]) box(.28, .7, 1.1, vel, sx * (len / 2 + .14), .55, 0, g);
  box(len + .6, .1, 1.15, gold, 0, .15, 0, g); for (let k = 0; k < Math.round(len / 1.1); k++) box(len / Math.round(len / 1.1) - .08, .14, .9, vel, -len / 2 + (k + .5) * len / Math.round(len / 1.1), .71, .06, g);
  const wp = at(r, x, z), c = Math.abs(Math.cos(yaw)) > .5; addBoxC('vip', wp.x, wp.z, c ? len / 2 + .3 : .6, c ? .6 : len / 2 + .3);
  interacts.push({ loc: 'vip', pos: at(r, x + Math.sin(yaw) * 1.3, z + Math.cos(yaw) * 1.3), r: 1.6, label: 'Hinsetzen und chillen', fn: () => { stats.fun = Math.min(100, stats.fun + 12); stats.energy = Math.min(100, stats.energy + 6); toast('😌 Gemütlich hier oben. Spaß +12, Energie +6', '#ffd23f'); } });
}
function skylineTex() {
  return canvasTex(2048, 512, (g, w, h) => {
    const sky = g.createLinearGradient(0, 0, 0, h); sky.addColorStop(0, '#05061a'); sky.addColorStop(.6, '#1a1040'); sky.addColorStop(1, '#3b1d5c'); g.fillStyle = sky; g.fillRect(0, 0, w, h);
    const rr = hashRng('skyline'); g.fillStyle = '#fff'; for (let k = 0; k < 160; k++) { g.globalAlpha = .3 + rr() * .7; g.fillRect(rr() * w, rr() * h * .45, 2, 2); } g.globalAlpha = 1;
    g.fillStyle = '#f5f0d8'; g.beginPath(); g.arc(w * .8, 90, 38, 0, 7); g.fill();
    for (let layer = 0; layer < 2; layer++) { let x = 0; while (x < w) { const bw = 40 + rr() * 90, bh = (layer ? 120 : 200) + rr() * (layer ? 160 : 220); g.fillStyle = layer ? '#0b0a18' : '#141230'; g.fillRect(x, h - bh, bw, bh);
      for (let wy = h - bh + 10; wy < h - 8; wy += 14) for (let wx = x + 6; wx < x + bw - 8; wx += 12) if (rr() < (layer ? .45 : .25)) { g.fillStyle = pick(['#ffd88a', '#ffe9b8', '#9fd8ff', '#ff9ecb']); g.globalAlpha = layer ? .9 : .5; g.fillRect(wx, wy, 6, 8); g.globalAlpha = 1; }
      if (layer && rr() < .15) { g.fillStyle = pick(['#ff3d8b', '#19e3c6', '#ffd23f']); g.fillRect(x + 4, h - bh - 6, bw - 8, 5); } x += bw + 2; } }
  });
}
function buildVipLounge() {
  const W = 32, D = 26, H = 6.5;
  const floor = physMat({ color: '#2c2433', roughness: .3, metalness: .1, clearcoat: 1, clearcoatRoughness: .15 });
  const r = room('vip', 8, W, D, H, floor, new THREE.MeshStandardMaterial({ color: '#221a30', side: THREE.BackSide, roughness: .8 }), [[0, 5.8, -2, '#ffd9a0', 170], [-10, 5.5, 4, '#c98bff', 120], [9, 5.5, -5, '#7af0e0', 110]], true);
  const gold = mat('#d4a94a', { metalness: 1, roughness: .28 }), neon = c => new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 2.4 });
  // panorama window with the night skyline
  const sk = new THREE.Mesh(new THREE.PlaneGeometry(W - 1, 4.6), new THREE.MeshBasicMaterial({ map: skylineTex(), toneMapped: false })); sk.position.set(0, 3.4, -D / 2 + .06); r.g.add(sk);
  for (let x = -W / 2 + .5; x <= W / 2 - .5; x += 3.875) box(.14, 4.8, .14, mat('#0a0a0e', { metalness: .8, roughness: .3 }), x, 3.4, -D / 2 + .12, r.g);
  box(W, .14, .2, mat('#0a0a0e', { metalness: .8 }), 0, 1.06, -D / 2 + .12, r.g); box(W, .14, .2, mat('#0a0a0e', { metalness: .8 }), 0, 5.74, -D / 2 + .12, r.g);
  // neon ceiling lines and wall strips
  for (const [c, z] of [['#ff3d8b', -6], ['#19e3c6', 0], ['#b66bff', 6]]) box(W - 4, .06, .06, neon(c), 0, H - .08, z, r.g);
  for (const sx of [-1, 1]) box(.06, .06, D - 2, neon('#ffd23f'), sx * (W / 2 - .06), .25, 0, r.g);
  const sign = new THREE.MeshStandardMaterial({ map: signTex('VIP LOUNGE', '42. Etage · Members only', '#0d0a16', '#ffd23f', true), emissive: '#ffffff', emissiveIntensity: .9 }); sign.emissiveMap = sign.map;
  const sg = new THREE.Mesh(new THREE.PlaneGeometry(6, 1.5), sign); sg.position.set(-W / 2 + .07, 4.2, 2); sg.rotation.y = Math.PI / 2; r.g.add(sg);
  // elevator at the entrance wall
  const steel = mat('#b9bcc4', { metalness: 1, roughness: .22 });
  box(4.2, 4.4, .3, gold, 0, 2.2, D / 2 - .12, r.g); for (const sx of [-.76, .76]) box(1.48, 3.5, .1, steel, sx, 1.76, D / 2 - .3, r.g);
  const ind = new THREE.Mesh(new THREE.PlaneGeometry(1.2, .35), new THREE.MeshBasicMaterial({ map: signTex('42 ▲', null, '#0a0a0a', '#ff4040', true), toneMapped: false })); ind.position.set(0, 4.0, D / 2 - .29); ind.rotation.y = Math.PI; r.g.add(ind);
  box(.25, .4, .08, mat('#222'), 2.4, 1.3, D / 2 - .3, r.g); cyl(.06, .06, .05, neon('#ffd23f'), 2.4, 1.3, D / 2 - .36, r.g, 10).rotation.x = Math.PI / 2;
  interacts.push({ loc: 'vip', pos: at(r, 0, D / 2 - 1.4), r: 2.2, label: 'Fahrstuhl nach unten', fn: vipLeave });
  // lounge corner: rug, sofas, armchairs, coffee table
  const rug = new THREE.Mesh(new THREE.CircleGeometry(4.6, 48), mat('#3a1550', { roughness: 1 })); rug.rotation.x = -Math.PI / 2; rug.position.set(-10, .012, 3.5); r.g.add(rug);
  const ring = new THREE.Mesh(new THREE.RingGeometry(4.5, 4.62, 64), neon('#ffd23f')); ring.rotation.x = -Math.PI / 2; ring.position.set(-10, .015, 3.5); r.g.add(ring);
  sofa(r, -10, -.2, 4.4, 0, '#5b1f86'); sofa(r, -14.6, 3.6, 3.3, Math.PI / 2, '#5b1f86'); sofa(r, -6.4, 4.6, 1.2, -Math.PI / 2, '#8a2a5c'); sofa(r, -10, 7.4, 1.2, Math.PI, '#8a2a5c');
  const tbl = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.2, .08, 40), physMat({ color: '#111', roughness: .05, metalness: .2, clearcoat: 1 })); tbl.position.set(-10, .5, 3.6); r.g.add(tbl); cyl(.25, .4, .46, gold, -10, .23, 3.6, r.g);
  { const wp = at(r, -10, 3.6); addBoxC('vip', wp.x, wp.z, 1.1, 1.1); }
  for (const [bx, bc] of [[-10.4, '#19e3c6'], [-9.6, '#ff3d8b']]) cyl(.08, .06, .28, physMat({ color: bc, transmission: .6, roughness: .1, emissive: bc, emissiveIntensity: .5 }), bx, .68, 3.5, r.g, 12);
  for (const [px, pz] of [[-15, -2.2], [-15, 9.5]]) { cyl(.45, .35, .9, gold, px, .45, pz, r.g); const pl = new THREE.Mesh(new THREE.IcosahedronGeometry(.9, 1), mat('#1f6b3a', { roughness: .9, flatShading: true })); pl.position.set(px, 1.5, pz); pl.scale.y = 1.4; r.g.add(pl); }
  // bar on the right
  rb(r, 1.2, 1.15, 10, mat('#0d0b14', { roughness: .3, metalness: .4 }), 13, .58, 4); box(1.4, .08, 10.2, gold, 13, 1.18, 4, r.g); box(.05, .05, 10, neon('#19e3c6'), 12.38, .3, 4, r.g);
  rb(r, .5, 3.2, 11, mat('#120f1a'), W / 2 - .3, 1.6, 4, false);
  for (let k = 0; k < 14; k++) cyl(.07, .07, .42, physMat({ color: pick(['#ffd23f', '#19e3c6', '#ff3d8b', '#7dffb0', '#b66bff']), transmission: .5, roughness: .1, emissive: pick(['#ffd23f', '#19e3c6', '#ff3d8b']), emissiveIntensity: .6 }), W / 2 - .45, 2.1 + (k % 2) * .7, -.4 + (k >> 1) * 1.2, r.g, 10);
  for (let k = 0; k < 4; k++) { const z = .5 + k * 2.2; cyl(.04, .04, .9, gold, 11.6, .45, z, r.g, 8); cyl(.3, .3, .1, mat('#5b1f86'), 11.6, .95, z, r.g, 18); }
  npcAt(r, 14.2, 4, -Math.PI / 2, 'idle', '#111');
  interacts.push({ loc: 'vip', pos: at(r, 11, 4), r: 2.6, label: 'VIP-Bar', fn: () => drinkMenu('VIP-Bar', 'Für VIPs alles aufs Haus.', ['champ', 'sekt', 'mojito', 'sunrise', 'whisky', 'mocktail', 'smoothie', 'espresso'], true, foodMenuItems(['snack'], true)) });
  // arcade row in front of the window + pinball + pool table
  ARCADE.slice(0, 4).forEach((a, k) => cabinet(r, a, -9.5 + k * 2.4, -D / 2 + 1.4, 0));
  { // pinball machine
    const a = ARCADE[4], g = new THREE.Group(); g.position.set(1.8, 0, -D / 2 + 1.9); r.g.add(g);
    const body = mat('#16131f', { roughness: .4, metalness: .3 });
    for (const sx of [-.4, .4]) for (const sz of [-.9, .9]) cyl(.05, .05, .9, mat('#888', { metalness: 1 }), sx, .45, sz, g, 8);
    const tb = box(.95, .3, 2.2, body, 0, 1.05, 0, g); tb.rotation.x = .08;
    const pf = new THREE.Mesh(new THREE.PlaneGeometry(.85, 2.05), new THREE.MeshBasicMaterial({ map: cabinetScreen(a), toneMapped: false })); pf.rotation.x = -Math.PI / 2 + .08; pf.position.set(0, 1.21, 0); g.add(pf);
    box(.95, 1, .15, body, 0, 1.7, -1.05, g); const mq = new THREE.MeshStandardMaterial({ map: signTex(a.name, null, '#0d0a16', a.col, true), emissive: '#fff', emissiveIntensity: .9 }); mq.emissiveMap = mq.map;
    const bb = new THREE.Mesh(new THREE.PlaneGeometry(.9, .9), mq); bb.position.set(0, 1.75, -.97); g.add(bb);
    const wp = at(r, 1.8, -D / 2 + 1.9); addBoxC('vip', wp.x, wp.z, .6, 1.2);
    interacts.push({ loc: 'vip', pos: at(r, 1.8, -D / 2 + 3.6), r: 1.4, label: `${a.name} spielen`, fn: () => playArcade(a.id) });
  }
  { // pool table
    const a = ARCADE[5], g = new THREE.Group(); g.position.set(4, 0, -1.5); r.g.add(g);
    const wood = mat('#3b2414', { roughness: .45 }), felt = mat('#0f6b45', { roughness: 1 });
    box(4.6, .3, 2.6, wood, 0, .85, 0, g); box(4.2, .02, 2.2, felt, 0, 1.01, 0, g);
    for (const sx of [-1, 1]) { box(4.6, .16, .2, wood, 0, 1.08, sx * 1.2, g); box(.2, .16, 2.6, wood, sx * 2.2, 1.08, 0, g); }
    for (const sx of [-1.9, 1.9]) for (const sz of [-.9, .9]) box(.3, .75, .3, wood, sx, .38, sz, g);
    const cols = ['#ffd23f', '#1d4ed8', '#dc2626', '#7c3aed', '#f97316', '#16a34a', '#111']; let k = 0;
    for (let row = 0; row < 4; row++) for (let i = 0; i <= row; i++) { const b = new THREE.Mesh(new THREE.SphereGeometry(.055, 14, 10), physMat({ color: cols[k++ % 7], roughness: .1, clearcoat: 1 })); b.position.set(.9 + row * .1, 1.075, -row * .058 + i * .116); g.add(b); }
    const cue = new THREE.Mesh(new THREE.SphereGeometry(.055, 14, 10), physMat({ color: '#f5f2ea', roughness: .1, clearcoat: 1 })); cue.position.set(-1, 1.075, 0); g.add(cue);
    const stick = cyl(.012, .022, 1.5, mat('#c9a26a'), -1.85, 1.15, .1, g, 8); stick.rotation.z = Math.PI / 2 - .08;
    const lamp = box(3, .12, .6, mat('#0f3d2a', { emissive: '#ffe9b8', emissiveIntensity: .4 }), 0, 3.4, 0, g); cyl(.01, .01, 3, mat('#222'), 0, 4.95, 0, g, 4);
    const wp = at(r, 4, -1.5); addBoxC('vip', wp.x, wp.z, 2.4, 1.4);
    interacts.push({ loc: 'vip', pos: at(r, 4, .8), r: 2, label: `${a.name} spielen`, fn: () => playArcade(a.id) });
  }
  npcAt(r, -9, 1.4, Math.PI, 'idle', '#ffd23f'); npcAt(r, 6.5, 1.2, Math.PI * .8, 'idle', '#b66bff');
}

// ---------------------------------------------------------------- OWNER ISLAND: private island of the Chef with a modern luxury villa
// outside: sand, lawn, palms, infinity pool, sun loungers, fire lounge, helipad, jetty + yacht. inside: living room, minibar,
// XXL aquarium, XXL cinema, dining table. seats you can sit on, drinks and food you visibly consume.
const OWN = { x0: 1120, x1: 1380, z0: -480, z1: -280 }, OWNC = new V3(1250, 0, -380);
const SPA = { x0: 1100, x1: 1400, z0: 280, z1: 500 }, SPAC = new V3(1250, 0, 390); // spa island (open to all)
const inOwn = (x, z, m = 0) => x >= OWN.x0 - m && x <= OWN.x1 + m && z >= OWN.z0 - m && z <= OWN.z1 + m;
const ownAccess = () => isChef() || !!net.state.ownOpen;
const seats = []; // { loc, pos, yaw, pose, label }
function woodTex(base = '#6b4a2f', rep = [1, 1]) {
  return canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = base; g.fillRect(0, 0, w, h); const rr = hashRng('wood' + base);
    for (let y = 0; y < h; y += 32) { g.fillStyle = `rgba(0,0,0,${.05 + rr() * .12})`; g.fillRect(0, y, w, 1.5); const sh = rr() * .16 - .08; g.fillStyle = sh > 0 ? `rgba(255,235,200,${sh})` : `rgba(0,0,0,${-sh})`; g.fillRect(0, y + 1.5, w, 30.5);
      for (let k = 0; k < 14; k++) { g.strokeStyle = `rgba(40,20,5,${.06 + rr() * .1})`; g.lineWidth = .6 + rr(); g.beginPath(); const yy = y + 3 + rr() * 26; g.moveTo(0, yy); for (let x = 0; x <= w; x += 32) g.lineTo(x, yy + Math.sin(x * .02 + k) * 1.5); g.stroke(); }
      g.fillStyle = 'rgba(0,0,0,.18)'; g.fillRect(Math.floor(rr() * w), y, 1.5, 32); }
  }, rep);
}
function marbleTex(base = '#f1eee8', vein = '#8f8a84', rep = [1, 1]) {
  return canvasTex(1024, 1024, (g, w, h) => {
    g.fillStyle = base; g.fillRect(0, 0, w, h); const rr = hashRng('marble' + base);
    for (let k = 0; k < 900; k++) { g.fillStyle = `rgba(${rr() < .5 ? '255,255,255' : '120,110,100'},${rr() * .05})`; g.beginPath(); g.arc(rr() * w, rr() * h, 6 + rr() * 30, 0, 7); g.fill(); }
    for (let k = 0; k < 16; k++) { g.strokeStyle = vein; g.globalAlpha = .15 + rr() * .35; g.lineWidth = .5 + rr() * 2.2; g.beginPath(); let x = rr() * w, y = 0; g.moveTo(x, y); while (y < h) { x += (rr() - .5) * 60; y += 20 + rr() * 30; g.lineTo(x, y); } g.stroke(); }
    g.globalAlpha = 1; g.strokeStyle = 'rgba(90,85,80,.25)'; g.lineWidth = 2; g.strokeRect(0, 0, w, h); // tile joints
  }, rep);
}
function seaViewTex() { // panorama behind the window: sea, sunset, palms
  return canvasTex(2048, 640, (g, w, h) => {
    const sky = g.createLinearGradient(0, 0, 0, h * .62); sky.addColorStop(0, '#3b6fb6'); sky.addColorStop(.55, '#f3a76b'); sky.addColorStop(1, '#ffd9a0'); g.fillStyle = sky; g.fillRect(0, 0, w, h * .62);
    g.fillStyle = '#fff3c4'; g.beginPath(); g.arc(w * .63, h * .55, 46, 0, 7); g.fill();
    const sea = g.createLinearGradient(0, h * .62, 0, h); sea.addColorStop(0, '#2f6d8c'); sea.addColorStop(1, '#0d3a52'); g.fillStyle = sea; g.fillRect(0, h * .62, w, h * .38);
    g.fillStyle = 'rgba(255,220,160,.55)'; for (let k = 0; k < 80; k++) g.fillRect(w * .63 - 60 + Math.random() * 120 + (k % 5 - 2) * 8, h * .63 + k * 2.6, 10 + Math.random() * 40, 1.6);
    g.fillStyle = 'rgba(255,255,255,.18)'; for (let k = 0; k < 220; k++) g.fillRect(Math.random() * w, h * .64 + Math.random() * h * .36, 6 + Math.random() * 20, 1.2);
    g.fillStyle = 'rgba(255,255,255,.55)'; for (let k = 0; k < 8; k++) { const cx = Math.random() * w, cy = 40 + Math.random() * 150; for (let j = 0; j < 6; j++) { g.beginPath(); g.ellipse(cx + j * 30, cy + Math.sin(j) * 8, 60, 16, 0, 0, 7); g.fill(); } }
    g.fillStyle = '#123'; for (const px of [90, 260, 1820, 1960]) { g.fillRect(px, h * .2, 9, h * .8); for (let a = 0; a < 7; a++) { g.save(); g.translate(px + 4, h * .2); g.rotate(-2.6 + a * .75); g.beginPath(); g.ellipse(60, 0, 64, 10, 0, 0, 7); g.fill(); g.restore(); } }
  });
}
// a seat the player can sit on (E). pose: sit | stool | lounge
function addSeat(loc, wx, wz, yaw, pose, label, dy = 0) { const s = { loc, pos: new V3(wx, 0, wz), yaw, pose, dy }; seats.push(s); interacts.push({ loc, seat: true, pos: s.pos, r: 1.15, label: label || 'Hinsetzen', fn: () => sitDown(s) }); return s; }
function sitDown(s) {
  if (player.mode !== 'foot' || player.seat) return; if (s.needPass && !spa.pass) return toast('Erst ein Ticket an der Kasse kaufen (50 €).', '#ffb347'); if (s.needKino && kino.ticket !== kinoNow().slot && !net.admin) return toast(`🎟️ Erst ein Kinoticket an der Kasse kaufen (${KINO_PRICE} €).`, '#ffb347'); if (seats.some(o => o !== s && o.taken && o.taken === 'me')) return;
  player.seat = s; s.taken = 'me'; player.pos.copy(s.pos); player.yaw = s.yaw; camYaw = s.yaw; toast('Du sitzt. W/A/S/D oder Leertaste = aufstehen', '#9fd8ff');
}
function standUp() { const s = player.seat; if (!s) return; s.taken = null; player.seat = null; if (s.exit) { player.pos.copy(s.exit); player.y = 0; return; } player.pos.x += Math.sin(s.yaw) * .9; player.pos.z += Math.cos(s.yaw) * .9; }
// consuming: drinks + food in the hand, sips/bites, effects at the end
const DRINKS = { // name, item in hand, fun, energy, alcohol, price
  champ: ['Champagner „Iron Gold“', 'champ', 14, 0, .30, 14], sekt: ['Sekt „Neon Perle“', 'sekt', 10, 0, .22, 6], whisky: ['Whisky „Old Harbor 18“', 'whisky', 10, 0, .38, 9],
  mojito: ['Cocktail „Neon Mojito“', 'cocktail', 12, 0, .2, 8], sunrise: ['Cocktail „Iron Sunrise“', 'cocktail', 12, 0, .2, 8], beer: ['Bier „Hafenblond“', 'beer', 8, 0, .15, 4],
  cola: ['Cola', 'cola', 4, 10, 0, 2], water: ['Wasser', 'beer', 2, 8, 0, 1.5], virgin: ['Virgin Colada', 'cocktail', 8, 8, 0, 5], mate: ['Energy-Mate', 'cola', 4, 20, 0, 4],
  coffee: ['Kaffee', 'cup', 3, 15, 0, 2.5], espresso: ['Espresso', 'cup', 3, 12, 0, 1.5], cappu: ['Cappuccino', 'cup', 4, 15, 0, 2.5], shake: ['Proteinshake', 'cup', 3, 30, 0, 4],
  smoothie: ['Neon-Smoothie', 'cocktail', 8, 25, 0, 5], mocktail: ['Goldener Mocktail', 'cocktail', 15, 0, 0, 6],
};
const FOODS = { // name, item, fun, energy, price
  doener: ['Döner', 'doener', 6, 40, 6], chips: ['Chips', 'chips', 3, 14, 3], sandwich: ['Sandwich', 'burger', 3, 25, 4], snack: ['Häppchen-Platte', 'fork', 6, 35, 8],
};
function foodMenuItems(list, free) { return list.map(k => { const f = FOODS[k]; return [f[0], free ? 0 : f[4], () => consume(k, f[0], f[1], f[2], f[3], 0, 'eat')]; }); }
let drunk = 0;
function consume(kind, name, item, fun, energy, alc, act = 'drink') {
  if (player.mode !== 'foot') return;
  player.consume = { act, item, t: 0, dur: (act === 'eat' ? 3.2 : 4.5) * 3 + .4, done: () => {
    stats.fun = Math.min(100, stats.fun + fun); if (energy) stats.energy = Math.min(100, stats.energy + energy);
    if (alc) { drunk = Math.min(100, drunk + alc * 100); if (drunk > 55) toast('🥴 Uff… die Welt dreht sich ein bisschen.', '#ffb347'); }
    toast(`${name} · Spaß +${fun}${energy ? ' · Energie +' + energy : ''}`, '#f1c84b'); updateHUD(); } };
  toast(act === 'eat' ? `${name} wird serviert. Guten Appetit!` : `${name} – Prost! 🥂`, '#f1c84b');
}
function drinkItems(list, free) { return list.map(k => { const d = DRINKS[k]; return [d[0] + (d[4] ? ' 🍸' : ''), free ? 0 : d[5], () => consume(k, d[0], d[1], d[2], d[3], d[4])]; }); }
function drinkMenu(title, sub, list, free = true, extra = []) { openMenu(title, sub, drinkItems(list, free).concat(extra)); }
// smoking & vaping (in-game only): original brands, a pack lasts several smokes, Z to light up
const TOBACCO = { neonblue: ['Zigaretten „Neon Blue“', 'cig', 8, 20], harbor: ['Zigaretten „Harbor Red“', 'cig', 8, 20], ironslim: ['Zigaretten „Iron Gold Slims“', 'cig', 10, 20],
  mango: ['Vape „Cloud Mango“', 'vape', 12, 30], mint: ['Vape „Ice Mint“', 'vape', 12, 30], berry: ['Vape „Neon Berry“', 'vape', 12, 30] };
let smokes = null; // { brand, kind, n }
function buyTobacco(k) { const t = TOBACCO[k]; smokes = { brand: t[0], kind: t[1], n: t[3] }; toast(`${t[0]} gekauft. Mit Z anzünden. ⚠️ Nur im Spiel – echtes Rauchen schadet deiner Gesundheit.`, '#ffb347'); }
function tobaccoItems() { return Object.entries(TOBACCO).map(([k, t]) => [t[0], t[2], () => buyTobacco(k)]); }
function lightUp() {
  if (!smokes || smokes.n <= 0) return toast('Du hast nichts zum Rauchen. Gibt es am Kiosk und an der Tanke.', '#ffb347');
  if (player.mode !== 'foot' || player.consume) return; if (player.loc !== 'out' && !['disco', 'own', 'villa', 'vip'].includes(player.loc)) return toast('🚭 Hier drin ist Rauchen verboten. Geh kurz raus.', '#ffb347');
  smokes.n--; player.consume = { act: 'smoke', item: smokes.kind, t: 0, dur: 6 * 3 + .4, done: () => { stats.fun = Math.min(100, stats.fun + 5); toast(`${smokes.kind === 'vape' ? 'Vape' : 'Kippe'} fertig · Spaß +5 · noch ${smokes.n} übrig`, '#c9c2b6'); updateHUD(); } };
}
// smoke puffs (sprites) — exhaled after each drag; works for every character with act 'smoke'
const puffs = []; let puffTex = null;
function spawnPuff(pos, vape) {
  if (!puffTex) puffTex = canvasTex(64, 64, (g, w) => { const gr = g.createRadialGradient(32, 32, 2, 32, 32, 30); gr.addColorStop(0, 'rgba(255,255,255,.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, w, w); });
  for (let k = 0; k < (vape ? 7 : 4); k++) { const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: puffTex, transparent: true, depthWrite: false, color: vape ? '#f4f8ff' : '#d8d8d8', opacity: .7 })); sp.position.copy(pos).add(new V3((Math.random() - .5) * .1, Math.random() * .05, (Math.random() - .5) * .1)); sp.scale.setScalar(.15); scene.add(sp); puffs.push({ sp, t: 0, life: (vape ? 2.6 : 1.8) + Math.random(), v: new V3((Math.random() - .5) * .25, .35 + Math.random() * .2, (Math.random() - .5) * .25), g: vape ? 1.4 : 1 }); }
}
function updatePuffs(dt) {
  for (let i = puffs.length - 1; i >= 0; i--) { const p = puffs[i]; p.t += dt; p.sp.position.addScaledVector(p.v, dt); p.v.multiplyScalar(1 - dt * .6); const u = p.t / p.life; p.sp.scale.setScalar((.15 + u * .9) * p.g); p.sp.material.opacity = .7 * (1 - u); if (u >= 1) { scene.remove(p.sp); p.sp.material.dispose(); puffs.splice(i, 1); } }
}
function puffCheck(ch) { // exhale when a drag ends
  const s2 = ch.sip || 0; if (ch.act === 'smoke' && ch._sipPrev > .3 && s2 <= .3 && ch.root.visible) spawnPuff(ch.root.position.clone().add(new V3(0, (ch.root.position.y < -1 ? 0 : 0) + 1.58 + (ch.liftY || 0), 0)), ch.itemKind === 'vape'); ch._sipPrev = s2;
}
function updateConsume(dt) {
  const me = player, c = me.consume, ch = me.ch;
  if (c) { c.t += dt; if (c.t >= c.dur) { me.consume = null; c.done(); } }
  const cc = me.consume; ch.setPose?.(me.seat ? me.seat.pose : null, cc ? cc.act : null, cc ? cc.item : null);
  drunk = Math.max(0, drunk - dt * .5);
}
// ---------- island outside
function buildOwnerIsland() {
  const g = new THREE.Group(); g.name = 'ownisl'; scene.add(g);
  const iw = OWN.x1 - OWN.x0, idp = OWN.z1 - OWN.z0, cx = OWNC.x, cz = OWNC.z;
  const sandM = Q.photo ? new THREE.MeshStandardMaterial({ color: '#e7d3a6', roughness: 1, normalMap: waterN, normalScale: new THREE.Vector2(.15, .15) }) : mat('#e2cf9f', { roughness: 1 });
  box(iw, 10, idp, sandM, cx, -5.02, cz, g); // beach block, its top is the sand at y=0
  const shelf = new THREE.Mesh(new THREE.PlaneGeometry(iw + 40, idp + 40), new THREE.MeshStandardMaterial({ color: '#5fd0c9', roughness: .9, transparent: true, opacity: .55, depthWrite: false })); shelf.rotation.x = -Math.PI / 2; shelf.position.set(cx, WATER_Y + .02, cz); shelf.renderOrder = 1; g.add(shelf); // turquoise shallow water ring
  const lawn = new THREE.Mesh(new THREE.PlaneGeometry(iw - 50, idp - 50), Q.photo ? groundPhoto('leafy_grass', (iw - 50) / 5, (idp - 50) / 5) : new THREE.MeshStandardMaterial({ map: parkTex.clone(), roughness: 1 }));
  if (!Q.photo) { lawn.material.map.repeat.set(12, 9); lawn.material.map.needsUpdate = true; } lawn.rotation.x = -Math.PI / 2; lawn.position.set(cx, .012, cz); lawn.receiveShadow = true; g.add(lawn); regGround(lawn.material, snowTex);
  // stone paths: jetty -> villa, helipad -> villa
  const stoneM = Q.photo ? groundPhoto('concrete_pavement', 1.5, 20) : mat('#d9d4c7', { roughness: .9 });
  const path1 = new THREE.Mesh(new THREE.PlaneGeometry(6, 92), stoneM); path1.rotation.x = -Math.PI / 2; path1.rotation.z = Math.PI / 2; path1.position.set(OWN.x0 + 46, .02, cz); path1.receiveShadow = true; g.add(path1);
  const path2 = new THREE.Mesh(new THREE.PlaneGeometry(5, 60), stoneM); path2.rotation.x = -Math.PI / 2; path2.position.set(cx, .021, cz + 50); path2.receiveShadow = true; g.add(path2);
  // palms around the beach (solid)
  const rr = hashRng('ownpalms');
  for (let k = 0; k < 34; k++) { const side = k % 4, u = rr(); let x, z; if (side === 0) { x = OWN.x0 + 8 + u * (iw - 16); z = OWN.z0 + 8 + rr() * 6; } else if (side === 1) { x = OWN.x0 + 8 + u * (iw - 16); z = OWN.z1 - 8 - rr() * 6; } else if (side === 2) { x = OWN.x1 - 8 - rr() * 6; z = OWN.z0 + 20 + u * (idp - 40); } else { x = OWN.x0 + 8 + rr() * 6; z = OWN.z0 + 20 + u * (idp - 40); if (Math.abs(z - cz) < 10) continue; }
    const p = makePalm(7 + rr() * 5); p.position.set(x, 0, z); p.rotation.y = rr() * 6; g.add(p); addBoxC('out', x, z, .4, .4); }
  // ---- villa exterior (two floors, cantilevered upper floor, wood + white + glass)
  const V = new THREE.Group(); V.position.set(cx, 0, cz); g.add(V);
  const white = Q.photo ? new THREE.MeshStandardMaterial({ map: (() => { const t = photoTex('white_plaster_02', 'diff').clone(); t.repeat.set(6, 2); t.needsUpdate = true; return t; })(), color: '#ffffff', roughness: .85 }) : mat('#f4f1ea', { roughness: .7 });
  const woodM = new THREE.MeshStandardMaterial({ map: woodTex('#7a5232', [6, 2]), roughness: .6 });
  const dark = mat('#1d1f22', { roughness: .4, metalness: .6 });
  const glassM = physMat({ color: '#7fa7bd', roughness: .04, metalness: .2, envMapIntensity: 1.8, clearcoat: 1, transparent: true, opacity: .82 });
  const warm = new THREE.MeshStandardMaterial({ color: '#ffd9a0', emissive: '#ffcf8a', emissiveIntensity: 1.6 });
  // ground floor: 40 x 28, height 6
  box(40, .6, 28, dark, 0, .3, 0, V); // plinth
  box(40, 5.6, .5, white, 0, 3.4, 13.75, V); box(40, 5.6, .5, white, 0, 3.4, -13.75, V); box(.5, 5.6, 28, white, 19.75, 3.4, 0, V);
  // west front (entrance): glass with mullions, wood door frame
  box(.3, 5, 11, glassM, -19.9, 3.1, -8.5, V); box(.3, 5, 11, glassM, -19.9, 3.1, 8.5, V);
  for (const z of [-14, -9, -3, 3, 9, 14]) box(.35, 5.6, .25, dark, -19.95, 3.4, z, V);
  box(.6, 5.6, 6, woodM, -20, 3.4, 0, V); box(.4, 3.6, 2.6, physMat({ color: '#2a2016', roughness: .3, metalness: .3, clearcoat: .8 }), -20.25, 2.4, 0, V);
  box(.1, 1.6, .08, mat('#d4a94a', { metalness: 1, roughness: .25 }), -20.5, 2.3, .9, V);
  // south side: full glass, view to the pool
  box(38, 5, .3, glassM, 0, 3.1, 14.05, V); for (let x = -19; x <= 19; x += 4.75) box(.25, 5.6, .35, dark, x, 3.4, 14.1, V);
  box(42, .7, 30, white, 0, 6.45, 0, V); // slab
  box(42.4, .12, 30.4, warm, 0, 6.05, 0, V); // light strip under slab edge
  // upper floor: 30 x 22, shifted west -> cantilever over the entrance
  box(30, 4.6, 22, woodM, -4, 9.1, -2, V);
  box(.3, 3.8, 18, glassM, -19.05, 9.0, -2, V); box(28, 3.8, .3, glassM, -4, 9.0, 9.05, V);
  box(32, .6, 24, white, -4, 11.7, -2, V); box(32.4, .1, 24.4, warm, -4, 11.35, -2, V);
  // rooftop terrace railing (glass) on the east part of the slab
  for (const [x, z, w2, d2] of [[15, 0, .1, 30], [10, 14.9, 10, .1], [10, -14.9, 10, .1]]) box(w2 || .1, 1.1, d2 || .1, glassM, x + 4.5, 7.35, z, V);
  // big gold sign + entrance canopy with gold pillars
  const gold = mat('#e0b23c', { metalness: 1, roughness: .22, emissive: '#4a3000', emissiveIntensity: .3 });
  box(6, .35, 8, white, -23, 5.2, 0, V); for (const s of [-1, 1]) cyl(.32, .32, 5, gold, -25.5, 2.6, s * 3.2, V, 20);
  const sgm = new THREE.MeshStandardMaterial({ map: signTex('IRON VILLA', 'Privat · Owner only', '#14110a', '#f1c84b', true), emissive: '#ffffff', emissiveIntensity: .55 }); sgm.emissiveMap = sgm.map;
  const sg = new THREE.Mesh(new THREE.PlaneGeometry(9, 2.2), sgm); sg.position.set(-19.3, 9.2, 8.6); sg.rotation.y = -Math.PI / 2; V.add(sg);
  // planters with lights along the front
  for (const z of [-12, -6, 6, 12]) { box(1.6, .8, 1.6, dark, -22, .4, z, V); const b = new THREE.Mesh(new THREE.IcosahedronGeometry(.9, 1), mat('#2e6b35', { roughness: .9, flatShading: true })); b.position.set(-22, 1.3, z); b.castShadow = true; V.add(b); }
  addBoxC('out', cx, cz, 20.2, 14.2); for (const s of [-1, 1]) addBoxC('out', cx - 25.5, cz + s * 3.2, .4, .4);
  for (const z of [-12, -6, 6, 12]) addBoxC('out', cx - 22, cz + z, .9, .9);
  // entrance door (walk in)
  const door = new V3(cx - 21.2, 0, cz); shopDoors.own = { pos: door, n: new V3(-1, 0, 0) };
  interacts.push({ loc: 'out', door: true, dir: new V3(1, 0, 0), pos: door, r: 2.6, label: 'Iron Villa betreten', fn: () => ownAccess() ? enterShop('own') : toast('🔒 Privat. Die Iron Villa gehört dem Owner.', '#ffb347') });
  // ---- infinity pool + deck south of the villa
  const deckM = new THREE.MeshStandardMaterial({ map: woodTex('#9a7148', [10, 4]), roughness: .7 });
  const deck = new THREE.Mesh(new THREE.PlaneGeometry(56, 26), deckM); deck.rotation.x = -Math.PI / 2; deck.position.set(cx, .03, cz + 28); deck.receiveShadow = true; g.add(deck);
  const poolW = physMat({ color: '#25b8d9', roughness: .03, normalMap: waterN, normalScale: new THREE.Vector2(.35, .35), clearcoat: 1, transmission: 0, emissive: '#0b5a72', emissiveIntensity: .45, envMapIntensity: 1.4 });
  box(34, .5, 12.6, mat('#eae7e0', { roughness: .4 }), cx + 2, .1, cz + 30, g);
  const pool = new THREE.Mesh(new THREE.PlaneGeometry(33, 11.6), poolW); pool.rotation.x = -Math.PI / 2; pool.position.set(cx + 2, .36, cz + 30); g.add(pool); pool.userData.dyn = true; ownFx.pool = pool;
  addBoxC('out', cx + 2, cz + 30, 17, 6.3);
  // sun loungers + parasols (sit on them!)
  for (let k = 0; k < 6; k++) { const x = cx - 14 + k * 5.2, z = cz + 39.5; const lg = new THREE.Group(); lg.position.set(x, 0, z); g.add(lg);
    box(.9, .3, 2.2, mat('#f4f1ea', { roughness: .8 }), 0, .4, 0, lg); const back = box(.9, .9, .12, mat('#f4f1ea', { roughness: .8 }), 0, .8, .95, lg); back.rotation.x = -.6;
    box(.94, .1, 1.6, mat('#1f3e5a', { roughness: .9 }), 0, .6, -.25, lg);
    addSeat('out', x, z - .1, Math.PI, 'lounge', 'Auf die Sonnenliege legen', .25);
    if (k % 2 === 0) { cyl(.05, .05, 2.8, mat('#ddd', { metalness: .7 }), x + 2.6, 1.4, z, g, 8); const um = new THREE.Mesh(new THREE.ConeGeometry(1.8, .7, 12, 1, true), new THREE.MeshStandardMaterial({ color: '#f2efe6', roughness: .9, side: THREE.DoubleSide })); um.position.set(x + 2.6, 2.75, z); um.castShadow = true; g.add(um); addBoxC('out', x + 2.6, z, .15, .15); } }
  // fire lounge: round sofa around a fire bowl
  { const fx = cx + 30, fz = cz + 10; const fire = new THREE.Group(); fire.position.set(fx, 0, fz); g.add(fire);
    cyl(1, 1.2, .6, dark, 0, .3, 0, fire, 24); const fl = []; for (let k = 0; k < 5; k++) { const f = new THREE.Mesh(new THREE.ConeGeometry(.22 + k * .03, .9, 8), new THREE.MeshBasicMaterial({ color: k % 2 ? '#ffb347' : '#ff6a1a', transparent: true, opacity: .85, toneMapped: false })); f.position.set(Math.cos(k * 1.3) * .3, .9, Math.sin(k * 1.3) * .3); fire.add(f); fl.push(f); } ownFx.flames.push(...fl);
    addBoxC('out', fx, fz, 1.2, 1.2);
    for (let k = 0; k < 6; k++) { const a = k / 6 * Math.PI * 2, x = Math.cos(a) * 4, z = Math.sin(a) * 4; const s = new THREE.Group(); s.position.set(x, 0, z); s.rotation.y = -a - Math.PI / 2; fire.add(s);
      box(1.4, .45, 1, mat('#d8d2c4', { roughness: .95 }), 0, .23, 0, s); box(1.4, .7, .25, mat('#d8d2c4', { roughness: .95 }), 0, .7, -.45, s); box(1.3, .16, .85, mat('#3c5466', { roughness: 1 }), 0, .53, .05, s);
      addSeat('out', fx + x * 1.02, fz + z * 1.02, Math.atan2(-x, -z), 'sit', 'Ans Feuer setzen', .12); addBoxC('out', fx + x * 1.08, fz + z * 1.08, .5, .5); } }
  // helipad with helicopter
  { const hx = cx, hz = cz + 78; const pad = new THREE.Mesh(new THREE.CircleGeometry(11, 48), mat('#2b2f33', { roughness: .8 })); pad.rotation.x = -Math.PI / 2; pad.position.set(hx, .04, hz); pad.receiveShadow = true; g.add(pad);
    const hm = new THREE.MeshStandardMaterial({ map: signTex('H', null, '#2b2f33', '#ffffff', false), transparent: true }); const H = new THREE.Mesh(new THREE.PlaneGeometry(7, 3.5), hm); H.rotation.x = -Math.PI / 2; H.position.set(hx, .05, hz); g.add(H);
    const ring = new THREE.Mesh(new THREE.RingGeometry(10.2, 10.6, 64), new THREE.MeshStandardMaterial({ color: '#ffd23f', emissive: '#ffb000', emissiveIntensity: .9 })); ring.rotation.x = -Math.PI / 2; ring.position.set(hx, .05, hz); g.add(ring);
    const heli = new THREE.Group(); heli.position.set(hx, 0, hz); heli.rotation.y = .6; g.add(heli); const body = mat('#101316', { metalness: .6, roughness: .25, }), win = physMat({ color: '#1a2a35', roughness: .05, metalness: .5, clearcoat: 1 });
    const cab = new THREE.Mesh(new THREE.SphereGeometry(1.6, 24, 16), body); cab.scale.set(1, .85, 1.6); cab.position.y = 1.9; cab.castShadow = true; heli.add(cab);
    const ws = new THREE.Mesh(new THREE.SphereGeometry(1.62, 24, 16, 0, Math.PI * 2, 0, 1.1), win); ws.scale.set(1, .85, 1.6); ws.rotation.x = 1.2; ws.position.set(0, 1.95, .3); heli.add(ws);
    const tail = cyl(.25, .5, 6, body, 0, 2.2, -4.6, heli, 12); tail.rotation.x = Math.PI / 2; box(.12, 1.6, .9, body, 0, 2.9, -7.4, heli); box(.12, .1, 5, gold, 1.2, .1, 0, heli); box(.12, .1, 5, gold, -1.2, .1, 0, heli);
    for (const s of [-1, 1]) { const st = box(.08, .9, .08, dark, s * 1.2, .55, 1.2, heli); st.rotation.z = s * .2; box(.08, .9, .08, dark, s * 1.2, .55, -1.2, heli).rotation.z = s * .2; }
    const rot = new THREE.Group(); rot.position.y = 3.5; heli.add(rot); cyl(.12, .12, .4, dark, 0, -.2, 0, rot, 8); for (let k = 0; k < 4; k++) { const bl = box(5.2, .05, .32, dark, 2.6, 0, 0, rot); bl.position.set(Math.cos(k * Math.PI / 2) * 2.6, 0, Math.sin(k * Math.PI / 2) * 2.6); bl.rotation.y = -k * Math.PI / 2; }
    rot.userData.dyn = true; ownFx.rotor = rot; addBoxC('out', hx, hz, 2.4, 2.4);
    interacts.push({ loc: 'out', pos: new V3(hx + 3, 0, hz), r: 3, label: 'Helikopter: zurück in die Stadt fliegen', fn: () => teleportSpot('city') }); }
  // jetty + yacht on the west side
  { const jx = OWN.x0 - 12, jz = cz; const jm = new THREE.MeshStandardMaterial({ map: woodTex('#8a6440', [1, 8]), roughness: .8 });
    box(24, .4, 4, jm, jx + 2, .1, jz, g); for (let x = -8; x <= 12; x += 4) for (const s of [-1, 1]) cyl(.18, .18, 4, mat('#4a3a2a'), jx + x, -1.8, jz + s * 1.9, g, 8);
    const y = new THREE.Group(); y.position.set(jx - 4, WATER_Y + .2, jz + 9); g.add(y); const hull = mat('#f7f7f4', { roughness: .3, metalness: .1 });
    const hs = new THREE.Shape(); hs.moveTo(-9, -2.3); hs.lineTo(6, -2.3); hs.quadraticCurveTo(11, -1.6, 12, 0); hs.quadraticCurveTo(11, 1.6, 6, 2.3); hs.lineTo(-9, 2.3); hs.lineTo(-9, -2.3);
    const hg = new THREE.ExtrudeGeometry(hs, { depth: 2.4, bevelEnabled: true, bevelSize: .3, bevelThickness: .3, bevelSegments: 3 }); hg.rotateX(-Math.PI / 2); const hm = new THREE.Mesh(hg, hull); hm.castShadow = true; y.add(hm);
    box(20, .12, 4.4, new THREE.MeshStandardMaterial({ map: woodTex('#b08353', [6, 1]), roughness: .7 }), 0, 2.55, 0, y);
    box(11, 1.8, 3.6, hull, -1, 3.5, 0, y); box(10.6, .9, 3.7, physMat({ color: '#0e1a22', roughness: .05, metalness: .6, clearcoat: 1 }), -1, 3.6, 0, y); box(6, 1.3, 3, hull, -2, 5, 0, y); box(5.6, .6, 3.1, physMat({ color: '#0e1a22', roughness: .05, metalness: .6, clearcoat: 1 }), -2, 5.1, 0, y);
    box(20, .25, .1, gold, 0, 2.2, 2.35, y); y.rotation.y = .02;
    const nm = new THREE.MeshStandardMaterial({ map: signTex('IRON ONE', null, '#f7f7f4', '#14110a', false), transparent: true }); const nameP = new THREE.Mesh(new THREE.PlaneGeometry(4, 1), nm); nameP.position.set(-7, 1.5, 2.72); y.add(nameP);
    addBoxC('out', jx - 4, jz + 9, 11, 3); }
  // outdoor lamps (emissive only; no extra real lights)
  for (let k = 0; k < 10; k++) { const x = OWN.x0 + 20 + k * 9, z = cz + (k % 2 ? 4 : -4); if (x > cx - 26) break; cyl(.07, .07, 1, dark, x, .5, z, g, 8); const l = new THREE.Mesh(new THREE.SphereGeometry(.16, 12, 8), warm); l.position.set(x, 1.05, z); g.add(l); }
  for (const [x, z] of [[cx - 30, cz - 8], [cx - 30, cz + 8]]) { cyl(.12, .12, 4, dark, x, 2, z, g, 8); const l = new THREE.Mesh(new THREE.BoxGeometry(.5, .3, .5), warm); l.position.set(x, 4.1, z); g.add(l); addBoxC('out', x, z, .2, .2); }
  // sign at the jetty
  const pm = new THREE.MeshStandardMaterial({ map: signTex('PRIVATINSEL', 'Owner only · Zutritt verboten', '#14110a', '#ff3d8b', true), emissive: '#fff', emissiveIntensity: .5 }); pm.emissiveMap = pm.map;
  const ps = new THREE.Mesh(new THREE.PlaneGeometry(5, 1.3), pm); ps.position.set(OWN.x0 + 4, 2.4, cz + 5); ps.rotation.y = -Math.PI / 2; g.add(ps); cyl(.08, .08, 2.4, dark, OWN.x0 + 4.05, 1.2, cz + 3, g, 6); cyl(.08, .08, 2.4, dark, OWN.x0 + 4.05, 1.2, cz + 7, g, 6);
  ownFx.flames.forEach(f => f.userData.dyn = true);
  buildOwnerVilla();
}
const ownFx = { flames: [], fish: null, cinema: null, pool: null, rotor: null };
// ---------- villa interior
function buildOwnerVilla() {
  const W = 50, D = 36, H = 7;
  const floor = physMat({ map: marbleTex('#e4ded4', '#7d766d', [6, 4]), roughness: .14, clearcoat: .7, clearcoatRoughness: .12 });
  const r = room('own', 9, W, D, H, floor, new THREE.MeshStandardMaterial({ color: '#d8cfc2', side: THREE.BackSide, roughness: .9 }), [[-10, 6.2, 4, '#fff1d6', 38], [-14, 5, -13, '#5fd6ff', 26], [14, 6, 8, '#ffd28a', 30]], true);
  r.spawn = at(r, 0, D / 2 - 2.5); r.soft = .3;
  const gold = mat('#d4a94a', { metalness: 1, roughness: .25 }), dark = mat('#1b1c1f', { roughness: .45, metalness: .3 });
  const leather = physMat({ color: '#efe6d6', roughness: .55, sheen: .6, sheenColor: new THREE.Color('#ffffff') });
  const velvet = physMat({ color: '#1f3b4d', roughness: .9, sheen: 1, sheenColor: new THREE.Color('#9fd8ff'), sheenRoughness: .5 });
  const woodM = new THREE.MeshStandardMaterial({ map: woodTex('#5a3a22', [3, 3]), roughness: .5 });
  const S = (w, h, d, m, x, y, z, solid = true) => rb(r, w, h, d, m, x, y, z, solid);
  // ceiling with light coves + wood accent wall + entrance
  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(W, D), mat('#faf8f4', { roughness: .9 })); ceil.rotation.x = Math.PI / 2; ceil.position.set(0, H - .02, 0); r.g.add(ceil);
  for (const [x, z, w, d] of [[-12, 4, 20, .12], [-12, -6, 20, .12], [12, 10, 20, .12]]) box(w, .05, d || .12, new THREE.MeshStandardMaterial({ color: '#fff3d6', emissive: '#ffe2a8', emissiveIntensity: 2 }), x, H - .06, z, r.g);
  box(W - .4, H - .2, .15, woodM, 0, H / 2, D / 2 - .1, r.g);
  box(3.4, 4.2, .2, physMat({ color: '#2a2016', roughness: .3, clearcoat: .8 }), 0, 2.1, D / 2 - .2, r.g);
  interacts.push({ loc: 'own', door: true, dir: new V3(0, 0, 1), pos: at(r, 0, D / 2 - 1), r: 2, label: 'Villa verlassen', fn: exitShop });
  // panorama windows (sea view) on both sides of the entrance wall... and the long west wall
  const view = new THREE.MeshBasicMaterial({ map: seaViewTex(), toneMapped: false });
  const vw = new THREE.Mesh(new THREE.PlaneGeometry(D - 2, 5), view); vw.position.set(-W / 2 + .08, 3.3, 0); vw.rotation.y = Math.PI / 2; r.g.add(vw);
  for (let z = -D / 2 + 1; z <= D / 2 - 1; z += 4.25) box(.16, 5.2, .16, dark, -W / 2 + .14, 3.3, z, r.g);
  box(.18, .14, D - 2, dark, -W / 2 + .14, .8, 0, r.g); box(.18, .14, D - 2, dark, -W / 2 + .14, 5.85, 0, r.g);
  // ---- living area (west, front): L-sofa, 2 armchairs, marble coffee table, rug, fireplace
  const rug = new THREE.Mesh(new THREE.PlaneGeometry(11, 8), new THREE.MeshStandardMaterial({ map: canvasTex(256, 256, (g2, w, h) => { g2.fillStyle = '#d9cfbf'; g2.fillRect(0, 0, w, h); g2.strokeStyle = '#a89a84'; g2.lineWidth = 3; for (let k = 8; k < w; k += 24) { g2.strokeRect(k, k, w - 2 * k, h - 2 * k); } }), roughness: 1 }));
  rug.rotation.x = -Math.PI / 2; rug.position.set(-14, .012, 7); r.g.add(rug);
  const sofaPart = (x, z, len, yaw) => { const s = new THREE.Group(); s.position.set(x, 0, z); s.rotation.y = yaw; r.g.add(s);
    box(len, .42, 1.0, leather, 0, .3, .02, s); box(len, .75, .32, leather, 0, .8, -.45, s); box(len, .08, 1.04, dark, 0, .06, .02, s);
    for (let k = 0; k < Math.round(len / 1.15); k++) { const n = Math.round(len / 1.15), cw = len / n; const c = box(cw - .06, .16, .8, leather, -len / 2 + (k + .5) * cw, .58, .1, s); c.scale.y = 1; }
    const wp = at(r, x, z), c = Math.abs(Math.cos(yaw)) > .5; addBoxC('own', wp.x, wp.z, c ? len / 2 + .1 : .65, c ? .65 : len / 2 + .1);
    const n = Math.max(1, Math.round(len / 1.3)); for (let k = 0; k < n; k++) { const off = -len / 2 + (k + .5) * len / n; const lx = x + Math.cos(yaw) * off - Math.sin(yaw) * .1, lz = z - Math.sin(yaw) * off - Math.cos(yaw) * .1; const wp2 = at(r, lx, lz); addSeat('own', wp2.x, wp2.z, yaw, 'sit', 'Aufs Sofa setzen', .18); } };
  sofaPart(-14, 3.6, 7, 0); sofaPart(-18.6, 7.8, 4.4, Math.PI / 2);
  for (const [x, z, yaw] of [[-9.4, 8.6, -Math.PI / 2 - .3], [-12, 11.4, Math.PI]]) { const a = new THREE.Group(); a.position.set(x, 0, z); a.rotation.y = yaw; r.g.add(a);
    box(1.1, .42, 1.05, velvet, 0, .3, 0, a); box(1.1, .75, .25, velvet, 0, .78, -.42, a); for (const s of [-1, 1]) box(.2, .55, 1.05, velvet, s * .62, .45, 0, a); for (const s of [-1, 1]) for (const t of [-1, 1]) cyl(.03, .03, .1, gold, s * .45, .05, t * .4, a, 6);
    const wp = at(r, x, z); addBoxC('own', wp.x, wp.z, .55, .55); addSeat('own', wp.x - Math.sin(yaw) * .2, wp.z - Math.cos(yaw) * .2, yaw, 'sit', 'In den Sessel setzen', .05); }
  const marbleTop = physMat({ map: marbleTex('#1d1d1f', '#c9c2b6'), roughness: .1, clearcoat: 1 });
  S(3.4, .42, 1.8, marbleTop, -14, .21, 7.4); box(3.5, .03, 1.9, gold, -14, .43, 7.4, r.g);
  for (const [bx, bz, it] of [[-14.8, 7.2, '#e9d9a6'], [-13.4, 7.6, '#b5651d']]) cyl(.12, .1, .24, physMat({ color: it, transmission: .5, roughness: .1 }), bx, .55, bz, r.g, 12);
  // fireplace on the north wall of the living room
  S(6, 1.1, 1.2, mat('#2a2a2c', { roughness: .35 }), -14, .55, -D / 2 + 1.5 + 12); // hearth (as a wall-block in the middle of the room: x=-14, z=-4.5)
  box(6, 2.6, .5, marbleTop, -14, 2.4, -D / 2 + 1.25 + 12, r.g); const fireG = new THREE.Group(); fireG.position.set(-14, 1.15, -D / 2 + 1.5 + 12); r.g.add(fireG);
  for (let k = 0; k < 9; k++) { const f = new THREE.Mesh(new THREE.ConeGeometry(.16 + (k % 3) * .04, .7, 8), new THREE.MeshBasicMaterial({ color: k % 2 ? '#ffb347' : '#ff5a1a', transparent: true, opacity: .85, toneMapped: false })); f.position.set(-2.2 + k * .55, .3, .3); fireG.add(f); ownFx.flames.push(f); }
  box(5.2, .06, .2, new THREE.MeshStandardMaterial({ color: '#ff8a3a', emissive: '#ff6a1a', emissiveIntensity: 2.5 }), -14, 1.12, -D / 2 + 1.8 + 12, r.g);
  // floor lamp + plants
  cyl(.03, .03, 2.2, gold, -19.5, 1.1, 2.4, r.g, 8); { const sh = new THREE.Mesh(new THREE.CylinderGeometry(.35, .45, .5, 24, 1, true), new THREE.MeshStandardMaterial({ color: '#fff3d6', emissive: '#ffd9a0', emissiveIntensity: 1.2, side: THREE.DoubleSide })); sh.position.set(-19.5, 2.35, 2.4); r.g.add(sh); }
  const plant = (x, z, s = 1) => { cyl(.42 * s, .32 * s, .8 * s, dark, x, .4 * s, z, r.g, 16); for (let k = 0; k < 7; k++) { const lf = new THREE.Mesh(new THREE.SphereGeometry(.5 * s, 10, 8), mat('#2f7a3b', { roughness: .8 })); lf.scale.set(.5, 1.6, .2); lf.position.set(x + Math.cos(k) * .35 * s, 1.5 * s, z + Math.sin(k) * .35 * s); lf.rotation.set(Math.sin(k) * .5, k, Math.cos(k) * .5); r.g.add(lf); } const wp = at(r, x, z); addBoxC('own', wp.x, wp.z, .45 * s, .45 * s); };
  plant(-23.5, 16.5, 1.4); plant(-23.5, -16.5, 1.4); plant(23.5, 16.5, 1.3); plant(-2.5, -16.5, 1.2);
  // ---- dining table (front left) — eat with an animation
  { const tx = -10, tz = 14.6; S(5.6, .08, 1.8, physMat({ map: marbleTex('#f3f0ea', '#9a948c'), roughness: .1, clearcoat: 1 }), tx, .78, tz, true); for (const s of [-1, 1]) box(.12, .74, 1.4, gold, tx + s * 2.2, .37, tz, r.g);
    for (let k = 0; k < 4; k++) for (const sd of [-1, 1]) { const x = tx - 2.1 + k * 1.4, z = tz + sd * 1.35; const c = new THREE.Group(); c.position.set(x, 0, z); c.rotation.y = sd > 0 ? Math.PI : 0; r.g.add(c);
      box(.5, .06, .5, leather, 0, .48, 0, c); box(.5, .6, .06, leather, 0, .8, -.24, c); for (const a of [-1, 1]) for (const b of [-1, 1]) cyl(.02, .02, .46, gold, a * .2, .23, b * .2, c, 6);
      const wp = at(r, x, z); addSeat('own', wp.x, wp.z + sd * .08, sd > 0 ? Math.PI : 0, 'sit', 'An den Esstisch setzen', .03); }
    for (let k = 0; k < 3; k++) { cyl(.05, .05, .4, gold, tx - 1.4 + k * 1.4, 1, tz, r.g, 8); const fl = new THREE.Mesh(new THREE.SphereGeometry(.035, 8, 6), new THREE.MeshBasicMaterial({ color: '#ffcf6a' })); fl.position.set(tx - 1.4 + k * 1.4, 1.24, tz); r.g.add(fl); }
    interacts.push({ loc: 'own', pos: at(r, tx, tz - 2.2), r: 3.4, label: 'Essen servieren lassen', fn: () => openMenu('Privatkoch', 'Was darf es sein, Chef?', [['Wagyu-Steak mit Trüffel', 0, () => consume('steak', 'Wagyu-Steak', 'fork', 10, 45, 0, 'eat')], ['Hummer-Pasta', 0, () => consume('pasta', 'Hummer-Pasta', 'fork', 10, 40, 0, 'eat')], ['Sushi-Platte', 0, () => consume('sushi', 'Sushi-Platte', 'fork', 8, 30, 0, 'eat')], ['Gold-Burger', 0, () => consume('burger', 'Gold-Burger', 'burger', 12, 40, 0, 'eat')], ['Döner Deluxe', 0, () => consume('doener', 'Döner Deluxe', 'doener', 10, 35, 0, 'eat')]]) }); }
  // ---- minibar (east, front): marble counter, backlit bottle wall, stools, butler
  { const bx = 17, bz = 9; S(1.1, 1.1, 9, physMat({ map: marbleTex('#1d1d1f', '#c9c2b6', [1, 4]), roughness: .15, clearcoat: 1 }), bx, .55, bz); box(1.4, .07, 9.2, gold, bx, 1.13, bz, r.g);
    box(.06, .06, 9, new THREE.MeshStandardMaterial({ color: '#ffd28a', emissive: '#ffb347', emissiveIntensity: 2.5 }), bx - .58, .12, bz, r.g);
    S(.6, 4.2, 10, mat('#141416', { roughness: .3 }), W / 2 - .35, 2.1, bz, false); const glow = new THREE.Mesh(new THREE.PlaneGeometry(9.6, 3.4), new THREE.MeshStandardMaterial({ color: '#ffcf8a', emissive: '#ffb860', emissiveIntensity: 1.4 })); glow.position.set(W / 2 - .66, 2.5, bz); glow.rotation.y = -Math.PI / 2; r.g.add(glow);
    for (let sh = 0; sh < 3; sh++) { box(.5, .04, 9.6, gold, W / 2 - .7, 1.2 + sh * 1.1, bz, r.g); for (let k = 0; k < 14; k++) { const col = pick(['#2d6a4f', '#5a2a12', '#f1d27a', '#9d0208', '#c9e4ff', '#3d2a14', '#e0b23c']); const bot = cyl(.07, .07, .42, physMat({ color: col, roughness: .1, transmission: .35, clearcoat: 1 }), W / 2 - .7, 1.45 + sh * 1.1, bz - 4.5 + k * .69, r.g, 10); cyl(.025, .03, .14, physMat({ color: col, roughness: .1 }), W / 2 - .7, 1.73 + sh * 1.1, bz - 4.5 + k * .69, r.g, 8); void bot; } }
    for (let k = 0; k < 5; k++) { const z = bz - 3.6 + k * 1.8, x = bx - 1.35; cyl(.04, .04, .76, gold, x, .38, z, r.g, 8); cyl(.24, .26, .05, dark, x, .02, z, r.g, 16); cyl(.26, .24, .12, leather, x, .8, z, r.g, 18); const wp = at(r, x, z); addSeat('own', wp.x - .1, wp.z, Math.PI / 2, 'stool', 'An die Bar setzen', .1); }
    npcAt(r, bx + 1.6, bz, -Math.PI / 2, 'idle', '#111');
    interacts.push({ loc: 'own', pos: at(r, bx - 1.6, bz), r: 4.8, label: 'Minibar: Drinks bestellen', fn: () => drinkMenu('Minibar', 'Alles aufs Haus, Chef. Trink verantwortungsvoll – das hier ist nur ein Spiel.', ['champ', 'sekt', 'whisky', 'mojito', 'sunrise', 'beer', 'cola', 'water', 'virgin']) }); }
  // ---- XXL aquarium (north-west wall): 20 m long, fish swim, bubbles, sway
  { const ax = -13, az = -D / 2 + 1.6, AW = 20, AH = 4.6, AD = 2.2; const ag = new THREE.Group(); ag.position.set(ax, 0, az); r.g.add(ag);
    box(AW + .6, .9, AD + .6, dark, 0, .45, 0, ag); box(AW + .6, .4, AD + .6, dark, 0, AH + 1.1, 0, ag);
    const water = new THREE.Mesh(new THREE.BoxGeometry(AW, AH, AD), physMat({ color: '#2aa7d6', roughness: .05, transmission: .55, thickness: 2, transparent: true, opacity: .42, emissive: '#06415e', emissiveIntensity: .6, depthWrite: false })); water.position.y = .9 + AH / 2; water.renderOrder = 2; ag.add(water);
    const back = new THREE.Mesh(new THREE.PlaneGeometry(AW, AH), new THREE.MeshBasicMaterial({ map: canvasTex(1024, 256, (g2, w, h) => { const gr = g2.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#1e8fc4'); gr.addColorStop(1, '#063a5a'); g2.fillStyle = gr; g2.fillRect(0, 0, w, h); g2.fillStyle = 'rgba(255,255,255,.07)'; for (let k = 0; k < 20; k++) { g2.beginPath(); g2.moveTo(k * 60, 0); g2.lineTo(k * 60 + 40, 0); g2.lineTo(k * 60 + 120, h); g2.lineTo(k * 60 + 90, h); g2.fill(); } }), toneMapped: false })); back.position.set(0, .9 + AH / 2, -AD / 2 + .02); ag.add(back);
    const sand = new THREE.Mesh(new THREE.BoxGeometry(AW, .3, AD), mat('#e8d6a8', { roughness: 1 })); sand.position.y = 1.05; ag.add(sand);
    const rr = hashRng('reef'); const coralCols = ['#ff5f7e', '#ffb347', '#b66bff', '#5ef2c9', '#ff7a45', '#f9f871'];
    for (let k = 0; k < 26; k++) { const c = new THREE.Mesh(k % 3 ? new THREE.ConeGeometry(.12 + rr() * .2, .5 + rr() * 1.2, 7) : new THREE.IcosahedronGeometry(.25 + rr() * .35, 0), new THREE.MeshStandardMaterial({ color: pick(coralCols), roughness: .7, emissive: pick(coralCols), emissiveIntensity: .25 })); c.position.set(-AW / 2 + .5 + rr() * (AW - 1), 1.3 + (k % 3 ? .3 : .1), -AD / 2 + .3 + rr() * (AD - .6)); c.rotation.z = (rr() - .5) * .5; ag.add(c); }
    for (let k = 0; k < 8; k++) { const rk = new THREE.Mesh(new THREE.DodecahedronGeometry(.4 + rr() * .5, 0), mat('#5b5f66', { roughness: 1, flatShading: true })); rk.position.set(-AW / 2 + 1 + rr() * (AW - 2), 1.3, -AD / 2 + .5 + rr() * .6); rk.scale.y = .6; ag.add(rk); }
    const weeds = []; for (let k = 0; k < 18; k++) { const wd = new THREE.Mesh(new THREE.PlaneGeometry(.18, 1.6 + rr() * 1.4, 1, 6), new THREE.MeshStandardMaterial({ color: '#2f9e57', side: THREE.DoubleSide, roughness: .8, emissive: '#0c3a1c', emissiveIntensity: .4 })); wd.geometry.translate(0, (wd.geometry.parameters.height) / 2, 0); wd.position.set(-AW / 2 + .5 + rr() * (AW - 1), 1.2, -AD / 2 + .25 + rr() * (AD - .5)); ag.add(wd); weeds.push(wd); }
    // fish: instanced, each with its own lane and speed
    const fg = new THREE.ConeGeometry(.1, .38, 8); fg.rotateZ(-Math.PI / 2); const tailG = new THREE.ConeGeometry(.09, .16, 3); tailG.rotateZ(Math.PI / 2); tailG.translate(-.26, 0, 0);
    const fishG = mergeGeometries([fg.toNonIndexed(), tailG.toNonIndexed()]); const NF = 46;
    const fish = new THREE.InstancedMesh(fishG, new THREE.MeshStandardMaterial({ roughness: .4, metalness: .2, emissive: '#ffffff', emissiveIntensity: .12 }), NF); fish.frustumCulled = false; ag.add(fish);
    const fd = []; const fcols = ['#ff8c1a', '#ffd23f', '#19e3c6', '#ff3d8b', '#4d79ff', '#ffffff', '#b66bff'];
    for (let k = 0; k < NF; k++) { fd.push({ y: 1.6 + rr() * (AH - 1.4), z: -AD / 2 + .3 + rr() * (AD - .6), sp: .5 + rr() * 1.2, ph: rr() * 100, s: k < 2 ? 3.2 : .7 + rr() * .8 }); fish.setColorAt(k, new THREE.Color(k < 2 ? '#7c8a96' : pick(fcols))); }
    const bub = new THREE.InstancedMesh(new THREE.SphereGeometry(.04, 6, 4), new THREE.MeshBasicMaterial({ color: '#dff6ff', transparent: true, opacity: .6 }), 60); bub.frustumCulled = false; ag.add(bub); const bd = []; for (let k = 0; k < 60; k++) bd.push({ x: -AW / 2 + 1 + (k % 6) * (AW - 2) / 5 + rr() * .3, y: 1.3 + rr() * AH, z: -AD / 2 + .4 + rr() * .3 });
    ownFx.aq = { fish, fd, bub, bd, weeds, AW, AH, feed: 0 };
    const wp = at(r, ax, az); addBoxC('own', wp.x, wp.z, AW / 2 + .3, AD / 2 + .4);
    const am = new THREE.MeshStandardMaterial({ map: signTex('IRON REEF', 'XXL-Aquarium · 46 Fische', '#0a0a0e', '#5ef2ff', true), emissive: '#fff', emissiveIntensity: .6 }); am.emissiveMap = am.map; const as = new THREE.Mesh(new THREE.PlaneGeometry(3.2, .8), am); as.position.set(ax, .55, az + AD / 2 + .32); r.g.add(as);
    interacts.push({ loc: 'own', pos: at(r, ax, az + 2.4), r: 4, label: 'Fische füttern', fn: () => { ownFx.aq.feed = 8; stats.fun = Math.min(100, stats.fun + 6); toast('🐟 Die Fische kommen zum Futter! Spaß +6', '#5ef2ff'); } }); }
  // ---- XXL cinema (north-east): partition walls, 16 m screen, 3 rows of recliners
  { const wallM = new THREE.MeshStandardMaterial({ color: '#1a1420', roughness: .9 });
    S(.4, H, 16, wallM, 2.2, H / 2, -10); S(19, H, .4, wallM, 15.5, H / 2, 2); // walls; opening at x 2.4..6, z -2..2
    const carpet = new THREE.Mesh(new THREE.PlaneGeometry(22.5, 19.5), mat('#3a1022', { roughness: 1 })); carpet.rotation.x = -Math.PI / 2; carpet.position.set(13.7, .013, -8.2); r.g.add(carpet);
    for (const sd of [-1, 1]) for (let k = 0; k < 5; k++) { const z = -15 + k * 3.4; box(.08, .08, .08, new THREE.MeshBasicMaterial({ color: '#ffd28a' }), sd < 0 ? 2.45 : W / 2 - .1, .3, z, r.g); }
    const c = document.createElement('canvas'); c.width = 960; c.height = 400; const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
    box(16.6, 6, .3, dark, 13.8, 3.6, -D / 2 + .2, r.g);
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(16, 5.6), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false })); scr.position.set(13.8, 3.6, -D / 2 + .4); r.g.add(scr);
    for (const sd of [-1, 1]) { const cu = box(1.2, H - .4, .3, physMat({ color: '#7a0f24', roughness: .9, sheen: 1, sheenColor: new THREE.Color('#ff6a8a') }), 13.8 + sd * 8.8, H / 2, -D / 2 + .5, r.g); void cu; }
    ownFx.cinema = { c, tex, film: 0, t0: 0, on: false, last: 0 };
    for (let row = 0; row < 3; row++) for (let k = 0; k < 5; k++) { const x = 8 + k * 2.9, z = -8.5 + row * 3.2, y0 = row * .35; if (row) box(16, y0, 3.2, mat('#2a0d1a', { roughness: 1 }), 13.8, y0 / 2, z, r.g);
      const rc = new THREE.Group(); rc.position.set(x, y0, z); r.g.add(rc); box(1.1, .5, 1.2, velvet, 0, .3, 0, rc); box(1.1, 1, .3, velvet, 0, .9, .5, rc); for (const s of [-1, 1]) box(.18, .6, 1.2, dark, s * .64, .4, 0, rc); cyl(.06, .05, .12, gold, .64, .76, -.4, rc, 8);
      const wp = at(r, x, z); addSeat('own', wp.x, wp.z + .25, Math.PI, 'lounge', 'In den Kinosessel setzen', .2 + y0); addBoxC('own', wp.x, wp.z + .15, .55, .5); }
    // popcorn machine
    { const px = 5, pz = -15; box(1, 1, .8, mat('#b3121b', { roughness: .5 }), px, .5, pz, r.g); const gl = box(1, 1, .8, physMat({ color: '#fff', transmission: .8, roughness: .05, transparent: true, opacity: .4 }), px, 1.5, pz, r.g); void gl; box(.9, .45, .7, mat('#ffe08a', { roughness: 1, emissive: '#ffcf4a', emissiveIntensity: .3 }), px, 1.25, pz, r.g); box(1.05, .2, .85, mat('#b3121b'), px, 2.1, pz, r.g); const wp = at(r, px, pz); addBoxC('own', wp.x, wp.z, .6, .5);
      interacts.push({ loc: 'own', pos: at(r, px, pz + 1.3), r: 1.6, label: 'Popcorn nehmen', fn: () => consume('pop', 'Popcorn', 'burger', 6, 12, 0, 'eat') }); }
    interacts.push({ loc: 'own', pos: at(r, 13.8, -12), r: 6, label: 'Film wählen (Kino)', fn: () => openMenu('Iron Kino', 'Kurzfilme in Endlosschleife. Setz dich in einen Sessel!', FILMS.map((f, k) => [f.name + ' · ' + f.len, 0, () => startFilm(k)]).concat([['Kino aus', 0, () => { ownFx.cinema.on = false; drawCinema(0); }]])) }); }
  // ---- owner control: open the island for guests
  { const tx = 3.6, tz = 15.5; box(.7, 1.2, .5, dark, tx, .6, tz, r.g); const sm = new THREE.Mesh(new THREE.PlaneGeometry(.6, .4), new THREE.MeshBasicMaterial({ map: signTex('GÄSTE', 'Insel öffnen', '#0a0a0e', '#7dffb0', true), toneMapped: false })); sm.position.set(tx, 1.25, tz - .26); sm.rotation.set(-.5, Math.PI, 0); r.g.add(sm);
    interacts.push({ loc: 'own', pos: at(r, tx, tz - 1.2), r: 1.6, label: 'Insel für Gäste öffnen/schließen (Owner)', fn: () => { if (!isChef()) return toast('Nur der Owner kann das.', '#ffb347'); net.state.ownOpen = !net.state.ownOpen; broadcastState?.(); toast(net.state.ownOpen ? '🏝️ Privatinsel ist jetzt offen für Gäste.' : '🔒 Privatinsel ist wieder privat.', '#7dffb0'); } }); }
  // art on the walls
  for (const [x, z, ry, seed] of [[23.8, -1, -Math.PI / 2, 'a'], [-3, D / 2 - .3, Math.PI, 'b'], [6, D / 2 - .3, Math.PI, 'c']]) { const t = canvasTex(256, 320, (g2, w, h) => { const rr2 = hashRng('art' + seed); g2.fillStyle = '#f4efe6'; g2.fillRect(0, 0, w, h); for (let k = 0; k < 9; k++) { g2.fillStyle = pick(['#e63946', '#1d3557', '#f1c84b', '#2a9d8f', '#111', '#ff7a45']); g2.globalAlpha = .85; const s = 30 + rr2() * 110; if (k % 2) { g2.beginPath(); g2.arc(rr2() * w, rr2() * h, s / 2, 0, 7); g2.fill(); } else g2.fillRect(rr2() * w - 20, rr2() * h - 20, s, s * .6); } g2.globalAlpha = 1; });
    const fr = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 2.8), new THREE.MeshStandardMaterial({ map: t, roughness: .8 })); fr.position.set(x, 3.4, z); fr.rotation.y = ry; r.g.add(fr); }
  drawCinema(0);
}
// ---------- cinema films: short procedural films (canvas), looped
const FILMS = [
  { name: 'Neon Nights', len: '25 Min', kind: 'city', lines: ['Neon City, 3 Uhr nachts. Die Stadt schläft nie.', 'Taxifahrerin Mira findet eine vergessene Tasche.', 'Darin: ein Schlüssel und eine alte Karte.', '„Wem gehört das hier?“, fragt sie den Fahrgast.', 'Die Spur führt zum Hafen.', 'Jemand folgt ihr – mit ausgeschalteten Scheinwerfern.', 'Auf dem Dach des Neon-Towers fällt die Entscheidung.', 'Der Schlüssel öffnet… das alte Kino.', 'Dort wartet die Wahrheit über ihren Vater.', 'Die Sonne geht auf. Mira lächelt.'] },
  { name: 'Ozean der Stille', len: '24 Min', kind: 'ocean', lines: ['Tief unter der Bucht beginnt eine andere Welt.', 'Ein junger Wal hat seine Familie verloren.', 'Die Fische zeigen ihm den Weg durch das Riff.', 'Doch ein Sturm zieht über das Meer.', 'Im Schutz der Felsen wartet er ab.', '„Hörst du das?“ – ein fernes Lied.', 'Er folgt dem Gesang durch das dunkle Wasser.', 'Ein Schiffswrack versperrt den Weg.', 'Zusammen mit den Delfinen schafft er es.', 'Endlich: die Familie ist wieder vereint.'] },
  { name: 'Sternenfahrt 3000', len: '26 Min', kind: 'space', lines: ['Jahr 3000. Das Schiff „Iron Star“ startet.', 'Ziel: der rote Ringplanet am Rand der Galaxie.', 'Kapitänin Vega prüft die Instrumente.', 'Ein Meteoritenschauer! Schilde hoch!', 'Der Antrieb fällt aus. Stille an Bord.', 'Bordtechniker Juno kriecht in den Reaktor.', '„Noch zehn Sekunden… fünf… jetzt!“', 'Der Antrieb springt wieder an.', 'Der Planet ist zum Greifen nah.', 'Landung geglückt. Ein neues Kapitel beginnt.'] },
  { name: 'Die Drift-Legende', len: '23 Min', kind: 'race', lines: ['Das große Rennen der Küstenstraße.', 'Kai fährt ein altes rotes Coupé.', 'Seine Gegner lachen über die Rostlaube.', 'Start! Die Reifen qualmen.', 'Erste Kurve – Kai driftet nach vorn.', 'Ein Motor kocht. Boxenstopp!', 'Seine Schwester repariert den Kühler.', 'Letzte Runde. Kopf an Kopf.', 'Der perfekte Drift durch die Haarnadel.', 'Zieleinfahrt! Die Legende ist geboren.'] },
  { name: 'Lichter im Zauberwald', len: '25 Min', kind: 'wald', lines: ['Tief im Wald leuchten die Pilze.', 'Die kleine Lumi kann noch nicht leuchten.', 'Der alte Geisterbaum gibt ihr einen Rat.', '„Licht kommt von innen“, flüstert er.', 'Lumi wagt sich über den Wasserfall.', 'Ein Gewitter löscht alle Lichter im Wald.', 'Nur ein winziges Glühen bleibt übrig.', 'Es ist Lumi – sie leuchtet!', 'Sie bringt das Licht zurück in den Wald.', 'Der Zauberwald strahlt heller als je zuvor.'] },
  { name: 'Der Coup von Neon Bay', len: '25 Min', kind: 'heist', lines: ['Der berühmteste Juwel der Stadt: der „Neon-Stern“.', 'Eine Bande plant den Diebstahl.', 'Kommissarin Brandt ahnt etwas.', 'Mitternacht. Der Alarm schweigt.', 'Der Stern ist weg!', 'Verfolgungsjagd durch die Innenstadt.', 'Blaulicht in jeder Straße.', 'Die Bande versteckt sich im Hafen.', 'Brandt stellt ihnen eine Falle.', 'Festnahme! Der Stern ist zurück im Museum.'] },
];
function startFilm(k) { const C = ownFx.cinema; C.film = k; C.t0 = performance.now() / 1000; C.on = true; toast(`🎬 Jetzt läuft: ${FILMS[k].name}`, '#ffd28a'); }
function drawCinema(t) {
  const C = ownFx.cinema; if (!C) return; const g = C.c.getContext('2d'), w = C.c.width, h = C.c.height;
  if (!C.on) { g.fillStyle = '#08070c'; g.fillRect(0, 0, w, h); g.textAlign = 'center'; g.fillStyle = '#ffd28a'; g.font = '64px "Russo One", Impact'; g.fillText('IRON KINO', w / 2, h / 2 - 10); g.font = '600 28px "Barlow Semi Condensed"'; g.fillStyle = '#b9a8c8'; g.fillText('Film wählen: E vor der Leinwand', w / 2, h / 2 + 40); C.tex.needsUpdate = true; return; }
  const f = FILMS[C.film], tt = (t - C.t0) % 1500;
  drawFilm(g, w, h, f, tt);
  C.tex.needsUpdate = true;
}
function drawFilm(g, w, h, f, tt) {
  if (f.kind === 'city') { const sky = g.createLinearGradient(0, 0, 0, h); sky.addColorStop(0, '#0a0620'); sky.addColorStop(1, '#3b1d5c'); g.fillStyle = sky; g.fillRect(0, 0, w, h);
    for (let L = 0; L < 3; L++) { const sp = (L + 1) * 40, base = [h * .9, h * .8, h * .7][L]; for (let k = 0; k < 16; k++) { const bw = 70 + (k * 37 % 60), x = ((k * 97 - tt * sp) % (w + 200) + w + 200) % (w + 200) - 100, bh = 100 + (k * 53 % 180) * (1 - L * .25); g.fillStyle = ['#07060f', '#120f2a', '#1d1840'][L]; g.fillRect(x, base - bh, bw, bh + 200); for (let wy = base - bh + 10; wy < h; wy += 16) for (let wx = x + 6; wx < x + bw - 6; wx += 12) if ((wx * 7 + wy * 3 + k) % 5 < 2) { g.fillStyle = ['#ffd88a', '#9fd8ff', '#ff9ecb'][(wx + wy) % 3]; g.fillRect(wx, wy, 5, 7); } } }
    g.fillStyle = '#ff3d8b'; for (let k = 0; k < 6; k++) { const x = (tt * 300 + k * 180) % (w + 100) - 50; g.fillRect(x, h - 22, 30, 4); } }
  else if (f.kind === 'ocean') { const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#0d5c8a'); gr.addColorStop(1, '#021a2e'); g.fillStyle = gr; g.fillRect(0, 0, w, h);
    g.fillStyle = 'rgba(255,255,255,.08)'; for (let k = 0; k < 12; k++) { g.beginPath(); const x = k * 90 + Math.sin(tt * .3 + k) * 40; g.moveTo(x, 0); g.lineTo(x + 50, 0); g.lineTo(x + 150, h); g.lineTo(x + 100, h); g.fill(); }
    for (let k = 0; k < 14; k++) { const x = ((k * 140 + tt * (30 + k * 6)) % (w + 120)) - 60, y = 80 + (k * 67 % 260) + Math.sin(tt * 1.5 + k) * 12; g.fillStyle = ['#ff8c1a', '#ffd23f', '#19e3c6', '#ff3d8b'][k % 4]; g.beginPath(); g.ellipse(x, y, 22, 9, 0, 0, 7); g.fill(); g.beginPath(); g.moveTo(x - 20, y); g.lineTo(x - 34, y - 9); g.lineTo(x - 34, y + 9); g.fill(); }
    const wx = ((tt * 25) % (w + 500)) - 250; g.fillStyle = '#5d7a8c'; g.beginPath(); g.ellipse(wx, 120, 140, 34, 0, 0, 7); g.fill(); g.beginPath(); g.moveTo(wx - 130, 120); g.lineTo(wx - 200, 80); g.lineTo(wx - 190, 160); g.fill(); }
  else if (f.kind === 'space') { g.fillStyle = '#02010a'; g.fillRect(0, 0, w, h); for (let k = 0; k < 160; k++) { const a = k * 2.399, rr = ((k * 13 + tt * 60) % 600), x = w / 2 + Math.cos(a) * rr * 1.6, y = h / 2 + Math.sin(a) * rr * .8; g.fillStyle = '#fff'; const s = rr / 260; g.fillRect(x, y, s + .5, s + .5); }
    const px = w / 2 + Math.sin(tt * .2) * 200; const pg = g.createRadialGradient(px - 20, 150, 10, px, 170, 90); pg.addColorStop(0, '#ffcf8a'); pg.addColorStop(1, '#b0431a'); g.fillStyle = pg; g.beginPath(); g.arc(px, 170, 80, 0, 7); g.fill(); g.strokeStyle = 'rgba(255,220,180,.6)'; g.lineWidth = 6; g.beginPath(); g.ellipse(px, 170, 140, 26, -.2, 0, 7); g.stroke();
    g.fillStyle = '#dfe6ee'; const sx = w * .3 + Math.sin(tt) * 20, sy = h * .7 + Math.cos(tt * .8) * 10; g.beginPath(); g.moveTo(sx + 60, sy); g.lineTo(sx - 30, sy - 22); g.lineTo(sx - 30, sy + 22); g.fill(); g.fillStyle = '#19e3ff'; g.fillRect(sx - 44, sy - 6, 14, 12); }
  else if (f.kind === 'wald') { const sky = g.createLinearGradient(0, 0, 0, h); sky.addColorStop(0, '#04121a'); sky.addColorStop(1, '#0d3b3a'); g.fillStyle = sky; g.fillRect(0, 0, w, h);
    for (let L = 0; L < 3; L++) for (let k = 0; k < 9; k++) { const x = ((k * 131 + L * 57 - tt * (8 + L * 14)) % (w + 160) + w + 160) % (w + 160) - 80, th = 160 + (k * 41 % 120) + L * 60; g.fillStyle = ['#062421', '#083330', '#0a4440'][L]; g.fillRect(x - 8 - L * 3, h - th, 16 + L * 6, th); g.beginPath(); g.arc(x, h - th, 50 + L * 18, 0, 7); g.fill(); }
    for (let k = 0; k < 40; k++) { const x = (k * 97 + Math.sin(tt * .7 + k) * 30) % w, y = h * .3 + (k * 53 % (h * .6)) + Math.cos(tt + k) * 14, a = .4 + .6 * Math.abs(Math.sin(tt * 2 + k)); g.fillStyle = `rgba(${k % 2 ? '120,255,220' : '200,140,255'},${a})`; g.beginPath(); g.arc(x, y, 3 + (k % 3), 0, 7); g.fill(); }
    const lx = w * .5 + Math.sin(tt * .4) * w * .3, ly = h * .55 + Math.sin(tt * 1.3) * 30; const lg = g.createRadialGradient(lx, ly, 2, lx, ly, 40); lg.addColorStop(0, 'rgba(180,255,240,1)'); lg.addColorStop(1, 'rgba(60,200,200,0)'); g.fillStyle = lg; g.beginPath(); g.arc(lx, ly, 40, 0, 7); g.fill(); }
  else if (f.kind === 'heist') { g.fillStyle = '#05060c'; g.fillRect(0, 0, w, h); const gx = (tt * 220) % 120;
    g.fillStyle = '#0d1222'; for (let k = 0; k < 10; k++) { const x = ((k * 140 - tt * 60) % (w + 140) + w + 140) % (w + 140) - 70; g.fillRect(x, h * .25, 90, h * .5); }
    g.fillStyle = '#1a1d26'; g.fillRect(0, h * .72, w, h * .28); g.fillStyle = '#ffd23f'; for (let x = -gx; x < w; x += 120) g.fillRect(x, h * .84, 60, 5);
    const cx = w * .55 + Math.sin(tt * .9) * 60; g.fillStyle = '#e8e8ea'; g.fillRect(cx - 70, h * .66, 140, 36); g.fillStyle = '#111'; g.fillRect(cx - 50, h * .6, 100, 22); g.fillStyle = '#ffeecc'; g.fillRect(cx + 62, h * .68, 10, 8);
    const px = cx - 260 + Math.sin(tt * 1.4) * 40; g.fillStyle = '#16213e'; g.fillRect(px - 70, h * .66, 140, 36); g.fillStyle = '#fff'; g.fillRect(px - 50, h * .6, 100, 22); const bl = Math.floor(tt * 6) % 2; g.fillStyle = bl ? '#ff2a2a' : '#2a6bff'; g.fillRect(px - 20, h * .57, 18, 8); g.fillStyle = bl ? '#2a6bff' : '#ff2a2a'; g.fillRect(px + 2, h * .57, 18, 8);
    g.fillStyle = `rgba(${bl ? '255,40,40' : '40,100,255'},.08)`; g.fillRect(0, 0, w, h); }
  else { g.fillStyle = '#1b1d22'; g.fillRect(0, 0, w, h); g.fillStyle = '#2f3238'; g.beginPath(); g.moveTo(w * .42, h * .35); g.lineTo(w * .58, h * .35); g.lineTo(w, h); g.lineTo(0, h); g.fill();
    g.fillStyle = '#ffd23f'; for (let k = 0; k < 8; k++) { const u = ((k / 8 + tt * .9) % 1), y = h * .35 + u * u * h * .65, ww = 4 + u * 24; g.fillRect(w / 2 - ww / 2, y, ww, 10 + u * 50); }
    const cx = w / 2 + Math.sin(tt * 1.3) * 120; g.fillStyle = '#b3121b'; g.fillRect(cx - 80, h - 140, 160, 70); g.fillStyle = '#111'; g.fillRect(cx - 70, h - 165, 140, 30); g.fillStyle = 'rgba(230,230,230,.35)'; for (let k = 0; k < 10; k++) { g.beginPath(); g.arc(cx - 90 - k * 14, h - 70 + Math.sin(tt * 9 + k) * 6, 12 + k * 3, 0, 7); g.fill(); } }
  // letterbox, title + running time (each film loops 25 minutes)
  g.fillStyle = '#000'; g.fillRect(0, 0, w, 26); g.fillRect(0, h - 26, w, 26);
  const m = Math.floor(tt / 60) % 25, s = Math.floor(tt % 60); g.fillStyle = 'rgba(255,255,255,.75)'; g.font = '600 18px "Barlow Semi Condensed"'; g.textAlign = 'left'; g.fillText(`${f.name}  ·  ${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')} / 25:00`, 14, h - 8);
  if (tt < 5) { g.globalAlpha = Math.min(1, (5 - tt) / 2); g.textAlign = 'center'; g.fillStyle = '#fff'; g.font = '72px "Russo One", Impact'; g.fillText(f.name.toUpperCase(), w / 2, h / 2); g.globalAlpha = 1; }
  // story subtitles: 10 chapters à 2:30, caption shown for the first 14 s of each chapter
  if (f.lines) { const ch = Math.min(f.lines.length - 1, Math.floor(tt / 150)), ct = tt - ch * 150; g.textAlign = 'right'; g.fillStyle = 'rgba(255,210,138,.8)'; g.font = '600 16px "Barlow Semi Condensed"'; g.fillText(`Kapitel ${ch + 1}/${f.lines.length}`, w - 14, h - 8);
    if (ct > 5 && ct < 19) { g.globalAlpha = Math.min(1, (ct - 5), 19 - ct); g.textAlign = 'center'; g.font = '600 24px "Barlow Semi Condensed"'; const tw = g.measureText(f.lines[ch]).width; g.fillStyle = 'rgba(0,0,0,.55)'; g.fillRect(w / 2 - tw / 2 - 14, h - 76, tw + 28, 36); g.fillStyle = '#fff'; g.fillText(f.lines[ch], w / 2, h - 50); g.globalAlpha = 1; } }
  if (tt > 1488) { g.fillStyle = `rgba(0,0,0,${Math.min(1, (tt - 1488) / 6)})`; g.fillRect(0, 0, w, h); g.textAlign = 'center'; g.fillStyle = '#ffd28a'; g.font = '48px "Russo One", Impact'; g.fillText('ENDE', w / 2, h / 2); }
}
const _fm = new THREE.Matrix4(), _fq = new THREE.Quaternion(), _fs = new V3(), _fp = new V3(), _fe = new THREE.Euler();
function updateOwner(dt) {
  const t = performance.now() / 1000, here = player.loc === 'own', out = player.loc === 'out' && inOwn(player.pos.x, player.pos.z, 120);
  for (const f of ownFx.flames) { f.scale.y = .8 + Math.sin(t * 13 + f.id) * .25 + Math.random() * .15; f.material.opacity = .7 + Math.random() * .25; }
  if (out && ownFx.rotor) ownFx.rotor.rotation.y += dt * .6;
  if ((here || !ownFx.aq?.init) && ownFx.aq) { const A = ownFx.aq; A.init = true; A.feed = Math.max(0, A.feed - dt);
    A.fd.forEach((f, k) => { const u = t * f.sp * .12 + f.ph, x = Math.sin(u) * (A.AW / 2 - 1), dir = Math.cos(u) > 0 ? 1 : -1, y = A.feed > 0 ? lerp(f.y, .9 + A.AH - .5, .7) + Math.sin(t * 4 + k) * .1 : f.y + Math.sin(t * .8 + k) * .25;
      _fp.set(x, y, f.z + Math.sin(t * .5 + k) * .2); _fq.setFromEuler(_fe.set(0, dir > 0 ? 0 : Math.PI, Math.sin(t * 9 + k) * .12)); _fs.setScalar(f.s); A.fish.setMatrixAt(k, _fm.compose(_fp, _fq, _fs)); });
    A.fish.instanceMatrix.needsUpdate = true;
    A.bd.forEach((b, k) => { b.y += dt * (.6 + (k % 5) * .15); if (b.y > .9 + A.AH) b.y = 1.3; _fp.set(b.x + Math.sin(t * 3 + k) * .05, b.y, b.z); _fs.setScalar(.6 + (k % 4) * .3); A.bub.setMatrixAt(k, _fm.compose(_fp, _fq.identity(), _fs)); }); A.bub.instanceMatrix.needsUpdate = true;
    A.weeds.forEach((wd, k) => { wd.rotation.z = Math.sin(t * 1.2 + k) * .18; wd.rotation.x = Math.cos(t + k) * .08; }); }
  const C = ownFx.cinema; if (here && C && C.on && performance.now() - C.last > 66) { C.last = performance.now(); drawCinema(t); }
  if (out && ownFx.pool) ownFx.pool.material.normalMap.offset.set(t * .01, t * .008);
  // privacy: nobody but the owner (or invited guests) gets onto the island or into the water around it
  if (player.loc === 'out' && !ownAccess() && inOwn(player.pos.x, player.pos.z, 14)) {
    const p = player.mode === 'car' ? cars[playerCarIdx].pos : player.pos; const dx = p.x - OWNC.x, dz = p.z - OWNC.z, ex = OWN.x1 - OWNC.x + 15, ez = OWN.z1 - OWNC.z + 15;
    if (Math.abs(dx) / ex > Math.abs(dz) / ez) p.x = OWNC.x + Math.sign(dx) * ex; else p.z = OWNC.z + Math.sign(dz) * ez;
    if (t - (ownFx.warn || 0) > 4) { ownFx.warn = t; toast('🔒 Privatinsel des Owners. Zutritt nur mit Einladung.', '#ff3d8b'); } }
}

// ---------------------------------------------------------------- SPA ISLAND "Neon Lagune": open for everyone, 50 € entry, 10:00–03:00 (game time)
// big pool with 3 slides, whirlpools, kiddie pool, Finnish sauna, bio sauna, steam bath, beach + beach bar. footbridge from the fun park island.
const WALKWAYS = [{ x0: 940, x1: 948, z0: 146, z1: 394 }, { x0: 940, x1: 1102, z0: 386, z1: 394 }];
const onWalkway = (x, z) => WALKWAYS.some(w => x >= w.x0 && x <= w.x1 && z >= w.z0 && z <= w.z1);
const POOLS = []; // { x0, x1, z0, z1, surf, deep, round:{x,z,r} }
function poolAt(x, z) { for (const p of POOLS) { if (p.round) { const dx = x - p.round.x, dz = z - p.round.z; if (dx * dx + dz * dz < p.round.r * p.round.r) return p; } else if (x > p.x0 && x < p.x1 && z > p.z0 && z < p.z1) return p; } return null; }
const spa = { pass: false, warn: 0, steam: [], gate: new V3(1093, 0, 390) };
const gameHour = () => gameTod() * 24;
const spaOpen = () => { const h = gameHour(); return h >= 10 || h < 3; };
const spaFree = () => net.admin || isVip();
function spaPay() {
  if (!spaOpen()) return toast('🌙 Die Neon Lagune hat zu. Öffnungszeiten: 10:00 – 03:00 Uhr.', '#ffb347');
  if (spa.pass) return toast('Du hast schon ein Ticket. Viel Spaß!', '#19e3c6');
  if (!spaFree() && !pay(50)) return;
  spa.pass = true; toast(spaFree() ? '🎟️ Freier Eintritt (VIP/Chef). Willkommen in der Neon Lagune!' : '🎟️ Ticket für 50 € gekauft. Willkommen in der Neon Lagune!', '#19e3c6'); updateHUD();
}
function tileTex(a = '#e9f4f7', b = '#cfe6ee', rep = [4, 4], mosaic = false) {
  return canvasTex(256, 256, (g, w, h) => { const n = mosaic ? 16 : 8, s = w / n; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { g.fillStyle = mosaic ? (Math.random() < .3 ? b : a) : a; g.fillRect(x * s, y * s, s, s); } g.strokeStyle = 'rgba(120,140,150,.45)'; g.lineWidth = mosaic ? 1.2 : 2; for (let k = 0; k <= n; k++) { g.beginPath(); g.moveTo(k * s, 0); g.lineTo(k * s, h); g.moveTo(0, k * s); g.lineTo(w, k * s); g.stroke(); } }, rep);
}
let poolWaterM = null;
function poolWater() { return poolWaterM ||= physMat({ color: '#0f8fb5', roughness: .05, normalMap: waterN, normalScale: new THREE.Vector2(.3, .3), clearcoat: .6, emissive: '#06506a', emissiveIntensity: .3, transparent: true, opacity: .9, envMapIntensity: .7 }); }
function holePlane(x0, x1, z0, z1, holes, m, y, parent) { // ground plane (x0..x1, z0..z1) with rectangular holes, uv 0..1
  const sh = new THREE.Shape(); sh.moveTo(x0, -z0); sh.lineTo(x1, -z0); sh.lineTo(x1, -z1); sh.lineTo(x0, -z1); sh.lineTo(x0, -z0);
  for (const h of holes) { if (h.x1 < x0 || h.x0 > x1 || h.z1 < z0 || h.z0 > z1) continue; const p = new THREE.Path(); p.moveTo(h.x0, -h.z0); p.lineTo(h.x0, -h.z1); p.lineTo(h.x1, -h.z1); p.lineTo(h.x1, -h.z0); p.lineTo(h.x0, -h.z0); sh.holes.push(p); }
  const geo = new THREE.ShapeGeometry(sh); const pos = geo.attributes.position, uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, (pos.getX(i) - x0) / (x1 - x0), (-pos.getY(i) - z0) / (z1 - z0));
  const me = new THREE.Mesh(geo, m); me.rotation.x = -Math.PI / 2; me.position.y = y; me.receiveShadow = true; parent.add(me); return me;
}
const SPA_POOL = { x0: 1170, x1: 1240, z0: 320, z1: 372 };
function buildSpaIsland() {
  const g = new THREE.Group(); g.name = 'spaisl'; scene.add(g);
  const iw = SPA.x1 - SPA.x0, idp = SPA.z1 - SPA.z0, cx = SPAC.x, cz = SPAC.z;
  const sandM = mat('#ead7a8', { roughness: 1 });
  box(iw, 8, idp, sandM, cx, -5.82, cz, g); holePlane(SPA.x0, SPA.x1, SPA.z0, SPA.z1, [SPA_POOL], sandM, -.01, g); // sand top with the pool cut out
  const shelf = new THREE.Mesh(new THREE.PlaneGeometry(iw + 50, idp + 50), new THREE.MeshStandardMaterial({ color: '#5fd0c9', roughness: .9, transparent: true, opacity: .5, depthWrite: false })); shelf.rotation.x = -Math.PI / 2; shelf.position.set(cx, WATER_Y + .02, cz); shelf.renderOrder = 1; g.add(shelf);
  // lawn + stone deck in the middle (beach stays on the east side)
  const lawnM = Q.photo ? groundPhoto('leafy_grass', 40, (idp - 30) / 5) : new THREE.MeshStandardMaterial({ map: parkTex.clone(), roughness: 1 }); if (!Q.photo) { lawnM.map.repeat.set(10, 9); lawnM.map.needsUpdate = true; }
  holePlane(SPA.x0 + 10, SPA.x0 + 210, SPA.z0 + 15, SPA.z1 - 15, [SPA_POOL], lawnM, .012, g); regGround(lawnM, snowTex);
  const deckM = new THREE.MeshStandardMaterial({ map: tileTex('#b9ad98', '#a89c86', [30, 22]), roughness: .8 });
  holePlane(1150, 1280, 320, 430, [SPA_POOL], deckM, .02, g);
  // footbridge from the fun park island
  const fbM = new THREE.MeshStandardMaterial({ map: woodTex('#8a6440', [1, 30]), roughness: .8 });
  for (const w of WALKWAYS) { const W = w.x1 - w.x0, D = w.z1 - w.z0, x = (w.x0 + w.x1) / 2, z = (w.z0 + w.z1) / 2; box(W, .5, D, fbM, x, -.2, z, g); for (const s of [-1, 1]) { if (W < D) { box(.1, 1, D, mat('#cfd6dc', { metalness: .8 }), x + s * (W / 2 - .1), .6, z, g); addBox('out', x + s * (W / 2) - .15, x + s * (W / 2) + .15, w.z0, w.z1); } else { box(W, 1, .1, mat('#cfd6dc', { metalness: .8 }), x, .6, z + s * (D / 2 - .1), g); addBox('out', w.x0 + (w.x0 < 945 ? 8 : 0), w.x1, z + s * (D / 2) - .15, z + s * (D / 2) + .15); } }
    for (let k = w.z0; k < w.z1; k += 12) if (W < D) for (const s of [-1, 1]) cyl(.2, .2, 6, mat('#4a3a2a'), x + s * 3.6, -3.4, k, g, 8); }
  // ---- entrance gate with ticket booth + hours sign
  { const gx = SPA.x0 + 4, gz = cz; const white = mat('#f4f1ea', { roughness: .7 }), teal = mat('#19c3c6', { roughness: .4 });
    box(8, 5, 3, white, gx, 2.5, gz - 8.5, g); box(8, 5, 3, white, gx, 2.5, gz + 8.5, g); box(8, .6, 20, teal, gx, 5.3, gz, g); addBoxC('out', gx, gz - 8.5, 4, 1.5); addBoxC('out', gx, gz + 8.5, 4, 1.5);
    const sm = new THREE.MeshStandardMaterial({ map: signTex('NEON LAGUNE', 'Spa · Pools · Saunen · Strand · 50 €', '#073b4c', '#19e3c6', true), emissive: '#fff', emissiveIntensity: .6 }); sm.emissiveMap = sm.map;
    const sg = new THREE.Mesh(new THREE.PlaneGeometry(14, 3), sm); sg.position.set(gx - 4.1, 7.2, gz); sg.rotation.y = -Math.PI / 2; g.add(sg); box(.3, 3.2, 14.4, white, gx - 3.9, 7.2, gz, g);
    const hm = new THREE.MeshStandardMaterial({ map: signTex('10:00 – 03:00', 'Täglich geöffnet', '#14110a', '#ffd23f', true), emissive: '#fff', emissiveIntensity: .5 }); hm.emissiveMap = hm.map;
    const hs = new THREE.Mesh(new THREE.PlaneGeometry(4, 1.1), hm); hs.position.set(gx - 4.05, 2.6, gz - 6); hs.rotation.y = -Math.PI / 2; g.add(hs);
    for (const s of [-2.2, 0, 2.2]) { box(1, 1, .2, mat('#9aa4ad', { metalness: .8, roughness: .3 }), gx - 1, .5, gz + s, g); }
    interacts.push({ loc: 'out', pos: new V3(SPA.x0 - 4, 0, gz), r: 3.2, label: 'Neon Lagune: Ticket kaufen (50 €)', fn: spaPay }); }
  // ---- big pool with rim, ladders, underwater lights
  const rimM = new THREE.MeshStandardMaterial({ map: tileTex('#d9dde0', '#c4cbd0', [12, 1]), roughness: .5 });
  const addPool = (x0, x1, z0, z1, surf, deep, col) => { const W = x1 - x0, D = z1 - z0, x = (x0 + x1) / 2, z = (z0 + z1) / 2;
    const w = new THREE.Mesh(new THREE.PlaneGeometry(W, D), col ? poolWater().clone() : poolWater()); if (col) w.material.color.set(col); w.rotation.x = -Math.PI / 2; w.position.set(x, surf, z); g.add(w);
    for (const [bx, bz, bw, bd] of [[x, z0 - .4, W + 1.6, .8], [x, z1 + .4, W + 1.6, .8], [x0 - .4, z, .8, D], [x1 + .4, z, .8, D]]) box(bw, surf + .25, bd, rimM, bx, (surf + .25) / 2, bz, g);
    const p = { x0, x1, z0, z1, surf, deep }; POOLS.push(p); return p; };
  addPool(SPA_POOL.x0, SPA_POOL.x1, SPA_POOL.z0, SPA_POOL.z1, .35, true);
  { const P = SPA_POOL, W = P.x1 - P.x0, D = P.z1 - P.z0, x = (P.x0 + P.x1) / 2, z = (P.z0 + P.z1) / 2, tm = new THREE.MeshStandardMaterial({ map: tileTex('#7fd3e6', '#5bbcd6', [W / 2, D / 2]), roughness: .4 }); const fl = new THREE.Mesh(new THREE.PlaneGeometry(W, D), tm); fl.rotation.x = -Math.PI / 2; fl.position.set(x, -1.7, z); g.add(fl);
    const wm2 = new THREE.MeshStandardMaterial({ map: tileTex('#9adbea', '#7fd3e6', [W / 2, 1]), roughness: .4, side: THREE.DoubleSide }); for (const [wx, wz, ww, ry] of [[x, P.z0, W, 0], [x, P.z1, W, 0], [P.x0, z, D, Math.PI / 2], [P.x1, z, D, Math.PI / 2]]) { const w = new THREE.Mesh(new THREE.PlaneGeometry(ww, 2.1), wm2); w.position.set(wx, -.65, wz); w.rotation.y = ry; g.add(w); } }
  for (let k = 0; k < 6; k++) { const l = new THREE.Mesh(new THREE.CircleGeometry(.35, 16), new THREE.MeshBasicMaterial({ color: '#bff6ff' })); l.position.set(1176 + k * 11.5, -1, 320.05); g.add(l); const l2 = l.clone(); l2.position.z = 371.95; l2.rotation.y = Math.PI; g.add(l2); }
  for (const x of [1180, 1230]) { for (const s of [-.4, .4]) cyl(.04, .04, 1.4, mat('#dfe6ee', { metalness: 1, roughness: .2 }), x + s, .7, 372.3, g, 8); }
  // ---- slide tower with 3 slides into the big pool
  { const tx = 1205, tz = 300, H = 17; const towerM = mat('#f2f2f2', { roughness: .6 });
    box(5, H, 5, towerM, tx, H / 2, tz, g); box(7, .4, 7, mat('#19c3c6'), tx, H + .2, tz, g); addBoxC('out', tx, tz, 2.7, 2.7);
    for (let k = 0; k < 4; k++) { const st = box(1.4, .2, 3, mat('#9aa4ad', { metalness: .6 }), tx + 3.2, 1 + k * 4, tz - 1 + (k % 2) * 2, g); void st; }
    const sms = new THREE.MeshStandardMaterial({ map: signTex('RUTSCHEN', 'Turbo · Spirale · Reifen', '#073b4c', '#ffb347', true), emissive: '#fff', emissiveIntensity: .5 }); sms.emissiveMap = sms.map; const ss = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 1.2), sms); ss.position.set(tx, 6, tz - 2.6); ss.rotation.y = Math.PI; g.add(ss);
    const slides = [
      { id: 'spaSpiral', col: '#ff3d8b', name: 'Spirale', pts: (() => { const p = []; for (let k = 0; k <= 50; k++) { const a = k / 50 * Math.PI * 5; p.push(new V3(tx - 7 + Math.cos(a) * 5.5, H - k / 50 * 13, tz + 2 + Math.sin(a) * 5.5)); } p.push(new V3(tx - 6, 2.2, tz + 18), new V3(tx - 6, .9, tz + 30)); return p; })() },
      { id: 'spaTurbo', col: '#ffd23f', name: 'Turbo', pts: [new V3(tx + 1, H, tz + 2.5), new V3(tx + 2, H - 3, tz + 9), new V3(tx + 2, 6, tz + 22), new V3(tx + 2, 2, tz + 30), new V3(tx + 2, .9, tz + 40)] },
      { id: 'spaTube', col: '#19e3c6', name: 'Reifen', pts: (() => { const p = []; for (let k = 0; k <= 40; k++) { const u = k / 40; p.push(new V3(tx + 8 + Math.sin(u * Math.PI * 3) * 6, H - u * 14, tz + 3 + u * 26)); } p.push(new V3(tx + 10, .9, tz + 36)); return p; })() },
    ];
    for (const s of slides) {
      const rd = makeRide(s.id, s.pts, { closed: false, v0: 6, seat: .1, fun: 18, hello: `Rutsche „${s.name}“ – los geht's!`, bye: 'Platsch! Im Pool gelandet.', exit: new V3(1205, 0, 375),
        speed: (u, p, v, dt) => clamp(v + 7 * dt, 6, s.id === 'spaTurbo' ? 22 : 16), events: [{ u: .985, fn: () => { sfx('splash'); splash(s.pts[s.pts.length - 1].clone().setY(.6)); } }] });
      const tube = new THREE.Mesh(new THREE.TubeGeometry(rd.curve, 220, 1.05, 14, false), physMat({ color: s.col, roughness: .2, clearcoat: 1, side: THREE.DoubleSide, transparent: true, opacity: .88 })); tube.geometry.translate(0, .9, 0); g.add(tube);
      supports(rd.curve, 5, mat('#cfd6dc', { metalness: .8 }), g, 2); rd.cart = new THREE.Group(); rd.cart.visible = false; scene.add(rd.cart);
    }
    interacts.push({ loc: 'out', pos: new V3(tx + 3.5, 0, tz - 3.5), r: 3.4, label: 'Rutschen: Turm hoch', fn: () => { if (!spa.pass) return toast('Erst ein Ticket kaufen.', '#ffb347'); openMenu('Rutschenturm', '17 m hoch. Welche Rutsche?', slides.map(s => [s.name, 0, () => startRide(s.id)])); } }); }
  // ---- whirlpools (round, bubbling, sit inside)
  for (const [k, wx, wz] of [[0, 1262, 322], [1, 1274, 336], [2, 1262, 350]]) {
    const R = 2.4, surf = .7; const tub = new THREE.Mesh(new THREE.CylinderGeometry(R + .45, R + .55, surf + .15, 40, 1, true), rimM); tub.position.set(wx, (surf + .15) / 2, wz); g.add(tub);
    const top = new THREE.Mesh(new THREE.RingGeometry(R, R + .45, 40), rimM); top.rotation.x = -Math.PI / 2; top.position.set(wx, surf + .15, wz); g.add(top);
    const w = new THREE.Mesh(new THREE.CircleGeometry(R, 40), physMat({ color: '#7fe6f2', roughness: .1, normalMap: waterN, normalScale: new THREE.Vector2(1.2, 1.2), emissive: '#1fb0c9', emissiveIntensity: .5, clearcoat: 1, transparent: true, opacity: .85 })); w.rotation.x = -Math.PI / 2; w.position.set(wx, surf, wz); w.userData.dyn = true; g.add(w); spa.steam.push({ whirl: w });
    const bub = new THREE.InstancedMesh(new THREE.SphereGeometry(.06, 6, 4), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: .7 }), 40); bub.frustumCulled = false; bub.userData.dyn = true; g.add(bub); spa.steam.push({ bub, x: wx, z: wz, R, surf, d: Array.from({ length: 40 }, () => [Math.random() * 6.28, Math.random() * R * .9, Math.random()]) });
    const wp = new V3(wx, 0, wz); addBox('out', wx - R - .55, wx + R + .55, wz - R - .55, wz - R - .1); addBox('out', wx - R - .55, wx + R + .55, wz + R + .1, wz + R + .55); addBox('out', wx - R - .55, wx - R - .1, wz - R, wz + R); addBox('out', wx + R + .1, wx + R + .55, wz - R, wz + R); void wp;
    for (let s = 0; s < 5; s++) { const a = s / 5 * Math.PI * 2 + k; const st = addSeat('out', wx + Math.cos(a) * (R - .55), wz + Math.sin(a) * (R - .55), Math.atan2(-Math.cos(a), -Math.sin(a)), 'sit', 'In den Whirlpool setzen', .05); st.exit = new V3(wx + Math.cos(a) * (R + 1.5), 0, wz + Math.sin(a) * (R + 1.5)); st.needPass = true; }
  }
  // ---- kiddie pool with mushroom fountain + rubber ducks (shallow)
  { const kp = addPool(1140, 1162, 418, 438, .25, false, '#7fe8f5'); kp.kid = true;
    cyl(.25, .3, 2.2, mat('#f2f2f2'), 1151, 1.1, 428, g, 12); const cap = new THREE.Mesh(new THREE.SphereGeometry(1.6, 24, 12, 0, 7, 0, 1.4), mat('#ff5f7e', { roughness: .5 })); cap.position.set(1151, 1.6, 428); cap.scale.y = .5; g.add(cap); addBoxC('out', 1151, 428, .35, .35);
    for (let k = 0; k < 5; k++) { const d = new THREE.Group(); d.position.set(1143 + k * 4, .3, 421 + (k % 2) * 12); const b2 = new THREE.Mesh(new THREE.SphereGeometry(.22, 12, 8), mat('#ffd23f', { roughness: .4 })); b2.scale.set(1.2, .8, 1); d.add(b2); const h = new THREE.Mesh(new THREE.SphereGeometry(.13, 10, 8), mat('#ffd23f', { roughness: .4 })); h.position.set(.2, .2, 0); d.add(h); const bk = new THREE.Mesh(new THREE.ConeGeometry(.05, .12, 6), mat('#ff7a1a')); bk.rotation.z = -Math.PI / 2; bk.position.set(.36, .19, 0); d.add(bk); d.userData.dyn = true; g.add(d); spa.steam.push({ duck: d, ph: k }); }
    const ksm = new THREE.MeshStandardMaterial({ map: signTex('KINDERBECKEN', '30 cm tief', '#073b4c', '#ffd23f', false) }); const ks = new THREE.Mesh(new THREE.PlaneGeometry(3, .8), ksm); ks.position.set(1151, 1.2, 416.6); ks.rotation.y = Math.PI; g.add(ks); }
  // ---- sauna house: Finnish sauna, bio sauna, steam bath (walk in)
  { const hx = 1180, hz = 465, W = 54, D = 22; const woodM = new THREE.MeshStandardMaterial({ map: woodTex('#8a5a32', [8, 2]), roughness: .7 }); const roof = mat('#2b2f33', { roughness: .6 });
    box(W, 5, D, woodM, hx, 2.5, hz, g); box(W + 2, .5, D + 2, roof, hx, 5.25, hz, g); addBoxC('out', hx, hz, W / 2, D / 2);
    const smm = new THREE.MeshStandardMaterial({ map: signTex('SAUNAWELT', 'Finnisch · Bio · Dampfbad', '#2b1a10', '#ffd28a', true), emissive: '#fff', emissiveIntensity: .45 }); smm.emissiveMap = smm.map; const sms = new THREE.Mesh(new THREE.PlaneGeometry(10, 2.3), smm); sms.position.set(hx, 6.8, hz - D / 2 - 1); sms.rotation.y = Math.PI; g.add(sms); box(10.4, 2.6, .3, roof, hx, 6.8, hz - D / 2 - .8, g);
    [['sauna1', 'Finnische Sauna (90 °C)', -16], ['sauna2', 'Bio-Sauna (60 °C)', 0], ['steam', 'Dampfbad', 16]].forEach(([id, name, dx]) => {
      const door = new V3(hx + dx, 0, hz - D / 2 - 1.6); box(2.2, 3.4, .2, physMat({ color: '#c99a6a', roughness: .3, transmission: .2 }), hx + dx, 1.7, hz - D / 2 - .1, g);
      const lm = new THREE.MeshStandardMaterial({ map: signTex(name, null, '#2b1a10', '#ffd28a', false) }); const lb = new THREE.Mesh(new THREE.PlaneGeometry(3.4, .6), lm); lb.position.set(hx + dx, 3.9, hz - D / 2 - .12); lb.rotation.y = Math.PI; g.add(lb);
      shopDoors[id] = { pos: door, n: new V3(0, 0, -1) };
      interacts.push({ loc: 'out', door: true, dr: 2.1, dir: new V3(0, 0, 1), pos: door, r: 2.4, label: `${name} betreten`, fn: () => spa.pass ? enterShop(id) : toast('Erst ein Ticket an der Kasse kaufen (50 €).', '#ffb347') });
    }); }
  // ---- beach: loungers, parasols, beach bar, palms
  { const bx0 = 1320; const cols = ['#ff5f7e', '#19c3c6', '#ffd23f', '#ffffff'];
    for (let r2 = 0; r2 < 3; r2++) for (let k = 0; k < 9; k++) { const x = bx0 + 8 + r2 * 16, z = 300 + k * 22; const lg = new THREE.Group(); lg.position.set(x, 0, z); lg.rotation.y = -Math.PI / 2; g.add(lg);
      box(.9, .3, 2.1, mat('#f4f1ea', { roughness: .8 }), 0, .35, 0, lg); const bk = box(.9, .9, .12, mat('#f4f1ea', { roughness: .8 }), 0, .75, .9, lg); bk.rotation.x = -.6; box(.94, .1, 1.5, mat(cols[(k + r2) % 4], { roughness: .9 }), 0, .55, -.25, lg);
      addSeat('out', x - .1, z, -Math.PI / 2 + Math.PI, 'lounge', 'Auf die Strandliege legen', .2);
      if (k % 2 === 0) { cyl(.05, .05, 2.8, mat('#ddd', { metalness: .7 }), x + 1.5, 1.4, z + 2.2, g, 8); const um = new THREE.Mesh(new THREE.ConeGeometry(1.9, .7, 12, 1, true), new THREE.MeshStandardMaterial({ color: cols[(k / 2 + r2) % 4 | 0], roughness: .9, side: THREE.DoubleSide })); um.position.set(x + 1.5, 2.75, z + 2.2); um.castShadow = true; g.add(um); addBoxC('out', x + 1.5, z + 2.2, .15, .15); } }
    // beach bar hut
    const hx = 1300, hz = 470; box(10, .5, 6, new THREE.MeshStandardMaterial({ map: woodTex('#9a7148', [3, 1]), roughness: .8 }), hx, 1.1, hz, g); box(10, 1.1, 6, mat('#6b4a2f'), hx, .55, hz, g);
    const thatch = new THREE.Mesh(new THREE.ConeGeometry(8, 2.2, 4), mat('#c9a25a', { roughness: 1 })); thatch.rotation.y = Math.PI / 4; thatch.position.set(hx, 4.6, hz); thatch.castShadow = true; g.add(thatch); for (const sx of [-4.5, 4.5]) for (const sz of [-2.6, 2.6]) cyl(.15, .15, 3.6, mat('#6b4a2f'), hx + sx, 1.8, hz + sz, g, 8);
    addBoxC('out', hx, hz, 5, 3); const bsm = new THREE.MeshStandardMaterial({ map: signTex('LAGUNEN-BAR', 'Cocktails · Snacks', '#2b1a10', '#ffd23f', true), emissive: '#fff', emissiveIntensity: .4 }); bsm.emissiveMap = bsm.map; const bs = new THREE.Mesh(new THREE.PlaneGeometry(5, 1.2), bsm); bs.position.set(hx, 3.2, hz - 3.05); bs.rotation.y = Math.PI; g.add(bs);
    for (let k = 0; k < 5; k++) { const x = hx - 4 + k * 2; cyl(.04, .04, .76, mat('#d4a94a', { metalness: 1 }), x, .38, hz - 3.8, g, 8); cyl(.26, .24, .1, mat('#19c3c6'), x, .8, hz - 3.8, g, 16); addSeat('out', x, hz - 3.9, 0, 'stool', 'An die Strandbar setzen', .08); }
    interacts.push({ loc: 'out', pos: new V3(hx, 0, hz - 4.6), r: 5, label: 'Lagunen-Bar: bestellen', fn: () => drinkMenu('Lagunen-Bar', 'Frische Drinks am Strand (🍸 = mit Alkohol, nur im Spiel)', ['mojito', 'sunrise', 'virgin', 'beer', 'sekt', 'cola', 'water', 'smoothie'], false, foodMenuItems(['chips', 'sandwich'])) });
  }
  const rr = hashRng('spapalms');
  for (let k = 0; k < 40; k++) { let x, z; const side = k % 3; if (side === 0) { x = SPA.x0 + 10 + rr() * (iw - 20); z = SPA.z0 + 6 + rr() * 6; } else if (side === 1) { x = SPA.x0 + 10 + rr() * (iw - 20); z = SPA.z1 - 6 - rr() * 6; } else { x = SPA.x1 - 6 - rr() * 5; z = SPA.z0 + 20 + rr() * (idp - 40); }
    if (poolAt(x, z) || (x < SPA.x0 + 14 && Math.abs(z - cz) < 14)) continue; const p = makePalm(7 + rr() * 5); p.position.set(x, 0, z); p.rotation.y = rr() * 6; g.add(p); addBoxC('out', x, z, .4, .4); }
  // lights: glowing bollards along the paths
  for (let k = 0; k < 14; k++) { const x = SPA.x0 + 14 + k * 12, z = cz + (k % 2 ? 6 : -6); if (poolAt(x, z)) continue; cyl(.08, .08, .9, mat('#222'), x, .45, z, g, 8); const l = new THREE.Mesh(new THREE.SphereGeometry(.14, 10, 8), new THREE.MeshStandardMaterial({ color: '#bff6ff', emissive: '#7af0ff', emissiveIntensity: 2 })); l.position.set(x, .95, z); g.add(l); }
  buildSaunaRooms();
}
function buildSaunaRooms() {
  const wood = new THREE.MeshStandardMaterial({ map: woodTex('#a8743f', [4, 2]), roughness: .75 }), woodDark = new THREE.MeshStandardMaterial({ map: woodTex('#7a4f2a', [3, 1]), roughness: .7 });
  const sauna = (id, idx, warm, label) => {
    const r = room(id, idx, 14, 11, 4, woodDark, new THREE.MeshStandardMaterial({ map: woodTex('#b07a44', [6, 2]), side: THREE.BackSide, roughness: .8 }), [[0, 3.4, 0, warm, 22], [-4, 2, -3, '#ff8a3a', 12], [4, 2, -3, '#ffb86a', 10]]);
    r.soft = .25; shopDoors[id] && (shopDoors[id] = shopDoors[id]);
    for (let t = 0; t < 3; t++) { const h = .45 + (2 - t) * .45, z = -3.9 + t * .9 - .0; rb(r, 12, .12, .9, wood, 0, h, -4.4 + t * .95, false); box(12, h, .9, woodDark, 0, h / 2, -4.4 + t * .95, r.g); for (let k = 0; k < 5; k++) { const x = -4.8 + k * 2.4, wp = at(r, x, -4.4 + t * .95 + .1); addSeat(id, wp.x, wp.z, 0, 'sit', 'Auf die Saunabank setzen', h + .06 - .45); } void z; }
    addBoxC(id, r.base.x, r.base.z - 3.45, 6.2, 1.5);
    // stove with stones + bucket
    const sx = 5, sz = 2.6; rb(r, 1.2, 1, 1.2, mat('#2b2b2e', { metalness: .6, roughness: .4 }), sx, .5, sz); const cage = new THREE.Mesh(new THREE.CylinderGeometry(.6, .6, .5, 16, 1, true), mat('#444', { metalness: .8, wireframe: true })); cage.position.set(sx, 1.25, sz); r.g.add(cage);
    for (let k = 0; k < 14; k++) { const s = new THREE.Mesh(new THREE.DodecahedronGeometry(.12 + Math.random() * .06, 0), mat('#5b5f66', { roughness: 1, flatShading: true })); s.position.set(sx + (Math.random() - .5) * .9, 1.1 + Math.random() * .25, sz + (Math.random() - .5) * .9); r.g.add(s); }
    const glow = new THREE.Mesh(new THREE.PlaneGeometry(.8, .25), new THREE.MeshBasicMaterial({ color: '#ff5a1a', toneMapped: false })); glow.position.set(sx, .3, sz - .61); glow.rotation.y = Math.PI; r.g.add(glow);
    cyl(.18, .15, .3, woodDark, sx - 1.2, .15, sz, r.g, 12);
    const th = new THREE.Mesh(new THREE.PlaneGeometry(.5, .7), new THREE.MeshStandardMaterial({ map: signTex(label, null, '#2b1a10', '#ffd28a', false) })); th.position.set(-6.95, 2.2, 1); th.rotation.y = Math.PI / 2; r.g.add(th);
    interacts.push({ loc: id, pos: at(r, sx - 1.6, sz), r: 2, label: 'Aufguss machen', fn: () => { const p = at(r, sx, sz).setY(1.5); for (let k = 0; k < 4; k++) setTimeout(() => spawnPuff(p.clone().add(new V3((Math.random() - .5) * .5, k * .2, (Math.random() - .5) * .5)), true), k * 180); sfx('swoosh'); shake = .15; stats.fun = Math.min(100, stats.fun + 10); stats.energy = Math.min(100, stats.energy + 6); toast('♨️ Zisch! Aufguss mit Eukalyptus. Spaß +10, Energie +6', '#ffb86a'); } });
    return r;
  };
  sauna('sauna1', 10, '#ffb070', 'Finnisch 90 °C');
  sauna('sauna2', 11, '#ffd9a0', 'Bio 60 °C');
  // steam bath: mosaic tiles, fog, tiled benches
  const r = room('steam', 12, 14, 11, 3.6, new THREE.MeshStandardMaterial({ map: tileTex('#9fd3e0', '#3f8fb0', [6, 5], true), roughness: .3 }), new THREE.MeshStandardMaterial({ map: tileTex('#bfe3ec', '#5aa6c2', [10, 3], true), side: THREE.BackSide, roughness: .3 }), [[0, 3, 0, '#bfe8ff', 20], [-4, 2, -3, '#7ad8ff', 10], [4, 2, -3, '#7ad8ff', 10]]);
  r.soft = .3; r.fog = new THREE.FogExp2('#d7e6ec', .09);
  const tm = new THREE.MeshStandardMaterial({ map: tileTex('#9fd3e0', '#3f8fb0', [8, 1], true), roughness: .3 });
  rb(r, 13, .5, 1.2, tm, 0, .25, -4.6); rb(r, 1.2, .5, 8, tm, -6.2, .25, 0); rb(r, 1.2, .5, 8, tm, 6.2, .25, 0);
  for (let k = 0; k < 6; k++) { const wp = at(r, -5 + k * 2, -4.6); addSeat('steam', wp.x, wp.z + .1, 0, 'sit', 'Auf die Bank setzen', .05); }
  for (const sx of [-1, 1]) for (let k = 0; k < 3; k++) { const wp = at(r, sx * 6.2, -2 + k * 2.4); addSeat('steam', wp.x - sx * .1, wp.z, -sx * Math.PI / 2, 'sit', 'Auf die Bank setzen', .05); }
  spa.steamRoom = r;
}
let _spaPuffT = 0;
function updateSpa(dt) {
  const t = performance.now() / 1000, me = player;
  // ticket + opening hours: only with a ticket onto the island; closing time sends everyone home
  const p = me.mode === 'car' ? cars[playerCarIdx].pos : me.pos;
  if (me.loc === 'out') {
    const inside = p.x > SPA.x0 - 2 && p.x < SPA.x1 + 14 && p.z > SPA.z0 - 14 && p.z < SPA.z1 + 14;
    if (inside && (!spa.pass || !spaOpen()) && !onWalkway(p.x, p.z)) { if (!spaOpen()) spa.pass = false;
      if (t - spa.warn > 4) { spa.warn = t; toast(spaOpen() ? '🎟️ Eintritt 50 € – Ticket an der Kasse am Steg.' : '🌙 Die Neon Lagune hat zu (03:00 – 10:00). Komm morgen wieder!', '#ffb347'); }
      if (p.x > SPA.x0 + 20 || Math.abs(p.z - SPAC.z) > 30 || me.swim) { if (me.mode === 'foot') { me.pos.copy(spa.gate); me.y = 0; me.vy = 0; } else p.copy(spa.gate); } else p.x = Math.min(p.x, SPA.x0 - 2.5); }
    if (spa.pass && Math.hypot(p.x - SPAC.x, p.z - SPAC.z) > 260) spa.pass = false; // ticket ends when you leave
  } else if (['sauna1', 'sauna2', 'steam'].includes(me.loc) && !spaOpen()) { exitShop(); spa.pass = false; toast('🌙 Die Neon Lagune schließt jetzt. Bis morgen um 10 Uhr!', '#ffb347'); }
  // whirlpools bubble, ducks bob, steam room fog puffs
  const near = me.loc === 'out' && Math.abs(p.x - SPAC.x) < 260 && Math.abs(p.z - SPAC.z) < 220;
  if (near) for (const s of spa.steam) {
    if (s.whirl) s.whirl.material.normalMap.offset.set(t * .05, t * .07);
    if (s.bub) { s.d.forEach((d, k) => { d[2] += dt * .9; if (d[2] > 1) { d[2] = 0; d[0] = Math.random() * 6.28; d[1] = Math.random() * s.R * .9; } _fp.set(s.x + Math.cos(d[0]) * d[1], s.surf - .25 + d[2] * .3, s.z + Math.sin(d[0]) * d[1]); _fs.setScalar(.6 + d[2]); s.bub.setMatrixAt(k, _fm.compose(_fp, _fq.identity(), _fs)); }); s.bub.instanceMatrix.needsUpdate = true; }
    if (s.duck) { s.duck.position.y = .28 + Math.sin(t * 2 + s.ph) * .03; s.duck.rotation.y = Math.sin(t * .4 + s.ph) * 1.2; }
  }
  if (me.loc === 'steam' && (_spaPuffT += dt) > .35) { _spaPuffT = 0; const r = spa.steamRoom; spawnPuff(at(r, (Math.random() - .5) * 12, (Math.random() - .5) * 9).setY(.3 + Math.random()), true); }
}

// ---------------------------------------------------------------- FOOD & BARS: Neon Burger, Iron Döner, Neon Goldene Mahlzeit (with waiters), 3 bars. opening hours (game time)
const SHOP_HOURS = { burger: [10, 24], doener: [10, 24], gold: [11, 24], bar1: [16, 4], bar2: [18, 4], bar3: [16, 4] }; // kiosk + tanke: 24/7
const isOpenH = ([a, b]) => { const h = gameHour(); return a < b ? h >= a && h < b : h >= a || h < b; };
const hoursTxt = ([a, b]) => `${String(a).padStart(2, '0')}:00 – ${b === 24 ? '00' : String(b).padStart(2, '0')}:00`;
SHOPS.push(
  { id: 'burger', name: 'NEON BURGER', sub: 'Burger · Pommes · Shakes', block: [-2, -1], side: [0, 1], cells: 3, h: 7, wall: '#2a1a12', accent: '#ffb000', sign: ['#1a0f08', '#ffb000'], neon: true, icon: '🍔' },
  { id: 'doener', name: 'IRON DÖNER', sub: 'Döner · Dürüm · Lahmacun', block: [-1, 1], side: [0, -1], cells: 1, h: 6, wall: '#f4ead8', accent: '#c1121f', sign: ['#c1121f', '#ffffff'], icon: '🥙' },
  { id: 'gold', name: 'NEON GOLDENE MAHLZEIT', sub: 'Restaurant · Fine Dining', block: [0, 1], side: [0, -1], cells: 3, h: 9, wall: '#1b1712', accent: '#e0b23c', sign: ['#14110a', '#f1c84b'], neon: true, icon: '🍽' },
  { id: 'bar1', name: 'HAFENBAR', sub: 'Bier · Cocktails · Musik', block: [2, 0], side: [1, 0], cells: 1, h: 6, wall: '#23313a', accent: '#19c3c6', sign: ['#0b2d3a', '#19e3c6'], neon: true, icon: '🍺' },
  { id: 'bar2', name: 'SKYLINE BAR', sub: 'Cocktails · Whisky', block: [-2, 0], side: [0, -1], cells: 1, h: 8, wall: '#191526', accent: '#b66bff', sign: ['#0d0a16', '#b66bff'], neon: true, icon: '🍸' },
  { id: 'bar3', name: 'NEON LOUNGE', sub: 'Sekt · Shisha-frei · Chill', block: [2, -1], side: [0, 1], cells: 1, h: 7, wall: '#2a1846', accent: '#ff3d8b', sign: ['#140822', '#ff3d8b'], neon: true, icon: '🥂' },
);
Object.assign(DRINKS, { wine: ['Rotwein „Neon Rosso“', 'sekt', 10, 0, .2, 7], whitewine: ['Weißwein „Hafen Riesling“', 'sekt', 10, 0, .18, 7], ayran: ['Ayran', 'cup', 3, 10, 0, 2], nshake: ['Neon Shake', 'cup', 6, 15, 0, 4], gin: ['Gin Tonic „Iron Juniper“', 'cocktail', 12, 0, .25, 9], shot: ['Shot „Blue Lagoon“', 'whisky', 8, 0, .3, 4] });
Object.assign(FOODS, {
  classic: ['Neon Classic Burger', 'burger', 6, 35, 6], double: ['Double Neon Burger', 'burger', 8, 50, 9], chicken: ['Chicken Glow Burger', 'burger', 6, 35, 7], fries: ['Pommes', 'chips', 4, 18, 3],
  duerum: ['Dürüm', 'doener', 6, 42, 7], lahmacun: ['Lahmacun', 'doener', 5, 30, 5],
  schnitzel: ['Goldenes Schnitzel', 'fork', 10, 50, 18], pasta: ['Trüffel-Pasta', 'fork', 10, 45, 22], filet: ['Rinderfilet mit Gold-Jus', 'fork', 14, 55, 35], salmon: ['Lachs vom Grill', 'fork', 10, 45, 24], tiramisu: ['Tiramisu', 'fork', 8, 20, 9],
});
const waiters = [];
function foodRooms() {
  const gold = mat('#d4a94a', { metalness: 1, roughness: .25 });
  const neon = c => new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 2.2 });
  const tableSet = (r, x, z, cloth, chairs = 4, chairM) => { // round table with chairs, every chair is a seat
    rb(r, 1.3, .06, 1.3, cloth, x, .76, z, true); cyl(.06, .06, .74, gold, x, .37, z, r.g, 8);
    const cm = chairM || mat('#3b2a1a', { roughness: .5 });
    for (let k = 0; k < chairs; k++) { const a = k / chairs * Math.PI * 2, cx2 = x + Math.cos(a) * 1.05, cz2 = z + Math.sin(a) * 1.05, yaw = Math.atan2(x - cx2, z - cz2);
      const c = new THREE.Group(); c.position.set(cx2, 0, cz2); c.rotation.y = yaw; r.g.add(c); box(.48, .06, .48, cm, 0, .48, 0, c); box(.48, .6, .06, cm, 0, .8, -.22, c); for (const a2 of [-1, 1]) for (const b2 of [-1, 1]) cyl(.02, .02, .46, gold, a2 * .19, .23, b2 * .19, c, 6);
      const wp = at(r, cx2, cz2); addSeat(r.id, wp.x - Math.sin(yaw) * .08, wp.z - Math.cos(yaw) * .08, yaw, 'sit', 'Hinsetzen', .03).table = at(r, x, z); }
    const cd = new THREE.Mesh(new THREE.SphereGeometry(.03, 8, 6), new THREE.MeshBasicMaterial({ color: '#ffcf6a' })); cd.position.set(x, .92, z); r.g.add(cd); cyl(.025, .025, .14, mat('#f4f1ea'), x, .84, z, r.g, 8);
  };
  // ---- NEON BURGER: counter, menu boards, booths
  { const r = room('burger', 13, 24, 16, 5, new THREE.MeshStandardMaterial({ map: tileTex('#3a3a3e', '#2a2a2e', [8, 6]), roughness: .4 }), new THREE.MeshStandardMaterial({ color: '#b98a5a', side: THREE.BackSide, roughness: .8 }), [[0, 4.5, 0, '#ffe2b0', 55], [-7, 4, 2, '#ffc46a', 35], [7, 4, 2, '#ff7ab0', 30]]);
    r.soft = .5; rb(r, 12, 1.1, 1.2, mat('#ffb000', { roughness: .4 }), 0, .55, -4.8); box(12.2, .08, 1.4, mat('#1b1b1b'), 0, 1.14, -4.8, r.g); box(12, .06, .06, neon('#ff3d8b'), 0, .2, -4.18, r.g);
    const mb = canvasTex(1024, 256, (g2, w, h) => { g2.fillStyle = '#120a05'; g2.fillRect(0, 0, w, h); const items = [['NEON CLASSIC', '6 €'], ['DOUBLE NEON', '9 €'], ['CHICKEN GLOW', '7 €'], ['POMMES', '3 €'], ['NEON SHAKE', '4 €']]; items.forEach(([n, pr], k) => { const x = 20 + k * 200; g2.fillStyle = '#ffb000'; g2.beginPath(); g2.ellipse(x + 90, 90, 60, 34, 0, 0, 7); g2.fill(); g2.fillStyle = '#5a2d14'; g2.fillRect(x + 32, 92, 116, 14); g2.fillStyle = '#7fbf4d'; g2.fillRect(x + 36, 84, 108, 6); g2.fillStyle = '#fff'; g2.font = 'bold 24px "Russo One", Impact'; g2.textAlign = 'center'; g2.fillText(n, x + 90, 170); g2.fillStyle = '#ffb000'; g2.font = 'bold 30px "Russo One"'; g2.fillText(pr, x + 90, 210); }); });
    const board = new THREE.Mesh(new THREE.PlaneGeometry(11, 2.75), new THREE.MeshBasicMaterial({ map: mb, toneMapped: false })); board.position.set(0, 3.4, -7.9); r.g.add(board);
    const sgm = new THREE.MeshStandardMaterial({ map: signTex('NEON BURGER', null, '#120a05', '#ffb000', true), emissive: '#fff', emissiveIntensity: .8 }); sgm.emissiveMap = sgm.map; const sg = new THREE.Mesh(new THREE.PlaneGeometry(6, 1.3), sgm); sg.position.set(-11.9, 3.2, 0); sg.rotation.y = Math.PI / 2; r.g.add(sg);
    npcAt(r, -2, -6, 0, 'idle', '#ffb000'); npcAt(r, 2.5, -6, 0, 'idle', '#ff3d8b');
    for (let k = 0; k < 3; k++) { const z = -1 + k * 3.2; for (const sx of [-1, 1]) { const x = sx * 8.5; rb(r, 2.4, .06, 1.1, mat('#f2f2f2', { roughness: .3 }), x, .76, z, true); for (const s2 of [-1, 1]) { const bz = z + s2 * 1.05; rb(r, 2.4, .45, .55, mat('#c1121f', { roughness: .6 }), x, .23, bz, false); box(2.4, .8, .15, mat('#c1121f', { roughness: .6 }), x, .8, bz + s2 * .3, r.g); for (const t of [-.6, .6]) { const wp = at(r, x + t, bz); addSeat('burger', wp.x, wp.z - s2 * .05, s2 > 0 ? Math.PI : 0, 'sit', 'In die Sitzecke setzen', .0); } } } }
    interacts.push({ loc: 'burger', pos: at(r, 0, -3.4), r: 2.6, label: 'Bestellen (Neon Burger)', fn: () => openMenu('Neon Burger', 'Frisch vom Grill.', [...foodMenuItems(['classic', 'double', 'chicken', 'fries']), ...drinkItems(['nshake', 'cola', 'water'])]) }); }
  // ---- IRON DÖNER: rotating spit, counter, tables
  { const r = room('doener', 14, 14, 11, 4.2, new THREE.MeshStandardMaterial({ map: tileTex('#e9e2d4', '#d8cfbd', [7, 5]), roughness: .5 }), new THREE.MeshStandardMaterial({ color: '#f4ead8', side: THREE.BackSide, roughness: .85 }), [[0, 3.8, 0, '#fff4e0', 40], [-4, 3, -3, '#ffd9a0', 15], [4, 3, 2, '#fff', 12]]);
    r.soft = .35; rb(r, 8, 1.1, 1.1, mat('#c1121f', { roughness: .4 }), 0, .55, -3.4); box(8.2, .06, 1.3, mat('#cfd6dc', { metalness: .8, roughness: .2 }), 0, 1.13, -3.4, r.g);
    const spit = new THREE.Group(); spit.position.set(-2.2, 0, -4.7); r.g.add(spit); cyl(.03, .03, 1.6, mat('#ccc', { metalness: 1 }), 0, 1.6, 0, spit, 8); const meat = new THREE.Mesh(new THREE.CylinderGeometry(.22, .3, .9, 16), new THREE.MeshStandardMaterial({ color: '#8a4a22', roughness: .7, emissive: '#3a1a08', emissiveIntensity: .3 })); meat.position.y = 1.55; spit.add(meat); spit.userData.dyn = true; foodFx.spit = meat;
    const heat = new THREE.Mesh(new THREE.PlaneGeometry(.6, 1.1), new THREE.MeshBasicMaterial({ color: '#ff5a1a', toneMapped: false })); heat.position.set(-2.2, 1.55, -5.3); r.g.add(heat);
    const mb = canvasTex(512, 256, (g2, w, h) => { g2.fillStyle = '#c1121f'; g2.fillRect(0, 0, w, h); g2.fillStyle = '#fff'; g2.font = 'bold 34px "Russo One"'; g2.textAlign = 'left'; [['DÖNER', '6 €'], ['DÜRÜM', '7 €'], ['LAHMACUN', '5 €'], ['AYRAN', '2 €']].forEach(([n, p], k) => { g2.fillText(n, 30, 60 + k * 52); g2.fillText(p, 380, 60 + k * 52); }); });
    const board = new THREE.Mesh(new THREE.PlaneGeometry(4, 2), new THREE.MeshBasicMaterial({ map: mb, toneMapped: false })); board.position.set(2, 2.7, -5.4); r.g.add(board);
    npcAt(r, -1, -4.6, 0, 'idle', '#ffffff');
    for (const [x, z] of [[-4, 1.5], [3.5, 1.5]]) tableSet(r, x, z, mat('#f4f1ea', { roughness: .6 }), 4, mat('#c1121f', { roughness: .5 }));
    interacts.push({ loc: 'doener', pos: at(r, 0, -2), r: 2.4, label: 'Bestellen (Iron Döner)', fn: () => openMenu('Iron Döner', 'Mit alles? Gerne!', [...foodMenuItems(['doener', 'duerum', 'lahmacun', 'fries']), ...drinkItems(['ayran', 'cola', 'water'])]) }); }
  // ---- NEON GOLDENE MAHLZEIT: fine dining, chandeliers, piano, waiters bring the food to your table
  { const r = room('gold', 15, 30, 20, 6.5, physMat({ map: woodTex('#3a2414', [8, 6]), roughness: .25, clearcoat: .6 }), new THREE.MeshStandardMaterial({ color: '#2a2219', side: THREE.BackSide, roughness: .85 }), [[0, 5.6, -1, '#ffd9a0', 55], [-8, 5, 3, '#ffcf8a', 25], [9, 5, -5, '#ffcf8a', 25]]);
    r.soft = .35; const cloth = mat('#f6f2ea', { roughness: .9 });
    // gold wall panels + chandeliers
    for (const x of [-12, -6, 0, 6, 12]) box(.1, 4.2, .1, gold, x, 2.6, -9.9, r.g); box(30, .12, .1, gold, 0, 4.75, -9.9, r.g); box(30, .12, .1, gold, 0, .5, -9.9, r.g);
    for (const [x, z] of [[-7, -2], [0, -2], [7, -2], [-7, 4], [0, 4], [7, 4]]) { cyl(.01, .01, 1, mat('#222'), x, 6, z, r.g, 4); const ch = new THREE.Group(); ch.position.set(x, 5.3, z); r.g.add(ch); const ring = new THREE.Mesh(new THREE.TorusGeometry(.55, .035, 8, 32), gold); ring.rotation.x = Math.PI / 2; ch.add(ring); for (let k = 0; k < 8; k++) { const a = k / 8 * Math.PI * 2; const b2 = new THREE.Mesh(new THREE.SphereGeometry(.07, 8, 6), new THREE.MeshStandardMaterial({ color: '#fff3d6', emissive: '#ffd9a0', emissiveIntensity: 2.5 })); b2.position.set(Math.cos(a) * .55, .05, Math.sin(a) * .55); ch.add(b2); } for (let k = 0; k < 10; k++) { const c = new THREE.Mesh(new THREE.OctahedronGeometry(.05, 0), physMat({ color: '#fff', transmission: .8, roughness: 0 })); c.position.set(Math.cos(k) * .4, -.25 - (k % 3) * .1, Math.sin(k) * .4); ch.add(c); } }
    for (const [x, z] of [[-9, -3], [-3, -3], [3, -3], [9, -3], [-9, 3], [-3, 3], [3, 3], [9, 3]]) tableSet(r, x, z, cloth, 4, mat('#2a1a10', { roughness: .4 }));
    // kitchen pass with chef + bar
    rb(r, 8, 1.2, 1, mat('#1b1712', { roughness: .3 }), 0, .6, -8.6); box(8.2, .06, 1.1, gold, 0, 1.23, -8.6, r.g); const pass = new THREE.Mesh(new THREE.PlaneGeometry(8, 1.6), new THREE.MeshStandardMaterial({ color: '#ffe9c4', emissive: '#ffd28a', emissiveIntensity: .8 })); pass.position.set(0, 2.2, -9.85); r.g.add(pass);
    npcAt(r, -1.5, -9.3, 0, 'idle', '#ffffff'); npcAt(r, 1.8, -9.3, 0, 'idle', '#ffffff');
    rb(r, 1, 1.1, 6, mat('#1b1712', { roughness: .3 }), 13.6, .55, 5); box(1.2, .06, 6.2, gold, 13.6, 1.13, 5, r.g);
    for (let k = 0; k < 9; k++) cyl(.06, .06, .38, physMat({ color: pick(['#5a0f1a', '#e9d9a6', '#2d6a4f']), transmission: .4, roughness: .1 }), 14.6, 1.6 + (k % 3) * .45, 2.8 + (k / 3 | 0) * 2, r.g, 10);
    // piano
    { const pg = new THREE.Group(); pg.position.set(-12, 0, -7); pg.rotation.y = .6; r.g.add(pg); const pb = mat('#0b0b0d', { roughness: .15, metalness: .2 }); box(1.6, .35, 2.2, pb, 0, 1, 0, pg); for (const [a, b2] of [[-.7, -1], [.7, -1], [0, .9]]) cyl(.06, .06, .85, pb, a, .43, b2, pg, 8); box(1.5, .06, .25, mat('#f4f1ea'), 0, .98, 1.2, pg); const lid = box(1.6, .03, 2.1, pb, 0, 1.6, -.1, pg); lid.rotation.x = -.5; const wp = at(r, -12, -7); addBoxC('gold', wp.x, wp.z, 1.2, 1.3); }
    const sgm = new THREE.MeshStandardMaterial({ map: signTex('NEON GOLDENE MAHLZEIT', 'Fine Dining', '#14110a', '#f1c84b', true), emissive: '#fff', emissiveIntensity: .7 }); sgm.emissiveMap = sgm.map; const sg = new THREE.Mesh(new THREE.PlaneGeometry(9, 1.6), sgm); sg.position.set(0, 5.6, -9.85); r.g.add(sg);
    // waiters walk from the pass to your table
    for (let k = 0; k < 2; k++) { const n = makeCharacter('#111'); const home = at(r, -2 + k * 4, -7.2); n.root.position.copy(home); n.play('idle'); roomNPCs.push(n); const tray = new THREE.Group(); const tm = new THREE.Mesh(new THREE.CylinderGeometry(.25, .25, .02, 20), gold); tray.add(tm); const cloche = new THREE.Mesh(new THREE.SphereGeometry(.16, 14, 8, 0, 7, 0, 1.5), mat('#dfe6ee', { metalness: 1, roughness: .2 })); cloche.position.y = .01; tray.add(cloche); tray.position.set(0, 1.25, .35); tray.visible = false; n.root.add(tray); waiters.push({ n, home, tray, job: null, room: r }); }
    interacts.push({ loc: 'gold', seatOnly: true, pos: at(r, 0, 0), r: 14, label: 'Beim Kellner bestellen', fn: () => {
      if (!player.seat || player.seat.loc !== 'gold') return toast('Bitte erst an einen Tisch setzen – der Kellner kommt dann zu dir.', '#f1c84b');
      openMenu('Neon Goldene Mahlzeit', 'Der Kellner bringt es an deinen Tisch.', [...['schnitzel', 'pasta', 'filet', 'salmon', 'tiramisu'].map(k => { const f = FOODS[k]; return [f[0], f[4], () => orderAtTable(() => consume(k, f[0], f[1], f[2], f[3], 0, 'eat'), f[0])]; }), ...['wine', 'whitewine', 'champ', 'water'].map(k => { const d = DRINKS[k]; return [d[0] + (d[4] ? ' 🍸' : ''), d[5], () => orderAtTable(() => consume(k, d[0], d[1], d[2], d[3], d[4]), d[0])]; })]); } }); }
  // ---- 3 bars with different styles
  const bar = (id, idx, W, D, wallC, floorC, accent, title, list, lights) => {
    const r = room(id, idx, W, D, 4.8, physMat({ color: floorC, roughness: .25, clearcoat: .5 }), new THREE.MeshStandardMaterial({ color: wallC, side: THREE.BackSide, roughness: .85 }), lights); r.soft = .42;
    rb(r, 1, 1.1, D - 5, mat('#141416', { roughness: .3, metalness: .3 }), W / 2 - 3, .55, -1); box(1.2, .06, D - 4.8, new THREE.MeshStandardMaterial({ color: accent, emissive: accent, emissiveIntensity: .6 }), W / 2 - 3, 1.13, -1, r.g);
    box(.6, 3, D - 4, mat('#0d0d10'), W / 2 - .4, 1.8, -1, r.g); const glow = new THREE.Mesh(new THREE.PlaneGeometry(D - 4.5, 2.4), new THREE.MeshStandardMaterial({ color: accent, emissive: accent, emissiveIntensity: .7 })); glow.position.set(W / 2 - .72, 2, -1); glow.rotation.y = -Math.PI / 2; r.g.add(glow);
    for (let sh = 0; sh < 3; sh++) for (let k = 0; k < 10; k++) cyl(.06, .06, .36, physMat({ color: pick(['#2d6a4f', '#5a2a12', '#f1d27a', '#9d0208', '#c9e4ff', '#e0b23c']), roughness: .1, transmission: .35 }), W / 2 - .8, 1.2 + sh * .8, -1 - (D - 5) / 2 + .5 + k * (D - 6) / 9, r.g, 10);
    npcAt(r, W / 2 - 1.6, -1, -Math.PI / 2, 'idle', '#111');
    for (let k = 0; k < 5; k++) { const z = -1 - (D - 6) / 2 + k * (D - 6) / 4, x = W / 2 - 4.3; cyl(.04, .04, .76, mat('#888', { metalness: 1 }), x, .38, z, r.g, 8); cyl(.26, .24, .1, new THREE.MeshStandardMaterial({ color: accent, roughness: .6 }), x, .8, z, r.g, 16); const wp = at(r, x, z); addSeat(id, wp.x - .1, wp.z, Math.PI / 2, 'stool', 'An die Bar setzen', .1); }
    for (const [x, z] of [[-W / 2 + 3, -D / 2 + 3], [-W / 2 + 3, 1.5]]) { for (const [dx, dz, yaw] of [[0, -1.2, 0], [0, 1.2, Math.PI]]) { const s2 = new THREE.Group(); s2.position.set(x + dx, 0, z + dz); s2.rotation.y = yaw; r.g.add(s2); box(2.2, .42, .8, physMat({ color: accent, roughness: .8, sheen: .6 }), 0, .25, 0, s2); box(2.2, .7, .2, physMat({ color: accent, roughness: .8, sheen: .6 }), 0, .7, -.35, s2); for (const t of [-.5, .5]) { const wp = at(r, x + dx + t * Math.cos(yaw), z + dz); addSeat(id, wp.x, wp.z - Math.cos(yaw) * .08, yaw, 'sit', 'Hinsetzen', .0); } } rb(r, 1.6, .5, .8, mat('#141416', { roughness: .2, metalness: .4 }), x, .25, z); }
    const sgm = new THREE.MeshStandardMaterial({ map: signTex(title, null, '#0a0a0e', accent, true), emissive: '#fff', emissiveIntensity: .8 }); sgm.emissiveMap = sgm.map; const sg = new THREE.Mesh(new THREE.PlaneGeometry(5, 1.1), sgm); sg.position.set(0, 3.6, -D / 2 + .06); r.g.add(sg);
    box(W - 2, .05, .05, neon(accent), 0, 4.7, -D / 2 + .1, r.g);
    interacts.push({ loc: id, pos: at(r, W / 2 - 4.8, -1), r: 3.4, label: `${title}: Drinks bestellen`, fn: () => drinkMenu(title, 'Prost! (🍸 = mit Alkohol, nur im Spiel)', list, false, foodMenuItems(['chips'])) });
  };
  bar('bar1', 16, 16, 12, '#1d2a31', '#2a3a42', '#19c3c6', 'HAFENBAR', ['beer', 'shot', 'gin', 'mojito', 'whisky', 'cola', 'water'], [[0, 4.2, 0, '#bff6ff', 30], [5, 3, -2, '#19c3c6', 20], [-5, 3, 2, '#ffd9a0', 14]]);
  bar('bar2', 17, 16, 12, '#151020', '#1b1626', '#b66bff', 'SKYLINE BAR', ['gin', 'mojito', 'sunrise', 'whisky', 'champ', 'virgin', 'water'], [[0, 4.2, 0, '#e0c8ff', 28], [5, 3, -2, '#b66bff', 22], [-5, 3, 2, '#ff9ecb', 12]]);
  bar('bar3', 18, 16, 12, '#22113a', '#1a0d2a', '#ff3d8b', 'NEON LOUNGE', ['sekt', 'champ', 'sunrise', 'mojito', 'virgin', 'beer', 'water'], [[0, 4.2, 0, '#ffc8e0', 28], [5, 3, -2, '#ff3d8b', 22], [-5, 3, 2, '#19e3c6', 12]]);
}
const foodFx = { spit: null };
function orderAtTable(serve, name) { // a waiter brings it to the player's table, then you eat/drink
  const w = waiters.find(x => !x.job) || waiters[0]; const s = player.seat; if (!s) return;
  w.job = { to: s.pos.clone().add(s.table ? s.table.clone().sub(s.pos).multiplyScalar(.45) : new V3()), serve, phase: 'go', t: 0 }; w.tray.visible = true; toast(`🤵 Sehr gern. ${name} kommt sofort.`, '#f1c84b');
}
function updateFood(dt) {
  if (foodFx.spit && player.loc === 'doener') foodFx.spit.rotation.y += dt * .8;
  for (const w of waiters) { const j = w.job, R = w.n.root; if (!j) continue; j.t += dt;
    const target = j.phase === 'go' ? j.to : w.home; const dx = target.x - R.position.x, dz = target.z - R.position.z, d = Math.hypot(dx, dz);
    if (d > .25) { const sp = 1.7; R.position.x += dx / d * sp * dt; R.position.z += dz / d * sp * dt; R.rotation.y = Math.atan2(dx, dz) + CHAR_ROT; w.n.play('walk', 1); }
    else if (j.phase === 'go') { j.phase = 'back'; w.tray.visible = false; if (player.seat && player.loc === 'gold') j.serve(); else toast('Der Kellner hat dich nicht mehr gefunden.', '#ffb347'); }
    else { w.job = null; w.n.play('idle'); R.rotation.y = CHAR_ROT; }
    if (j.t > 40) { w.job = null; R.position.copy(w.home); w.tray.visible = false; } }
  // closing time: guests are asked to leave
  const h = SHOP_HOURS[player.loc]; if (h && !isOpenH(h) && !fadeBusy() && performance.now() - (foodFx.closing || 0) > 1500) { foodFx.closing = performance.now(); exitShop(); toast(`🔒 Wir schließen jetzt. Öffnungszeiten: ${hoursTxt(h)} Uhr.`, '#ffb347'); }
}

// ---------------------------------------------------------------- amusement park on the island: rides & mini games
let ride = null, mini = null, camOverride = null, flMon1, flMon2;
const rides = {}; const spinners = [];
const UP = new V3(0, 1, 0);
function sfx(kind) {
  const ctx = audio.ctx; if (!ctx || audio.muted) return; const t = ctx.currentTime;
  if (kind === 'scream') { const s = ctx.createBufferSource(); s.buffer = audio.noise; const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 6; f.frequency.setValueAtTime(900, t); f.frequency.exponentialRampToValueAtTime(2600, t + .35); f.frequency.exponentialRampToValueAtTime(700, t + 1.2); const g = ctx.createGain(); g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(.9, t + .05); g.gain.exponentialRampToValueAtTime(.001, t + 1.3); s.connect(f).connect(g).connect(ctx.destination); s.start(t); s.stop(t + 1.4); note(t, 'sawtooth', 70, 1.2, .5, 40); }
  else if (kind === 'splash') { const s = ctx.createBufferSource(); s.buffer = audio.noise; const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(3000, t); f.frequency.exponentialRampToValueAtTime(300, t + 1); const g = ctx.createGain(); g.gain.setValueAtTime(.7, t); g.gain.exponentialRampToValueAtTime(.001, t + 1.1); s.connect(f).connect(g).connect(ctx.destination); s.start(t); s.stop(t + 1.2); }
  else if (kind === 'ding') { note(t, 'sine', 1318, .6, .22); note(t + .28, 'sine', 1046, .8, .22); }
  else if (kind === 'pling') { note(t, 'triangle', 1320, .15, .25); note(t + .07, 'triangle', 1760, .2, .2); }
  else if (kind === 'thunk') note(t, 'square', 140, .12, .25, 60);
  else if (kind === 'swoosh') { const s = ctx.createBufferSource(); s.buffer = audio.noise; const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 1800; const g = ctx.createGain(); g.gain.setValueAtTime(.25, t); g.gain.exponentialRampToValueAtTime(.001, t + .4); s.connect(f).connect(g).connect(ctx.destination); s.start(t); s.stop(t + .45); }
}
function scareFlash(text) { const el = $('scare'); el.textContent = text; el.style.opacity = 1; el.style.transform = 'scale(1.15)'; setTimeout(() => { el.style.opacity = 0; el.style.transform = 'scale(1)'; }, 650); shake = 1; sfx('scream'); }
// track helpers
function sideOf(t) { return new V3(t.z, 0, -t.x).normalize(); }
function ribbon(curve, n, halfW, y0, m, parent) { // flat strip along a curve
  const pos = [], idx = []; for (let k = 0; k <= n; k++) { const u = k / n, p = curve.getPointAt(u), s = sideOf(curve.getTangentAt(u)); pos.push(p.x - s.x * halfW, p.y + y0, p.z - s.z * halfW, p.x + s.x * halfW, p.y + y0, p.z + s.z * halfW); if (k < n) { const a = k * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); } }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); const me = new THREE.Mesh(g, m); me.receiveShadow = true; parent.add(me); return me;
}
function wall(curve, n, off, h, m, parent) { // vertical strip at a side offset
  const pos = [], idx = []; for (let k = 0; k <= n; k++) { const u = k / n, p = curve.getPointAt(u), s = sideOf(curve.getTangentAt(u)); pos.push(p.x + s.x * off, p.y, p.z + s.z * off, p.x + s.x * off, p.y + h, p.z + s.z * off); if (k < n) { const a = k * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); } }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); const me = new THREE.Mesh(g, m); me.castShadow = true; parent.add(me); return me;
}
function rails(curve, n, gauge, m, parent) { for (const sgn of [-1, 1]) { const pts = []; for (let k = 0; k <= n; k++) { const u = k / n, p = curve.getPointAt(u), s = sideOf(curve.getTangentAt(u)); pts.push(new V3(p.x + s.x * gauge * sgn, p.y, p.z + s.z * gauge * sgn)); } parent.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, curve.closed), n, .09, 6, curve.closed), m)); } }
function supports(curve, every, m, parent, minY = 1.5) { const L = curve.getLength(); for (let d = 0; d < L; d += every) { const p = curve.getPointAt(d / L); if (p.y > minY) cyl(.18, .26, p.y - .2, m, p.x, (p.y - .2) / 2, p.z, parent, 8); } }
function makeRide(id, pts, o) {
  const curve = new THREE.CatmullRomCurve3(pts, !!o.closed, 'centripetal'); curve.arcLengthDivisions = 600;
  const rd = { id, curve, len: curve.getLength(), ...o }; rides[id] = rd; return rd;
}
function startRide(id) {
  const rd = rides[id]; const me = player; if (ride || mini || me.mode !== 'foot') return;
  if (rd.price && !pay(rd.price)) return;
  const begin = () => { if (rd.loc) applyLocation(rd.loc); ride = { rd, d: 0, v: rd.v0 || 5, fired: new Set() }; rd.cart.visible = true; me.ch.play('idle'); toast(rd.hello, '#19e3c6'); };
  rd.loc ? fade(begin) : begin();
}
function endRide() {
  const rd = ride.rd; ride = null; camOverride = null; rd.cart.visible = !!rd.cartStays; player.ch.root.visible = true;
  const done = () => { if (rd.loc) applyLocation('out'); player.pos.copy(rd.exit); player.y = 0; player.vy = 0; stats.fun = Math.min(100, stats.fun + (rd.fun || 10)); toast(`${rd.bye} Spaß +${rd.fun || 10}`, '#7dffb0'); };
  rd.loc ? fade(done) : done();
}
function updateRide(dt) {
  const r = ride, rd = r.rd, me = player; const u0 = Math.min(1, r.d / rd.len); const p0 = rd.curve.getPointAt(u0);
  r.v = rd.speed ? rd.speed(u0, p0, r.v, dt) : 6; r.d += r.v * dt; const u = Math.min(1, r.d / rd.len);
  const p = rd.curve.getPointAt(u), t = rd.curve.getTangentAt(u);
  rd.cart.position.copy(p); rd.cart.lookAt(p.clone().add(t)); if (rd.cartRoll) rd.cart.rotateZ(rd.cartRoll);
  me.pos.set(p.x, 0, p.z); me.y = p.y + (rd.seat || .3); me.yaw = Math.atan2(t.x, t.z); me.ch.play('idle'); me.ch.root.visible = camFar;
  for (const ev of rd.events || []) if (u >= ev.u && !r.fired.has(ev)) { r.fired.add(ev); ev.fn(); }
  const eye = p.clone().add(new V3(0, (rd.seat || .3) + 1.35, 0)), ahead = eye.clone().addScaledVector(t, 8);
  camOverride = camFar ? { pos: p.clone().addScaledVector(t, -9).add(new V3(0, 5, 0)), look: p.clone().add(new V3(0, 1, 0)), fov: 65 } : { pos: eye.addScaledVector(t, -.6), look: ahead, fov: 78 };
  if (u >= 1 || (rd.closed && r.d >= rd.len)) endRide();
}
// monsters for the scare moments
function makeMonster(skin = '#6b8f5a') {
  const g = new THREE.Group(); const sk = mat(skin, { roughness: .8 }); const eye = new THREE.MeshStandardMaterial({ color: '#ff0000', emissive: '#ff2200', emissiveIntensity: 4 });
  const head = new THREE.Mesh(new THREE.SphereGeometry(1.1, 18, 14), sk); head.scale.set(1, 1.15, .9); head.position.y = 3; g.add(head);
  for (const s of [-1, 1]) { const e = new THREE.Mesh(new THREE.SphereGeometry(.18, 10, 8), eye); e.position.set(s * .38, 3.25, .88); g.add(e); const arm = cyl(.18, .12, 2.6, sk, s * 1.3, 2.2, .5, g, 8); arm.rotation.x = -1.1; arm.rotation.z = s * .5; for (let f = 0; f < 3; f++) { const cl = new THREE.Mesh(new THREE.ConeGeometry(.06, .5, 6), mat('#f3efe0')); cl.position.set(s * 1.55 + (f - 1) * .12, 2.6, 1.6); cl.rotation.x = 1.4; g.add(cl); } }
  const mouth = box(.9, .35, .3, mat('#1a0000'), 0, 2.6, .85, g); for (let k = -3; k <= 3; k++) { const th = new THREE.Mesh(new THREE.ConeGeometry(.06, .22, 5), mat('#fff8e7')); th.position.set(k * .12, 2.72, .98); th.rotation.x = Math.PI; g.add(th); } void mouth;
  cyl(.7, .9, 2, sk, 0, 1, 0, g, 12); return g;
}
function makeGhost() { const g = new THREE.Group(); const m = new THREE.MeshStandardMaterial({ color: '#f4f8ff', emissive: '#9fc7ff', emissiveIntensity: .5, transparent: true, opacity: .82, side: THREE.DoubleSide });
  const b = new THREE.Mesh(new THREE.CylinderGeometry(.5, 1.0, 2.2, 16, 1, true), m); b.position.y = 1.1; g.add(b); const h = new THREE.Mesh(new THREE.SphereGeometry(.55, 16, 12), m); h.position.y = 2.25; g.add(h);
  for (const s of [-1, 1]) { const e = new THREE.Mesh(new THREE.SphereGeometry(.1, 8, 6), mat('#000')); e.position.set(s * .2, 2.3, .48); g.add(e); } const mo = new THREE.Mesh(new THREE.SphereGeometry(.13, 8, 6), mat('#000')); mo.scale.y = 1.6; mo.position.set(0, 2.02, .5); g.add(mo); return g; }
function makeSkeleton() { const g = new THREE.Group(); const bn = mat('#efe9d8', { roughness: .6 });
  const sk = new THREE.Mesh(new THREE.SphereGeometry(.32, 14, 10), bn); sk.position.y = 1.95; g.add(sk); for (const s of [-1, 1]) { const e = new THREE.Mesh(new THREE.SphereGeometry(.08, 8, 6), new THREE.MeshStandardMaterial({ color: '#0f0', emissive: '#3f3', emissiveIntensity: 3 })); e.position.set(s * .12, 2.0, .27); g.add(e); }
  cyl(.04, .04, .9, bn, 0, 1.35, 0, g, 6); for (let k = 0; k < 5; k++) { const rb2 = new THREE.Mesh(new THREE.TorusGeometry(.22 - k * .015, .025, 6, 16, Math.PI * 1.6), bn); rb2.position.y = 1.65 - k * .12; rb2.rotation.x = Math.PI / 2; g.add(rb2); }
  for (const s of [-1, 1]) { const a = cyl(.035, .035, .9, bn, s * .32, 1.3, .2, g, 6); a.rotation.x = -.9; const l = cyl(.04, .04, 1, bn, s * .14, .5, 0, g, 6); void l; void a; } return g; }
function cartMesh(col, w = 1.6, l = 2.4, log) { const g = new THREE.Group(); const m = log ? mat('#7a5230', { roughness: .9 }) : physMat({ color: col, metalness: .4, roughness: .3, clearcoat: 1 });
  box(w, .5, l, m, 0, .35, 0, g); box(w, .7, .15, m, 0, .8, -l / 2 + .1, g); box(w - .3, .35, .5, mat('#222'), 0, .7, 0, g); if (!log) box(w, .12, .2, mat('#ffd166', { emissive: '#ffb347', emissiveIntensity: .8 }), 0, .6, l / 2, g); g.visible = false; scene.add(g); return g; }
function stringLights(a, b, n, parent) { const cols = ['#ff3d8b', '#ffd166', '#19e3c6', '#7b5cff']; for (let k = 0; k <= n; k++) { const t = k / n; const p = a.clone().lerp(b, t); p.y -= Math.sin(t * Math.PI) * 1.2; const s = new THREE.Mesh(new THREE.SphereGeometry(.12, 8, 6), new THREE.MeshStandardMaterial({ color: cols[k % 4], emissive: cols[k % 4], emissiveIntensity: 2 })); s.position.copy(p); parent.add(s); } }
function signBoard(text, sub, x, y, z, rotY, parent, bg = '#1a1030', fg = '#ffd166') { const m = new THREE.MeshStandardMaterial({ map: signTex(text, sub, bg, fg, true), emissive: '#fff', emissiveIntensity: .3 }); m.emissiveMap = m.map; const s = new THREE.Mesh(new THREE.PlaneGeometry(8, 2), m); s.position.set(x, y, z); s.rotation.y = rotY; parent.add(s); return s; }

function buildFunPark() {
  const P = new THREE.Group(); P.name = 'funpark'; scene.add(P);
  const steel = mat('#d8dde3', { metalness: .8, roughness: .3 }), red = mat('#d62839', { roughness: .5 }), wood = mat('#8a6a48', { roughness: .9 });
  const waterM = physMat({ color: '#2bb6d6', roughness: .05, normalMap: waterN, normalScale: new THREE.Vector2(.4, .4), clearcoat: 1, emissive: '#0a4a5a', emissiveIntensity: .25, side: THREE.DoubleSide });
  // entrance arch + plaza paths
  const plaza = new THREE.Mesh(new THREE.PlaneGeometry(165, 70), new THREE.MeshStandardMaterial({ map: plazaTex.clone(), roughness: 1 })); plaza.material.map.repeat.set(12, 5); plaza.material.map.needsUpdate = true; regGround(plaza.material, snowTex);
  plaza.rotation.x = -Math.PI / 2; plaza.position.set(865, .02, 0); plaza.receiveShadow = true; P.add(plaza);
  for (const s of [-1, 1]) { box(1.2, 9, 1.2, red, 786, 4.5, s * 6, P); addBoxC('out', 786, s * 6, .7, .7); } box(1.2, 1.6, 13.2, red, 786, 9.4, 0, P);
  signBoard('NEON-PARK', 'Achterbahn · Wildwasser · Geisterbahn', 785.3, 8, 0, -Math.PI / 2, P, '#1a1030', '#ff3d8b');
  stringLights(new V3(786, 9, -6), new V3(830, 7, -30), 24, P); stringLights(new V3(786, 9, 6), new V3(830, 7, 30), 24, P); stringLights(new V3(830, 7, -30), new V3(900, 7, -30), 30, P); stringLights(new V3(830, 7, 30), new V3(900, 7, 30), 30, P);
  // ---- roller coaster (north)
  {
    const pts = [[800, 1.5, -48], [825, 1.5, -48], [850, 12, -52], [872, 28, -58], [888, 30, -64], [902, 22, -70], [915, 3.5, -80], [930, 14, -98], [935, 18, -115], [922, 14, -132], [895, 5, -140], [865, 15, -136], [842, 22, -122], [822, 6, -112], [803, 12, -96], [792, 4, -78], [790, 2, -62]].map(a => new V3(...a));
    const rd = makeRide('coaster', pts, { closed: true, v0: 4, price: 5, seat: .3, fun: 25, hello: 'Achterbahn! Festhalten!', bye: 'Was für eine Fahrt!', exit: new V3(812, 0, -42),
      speed: (u, p, v, dt) => { if (u < .2) return 5; if (u > .94) return Math.max(4, v - 10 * dt); return clamp(Math.sqrt(2 * 9.81 * Math.max(.6, 31 - p.y)) * .93, 5, 29); },
      events: [{ u: .27, fn: () => { sfx('swoosh'); toast('AAAAAH!', '#ff3d8b'); shake = .6; } }, { u: .56, fn: () => sfx('swoosh') }] });
    rails(rd.curve, 400, .55, steel, P); supports(rd.curve, 7, mat('#4a5560', { metalness: .6 }), P);
    const L = rd.len; for (let d = 0; d < L; d += 1.6) { const u = d / L, p = rd.curve.getPointAt(u), t = rd.curve.getTangentAt(u); const tie = box(1.4, .1, .22, mat('#5b4636'), p.x, p.y - .12, p.z, P); tie.lookAt(p.clone().add(t)); tie.castShadow = false; }
    box(30, .6, 5, wood, 812, .3, -48, P); box(30, .2, 6, red, 812, 4.2, -48, P); for (const x of [798, 812, 826]) for (const s of [-1, 1]) cyl(.15, .15, 4, steel, x, 2.2, -48 + s * 2.8, P, 8);
    signBoard('ACHTERBAHN', 'Looping-Express · 5 €', 812, 5.6, -45.3, 0, P);
    rd.cart = cartMesh('#ff3d8b'); interacts.push({ loc: 'out', pos: new V3(812, 0, -43.5), r: 3, label: 'Achterbahn fahren (5 €)', fn: () => startRide('coaster') });
  }
  // ---- log flume with scare moments (south)
  {
    const pts = [[800, .5, 52], [830, .5, 58], [858, .5, 70], [884, .5, 84], [906, .5, 96], [928, .5, 112], [934, .5, 132], [910, .5, 142], [880, 7, 140], [855, 15, 132], [838, 15, 124], [822, 7, 112], [810, .6, 100], [800, .5, 84], [797, .5, 66]].map(a => new V3(...a));
    const rd = makeRide('flume', pts, { closed: false, v0: 5, price: 5, seat: .2, fun: 25, hello: 'Wildwasserbahn! Es wird nass… und gruselig.', bye: 'Klatschnass!', exit: new V3(806, 0, 46), cartRoll: 0,
      speed: (u, p, v, dt) => { if (u > .5 && u < .68) return 4; if (u > .7 && u < .86) return clamp(v + 14 * dt, 5, 22); return Math.max(5.5, v - 8 * dt); },
      events: [{ u: .22, fn: () => { scareFlash('BUUUH!'); popMonster(flMon1); } }, { u: .43, fn: () => { scareFlash('GRRRAAH!'); popMonster(flMon2); } }, { u: .86, fn: () => { sfx('splash'); shake = 1; splash(rides.flume.curve.getPointAt(.87)); toast('PLATSCH!', '#2bb6d6'); } }] });
    const c = rd.curve; ribbon(c, 260, 1.3, .15, waterM, P); wall(c, 260, -1.5, .9, wood, P); wall(c, 260, 1.5, .9, wood, P); ribbon(c, 260, 1.6, -.05, mat('#6d5138'), P); supports(c, 4, wood, P, 1);
    rd.cart = cartMesh('#7a5230', 1.5, 2.6, true);
    // tunnel (scare 1) + rock
    const a = new V3(864, 0, 73), b = new V3(895, 0, 90), mid = a.clone().lerp(b, .5), len = a.distanceTo(b);
    const tun = new THREE.Mesh(new THREE.CylinderGeometry(3.6, 3.6, len, 20, 1, true, 0, Math.PI), new THREE.MeshStandardMaterial({ color: '#4a4038', roughness: 1, side: THREE.DoubleSide }));
    tun.rotation.order = 'YXZ'; tun.rotation.y = Math.atan2(b.x - a.x, b.z - a.z); tun.rotation.x = Math.PI / 2; tun.rotation.z = -Math.PI / 2; tun.position.copy(mid); P.add(tun);
    signBoard('WILDWASSER', 'Mit Schreckmomenten · 5 €', 806, 4, 49, Math.PI, P, '#0b2d3a', '#2bb6d6');
    flMon1 = makeMonster(); flMon1.position.copy(c.getPointAt(.235)).add(sideOf(c.getTangentAt(.235)).multiplyScalar(2.2)); flMon1.lookAt(c.getPointAt(.2)); flMon1.scale.setScalar(.01); P.add(flMon1);
    flMon2 = makeMonster('#3d5c7a'); flMon2.position.copy(c.getPointAt(.45)).add(sideOf(c.getTangentAt(.45)).multiplyScalar(-2.4)); flMon2.position.y = -1; flMon2.lookAt(c.getPointAt(.41)); flMon2.scale.setScalar(.01); P.add(flMon2);
    interacts.push({ loc: 'out', pos: new V3(802, 0, 47), r: 3, label: 'Wildwasserbahn fahren (5 €)', fn: () => startRide('flume') });
  }
  // ---- water slide into a pool
  {
    const tx = 930, tz = -14, H = 14; box(4, H, 4, mat('#f2f2f2'), tx, H / 2, tz, P); addBoxC('out', tx, tz, 2.2, 2.2); box(5, .3, 5, mat('#19e3c6'), tx, H + .15, tz, P);
    const pts = []; for (let k = 0; k <= 40; k++) { const a = k / 40 * Math.PI * 4; pts.push(new V3(tx + Math.cos(a) * 6, H - k / 40 * 10, tz + Math.sin(a) * 6)); } pts.push(new V3(tx - 2, 2.4, tz + 12), new V3(tx - 3, .9, tz + 22));
    const rd = makeRide('slide', pts, { closed: false, v0: 6, seat: .1, fun: 15, hello: 'Wasserrutsche! Juhuuu!', bye: 'Platsch, im Pool gelandet!', exit: new V3(tx + 6, 0, tz + 30),
      speed: (u, p, v, dt) => clamp(v + 6 * dt, 6, 16), events: [{ u: .985, fn: () => { sfx('splash'); splash(new V3(tx - 3, .6, tz + 23)); } }] });
    const tube = new THREE.Mesh(new THREE.TubeGeometry(rd.curve, 200, 1.1, 14, false), physMat({ color: '#ffb347', roughness: .2, clearcoat: 1, side: THREE.DoubleSide, transparent: true, opacity: .9 })); tube.geometry.translate(0, .9, 0); P.add(tube);
    supports(rd.curve, 5, steel, P, 2); const pool = new THREE.Mesh(new THREE.PlaneGeometry(14, 12), waterM); pool.rotation.x = -Math.PI / 2; pool.position.set(tx - 3, .3, tz + 25); P.add(pool); box(15, .35, 13, mat('#e8eef2'), tx - 3, .1, tz + 25, P);
    rd.cart = new THREE.Group(); rd.cart.visible = false; scene.add(rd.cart);
    signBoard('WASSERRUTSCHE', 'Gratis', tx - 4, 3, tz - 2.2, 0, P, '#073b4c', '#ffb347');
    interacts.push({ loc: 'out', pos: new V3(tx - 4, 0, tz + 3), r: 3, label: 'Wasserrutsche (hoch und rutschen)', fn: () => startRide('slide') });
  }
  // ---- Ferris wheel (ride) + carousel
  {
    const cx = 818, cz = 4, cy = 17, R = 14, wg = new THREE.Group(); wg.position.set(cx, cy, cz); P.add(wg);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(R, .25, 8, 64), steel); rim.rotation.y = Math.PI / 2; wg.add(rim); const rim2 = rim.clone(); rim2.position.x = 1.2; wg.add(rim2);
    for (let k = 0; k < 16; k++) { const a = k / 16 * Math.PI * 2; const sp = cyl(.07, .07, R, steel, .6, Math.sin(a) * R / 2, Math.cos(a) * R / 2, wg, 6); sp.rotation.x = a; const bulb = new THREE.Mesh(new THREE.SphereGeometry(.22, 8, 6), new THREE.MeshStandardMaterial({ color: '#ffd166', emissive: ['#ff3d8b', '#ffd166', '#19e3c6'][k % 3], emissiveIntensity: 2.5 })); bulb.position.set(0, Math.sin(a) * R, Math.cos(a) * R); wg.add(bulb); }
    for (const s of [-1, 1]) for (const d of [-1, 1]) { const leg = cyl(.3, .4, cy + 1, mat('#4a5560', { metalness: .6 }), cx + s * 1.8, cy / 2, cz + d * 6, P, 8); leg.rotation.x = -d * .36; } addBoxC('out', cx, cz, 2.5, 7);
    const gond = []; for (let k = 0; k < 10; k++) { const gg = new THREE.Group(); box(1.6, 1.4, 1.6, mat(['#ff3d8b', '#19e3c6', '#ffd166', '#7b5cff'][k % 4]), 0, -1.2, 0, gg); P.add(gg); gond.push(gg); }
    spinners.push(dt => { wg.rotation.x += dt * .12; gond.forEach((gg, k) => { const a = wg.rotation.x + k / 10 * Math.PI * 2; gg.position.set(cx + .6, cy + Math.sin(a) * R, cz + Math.cos(a) * R); }); });
    const pts = []; for (let k = 0; k <= 48; k++) { const a = -Math.PI / 2 + k / 48 * Math.PI * 2; pts.push(new V3(cx - 1.4, cy + Math.sin(a) * R - 1.2, cz + Math.cos(a) * R)); }
    const rd = makeRide('wheel', pts, { closed: false, v0: 2.4, price: 3, seat: -.9, fun: 10, hello: 'Riesenrad: genieß die Aussicht!', bye: 'Schöne Aussicht, oder?', exit: new V3(cx - 6, 0, cz), speed: () => 2.6 });
    rd.cart = new THREE.Group(); box(1.8, .2, 1.8, mat('#ffd166'), 0, -1.1, 0, rd.cart); rd.cart.visible = false; scene.add(rd.cart);
    signBoard('RIESENRAD', '3 €', cx - 3.5, 3, cz - 8, -Math.PI / 2, P);
    interacts.push({ loc: 'out', pos: new V3(cx - 5, 0, cz), r: 3, label: 'Riesenrad fahren (3 €)', fn: () => startRide('wheel') });
    // carousel
    const kg = new THREE.Group(); kg.position.set(850, 0, -18); P.add(kg); cyl(7, 7, .5, mat('#f4e3c1'), 0, .25, 0, kg, 32); const roof = new THREE.Mesh(new THREE.ConeGeometry(7.6, 3, 24), mat('#d62839')); roof.position.y = 6; kg.add(roof); cyl(.4, .4, 6, mat('#ffd166', { metalness: .8 }), 0, 3, 0, kg, 12);
    for (let k = 0; k < 8; k++) { const a = k / 8 * Math.PI * 2; const pole = cyl(.06, .06, 4, mat('#ffd166', { metalness: .9 }), Math.cos(a) * 5, 2.5, Math.sin(a) * 5, kg, 6); void pole; const horse = box(.5, .8, 1.5, mat(['#ffffff', '#ffb347', '#19e3c6', '#ff3d8b'][k % 4]), Math.cos(a) * 5, 1.6, Math.sin(a) * 5, kg); horse.rotation.y = -a; }
    addBoxC('out', 850, -18, 7, 7); spinners.push((dt, t) => { kg.rotation.y += dt * .6; kg.children.forEach((ch, i) => { if (i > 3 && ch.geometry?.type === 'BoxGeometry') ch.position.y = 1.6 + Math.sin(t * 2 + i) * .4; }); });
  }
  // ---- shooting gallery (rubber ducks)
  {
    const bx = 858, bz = 22, g = new THREE.Group(); g.position.set(bx, 0, bz); P.add(g);
    box(.4, 4, 12, mat('#2b1b4a'), 6, 2, 0, g); for (const s of [-1, 1]) box(6.4, 4, .4, mat('#2b1b4a'), 3, 2, s * 6, g); box(6.6, .3, 12.4, mat('#d62839'), 3, 4.1, 0, g);
    box(1.2, 1.1, 12, mat('#ffd166'), -.2, .55, 0, g); box(.2, .15, 11, steel, 5.2, 1.3, 0, g); box(.2, .15, 11, steel, 5.2, 2.2, 0, g);
    signBoard('SCHIESSBUDE', 'Gummienten · 3 €', 3, 4.9, -0, -Math.PI / 2, g, '#2b1b4a', '#ffd166').position.x = -.2;
    addBoxC('out', bx + 3, bz, 3.3, 6.2);
    const ducks = []; const dm = new THREE.MeshStandardMaterial({ color: '#ffd400', roughness: .4 });
    for (let k = 0; k < 10; k++) { const d = new THREE.Group(); const body = new THREE.Mesh(new THREE.SphereGeometry(.32, 14, 10), dm); body.scale.set(1, .8, 1.25); d.add(body); const hd = new THREE.Mesh(new THREE.SphereGeometry(.2, 12, 8), dm); hd.position.set(0, .3, .22); d.add(hd); const bk = new THREE.Mesh(new THREE.ConeGeometry(.08, .2, 8), mat('#ff7a00')); bk.rotation.x = Math.PI / 2; bk.position.set(0, .28, .44); d.add(bk);
      d.userData = { row: k % 2, ph: k / 5 * 11 }; d.rotation.y = -Math.PI / 2; g.add(d); ducks.push(d); }
    const moveDucks = t => ducks.forEach(d => { if (d.userData.downT > 0) return; const z = ((d.userData.ph + t * (d.userData.row ? 2.2 : -1.6)) % 11 + 11) % 11 - 5.5; d.position.set(5.0, d.userData.row ? 2.55 : 1.65, z); });
    spinners.push((dt, t) => { moveDucks(t); ducks.forEach(d => { if (d.userData.downT > 0) { d.userData.downT -= dt; d.rotation.z = Math.min(Math.PI / 2, d.rotation.z + dt * 8); if (d.userData.downT <= 0) d.rotation.z = 0; } }); });
    interacts.push({ loc: 'out', pos: new V3(bx - 2, 0, bz), r: 3, label: 'Schießbude: Gummienten (3 €)', fn: () => startMini('ducks', { g, ducks, eye: new V3(bx - 2.2, 1.75, bz), look: new V3(bx + 5, 2, bz) }) });
  }
  // ---- archery
  {
    const ax = 872, az = 24, tx = 900; box(1, .1, 5, wood, ax, .05, az, P); box(30, .02, 6, mat('#7fb257'), (ax + tx) / 2, .03, az, P);
    const tg = new THREE.Group(); tg.position.set(tx, 1.7, az); tg.rotation.y = -Math.PI / 2; P.add(tg);
    const ringCols = ['#ffffff', '#ffffff', '#1a1a1a', '#1a1a1a', '#1e88e5', '#1e88e5', '#e53935', '#e53935', '#ffd400', '#ffd400'];
    for (let k = 0; k < 10; k++) { const r0 = (10 - k) * .09; const disk = new THREE.Mesh(new THREE.CircleGeometry(r0, 40), mat(ringCols[k], { roughness: .7 })); disk.position.z = .01 + k * .003; tg.add(disk); }
    const stand = cyl(.08, .08, 1.7, wood, tx + .2, .85, az, P, 6); void stand; box(.2, .2, 2, wood, tx + .3, .1, az, P); addBoxC('out', tx, az, .6, 1);
    signBoard('BOGENSCHIESSEN', '6 Pfeile · 3 €', ax - 1.5, 3, az - 3.5, 0, P, '#14301a', '#7dffb0');
    interacts.push({ loc: 'out', pos: new V3(ax, 0, az), r: 2.6, label: 'Bogenschießen (3 €)', fn: () => startMini('archery', { tg, center: new V3(tx, 1.7, az), eye: new V3(ax - 1.5, 1.75, az + .6), look: new V3(tx, 1.7, az) }) });
  }
  // ---- ghost train: spooky facade outside, the ride itself in a dark hall
  {
    const gx = 892, gz = -18, g = new THREE.Group(); g.position.set(gx, 0, gz); P.add(g);
    const dk = mat('#231a2e', { roughness: .9 }); box(22, 9, 14, dk, 0, 4.5, 0, g); addBoxC('out', gx, gz, 11, 7);
    for (const x of [-9, -3, 3, 9]) { const t = new THREE.Mesh(new THREE.ConeGeometry(1.6, 5, 4), dk); t.position.set(x, 11, -2); g.add(t); }
    const door = box(4, 5, .3, mat('#000', { emissive: '#3a0000', emissiveIntensity: 1 }), 0, 2.5, 7.05, g); void door;
    const fm = new THREE.MeshStandardMaterial({ map: signTex('GEISTERBAHN', 'Nur für Mutige · 5 €', '#0a0008', '#8bff6b', true), emissive: '#fff', emissiveIntensity: .45 }); fm.emissiveMap = fm.map; const sg = new THREE.Mesh(new THREE.PlaneGeometry(12, 3), fm); sg.position.set(0, 7, 7.1); g.add(sg);
    const sk = makeSkeleton(); sk.scale.setScalar(2.4); sk.position.set(-7, 0, 7.6); g.add(sk); const gh = makeGhost(); gh.position.set(7, 4, 7.8); g.add(gh); spinners.push((dt, t) => { gh.position.y = 4 + Math.sin(t * 1.5) * .6; sk.rotation.y = Math.sin(t) * .4; });
    for (const s of [-1, 1]) { const tq = cyl(.08, .1, 3, wood, s * 3, 1.5, 7.6, g, 6); void tq; const fl = new THREE.Mesh(new THREE.SphereGeometry(.25, 8, 6), new THREE.MeshStandardMaterial({ color: '#7dff5a', emissive: '#5aff3a', emissiveIntensity: 3 })); fl.position.set(s * 3, 3.1, 7.6); g.add(fl); }
    // the dark hall
    const r = room('geist', 7, 44, 32, 7, mat('#151018', { roughness: 1 }), new THREE.MeshStandardMaterial({ color: '#1d1622', side: THREE.BackSide, roughness: 1 }), [[0, 6, 0, '#5a0010', 18], [-12, 5, -8, '#1aff4a', 10], [12, 5, 8, '#3a5cff', 10]], true);
    r.dark = true;
    const W = (x, z) => at(r, x, z); const pts = [[18, .2, 14], [18, .2, 4], [10, .2, -2], [0, .2, -12], [-12, .2, -12], [-18, .2, -4], [-14, .2, 6], [-4, .2, 10], [6, .2, 6], [12, .2, -6], [16, .2, -13], [8, .2, -14.5], [-6, .2, -2], [-16, .2, 12], [-18, .2, 14]].map(a => W(a[0], a[2]).setY(a[1]));
    const rd = makeRide('ghost', pts, { closed: false, v0: 3, price: 5, seat: .3, fun: 20, loc: 'geist', hello: 'Geisterbahn… viel Glück.', bye: 'Du hast überlebt!', exit: new V3(gx, 0, gz + 9.5),
      speed: () => 3.2, events: [] });
    ribbon(rd.curve, 220, .7, .02, mat('#3a2a1a'), r.g.parent === scene ? scene : scene);
    rd.cart = cartMesh('#3b0a45');
    const scares = []; const addScare = (u, obj, txt, pop) => { const p = rd.curve.getPointAt(u), t = rd.curve.getTangentAt(Math.min(1, u + .02)); obj.position.copy(p).addScaledVector(t, 4).addScaledVector(sideOf(t), 1.3); obj.lookAt(p); obj.userData.home = obj.position.clone(); obj.scale.setScalar(pop ? .01 : 1); scene.add(obj); scares.push(obj); rd.events.push({ u, fn: () => { scareFlash(txt); if (pop) popMonster(obj); else lunge(obj); flickerT = 1.2; } }); };
    addScare(.1, makeSkeleton(), 'KNOCHEN!', true); addScare(.24, makeGhost(), 'BUUUUH!', false); addScare(.4, makeMonster('#4a2b5c'), 'GRAAAH!', true); addScare(.55, makeGhost(), 'HUUUAAH!', false); addScare(.7, makeMonster('#2b4a2b'), 'RAAARGH!', true); addScare(.86, makeSkeleton(), 'HAHAHA!', true);
    for (let k = 0; k < 14; k++) { const sp = new THREE.Group(); const b2 = new THREE.Mesh(new THREE.SphereGeometry(.35, 10, 8), mat('#111')); sp.add(b2); for (let l = 0; l < 8; l++) { const lg = cyl(.03, .02, .9, mat('#111'), Math.cos(l / 8 * 6.28) * .45, -.1, Math.sin(l / 8 * 6.28) * .45, sp, 4); lg.rotation.z = Math.cos(l / 8 * 6.28) * .9; lg.rotation.x = Math.sin(l / 8 * 6.28) * .9; } sp.position.copy(at(r, (Math.random() - .5) * 40, (Math.random() - .5) * 28)).setY(4 + Math.random() * 2); scene.add(sp); cyl(.01, .01, 3, mat('#ccc'), sp.position.x, sp.position.y + 1.6, sp.position.z, scene, 3); }
    for (let k = 0; k < 6; k++) { const cof = box(1, .6, 2.4, mat('#3a2414'), 0, 0, 0, r.g); cof.position.set((Math.random() - .5) * 38, .3, (Math.random() - .5) * 26); cof.rotation.y = Math.random() * 3; }
    for (let k = 0; k < 10; k++) { const gs = makeGhost(); gs.scale.setScalar(.8); gs.position.copy(at(r, (Math.random() - .5) * 40, (Math.random() - .5) * 28)).setY(1.5); scene.add(gs); const ph = Math.random() * 6; spinners.push((dt, t) => { gs.position.y = 1.5 + Math.sin(t * 1.3 + ph) * .7; gs.rotation.y += dt * .5; }); }
    spinners.push((dt, t) => { if (player.loc !== 'geist') return; flickerT = Math.max(0, flickerT - dt); iLights[0].intensity = flickerT > 0 ? (Math.random() < .5 ? 160 : 0) : 14 + Math.sin(t * 7) * 4 * (Math.random() < .03 ? 8 : 1); iLights[0].color.set(flickerT > 0 ? '#ffffff' : '#5a0010'); });
    interacts.push({ loc: 'out', pos: new V3(gx, 0, gz + 9.2), r: 3, label: 'Geisterbahn fahren (5 €)', fn: () => startRide('ghost') });
  }
}
let flickerT = 0;
const pops = [];
function popMonster(o) { pops.push({ o, t: 0, mode: 'pop' }); }
function lunge(o) { pops.push({ o, t: 0, mode: 'lunge' }); }
const splashes = [];
function splash(p) { const n = 60, pos = new Float32Array(n * 3), vel = []; for (let i = 0; i < n; i++) { pos.set([p.x, p.y + .3, p.z], i * 3); vel.push(new V3((Math.random() - .5) * 7, 4 + Math.random() * 6, (Math.random() - .5) * 7)); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); const pts = new THREE.Points(g, new THREE.PointsMaterial({ color: '#dff6ff', size: .35, transparent: true, opacity: .9, depthWrite: false })); scene.add(pts); splashes.push({ pts, vel, t: 0 }); }
function updatePark(dt) {
  const t = performance.now() / 1000; for (const f of spinners) f(dt, t);
  for (let i = pops.length - 1; i >= 0; i--) { const q = pops[i]; q.t += dt;
    if (q.mode === 'pop') { const s = q.t < .25 ? q.t / .25 * 1.15 : q.t < 2.2 ? 1 + Math.sin(q.t * 18) * .03 : Math.max(.01, 1 - (q.t - 2.2) * 2); q.o.scale.setScalar(s); if (q.t > 2.8) { q.o.scale.setScalar(.01); pops.splice(i, 1); } }
    else { const h = q.o.userData.home; const k = q.t < .5 ? q.t / .5 : Math.max(0, 1 - (q.t - .5)); const cam = camera.position; q.o.position.copy(h).lerp(cam, k * .7); if (q.t > 1.6) { q.o.position.copy(h); pops.splice(i, 1); } } }
  for (let i = splashes.length - 1; i >= 0; i--) { const sp = splashes[i]; sp.t += dt; const a = sp.pts.geometry.attributes.position; sp.vel.forEach((v, k) => { v.y -= 18 * dt; a.array[k * 3] += v.x * dt; a.array[k * 3 + 1] += v.y * dt; a.array[k * 3 + 2] += v.z * dt; }); a.needsUpdate = true; sp.pts.material.opacity = Math.max(0, .9 - sp.t * .6); if (sp.t > 1.6) { scene.remove(sp.pts); splashes.splice(i, 1); } }
  if (mini) mini.update(dt);
}
// ---- mini games (shooting gallery, archery): click / tap to shoot
const _ray = new THREE.Raycaster(), _ndc = new THREE.Vector2();
function startMini(kind, o) {
  if (mini || ride || player.mode !== 'foot') return; if (!pay(3)) return;
  const el = $('mini'); el.style.display = 'block'; document.body.classList.add('aiming'); camOverride = { pos: o.eye, look: o.look, fov: kind === 'archery' ? 40 : 55 };
  if (kind === 'ducks') {
    mini = { kind, o, time: 30, score: 0, update(dt) { this.time -= dt; $('miniTxt').textContent = `Treffer: ${this.score} · Zeit: ${Math.ceil(this.time)} s`; if (this.time <= 0) endMini(); },
      shoot(nx, ny) { sfx('thunk'); _ndc.set(nx, ny); _ray.setFromCamera(_ndc, camera); const hits = _ray.intersectObjects(o.ducks, true); if (hits.length) { let d = hits[0].object; while (d.parent && !o.ducks.includes(d)) d = d.parent; if (!(d.userData.downT > 0)) { d.userData.downT = 2.5; this.score++; sfx('pling'); } } } };
    toast('Triff so viele Gummienten wie möglich! Klicken oder tippen.', '#ffd166');
  } else {
    const arrows = [];
    mini = { kind, o, left: 6, score: 0, wind: (Math.random() - .5) * .5, flying: null, update(dt) {
        $('miniTxt').textContent = `Pfeile: ${this.left} · Punkte: ${this.score} · Wind: ${this.wind > 0 ? '→' : '←'} ${Math.abs(this.wind * 10).toFixed(1)}`;
        if (this.flying) { const f = this.flying; f.t += dt / .55; const k = Math.min(1, f.t); f.m.position.lerpVectors(f.a, f.b, k); f.m.position.y += Math.sin(k * Math.PI) * .35; if (k >= 1) { this.flying = null; sfx('thunk'); this.score += f.pts; toast(f.pts ? `${f.pts} Punkte!` : 'Daneben!', f.pts >= 8 ? '#ffd400' : '#fff'); if (this.left <= 0) setTimeout(endMini, 900); } } },
      shoot(nx, ny) { if (this.flying || this.left <= 0) return; _ndc.set(nx, ny); _ray.setFromCamera(_ndc, camera); const plane = new THREE.Plane(new V3(-1, 0, 0), o.center.x); const hit = new V3(); if (!_ray.ray.intersectPlane(plane, hit)) return;
        hit.z += this.wind + (Math.random() - .5) * .08; hit.y -= .06 + (Math.random() - .5) * .08; const dist = Math.hypot(hit.y - o.center.y, hit.z - o.center.z); const pts = dist < .9 ? Math.max(1, 10 - Math.floor(dist / .09)) : 0;
        const m = new THREE.Group(); const sh = cyl(.015, .015, .8, mat('#6b4a2b'), 0, 0, 0, m, 5); sh.rotation.z = Math.PI / 2; const tip = new THREE.Mesh(new THREE.ConeGeometry(.03, .1, 6), steelM); tip.rotation.z = -Math.PI / 2; tip.position.x = .44; m.add(tip); const fl = box(.12, .1, .01, mat('#e53935'), -.38, 0, 0, m); void fl;
        scene.add(m); arrows.push(m); this.left--; sfx('swoosh'); this.flying = { m, a: o.eye.clone().add(new V3(1, -.3, -.4)), b: new V3(o.center.x - .4, hit.y, hit.z), t: 0, pts }; this.wind = (Math.random() - .5) * .5; },
      cleanup() { arrows.forEach(a => scene.remove(a)); } };
    toast('Ziele auf die Scheibe und klicke oder tippe. Achte auf den Wind!', '#7dffb0');
  }
}
const steelM = new THREE.MeshStandardMaterial({ color: '#cfd6dc', metalness: .9, roughness: .3 });
function endMini() {
  if (!mini) return; const m = mini; mini = null; camOverride = null; $('mini').style.display = 'none'; document.body.classList.remove('aiming'); m.cleanup?.();
  const prize = m.kind === 'ducks' ? m.score * 2 : m.score; stats.cash += prize; stats.fun = Math.min(100, stats.fun + 10); toast(`${m.kind === 'ducks' ? m.score + ' Enten' : m.score + ' Punkte'}! Gewinn: ${fmt(prize)}`, '#7dffb0');
}
$('c').addEventListener('pointerdown', e => { if (!mini) return; const r = $('c').getBoundingClientRect(); mini.shoot((e.clientX - r.left) / r.width * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); });
$('miniQuit').onclick = endMini;

// ---------------------------------------------------------------- characters
const SKIN = ['#f1c27d', '#e0ac69', '#c68642', '#8d5524', '#ffdbac', '#a8693a'], HAIR = ['#2b1d14', '#4a2f1b', '#0e0e0e', '#b5895a', '#7a4b2a', '#d9c27a', '#8a8a8a'], PANTS = ['#1f2a44', '#2e2e2e', '#4b4f54', '#5a4632', '#253b2f', '#6b7280', '#2b3e5c'];
const capsule = (r, l, m, x, y, z, parent) => { const me = new THREE.Mesh(new THREE.CapsuleGeometry(r, l, 4, 10), m); me.position.set(x, y, z); me.castShadow = true; parent.add(me); return me; };
// faces: painted on a thin shell in front of the head (eyes with iris & highlight, brows, nose, lips, optional beard)
const faceCache = new Map();
function faceTex(o) {
  const key = JSON.stringify(o); if (faceCache.has(key)) return faceCache.get(key);
  const W = 256, H = 160, c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d');
  const ex = [W * .345, W * .655], ey = H * .42; g.save(); g.translate(W / 2, H / 2); g.scale(1.25, 1.18); g.translate(-W / 2, -H / 2);
  if (o.beard) { g.fillStyle = o.hair; g.globalAlpha = .85; g.beginPath(); g.ellipse(W / 2, H * .86, W * .2, H * .2, 0, 0, Math.PI); g.fill(); g.beginPath(); g.ellipse(W / 2, H * .76, W * .12, H * .05, 0, 0, 7); g.fill(); g.globalAlpha = 1; }
  if (o.blush) { g.fillStyle = 'rgba(230,110,110,.22)'; for (const x of ex) { g.beginPath(); g.ellipse(x + (x < W / 2 ? -6 : 6), H * .6, 16, 9, 0, 0, 7); g.fill(); } }
  for (const x of ex) {
    g.fillStyle = 'rgba(70,40,30,.18)'; g.beginPath(); g.ellipse(x, ey + 2, 19, 12, 0, 0, 7); g.fill();          // eye socket shade
    g.fillStyle = '#fbfbf7'; g.beginPath(); g.ellipse(x, ey, 15, 8.5, 0, 0, 7); g.fill();
    g.fillStyle = o.eye; g.beginPath(); g.arc(x, ey + .5, 7, 0, 7); g.fill(); g.fillStyle = 'rgba(0,0,0,.35)'; g.beginPath(); g.arc(x, ey + .5, 7, 0, 7); g.lineWidth = 1.5; g.stroke();
    g.fillStyle = '#0b0b0b'; g.beginPath(); g.arc(x, ey + .5, 3.4, 0, 7); g.fill(); g.fillStyle = '#fff'; g.beginPath(); g.arc(x + 2.4, ey - 2, 1.8, 0, 7); g.fill();
    g.strokeStyle = '#2a1a12'; g.lineWidth = o.lashes ? 3.4 : 2.2; g.beginPath(); g.ellipse(x, ey, 15.5, 9, 0, Math.PI * 1.05, Math.PI * 1.95); g.stroke();
    g.strokeStyle = o.hair; g.lineWidth = o.female ? 3.2 : 5.5; g.lineCap = 'round'; const s = x < W / 2 ? -1 : 1; g.beginPath(); g.moveTo(x - 16 * s, ey - 15); g.quadraticCurveTo(x, ey - 25, x + 17 * s, ey - 17 + (o.female ? -2 : 1)); g.stroke();
  }
  g.strokeStyle = 'rgba(90,50,35,.35)'; g.lineWidth = 2.2; g.beginPath(); g.moveTo(W / 2 - 3, ey + 6); g.quadraticCurveTo(W / 2 - 7, H * .6, W / 2 - 8, H * .64); g.quadraticCurveTo(W / 2, H * .68, W / 2 + 8, H * .64); g.stroke(); // nose
  g.fillStyle = 'rgba(90,50,35,.25)'; g.beginPath(); g.ellipse(W / 2, H * .655, 9, 3, 0, 0, 7); g.fill();
  const my = H * .79; g.fillStyle = o.lip; g.beginPath(); g.moveTo(W / 2 - 17, my); g.quadraticCurveTo(W / 2 - 6, my - 6, W / 2, my - 3); g.quadraticCurveTo(W / 2 + 6, my - 6, W / 2 + 17, my); g.quadraticCurveTo(W / 2, my + (o.smile ? 11 : 7), W / 2 - 17, my); g.fill();
  g.strokeStyle = 'rgba(60,20,20,.55)'; g.lineWidth = 1.6; g.beginPath(); g.moveTo(W / 2 - 16, my); g.quadraticCurveTo(W / 2, my + (o.smile ? 4 : 1.5), W / 2 + 16, my); g.stroke();
  g.restore(); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; faceCache.set(key, t); return t;
}
const shirtCache = new Map();
function shirtTex(base, kind, acc) {
  const key = base + kind + acc; if (shirtCache.has(key)) return shirtCache.get(key);
  const t = canvasTex(128, 128, (g, w, h) => { g.fillStyle = base; g.fillRect(0, 0, w, h); specks(g, w, h, 900, ['rgba(0,0,0,.05)', 'rgba(255,255,255,.05)'], 1, 1.5);
    if (kind === 1) { g.fillStyle = acc; for (let y = 0; y < h; y += 16) g.fillRect(0, y, w, 6); }
    else if (kind === 2) { g.fillStyle = acc; g.font = 'bold 22px "Russo One", sans-serif'; g.textAlign = 'center'; g.fillText(pick(['NEON', 'IRON', '★', 'BAY', 'CITY']), w * .25, h * .55); g.fillText('', 0, 0); }
    else if (kind === 3) { g.strokeStyle = acc; g.lineWidth = 2; for (let x = 0; x < w; x += 16) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); } for (let y = 0; y < h; y += 16) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); } }
    g.fillStyle = 'rgba(0,0,0,.18)'; g.fillRect(0, h - 6, w, 6); });
  shirtCache.set(key, t); return t;
}
function makeCharacter(shirt, rng = Math.random, gender, suit) {
  if (REAL.m.length + REAL.f.length) { const ch = makeRealCharacter(shirt, rng, gender, suit); ch.suit = !!suit; return regChar(ch); }
  const pc = makeProcCharacter(shirt, rng, gender); pc.setScarf = () => { }; pc.suit = !!suit; return regChar(pc);
}
function makeProcCharacter(shirt, rng = Math.random, gender) {
  const P = a => a[Math.floor(rng() * a.length)];
  const r0 = rng(), female = gender ? gender === 'f' : r0 < .5, skinCol = P(SKIN), hairCol = P(HAIR), shirtCol = shirt || P(['#e8e8e8', '#b23a48', '#3a6ea5', '#f2c14e', '#2a9d8f', '#ffffff', '#333', '#7b5cff', '#ff7a45', '#3d6b4a']);
  const skin = physMat({ color: skinCol, roughness: .55, sheen: .4, sheenColor: '#ffb8a0', sheenRoughness: .6 });
  const cloth = new THREE.MeshStandardMaterial({ color: '#ffffff', map: shirtTex(shirtCol, Math.floor(rng() * 4), P(['#ffffff', '#111111', '#ffd166', '#ff3d8b'])), roughness: .85 });
  const pants = new THREE.MeshStandardMaterial({ color: P(PANTS), roughness: .9 }), hair = new THREE.MeshStandardMaterial({ color: hairCol, roughness: .55, metalness: .05 }), shoe = mat(P(['#1a1a1a', '#f2f2f2', '#7a3b1f', '#c62828']), { roughness: .6 });
  const face = new THREE.MeshStandardMaterial({ map: faceTex({ eye: P(['#5b3a1e', '#3a6ea5', '#2e7d32', '#6b4a2b', '#4a4a4a']), hair: hairCol, lip: female ? P(['#c0505a', '#a8444c', '#d0707a']) : '#a8685e', female, lashes: female, smile: rng() < .6, beard: !female && rng() < .3, blush: female && rng() < .6 }), transparent: true, roughness: .6, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
  const root = new THREE.Group(); scene.add(root); const body = new THREE.Group(); root.add(body);
  const hips = new THREE.Group(); hips.position.y = .9; body.add(hips);
  const torso = capsule(.16, .3, cloth, 0, .33, 0, hips); torso.scale.set(1.05, 1, .62);
  box(.32, .16, .19, pants, 0, .02, 0, hips);
  cyl(.05, .055, .1, skin, 0, .66, 0, hips, 8);
  const head = new THREE.Mesh(new THREE.SphereGeometry(.112, 22, 16), skin); head.scale.set(.93, 1.12, 1.02); head.position.set(0, .79, .01); head.castShadow = true; hips.add(head);
  const fm = new THREE.Mesh(new THREE.SphereGeometry(.1135, 24, 16, Math.PI / 2 - 1.05, 2.1, .62, 1.55), face); fm.scale.copy(head.scale); fm.position.copy(head.position); hips.add(fm);
  for (const sx of [-1, 1]) { const ear = new THREE.Mesh(new THREE.SphereGeometry(.026, 8, 6), skin); ear.scale.set(.5, 1, .8); ear.position.set(sx * .104, .785, .0); hips.add(ear); }
  const nose = new THREE.Mesh(new THREE.ConeGeometry(.016, .045, 8), skin); nose.rotation.x = Math.PI / 2 + .25; nose.position.set(0, .785, .118); hips.add(nose);
  const style = female ? P(['long', 'pony', 'bun', 'long', 'bob']) : P(['short', 'short', 'buzz', 'spiky', 'bald', 'short']);
  if (style !== 'bald') { const hcap = new THREE.Mesh(new THREE.SphereGeometry(style === 'buzz' ? .116 : .121, 20, 10, 0, Math.PI * 2, 0, Math.PI / 1.85), hair); hcap.position.set(0, .812, -.008); hcap.scale.set(.97, 1.1, 1.08); hcap.rotation.x = -.28; hips.add(hcap); }
  if (style === 'long' || style === 'bob') { const back = capsule(.1, style === 'long' ? .2 : .06, hair, 0, style === 'long' ? .69 : .75, -.055, hips); back.scale.set(1.05, 1, .55); }
  if (style === 'pony') { const pt = capsule(.035, .16, hair, 0, .74, -.13, hips); pt.rotation.x = .5; }
  if (style === 'bun') { const bn = new THREE.Mesh(new THREE.SphereGeometry(.05, 10, 8), hair); bn.position.set(0, .9, -.07); hips.add(bn); }
  if (style === 'spiky') for (let k = 0; k < 7; k++) { const sp = new THREE.Mesh(new THREE.ConeGeometry(.03, .07, 5), hair); sp.position.set((k - 3) * .025, .905, -.01 + Math.abs(k - 3) * -.01); sp.rotation.x = -.3; hips.add(sp); }
  if (female) torso.scale.set(.95, 1, .66);
  box(.31, .03, .18, mat('#2a2018'), 0, .1, 0, hips); // belt
  const legs = [], arms = [];
  for (const sx of [-1, 1]) {
    const hip = new THREE.Group(); hip.position.set(sx * .09, 0, 0); hips.add(hip); capsule(.075, .32, pants, 0, -.22, 0, hip);
    const knee = new THREE.Group(); knee.position.y = -.44; hip.add(knee); capsule(.06, .32, pants, 0, -.2, 0, knee); box(.1, .07, .24, shoe, 0, -.42, .045, knee);
    const sh = new THREE.Group(); sh.position.set(sx * .22, .56, 0); hips.add(sh); capsule(.055, .22, cloth, 0, -.15, 0, sh);
    const el = new THREE.Group(); el.position.y = -.3; sh.add(el); capsule(.045, .2, skin, 0, -.13, 0, el); const hand = new THREE.Mesh(new THREE.SphereGeometry(.05, 8, 6), skin); hand.position.y = -.28; el.add(hand);
    legs.push({ hip, knee, sx }); arms.push({ sh, el, sx, hand });
  }
  let t = rng() * 10;
  const ch = { root, anim: 'idle', ts: 1,
    play(name, ts = 1) { ch.anim = name; ch.ts = ts; },
    mixer: { update(dt) {
      dt = animDt(ch, dt); if (!dt) return; if (bench.on) bench.mixers.add(ch); t += dt * Math.abs(ch.ts || 1); const a = ch.anim, dir = (ch.ts || 1) < 0 ? -1 : 1;
      let bob = 0;
      if (a === 'walk' || a === 'swim') { const ph = t * 5.2 * dir; legs.forEach((l, k) => { const s2 = Math.sin(ph + k * Math.PI); l.hip.rotation.x = s2 * .55; l.knee.rotation.x = Math.max(0, -Math.cos(ph + k * Math.PI)) * .8; }); arms.forEach((m, k) => { m.sh.rotation.x = -Math.sin(ph + k * Math.PI) * .45; m.sh.rotation.z = m.sx * .06; m.el.rotation.x = -.35; }); bob = Math.abs(Math.sin(ph)) * .04; }
      else if (a === 'dance') { const ph = t * 6.5; legs.forEach((l, k) => { const u = Math.max(0, Math.sin(ph + k * Math.PI)); l.hip.rotation.x = -u * .55; l.knee.rotation.x = u * 1.1; }); arms.forEach((m, k) => { m.sh.rotation.x = -2.7 + Math.sin(ph * 2 + k * Math.PI) * .45; m.sh.rotation.z = m.sx * (.45 + Math.sin(ph) * .35); m.el.rotation.x = -.7 + Math.sin(ph * 2) * .35; }); bob = Math.abs(Math.sin(ph)) * .1; body.rotation.y = Math.sin(ph * .5) * 1.1; }
      else if (a === 'jump') { const ph = t * 7; legs.forEach((l, k) => { l.hip.rotation.x = Math.sin(ph + k) * .25; l.knee.rotation.x = .3 + Math.sin(ph * 2) * .2; }); arms.forEach((m, k) => { m.sh.rotation.x = -2.5 + Math.sin(ph + k * 1.5) * .5; m.sh.rotation.z = m.sx * (.3 + Math.sin(ph) * .2); m.el.rotation.x = -.4; }); bob = Math.abs(Math.sin(ph)) * .09; body.rotation.y = Math.sin(ph * .5) * .3; }
      else { legs.forEach(l => { l.hip.rotation.x = 0; l.knee.rotation.x = 0; }); arms.forEach(m => { m.sh.rotation.x = Math.sin(t * 1.5) * .03; m.sh.rotation.z = m.sx * .08; m.el.rotation.x = -.12; }); bob = Math.sin(t * 2) * .006; body.rotation.y = 0; }
      if (a !== 'jump' && a !== 'dance') body.rotation.y = 0;
      body.position.y = bob;
      if (ch.setPose) { // simple-rig version of the poses
        ch.poseW = damp(ch.poseW, ch.pose ? 1 : 0, 6, dt); ch.actW = damp(ch.actW, ch.act ? 1 : 0, 5, dt); ch.poseT += dt;
        const w = ch.poseW, P = ch.pose || ch.lastPose;
        if (w > .002 && P !== 'stand') { const hip = P === 'stool' ? -1.2 : P === 'lounge' ? -1.25 : -1.5, kn = P === 'stool' ? 1.3 : P === 'lounge' ? 1.1 : 1.5; legs.forEach(l => { l.hip.rotation.x = lerp(l.hip.rotation.x, hip, w); l.knee.rotation.x = lerp(l.knee.rotation.x, kn, w); }); body.position.y += (P === 'stool' ? -.18 : P === 'lounge' ? -.55 : -.46) * w; if (P === 'lounge') body.rotation.x = .25 * w; else body.rotation.x = 0; } else body.rotation.x = 0;
        const A = ch.act || ch.lastAct;
        if (ch.actW > .002 && A) { const per = A === 'eat' ? 3.2 : A === 'smoke' ? 6 : 4.5, ph = (ch.poseT % per) / per, sip = ph > .55 && ph < .9 ? Math.sin((ph - .55) / .35 * Math.PI) : 0, m = arms[0], aw = ch.actW;
          m.sh.rotation.x = lerp(m.sh.rotation.x, -.9 - sip * .9, aw); m.sh.rotation.z = lerp(m.sh.rotation.z, -.08 + sip * .25, aw); m.el.rotation.x = lerp(m.el.rotation.x, -1.3 - sip * .9, aw); ch.sip = sip;
          if (A === 'eat') { const l = arms[1]; l.sh.rotation.x = lerp(l.sh.rotation.x, -.7, aw); l.el.rotation.x = lerp(l.el.rotation.x, -1.1, aw); } }
        if (ch.item) { body.updateWorldMatrix(true, true); body.getWorldQuaternion(_mq); uprightItem(ch.item, _mq, ch.sip); }
      }
    } } };
  poseCtl(ch, n => n === 'RightHand' ? arms[0].hand : null); ch.fixItem = it => { it.position.set(0, -.04, .03); };
  const roles = new Map([[face, 'face'], [skin, 'skin'], [cloth, 'cloth'], [pants, 'pants'], [hair, 'hair'], [shoe, 'shoe']]);
  const parts = []; root.traverse(o => { if (o.isMesh) parts.push([o, roles.get(o.material) || 'cloth', o.material]); });
  ch.look = '';
  ch.setLook = (sk, ice) => { const key = (ice ? 'ice' : '') + '|' + (sk || 'normal'); if (ch.look === key) return; ch.look = key; ch.ice = !!ice;
    for (const [o, role, base] of parts) o.material = ice ? ICE : (SKINS[sk]?.[role] || base); };
  return ch;
}
// ---------------------------------------------------------------- poses on top of the clips: sitting, drinking, eating, smoking (visible to everyone)
// bone offsets are local euler rotations [x, y, z] multiplied onto the animated pose; "sip" bones blend between hold and sip in a loop
// directions are in the character's own frame: +x = its left, +y = up, +z = forward
const POSES = {
  sit: { y: -.5, aim: { LeftUpLeg: [.08, -.12, 1], RightUpLeg: [-.08, -.12, 1], LeftLeg: [0, -1, .08], RightLeg: [0, -1, .08] } },
  stool: { y: -.2, aim: { LeftUpLeg: [.1, -.5, 1], RightUpLeg: [-.1, -.5, 1], LeftLeg: [0, -1, -.15], RightLeg: [0, -1, -.15] } },
  lounge: { y: -.55, aim: { LeftUpLeg: [.1, .05, 1], RightUpLeg: [-.1, .05, 1], LeftLeg: [0, -.8, .55], RightLeg: [0, -.8, .55], Spine: [0, 1, -.45] } },
  stand: { y: 0, aim: {} },
};
const ACTS = { // right arm: hold <-> to the mouth (sip)
  drink: { period: 4.5, hold: { RightArm: [-.2, -.95, .15], RightForeArm: [.15, .35, 1] }, sip: { RightArm: [-.35, -.35, .75], RightForeArm: [.75, .65, -.1] } },
  eat: { period: 3.2, hold: { RightArm: [-.15, -.9, .3], RightForeArm: [.1, -.1, 1], LeftArm: [.15, -.9, .3], LeftForeArm: [-.1, -.1, 1] }, sip: { RightArm: [-.3, -.4, .75], RightForeArm: [.7, .7, -.1], LeftArm: [.15, -.9, .3], LeftForeArm: [-.1, -.1, 1] } },
  smoke: { period: 6, hold: { RightArm: [-.25, -.95, .05], RightForeArm: [.05, .2, 1] }, sip: { RightArm: [-.35, -.35, .75], RightForeArm: [.75, .65, -.1] } },
};
const AIM_CHILD = { LeftUpLeg: 'LeftLeg', RightUpLeg: 'RightLeg', LeftLeg: 'LeftFoot', RightLeg: 'RightFoot', LeftArm: 'LeftForeArm', RightArm: 'RightForeArm', LeftForeArm: 'LeftHand', RightForeArm: 'RightHand', Spine: 'Neck' };
const AIM_ORDER = ['Spine', 'LeftUpLeg', 'LeftLeg', 'RightUpLeg', 'RightLeg', 'LeftArm', 'LeftForeArm', 'RightArm', 'RightForeArm'];
const _a1 = new V3(), _a2 = new V3(), _a3 = new V3(), _aq = new THREE.Quaternion(), _aq2 = new THREE.Quaternion(), _aq3 = new THREE.Quaternion(), _mq = new THREE.Quaternion();
function aimBone(b, c, dir, w) { // rotate bone b (in world space) so that b->c points along dir (world), blended by w
  b.updateWorldMatrix(true, false); c.updateWorldMatrix(false, false);
  _a1.setFromMatrixPosition(b.matrixWorld); _a2.setFromMatrixPosition(c.matrixWorld).sub(_a1).normalize();
  _aq.setFromUnitVectors(_a2, dir); b.getWorldQuaternion(_aq2); _aq.multiply(_aq2); // target world rotation
  b.parent.getWorldQuaternion(_aq3); _aq3.invert().multiply(_aq); b.quaternion.slerp(_aq3, w);
}
const _pq1 = new THREE.Quaternion(), _pq2 = new THREE.Quaternion(), _pe = new THREE.Euler(), _pid = new THREE.Quaternion();
function boneRot(b, e, w) { if (!b || !e) return; _pq1.setFromEuler(_pe.set(e[0], e[1], e[2])); _pq2.copy(_pid).slerp(_pq1, w); b.quaternion.multiply(_pq2); }
const HOLD_ITEMS = ['champ', 'sekt', 'whisky', 'cocktail', 'beer', 'cola', 'burger', 'doener', 'fork', 'cig', 'vape', 'cup', 'chips'];
function holdItem(kind) { // small props for the right hand
  const g = new THREE.Group(); const glass = physMat({ color: '#ffffff', transmission: .9, roughness: .05, thickness: .02, transparent: true, opacity: .45 });
  const liq = c => new THREE.MeshStandardMaterial({ color: c, roughness: .2, emissive: c, emissiveIntensity: .15 });
  const add = (geo, m, y = 0) => { const o = new THREE.Mesh(geo, m); o.position.y = y; g.add(o); return o; };
  if (kind === 'champ' || kind === 'sekt') { add(new THREE.CylinderGeometry(.028, .012, .09, 12), glass, .1); add(new THREE.CylinderGeometry(.024, .011, .06, 12), liq('#f2d77a'), .09); add(new THREE.CylinderGeometry(.003, .003, .08, 6), glass, .02); add(new THREE.CylinderGeometry(.025, .025, .004, 12), glass, -.02); }
  else if (kind === 'whisky') { add(new THREE.CylinderGeometry(.034, .03, .08, 14), glass, .04); add(new THREE.CylinderGeometry(.03, .028, .035, 14), liq('#b5651d'), .02); add(new THREE.BoxGeometry(.025, .025, .025), physMat({ color: '#e8f6ff', transmission: .8, roughness: .1 }), .045); }
  else if (kind === 'cocktail') { add(new THREE.ConeGeometry(.05, .06, 14, 1, true), glass, .11).rotation.x = Math.PI; add(new THREE.ConeGeometry(.044, .05, 14), liq('#ff4f9a'), .105).rotation.x = Math.PI; add(new THREE.CylinderGeometry(.003, .003, .07, 6), glass, .045); add(new THREE.SphereGeometry(.008, 8, 6), liq('#d4ff3a'), .14); }
  else if (kind === 'beer' || kind === 'cola') { add(new THREE.CylinderGeometry(.033, .03, .13, 14), kind === 'cola' ? new THREE.MeshStandardMaterial({ color: '#c8102e', metalness: .7, roughness: .3 }) : glass, .06); if (kind === 'beer') add(new THREE.CylinderGeometry(.029, .027, .11, 14), liq('#e5a823'), .055); }
  else if (kind === 'burger') { add(new THREE.CylinderGeometry(.05, .05, .025, 16), liq('#d99a4e'), .02); add(new THREE.CylinderGeometry(.052, .052, .02, 16), liq('#5a2d14'), .042); add(new THREE.SphereGeometry(.05, 16, 8, 0, 7, 0, 1.6), liq('#d99a4e'), .052).scale.y = .6; }
  else if (kind === 'doener') { add(new THREE.ConeGeometry(.045, .16, 12), liq('#e9d2a0'), .06).rotation.x = Math.PI; add(new THREE.SphereGeometry(.035, 10, 8), liq('#7fbf4d'), .12); }
  else if (kind === 'cup') { add(new THREE.CylinderGeometry(.035, .028, .09, 14), new THREE.MeshStandardMaterial({ color: '#f4f1ea', roughness: .4 }), .045); add(new THREE.CylinderGeometry(.031, .031, .005, 14), liq('#4a2c1a'), .085); }
  else if (kind === 'chips') { add(new THREE.BoxGeometry(.12, .16, .05), new THREE.MeshStandardMaterial({ color: '#e63946', roughness: .3, metalness: .4 }), .06); }
  else if (kind === 'fork') { add(new THREE.CylinderGeometry(.004, .004, .16, 6), new THREE.MeshStandardMaterial({ color: '#ddd', metalness: 1, roughness: .2 }), .05); }
  else if (kind === 'cig' || kind === 'vape') { const c = kind === 'cig' ? add(new THREE.CylinderGeometry(.0045, .0045, .07, 8), liq('#f4f1ea')) : add(new THREE.BoxGeometry(.018, .09, .01), new THREE.MeshStandardMaterial({ color: '#2b2b33', metalness: .6, roughness: .3 })); c.rotation.z = Math.PI / 2; c.position.set(.03, .02, 0); if (kind === 'cig') { const tip = add(new THREE.SphereGeometry(.005, 6, 4), new THREE.MeshBasicMaterial({ color: '#ff5a1a' })); tip.position.set(.066, .02, 0); } }
  return g;
}
function applyPose(ch, dt, bone, lift) {
  if (!ch.setPose) return;
  ch.poseW = damp(ch.poseW, ch.pose ? 1 : 0, 6, dt); ch.actW = damp(ch.actW, ch.act ? 1 : 0, 5, dt); ch.poseT += dt;
  if (ch.poseW < .002 && ch.actW < .002) { if (lift) lift.position.y = 0; return; }
  const P = POSES[ch.pose || ch.lastPose] || POSES.stand, A = ACTS[ch.act || ch.lastAct];
  if (lift) { lift.position.y = P.y * ch.poseW; lift.updateMatrixWorld(); }
  lift.getWorldQuaternion(_mq);
  let sip = 0; if (A) { const ph = (ch.poseT % A.period) / A.period; sip = ph > .55 && ph < .9 ? Math.sin((ph - .55) / .35 * Math.PI) : 0; } ch.sip = sip;
  for (const n of AIM_ORDER) {
    let d = null, w = 0;
    if (A && ch.actW > .002 && (A.hold[n] || A.sip[n])) { const h = A.hold[n] || A.sip[n], s2 = A.sip[n] || h; _a3.set(h[0] + (s2[0] - h[0]) * sip, h[1] + (s2[1] - h[1]) * sip, h[2] + (s2[2] - h[2]) * sip); d = _a3; w = ch.actW; }
    else if (P.aim[n] && ch.poseW > .002) { const e = P.aim[n]; _a3.set(e[0], e[1], e[2]); d = _a3; w = ch.poseW; }
    if (!d) continue; const b = bone(n), c = bone(AIM_CHILD[n]); if (!b || !c) continue;
    d.normalize().applyQuaternion(_mq); aimBone(b, c, d, w);
  }
  if (ch.item) uprightItem(ch.item, _mq, sip);
}
const _uq = new THREE.Quaternion(), _ue = new THREE.Euler();
function uprightItem(it, bodyQ, sip) { // keep the glass / food level in the hand, tip it while sipping
  it.parent.getWorldQuaternion(_uq); _uq.invert().multiply(bodyQ); it.quaternion.copy(_uq).multiply(_aq.setFromEuler(_ue.set(-(sip || 0) * 1.1, 0, 0)));
}
const _vtmp3 = [0, 0, 0];
function poseCtl(ch, bone) { // shared state machine: ch.setPose('sit', 'drink', 'champ')
  ch.poseW = 0; ch.actW = 0; ch.poseT = 0;
  ch.setPose = (pose, act, item) => {
    if (ch.pose === pose && ch.act === act && ch.itemKind === item) return;
    ch.pose = pose || null; ch.act = act || null;
    if (ch.itemKind !== item) { if (ch.item) ch.item.parent?.remove(ch.item); ch.item = null; ch.itemKind = item || null; if (item) { const hb = bone('RightHand'); if (hb) { ch.item = holdItem(item); ch.item.userData.hand = true; hb.add(ch.item); ch.fixItem?.(ch.item); } } }
    if (pose) ch.lastPose = pose; if (act) ch.lastAct = act;
  };
}
// ---------------------------------------------------------------- realistic people (mid/ultra): ara3d characters, CC0 MakeHuman bodies + CMU motion capture
const REAL = { m: [], f: [] };
const REAL_FILES = !Q.photo ? [] : Q.ao ? ['m1', 'm2', 'm3', 'm4', 'm5', 'f1', 'f2', 'f3', 'f4', 'f5'] : ['m1', 'm3', 'm5', 'f1', 'f3', 'f4'];
async function loadPeople() {
  await Promise.all(REAL_FILES.map(n => loader.loadAsync(`models/people/${Q.ao ? 'hd/' : ''}${n}.glb`).then(g => {
    g.scene.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false; } });
    g.id = n; REAL[n[0]].push(g);
    // far version: one skinned mesh, one material (texture atlas), ~4k triangles; made by tools/lod/gen.mjs
    return loader.loadAsync(`models/people/lod/${n}.glb`).then(l => { l.scene.traverse(o => { if (o.isSkinnedMesh && !g.lod) { o.material.alphaTest = .5; o.material.transparent = false; g.lod = { geo: o.geometry, mat: o.material }; } }); }).catch(e => console.warn('LOD fehlt', n, e));
  }).catch(e => console.warn('Person nicht geladen', n, e))));
}
const REAL_CLIP = { idle: 'Idle', walk: 'Walk', run: 'Run', jump: 'Jump', dance: 'Dance (groove)', dance2: 'Dance (party bounce)', swim: 'Swim forward (front crawl)', static: 'Knockdown', getup: 'Get up (from back)', wave: 'Wave' };
const SKIN_PARTS = /^(skin|skin details|eyes|eyebrows|eyelashes|teeth|tongue|mouth)$/i;
function roleOf(name) { const n = name.toLowerCase(); if (SKIN_PARTS.test(n)) return n === 'skin' ? 'skin' : 'face'; if (n.includes('hair')) return 'hair'; if (/shoe|sole|sneaker|boot|flip|slide|heel|strap|oxford/.test(n)) return 'shoe'; if (/briefcase|watch/.test(n)) return 'bag'; if (/jacket|outfit|blazer|coat|buttons/.test(n)) return 'jacket'; if (/shirt|tie/.test(n)) return 'shirt'; if (/trouser|pants|shorts|jeans|skirt|legging/.test(n)) return 'pants'; return 'cloth'; }
function makeRealCharacter(shirt, rng = Math.random, gender, suit) {
  const g = gender || (rng() < .5 ? 'm' : 'f'), list = REAL[g].length ? REAL[g] : REAL[g === 'm' ? 'f' : 'm'];
  const src = (suit && list.find(x => x.id === (g === 'm' ? 'm5' : 'f1'))) || list[Math.floor(rng() * list.length)]; const model = SkeletonUtils.clone(src.scene);
  const root = new THREE.Group(); root.add(model); scene.add(root);
  const parts = []; model.traverse(o => { if (o.isMesh && suit && /briefcase/i.test(o.material.name)) o.visible = false; if (o.isMesh && /^(teeth|tongue)$/i.test(o.material.name)) o.visible = false; /* inside the closed mouth: 7.5k triangles nobody sees */ if (o.isMesh) { if (shirt && roleOf(o.material.name) === 'cloth' && rng() < .5) { o.material = o.material.clone(); o.material.color.lerp(new THREE.Color(shirt), .35); } parts.push([o, roleOf(o.material.name), o.material]); } });
  // all parts share one skeleton (the clone gives every part its own copy, which costs 16 bone updates per figure and frame)
  const skinned = parts.map(p => p[0]).filter(o => o.isSkinnedMesh), sk0 = skinned[0];
  if (sk0) for (const o of skinned) if (o !== sk0 && o.skeleton.bones.length === sk0.skeleton.bones.length) o.bind(sk0.skeleton, o.bindMatrix);
  let lodMesh = null; if (sk0 && src.lod) { lodMesh = new THREE.SkinnedMesh(src.lod.geo, src.lod.mat); lodMesh.position.copy(sk0.position); lodMesh.quaternion.copy(sk0.quaternion); lodMesh.scale.copy(sk0.scale); sk0.parent.add(lodMesh); lodMesh.bind(sk0.skeleton, sk0.bindMatrix); lodMesh.frustumCulled = false; lodMesh.visible = false; lodMesh.receiveShadow = true; }
  const mixer = new THREE.AnimationMixer(model), acts = {}, bones = {}; model.traverse(o => { if (o.isBone) bones[o.name] = o; });
  for (const [k, n] of Object.entries(REAL_CLIP)) { const c = src.animations.find(a => a.name === n); if (c) acts[k] = mixer.clipAction(c); }
  for (const k of ['static', 'getup', 'jump']) if (acts[k]) { acts[k].setLoop(THREE.LoopOnce); acts[k].clampWhenFinished = true; }
  let cur = null; const dance = rng() < .5 ? 'dance' : 'dance2';
  const ch = { root, real: true, anim: 'idle', ts: 1, gender: g, lodMesh, parts: parts.map(p => p[0]),
    play(name, ts = 1) {
      ch.anim = name; ch.ts = ts;
      let k = name === 'dance' ? dance : name, scale = Math.abs(ts) || 1;
      if (name === 'walk') { if (ch.player ? Math.abs(ts) > .5 && ts > 0 : ts > 1.9) { k = 'run'; scale = ch.player ? (ts > 1.8 ? 1.15 : .78) : ts * .5; } else scale = ch.player ? Math.abs(ts) * 1.2 : ts * .85; }
      if (name === 'jump' && ch.player) scale = 1.2;
      const a = acts[k] || acts.idle; if (!a) return;
      a.timeScale = (ts < 0 && name === 'walk' ? -1 : 1) * scale;
      if (cur !== a) { a.reset().fadeIn(.2).play(); if (cur) cur.fadeOut(.2); cur = a; }
    },
    mixer: { update(dt) { if (!root.visible) return; const st = animDt(ch, dt); if (!st) return; if (bench.on) bench.mixers.add(ch); mixer.update(st); applyPose(ch, st, n => bones[n], model); } } };
  poseCtl(ch, n => bones[n]); ch.fixItem = it => { it.position.set(0, .085, .035); };
  ch.setLook = (sk, ice) => { const key = (ice ? 'ice' : '') + '|' + (sk || 'normal'); if (ch.look === key) return; ch.look = key; ch.ice = !!ice;
    const S = SKINS[sk] || {}; for (const [o, role, base] of parts) { const r = role === 'face' ? null : role; o.material = ice ? ICE : (r && (S[r] || ((r === 'jacket' || r === 'shirt') && S.cloth))) || base; } };
  ch.model = model; ch.setScarf = on => { if (!!ch.scarf === !!on) return; if (ch.scarf) { ch.scarf.parent?.remove(ch.scarf); ch.scarf = null; } if (on) { let neck = null; model.traverse(o => { if (!neck && o.isBone && /neck/i.test(o.name)) neck = o; }); if (neck) { ch.scarf = makeScarf(); neck.add(ch.scarf); } } };
  ch.play('idle'); return ch;
}
// skins: role -> material (missing role keeps the person's own look)
const M2 = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: .7, ...o });
const GOLD = M2('#e0b23c', { metalness: 1, roughness: .22 });
function suitMat(base, line, kind, velvet) {
  const t = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    for (let k = 0; k < 2500; k++) { g.fillStyle = `rgba(${Math.random() < .5 ? '255,255,255' : '0,0,0'},.05)`; g.fillRect(Math.random() * w, Math.random() * h, 2, 1); }
    if (kind === 'pin' || kind === 'neon') { g.strokeStyle = line; g.lineWidth = kind === 'neon' ? 3 : 1.6; g.globalAlpha = kind === 'neon' ? 1 : .75; for (let x = 8; x < w; x += 32) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); } g.globalAlpha = 1; }
    if (kind === 'snow') { g.strokeStyle = line; g.lineWidth = 2; for (let k = 0; k < 7; k++) { const cx = (k * 97) % w + 20, cy = (k * 61) % h + 20, r = 10 + (k % 3) * 4; for (let a = 0; a < 6; a++) { const an = a * Math.PI / 3; g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.cos(an) * r, cy + Math.sin(an) * r); g.stroke(); } } }
  }, [6, 6]);
  const o = { map: t, roughness: velvet ? .85 : .5 };
  if (kind === 'neon') { o.emissive = '#ffffff'; o.emissiveMap = t; o.emissiveIntensity = .9; }
  if (velvet) { o.sheen = 1; o.sheenColor = new THREE.Color(line); o.sheenRoughness = .4; }
  if (kind === 'snow') { o.clearcoat = .6; o.emissive = '#3a6f9a'; o.emissiveIntensity = .15; }
  return physMat(o);
}
let scarfMat = null;
function makeScarf() {
  scarfMat ||= physMat({ roughness: .95, sheen: 1, sheenColor: new THREE.Color('#ffe6b0'), sheenRoughness: .6, map: canvasTex(128, 256, (g, w, h) => {
    const cols = ['#b3121b', '#e0b23c', '#f4efe6', '#b3121b', '#0d1a45'];
    for (let y = 0; y < h; y += 8) { g.fillStyle = cols[Math.floor(y / 32) % cols.length]; g.fillRect(0, y, w, 8); }
    g.fillStyle = 'rgba(0,0,0,.12)'; for (let y = 0; y < h; y += 4) for (let x = (y / 4 % 2) * 4; x < w; x += 8) g.fillRect(x, y, 3, 3);
  }) });
  const g = new THREE.Group();
  const ring = new THREE.Mesh(new THREE.TorusGeometry(.07, .024, 10, 28), scarfMat); ring.rotation.x = Math.PI / 2 - .25; ring.position.set(0, .035, .01); ring.scale.set(1.08, 1, 1.15); g.add(ring);
  const tail = new THREE.Mesh(new THREE.BoxGeometry(.09, .34, .022), scarfMat); tail.position.set(.045, -.11, .125); tail.rotation.set(-.35, 0, .1); g.add(tail);
  const tail2 = new THREE.Mesh(new THREE.BoxGeometry(.085, .26, .022), scarfMat); tail2.position.set(-.03, -.08, .135); tail2.rotation.set(-.4, 0, -.08); g.add(tail2);
  const fr = mat('#e0b23c', { roughness: .9 }); for (const [t, l] of [[tail, .34], [tail2, .26]]) for (let k = 0; k < 5; k++) { const f = new THREE.Mesh(new THREE.BoxGeometry(.008, .04, .008), fr); f.position.set(-.036 + k * .018, -l / 2 - .02, 0); t.add(f); }
  g.traverse(o => { if (o.isMesh) o.castShadow = true; });
  return g;
}
const SKINS = {
  normal: {},
  gold: { skin: GOLD, cloth: GOLD, pants: GOLD, hair: GOLD, shoe: GOLD },
  neon: { cloth: M2('#200a2e', { emissive: '#ff2d95', emissiveIntensity: 1.4 }), pants: M2('#08202a', { emissive: '#19e3ff', emissiveIntensity: 1.2 }), shoe: M2('#111', { emissive: '#ffe14d', emissiveIntensity: 1 }), hair: M2('#1a0a2a', { emissive: '#b14dff', emissiveIntensity: 1 }) },
  polizei: { cloth: M2('#27466e'), pants: M2('#141c2b'), shoe: M2('#0a0a0a', { roughness: .3 }) },
  anzug: { cloth: M2('#15171a', { roughness: .5 }), pants: M2('#15171a', { roughness: .5 }), shoe: M2('#2a1608', { roughness: .25 }) },
  sportler: { cloth: M2('#e4572e'), pants: M2('#222'), shoe: M2('#f4f4f4') },
  chef_goldblau: { suit: true, chef: true, get cloth() { return this.jacket; }, jacket: suitMat('#0d1a45', '#e0b23c', 'pin'), shirt: M2('#e0b23c', { metalness: .9, roughness: .25 }), pants: suitMat('#0d1a45', '#e0b23c', 'pin'), shoe: M2('#0a0a0a', { roughness: .15, metalness: .3 }) },
  
  chef_goldrot: { suit: true, chef: true, get cloth() { return this.jacket; }, jacket: suitMat('#6e0b18', '#e8c25a', 'pin', true), shirt: M2('#e0b23c', { metalness: .9, roughness: .25 }), pants: suitMat('#4a0710', '#c99a3a', 'pin'), shoe: M2('#2a0a06', { roughness: .15, metalness: .2 }) },
  chef_neongold: { suit: true, chef: true, get cloth() { return this.jacket; }, jacket: suitMat('#0a0a0c', '#ffd23f', 'neon'), shirt: M2('#2a1e00', { emissive: '#ffd23f', emissiveIntensity: 1.6 }), pants: suitMat('#0a0a0c', '#ffd23f', 'neon'), shoe: M2('#111', { emissive: '#ffd23f', emissiveIntensity: .6, roughness: .2 }) },
  chef_eis: { suit: true, chef: true, get cloth() { return this.jacket; }, jacket: suitMat('#d8f1ff', '#7cc8ff', 'snow', true), shirt: M2('#a8dcff', { metalness: .6, roughness: .15, emissive: '#3a8fd0', emissiveIntensity: .4 }), pants: suitMat('#eaf7ff', '#9fd8ff', 'snow'), shoe: M2('#c9d6e2', { metalness: 1, roughness: .15 }), hair: M2('#eaf6ff', { roughness: .4, emissive: '#6ab8ff', emissiveIntensity: .25 }) },
  astronaut: { cloth: M2('#f2f2f2'), pants: M2('#e8e8e8'), shoe: M2('#9aa0a6'), hair: M2('#cfd8e3', { metalness: .6, roughness: .2 }) },
};
const SKIN_NAMES = { chef_goldblau: '👑 Chefanzug Gold-Blau', chef_goldrot: '👑 Chefanzug Gold-Rot', chef_neongold: '👑 Chefanzug Neon-Gold', chef_eis: '👑 Chefanzug Winter-Eis-Wonderland', normal: 'Normal', gold: 'Gold', neon: 'Neon', polizei: 'Polizei', anzug: 'Anzug', sportler: 'Sportler', astronaut: 'Astronaut' };
const ICE = physMat({ color: '#bfe9ff', roughness: .08, metalness: .1, clearcoat: 1, emissive: '#3a7fb0', emissiveIntensity: .35, transparent: true, opacity: .9 });
function setCarIce(c, on) {
  if (!!c.iced === on) return; c.iced = on;
  c.g.traverse(o => { if (!o.isMesh) return; if (on) { o.userData.base = o.material; o.material = ICE; } else if (o.userData.base) o.material = o.userData.base; });
}
function hashRng(str) { let h = 2166136261; for (const c of String(str)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); let st = h >>> 0; return () => { st = st + 0x6D2B79F5 | 0; let x = Math.imul(st ^ st >>> 15, 1 | st); x = x + Math.imul(x ^ x >>> 7, 61 | x) ^ x; return ((x ^ x >>> 14) >>> 0) / 4294967296; }; }

// ---------------------------------------------------------------- cars
const cars = [];
function makePickup(color) { // huge lifted pickup with a chrome bull bar
  const g = new THREE.Group();
  const paint = new THREE.MeshPhysicalMaterial({ color, metalness: .6, roughness: .28, clearcoat: 1, clearcoatRoughness: .05 }); paint.userData.paint = true;
  const glass = physMat({ color: '#0b1218', metalness: .3, roughness: .04, clearcoat: 1 }); glass.userData.glass = true;
  const dark = mat('#131313', { roughness: .7 }), chrome = mat('#e4e8ec', { metalness: 1, roughness: .12 });
  box(2.2, .35, 5.8, dark, 0, .95, 0, g);                       // frame
  const body = box(2.4, .9, 6.0, paint, 0, 1.55, 0, g); body.name = 'body';
  box(2.3, 1.05, 2.5, paint, 0, 2.5, .35, g);                    // cab
  box(2.32, .7, 2.3, glass, 0, 2.55, .38, g);                     // windows
  box(2.1, .08, 2.6, dark, 0, 3.07, .35, g);                     // roof rack
  for (const sx of [-1, 1]) { box(.12, .55, 2.6, paint, sx * 1.14, 2.25, -1.85, g); box(.18, .12, .3, paint, sx * 1.3, 2.5, 1.55, g); } // bed sides, mirrors
  box(2.4, .55, .12, paint, 0, 2.25, -3.0, g);                   // tailgate
  box(2.16, .06, 2.6, mat('#2a2a2a', { roughness: 1 }), 0, 2.02, -1.85, g); // bed floor
  box(2.0, .5, .1, dark, 0, 1.75, 3.02, g);                      // grille
  for (let k = -3; k <= 3; k++) box(.05, .42, .04, chrome, k * .27, 1.75, 3.08, g);
  const head = new THREE.MeshStandardMaterial({ color: '#fff', emissive: '#fff6e0', emissiveIntensity: 1.4 }), tail = new THREE.MeshStandardMaterial({ color: '#600', emissive: '#ff2020', emissiveIntensity: .9 });
  for (const sx of [-1, 1]) { box(.45, .22, .06, head, sx * .85, 1.85, 3.03, g); box(.3, .4, .06, tail, sx * 1.0, 2.2, -3.07, g); }
  box(1.6, .12, .06, mat('#ffb347', { emissive: '#ff9a00', emissiveIntensity: 1.2 }), 0, 3.12, 1.65, g); // light bar
  // bull bar (Kuhfänger)
  for (const sx of [-1, 1]) { const v = cyl(.07, .07, 1.3, chrome, sx * .75, 1.5, 3.45, g, 10); v.rotation.x = .12; const d = cyl(.06, .06, .9, chrome, sx * 1.0, 1.5, 3.3, g, 10); d.rotation.z = sx * .5; }
  for (const y of [.95, 1.55, 2.1]) { const h = cyl(.07, .07, 1.9, chrome, 0, y, 3.5, g, 10); h.rotation.z = Math.PI / 2; }
  box(2.3, .14, .5, dark, 0, .85, 3.2, g);
  const tire = mat('#121212', { roughness: .95 }), rim = mat('#2b2b2b', { metalness: .8, roughness: .3 });
  [['wheel-front-left', 1.12, 1.95], ['wheel-front-right', -1.12, 1.95], ['wheel-back-left', 1.12, -1.95], ['wheel-back-right', -1.12, -1.95]].forEach(([n, x, z]) => {
    const p = new THREE.Group(); p.name = n; p.position.set(x, .62, z); g.add(p);
    const t = cyl(.62, .62, .5, tire, 0, 0, 0, p, 24); t.rotation.z = Math.PI / 2;
    for (let k = 0; k < 10; k++) { const tr = box(.52, .1, .14, tire, 0, 0, 0, p); tr.position.set(0, Math.cos(k / 10 * 6.283) * .62, Math.sin(k / 10 * 6.283) * .62); tr.rotation.x = k / 10 * 6.283; }
    const r = cyl(.36, .36, .52, rim, 0, 0, 0, p, 8); r.rotation.z = Math.PI / 2; r.name = 'rim';
  });
  return g;
}
function makeCar(key, color, x, z, heading) {
  const g = new THREE.Group(); scene.add(g);
  const kind = ['pickup', 'sports', 'kart', 'sky'].includes(key) ? key : 'sedan'; const m = buildCarModel(kind, color); m.rotation.y = CAR_ROT; g.add(m);
  const wheels = {}; ['wheel-front-left', 'wheel-front-right', 'wheel-back-left', 'wheel-back-right'].forEach(n => { const w = m.getObjectByName(n); if (w) { w.rotation.order = 'YXZ'; wheels[n] = w; } });
  const c = { g, model: m, wheels, pos: new V3(x, 0, z), vel: new V3(), heading, yawRate: 0, steer: 0, spin: 0, fuel: 40, y: 0, drift: 0, key, color, kind, tune: {} };
  addBlob(g, kind === 'pickup' ? 3.4 : 2.6, kind === 'pickup' ? 7.4 : 5.4, .05); g.position.copy(c.pos); g.rotation.y = heading; cars.push(c); return c;
}
let playerCarIdx = 0;
const traffic = [];

// ---------------------------------------------------------------- clothing store IRON STYLE, car dealer IRON MOTORS, IRON TUNING
SHOPS.push(
  { id: 'cloth', name: 'IRON STYLE', sub: 'Mode · Streetwear · Accessoires', block: [1, 1], side: [0, -1], cells: 3, h: 8, wall: '#efe7dc', accent: '#111111', sign: ['#111111', '#f4efe6'], icon: '👕' },
  { id: 'autohaus', name: 'IRON MOTORS', sub: 'Autohaus · Tuning', block: [0, -2], side: [0, 1], cells: 3, h: 10, wall: '#dfe4ea', accent: '#ff6a00', sign: ['#0f1115', '#ff6a00'], neon: true, icon: '🚗' },
);
Object.assign(SHOP_HOURS, { cloth: [8, 24], autohaus: [8, 24] });
const SHOP_WELCOME = { cloth: '👕 Willkommen bei IRON STYLE – probier ruhig alles an!', autohaus: '🚗 Willkommen bei IRON MOTORS. Unser Star: der Iron Kart Sport 3000!' };
// new outfits (they also show up in the K menu once bought)
{
  const hawaii = canvasTex(256, 256, (g, w, h) => { g.fillStyle = '#0d7f8c'; g.fillRect(0, 0, w, h); for (let k = 0; k < 40; k++) { const x = (k * 53) % w, y = (k * 97) % h; g.fillStyle = ['#ffd23f', '#ff6b9e', '#ffffff', '#7dffb0'][k % 4]; for (let a = 0; a < 5; a++) { g.beginPath(); g.ellipse(x + Math.cos(a * 1.256) * 7, y + Math.sin(a * 1.256) * 7, 6, 3.5, a * 1.256, 0, 7); g.fill(); } g.fillStyle = '#5a2d14'; g.beginPath(); g.arc(x, y, 3, 0, 7); g.fill(); } }, [3, 3]);
  const camo = canvasTex(256, 256, (g, w, h) => { g.fillStyle = '#4a5a3a'; g.fillRect(0, 0, w, h); for (let k = 0; k < 70; k++) { g.fillStyle = ['#2f3a25', '#6b7a4f', '#3b2f22'][k % 3]; g.beginPath(); g.ellipse((k * 71) % w, (k * 43) % h, 10 + k % 14, 6 + k % 9, k, 0, 7); g.fill(); } }, [3, 3]);
  Object.assign(SKINS, {
    street: { cloth: M2('#1b1b1f', { roughness: .9 }), pants: M2('#2b3a55', { roughness: .85 }), shoe: M2('#f4f4f4', { roughness: .5 }) },
    sommer: { cloth: new THREE.MeshStandardMaterial({ map: hawaii, roughness: .8 }), pants: M2('#d8c7a0', { roughness: .9 }), shoe: M2('#c9a27a') },
    leder: { cloth: M2('#1a1410', { roughness: .32, metalness: .1 }), pants: M2('#111214', { roughness: .7 }), shoe: M2('#2a1608', { roughness: .25 }) },
    trainer: { cloth: suitMat('#18306e', '#ffffff', 'pin'), pants: suitMat('#18306e', '#ffffff', 'pin'), shoe: M2('#f4f4f4') },
    miami: { cloth: M2('#f2efe9', { roughness: .55 }), pants: M2('#f2efe9', { roughness: .55 }), shoe: M2('#c9a27a', { roughness: .3 }) },
    rapper: { cloth: M2('#0d0d0d', { roughness: .8 }), pants: M2('#0d0d0d', { roughness: .8 }), shoe: GOLD },
    camo: { cloth: new THREE.MeshStandardMaterial({ map: camo, roughness: .9 }), pants: new THREE.MeshStandardMaterial({ map: camo, roughness: .9 }), shoe: M2('#2a2016') },
  });
  Object.assign(SKIN_NAMES, { street: 'Streetwear Hoodie', sommer: 'Sommer-Hemd „Palmenküste“', leder: 'Lederjacke', trainer: 'Trainingsanzug', miami: 'Weißer Sommeranzug', rapper: 'Black & Gold', camo: 'Camo-Look' });
}
// accessories: sunglasses, cap, gold chain, hat (other players see them)
const ACC = { g: ['🕶️ Sonnenbrille „Iron Shades“', 90], c: ['🧢 Basecap', 60], k: ['📿 Goldkette', 800], h: ['👒 Panama-Hut', 140] };
let myAcc = ''; try { myAcc = (localStorage.getItem('inc-acc') || '').replace(/[^gckh]/g, ''); } catch (e) { }
const hasAcc = a => net.admin || owned.includes('acc_' + a);
const accStr = () => [...myAcc].filter(hasAcc).join('');
function makeAcc(a) {
  const g = new THREE.Group();
  if (a === 'g') { const fr = mat('#0a0a0a', { roughness: .3, metalness: .4 }), lens = physMat({ color: '#141414', metalness: .6, roughness: .05, clearcoat: 1, iridescence: .6 });
    for (const sx of [-1, 1]) { const l = new THREE.Mesh(new THREE.CircleGeometry(.028, 18), lens); l.position.set(sx * .033, 0, 0); l.scale.set(1.2, 1, 1); g.add(l); const rim = new THREE.Mesh(new THREE.TorusGeometry(.03, .004, 6, 20), fr); rim.position.copy(l.position); rim.scale.set(1.15, 1, 1); g.add(rim); const arm = box(.004, .006, .1, fr, sx * .072, .004, -.05, g); }
    box(.022, .005, .005, fr, 0, .008, 0, g); g.position.set(0, .085, .098); }
  if (a === 'c') { const cm = mat('#c1121f', { roughness: .85 }); const top = new THREE.Mesh(new THREE.SphereGeometry(.105, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2), cm); top.scale.set(1, .8, 1.08); g.add(top); const peak = new THREE.Mesh(new THREE.CylinderGeometry(.09, .09, .008, 18, 1, false, -Math.PI / 2, Math.PI), cm); peak.scale.set(1, 1, 1.25); peak.position.set(0, .002, .07); g.add(peak); const logo = box(.04, .025, .004, mat('#ffffff'), 0, .05, .1, g); logo.rotation.x = -.5; g.position.set(0, .135, .005); }
  if (a === 'h') { const hm = mat('#efe3c4', { roughness: .9 }); cyl(.17, .17, .008, hm, 0, 0, 0, g, 24); cyl(.085, .1, .1, hm, 0, .05, 0, g, 20); cyl(.101, .101, .022, mat('#1b1b1b'), 0, .015, 0, g, 20); g.position.set(0, .15, 0); }
  if (a === 'k') { const t = new THREE.Mesh(new THREE.TorusGeometry(.085, .007, 6, 32), GOLD); t.rotation.x = Math.PI / 2 - .85; t.position.set(0, -.04, .05); t.scale.set(1.05, 1.3, 1); g.add(t); const pend = new THREE.Mesh(new THREE.OctahedronGeometry(.018, 0), GOLD); pend.position.set(0, -.1, .1); g.add(pend); }
  return g;
}
function setAccOn(ch, s) {
  s = (s || '').replace(/[^gckh]/g, ''); if (ch.accS === s) return; ch.accS = s; (ch.accM || []).forEach(o => o.parent?.remove(o)); ch.accM = [];
  if (!s || !ch.model) return; let head = null, neck = null; ch.model.traverse(o => { if (!o.isBone) return; if (!head && /head$/i.test(o.name)) head = o; if (!neck && /neck/i.test(o.name)) neck = o; });
  let eye = null, top = null; if (head) { ch.model.updateMatrixWorld(true); const e = [], w = new V3(); head.traverse(o => { if (!o.isBone || o === head) return; if (/eye/i.test(o.name)) e.push(head.worldToLocal(o.getWorldPosition(w.clone()))); if (/top/i.test(o.name)) top = head.worldToLocal(o.getWorldPosition(w.clone())); }); if (e.length) eye = e.reduce((s2, v) => s2.add(v), new V3()).multiplyScalar(1 / e.length); }
  for (const a of s) { const bone = a === 'k' ? neck : head; if (!bone) continue; const m = makeAcc(a); bone.add(m); ch.accM.push(m);
    if (a === 'g' && eye) { const f = new V3(eye.x, 0, eye.z); if (f.lengthSq() < 1e-4) f.set(0, 0, 1); f.normalize(); m.position.copy(eye).addScaledVector(f, .04); m.position.y -= .008; m.scale.setScalar(.8); m.rotation.y = Math.atan2(f.x, f.z); }
    if ((a === 'c' || a === 'h') && top) { m.position.copy(top).multiplyScalar(a === 'c' ? .56 : .66); if (eye) { const f = new V3(eye.x, 0, eye.z).normalize(); m.rotation.y = Math.atan2(f.x, f.z); } } }
}
function clothMenu() {
  openMenu('IRON STYLE – Outfits', net.admin ? 'Als Chef ist alles gratis.' : 'Gekauft = gehört dir. Alle sehen dein Outfit.', ['street', 'sommer', 'leder', 'trainer', 'camo', 'miami', 'rapper', 'anzug', 'sportler'].map(k => {
    const have = hasSkin(k); return [SKIN_NAMES[k] + (k === ownSkin ? ' (an)' : have ? ' anziehen' : ''), have ? 0 : SKIN_PRICE[k], () => {
      if (!have) { owned.push(k); saveOwned(); toast(`👕 „${SKIN_NAMES[k]}“ gekauft!`, '#7dffb0'); }
      ownSkin = k; try { localStorage.setItem('inc-skin', k); } catch (e) { } if (net.state.skin && !net.admin) toast(`Hinweis: Der Chef hat gerade „${SKIN_NAMES[net.state.skin]}“ für alle festgelegt.`); rebuildPlayer(); player.ch.root.visible = true; }, 'card'];
  }));
}
function accMenu() {
  openMenu('IRON STYLE – Accessoires', 'Anziehen, ablegen, kombinieren.', Object.keys(ACC).map(a => { const have = hasAcc(a), on = myAcc.includes(a);
    return [ACC[a][0] + (on ? ' ablegen' : have ? ' anlegen' : ''), have ? 0 : ACC[a][1], () => { if (!have) { owned.push('acc_' + a); saveOwned(); toast(`${ACC[a][0]} gekauft!`, '#7dffb0'); }
      myAcc = on ? myAcc.replace(a, '') : (a === 'c' ? myAcc.replace('h', '') : a === 'h' ? myAcc.replace('c', '') : myAcc) + a; try { localStorage.setItem('inc-acc', myAcc); } catch (e) { } setAccOn(player.ch, accStr()); }, 'card']; }));
}
function saveOwned() { try { localStorage.setItem('inc-owned', JSON.stringify(owned)); } catch (e) { } }
// pays with cash first, then the bank card; admins get it for free
function payAny(p) { if (net.admin) { toast('👑 Chef: geht aufs Haus.', '#ffd23f'); return true; } if (stats.cash + stats.bank < p) { toast(`Nicht genug Geld (${fmt(p)} nötig).`, '#ff3d8b'); return false; } const c = Math.min(stats.cash, p); stats.cash -= c; stats.bank -= p - c; if (p - c > 0) toast(`💳 ${fmt(p - c)} per Karte bezahlt.`); return true; }

// ---- cars: the original "Iron Kart Sport 3000" hypercar, tuning A–Z
function makeKart(color) {
  const g = new THREE.Group();
  const paint = new THREE.MeshPhysicalMaterial({ color, metalness: .6, roughness: .25, clearcoat: 1, clearcoatRoughness: .03 }); paint.userData.paint = true;
  const carbon = physMat({ map: canvasTex(64, 64, (c, w, h) => { for (let y = 0; y < h; y += 4) for (let x = 0; x < w; x += 4) { c.fillStyle = ((x + y) / 4) % 2 ? '#1a1a1c' : '#0c0c0e'; c.fillRect(x, y, 4, 4); } }, [8, 8]), roughness: .3, clearcoat: 1 });
  const glass = physMat({ color: '#0a0e12', metalness: .3, roughness: .03, clearcoat: 1, transparent: true, opacity: .85 }); glass.userData.glass = true;
  const ext = (shape, depth, m, bevel = .05, y = 0) => { const geo = new THREE.ExtrudeGeometry(shape, { depth: depth - 2 * bevel, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3, curveSegments: 12 }); geo.translate(0, y, -(depth - 2 * bevel) / 2); geo.rotateY(-Math.PI / 2); const me = new THREE.Mesh(geo, m); me.castShadow = me.receiveShadow = true; g.add(me); return me; };
  // low wedge body: lower tub (full width) + narrower upper shell = sculpted shoulders, sharp nose, long rear deck
  const b = new THREE.Shape(); b.moveTo(2.4, .3); b.lineTo(2.46, .44); b.lineTo(1.2, .56); b.lineTo(-2.0, .64); b.lineTo(-2.3, .6); b.lineTo(-2.32, .42); b.lineTo(-2.2, .28);
  b.lineTo(-1.88, .28); b.absarc(-1.45, .36, .45, 0, Math.PI, false); b.lineTo(1.04, .28); b.absarc(1.5, .36, .45, 0, Math.PI, false); b.lineTo(2.4, .3);
  ext(b, 2.0, paint).name = 'body';
  const u = new THREE.Shape(); u.moveTo(2.36, .44); u.lineTo(1.0, .76); u.lineTo(-1.5, .88); u.lineTo(-2.26, .84); u.lineTo(-2.3, .58); u.lineTo(2.3, .42);
  ext(u, 1.62, paint, .07);
  // muscular wheel-arch flares
  for (const [x, z, rr] of [[.9, 1.5, .5], [-.9, 1.5, .5], [.93, -1.45, .53], [-.93, -1.45, .53]]) { const f = new THREE.Mesh(new THREE.CylinderGeometry(rr, rr, .3, 20, 1, true, -Math.PI / 2, Math.PI), paint); f.rotation.z = Math.PI / 2; f.rotation.y = 0; f.position.set(x, .36, z); g.add(f); }
  // cockpit canopy
  const c = new THREE.Shape(); c.moveTo(1.15, .76); c.quadraticCurveTo(.35, 1.2, -.35, 1.18); c.lineTo(-1.35, .88); c.lineTo(1.15, .76); ext(c, 1.36, glass, .05);
  box(.9, .03, 1.0, paint, -.45, 1.17, 0, g).rotation.z = 0; // roof spine
  // side intakes + carbon skirts + splitter + diffuser
  for (const sx of [-1, 1]) { const it = box(.06, .28, 1.0, mat('#050506', { roughness: .6 }), sx * 1.02, .55, -.55, g); it.rotation.y = sx * .12; box(.05, .1, 3.0, carbon, sx * 1.0, .22, 0, g); box(.1, .05, .22, carbon, sx * .9, .86, .95, g); }
  box(2.0, .05, .4, carbon, 0, .18, 2.3, g); box(1.8, .22, .3, carbon, 0, .28, -2.22, g); for (let k = -3; k <= 3; k++) box(.03, .2, .32, carbon, k * .24, .26, -2.2, g);
  // Y-shaped LED headlights (front) and full-width light bar (rear)
  const led = new THREE.MeshStandardMaterial({ color: '#fff', emissive: '#e8f6ff', emissiveIntensity: 2.2 }), tail = new THREE.MeshStandardMaterial({ color: '#600', emissive: '#ff1a1a', emissiveIntensity: 1.4 });
  for (const sx of [-1, 1]) { const a1 = box(.42, .035, .03, led, sx * .55, .5, 2.32, g); a1.rotation.z = sx * .35; const a2 = box(.25, .035, .03, led, sx * .78, .56, 2.25, g); a2.rotation.z = -sx * .55; a2.rotation.y = sx * .4; }
  box(1.9, .05, .04, tail, 0, .74, -2.27, g); for (const sx of [-1, 1]) box(.06, .2, .04, tail, sx * .95, .65, -2.27, g);
  // hexagonal centre exhaust
  const ex = cyl(.11, .11, .2, mat('#2a2a2a', { metalness: 1, roughness: .2 }), 0, .45, -2.25, g, 6); ex.rotation.x = Math.PI / 2;
  // engine cover louvres
  for (let k = 0; k < 6; k++) box(1.0, .025, .06, carbon, 0, .88 + k * .002, -1.4 - k * .14, g);
  box(2.0, .14, 4.4, mat('#111', { roughness: .8 }), 0, .2, 0, g);
  const tire = mat('#141414', { roughness: .9 }), rim = mat('#1d1d1f', { metalness: .9, roughness: .2 });
  [['wheel-front-left', .9, 1.5, .34], ['wheel-front-right', -.9, 1.5, .34], ['wheel-back-left', .92, -1.45, .37], ['wheel-back-right', -.92, -1.45, .37]].forEach(([n, x, z, rr]) => {
    const p = new THREE.Group(); p.name = n; p.position.set(x, rr, z); g.add(p);
    const t = cyl(rr, rr, .32, tire, 0, 0, 0, p, 24); t.rotation.z = Math.PI / 2;
    const r = cyl(rr * .7, rr * .7, .33, rim, 0, 0, 0, p, 10); r.rotation.z = Math.PI / 2; r.name = 'rim';
    for (let k = 0; k < 5; k++) { const sp = box(.34, .05, rr * 1.2, rim, 0, 0, 0, p); sp.rotation.x = k / 5 * Math.PI; sp.name = 'rim'; }
    const cal = box(.04, .1, .14, mat('#ff6a00', { emissive: '#ff6a00', emissiveIntensity: .3 }), (x > 0 ? -1 : 1) * .12 + 0, .14, .1, p);
  });
  g.userData.kart = true; return g;
}
const CAR_SHOP = { sedan: ['Neon Limousine', 5000], sports: ['Sportwagen „Bay Runner“', 15000], kart: ['Iron Kart Sport 3000', 75000], sky: ['Iron Sky 3000 (fliegt!)', 120000] };
const CAR_COLORS = [['Rennrot', '#b3121b'], ['Neon-Orange', '#ff6a00'], ['Giftgrün', '#3fd13a'], ['Ozeanblau', '#1e3a8a'], ['Mitternacht', '#0d0f14'], ['Perlweiß', '#eceae4'], ['Gold', '#c9a227'], ['Lila Nacht', '#5b2a86'], ['Baby-Pink', '#ff8fc2'], ['Titan-Grau', '#5a6068']];
function buildCarModel(kind, color) { return kind === 'pickup' ? makePickup(color) : kind === 'kart' ? makeKart(color) : kind === 'sky' ? makeSkyCar(color) : kind === 'sports' ? makeSports(color) : makeSedan(color); }
function setCarModel(c, kind, color) {
  if (c.model) c.g.remove(c.model); const m = buildCarModel(kind, color); m.rotation.y = CAR_ROT; c.g.add(m); c.model = m; c.kind = kind; c.color = color; c.pickup = kind === 'pickup';
  c.wheels = {}; ['wheel-front-left', 'wheel-front-right', 'wheel-back-left', 'wheel-back-right'].forEach(n => { const w = m.getObjectByName(n); if (w) { w.rotation.order = 'YXZ'; c.wheels[n] = w; } });
  c.tuneKey = null; applyTune(c);
}
const RIM_MATS = { black: new THREE.MeshStandardMaterial({ color: '#0b0b0c', metalness: .8, roughness: .35 }), gold: new THREE.MeshStandardMaterial({ color: '#d4a94a', metalness: 1, roughness: .18 }), neon: new THREE.MeshStandardMaterial({ color: '#19e3c6', emissive: '#19e3c6', emissiveIntensity: 1.2, metalness: .5, roughness: .3 }), chrome: new THREE.MeshStandardMaterial({ color: '#ffffff', metalness: 1, roughness: .06 }) };
const TUNE_VIS = { f: ['gloss', 'matt', 'chrome', 'pearl'], w: ['std', 'black', 'gold', 'neon', 'chrome'], s: [0, 1, 2], u: ['', '#ff2d95', '#19e3ff', '#ffd23f', '#3fff7a', '#b66bff'], l: [0, 1, 2], t: [0, 1, 2], sm: ['', '#ff2d95', '#19e3ff', '#ffd23f', '#3fff7a', '#b66bff'] };
const tuneStr = c => { const t = c.tune || {}; return ['f', 'w', 's', 'u', 'l', 't', 'sm'].map(k => Math.max(0, TUNE_VIS[k].indexOf(t[k] ?? TUNE_VIS[k][0]))).join(''); };
const tuneFromStr = s => { const t = {}; if (typeof s !== 'string' || !/^\d{7}$/.test(s)) return t; ['f', 'w', 's', 'u', 'l', 't', 'sm'].forEach((k, i) => { const v = TUNE_VIS[k][+s[i]]; if (v !== undefined) t[k] = v; }); return t; };
let glowTex = null;
function applyTune(c) {
  const m = c.model; if (!m) return; const t = c.tune || (c.tune = {}); const key = tuneStr(c) + c.color; if (c.tuneKey === key) return; c.tuneKey = key;
  // paint finish
  m.traverse(o => { if (!o.isMesh) return; const mm = o.material; if (!mm || Array.isArray(mm)) return;
    if (mm.userData.paint || mm.name === 'Body_Color' || o.name === 'body' && mm.clearcoat !== undefined) { mm.userData.paint = true; mm.color.set(c.color);
      const f = t.f || 'gloss'; mm.metalness = { gloss: .6, matt: .25, chrome: 1, pearl: .45 }[f]; mm.roughness = { gloss: .28, matt: .62, chrome: .05, pearl: .2 }[f]; mm.clearcoat = f === 'matt' ? 0 : 1; if ('iridescence' in mm) mm.iridescence = f === 'pearl' ? 1 : 0; mm.needsUpdate = true; }
    if (o.name === 'rim' || /^rim/.test(o.name) || /^rim/.test(o.parent?.name || '')) { o.userData.rim0 ||= mm; o.material = t.w && t.w !== 'std' ? RIM_MATS[t.w] : o.userData.rim0; }
    if (mm.userData.glass || mm === SPORT_GLASS || mm.userData.tintOf) { const base = mm.userData.tintOf || mm; if (!t.t) o.material = base; else { const tm = base.clone(); tm.userData = { tintOf: base }; tm.color.set('#020304'); tm.transparent = true; tm.opacity = t.t === 2 ? .97 : .9; o.material = tm; } } });
  // spoiler, underglow, nitro flame: rebuilt from the car's real size
  for (const k of ['spoiler', 'glow', 'flame']) if (m.userData[k]) { m.remove(m.userData[k]); m.userData[k] = null; }
  if (!m.userData.bb) { const p = m.parent, r = m.rotation.y; m.removeFromParent(); m.rotation.y = 0; m.position.set(0, 0, 0); m.updateMatrixWorld(true); const bb = new THREE.Box3().setFromObject(m); m.userData.bb = bb; m.rotation.y = r; if (p) p.add(m); }
  const bb = m.userData.bb, W = bb.max.x - bb.min.x, L = bb.max.z - bb.min.z, deck = bb.min.y + (bb.max.y - bb.min.y) * (c.kind === 'pickup' ? .55 : c.kind === 'kart' ? .82 : .64);
  if (t.s) { const sg = new THREE.Group(), pm = m.getObjectByName('body')?.material || mat(c.color), cf = mat('#111', { roughness: .4 }); sg.position.set(0, deck, bb.min.z + .3);
    if (t.s === 1) box(W * .82, .05, .22, pm, 0, .04, 0, sg).rotation.x = -.25;
    else { for (const sx of [-1, 1]) box(.05, .38, .1, cf, sx * W * .3, .19, 0, sg); const wing = box(W * .95, .05, .42, cf, 0, .4, -.05, sg); wing.rotation.x = -.12; for (const sx of [-1, 1]) box(.03, .16, .5, pm, sx * W * .47, .42, -.05, sg); }
    m.add(sg); m.userData.spoiler = sg; }
  m.position.y = -[0, .05, .1][t.l || 0];
  if (t.u) { glowTex ||= canvasTex(128, 128, (g2, w, h) => { const gr = g2.createRadialGradient(64, 64, 4, 64, 64, 64); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(.55, 'rgba(255,255,255,.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g2.fillStyle = gr; g2.fillRect(0, 0, w, h); });
    const gm = new THREE.Mesh(new THREE.PlaneGeometry(W * 1.7, L * 1.25), new THREE.MeshBasicMaterial({ map: glowTex, color: t.u, transparent: true, opacity: .9, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false })); gm.rotation.x = -Math.PI / 2; gm.position.y = .04 - (m.position.y || 0); gm.renderOrder = 3;
    const tube = box(W * .7, .03, L * .7, new THREE.MeshBasicMaterial({ color: t.u, toneMapped: false }), 0, .16, 0); const gg = new THREE.Group(); gg.add(gm, tube); m.add(gg); m.userData.glow = gg; }
  if (t.n) { const fl = new THREE.Mesh(new THREE.ConeGeometry(.12, .9, 10, 1, true), new THREE.MeshBasicMaterial({ color: '#6fd0ff', transparent: true, opacity: .85, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false })); fl.rotation.x = -Math.PI / 2; fl.position.set(0, bb.min.y + (bb.max.y - bb.min.y) * .3, bb.min.z - .4); fl.visible = false; m.add(fl); m.userData.flame = fl; }
  if (c === cars[0]) saveMyCar();
}
function saveMyCar() { const c = cars[0]; try { localStorage.setItem('inc-mycar', JSON.stringify({ kind: c.kind, color: c.color, tune: c.tune || {} })); } catch (e) { } }
let ownedCars = ['sports']; try { const v = JSON.parse(localStorage.getItem('inc-cars') || '[]'); if (Array.isArray(v)) ownedCars = [...new Set(['sports', ...v.filter(k => CAR_SHOP[k])])]; } catch (e) { }
function loadMyCar() { try { const v = JSON.parse(localStorage.getItem('inc-mycar') || 'null'); if (!v || !CAR_SHOP[v.kind] || !/^#[0-9a-f]{6}$/i.test(v.color)) return; const c = cars[0]; const t = {}; for (const k of ['f', 'w', 's', 'u', 'l', 't', 'sm']) if (v.tune && TUNE_VIS[k].includes(v.tune[k])) t[k] = v.tune[k]; for (const k of ['e']) if ([0, 1, 2, 3].includes(v.tune?.[k])) t[k] = v.tune[k]; for (const k of ['tb', 'n']) if (v.tune?.[k]) t[k] = 1; c.tune = t; setCarModel(c, v.kind, v.color); } catch (e) { } }
// a car bought at IRON MOTORS replaces your own car and waits in front of the door
function buyCar(kind, color) {
  if (!ownedCars.includes(kind)) { ownedCars.push(kind); try { localStorage.setItem('inc-cars', JSON.stringify(ownedCars)); } catch (e) { } }
  const c = cars[0]; const keep = c.kind === kind ? c.tune : {}; c.tune = { ...keep }; setCarModel(c, kind, color);
  const d = shopDoors.autohaus; const n = d.n; c.pos.copy(d.pos).addScaledVector(n, 7.5); c.pos.x += n.z * 6; c.pos.z += n.x * 6; c.heading = Math.atan2(n.z, -n.x) || Math.PI / 2; c.vel.set(0, 0, 0); c.fuel = 60; saveMyCar();
  fade(() => { applyLocation('out'); playerCarIdx = 0; player.mode = 'car'; player.ch.root.visible = false; camYaw = c.heading; });
  toast(`🔑 Glückwunsch! Dein ${CAR_SHOP[kind][0]} steht vor der Tür.`, '#7dffb0');
}
function carBuyMenu(kind) {
  const [name, price] = CAR_SHOP[kind], have = ownedCars.includes(kind) || net.admin;
  openMenu(name, have ? 'Gehört dir schon – Farbe wählen und losfahren.' : `${fmt(price)} · bar oder Karte. Farbe wählen:`, CAR_COLORS.map(([cn, col]) => [`${cn}`, have ? 0 : price, () => buyCar(kind, col), 'card']));
}
// ---- tuning: drive onto the pad in front of IRON MOTORS
const TUNE_PADS = [];
function tuneMenu() {
  const c = cars[playerCarIdx]; if (player.mode !== 'car' || !c) return toast('Fahr mit deinem Auto auf die Tuning-Fläche.');
  if (c !== cars[0] && !net.admin) return toast('Tunen kannst du nur dein eigenes Auto.', '#ffb347');
  const t = c.tune || (c.tune = {}); const set = (k, v, msg) => () => { if (v === 0 || v === '' || v === 'std' || v === 'gloss') delete t[k]; else t[k] = v; applyTune(c); ding(); toast('🔧 ' + msg, '#19e3c6'); setTimeout(tuneMenu, 60); };
  const sub = (title, items) => () => setTimeout(() => openMenu(title, 'IRON TUNING', [...items, ['⬅ Zurück', 0, () => setTimeout(tuneMenu, 60)]]), 30);
  const mark = (on, s) => (on ? '✅ ' : '') + s;
  openMenu('🔧 IRON TUNING', `${CAR_SHOP[c.kind]?.[0] || 'Auto'} · Motor Stufe ${t.e || 0}${t.tb ? ' · Turbo' : ''}${t.n ? ' · Nitro (Shift)' : ''}`, [
    ['🎨 Lackfarbe', 0, sub('Lackfarbe', CAR_COLORS.map(([n, col]) => [mark(c.color === col, n), c.color === col ? 0 : 300, () => { c.color = col; c.tuneKey = null; applyTune(c); ding(); setTimeout(tuneMenu, 60); }, 'card']))],
    ['✨ Lackart', 0, sub('Lackart', [['Glanz', 0, 'gloss'], ['Matt', 800, 'matt'], ['Perlmutt', 1500, 'pearl'], ['Chrom', 2500, 'chrome']].map(([n, p, v]) => [mark((t.f || 'gloss') === v, n), (t.f || 'gloss') === v ? 0 : p, set('f', v, 'Lackart: ' + n), 'card']))],
    ['🛞 Felgen', 0, sub('Felgen', [['Serie', 0, 'std'], ['Schwarz matt', 600, 'black'], ['Chrom', 900, 'chrome'], ['Gold', 1200, 'gold'], ['Neon', 1500, 'neon']].map(([n, p, v]) => [mark((t.w || 'std') === v, n), (t.w || 'std') === v ? 0 : p, set('w', v, 'Felgen: ' + n), 'card']))],
    ['🪽 Spoiler', 0, sub('Spoiler', [['Kein Spoiler', 0, 0], ['Heck-Lippe', 500, 1], ['GT-Flügel', 1500, 2]].map(([n, p, v]) => [mark((t.s || 0) === v, n), (t.s || 0) === v ? 0 : p, set('s', v, n), 'card']))],
    ['💡 Unterboden-Neon', 0, sub('Unterboden-Neon', [['Aus', 0, ''], ['Pink', 900, '#ff2d95'], ['Cyan', 900, '#19e3ff'], ['Gold', 900, '#ffd23f'], ['Grün', 900, '#3fff7a'], ['Lila', 900, '#b66bff']].map(([n, p, v]) => [mark((t.u || '') === v, n), (t.u || '') === v ? 0 : p, set('u', v, 'Unterboden: ' + n), 'card']))],
    ['⬇️ Fahrwerk & Scheiben', 0, sub('Fahrwerk & Scheiben', [['Fahrwerk Serie', 0, 'l', 0], ['Sportfahrwerk (tiefer)', 400, 'l', 1], ['Extrem tief', 900, 'l', 2], ['Scheiben klar', 0, 't', 0], ['Scheiben getönt', 200, 't', 1], ['Limo-Tönung', 500, 't', 2]].map(([n, p, k, v]) => [mark((t[k] || 0) === v, n), (t[k] || 0) === v ? 0 : p, set(k, v, n), 'card']))],
    ['🏎️ Leistung', 0, sub('Leistung', [['Motor Stufe 1 (+8 %)', 2000, 'e', 1], ['Motor Stufe 2 (+16 %)', 5000, 'e', 2], ['Motor Stufe 3 (+24 %)', 10000, 'e', 3], ['Turbo (mehr Beschleunigung)', 6000, 'tb', 1], ['Nitro (Shift drücken)', 8000, 'n', 1]].map(([n, p, k, v]) => [mark((t[k] || 0) >= v && (k !== 'e' || t.e === v), n), (t[k] || 0) >= v && (k !== 'e' || t.e === v) ? 0 : p, set(k, v, n), 'card']))],
    ['💨 Reifenqualm-Farbe', 0, sub('Reifenqualm', [['Weiß', 0, ''], ['Pink', 400, '#ff2d95'], ['Cyan', 400, '#19e3ff'], ['Gold', 400, '#ffd23f'], ['Grün', 400, '#3fff7a'], ['Lila', 400, '#b66bff']].map(([n, p, v]) => [mark((t.sm || '') === v, n), (t.sm || '') === v ? 0 : p, set('sm', v, 'Qualm: ' + n), 'card']))],
    ['♻️ Alles auf Serie zurück', 0, () => { c.tune = {}; applyTune(c); toast('Auto ist wieder Serie.'); }],
  ]);
}
const dealerFx = { turn: null, cars: [] };
function p9Rooms() {
  const neonM = c => new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 2.2 });
  // ---- IRON STYLE
  { const r = room('cloth', 19, 26, 18, 5.5, physMat({ map: woodTex('#c8a77e', [8, 6]), roughness: .35, clearcoat: .4 }), new THREE.MeshStandardMaterial({ color: '#efe9e0', side: THREE.BackSide, roughness: .9 }), [[0, 5, 0, '#fff4e4', 38], [-8, 4.8, -4, '#fff', 20], [8, 4.8, -4, '#ffe6c4', 20]]);
    r.soft = .3; const rail = mat('#1b1b1b', { metalness: .8, roughness: .3 });
    const sg = new THREE.Mesh(new THREE.PlaneGeometry(8, 1.6), new THREE.MeshBasicMaterial({ map: signTex('IRON STYLE', 'Fashion · Neon City', '#111111', '#f4efe6'), toneMapped: false })); sg.position.set(0, 4.3, -8.9); r.g.add(sg);
    // clothes racks with colourful shirts
    const cols = ['#c1121f', '#1e3a8a', '#f4f4f4', '#111', '#3fd13a', '#ffd23f', '#ff8fc2', '#5b2a86', '#d8c7a0', '#0d7f8c'];
    for (const [x, z] of [[-9, -3], [-9, 2], [9, -3], [9, 2], [-3, 3.5], [3, 3.5]]) { box(3.2, .05, .05, rail, x, 1.7, z, r.g); for (const sx of [-1.55, 1.55]) box(.05, 1.7, .05, rail, x + sx, .85, z, r.g); box(3.3, .05, .6, rail, x, .03, z, r.g);
      for (let k = 0; k < 9; k++) { const sh = box(.06, .75, .5, mat(cols[(k * 3 + Math.abs(x | 0) + (z | 0)) % cols.length], { roughness: .9 }), x - 1.3 + k * .33, 1.25, z, r.g); sh.rotation.y = (k % 2 - .5) * .15; } addBoxC('cloth', r.base.x + x, r.base.z + z, 1.7, .4); }
    // shelves with shoes + caps on the back wall
    for (const x of [-8, 8]) { box(5, .06, .5, mat('#2a2a2a'), x, 1.2, -8.6, r.g); box(5, .06, .5, mat('#2a2a2a'), x, 2, -8.6, r.g); for (let k = 0; k < 6; k++) { box(.3, .14, .5, mat(cols[k]), x - 2 + k * .8, 1.3, -8.6, r.g); const cp = new THREE.Mesh(new THREE.SphereGeometry(.15, 12, 8, 0, 7, 0, 1.6), mat(cols[(k + 4) % cols.length])); cp.position.set(x - 2 + k * .8, 2.05, -8.6); r.g.add(cp); } }
    // mannequins wearing the outfits
    [['street', -4.5], ['leder', -1.5], ['miami', 1.5], ['sommer', 4.5]].forEach(([sk, x]) => { box(1, .3, 1, mat('#f4f4f4', { roughness: .3 }), x, .15, -5.5, r.g); const n = npcAt(r, x, -5.5, 0, 'idle'); n.root.position.y = .3; n.setLook?.(sk, false); n.mixer?.update(.01); n.play('idle', 0); addBoxC('cloth', r.base.x + x, r.base.z - 5.5, .55, .55); });
    // mirror wall + changing booths
    const mirror = new THREE.Mesh(new THREE.PlaneGeometry(6, 3), new THREE.MeshStandardMaterial({ color: '#cfe0ea', metalness: .95, roughness: .04 })); mirror.position.set(-12.95, 1.8, -2); mirror.rotation.y = Math.PI / 2; r.g.add(mirror);
    for (const z of [4, 6.5]) { box(.06, 2.6, 2.2, mat('#1b1b1b'), 12.9, 1.3, z, r.g); const cur = box(.05, 2.3, 2.1, mat('#7a1020', { roughness: 1 }), 11, 1.35, z, r.g); box(2, .05, .05, rail, 12, 2.55, z - 1.1, r.g); }
    // counter with cashier
    rb(r, 4, 1.05, 1, mat('#111', { roughness: .3 }), 6, .52, -6.8); box(4.1, .05, 1.1, mat('#e0b23c', { metalness: 1, roughness: .25 }), 6, 1.07, -6.8, r.g); npcAt(r, 6, -7.7, 0, 'idle', '#f4f4f4');
    interacts.push({ loc: 'cloth', pos: at(r, -9, 0), r: 3, label: 'Outfits anprobieren & kaufen', fn: clothMenu });
    interacts.push({ loc: 'cloth', pos: at(r, 9, 0), r: 3, label: 'Outfits anprobieren & kaufen', fn: clothMenu });
    interacts.push({ loc: 'cloth', pos: at(r, 6, -5.6), r: 2.4, label: 'Accessoires (Brille, Cap, Kette, Hut)', fn: accMenu });
    interacts.push({ loc: 'cloth', pos: at(r, 11.5, 5.2), r: 2.2, label: 'Umkleide: Outfit wechseln', fn: clothMenu });
  }
  // ---- IRON MOTORS showroom
  { const r = room('autohaus', 20, 44, 28, 9, physMat({ map: tileTex('#d9dce1', '#c4c8ce', [11, 7]), roughness: .14, clearcoat: .8 }), new THREE.MeshStandardMaterial({ color: '#c9ced5', side: THREE.BackSide, roughness: .9 }), [[0, 8, -4, '#ffffff', 55], [-13, 7, 2, '#fff4e0', 30], [13, 7, 2, '#fff4e0', 30]]);
    r.soft = .26;
    const win = new THREE.Mesh(new THREE.PlaneGeometry(40, 5.5), new THREE.MeshBasicMaterial({ map: canvasTex(512, 128, (g, w, h) => { const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#9fd3ff'); gr.addColorStop(.7, '#e8f3ff'); gr.addColorStop(1, '#bfc6cc'); g.fillStyle = gr; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(40,50,60,.5)'; for (let x = 0; x < w; x += 64) g.fillRect(x, 0, 3, h); }), toneMapped: false })); win.position.set(0, 4, 13.9); win.rotation.y = Math.PI; r.g.add(win);
    const sg = new THREE.Mesh(new THREE.PlaneGeometry(12, 2.4), new THREE.MeshBasicMaterial({ map: signTex('IRON MOTORS', 'Dream Cars · Neon City', '#0f1115', '#ff6a00', true), toneMapped: false })); sg.position.set(0, 6.6, -13.9); r.g.add(sg);
    // turntable with the star car
    const tt = new THREE.Group(); tt.position.set(0, 0, -4); r.g.add(tt); cyl(5, 5, .25, physMat({ color: '#1a1c20', metalness: .7, roughness: .15, clearcoat: 1 }), 0, .125, 0, tt, 48); const ring = new THREE.Mesh(new THREE.TorusGeometry(5.02, .05, 8, 64), neonM('#ff6a00')); ring.rotation.x = Math.PI / 2; ring.position.y = .2; tt.add(ring);
    const star = makeKart('#ff6a00'); star.position.y = .25; tt.add(star); dealerFx.turn = tt; addBoxC('autohaus', r.base.x, r.base.z - 4, 3.6, 3.6);
    for (const [x, z, k, col, yaw] of [[-14, -6, 'sports', '#1e3a8a', .7], [14, -6, 'sedan', '#eceae4', -.7], [-14, 5, 'kart', '#c9a227', .9], [14, 5, 'sports', '#b3121b', -.9]]) {
      box(6.5, .15, 8, mat('#2a2d33', { roughness: .3, metalness: .4 }), x, .075, z, r.g); const m = buildCarModel(k, col); m.position.set(x, .15, z); m.rotation.y = yaw; r.g.add(m); addBoxC('autohaus', r.base.x + x, r.base.z + z, 2.6, 2.6);
      const pl = new THREE.Mesh(new THREE.PlaneGeometry(2.4, .9), new THREE.MeshBasicMaterial({ map: signTex(CAR_SHOP[k][0], fmt(CAR_SHOP[k][1]), '#0f1115', '#ffffff'), toneMapped: false })); pl.position.set(x + (x < 0 ? 3.4 : -3.4), 1.3, z + 3); r.g.add(pl); cyl(.04, .04, 1.3, mat('#999', { metalness: 1 }), x + (x < 0 ? 3.4 : -3.4), .65, z + 3, r.g, 6);
      interacts.push({ loc: 'autohaus', pos: at(r, x + (x < 0 ? 3.4 : -3.4), z + 3.8), r: 2.4, label: `${CAR_SHOP[k][0]} kaufen (${fmt(CAR_SHOP[k][1])})`, fn: () => carBuyMenu(k) }); }
    interacts.push({ loc: 'autohaus', pos: at(r, 0, 1.8), r: 3, label: 'Iron Kart Sport 3000 kaufen (75.000 €)', fn: () => carBuyMenu('kart') });
    // sales desk
    rb(r, 5, 1.05, 1.2, mat('#0f1115', { roughness: .25 }), 0, .52, 9); box(5.1, .05, 1.3, neonM('#ff6a00'), 0, 1.07, 9, r.g); npcAt(r, 0, 9.9, Math.PI, 'idle', '#1d3557');
    interacts.push({ loc: 'autohaus', pos: at(r, 0, 7.8), r: 2.4, label: 'Beratung: meine Autos & Tuning', fn: () => openMenu('IRON MOTORS – Beratung', 'Deine Autos. Tuning machst du draußen auf der orangen Fläche.', [
      ...Object.keys(CAR_SHOP).filter(k => ownedCars.includes(k) || net.admin).map(k => [`${CAR_SHOP[k][0]} ausparken`, 0, () => buyCar(k, cars[0].kind === k ? cars[0].color : CAR_COLORS[0][1])]),
      ...(ownedCars.includes('sky') || net.admin ? [] : [['✈️ Iron Sky 3000 kaufen – das fliegende Auto', 0, () => setTimeout(() => carBuyMenu('sky'), 60)]]),
      ['ℹ️ So funktioniert Tuning', 0, () => toast('Fahr mit deinem Auto auf die orange TUNING-Fläche vor dem Autohaus und drück E.', '#ff6a00')]]) });
  }
  // ---- outside: tuning pad + pylon
  { const d = shopDoors.autohaus, n = d.n, side = new V3(n.z, 0, -n.x); const p = d.pos.clone().addScaledVector(side, 14).addScaledVector(n, 3);
    const pad = new THREE.Mesh(new THREE.PlaneGeometry(9, 6), new THREE.MeshStandardMaterial({ map: signTex('TUNING', 'IRON MOTORS · E drücken', '#1a0d00', '#ff6a00', true), emissive: '#ffffff', emissiveIntensity: .35, roughness: .5 })); pad.material.emissiveMap = pad.material.map; pad.rotation.order = 'YXZ'; pad.rotation.y = Math.atan2(n.x, n.z) + Math.PI; pad.rotation.x = -Math.PI / 2; pad.position.set(p.x, .17, p.z); world.add(pad);
    for (const s of [-1, 1]) { const q = p.clone().addScaledVector(side, s * 4.8); cyl(.14, .14, 4.8, mat('#ff6a00', { metalness: .4 }), q.x, 2.4, q.z, world, 10); addBoxC('out', q.x, q.z, .25, .25); }
    const beam = box(9.8, .45, .45, neonM('#ff6a00'), p.x, 4.8, p.z, world); beam.rotation.y = Math.atan2(-side.z, side.x);
    TUNE_PADS.push(p); interacts.push({ loc: 'out', pos: p, r: 4.6, car: true, label: '🔧 Tuning-Werkstatt', fn: tuneMenu });
  }
}
function updateDealer(dt) {
  if (dealerFx.turn && player.loc === 'autohaus') dealerFx.turn.rotation.y += dt * .25;
  // nitro flame on my car
  const c = cars[playerCarIdx]; const fl = c?.model?.userData.flame; if (fl) { fl.visible = !!c.nitroOn; if (fl.visible) fl.scale.setScalar(.8 + Math.random() * .5); }
}

// ---------------------------------------------------------------- apartments (IRON RESIDENZ) + construction sites that finish by date
SHOPS.push(
  { id: 'resid', name: 'IRON RESIDENZ', sub: 'Wohnungen · Lofts · Penthouse', block: [-1, 2], side: [0, -1], cells: 3, h: 34, wall: '#cfc6b8', accent: '#2b2f36', sign: ['#2b2f36', '#f1d18a'], icon: '🏠' },
  { id: 'site1', site: { done: '2026-12-19', floors: 9, flats: 18 }, name: 'NEUBAU HAFENBLICK', block: [1, 2], side: [0, -1], cells: 3, h: 0, accent: '#ffb000', icon: '🏗️' },
  { id: 'site2', site: { done: '2026-12-23', floors: 12, flats: 24 }, name: 'NEUBAU NEON TOWER', block: [-2, -2], side: [0, 1], cells: 3, h: 0, accent: '#ffb000', icon: '🏗️' },
  { id: 'site3', site: { done: '2027-01-02', floors: 7, flats: 14 }, name: 'NEUBAU PARKSEITE', block: [2, 1], side: [-1, 0], cells: 3, h: 0, accent: '#ffb000', icon: '🏗️' },
);
SHOP_WELCOME.resid = '🏠 IRON RESIDENZ – Willkommen zu Hause!';
const APTS = { apt1: ['Studio „City“', 25000], apt2: ['Loft „Hafen“', 60000], apt3: ['Penthouse „Skyline“', 150000] };
let ownedApts = []; try { const v = JSON.parse(localStorage.getItem('inc-apts') || '[]'); if (Array.isArray(v)) ownedApts = v.filter(k => APTS[k]); } catch (e) { }
const hasApt = k => net.admin || ownedApts.includes(k);
const SITE_START = Date.parse('2026-12-14T08:00:00+01:00');
const siteProg = s => clamp((Date.now() - SITE_START) / (Date.parse(s.done + 'T18:00:00+01:00') - SITE_START), 0, 1);
const siteDone = s => siteProg(s) >= 1;
function aptMenu(where, doorId) {
  openMenu(where || 'IRON RESIDENZ', net.admin ? 'Als Chef hast du alle Schlüssel.' : 'Kaufen = gehört dir für immer. Bar oder per Karte.', Object.keys(APTS).map(k => { const [n, p] = APTS[k], have = hasApt(k);
    return [have ? `🔑 ${n} betreten` : `${n} kaufen`, have ? 0 : p, () => { if (!have) { ownedApts.push(k); try { localStorage.setItem('inc-apts', JSON.stringify(ownedApts)); } catch (e) { } toast(`🎉 ${n} gehört jetzt dir! Viel Spaß im neuen Zuhause.`, '#7dffb0'); } enterApt(k, doorId); }, 'card']; }));
}
function enterApt(k, doorId) { const r = rooms[k]; if (!r) return; const d = shopDoors[doorId]; fade(() => { const back = d && player.loc === 'out' ? { pos: d.pos.clone(), yaw: Math.atan2(d.n.x, d.n.z) } : player.outsidePos; applyLocation(k); player.outsidePos = back; player.pos.copy(r.spawn); player.yaw = Math.PI; camYaw = player.yaw; toast(`🏠 ${APTS[k][0]}`); }); }
function sleepBed() {
  if (stats.energy >= 95) return toast('Du bist noch gar nicht müde.');
  action = { label: 'Schlafen 💤', t: 0, dur: 3, done: () => { stats.energy = 100; stats.fun = Math.min(100, stats.fun + 5); drunk = 0; toast('😴 Ausgeschlafen! Energie voll.', '#7dffb0'); } };
}
// generic furniture
function sofaAt(r, x, z, yaw, w, col, label = 'Aufs Sofa setzen') {
  const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = yaw; r.g.add(g); const m = mat(col, { roughness: .85 });
  box(w, .42, .95, m, 0, .21, 0, g); box(w, .5, .22, m, 0, .62, -.37, g); for (const s of [-1, 1]) box(.22, .6, .95, m, s * (w / 2 - .11), .3, 0, g);
  for (let k = 0; k < Math.round(w / .8); k++) box(.7, .14, .7, mat(col, { roughness: 1 }), -w / 2 + .5 + k * .8, .48, .05, g);
  const wp = at(r, x, z); addBoxC(r.id, wp.x, wp.z, Math.abs(Math.cos(yaw)) * w / 2 + Math.abs(Math.sin(yaw)) * .5, Math.abs(Math.sin(yaw)) * w / 2 + Math.abs(Math.cos(yaw)) * .5);
  for (let k = 0; k < Math.max(1, Math.round(w / 1.2)); k++) { const off = -w / 2 + .7 + k * ((w - 1.4) / Math.max(1, Math.round(w / 1.2) - 1) || 0); const sx = x + Math.cos(yaw) * off + Math.sin(yaw) * .1, sz = z - Math.sin(yaw) * off + Math.cos(yaw) * .1; const sp = at(r, sx, sz); const s = addSeat(r.id, sp.x, sp.z, yaw, 'sit', label, .18); s.exit = at(r, x + Math.sin(yaw) * 1.3, z + Math.cos(yaw) * 1.3); }
}
function bedAt(r, x, z, yaw, w = 2, col = '#e9e4da') {
  const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = yaw; r.g.add(g);
  box(w + .1, .35, 2.2, mat('#3a2a1e', { roughness: .6 }), 0, .18, 0, g); box(w, .25, 2.05, mat('#f6f3ee', { roughness: .95 }), 0, .48, .05, g); box(w + .02, .08, 1.3, mat(col, { roughness: .95 }), 0, .62, .4, g); box(w + .1, 1.1, .12, mat('#2a1d14', { roughness: .5 }), 0, .55, -1.08, g);
  for (const s of [-1, 1]) box(.6, .14, .4, mat('#ffffff', { roughness: 1 }), s * w * .25, .66, -.75, g);
  const wp = at(r, x, z); addBoxC(r.id, wp.x, wp.z, Math.abs(Math.cos(yaw)) * (w / 2 + .1) + Math.abs(Math.sin(yaw)) * 1.1, Math.abs(Math.sin(yaw)) * (w / 2 + .1) + Math.abs(Math.cos(yaw)) * 1.1);
  interacts.push({ loc: r.id, pos: at(r, x + Math.sin(yaw) * 1.6, z + Math.cos(yaw) * 1.6), r: 1.8, label: 'Schlafen (Energie voll)', fn: sleepBed });
}
function tvAt(r, x, z, yaw, w = 2.4) {
  const t = canvasTex(512, 288, (g, W, H) => { const gr = g.createLinearGradient(0, 0, W, H); gr.addColorStop(0, '#0b1f3a'); gr.addColorStop(1, '#3b1d5c'); g.fillStyle = gr; g.fillRect(0, 0, W, H); g.fillStyle = '#ff3d8b'; g.font = 'bold 44px "Russo One"'; g.textAlign = 'center'; g.fillText('NEON TV', W / 2, H / 2); g.fillStyle = '#fff'; g.font = '22px sans-serif'; g.fillText('Stadt-News · Wetter · Shows', W / 2, H / 2 + 40); });
  const tv = new THREE.Group(); tv.position.set(x, 1.5, z); tv.rotation.y = yaw; r.g.add(tv); box(w + .08, w * .58, .06, mat('#0a0a0a', { roughness: .3 }), 0, 0, 0, tv);
  const sc = new THREE.Mesh(new THREE.PlaneGeometry(w, w * .54), new THREE.MeshBasicMaterial({ map: t, toneMapped: false })); sc.position.z = .035; tv.add(sc); box(w * .8, .3, .4, mat('#1b1b1b'), 0, -1.2, .1, tv);
  interacts.push({ loc: r.id, pos: at(r, x + Math.sin(yaw) * 2.2, z + Math.cos(yaw) * 2.2), r: 1.8, label: 'Fernsehen (NEON TV)', fn: () => (typeof watchTV === 'function' ? watchTV() : news()) });
}
function kitchenAt(r, x, z, yaw, w = 4) {
  const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = yaw; r.g.add(g); const front = mat('#f2f0ec', { roughness: .4 }), top = physMat({ color: '#2a2a2e', roughness: .2, clearcoat: .8 });
  box(w, .9, .65, front, 0, .45, 0, g); box(w + .05, .05, .7, top, 0, .92, 0, g); box(w, .7, .4, front, 0, 2.1, -.12, g); box(.9, 2, .7, mat('#cfd3d8', { metalness: .7, roughness: .25 }), w / 2 + .5, 1, 0, g);
  cyl(.18, .18, .03, mat('#888', { metalness: 1, roughness: .2 }), -w / 4, .95, 0, g, 16); for (const s of [-1, 1]) cyl(.12, .12, .02, mat('#111'), w / 4 + s * .2, .95, 0, g, 16);
  const wp = at(r, x, z); addBoxC(r.id, wp.x, wp.z, Math.abs(Math.cos(yaw)) * (w / 2 + 1) + Math.abs(Math.sin(yaw)) * .4, Math.abs(Math.sin(yaw)) * (w / 2 + 1) + Math.abs(Math.cos(yaw)) * .4);
  interacts.push({ loc: r.id, pos: at(r, x + Math.sin(yaw) * 1.2 + Math.cos(yaw) * (w / 2 + .5), z + Math.cos(yaw) * 1.2 - Math.sin(yaw) * (w / 2 + .5)), r: 1.6, label: 'Kühlschrank', fn: () => openMenu('Kühlschrank', 'Alles gratis – ist ja deins.', [...drinkItems(['cola', 'water', 'beer', 'smoothie', 'coffee'], true), ...foodMenuItems(['sandwich', 'chips', 'snack'], true)]) });
}
function plantAt(r, x, z, s = 1) { cyl(.22 * s, .17 * s, .45 * s, mat('#e9e4da', { roughness: .6 }), x, .22 * s, z, r.g, 12); for (let k = 0; k < 7; k++) { const l = new THREE.Mesh(new THREE.SphereGeometry(.22 * s, 8, 6), mat('#2d6a4f', { roughness: .9 })); l.position.set(x + Math.cos(k) * .18 * s, (.6 + (k % 3) * .2) * s, z + Math.sin(k) * .18 * s); l.scale.set(1, 1.4, .6); r.g.add(l); } }
function cityWindow(r, x, y, z, w, h, yaw = 0) { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: skylineTex(), toneMapped: false })); m.position.set(x, y, z); m.rotation.y = yaw; r.g.add(m); for (let k = 0; k <= Math.round(w / 2.4); k++) box(.08, h, .08, mat('#1b1b1b', { metalness: .6 }), x + Math.cos(yaw) * (-w / 2 + k * w / Math.round(w / 2.4)), y, z - Math.sin(yaw) * (-w / 2 + k * w / Math.round(w / 2.4)), r.g); }
function aptRooms() {
  // STUDIO
  { const r = room('apt1', 21, 14, 10, 3.4, physMat({ map: woodTex('#9a7552', [5, 4]), roughness: .4, clearcoat: .3 }), new THREE.MeshStandardMaterial({ color: '#cfc6b8', side: THREE.BackSide, roughness: .95 }), [[0, 3.1, 0, '#fff1d6', 14], [-4, 2.8, -2, '#ffd9a0', 7], [4, 2.8, 2, '#fff', 6]]); r.soft = .22;
    cityWindow(r, 0, 1.8, -4.94, 9, 2.2); bedAt(r, -4.6, -2.6, 0, 1.6, '#3d5a80'); sofaAt(r, 2.5, 1.2, Math.PI, 2.4, '#5a5f66'); tvAt(r, 2.5, 4.9, Math.PI, 1.8); kitchenAt(r, 4.4, -4.5, 0, 2.2); plantAt(r, -6.2, 3.8); box(2.2, .05, 1.2, mat('#d8cfc2', { roughness: 1 }), 2.5, .03, 2.8, r.g);
    interacts.push({ loc: 'apt1', pos: at(r, -6, 1), r: 1.6, label: 'Kleiderschrank', fn: clothMenu }); box(.6, 2.2, 1.6, mat('#f2f0ec', { roughness: .5 }), -6.65, 1.1, 1, r.g); }
  // LOFT
  { const brick = canvasTex(512, 256, (g, w, h) => { g.fillStyle = '#5a3326'; g.fillRect(0, 0, w, h); for (let y = 0; y < h; y += 16) for (let x = (y / 16) % 2 * 24; x < w; x += 48) { g.fillStyle = `hsl(${12 + Math.random() * 8},${40 + Math.random() * 15}%,${30 + Math.random() * 12}%)`; g.fillRect(x + 1, y + 1, 46, 14); } }, [3, 2]);
    const r = room('apt2', 22, 22, 14, 5.5, physMat({ color: '#8d8a86', roughness: .35, clearcoat: .5 }), new THREE.MeshStandardMaterial({ map: brick, side: THREE.BackSide, roughness: .95 }), [[0, 5, 0, '#ffe2b8', 26], [-7, 4.6, -3, '#ffd9a0', 14], [7, 4.6, 3, '#ffe8cc', 14]]); r.soft = .24;
    cityWindow(r, 0, 2.6, -6.94, 18, 4); for (let x = -9; x <= 9; x += 3) { const b2 = box(.25, .35, 14, mat('#2a2a2a', { metalness: .5 }), x, 5.2, 0, r.g); }
    sofaAt(r, -3, 1, Math.PI, 3.6, '#7a4a2a'); sofaAt(r, -6, -1.2, Math.PI / 2, 2.2, '#7a4a2a'); tvAt(r, -3, 6.9, Math.PI, 2.6); box(2.6, .05, 1.8, mat('#c9b48a', { roughness: 1 }), -3, .03, 2.8, r.g); box(1.4, .4, .8, mat('#2a1d14', { roughness: .4 }), -3, .2, 2.8, r.g);
    bedAt(r, 7, -4, 0, 2, '#8a1c2b'); kitchenAt(r, 4, 5.9, Math.PI, 3.6); rb(r, 2.6, .95, 1, mat('#2a2a2e', { roughness: .25 }), 3, .48, 3); for (const sx of [-.8, .8]) { cyl(.2, .2, .05, mat('#111'), 3 + sx, .78, 2.1, r.g, 12); const s = addSeat('apt2', at(r, 3 + sx, 2.05).x, at(r, 3 + sx, 2.05).z, Math.PI, 'stool', 'Barhocker', .1); }
    plantAt(r, -9.8, -5.8, 1.4); plantAt(r, 9.8, 5.8, 1.2); interacts.push({ loc: 'apt2', pos: at(r, 10, -1), r: 1.8, label: 'Kleiderschrank', fn: clothMenu }); box(.6, 2.4, 2.4, mat('#1b1b1b', { roughness: .4 }), 10.65, 1.2, -1, r.g);
    // record player + neon sign
    const ns = new THREE.Mesh(new THREE.PlaneGeometry(3, .8), new THREE.MeshBasicMaterial({ map: signTex('HOME SWEET HOME', null, '#00000000', '#ff3d8b', true), transparent: true, toneMapped: false })); ns.position.set(-10.9, 3, 2); ns.rotation.y = Math.PI / 2; r.g.add(ns); }
  // PENTHOUSE
  { const r = room('apt3', 23, 30, 20, 6, physMat({ color: '#b9b3aa', roughness: .15, clearcoat: .7 }), new THREE.MeshStandardMaterial({ color: '#a59d92', side: THREE.BackSide, roughness: .9 }), [[0, 5.6, 0, '#fff1d6', 30], [-10, 5, -5, '#ffd9a0', 16], [10, 5, 5, '#c9a0ff', 14]]); r.soft = .2;
    cityWindow(r, 0, 3, -9.94, 28, 5.4); cityWindow(r, -14.94, 3, -2, 14, 5.4, Math.PI / 2);
    sofaAt(r, -6, -2, 0, 5, '#efe9df'); sofaAt(r, -9.5, -5.2, Math.PI / 2, 2.6, '#efe9df'); box(3, .35, 1.6, physMat({ color: '#111', roughness: .05, clearcoat: 1 }), -6, .18, -4.4, r.g); tvAt(r, -6, 9.9, Math.PI, 3.6);
    // whirlpool on the terrace corner
    { const wp = at(r, 10, -6); cyl(2, 2, .7, mat('#e9e4da', { roughness: .3 }), 10, .35, -6, r.g, 32); const wat = new THREE.Mesh(new THREE.CircleGeometry(1.8, 32), physMat({ color: '#3fc6e0', roughness: .05, transmission: .3, emissive: '#1a8fb0', emissiveIntensity: .5 })); wat.rotation.x = -Math.PI / 2; wat.position.set(10, .66, -6); r.g.add(wat); addBoxC('apt3', wp.x, wp.z, 1.9, 1.9);
      for (let k = 0; k < 4; k++) { const a = k / 4 * Math.PI * 2 + .4, sx = 10 + Math.cos(a) * 1.3, sz = -6 + Math.sin(a) * 1.3; const sp = at(r, sx, sz); const s = addSeat('apt3', sp.x, sp.z, Math.atan2(10 - sx, -6 - sz) + Math.PI, 'sit', 'In den Whirlpool', .15); s.exit = at(r, 10 + Math.cos(a) * 2.8, -6 + Math.sin(a) * 2.8); } }
    bedAt(r, 10, 6, Math.PI, 2.4, '#1d3557'); kitchenAt(r, 2, 9.4, Math.PI, 5); rb(r, 3.4, .95, 1.1, physMat({ color: '#f4f1ea', roughness: .15, clearcoat: 1 }), 1.5, .48, 5.5);
    // private bar
    rb(r, 3, 1.1, .8, mat('#1b1712', { roughness: .3 }), -12, .55, 6); box(3.1, .05, .9, mat('#d4a94a', { metalness: 1, roughness: .25 }), -12, 1.12, 6, r.g);
    interacts.push({ loc: 'apt3', pos: at(r, -12, 4.8), r: 1.8, label: 'Private Bar', fn: () => drinkMenu('Private Bar', 'Alles gratis – dein Penthouse.', ['champ', 'whisky', 'mojito', 'sekt', 'cola', 'water'], true) });
    plantAt(r, -14, -9, 1.5); plantAt(r, 14, -9, 1.5); plantAt(r, 3.5, -9, 1.2); interacts.push({ loc: 'apt3', pos: at(r, 13.5, 1), r: 1.8, label: 'Begehbarer Kleiderschrank', fn: clothMenu }); box(.6, 2.6, 3, mat('#efe9df', { roughness: .5 }), 14.65, 1.3, 1, r.g);
    { const pg = new THREE.Group(); pg.position.set(-11, 0, 0); pg.rotation.y = .8; r.g.add(pg); const pb = mat('#0b0b0d', { roughness: .15, metalness: .2 }); box(1.6, .35, 2.2, pb, 0, 1, 0, pg); for (const [a, b2] of [[-.7, -1], [.7, -1], [0, .9]]) cyl(.06, .06, .85, pb, a, .43, b2, pg, 8); box(1.5, .06, .25, mat('#f4f1ea'), 0, .98, 1.2, pg); const wp = at(r, -11, 0); addBoxC('apt3', wp.x, wp.z, 1.2, 1.3); }
  }
  for (const k of Object.keys(APTS)) { const r = rooms[k]; const ex = interacts.find(it => it.loc === k && it.fn === exitShop); if (ex) ex.label = 'Wohnung verlassen'; }
  { const d = shopDoors.resid, it = d && interacts.find(it => it.loc === 'out' && it.pos === d.pos); if (it) { it.label = 'IRON RESIDENZ: Wohnungen'; it.fn = () => aptMenu('IRON RESIDENZ', 'resid'); } }
}
// construction sites (row of a block): crane, scaffolding, workers; finished -> facade + FOR SALE
const siteFx = { jibs: [] };
function buildSite(shop, i, j) {
  const cx = i * S + S / 2, cz = j * S + S / 2, n = new V3(shop.side[0], 0, shop.side[1]); const row = new V3(cx, 0, cz).addScaledVector(n, CELL);
  const W = shop.cells * CELL - 1, D = CELL - 1, s = shop.site, prog = siteProg(s), done = prog >= 1, fl = done ? s.floors : Math.max(0, Math.floor(s.floors * prog * 1.05));
  const g = new THREE.Group(); g.position.copy(row).setY(.15); g.rotation.y = Math.atan2(n.x, n.z); world.add(g); const fz = D / 2;
  const conc = mat('#9c9a95', { roughness: .95 }), steel = mat('#ffb000', { roughness: .5, metalness: .3 });
  addBoxC('out', row.x, row.z, n.x ? D / 2 : W / 2, n.x ? W / 2 : D / 2);
  const dateTxt = s.done.split('-').reverse().slice(0, 2).join('.') + '.';
  if (done) {
    const si = (i * 7 + j * 3 + 20) % STYLES.length, fac = FACADES[si], h = s.floors * 3.4;
    const body = new THREE.Mesh(boxUV(W, h, D, 3.2, 3.4), [fac, fac, ROOF, ROOF, fac, fac]); body.position.y = 4.2 + h / 2; body.castShadow = body.receiveShadow = true; g.add(body);
    box(W + .1, 4.2, D + .1, physMat({ color: '#1b2a3a', roughness: .08, metalness: .5, clearcoat: 1, emissive: '#0d1a26' }), 0, 2.1, 0, g); box(W + .5, .4, D + .5, mat('#e8e2d6'), 0, 4.3, 0, g);
    box(3.2, 3.6, .2, mat('#c9a227', { metalness: .8, roughness: .3 }), 0, 1.8, fz + .06, g);
    const sm = new THREE.MeshStandardMaterial({ map: signTex('ZU VERKAUFEN', `${s.flats} Wohnungen · ab ${fmt(APTS.apt1[1])}`, '#c1121f', '#ffffff'), emissive: '#ffffff', emissiveIntensity: .5 }); sm.emissiveMap = sm.map; const sg = new THREE.Mesh(new THREE.PlaneGeometry(9, 2.25), sm); sg.position.set(0, 6.2, fz + .3); g.add(sg);
    const nm = new THREE.Mesh(new THREE.PlaneGeometry(10, 1.4), new THREE.MeshBasicMaterial({ map: signTex(shop.name.replace('NEUBAU ', ''), 'Neubau · bezugsfertig', '#2b2f36', '#f1d18a'), toneMapped: false })); nm.position.set(0, 3.6 + .9, fz + .35); nm.scale.setScalar(.6); g.add(nm);
    const door = row.clone().addScaledVector(n, D / 2 + 2.2); shopDoors[shop.id] = { pos: door, n };
    interacts.push({ loc: 'out', door: true, dr: 2.1, dir: n.clone().negate(), pos: door, r: 2.6, label: `${shop.name.replace('NEUBAU ', '')}: Wohnungen ansehen`, fn: () => aptMenu(shop.name.replace('NEUBAU ', '') + ' – Neubau', shop.id) });
    return;
  }
  // slab + built floors (concrete skeleton), the newest floors still open
  box(W, .5, D, conc, 0, .25, 0, g);
  for (let f = 0; f < fl; f++) { const y = .5 + f * 3.4; box(W - 1, .3, D - 1, conc, 0, y + 3.25, 0, g); for (const x of [-W / 2 + 1, -W / 4, 0, W / 4, W / 2 - 1]) for (const z of [-D / 2 + 1, D / 2 - 1]) box(.45, 3.1, .45, conc, x, y + 1.6, z, g);
    if (f < fl - 2) { const wm = mat('#6f8796', { roughness: .2, metalness: .5 }); box(W - 1.2, 2.6, .1, wm, 0, y + 1.7, D / 2 - .9, g); } }
  // scaffolding on the street side
  const H = .5 + Math.max(1, fl) * 3.4 + 1; for (let x = -W / 2 + .5; x <= W / 2 - .5; x += 2.5) box(.08, H, .08, mat('#b8bcc0', { metalness: .7 }), x, H / 2, fz + .6, g);
  for (let y = 2; y < H; y += 2) { box(W, .06, .06, mat('#b8bcc0', { metalness: .7 }), 0, y, fz + .6, g); box(W, .05, .7, mat('#8a6a3a', { roughness: 1 }), 0, y - .03, fz + .25, g); }
  const netM = new THREE.Mesh(new THREE.PlaneGeometry(W, H), new THREE.MeshStandardMaterial({ color: '#3a7a4a', transparent: true, opacity: .35, side: THREE.DoubleSide, depthWrite: false })); netM.position.set(0, H / 2, fz + .75); g.add(netM);
  // fence with banner + gate
  const banner = new THREE.MeshStandardMaterial({ map: signTex('IRON BAU', `${shop.name.replace('NEUBAU ', '')} · ${s.flats} Wohnungen · fertig am ${dateTxt}`, '#1b1b1b', '#ffb000'), roughness: .8 });
  for (const sx of [-1, 1]) { const p = box(W / 2 - 2.5, 2.2, .1, banner, sx * (W / 4 + 1.25), 1.1, fz + 2.2, g); }
  box(.1, 2.2, D + 4.4, mat('#d0d0d0', { metalness: .4 }), -W / 2, 1.1, 0, g); box(.1, 2.2, D + 4.4, mat('#d0d0d0', { metalness: .4 }), W / 2, 1.1, 0, g);
  // progress board
  const pct = Math.round(prog * 100); const board = new THREE.Mesh(new THREE.PlaneGeometry(4, 2.2), new THREE.MeshBasicMaterial({ map: canvasTex(512, 280, (c, w, h) => { c.fillStyle = '#ffb000'; c.fillRect(0, 0, w, h); c.fillStyle = '#1b1b1b'; c.font = 'bold 40px "Russo One"'; c.textAlign = 'center'; c.fillText('BAUFORTSCHRITT', w / 2, 60); c.fillRect(40, 100, w - 80, 60); c.fillStyle = '#3fd13a'; c.fillRect(46, 106, (w - 92) * prog, 48); c.fillStyle = '#1b1b1b'; c.font = 'bold 34px sans-serif'; c.fillText(`${pct} % · fertig am ${dateTxt}`, w / 2, 215); c.font = '24px sans-serif'; c.fillText('Danach: Wohnungen zu kaufen!', w / 2, 255); }), toneMapped: false })); board.position.set(W / 2 - 4, 3.2, fz + 2.3); g.add(board);
  // tower crane: the jib turns slowly
  const cpos = new V3(-W / 2 + 4, 0, -D / 2 + 3); const th = H + 14; for (const [a, b2] of [[-.6, -.6], [.6, -.6], [-.6, .6], [.6, .6]]) box(.12, th, .12, steel, cpos.x + a, th / 2, cpos.z + b2, g); for (let y = 2; y < th; y += 2) { box(1.3, .08, .08, steel, cpos.x, y, cpos.z - .6, g); box(1.3, .08, .08, steel, cpos.x, y, cpos.z + .6, g); }
  g.updateMatrixWorld(true); const jw = new THREE.Vector3(); g.localToWorld(jw.copy(cpos).setY(th));
  const jib = new THREE.Group(); jib.position.copy(jw); scene.add(jib); box(26, .9, .9, steel, 7, 0, 0, jib); box(8, .9, .9, steel, -5, 0, 0, jib); box(2.2, 1.6, 2, mat('#e9e4da'), -7, -.4, 0, jib); box(2, 1.8, 1.6, mat('#7a7a7a'), -8.5, -.9, 0, jib); box(1.6, 1.6, 1.6, mat('#ffb000'), 0, 1.2, 0, jib);
  const cable = new THREE.Mesh(new THREE.CylinderGeometry(.03, .03, 1, 4), mat('#222')); jib.add(cable); const hook = box(1.8, .5, 1.8, mat('#6b4a2f'), 0, 0, 0, jib); siteFx.jibs.push({ jib, cable, hook, t: Math.random() * 10, th, reach: 12 });
  // workers
  for (let k = 0; k < 3; k++) { const w = makeCharacter('#ffb000'); const lp = new V3(-W / 2 + 6 + k * 7, .15, fz + 1.2); w.root.position.copy(g.localToWorld(lp)); w.root.rotation.y = Math.atan2(n.x, n.z) + Math.PI + CHAR_ROT; w.play(k === 1 ? 'walk' : 'idle', k === 1 ? 0 : 1); roomNPCs.push(w); }
}
function updateSites(dt) {
  for (const s of siteFx.jibs) { s.t += dt; if (s.jib.position.distanceToSquared(player.pos) > 250 * 250) continue; s.jib.rotation.y = Math.sin(s.t * .07) * 1.4; const reach = 8 + (Math.sin(s.t * .13) * .5 + .5) * 12, drop = 6 + (Math.sin(s.t * .11) * .5 + .5) * (s.th - 10);
    s.hook.position.set(reach, -drop, 0); s.cable.position.set(reach, -drop / 2, 0); s.cable.scale.y = drop; }
}

// ---------------------------------------------------------------- IRONS ZAUBERWALD: original glowing jungle island north of the fun park
const WALD = { x0: 660, x1: 960, z0: -480, z1: -232 }, WALDC = new V3(810, 0, -356);
const inWald = (x, z, m = 0) => x >= WALD.x0 - m && x <= WALD.x1 + m && z >= WALD.z0 - m && z <= WALD.z1 + m;
WALKWAYS.push({ x0: 800, x1: 808, z0: -236, z1: -146 });
const WALD_BG = new THREE.Color('#061a1e');
const waldFx = { k: 0, spirits: null, sp: null, tendrils: [], pond: null, falls: null, rocks: [], tree: null };
function buildWald() {
  const g = new THREE.Group(); g.name = 'waldisl'; scene.add(g);
  const iw = WALD.x1 - WALD.x0, idp = WALD.z1 - WALD.z0, cx = WALDC.x, cz = WALDC.z, rng = hashRng('zauberwald');
  // mossy ground with glowing speckles
  const moss = canvasTex(512, 512, (c, w, h) => { c.fillStyle = '#10261f'; c.fillRect(0, 0, w, h); for (let k = 0; k < 4000; k++) { c.fillStyle = `hsla(${150 + rng() * 40},45%,${10 + rng() * 14}%,.8)`; c.fillRect(rng() * w, rng() * h, 3 + rng() * 6, 2 + rng() * 4); } }, [iw / 12, idp / 12]);
  const mossE = canvasTex(512, 512, (c, w, h) => { c.fillStyle = '#000'; c.fillRect(0, 0, w, h); for (let k = 0; k < 900; k++) { c.fillStyle = ['#19e3ff', '#7dffb0', '#b66bff', '#ff4fd8'][k % 4]; c.globalAlpha = .4 + rng() * .6; c.beginPath(); c.arc(rng() * w, rng() * h, .8 + rng() * 1.6, 0, 7); c.fill(); } }, [iw / 12, idp / 12]);
  box(iw, 8, idp, mat('#1a2a1e', { roughness: 1 }), cx, -4.01, cz, g);
  const gm = new THREE.MeshStandardMaterial({ map: moss, emissive: '#ffffff', emissiveMap: mossE, emissiveIntensity: .9, roughness: 1 }); const gr = new THREE.Mesh(new THREE.PlaneGeometry(iw, idp), gm); gr.rotation.x = -Math.PI / 2; gr.position.set(cx, .01, cz); gr.receiveShadow = true; g.add(gr);
  const shelf = new THREE.Mesh(new THREE.PlaneGeometry(iw + 40, idp + 40), new THREE.MeshStandardMaterial({ color: '#1f6a6a', roughness: .9, transparent: true, opacity: .45, depthWrite: false })); shelf.rotation.x = -Math.PI / 2; shelf.position.set(cx, WATER_Y + .02, cz); shelf.renderOrder = 1; g.add(shelf);
  // bridge of glowing roots from the fun park
  { const w = WALKWAYS[WALKWAYS.length - 1], x = (w.x0 + w.x1) / 2, z = (w.z0 + w.z1) / 2, D = w.z1 - w.z0; box(8, .5, D, new THREE.MeshStandardMaterial({ map: woodTex('#4a3524', [1, 20]), roughness: .9 }), x, -.2, z, g);
    for (const s of [-1, 1]) { const rail = box(.25, .25, D, new THREE.MeshStandardMaterial({ color: '#2a1d14', emissive: '#19e3c6', emissiveIntensity: .5 }), x + s * 3.9, .9, z, g); addBox('out', x + s * 4 - .15, x + s * 4 + .15, w.z0, w.z1); for (let k = w.z0; k < w.z1; k += 6) { cyl(.1, .14, 1, mat('#2a1d14'), x + s * 3.9, .45, k, g, 6); cyl(.25, .25, 6, mat('#2a1d14'), x + s * 3.6, -3.4, k, g, 8); } } }
  // entrance arch
  { const ax = 804, az = -236; for (const s of [-1, 1]) { const t = cyl(.7, 1.1, 11, mat('#2a1d14', { roughness: .9 }), ax + s * 6, 5.5, az, g, 10); t.rotation.z = s * .12; addBoxC('out', ax + s * 6, az, 1, 1); }
    const arch = new THREE.Mesh(new THREE.TorusGeometry(6.2, .5, 10, 30, Math.PI), new THREE.MeshStandardMaterial({ color: '#1b2a20', emissive: '#7dffb0', emissiveIntensity: .7 })); arch.position.set(ax, 10, az); g.add(arch);
    const sm = new THREE.MeshStandardMaterial({ map: signTex('IRONS ZAUBERWALD', 'Leuchtender Urwald · Betreten auf eigene Magie', '#08140f', '#7dffb0', true), emissive: '#ffffff', emissiveIntensity: .9, transparent: true }); sm.emissiveMap = sm.map; const sg = new THREE.Mesh(new THREE.PlaneGeometry(9, 2.25), sm); sg.position.set(ax, 13.6, az + .2); g.add(sg);
    const back = sg.clone(); back.rotation.y = Math.PI; back.position.z = az - .2; g.add(back); }
  const MC = {}, cm = (k, f) => MC[k] ||= f(); const glow = (c, i = 1.6) => cm('g' + c + i, () => new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: i, roughness: .6 }));
  const GLOWC = ['#19e3ff', '#7dffb0', '#b66bff', '#ff4fd8', '#5ab8ff'];
  const bark = new THREE.MeshStandardMaterial({ map: canvasTex(128, 512, (c, w, h) => { c.fillStyle = '#2a1f1a'; c.fillRect(0, 0, w, h); for (let k = 0; k < 60; k++) { c.strokeStyle = `rgba(${rng() < .5 ? '10,8,6' : '70,55,45'},.7)`; c.lineWidth = 2 + rng() * 4; c.beginPath(); const x = rng() * w; c.moveTo(x, 0); c.bezierCurveTo(x + 10, h * .3, x - 10, h * .6, x + 5, h); c.stroke(); } c.strokeStyle = 'rgba(25,227,255,.8)'; c.lineWidth = 2; for (let k = 0; k < 6; k++) { c.beginPath(); const x = rng() * w; c.moveTo(x, rng() * h); c.lineTo(x + (rng() - .5) * 20, rng() * h); c.stroke(); } }, [2, 3]), emissive: '#ffffff', roughness: .95 });
  bark.emissiveMap = canvasTex(128, 512, (c, w, h) => { c.fillStyle = '#000'; c.fillRect(0, 0, w, h); c.strokeStyle = '#19e3ff'; c.lineWidth = 2; for (let k = 0; k < 6; k++) { c.beginPath(); const x = (k * 37) % w; c.moveTo(x, (k * 91) % h); c.lineTo(x + 8, (k * 91) % h + 120); c.stroke(); } }, [2, 3]); bark.emissiveIntensity = .7;
  const trees = [], free = (x, z, r) => !(Math.abs(x - 804) < 10 && z > WALD.z1 - 40) && Math.hypot(x - WALDC.x, z - WALDC.z) > r && trees.every(t => Math.hypot(t[0] - x, t[1] - z) > t[2] + 6);
  // the giant spirit tree in the centre
  { const T = new THREE.Group(); T.position.copy(WALDC); g.add(T);
    for (let k = 0; k < 7; k++) { const a = k / 7 * Math.PI * 2; const root = cyl(.9, 2.2, 14, bark, Math.cos(a) * 4.5, 3, Math.sin(a) * 4.5, T, 8); root.rotation.z = Math.cos(a) * .5; root.rotation.x = -Math.sin(a) * .5; }
    cyl(3.2, 5.2, 34, bark, 0, 17, 0, T, 14); for (let k = 0; k < 6; k++) { const a = k / 6 * Math.PI * 2 + .3; const br = cyl(.8, 1.6, 16, bark, Math.cos(a) * 5, 34, Math.sin(a) * 5, T, 8); br.rotation.z = Math.cos(a) * .9; br.rotation.x = -Math.sin(a) * .9; }
    for (let k = 0; k < 14; k++) { const a = k / 14 * Math.PI * 2, rr = 9 + (k % 3) * 5; const cap = new THREE.Mesh(new THREE.SphereGeometry(7 + (k % 4), 14, 8), cm('scap' + k % 5, () => new THREE.MeshStandardMaterial({ color: '#0f3a3a', emissive: GLOWC[k % 5], emissiveIntensity: .35, roughness: .8 }))); cap.scale.set(1, .32, 1); cap.position.set(Math.cos(a) * rr, 38 + (k % 4) * 3, Math.sin(a) * rr); T.add(cap); }
    // glowing hanging tendrils (they sway)
    const tm = new THREE.MeshBasicMaterial({ color: '#c8a0ff', transparent: true, opacity: .85, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    for (let k = 0; k < (Q.ao ? 48 : 24); k++) { const a = rng() * Math.PI * 2, rr = 6 + rng() * 18, L = 10 + rng() * 18; const te = new THREE.Mesh(new THREE.CylinderGeometry(.05, .12, L, 4), tm); te.geometry.translate(0, -L / 2, 0); const piv = new THREE.Group(); piv.position.set(WALDC.x + Math.cos(a) * rr, 36, WALDC.z + Math.sin(a) * rr); piv.add(te); const tip = new THREE.Mesh(new THREE.SphereGeometry(.35, 8, 6), tm); tip.position.y = -L; piv.add(tip); scene.add(piv); waldFx.tendrils.push({ piv, ph: rng() * 6 }); }
    addBoxC('out', WALDC.x, WALDC.z, 5.5, 5.5); trees.push([WALDC.x, WALDC.z, 14]);
    interacts.push({ loc: 'out', pos: WALDC.clone().add(new V3(0, 0, 9)), r: 4, label: '🌳 Am Seelenbaum meditieren', fn: () => { action = { label: 'Meditieren …', t: 0, dur: 4, done: () => { stats.fun = Math.min(100, stats.fun + 15); stats.energy = Math.min(100, stats.energy + 25); drunk = 0; toast('✨ Der Seelenbaum schenkt dir Ruhe. Spaß +15 · Energie +25', '#7dffb0'); spiritBurst(); } }; } }); }
  // giant glowing trees
  for (let n = 0, tries = 0; n < 44 && tries < 900; tries++) { const x = WALD.x0 + 12 + rng() * (iw - 24), z = WALD.z0 + 12 + rng() * (idp - 24); if (!free(x, z, 30)) continue; n++;
    const h = 18 + rng() * 22, r0 = .9 + rng() * 1, T = new THREE.Group(); T.position.set(x, 0, z); g.add(T); const lean = (rng() - .5) * .2;
    const tr = cyl(r0 * .6, r0 * 1.3, h, bark, 0, h / 2, 0, T, 9); tr.rotation.z = lean; for (let k = 0; k < 4; k++) { const a = k / 4 * Math.PI * 2 + rng(); const rt = cyl(.2, .6, 4, bark, Math.cos(a) * r0 * 1.4, 1.2, Math.sin(a) * r0 * 1.4, T, 6); rt.rotation.z = Math.cos(a) * .7; rt.rotation.x = -Math.sin(a) * .7; }
    const col = GLOWC[n % 5], kind = n % 3;
    if (kind === 0) for (let k = 0; k < 4; k++) { const cap = new THREE.Mesh(new THREE.SphereGeometry(3.5 + rng() * 2.5, 12, 7), cm('cap' + col, () => new THREE.MeshStandardMaterial({ color: '#0f3a33', emissive: col, emissiveIntensity: .3, roughness: .8 }))); cap.scale.set(1, .35, 1); cap.position.set(Math.sin(lean) * -h + (rng() - .5) * 4, h - 1 + k * 1.2, (rng() - .5) * 4); T.add(cap); }
    else if (kind === 1) for (let k = 0; k < 8; k++) { const a = k / 8 * Math.PI * 2; const leaf = new THREE.Mesh(new THREE.ConeGeometry(1.6, 7, 6, 1, true), cm('leaf' + col, () => new THREE.MeshStandardMaterial({ color: '#103a2a', emissive: col, emissiveIntensity: .45, side: THREE.DoubleSide, roughness: .7 }))); leaf.position.set(Math.sin(lean) * -h + Math.cos(a) * 3, h + .5, Math.sin(a) * 3); leaf.rotation.z = Math.cos(a) * 1.2; leaf.rotation.x = -Math.sin(a) * 1.2; T.add(leaf); }
    else { const bulb = new THREE.Mesh(new THREE.SphereGeometry(2.6, 14, 10), cm('bulb' + col, () => new THREE.MeshStandardMaterial({ color: '#2a0f3a', emissive: col, emissiveIntensity: .8, roughness: .3 }))); bulb.position.set(Math.sin(lean) * -h, h + 1.5, 0); T.add(bulb); for (let k = 0; k < 5; k++) { const a = k / 5 * Math.PI * 2; const p = cyl(.08, .08, 6, glow(col, 1.2), Math.sin(lean) * -h + Math.cos(a) * 2, h - 2.5, Math.sin(a) * 2, T, 4); } }
    addBoxC('out', x, z, r0 * 1.1, r0 * 1.1); trees.push([x, z, r0 + 2]); }
  // glowing mushrooms + fern plants (instanced)
  { const geoS = new THREE.CylinderGeometry(.08, .12, 1, 6); geoS.translate(0, .5, 0); const geoC = new THREE.SphereGeometry(.5, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2);
    const NM = Q.ao ? 420 : Q.photo ? 300 : 160; const stem = new THREE.InstancedMesh(geoS, mat('#e9e4da', { roughness: .7 }), NM), capM = new THREE.InstancedMesh(geoC, new THREE.MeshBasicMaterial({ color: '#ffffff' }), NM);
    const o = new THREE.Object3D(), c = new THREE.Color();
    for (let k = 0; k < NM; k++) { let x, z; do { x = WALD.x0 + 4 + rng() * (iw - 8); z = WALD.z0 + 4 + rng() * (idp - 8); } while (Math.abs(x - 804) < 5 && z > WALD.z1 - 30);
      const s = .4 + rng() * (rng() < .1 ? 2.6 : .9); o.position.set(x, 0, z); o.rotation.set(0, rng() * 6, (rng() - .5) * .2); o.scale.set(s, s * (.8 + rng() * .6), s); o.updateMatrix(); stem.setMatrixAt(k, o.matrix);
      o.position.y = s * (.8 + rng() * .3); o.scale.set(s * (.8 + rng() * .5), s * .6, s * (.8 + rng() * .5)); o.updateMatrix(); capM.setMatrixAt(k, o.matrix); capM.setColorAt(k, c.set(GLOWC[k % 5]).multiplyScalar(.9)); }
    stem.userData.dyn = capM.userData.dyn = true; g.add(stem, capM);
    const NF = Q.ao ? 700 : Q.photo ? 450 : 200; const fern = new THREE.InstancedMesh(new THREE.ConeGeometry(.14, 1.5, 4), new THREE.MeshBasicMaterial({ color: '#ffffff' }), NF * 4);
    for (let k = 0; k < NF; k++) { const x = WALD.x0 + 3 + rng() * (iw - 6), z = WALD.z0 + 3 + rng() * (idp - 6), hide = Math.abs(x - 804) < 5 && z > WALD.z1 - 30, col = GLOWC[(k * 7) % 5];
      for (let b2 = 0; b2 < 4; b2++) { const a = b2 / 4 * Math.PI * 2 + rng(); o.position.set(x + Math.cos(a) * .2, .55, z + Math.sin(a) * .2); o.rotation.set(Math.sin(a) * .5, 0, -Math.cos(a) * .5); o.scale.setScalar(hide ? 0 : .7 + rng() * .8); o.updateMatrix(); fern.setMatrixAt(k * 4 + b2, o.matrix); fern.setColorAt(k * 4 + b2, c.set(col).multiplyScalar(.28 + rng() * .25)); } }
    fern.userData.dyn = true; g.add(fern); }
  // glowing pond with waterfall from a floating rock
  { const px = 880, pz = -300; const pond = new THREE.Mesh(new THREE.CircleGeometry(16, 40), physMat({ color: '#06232c', emissive: '#0f8fb0', emissiveIntensity: .3, roughness: .05, clearcoat: 1, transparent: true, opacity: .92 })); pond.rotation.x = -Math.PI / 2; pond.position.set(px, .05, pz); g.add(pond); waldFx.pond = pond;
    for (let k = 0; k < 22; k++) { const a = k / 22 * Math.PI * 2; const st = new THREE.Mesh(new THREE.DodecahedronGeometry(1 + rng() * 1.2, 0), mat('#3a4a44', { roughness: .9 })); st.position.set(px + Math.cos(a) * 16.5, .3, pz + Math.sin(a) * 16.5); st.scale.y = .6; g.add(st); }
    const fallM = new THREE.MeshBasicMaterial({ map: canvasTex(64, 256, (c, w, h) => { for (let y = 0; y < h; y++) { c.fillStyle = `rgba(160,240,255,${.25 + .55 * Math.random()})`; c.fillRect(0, y, w, 1); } }, [1, 2]), transparent: true, opacity: .8, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
    const falls = new THREE.Mesh(new THREE.PlaneGeometry(5, 26), fallM); falls.position.set(px + 4, 13, pz - 6); falls.userData.dyn = true; scene.add(falls); waldFx.falls = falls; }
  // floating rocks with vines (the signature look)
  for (let k = 0; k < 7; k++) { const R = new THREE.Group(); const a = k / 7 * Math.PI * 2, rr = 60 + (k % 3) * 25; R.position.set(WALDC.x + Math.cos(a) * rr, 32 + (k % 4) * 9, WALDC.z + Math.sin(a) * rr * .6);
    const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(6 + (k % 3) * 2, 1), mat('#3d4a40', { roughness: .95 })); rock.scale.set(1.3, .7, 1); R.add(rock); const top = new THREE.Mesh(new THREE.SphereGeometry(6 + (k % 3) * 2, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#12301f', emissive: GLOWC[k % 5], emissiveIntensity: .18 })); top.scale.set(1.25, .35, .95); top.position.y = 2; R.add(top);
    for (let v = 0; v < 6; v++) { const L = 8 + rng() * 16; const vine = cyl(.06, .06, L, glow(GLOWC[(k + v) % 5], 1), (rng() - .5) * 10, -L / 2 - 2, (rng() - .5) * 6, R, 4); }
    if (k === 0) { R.position.set(884, 30, -306); } scene.add(R); R.userData.dyn = true; waldFx.rocks.push({ R, y0: R.position.y, ph: k }); }
  // floating spirit seeds (points that drift up)
  { const N = Q.ao ? 2400 : Q.photo ? 1500 : 600, pos = new Float32Array(N * 3), col = new Float32Array(N * 3), c = new THREE.Color();
    for (let k = 0; k < N; k++) { pos[k * 3] = WALD.x0 + rng() * iw; pos[k * 3 + 1] = rng() * 30; pos[k * 3 + 2] = WALD.z0 + rng() * idp; c.set(GLOWC[k % 5]); col[k * 3] = c.r; col[k * 3 + 1] = c.g; col[k * 3 + 2] = c.b; }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const pm = new THREE.PointsMaterial({ size: .35, vertexColors: true, transparent: true, opacity: .9, blending: THREE.AdditiveBlending, depthWrite: false, map: glowTex ||= canvasTex(128, 128, (g2, w, h) => { const gr2 = g2.createRadialGradient(64, 64, 4, 64, 64, 64); gr2.addColorStop(0, 'rgba(255,255,255,1)'); gr2.addColorStop(.55, 'rgba(255,255,255,.55)'); gr2.addColorStop(1, 'rgba(255,255,255,0)'); g2.fillStyle = gr2; g2.fillRect(0, 0, w, h); }), toneMapped: false });
    const pts = new THREE.Points(geo, pm); pts.frustumCulled = false; scene.add(pts); waldFx.spirits = pts; }
  // gentle wandering forest creatures: glowing jellyfish-like "Lumis" that hover around
  waldFx.lumis = []; for (let k = 0; k < 10; k++) { const L = new THREE.Group(); const bell = new THREE.Mesh(new THREE.SphereGeometry(.7, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: GLOWC[k % 5], emissive: GLOWC[k % 5], emissiveIntensity: 1.4, transparent: true, opacity: .75 })); L.add(bell);
    for (let t = 0; t < 6; t++) { const a = t / 6 * Math.PI * 2; cyl(.02, .02, 1.6, glow(GLOWC[k % 5], 2), Math.cos(a) * .4, -.8, Math.sin(a) * .4, L, 3); } scene.add(L); waldFx.lumis.push({ L, a: rng() * 6, r: 20 + rng() * 80, h: 3 + rng() * 6, sp: .05 + rng() * .08 }); }
}
function spiritBurst() { if (!waldFx.spirits) return; waldFx.burst = 3; }
function updateWald(dt) {
  if (!waldFx.spirits) return; const me = player, out = me.loc === 'out'; const p = me.mode === 'car' ? cars[playerCarIdx].pos : me.pos;
  const inside = out && inWald(p.x, p.z, 25); waldFx.k = damp(waldFx.k, inside ? 1 : 0, 1.5, dt); const k = waldFx.k;
  const near = out && inWald(camera.position.x, camera.position.z, 260);
  waldFx.spirits.visible = near; for (const t of waldFx.tendrils) t.piv.visible = near; for (const l of waldFx.lumis) l.L.visible = near; if (waldFx.falls) waldFx.falls.visible = near;
  if (!near) return; const t = performance.now() / 1000;
  { const a = waldFx.spirits.geometry.attributes.position, arr = a.array, up = dt * (waldFx.burst > 0 ? 6 : .6); waldFx.burst = Math.max(0, (waldFx.burst || 0) - dt); for (let i = 1; i < arr.length; i += 3) { arr[i] += up * (.5 + (i % 7) / 7); if (arr[i] > 30) arr[i] = 0; } a.needsUpdate = true; }
  for (const te of waldFx.tendrils) { te.piv.rotation.z = Math.sin(t * .6 + te.ph) * .06; te.piv.rotation.x = Math.cos(t * .5 + te.ph) * .05; }
  for (const r of waldFx.rocks) r.R.position.y = r.y0 + Math.sin(t * .3 + r.ph) * 1.2;
  for (const l of waldFx.lumis) { l.a += l.sp * dt; l.L.position.set(WALDC.x + Math.cos(l.a) * l.r, l.h + Math.sin(t * 1.3 + l.r) * .8, WALDC.z + Math.sin(l.a) * l.r * .7); l.L.scale.y = 1 + Math.sin(t * 3 + l.r) * .15; }
  if (waldFx.falls) waldFx.falls.material.map.offset.y = (t * .8) % 1; if (waldFx.pond) waldFx.pond.material.emissiveIntensity = .28 + Math.sin(t * 1.2) * .08;
  // the forest's own mood: dusky teal fog, softer sun, more bloom
  if (out && k > .01) { outFog.color.lerp(_c2.set('#0a2a30'), k * .85); outFog.near = lerp(outFog.near, 10, k); outFog.far = lerp(outFog.far, 170, k); sun.intensity *= 1 - .65 * k; hemi.intensity *= 1 - .5 * k; scene.environmentIntensity *= 1 - .5 * k;
    if (bloom) { bloom.strength += .45 * k; bloom.threshold = lerp(bloom.threshold, .6, k); } sky.visible = sky.visible && k < .95; if (k > .95) scene.background = WALD_BG; }
}

// ---------------------------------------------------------------- NEON TV: TV station with city news + weather today/tomorrow
SHOPS.push({ id: 'tvst', name: 'NEON TV', sub: 'Sender · Stadt-News · Wetter', block: [0, 2], side: [0, -1], cells: 3, h: 16, wall: '#1d2433', accent: '#ff3d8b', sign: ['#0b0f1a', '#ff3d8b'], neon: true, icon: '📺' });
SHOP_WELCOME.tvst = '📺 Willkommen bei NEON TV – wir sind live!';
const WX = [['☀️', 'Sonnig'], ['🌤️', 'Heiter'], ['☁️', 'Bewölkt'], ['🌧️', 'Regenschauer'], ['⛈️', 'Gewitter'], ['🌫️', 'Neon-Nebel']];
function forecast(dayOff = 0) {
  const d = new Date(Date.now() + dayOff * 864e5), key = d.getFullYear() * 400 + d.getMonth() * 32 + d.getDate(); const h = x => { const v = Math.sin(key * 12.9898 + x * 78.233) * 43758.5453; return v - Math.floor(v); };
  const wi = Math.floor(h(1) * 100) < 35 ? 0 : h(2) < .3 ? 1 : h(3) < .45 ? 2 : h(4) < .7 ? 3 : h(5) < .5 ? 4 : 5;
  const hi = Math.round(17 + h(6) * 9 - (wi >= 3 ? 3 : 0)), lo = hi - 5 - Math.round(h(7) * 4), rain = wi >= 3 ? 55 + Math.round(h(8) * 40) : Math.round(h(8) * 25), wind = Math.round(6 + h(9) * 26);
  return { icon: WX[wi][0], txt: WX[wi][1], hi, lo, rain, wind, date: d.toLocaleDateString('de-DE', { weekday: 'long', day: '2-digit', month: '2-digit' }) };
}
function cityNews() {
  const L = [];
  for (const sh of SHOPS) if (sh.site) { const p = Math.round(siteProg(sh.site) * 100), nm = sh.name.replace('NEUBAU ', ''); L.push(p >= 100 ? `Neubau „${nm}“ ist fertig: ${sh.site.flats} Wohnungen jetzt zu kaufen!` : `Baustelle „${nm}“ zu ${p} % fertig – Bezug ab ${sh.site.done.split('-').reverse().slice(0, 2).join('.')}.`); }
  L.push(`${net.online || 1} ${(net.online || 1) === 1 ? 'Mensch ist' : 'Menschen sind'} gerade in Neon City unterwegs.`);
  if (curEvent === 'gold') L.push('Goldene Stunde: Die ganze Stadt glänzt heute golden!'); if (curEvent === 'neon') L.push('Neon-Nacht! Die Stadt leuchtet in allen Farben.'); if (curEvent === 'winter') L.push('Winter-Wonderland: Schnee in Neon City – Schneeballschlacht erlaubt!');
  if (cop.lastNews) L.push(cop.lastNews);
  L.push('Neon City Iron: Das neue Viertel mit Strand, Palmen und 12 Läden lockt Besucher über die Brücke.');
  if (net.state.ownOpen) L.push('Sensation: Der Owner hat seine Privatinsel für Gäste geöffnet!');
  L.push(spaOpen() ? 'Die Spa-Insel „Neon Lagune“ hat geöffnet – Eintritt 50 €.' : 'Die Neon Lagune hat gerade geschlossen und öffnet um 10 Uhr.');
  L.push(...['Iron Kart Sport 3000: Der neue Hypercar-Star bei IRON MOTORS sorgt für Staunen.', 'Im Zauberwald wurden wieder leuchtende Lumis gesichtet.', 'IRON STYLE: Neue Sommer-Kollektion „Palmenküste“ eingetroffen.', 'Neon Burger meldet Rekord: 10.000 Neon Classics in einer Woche.', 'Iron Döner: „Mit alles“ bleibt das beliebteste Wort der Stadt.', 'Stadtbank: Zinsen bleiben stabil, Bürger sparen fleißig.', 'Der Freizeitpark meldet lange Schlangen an der Achterbahn.', 'Hafenbar bekommt neue Cocktail-Karte.']);
  return L;
}
const tvst = { on: false, cv: null, g: null, t0: 0, tex: null, wall: null, last: 0 };
function drawNews(g, W, H, t) {
  const seg = Math.floor(t / 9) % 4, news = cityNews(), f0 = forecast(0), f1 = forecast(1), now = weatherNow();
  const bg = g.createLinearGradient(0, 0, W, H); bg.addColorStop(0, '#0b1730'); bg.addColorStop(1, '#2a0f3a'); g.fillStyle = bg; g.fillRect(0, 0, W, H);
  g.strokeStyle = 'rgba(255,61,139,.15)'; for (let k = 0; k < 14; k++) { g.beginPath(); g.arc(W * .8, H * .3, 40 + k * 40 + (t * 20) % 40, 0, 7); g.stroke(); }
  g.fillStyle = '#ff3d8b'; g.fillRect(28, 26, 170, 46); g.fillStyle = '#fff'; g.font = 'bold 30px "Russo One", Impact'; g.textAlign = 'left'; g.fillText('NEON TV', 42, 60);
  g.fillStyle = '#e63946'; g.fillRect(210, 34, 84, 30); g.fillStyle = '#fff'; g.font = 'bold 20px sans-serif'; g.fillText('● LIVE', 220, 56);
  g.font = 'bold 22px sans-serif'; g.textAlign = 'right'; g.fillText(atmo.clock || '', W - 30, 58);
  g.textAlign = 'left';
  if (seg === 0 || seg === 3) { // news desk with anchor
    g.fillStyle = '#121a2e'; g.fillRect(0, H * .62, W, H * .2); g.fillStyle = '#ff3d8b'; g.fillRect(0, H * .62, W, 4);
    const ax = W * .22, ay = H * .62; g.fillStyle = '#1d3557'; g.beginPath(); g.ellipse(ax, ay, 70, 60, 0, Math.PI, 0); g.fill(); g.fillStyle = '#c68e6a'; g.beginPath(); g.arc(ax, ay - 92, 34, 0, 7); g.fill(); g.fillStyle = '#2a1a10'; g.beginPath(); g.arc(ax, ay - 104, 34, Math.PI, 0); g.fill();
    const mouth = Math.abs(Math.sin(t * 9)) * 6; g.fillStyle = '#5a1a1a'; g.fillRect(ax - 8, ay - 80, 16, 2 + mouth);
    g.fillStyle = 'rgba(0,0,0,.55)'; g.fillRect(W * .42, H * .18, W * .54, H * .4); g.fillStyle = '#ffd23f'; g.font = 'bold 26px sans-serif'; g.fillText(seg === 0 ? 'STADT-NACHRICHTEN' : 'NEON CITY AKTUELL', W * .44, H * .25);
    g.fillStyle = '#fff'; g.font = '22px sans-serif'; const off = Math.floor(t / 9) * 3; for (let k = 0; k < 3; k++) { const s = news[(off + k) % news.length]; wrapText(g, '• ' + s, W * .44, H * .32 + k * 62, W * .5, 26); }
  } else { // weather map
    const f = seg === 1 ? f0 : f1; g.fillStyle = 'rgba(0,0,0,.35)'; g.fillRect(40, 100, W - 80, H - 190);
    g.fillStyle = '#ffd23f'; g.font = 'bold 30px sans-serif'; g.fillText(seg === 1 ? 'WETTER HEUTE' : 'WETTER MORGEN', 70, 150); g.fillStyle = '#cfd8ff'; g.font = '22px sans-serif'; g.fillText(f.date, 70, 182);
    g.font = '120px sans-serif'; g.fillText(f.icon, 80, 330); g.fillStyle = '#fff'; g.font = 'bold 40px sans-serif'; g.fillText(f.txt, 250, 260); g.font = 'bold 64px sans-serif'; g.fillText(`${f.hi}°`, 250, 340); g.fillStyle = '#9fb4ff'; g.font = '38px sans-serif'; g.fillText(`/ ${f.lo}°`, 360, 340);
    g.fillStyle = '#fff'; g.font = '24px sans-serif'; g.fillText(`💧 Regen: ${f.rain} %`, W * .6, 240); g.fillText(`💨 Wind: ${f.wind} km/h`, W * .6, 280); if (seg === 1) g.fillText(now ? '🌧️ Gerade: Regen in der Stadt' : '🌤️ Gerade: trocken', W * .6, 320);
    // little city map with weather icons
    g.globalAlpha = .5; g.fillStyle = '#2bb6d6'; g.fillRect(W * .6, 340, 300, 60); g.fillStyle = '#78b04f'; g.fillRect(W * .6, 340, 120, 60); g.globalAlpha = 1; g.font = '30px sans-serif'; g.fillText(f.icon, W * .6 + 40, 382); g.fillText(f.icon, W * .6 + 200, 382);
  }
  // ticker
  g.fillStyle = '#ff3d8b'; g.fillRect(0, H - 56, 150, 56); g.fillStyle = '#fff'; g.font = 'bold 22px sans-serif'; g.fillText('TICKER', 22, H - 20); g.fillStyle = '#0b0f1a'; g.fillRect(150, H - 56, W - 150, 56);
  const tick = news.join('   +++   ') + '   +++   '; g.save(); g.beginPath(); g.rect(150, H - 56, W - 150, 56); g.clip(); g.fillStyle = '#fff'; g.font = '22px sans-serif'; const tw = g.measureText(tick).width; const x0 = 160 - (t * 90) % tw; g.fillText(tick, x0, H - 20); g.fillText(tick, x0 + tw, H - 20); g.restore();
}
function wrapText(g, s, x, y, w, lh) { const words = s.split(' '); let line = ''; for (const wd of words) { if (g.measureText(line + wd).width > w && line) { g.fillText(line, x, y); y += lh; line = ''; } line += wd + ' '; } g.fillText(line, x, y); }
function watchTV() {
  let ov = document.getElementById('tvov'); if (!ov) { ov = document.createElement('div'); ov.id = 'tvov'; ov.style.cssText = 'position:fixed;inset:0;z-index:60;background:rgba(0,0,0,.82);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px';
    const cv = document.createElement('canvas'); cv.width = 960; cv.height = 540; cv.style.cssText = 'width:min(92vw,160vh*0.9);max-width:1100px;border-radius:14px;box-shadow:0 0 40px #ff3d8b66;border:3px solid #222'; ov.append(cv);
    const b = document.createElement('button'); b.textContent = '✖ Fernseher aus (Esc)'; b.style.cssText = 'font:600 16px sans-serif;padding:10px 18px;border-radius:10px;border:0;background:#ff3d8b;color:#fff;cursor:pointer'; b.onclick = closeTV; ov.append(b); document.body.append(ov); tvst.cv = cv; tvst.g = cv.getContext('2d'); }
  ov.style.display = 'flex'; tvst.on = true; menuOpen = true;
}
function closeTV() { const ov = document.getElementById('tvov'); if (ov) ov.style.display = 'none'; tvst.on = false; menuOpen = false; }
addEventListener('keydown', e => { if (tvst.on && (e.key === 'Escape' || e.key === 'e' || e.key === 'E')) { e.stopPropagation(); closeTV(); } }, true);
function tvRooms() {
  // big video wall on the station facade
  { const d = shopDoors.tvst; if (d) { const cv = document.createElement('canvas'); cv.width = 768; cv.height = 432; tvst.wallG = cv.getContext('2d'); tvst.tex = new THREE.CanvasTexture(cv); tvst.tex.colorSpace = THREE.SRGBColorSpace;
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(16, 9), new THREE.MeshBasicMaterial({ map: tvst.tex, toneMapped: false })); const p = d.pos.clone().addScaledVector(d.n, -2.05); wall.position.set(p.x, 11.2, p.z); wall.rotation.y = Math.atan2(d.n.x, d.n.z); wall.userData.dyn = true; scene.add(wall); tvst.wall = wall;
    const fr = new THREE.Mesh(new THREE.BoxGeometry(16.6, 9.6, .4), mat('#111', { metalness: .6 })); fr.position.copy(wall.position).addScaledVector(d.n, -.25); fr.rotation.y = wall.rotation.y; scene.add(fr);
    // antenna mast + dishes on the roof
    const roof = d.pos.clone().addScaledVector(d.n, -9); const mast = new THREE.Mesh(new THREE.CylinderGeometry(.25, .5, 22, 8), mat('#c9ced5', { metalness: .8 })); mast.position.set(roof.x, 16 + 11, roof.z); scene.add(mast); const tip = new THREE.Mesh(new THREE.SphereGeometry(.5, 10, 8), new THREE.MeshStandardMaterial({ color: '#ff2020', emissive: '#ff2020', emissiveIntensity: 3 })); tip.position.set(roof.x, 38.2, roof.z); scene.add(tip); tvst.tip = tip;
    for (const s of [-1, 1]) { const dish = new THREE.Mesh(new THREE.SphereGeometry(2, 16, 8, 0, Math.PI * 2, 0, 1.1), mat('#e9ecef', { roughness: .4, metalness: .3 })); dish.material.side = THREE.DoubleSide; dish.position.set(roof.x + s * 8 * d.n.z, 17.5, roof.z - s * 8 * d.n.x); dish.rotation.x = -.9; dish.rotation.y = s; scene.add(dish); } } }
  // studio interior
  const r = room('tvst', 24, 30, 20, 7, physMat({ color: '#16181d', roughness: .3, clearcoat: .6 }), new THREE.MeshStandardMaterial({ color: '#2e3850', side: THREE.BackSide, roughness: .9 }), [[0, 6.5, -4, '#ffffff', 80], [-9, 6, 2, '#9fd3ff', 40], [9, 6, 2, '#ff9ecb', 40]]); r.soft = .5;
  const cv = document.createElement('canvas'); cv.width = 768; cv.height = 432; tvst.roomG = cv.getContext('2d'); tvst.roomTex = new THREE.CanvasTexture(cv); tvst.roomTex.colorSpace = THREE.SRGBColorSpace;
  const back = new THREE.Mesh(new THREE.PlaneGeometry(16, 9), new THREE.MeshBasicMaterial({ map: tvst.roomTex, toneMapped: false })); back.position.set(0, 4.2, -9.9); r.g.add(back);
  // news desk + anchors
  const desk = new THREE.Group(); desk.position.set(0, 0, -5); r.g.add(desk); const dm = physMat({ color: '#0b0f1a', roughness: .15, clearcoat: 1 }); box(7, 1.05, 1.3, dm, 0, .52, 0, desk); box(7.1, .06, 1.5, new THREE.MeshStandardMaterial({ color: '#ff3d8b', emissive: '#ff3d8b', emissiveIntensity: 1.5 }), 0, 1.08, 0, desk); box(6.8, .3, .05, new THREE.MeshBasicMaterial({ map: signTex('NEON TV NEWS', null, '#0b0f1a', '#ff3d8b', true), toneMapped: false }), 0, .55, .68, desk);
  addBoxC('tvst', r.base.x, r.base.z - 5, 3.6, .8); npcAt(r, -1.5, -6.1, 0, 'idle', '#1d3557'); npcAt(r, 1.5, -6.1, 0, 'idle', '#7a1020');
  // studio cameras, light rigs, green screen weather corner
  for (const [x, z, yaw] of [[-5, 3, .5], [0, 4, 0], [5, 3, -.5]]) { const cg = new THREE.Group(); cg.position.set(x, 0, z); cg.rotation.y = Math.PI + yaw; r.g.add(cg); for (let k = 0; k < 3; k++) { const l = cyl(.04, .04, 1.6, mat('#222'), Math.cos(k * 2.1) * .35, .75, Math.sin(k * 2.1) * .35, cg, 6); l.rotation.z = Math.cos(k * 2.1) * .25; l.rotation.x = -Math.sin(k * 2.1) * .25; } box(.5, .45, .9, mat('#1b1b1b', { roughness: .4 }), 0, 1.75, 0, cg); const lens = cyl(.15, .18, .3, mat('#0a0a0a', { metalness: .6, roughness: .2 }), 0, 1.75, .6, cg, 14); lens.rotation.x = Math.PI / 2; box(.12, .1, .05, new THREE.MeshStandardMaterial({ color: '#f00', emissive: '#f00', emissiveIntensity: 3 }), .15, 2.05, .3, cg); const wp = at(r, x, z); addBoxC('tvst', wp.x, wp.z, .5, .5); }
  for (const x of [-10, -4, 4, 10]) { box(.1, .1, 16, mat('#333', { metalness: .7 }), x, 6.6, 0, r.g); for (const z of [-6, 0, 6]) { const sp = cyl(.25, .35, .5, mat('#1b1b1b'), x, 6.25, z, r.g, 10); const lm = new THREE.Mesh(new THREE.CircleGeometry(.24, 14), new THREE.MeshBasicMaterial({ color: '#fff6e0' })); lm.position.set(x, 5.99, z); lm.rotation.x = Math.PI / 2; r.g.add(lm); } }
  const gs = new THREE.Mesh(new THREE.PlaneGeometry(6, 5), new THREE.MeshStandardMaterial({ color: '#19b34a', roughness: 1 })); gs.position.set(14.9, 2.5, -4); gs.rotation.y = -Math.PI / 2; r.g.add(gs); const gf = new THREE.Mesh(new THREE.PlaneGeometry(6, 4), new THREE.MeshStandardMaterial({ color: '#19b34a', roughness: 1 })); gf.rotation.x = -Math.PI / 2; gf.position.set(12, .01, -4); r.g.add(gf);
  npcAt(r, 13.2, -4, -Math.PI / 2, 'idle', '#ffd23f');
  // control room window
  const cw = new THREE.Mesh(new THREE.PlaneGeometry(10, 2.4), new THREE.MeshStandardMaterial({ color: '#0a1a2a', emissive: '#19e3ff', emissiveIntensity: .25, roughness: .05, metalness: .5 })); cw.position.set(0, 4.6, 9.9); cw.rotation.y = Math.PI; r.g.add(cw);
  interacts.push({ loc: 'tvst', pos: at(r, 0, -2.6), r: 3, label: '📺 Live-Sendung ansehen (News & Wetter)', fn: watchTV });
  interacts.push({ loc: 'tvst', pos: at(r, 11.5, -1.5), r: 2.4, label: '🌦️ Wetterbericht heute & morgen', fn: () => { const a = forecast(0), b = forecast(1); toast(`Heute ${a.icon} ${a.txt} ${a.hi}°/${a.lo}° · Regen ${a.rain} %`, '#19e3ff'); setTimeout(() => toast(`Morgen ${b.icon} ${b.txt} ${b.hi}°/${b.lo}° · Regen ${b.rain} %`, '#19e3ff'), 1600); } });
  interacts.push({ loc: 'out', pos: shopDoors.tvst.pos.clone().addScaledVector(shopDoors.tvst.n, 4), r: 3, label: '📺 Videowand: News ansehen', fn: watchTV });
}
function updateTVStation(dt) {
  const t = Date.now() / 1000, now = performance.now();
  if (tvst.on && tvst.g && now - tvst.last > 80) { tvst.last = now; drawNews(tvst.g, 960, 540, t); }
  if (tvst.tip) tvst.tip.visible = Math.floor(t * 1.2) % 2 === 0;
  if (now - (tvst.wallT || 0) > 250) { tvst.wallT = now;
    if (tvst.wall && player.loc === 'out' && tvst.wall.position.distanceToSquared(camera.position) < 180 * 180) { tvst.wallG.save(); tvst.wallG.scale(.8, .8); drawNews(tvst.wallG, 960, 540, t); tvst.wallG.restore(); tvst.tex.needsUpdate = true; }
    if (player.loc === 'tvst' && tvst.roomG) { tvst.roomG.save(); tvst.roomG.scale(.8, .8); drawNews(tvst.roomG, 960, 540, t); tvst.roomG.restore(); tvst.roomTex.needsUpdate = true; } }
}

// ---------------------------------------------------------------- NPCs talk (speech bubbles, conversations) + RP jobs from the JOBCENTER
SHOPS.push({ id: 'jobs', name: 'JOBCENTER', sub: 'Jobs · Taxi · Lieferdienst · Stadtreinigung', block: [2, 2], side: [0, -1], cells: 1, h: 9, wall: '#e9e4da', accent: '#2a9d8f', sign: ['#1d3557', '#ffffff'], icon: '💼' });
SHOP_WELCOME.jobs = '💼 JOBCENTER – Hier findet jeder Arbeit!';
const NPC_LINES = ['Schönes Wetter heute, oder?', 'Hast du den Iron Kart Sport 3000 gesehen? Wahnsinn!', 'Ich geh gleich zu Neon Burger.', 'Im Zauberwald soll es leuchtende Wesen geben …', 'Die Mieten hier … zum Glück gibt’s die Residenz.', 'Heute Abend Party im Neon Club!', 'Mein Döner war heute perfekt.', 'Hast du schon die Spa-Insel probiert?', 'Ich muss noch zur Bank.', 'Die Baustelle am Hafen wird bald fertig.', 'Pass auf, die Autofahrer hier sind wild!', 'Ich liebe diese Stadt bei Nacht.', 'Hast du NEON TV geschaut?', 'Der Chef soll eine eigene Insel haben …', 'Neue Schuhe von IRON STYLE!', 'Mein Chef hat mir heute frei gegeben.', 'Wo ist hier der nächste Kiosk?', 'Ich hab im Lotto gewonnen … nur 2 Euro.'];
const NPC_REPLIES = { hi: ['Mir geht’s super, danke!', 'Ganz okay. Viel Stress im Büro.', 'Bestens! Die Sonne scheint in Neon City.', 'Müde … zu lange in der Hafenbar gewesen.'], bye: ['Tschüss!', 'Bis bald!', 'Mach’s gut!', 'Ciao!'] };
const bubbles = []; let bubbleT = 2;
function bubbleSprite() { const cv = document.createElement('canvas'); cv.width = 512; cv.height = 128; const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true })); sp.scale.set(3.6, .9, 1); sp.renderOrder = 11; sp.visible = false; scene.add(sp); return { sp, cv, tex, t: 0, ped: null }; }
function showBubble(ped, text, dur = 4) {
  let b = bubbles.find(b => b.ped === ped) || bubbles.find(b => b.t <= 0); if (!b) { if (bubbles.length >= 6) return; b = bubbleSprite(); bubbles.push(b); }
  const g = b.cv.getContext('2d'); g.clearRect(0, 0, 512, 128); g.font = '600 26px "Barlow Semi Condensed", sans-serif'; const w = Math.min(500, g.measureText(text).width + 40);
  g.fillStyle = 'rgba(255,255,255,.94)'; g.beginPath(); g.roundRect(256 - w / 2, 10, w, 74, 22); g.fill(); g.beginPath(); g.moveTo(240, 82); g.lineTo(256, 112); g.lineTo(272, 82); g.fill();
  g.fillStyle = '#16161d'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, 256, 48, 480); b.tex.needsUpdate = true; b.ped = ped; b.t = dur; b.sp.visible = true;
}
function updateTalk(dt) {
  for (const b of bubbles) { if (b.t <= 0) continue; b.t -= dt; const r = b.ped?.ch?.root; if (!r || b.t <= 0 || player.loc !== 'out') { b.sp.visible = false; b.t = Math.min(b.t, 0); continue; } b.sp.position.copy(r.position).setY(r.position.y + 2.55); }
  if (player.loc !== 'out') return; bubbleT -= dt; if (bubbleT > 0) return; bubbleT = 2.5 + Math.random() * 3;
  const cam = camera.position, near = peds.filter(p => p.state === 'walk' && p.ch.root.position.distanceToSquared(cam) < 40 * 40); if (!near.length) return;
  const a = pick(near); showBubble(a, pick(NPC_LINES));
  const b2 = near.find(p => p !== a && p.ch.root.position.distanceTo(a.ch.root.position) < 6); if (b2) setTimeout(() => b2.state === 'walk' && showBubble(b2, pick(['Echt jetzt?', 'Haha, stimmt!', 'Ja, total!', 'Erzähl mehr!', 'Krass.', 'Ich auch!'])), 1800);
}
function nearestPed(p, r = 2.4) { let best = null, bd = r * r; for (const q of peds) { if (q.state !== 'walk' && q.state !== 'talk') continue; const d = q.ch.root.position.distanceToSquared(p); if (d < bd) { bd = d; best = q; } } return best; }
function talkTo(q) {
  q.state = 'talk'; q.t = 12; q.ch.play('idle'); showBubble(q, pick(['Hallo! Was gibt’s?', 'Hey du!', 'Ja bitte?', 'Moin!']), 3);
  openMenu('💬 Gespräch', 'Was möchtest du sagen?', [
    ['Wie geht’s dir?', 0, () => { showBubble(q, pick(NPC_REPLIES.hi)); q.t = 4; stats.fun = Math.min(100, stats.fun + 1); }],
    ['Was ist gerade los in der Stadt?', 0, () => { const n = pick(cityNews()); showBubble(q, n.length > 46 ? n.slice(0, 44) + '…' : n, 5); toast('💬 ' + n); q.t = 5; }],
    ['Hast du einen Job für mich?', 0, () => { showBubble(q, 'Frag mal im JOBCENTER – oder bring das hier weg!'); q.t = 4; if (!job && !rp) startJob(); }],
    ['Wo finde ich …?', 0, () => setTimeout(() => openMenu('Wegbeschreibung', 'Ich zeig’s dir auf der Karte.', [['🍔 Essen', 'burger'], ['🚗 Autohaus', 'autohaus'], ['👕 Kleidung', 'cloth'], ['🏠 Wohnungen', 'resid'], ['💼 Jobcenter', 'jobs'], ['📺 NEON TV', 'tvst']].map(([n, id]) => [n, 0, () => { const d = shopDoors[id]; if (!d) return; waypoint = d.pos.clone(); showBubble(q, 'Da lang! Ich hab’s dir markiert.'); toast(`📍 Ziel auf der Karte markiert: ${n}`, '#19e3ff'); }])), 40)],
    ['Tschüss', 0, () => { showBubble(q, pick(NPC_REPLIES.bye), 2); q.t = 1.5; }],
  ]);
}
let waypoint = null;
// ---- RP jobs
let rp = null; const rpBeam = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.2, 60, 24, 1, true), new THREE.MeshBasicMaterial({ color: '#19e3ff', transparent: true, opacity: .35, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })); rpBeam.visible = false; scene.add(rpBeam);
function curbPoint() { const bi = Math.floor(rnd() * 6) - 3, bj = Math.floor(rnd() * 6) - 3, side = Math.floor(rnd() * 4), t = 14 + rnd() * 36; const P = [[bi * S + t, bj * S + RW + 1.2], [bi * S + S - RW - 1.2, bj * S + t], [bi * S + t, bj * S + S - RW - 1.2], [bi * S + RW + 1.2, bj * S + t]][side]; return new V3(P[0], 0, P[1]); }
function rpStart(kind) {
  if (rp) return toast('Du hast schon einen Job. Beende ihn zuerst (im Jobcenter oder Handy).', '#ffb347');
  if (kind === 'taxi') { rp = { kind, rides: 0, earned: 0 }; taxiNext(); toast('🚕 Taxi-Job: Fahr zum blauen Marker und hol den Fahrgast ab.', '#19e3ff'); }
  if (kind === 'trash') { const c = curbPoint(); rp = { kind, bags: [], earned: 0, t: 240 }; const bm = mat('#1b1b1b', { roughness: .6 });
    for (let k = 0; k < 8; k++) { const p = c.clone().add(new V3((rnd() - .5) * 60, 0, (rnd() - .5) * 60)); if (inBlock(p.x, p.z)) p.y = .15; const m = new THREE.Mesh(new THREE.SphereGeometry(.45, 10, 8), bm); m.scale.set(1, 1.3, 1); m.position.set(p.x, (p.y || 0) + .5, p.z); scene.add(m); const knot = box(.12, .25, .12, mat('#ffd23f'), 0, .55, 0, m); rp.bags.push(m); }
    toast('🧹 Stadtreinigung: Sammle 8 Müllsäcke ein (gelbe Punkte auf der Karte). 4 Minuten Zeit.', '#7dffb0'); }
  if (kind === 'music') { if (player.loc !== 'out' || player.mode !== 'foot') return toast('Stell dich draußen auf die Straße.'); rp = { kind, t: 0, earned: 0 }; player.ch.play('dance'); toast('🎸 Straßenmusik! Bleib stehen – je mehr Leute in der Nähe, desto mehr Trinkgeld.', '#ffd23f'); }
  if (kind === 'deliver') { if (job) return toast('Du hast schon einen Lieferjob.'); startJob(); }
  updateRpInfo();
}
function rpStop(msg) { if (!rp) return; if (rp.bags) rp.bags.forEach(b => scene.remove(b)); toast(msg || `Schicht beendet. Verdient: ${fmt(rp.earned)}`, '#7dffb0'); rp = null; rpBeam.visible = false; updateRpInfo(); }
function taxiNext() { rp.phase = 'pick'; rp.at = curbPoint(); rpBeam.position.copy(rp.at); rpBeam.material.color.set('#19e3ff'); rpBeam.visible = true; rp.t = 0; }
function rpPay(v, msg) { v = Math.round(v); stats.cash += v; rp.earned += v; ding(); toast(`${msg} +${fmt(v)}`, '#7dffb0'); updateHUD(); }
function updateRp(dt) {
  if (waypoint && player.pos.distanceTo(waypoint) < 6) { waypoint = null; toast('📍 Ziel erreicht!'); }
  if (!rp) return; const me = player, car = me.mode === 'car' ? cars[playerCarIdx] : null, p = car ? car.pos : me.pos; rpBeam.material.opacity = .25 + Math.sin(performance.now() / 200) * .1;
  if (rp.kind === 'taxi') { rp.t += dt; const d = Math.hypot(p.x - rp.at.x, p.z - rp.at.z);
    if (car && d < 7 && car.vel.length() < 3) { if (rp.phase === 'pick') { rp.phase = 'drop'; rp.from = rp.at.clone(); do rp.at = curbPoint(); while (rp.at.distanceTo(rp.from) < 90); rp.t = 0; rp.limit = 20 + rp.at.distanceTo(rp.from) / 6; rpBeam.position.copy(rp.at); rpBeam.material.color.set('#ffd23f'); toast(`🧍 Fahrgast steigt ein: „${pick(['Zum Hafen, bitte!', 'Schnell, ich bin spät dran!', 'Fahr vorsichtig …', 'Einmal quer durch die Stadt!'])}“`, '#ffd23f'); }
      else { const dist = rp.at.distanceTo(rp.from), tip = rp.t < rp.limit ? Math.round(dist * .12) : 0; rp.rides++; rpPay(25 + dist * .35 + tip, tip ? `🚕 Fahrt ${rp.rides} geschafft – mit Trinkgeld!` : `🚕 Fahrt ${rp.rides} geschafft.`); taxiNext(); } }
    if (!car && rp.t > 1) { rp.t = 0; toast('🚕 Für den Taxi-Job musst du im Auto sitzen.', '#ffb347'); } }
  if (rp.kind === 'trash') { rp.t -= dt; for (let k = rp.bags.length - 1; k >= 0; k--) { const b = rp.bags[k]; b.rotation.y += dt; if (me.mode === 'foot' && Math.hypot(p.x - b.position.x, p.z - b.position.z) < 1.8) { scene.remove(b); rp.bags.splice(k, 1); rpPay(12, `🗑️ Müllsack eingesammelt (${8 - rp.bags.length}/8)`); } }
    if (!rp.bags.length) { rpPay(40, '🧹 Alles sauber! Bonus'); rpStop(); } else if (rp.t <= 0) rpStop('🧹 Zeit um. Schicht beendet.'); }
  if (!rp) return updateRpInfo();
  if (rp.kind === 'music') { rp.t += dt; if (me.mode !== 'foot' || me.loc !== 'out' || K('w', 'arrowup') || K('s', 'arrowdown') || K('a', 'arrowleft') || K('d', 'arrowright')) return rpStop(`🎸 Auftritt beendet. Trinkgeld gesamt: ${fmt(rp.earned)}`);
    if (me.ch.anim !== 'dance') me.ch.play('dance'); if (rp.t > 5) { rp.t = 0; const fans = peds.filter(q => q.ch.root.position.distanceTo(me.pos) < 18).length; const v = Math.round(Math.random() * 3 + fans * 1.5); if (v > 0) { rpPay(v, `🎸 ${fans} Zuhörer – Trinkgeld`); const q = nearestPed(me.pos, 18); if (q) showBubble(q, pick(['Bravo!', 'Super Song!', 'Zugabe!', 'Wow 👏'])); } } }
  updateRpInfo();
}
function updateRpInfo() { let el = document.getElementById('rpinfo'); if (!el) { el = document.createElement('div'); el.id = 'rpinfo'; el.style.cssText = 'position:fixed;left:12px;top:190px;z-index:20;background:rgba(10,8,25,.75);color:#fff;font:600 14px sans-serif;padding:8px 12px;border-radius:10px;border-left:4px solid #19e3ff;display:none;max-width:240px'; document.body.append(el); }
  if (!rp) { el.style.display = 'none'; return; } el.style.display = 'block'; const p = player.mode === 'car' ? cars[playerCarIdx].pos : player.pos;
  el.innerHTML = rp.kind === 'taxi' ? `🚕 Taxi · ${rp.phase === 'pick' ? 'Fahrgast abholen' : 'Zum Ziel fahren'}<br>${Math.round(Math.hypot(p.x - rp.at.x, p.z - rp.at.z))} m · Fahrten: ${rp.rides} · ${fmt(rp.earned)}` : rp.kind === 'trash' ? `🧹 Müllsäcke: ${8 - rp.bags.length}/8 · ${Math.ceil(rp.t)} s<br>Verdient: ${fmt(rp.earned)}` : `🎸 Straßenmusik · ${fmt(rp.earned)}<br>Laufen beendet den Auftritt`; }
function jobMenu() {
  openMenu('💼 JOBCENTER', rp ? `Aktueller Job läuft – verdient: ${fmt(rp.earned)}` : 'Such dir einen Job aus. Bezahlt wird sofort.', [
    ['🚕 Taxi-Fahrer (mit Auto)', 0, () => rpStart('taxi')], ['📦 Lieferdienst (Paket bringen)', 0, () => rpStart('deliver')], ['🧹 Stadtreinigung (Müll sammeln)', 0, () => rpStart('trash')], ['🎸 Straßenmusiker', 0, () => { exitShop(); setTimeout(() => rpStart('music'), 600); }],
    ...(rp ? [['⛔ Aktuellen Job beenden', 0, () => rpStop()]] : [])]);
}
function jobRoom() {
  const r = room('jobs', 25, 16, 12, 4.5, mat('#cfc9bf', { roughness: .6 }), new THREE.MeshStandardMaterial({ color: '#b9c4cc', side: THREE.BackSide, roughness: .9 }), [[0, 4, 0, '#fff4e0', 20], [-5, 4, -3, '#fff', 9]]); r.soft = .22;
  rb(r, 8, 1.05, 1, mat('#1d3557', { roughness: .4 }), 0, .52, -3.5); box(8.1, .05, 1.1, mat('#2a9d8f'), 0, 1.07, -3.5, r.g); for (const x of [-2.5, 0, 2.5]) { npcAt(r, x, -4.4, 0, 'idle', '#f4f4f4'); box(.6, .4, .05, new THREE.MeshStandardMaterial({ color: '#111', emissive: '#19e3c6', emissiveIntensity: .4 }), x, 1.3, -3.2, r.g); }
  const board = new THREE.Mesh(new THREE.PlaneGeometry(7, 2.4), new THREE.MeshBasicMaterial({ map: canvasTex(700, 240, (g, w, h) => { g.fillStyle = '#1d3557'; g.fillRect(0, 0, w, h); g.fillStyle = '#fff'; g.font = 'bold 34px "Russo One"'; g.fillText('OFFENE STELLEN', 24, 50); g.font = '26px sans-serif'; ['🚕 Taxi-Fahrer', '📦 Lieferdienst', '🧹 Stadtreinigung', '🎸 Straßenmusik'].forEach((t, k) => g.fillText(t, 30 + (k % 2) * 330, 110 + (k / 2 | 0) * 60)); }), toneMapped: false })); board.position.set(0, 3, -5.9); r.g.add(board);
  for (const x of [-5, -3.5, 3.5, 5]) { const c = new THREE.Group(); c.position.set(x, 0, 2.5); r.g.add(c); box(.5, .06, .5, mat('#2a9d8f'), 0, .48, 0, c); box(.5, .55, .06, mat('#2a9d8f'), 0, .78, -.22, c); const wp = at(r, x, 2.5); addSeat('jobs', wp.x, wp.z, 0, 'sit', 'Warten', .03); }
  interacts.push({ loc: 'jobs', pos: at(r, 0, -2.2), r: 3, label: '💼 Job aussuchen', fn: jobMenu });
}

// ---------------------------------------------------------------- NEON ARENA: open-air stage at the promenade, live shows daily 10–16 and 20–23 (Berlin time), cash reward
const STAGE = new V3(240, 0, -92), STAGE_SLOTS = [[10, 16], [20, 23]], SHOW_MIN = 30, SHOW_PAY = 150;
const SHOWS = [['DJ NOVA', 'Neon Bass Set', '#19e3c6', 'dj'], ['THE IRON BAND', 'Live-Rock aus Neon City', '#ff3d8b', 'band'], ['LUNA', 'Pop-Konzert', '#ffd23f', 'sing'], ['STREET MOVES', 'Tanz-Show', '#b66bff', 'dance'], ['MC KILOWATT', 'Rap & Beats', '#ff7a45', 'dj'], ['NEON QUIZ LIVE', 'Fragen, Lacher, Preise', '#5ab8ff', 'talk']];
function berlinNow() { const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(new Date(Date.now())); const g = t => +p.find(x => x.type === t).value; return { h: g('hour'), m: g('minute'), s: g('second'), day: `${g('year')}-${g('month')}-${g('day')}` }; }
function stageShow() { const b = berlinNow(), mins = b.h * 60 + b.m + b.s / 60; for (const [h0, h1] of STAGE_SLOTS) if (mins >= h0 * 60 && mins < h1 * 60) { const k = Math.floor((mins - h0 * 60) / SHOW_MIN); const start = h0 * 60 + k * SHOW_MIN; const idx = (k + h0 + b.day.length) % SHOWS.length; return { id: `${b.day}-${start}`, show: SHOWS[idx], left: (start + SHOW_MIN - mins) * 60, t: (mins - start) * 60 }; } return null; }
function nextShowTxt() { const b = berlinNow(), h = b.h + b.m / 60; for (const [h0] of STAGE_SLOTS) if (h < h0) return `heute um ${h0}:00 Uhr`; return 'morgen um 10:00 Uhr'; }
const stage = { wallG: null, tex: null, beams: [], crowd: [], band: [], cur: null, att: null, lastWall: 0 };
function buildStage() {
  const g = new THREE.Group(); g.name = 'stage'; g.position.copy(STAGE); g.rotation.y = -Math.PI / 2; scene.add(g); // faces west, towards the city
  const dark = mat('#14141a', { roughness: .6, metalness: .3 }), truss = mat('#9aa0a8', { metalness: .9, roughness: .3, emissive: '#3a3f48', emissiveIntensity: .6 });
  box(26, 1.6, 12, dark, 0, .8, -2, g); box(26.4, .12, 12.4, mat('#2a2a33', { roughness: .3 }), 0, 1.62, -2, g); box(26, .3, .3, new THREE.MeshStandardMaterial({ color: '#ff3d8b', emissive: '#ff3d8b', emissiveIntensity: 2 }), 0, 1.5, 4.05, g);
  for (const x of [-13, 13]) for (const z of [-8, 4]) { box(.5, 14, .5, truss, x, 7, z, g); } box(26.5, .6, .6, truss, 0, 14, 4, g); box(26.5, .6, .6, truss, 0, 14, -8, g); for (const x of [-13, 0, 13]) box(.6, .6, 12.5, truss, x, 14, -2, g);
  { const wash = new THREE.Mesh(new THREE.PlaneGeometry(26, 12), new THREE.MeshBasicMaterial({ map: canvasTex(64, 64, (c, w, h) => { const gr = c.createRadialGradient(32, 40, 2, 32, 32, 40); gr.addColorStop(0, 'rgba(255,200,240,.55)'); gr.addColorStop(1, 'rgba(80,20,90,.15)'); c.fillStyle = gr; c.fillRect(0, 0, w, h); }), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false })); wash.rotation.x = -Math.PI / 2; wash.position.set(0, 1.64, -2); g.add(wash); }
  const roof = box(28, .3, 14, mat('#0d0d12', { roughness: .5 }), 0, 14.6, -2, g);
  // LED wall
  const cv = document.createElement('canvas'); cv.width = 640; cv.height = 300; stage.wallG = cv.getContext('2d'); stage.tex = new THREE.CanvasTexture(cv); stage.tex.colorSpace = THREE.SRGBColorSpace;
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(20, 9.4), new THREE.MeshBasicMaterial({ map: stage.tex, toneMapped: false })); wall.position.set(0, 7.2, -7.6); g.add(wall);
  // speakers
  for (const s of [-1, 1]) { for (let k = 0; k < 4; k++) { box(2.4, 1.6, 2, mat('#0b0b0d', { roughness: .8 }), s * 15.5, .8 + k * 1.65, 1, g); cyl(.5, .5, .1, mat('#333'), s * 15.5, .8 + k * 1.65, 2.02, g, 16).rotation.x = Math.PI / 2; } }
  // moving spotlights (cones), dynamic
  for (let k = 0; k < 6; k++) { const piv = new THREE.Group(); piv.position.set(-10 + k * 4, 13.6, 3.5); g.add(piv); const cone = new THREE.Mesh(new THREE.ConeGeometry(2.4, 14, 16, 1, true), new THREE.MeshBasicMaterial({ color: ['#ff3d8b', '#19e3ff', '#ffd23f'][k % 3], transparent: true, opacity: .09, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false })); cone.position.y = -7; piv.add(cone); piv.userData.dyn = true; stage.beams.push({ piv, cone, ph: k }); }
  // sign + info board
  const sm = new THREE.MeshStandardMaterial({ map: signTex('NEON ARENA', 'Live täglich 10–16 & 20–23 Uhr', '#0b0b12', '#ff3d8b', true), emissive: '#fff', emissiveIntensity: .9 }); sm.emissiveMap = sm.map; const sg = new THREE.Mesh(new THREE.PlaneGeometry(14, 3.5), sm); sg.position.set(0, 16.8, 4.2); g.add(sg);
  addBoxC('out', STAGE.x + 2, STAGE.z, 6.2, 13.2); for (const s of [-1, 1]) addBoxC('out', STAGE.x - 1, STAGE.z + s * 15.5, 1.3, 1.3);
  // band on stage + crowd (only visible during a show)
  for (let k = 0; k < 4; k++) { const n = makeCharacter(['#111', '#ff3d8b', '#19e3c6', '#ffd23f'][k]); n.root.position.set(STAGE.x + 1 - (k % 2) * 3, 1.62, STAGE.z - 6 + k * 4); n.root.rotation.y = -Math.PI / 2 + CHAR_ROT; n.play('dance', .9 + k * .1); roomNPCs.push(n); stage.band.push(n); }
  const rng = hashRng('crowd'); for (let k = 0; k < (Q.ao ? 26 : Q.photo ? 18 : 10); k++) { const n = makeCharacter(pick(['#ff9ecb', '#9ee8ff', '#ffe08a', '#c3a6ff', '#a6ffcf', '#ffb38a'])); n.root.position.set(STAGE.x - 14 - rng() * 22, .02, STAGE.z - 12 + rng() * 24); n.root.rotation.y = -Math.PI / 2 + CHAR_ROT + (rng() - .5) * .6 + Math.PI; n.root.rotation.y = Math.PI / 2 + CHAR_ROT + (rng() - .5) * .5; n.play('dance', .8 + rng() * .5); roomNPCs.push(n); stage.crowd.push(n); }
  interacts.push({ loc: 'out', pos: STAGE.clone().add(new V3(-14, 0, 0)), r: 5, label: '🎤 NEON ARENA: Programm & Belohnung', fn: () => { const s = stageShow(); toast(s ? `🎶 Jetzt live: ${s.show[0]} – ${s.show[1]} · noch ${Math.ceil(s.left / 60)} Min · bis zum Ende bleiben = ${SHOW_PAY} €` : `Gerade keine Show. Nächste Show ${nextShowTxt()}.`, '#ff3d8b'); } });
}
function drawStageWall(g, W, H, s, t) {
  const col = s ? s.show[2] : '#334'; const bg = g.createLinearGradient(0, 0, W, H); bg.addColorStop(0, '#05030a'); bg.addColorStop(1, s ? col + '55' : '#111'); g.fillStyle = bg; g.fillRect(0, 0, W, H);
  if (s) { for (let k = 0; k < 32; k++) { const v = (Math.sin(t * 4 + k * .7) * .5 + .5) * (Math.sin(t * 1.3 + k) * .3 + .7); g.fillStyle = col; g.globalAlpha = .65; g.fillRect(10 + k * 19.5, H - 30 - v * 150, 14, v * 150); } g.globalAlpha = 1;
    g.fillStyle = '#fff'; g.font = 'bold 56px "Russo One", Impact'; g.textAlign = 'center'; g.fillText(s.show[0], W / 2, 80); g.font = '28px sans-serif'; g.fillStyle = col; g.fillText(s.show[1] + ' · LIVE', W / 2, 120); g.fillStyle = '#fff'; g.font = '22px sans-serif'; g.fillText(`noch ${Math.ceil(s.left / 60)} Min · Bleib bis zum Ende: ${SHOW_PAY} €`, W / 2, H - 8); }
  else { g.fillStyle = '#ff3d8b'; g.font = 'bold 54px "Russo One", Impact'; g.textAlign = 'center'; g.fillText('NEON ARENA', W / 2, 120); g.fillStyle = '#fff'; g.font = '26px sans-serif'; g.fillText(`Nächste Show ${nextShowTxt()}`, W / 2, 170); g.fillText('Täglich 10–16 & 20–23 Uhr', W / 2, 210); }
}
function updateStage(dt) {
  const s = stageShow(), t = performance.now() / 1000, me = player, p = me.mode === 'car' ? cars[playerCarIdx].pos : me.pos;
  const near = me.loc === 'out' && camera.position.distanceToSquared(STAGE) < 260 * 260; const live = !!s;
  for (const n of stage.crowd) n.root.visible = live && near; for (const n of stage.band) n.root.visible = live && near; for (const b of stage.beams) { b.piv.visible = live && near; if (b.piv.visible) { b.piv.rotation.z = Math.sin(t * .9 + b.ph) * .6; b.piv.rotation.x = Math.cos(t * .7 + b.ph * 1.3) * .4; } }
  if (near && performance.now() - stage.lastWall > 120) { stage.lastWall = performance.now(); drawStageWall(stage.wallG, 640, 300, s, t); stage.tex.needsUpdate = true; }
  const nowMs = performance.now(), rdt = Math.min(1, (nowMs - (stage.lastT || nowMs)) / 1000); stage.lastT = nowMs; dt = rdt; // real seconds, also on slow devices
  const d = Math.hypot(p.x - STAGE.x, p.z - STAGE.z), inArea = me.loc === 'out' && d < 45;
  if (live && inArea && near) music.outside = true;
  // attendance + reward
  const a = stage.att;
  if (a && (!s || s.id !== a.id)) { const ratio = Math.min(1, a.sec / Math.max(60, a.need)); const pay = Math.max(10, Math.round(SHOW_PAY * ratio)); stats.cash += pay; ding(); toast(`🎉 Show „${a.name}“ vorbei – danke fürs Dabeisein! +${fmt(pay)}`, '#7dffb0'); stage.att = null; updateHUD(); }
  else if (a) { if (inArea) { a.sec += dt; a.away = 0; } else { a.away += dt; if (a.away > 30) { const ratio = Math.min(1, a.sec / Math.max(60, a.need)); const pay = Math.max(5, Math.round(SHOW_PAY * ratio * .5)); stats.cash += pay; toast(`🚶 Früh gegangen: kleine Belohnung +${fmt(pay)} (bis zum Ende bleiben = ${SHOW_PAY} €)`, '#ffb347'); stage.att = null; updateHUD(); } } }
  else if (s && inArea && !stage.paid?.has(s.id)) { stage.att = { id: s.id, name: s.show[0], sec: 0, away: 0, need: s.left }; (stage.paid ||= new Set()).add(s.id); toast(`🎶 Du bist bei „${s.show[0]}“ live dabei! Bleib bis zum Ende für ${SHOW_PAY} €.`, '#ff3d8b'); }
}

// ---------------------------------------------------------------- NEON KINO: public cinema, films run synchronised for everyone (real clock, 25-min slots)
SHOPS.push({ id: 'kino', name: 'NEON KINO', sub: 'Kino · 6 Filme · jede 25 Min ein neuer', block: [-1, -2], side: [0, 1], cells: 2, h: 13, wall: '#2a1530', accent: '#ffd28a', sign: ['#140812', '#ffd28a'], neon: true, icon: '🎬' });
SHOP_WELCOME.kino = '🎬 Willkommen im NEON KINO – Ticket an der Kasse, dann Platz nehmen!';
const KINO_LEN = 1500, KINO_PRICE = 8;
const kino = { cv: null, g: null, tex: null, last: 0, ticket: null, poster: null, posterG: null, posterTex: null, posterSlot: -1, screenLight: null };
function kinoNow() { const s = Date.now() / 1000, slot = Math.floor(s / KINO_LEN); return { slot, k: ((slot % FILMS.length) + FILMS.length) % FILMS.length, tt: s - slot * KINO_LEN, left: KINO_LEN - (s - slot * KINO_LEN) }; }
function kinoProgram() { const n = kinoNow(); const L = []; for (let i = 0; i < 4; i++) { const st = new Date((n.slot + i) * KINO_LEN * 1000); L.push([st.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' }), FILMS[(n.k + i) % FILMS.length].name, i === 0]); } return L; }
function drawKinoPoster(g, W, H) {
  const n = kinoNow(), f = FILMS[n.k]; g.fillStyle = '#140812'; g.fillRect(0, 0, W, H); g.strokeStyle = '#ffd28a'; g.lineWidth = 6; g.strokeRect(8, 8, W - 16, H - 16);
  g.fillStyle = '#ffd28a'; g.font = 'bold 34px "Russo One", Impact'; g.textAlign = 'center'; g.fillText('JETZT IM KINO', W / 2, 54);
  g.save(); g.beginPath(); g.rect(24, 74, W - 48, 210); g.clip(); drawFilm(g, W, 360, f, 600 + n.k * 37); g.restore(); g.fillStyle = '#140812'; g.fillRect(24, 284, W - 48, 4);
  g.fillStyle = '#fff'; g.font = 'bold 30px "Russo One", Impact'; g.fillText(f.name, W / 2, 330); g.fillStyle = '#b9a8c8'; g.font = '600 20px "Barlow Semi Condensed"';
  kinoProgram().forEach(([t, nm, cur], i) => { g.fillStyle = cur ? '#ffd28a' : '#b9a8c8'; g.fillText(`${t}  ${nm}${cur ? '  ● läuft' : ''}`, W / 2, 372 + i * 28); });
}
function kinoRoom() {
  const W = 24, D = 30, H = 10;
  const r = room('kino', 26, W, D, H, mat('#2b0f1e', { roughness: .95 }), new THREE.MeshStandardMaterial({ color: '#3a1626', side: THREE.BackSide, roughness: 1 }), [[0, 8, 5, '#ffcf9a', 30], [-7, 4.5, 10, '#ffd9a0', 18], [0, 8, -9, '#b890ff', 12]]); r.soft = .3;
  // screen (dynamic canvas)
  const cv = document.createElement('canvas'); cv.width = 1024; cv.height = 440; kino.cv = cv; kino.g = cv.getContext('2d'); kino.tex = new THREE.CanvasTexture(cv); kino.tex.colorSpace = THREE.SRGBColorSpace;
  const scr = new THREE.Mesh(new THREE.PlaneGeometry(19, 8.2), new THREE.MeshBasicMaterial({ map: kino.tex, toneMapped: false })); scr.position.set(0, 5.4, -D / 2 + .35); r.g.add(scr);
  box(20, 9.2, .3, mat('#0b0b0d', { roughness: .9 }), 0, 5.4, -D / 2 + .15, r.g); box(22, .6, 1.4, mat('#14080e'), 0, .3, -D / 2 + 1.2, r.g);
  for (const s of [-1, 1]) { box(1.5, 9.6, .4, mat('#7a1020', { roughness: .85 }), s * 10.6, 4.8, -D / 2 + .5, r.g); for (let k = 0; k < 4; k++) box(.9, 1.3, .6, mat('#0d0d0f'), s * 11.3, 1 + k * 1.6, -D / 2 + 2.4, r.g); }
  kino.screenLight = new THREE.PointLight('#9fb8ff', 0, 30, 1.6); kino.screenLight.position.set(0, 5, -D / 2 + 6); r.g.add(kino.screenLight);
  // carpeted aisle lights + wall sconces
  for (let z = -D / 2 + 4; z < D / 2 - 3; z += 2.2) for (const x of [-1.2, 1.2]) box(.12, .04, .3, new THREE.MeshBasicMaterial({ color: '#ffb45a', toneMapped: false }), x, .03, z, r.g);
  for (let z = -8; z <= 8; z += 5.3) for (const s of [-1, 1]) box(.12, .5, .7, new THREE.MeshBasicMaterial({ color: '#ff9a5a', toneMapped: false }), s * (W / 2 - .1), 3.6, z, r.g);
  // seats: 6 rows à 2×4, stepped floor (risers), instanced cushions
  const rows = 6, perSide = 4, seatsN = rows * perSide * 2; const cush = new THREE.InstancedMesh(new THREE.BoxGeometry(.78, .22, .7), mat('#d01f3a', { roughness: .6 }), seatsN), back = new THREE.InstancedMesh(new THREE.BoxGeometry(.78, .9, .14), mat('#9a0f25', { roughness: .7 }), seatsN), arm = new THREE.InstancedMesh(new THREE.BoxGeometry(.1, .5, .7), mat('#1a1a1e'), seatsN);
  const m4 = new THREE.Matrix4(); let n = 0;
  for (let row = 0; row < rows; row++) { const z = -4 + row * 2.1, y = row * .32; if (row) rb(r, W - 2, y, 2.1, mat('#240c18', { roughness: 1 }), 0, y / 2, z + .1, false);
    for (const side of [-1, 1]) for (let k = 0; k < perSide; k++) { const x = side * (2.2 + k * .95);
      cush.setMatrixAt(n, m4.makeTranslation(x, y + .45, z)); back.setMatrixAt(n, m4.makeTranslation(x, y + .85, z + .38)); arm.setMatrixAt(n, m4.makeTranslation(x + .44, y + .5, z)); n++;
      const wp = at(r, x, z); const st = addSeat('kino', wp.x, wp.z, Math.PI, 'sit', '🎬 Platz nehmen', y + .03); st.needKino = true; } }
  for (const im of [cush, back, arm]) { im.instanceMatrix.needsUpdate = true; r.g.add(im); }
  // a few guests watching
  const rng = hashRng('kino'); for (let k = 0; k < (Q.photo ? 9 : 5); k++) { const row = 1 + Math.floor(rng() * 5), side = rng() < .5 ? -1 : 1, kk = Math.floor(rng() * 4); const nn = npcAt(r, side * (2.2 + kk * .95), -4 + row * 2.1, Math.PI, 'idle', pick(['#ff9ecb', '#9ee8ff', '#ffe08a', '#c3a6ff'])); nn.root.position.y = row * .32 + .03; nn.setPose?.('sit', k % 3 === 0 ? 'eat' : null, k % 3 === 0 ? 'chips' : null); }
  // ticket + snack counter near the entrance
  rb(r, 6, 1.1, 1.1, mat('#1a0b14', { roughness: .4 }), -7, .55, D / 2 - 5); box(6.1, .06, 1.2, mat('#ffd28a', { metalness: .6, roughness: .3 }), -7, 1.12, D / 2 - 5, r.g); npcAt(r, -7, D / 2 - 6.2, 0, 'idle', '#ffd28a');
  { const pc = canvasTex(512, 256, (g, w, h) => { g.fillStyle = '#140812'; g.fillRect(0, 0, w, h); g.fillStyle = '#ffd28a'; g.font = 'bold 40px "Russo One", Impact'; g.fillText('KASSE · SNACKS', 24, 58); g.fillStyle = '#fff'; g.font = '28px sans-serif'; ['🎟️ Ticket ' + KINO_PRICE + ' €', '🍿 Popcorn 4 €', '🥤 Cola 2 €', '🍫 Nachos 5 €'].forEach((t, i) => g.fillText(t, 30, 110 + i * 38)); });
    const pm = new THREE.Mesh(new THREE.PlaneGeometry(4, 2), new THREE.MeshBasicMaterial({ map: pc, toneMapped: false })); pm.position.set(-7, 3.4, D / 2 - 6.8); r.g.add(pm); }
  // popcorn machine
  { const pg = new THREE.Group(); pg.position.set(-9.3, 1.12, D / 2 - 5); r.g.add(pg); box(.8, .9, .7, new THREE.MeshStandardMaterial({ color: '#ffe9a8', emissive: '#ffcf5a', emissiveIntensity: .6, transparent: true, opacity: .8 }), 0, .45, 0, pg); box(.85, .15, .75, mat('#c4122b'), 0, .95, 0, pg); }
  interacts.push({ loc: 'kino', pos: at(r, -7, D / 2 - 3.6), r: 2.6, label: '🎟️ Kasse: Ticket & Snacks', fn: kinoMenu });
  interacts.push({ loc: 'kino', pos: at(r, 0, D / 2 - 4), r: 2, label: '📋 Kinoprogramm', fn: () => toast('🎬 Programm: ' + kinoProgram().map(([t, nm, c]) => `${t} ${nm}${c ? ' (läuft)' : ''}`).join(' · '), '#ffd28a') });
  // marquee poster at the facade
  const d = shopDoors.kino; if (d) { const pc = document.createElement('canvas'); pc.width = 400; pc.height = 500; kino.posterG = pc.getContext('2d'); kino.posterTex = new THREE.CanvasTexture(pc); kino.posterTex.colorSpace = THREE.SRGBColorSpace;
    const pm = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 4), new THREE.MeshBasicMaterial({ map: kino.posterTex, toneMapped: false })); const p = d.pos.clone().addScaledVector(d.n, -.02); const sd = new V3(d.n.z, 0, -d.n.x); pm.position.set(p.x + sd.x * 4.2, 2.6, p.z + sd.z * 4.2); pm.rotation.y = Math.atan2(d.n.x, d.n.z); pm.userData.dyn = true; scene.add(pm); kino.poster = pm;
    drawKinoPoster(kino.posterG, 400, 500); kino.posterTex.needsUpdate = true; kino.posterSlot = kinoNow().slot; }
}
function kinoMenu() {
  const n = kinoNow(), f = FILMS[n.k], has = kino.ticket === n.slot;
  openMenu('NEON KINO – Kasse', `Jetzt: ${f.name} · noch ${Math.ceil(n.left / 60)} Min${has ? ' · Ticket ✓' : ''}`, [
    has ? ['🎟️ Ticket schon gekauft ✓', 0, () => {}] : [`🎟️ Ticket „${f.name}“`, KINO_PRICE, () => { kino.ticket = n.slot; toast(`🎟️ Viel Spaß bei „${f.name}“! Such dir einen Platz.`, '#ffd28a'); }, 'card'],
    ['🍿 Popcorn', 4, () => consume('popcorn', 'Popcorn', 'chips', 5, 15, 0, 'eat'), 'card'],
    ['🍫 Nachos mit Käse', 5, () => consume('nachos', 'Nachos', 'chips', 5, 20, 0, 'eat'), 'card'],
    ['🥤 Cola groß', 2, () => consume('cola', 'Cola', 'cola', 4, 10, 0), 'card'],
    ['💧 Wasser', 1.5, () => consume('water', 'Wasser', 'beer', 2, 8, 0), 'card'],
  ]);
}
function updateKino(dt) {
  const now = performance.now(), n = kinoNow();
  if (player.loc === 'kino' && kino.g && now - kino.last > (Q.photo ? 66 : 110)) { kino.last = now; const f = FILMS[n.k]; drawFilm(kino.g, 1024, 440, f, n.tt); kino.tex.needsUpdate = true;
    const px = kino.g.getImageData(512, 220, 1, 1).data; kino.screenLight.color.setRGB(.3 + px[0] / 400, .3 + px[1] / 400, .35 + px[2] / 400); kino.screenLight.intensity = n.tt > 1488 ? 0 : 14;
    if (player.seat?.needKino && kino.ticket !== n.slot && !net.admin) { kino.ticket = null; standUp(); toast('🎬 Der Film ist zu Ende. Neues Ticket an der Kasse!', '#ffd28a'); }
    if (player.seat?.needKino && kino.reward !== n.slot && n.tt > 1440) { kino.reward = n.slot; stats.fun = Math.min(100, stats.fun + 25); updateHUD(); toast('🍿 Toller Film! Spaß +25', '#ffd28a'); } }
  if (kino.posterTex && n.slot !== kino.posterSlot && player.loc === 'out') { kino.posterSlot = n.slot; drawKinoPoster(kino.posterG, 400, 500); kino.posterTex.needsUpdate = true; }
}

// ---------------------------------------------------------------- chaos drivers + police: now and then a traffic car goes wild, a patrol car chases and arrests the driver
const cop = { rowdy: null, car: null, trail: [], state: 'idle', t: 0, next: 50 + Math.random() * 40, arrests: 0, siren: null, people: [], lastNews: '' };
function makePoliceCar() {
  const c = makeCar('a', '#f2f4f7', 0, 0, 0); c.traffic = { police: true }; c.g.visible = false;
  const stripe = new THREE.MeshStandardMaterial({ color: '#1f4fd6', roughness: .4 }); for (const s of [-1, 1]) { const b = new THREE.Mesh(new THREE.BoxGeometry(.04, .28, 3.6), stripe); b.position.set(s * 1.02, .78, 0); c.g.add(b); }
  const bar = new THREE.Group(); bar.position.set(0, 1.62, -.1); c.g.add(bar); const base = new THREE.Mesh(new THREE.BoxGeometry(1.2, .12, .34), mat('#222')); bar.add(base);
  c.lamps = [['#ff2030', -.32], ['#2060ff', .32]].map(([col, x]) => { const m = new THREE.Mesh(new THREE.BoxGeometry(.5, .16, .3), new THREE.MeshBasicMaterial({ color: col, toneMapped: false })); m.position.set(x, .12, 0); bar.add(m); return m; });
  if (Q.photo) { c.flash = new THREE.PointLight('#ff2030', 0, 22, 1.6); c.flash.position.set(0, 2.2, 0); c.g.add(c.flash); }
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(1.1, .26), new THREE.MeshBasicMaterial({ map: signTex('POLIZEI', '', '#1f4fd6', '#ffffff', false), transparent: true })); sign.position.set(0, 1.78, -.1); sign.rotation.y = Math.PI; bar.add(sign);
  return c;
}
function sirenOn(on) {
  const A = audio.ctx; if (!A) return; if (on && !cop.siren && !audio.muted) { const o = A.createOscillator(), g = A.createGain(), lfo = A.createOscillator(), lg = A.createGain(); o.type = 'sawtooth'; o.frequency.value = 720; lfo.frequency.value = .9; lg.gain.value = 180; lfo.connect(lg); lg.connect(o.frequency); g.gain.value = 0; o.connect(g); g.connect(audio.master); o.start(); lfo.start(); cop.siren = { o, g, lfo }; }
  if (!on && cop.siren) { const S = cop.siren; cop.siren = null; S.g.gain.setTargetAtTime(0, A.currentTime, .2); setTimeout(() => { try { S.o.stop(); S.lfo.stop(); } catch (e) {} }, 800); }
}
function copNear(p, R = 90) { return player.loc === 'out' && (player.mode === 'car' ? cars[playerCarIdx].pos : player.pos).distanceTo(p) < R; }
function startRowdy(c) {
  const tc = c.traffic; cop.rowdy = c; tc.rowdy = true; tc.max0 = tc.max; tc.max = 21 + Math.random() * 5; cop.trail = [c.pos.clone()]; cop.state = 'wild'; cop.t = 0;
  if (copNear(c.pos, 120)) toast(pick(['🚗💨 Ein Raser rast über Rot!', '😱 Achtung: Ein Auto fährt total chaotisch!', '🚗💨 Da ignoriert einer alle Regeln!']), '#ff7a45');
}
function arrestScene() {
  const r = cop.rowdy, c = cop.car; cop.state = 'arrest'; cop.t = 0;
  const side = new V3(Math.cos(r.heading), 0, -Math.sin(r.heading)); // car's right side
  const drv = makeCharacter('#c9b48a'); drv.root.position.copy(r.pos).addScaledVector(side, -1.6); drv.root.rotation.y = r.heading + CHAR_ROT; drv.play('idle');
  const off = makeCharacter('#1f3a8a'); off.root.position.copy(r.pos).addScaledVector(side, -1.6).addScaledVector(new V3(Math.sin(r.heading), 0, Math.cos(r.heading)), -1.3); off.root.rotation.y = r.heading + CHAR_ROT; off.play('walk', .6);
  cop.people = [drv, off]; cop.arrests++; cop.lastNews = `Polizei stoppt Raser – schon ${cop.arrests} Festnahme${cop.arrests === 1 ? '' : 'n'} heute.`;
  if (copNear(r.pos, 70)) toast('👮 Polizei: „Aussteigen, Hände aufs Dach!“ – der Raser wird festgenommen.', '#5ab8ff');
}
function endChase() {
  for (const n of cop.people) { n.root.parent?.remove(n.root); } cop.people = [];
  if (cop.car) cop.car.g.visible = false; sirenOn(false);
  const r = cop.rowdy; if (r) { const tc = r.traffic; tc.rowdy = false; tc.max = tc.max0 || 10; tc.speed = 0; tc.stopped = false; // tow: the car reappears elsewhere as normal traffic
    const a = Math.floor(Math.random() * 7) - 3, b = Math.floor(Math.random() * 7) - 3, dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dx, dz]) => Math.abs(a + dx) <= N && Math.abs(b + dz) <= N), [dx, dz] = pick(dirs); tc.from = [a, b]; tc.to = [a + dx, b + dz]; planLeg(tc); }
  cop.rowdy = null; cop.state = 'idle'; cop.next = 70 + Math.random() * 80; cop.trail = [];
}
function updateCops(dt) {
  if (net.state.frozen || !traffic.length) return;
  if (!cop.car) cop.car = makePoliceCar();
  const t = performance.now() / 1000, c = cop.car, r = cop.rowdy;
  if (cop.state === 'idle') { cop.next -= dt; if (cop.next <= 0) { const cand = traffic.filter(x => !x.traffic.rowdy); if (cand.length) startRowdy(pick(cand)); else cop.next = 30; } return; }
  cop.t += dt;
  // trail of the rowdy car for the patrol to follow on the roads
  if (r && cop.state !== 'arrest') { const last = cop.trail[cop.trail.length - 1]; if (!last || last.distanceToSquared(r.pos) > 4) cop.trail.push(r.pos.clone()); if (cop.trail.length > 400) cop.trail.shift(); }
  if (cop.state === 'wild' && cop.t > 7) { // police shows up where the rowdy was a while ago
    const st = cop.trail[0]; c.pos.copy(st); c.heading = r.heading; c.g.visible = true; c.y = 0; cop.state = 'chase'; cop.t = 0; cop.ti = 0;
    if (copNear(c.pos, 120)) toast('🚓 Polizei nimmt die Verfolgung auf!', '#5ab8ff');
  }
  if (cop.state === 'chase' || cop.state === 'arrest' || cop.state === 'leave') {
    const on = Math.floor(t * 6) % 2; c.lamps[0].material.color.set(on ? '#ff2030' : '#330008'); c.lamps[1].material.color.set(on ? '#000833' : '#2060ff'); if (c.flash) { c.flash.color.set(on ? '#ff2030' : '#2060ff'); c.flash.intensity = copNear(c.pos, 60) ? 30 : 0; }
    const hear = copNear(c.pos, 110) && cop.state !== 'leave'; sirenOn(hear); if (cop.siren) { const d = (player.mode === 'car' ? cars[playerCarIdx].pos : player.pos).distanceTo(c.pos); cop.siren.g.gain.setTargetAtTime(Math.max(0, .09 * (1 - d / 110)), audio.ctx.currentTime, .1); }
  }
  if (cop.state === 'chase') {
    // drive along the trail, faster than the rowdy
    const gap0 = c.pos.distanceTo(r.pos); let move = (r.traffic.stopped ? clamp(gap0 - 8, 0, 14) : 28) * dt; while (move > 0 && cop.trail.length) { const tgt = cop.trail[0], dx = tgt.x - c.pos.x, dz = tgt.z - c.pos.z, d = Math.hypot(dx, dz); if (d <= move) { c.pos.copy(tgt); cop.trail.shift(); move -= d; } else { c.pos.x += dx / d * move; c.pos.z += dz / d * move; c.heading += angDiff(c.heading, Math.atan2(dx, dz)) * Math.min(1, dt * 8); move = 0; } }
    c.spin += 28 * dt / .5;
    const gap = c.pos.distanceTo(r.pos); if (gap < 14 && !r.traffic.stopped) { r.traffic.stopped = true; if (copNear(r.pos, 70)) toast('🚓 „Halten Sie sofort an!“', '#5ab8ff'); }
    if ((r.traffic.stopped && r.traffic.speed < .3 && gap < 12) || cop.t > 70) { if (cop.t > 70) endChase(); else arrestScene(); }
  } else if (cop.state === 'arrest') {
    const [drv, off] = cop.people; if (off && cop.t < 1.6) off.root.position.addScaledVector(new V3(Math.sin(r.heading), 0, Math.cos(r.heading)), dt * .8); else if (off) off.play('idle');
    if (drv && cop.t > 1.8) drv.root.rotation.y = r.heading + CHAR_ROT + Math.PI; // hands on the roof: turn towards the car
    for (const n of cop.people) n.mixer.update(dt);
    if (cop.t > 7) { for (const n of cop.people) n.root.visible = false; cop.state = 'leave'; cop.t = 0; r.g.visible = false; if (copNear(r.pos, 70)) toast('🚔 Festgenommen! Das Auto wird abgeschleppt.', '#5ab8ff'); }
  } else if (cop.state === 'leave') { const f = new V3(Math.sin(c.heading), 0, Math.cos(c.heading)); c.pos.addScaledVector(f, 10 * dt); c.spin += 10 * dt / .5; if (cop.t > 4) { r.g.visible = true; endChase(); } }
}
function updateRowdyTraffic(c, dt) { // called from updateTraffic for the wild car: weave across the lane, stop when pulled over
  const tc = c.traffic; if (tc.stopped) { tc.speed = damp(tc.speed, 0, 3, dt); return true; } return false;
}

// ---------------------------------------------------------------- POLIZEI: police role, jail with timer (police up to 24 h, owner up to months or forever), insult filter, police station
const JAIL_DUR = [['10 Min', 10], ['1 Std', 60], ['6 Std', 360], ['24 Std', 1440], ['1 Woche', 10080], ['2 Wochen', 20160], ['1 Monat', 43200], ['3 Monate', 129600], ['Für immer', 0]];
const JAIL_WHY = ['Beleidigung', 'Spam', 'Trollen / Stören', 'Unfall gebaut', 'Regelbruch'];
const isOwnerMe = () => net.admin && !net.coAdmin;
function isCopMe() { return (net.state.cops || []).includes(MY_KEY); }
function cleanJT(o) { const r = {}; if (!o || typeof o !== 'object' || Array.isArray(o)) return r; for (const [k, v] of Object.entries(o).slice(0, 300)) { if (typeof k !== 'string' || k.length > 40 || !v || typeof v !== 'object') continue; const u = +v.u; if (!Number.isFinite(u) || u < 0) continue; r[k] = { u, w: String(v.w || '').slice(0, 40), by: ['chef', 'admin', 'polizei', 'auto'].includes(v.by) ? v.by : 'chef', n: String(v.n || '').slice(0, 24), c: String(v.c || '').slice(0, 24) }; } return r; }
function myJailEntry(st = net.state) { for (const k in st.jt || {}) if (isMe(k)) return st.jt[k]; return null; }
function saveLocalJail() { if (net.admin) return; try { if (net.jailInfo) localStorage.setItem('inc-jail', JSON.stringify(net.jailInfo)); else localStorage.removeItem('inc-jail'); } catch (e) { } }
function expireJail() { const jt = net.state.jt ||= {}, now = Date.now(); for (const k of Object.keys(jt)) if (jt[k].u && jt[k].u <= now) { delete jt[k]; net.state.jail = net.state.jail.filter(x => x !== k); } }
function durTxt(m) { return !m ? 'für immer' : m < 60 ? `${m} Min` : m < 1440 ? `${Math.round(m / 60)} Std` : m < 10080 ? `${Math.round(m / 1440)} Tage` : m < 43200 ? `${Math.round(m / 10080)} Wochen` : `${Math.round(m / 43200)} Monate`; }
function fmtLeft(ms) { const s = Math.max(0, Math.ceil(ms / 1000)), d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60), ss = s % 60, p = x => String(x).padStart(2, '0'); return (d ? `${d} T ` : '') + `${p(h)}:${p(m)}:${p(ss)}`; }
function jailLeftTxt() { const ji = net.jailInfo; return !ji || !ji.u ? 'Dauerhaft gesperrt – nur der Chef kann dich freilassen.' : `Noch ${fmtLeft(ji.u - Date.now())}, dann bist du frei.`; }
const BYTXT = { chef: 'dem Chef', admin: 'einem Admin', polizei: 'der Polizei', auto: 'der Auto-Polizei' };
function setJail(k, mins, w, by, name, copName) {
  const jt = net.state.jt ||= {}; jt[k] = { u: mins ? Date.now() + mins * 6e4 : 0, w: String(w || '').slice(0, 40), by, n: String(name || 'Spieler').slice(0, 24), c: String(copName || '').slice(0, 24) };
  if (!net.state.jail.includes(k)) net.state.jail.push(k); broadcastState();
}
function freeJail(k, r) { const jt = net.state.jt ||= {}; delete jt[k]; net.state.jail = net.state.jail.filter(x => x !== k && (!r || x !== (r.by || r.peer))); broadcastState(); }
function jailCtl(r, mk) {
  const k = vipKeyOf(r), jailed = net.state.jail.includes(k) || net.state.jail.includes(r.by || r.peer), e = net.state.jt?.[k];
  const sel = document.createElement('select'); sel.className = 'asel'; JAIL_DUR.filter(([, m]) => isOwnerMe() || (m && m <= 1440)).forEach(([t, m]) => { const o = document.createElement('option'); o.value = m; o.textContent = t; sel.append(o); }); sel.value = 60;
  const why = document.createElement('select'); why.className = 'asel'; JAIL_WHY.forEach(t => { const o = document.createElement('option'); o.value = o.textContent = t; why.append(o); });
  const go = () => { const m = +sel.value; setJail(k, m, why.value, isOwnerMe() ? 'chef' : 'admin', r.name, net.nick); adminSig = ''; renderAdmin(); toast(`🚔 ${r.name || 'Spieler'} sitzt jetzt ${m ? durTxt(m) : 'für immer'} im Knast (${why.value}).`, '#ffb347'); };
  if (!jailed) return [sel, why, mk('Knast', go, 'warn')];
  const info = document.createElement('small'); info.className = 'ajail'; info.textContent = e ? (e.u ? `⏱ ${fmtLeft(e.u - Date.now())}` : '⏱ für immer') : '⏱ ohne Zeit';
  return [info, sel, mk('Zeit setzen', go), mk('Freilassen', () => { freeJail(k, r); adminSig = ''; renderAdmin(); toast('Spieler freigelassen', '#7dffb0'); })];
}
function adminCop(k) { const c = net.state.cops ||= []; const i = c.indexOf(k); if (i >= 0) c.splice(i, 1); else c.push(k); broadcastState(); adminSig = ''; renderAdmin(); toast(i >= 0 ? '👮 Polizei-Rolle weggenommen' : '👮 Spieler ist jetzt Polizei (darf bis 24 Std. Knast geben)', '#5ab8ff'); }
// host side (the owner's game is the host): police requests and the insult filter
function hostCopJail(peerId, pres, m) {
  if (!isOwnerMe()) return; const ck = pres ? 'u:' + String(pres.s?.u || '').slice(0, 16) : MY_KEY; if (peerId && !(net.state.cops || []).includes(ck)) return;
  const mins = clamp(Math.round(+m.m || 0), 1, 1440), k = String(m.k || '').slice(0, 40); const r = [...net.remotes.values()].find(x => vipKeyOf(x) === k); if (!r || net.room?.isAdminPeer?.(r.peer) || r.peer === peerId) return;
  const ex = net.state.jt?.[k], until = Date.now() + mins * 6e4; if (ex && (ex.u === 0 || ex.u > until)) return; const w = JAIL_WHY.includes(m.w) ? m.w : 'Regelbruch', cn = String(pres?.nick || 'Polizei').slice(0, 24);
  setJail(k, mins, w, 'polizei', r.name, cn); renderAdmin(); toast(`👮 ${cn} hat ${r.name || 'einen Spieler'} für ${durTxt(mins)} festgenommen (${w}).`, '#5ab8ff');
}
const INSULT = /(hurensohn|hure\b|wichser|fotze|missgeburt|spast|spasti|arschloch|arschgeburt|bastard|schlampe|nutte|\bfick|drecksau|dreckssau|vollidiot|\bidiot|behindert|\bmongo|kanake|neger|penner|\bfuck|bitch|motherf|asshole|\bcunt|retard|nigg|\bschwuchtel|\bopfa\b)/gi;
const normTxt = x => String(x).toLowerCase().replace(/0/g, 'o').replace(/1/g, 'i').replace(/3/g, 'e').replace(/4|@/g, 'a').replace(/\$/g, 's');
function isInsult(x) { INSULT.lastIndex = 0; return INSULT.test(normTxt(x)); }
function censor(x) { const n = normTxt(x); let out = '', i = 0; INSULT.lastIndex = 0; let mm; while ((mm = INSULT.exec(n))) { const end = n.indexOf(' ', mm.index) < 0 ? n.length : n.indexOf(' ', mm.index); out += x.slice(i, mm.index) + '★'.repeat(Math.max(3, end - mm.index)); i = end; INSULT.lastIndex = end; } return out + x.slice(i); }
const insultStrikes = {};
function insultStrike(peerId, pr, say) {
  if (!isOwnerMe() || net.room?.isAdminPeer?.(peerId)) return; const k = pr?.s?.u ? 'u:' + String(pr.s.u).slice(0, 16) : peerId, nick = String(pr?.nick || 'Spieler').slice(0, 24); const n = insultStrikes[k] = (insultStrikes[k] || 0) + 1;
  if (n === 1) { say(`${nick}, bitte keine Beleidigungen! Beim nächsten Mal geht's in den Knast.`); return; }
  const mins = Math.min(1440, n === 2 ? 15 : 60 * (n - 2)); const ex = net.state.jt?.[k]; if (ex && (ex.u === 0 || ex.u > Date.now() + mins * 6e4)) return;
  setJail(k, mins, 'Beleidigung', 'auto', nick, 'Auto-Polizei'); renderAdmin(); say(`${nick} muss wegen Beleidigung für ${durTxt(mins)} in den Knast.`); toast(`🚔 ${nick} automatisch ${durTxt(mins)} Knast (Beleidigung).`, '#5ab8ff');
}
// client: police menu on the phone
function copArrestMenu() {
  if (!isCopMe()) return; if (!net.room?.copJail) return toast('Festnehmen geht nur, wenn der Chef online ist.', '#ffb347');
  const near = [...net.remotes.values()].filter(r => r.ch?.root?.visible && (r.pres.s?.l || 'out') === player.loc && r.ch.root.position.distanceTo(player.pos) < 25 && !net.state.jail.includes(vipKeyOf(r)));
  if (!near.length) return toast('👮 Kein Spieler in deiner Nähe (25 m).', '#5ab8ff');
  togglePhone(false); openMenu('👮 Festnehmen', 'Wen? (nur Spieler in deiner Nähe)', near.slice(0, 8).map(r => [r.name || 'Spieler', 0, () => setTimeout(() => copDurMenu(r), 60)]));
}
function copDurMenu(r) { openMenu(`👮 ${r.name || 'Spieler'}: wie lange?`, 'Polizei darf höchstens 24 Std. geben', [['5 Min', 5], ['15 Min', 15], ['30 Min', 30], ['1 Std', 60], ['6 Std', 360], ['24 Std', 1440]].map(([t, m]) => [t, 0, () => setTimeout(() => copWhyMenu(r, m), 60)])); }
function copWhyMenu(r, m) { openMenu(`👮 ${r.name || 'Spieler'}: Grund?`, `Knast für ${durTxt(m)}`, JAIL_WHY.map(w => [w, 0, () => { net.room.copJail(vipKeyOf(r), m, w); toast(`🚔 ${r.name || 'Spieler'} wird für ${durTxt(m)} festgenommen (${w}).`, '#5ab8ff'); }])); }
function copSkinToggle() { if (!isCopMe() && !net.admin) return; ownSkin = ownSkin === 'polizei' ? 'normal' : 'polizei'; try { localStorage.setItem('inc-skin', ownSkin); } catch (e) { } rebuildPlayer(); toast(ownSkin === 'polizei' ? '👮 Uniform an – Dienst beginnt!' : 'Uniform aus – Feierabend.', '#5ab8ff'); }
// timer HUD, expiry and local enforcement (a reload does not end the sentence)
let jailLocalChecked = false;
function jailTick() {
  if (!started) return;
  if (!jailLocalChecked) { jailLocalChecked = true; if (!net.admin && !net.jailed) { let ji = null; try { ji = JSON.parse(localStorage.getItem('inc-jail') || 'null'); } catch (e) { } if (ji && typeof ji === 'object' && (ji.u === 0 || ji.u > Date.now())) { net.jailInfo = cleanJT({ x: ji }).x || null; if (net.jailInfo) sendToJail(); } } }
  if (net.jailed && net.jailInfo?.u && net.jailInfo.u <= Date.now()) { releaseFromJail(); toast('⏱ Deine Zeit ist um – du bist frei!', '#7dffb0'); }
  let el = document.getElementById('jailHud'); if (!net.jailed) { if (el) el.style.display = 'none'; return; }
  if (!el) { el = document.createElement('div'); el.id = 'jailHud'; el.style.cssText = 'position:fixed;left:50%;top:64px;transform:translateX(-50%);z-index:25;background:rgba(60,8,18,.86);border:2px solid #ff3d8b;color:#fff;padding:8px 16px;border-radius:12px;font:600 15px "Barlow Semi Condensed",sans-serif;text-align:center;pointer-events:none;box-shadow:0 0 18px #ff3d8b66'; document.body.append(el); }
  const ji = net.jailInfo; el.style.display = 'block';
  el.innerHTML = `🚔 <b>KNAST</b> · ${ji?.u ? 'noch <b style="font-size:19px">' + fmtLeft(ji.u - Date.now()) + '</b>' : '<b>FÜR IMMER</b>'}<br><small>${ji?.w ? 'Grund: ' + ji.w.replace(/[<>&]/g, '') + ' · ' : ''}eingesperrt von ${BYTXT[ji?.by] || 'dem Chef'}</small>`;
}
setInterval(jailTick, 1000);
// ---- the police station (Wache)
SHOPS.push({ id: 'wache', name: 'POLIZEI', sub: 'Wache Neon City · 24/7', block: [-3, -1], side: [0, 1], cells: 2, h: 12, wall: '#dfe5ec', accent: '#1f4fd6', sign: ['#1f4fd6', '#ffffff'], icon: '🚓' });
SHOP_WELCOME.wache = '🚓 Polizeiwache Neon City – Wie können wir helfen?';
const wache = { g: null, tex: null, last: 0 };
function drawJailBoard(g, W, H) {
  g.fillStyle = '#0e1630'; g.fillRect(0, 0, W, H); g.fillStyle = '#1f4fd6'; g.fillRect(0, 0, W, 56); g.fillStyle = '#fff'; g.font = 'bold 32px "Russo One", Impact'; g.textAlign = 'left'; g.fillText('IM KNAST', 20, 40);
  g.font = '600 18px sans-serif'; g.textAlign = 'right'; g.fillText(atmo.clock || '', W - 18, 36); g.textAlign = 'left';
  const L = Object.entries(net.state.jt || {}).filter(([k]) => net.state.jail.includes(k)).sort((a, b) => (a[1].u || 9e15) - (b[1].u || 9e15)).slice(0, 7);
  if (!L.length) { g.fillStyle = '#9fb4ff'; g.font = '24px sans-serif'; g.fillText('Alle Zellen leer – braves Neon City! 👍', 24, 120); return; }
  L.forEach(([k, e], i) => { const y = 96 + i * 38; g.fillStyle = i % 2 ? '#15204a' : '#101a3c'; g.fillRect(12, y - 26, W - 24, 34); g.fillStyle = '#fff'; g.font = 'bold 20px sans-serif'; g.fillText(e.n || 'Spieler', 22, y); g.fillStyle = '#9fb4ff'; g.font = '17px sans-serif'; g.fillText(e.w || '', W * .42, y); g.fillStyle = e.u ? '#ffd23f' : '#ff3d8b'; g.textAlign = 'right'; g.fillText(e.u ? fmtLeft(e.u - Date.now()) : 'FÜR IMMER', W - 22, y); g.textAlign = 'left'; });
}
function wacheRoom() {
  const W = 22, D = 18, H = 5;
  const r = room('wache', 27, W, D, H, mat('#c9ced6', { roughness: .5 }), new THREE.MeshStandardMaterial({ color: '#dfe5ec', side: THREE.BackSide, roughness: .9 }), [[0, 4.6, 2, '#f4f8ff', 16], [-6, 4.6, -4, '#f4f8ff', 9], [6, 4.6, -4, '#e8f0ff', 8]]); r.soft = .2;
  const blue = mat('#1f4fd6', { roughness: .4 }), dark = mat('#1b2233', { roughness: .5 }), metal = mat('#8a929e', { metalness: .8, roughness: .35 });
  // reception
  rb(r, 7, 1.15, 1.1, blue, -4, .58, 1); box(7.2, .06, 1.25, mat('#e8ecf2', { roughness: .3 }), -4, 1.18, 1, r.g); npcAt(r, -4, -.2, 0, 'idle', '#1f3a8a');
  box(.55, .38, .05, new THREE.MeshStandardMaterial({ color: '#111', emissive: '#5ab8ff', emissiveIntensity: .5 }), -2.6, 1.42, .7, r.g);
  { const sg = new THREE.Mesh(new THREE.PlaneGeometry(7, 1.3), new THREE.MeshBasicMaterial({ map: signTex('POLIZEI', 'Wache Neon City · Notruf 110', '#1f4fd6', '#ffffff'), toneMapped: false })); sg.position.set(-4, 3.6, -D / 2 + .05); r.g.add(sg); }
  // jail board (live)
  { const cv = document.createElement('canvas'); cv.width = 640; cv.height = 380; wache.g = cv.getContext('2d'); wache.tex = new THREE.CanvasTexture(cv); wache.tex.colorSpace = THREE.SRGBColorSpace; const bm = new THREE.Mesh(new THREE.PlaneGeometry(5, 3), new THREE.MeshBasicMaterial({ map: wache.tex, toneMapped: false })); bm.position.set(-W / 2 + .06, 2.4, -2); bm.rotation.y = Math.PI / 2; r.g.add(bm); drawJailBoard(wache.g, 640, 380); wache.tex.needsUpdate = true; }
  // holding cells with bars on the right
  const barGeo = new THREE.CylinderGeometry(.035, .035, H, 6), cells = 3, cw = 3.2, z0 = -D / 2, z1 = -D / 2 + 4; const nb = cells * Math.ceil(cw / .3); const bars = new THREE.InstancedMesh(barGeo, metal, nb); const m4 = new THREE.Matrix4(); let n = 0;
  for (let c = 0; c < cells; c++) { const x0 = W / 2 - .2 - (c + 1) * cw; rb(r, .15, H, 4, mat('#b9c0ca'), x0, H / 2, (z0 + z1) / 2); for (let x = x0 + .3; x < x0 + cw - .1 && n < nb; x += .3) bars.setMatrixAt(n++, m4.makeTranslation(x, H / 2, z1)); addBoxC('wache', r.base.x + x0 + cw / 2, r.base.z + z1, cw / 2, .15);
    rb(r, 1.9, .45, .8, mat('#6b7380'), x0 + cw / 2, .25, z0 + .6); if (c === 1) { const pn = npcAt(r, x0 + cw / 2, z0 + .7, 0, 'idle', '#ff7a1a'); pn.setPose?.('sit'); pn.root.position.y = .1; } }
  bars.count = n; bars.instanceMatrix.needsUpdate = true; r.g.add(bars);
  { const st = new THREE.Mesh(new THREE.PlaneGeometry(4, .7), new THREE.MeshBasicMaterial({ map: signTex('ZELLEN', 'Nur Personal', '#222', '#ffd23f') })); st.position.set(W / 2 - 5, 4.4, z1 + .2); r.g.add(st); }
  // office desks
  for (const [x, z] of [[2, 3.5], [6, 3.5]]) { rb(r, 2.2, .8, 1.1, mat('#e4e7ec'), x, .4, z); box(.6, .4, .05, new THREE.MeshStandardMaterial({ color: '#111', emissive: '#5ab8ff', emissiveIntensity: .45 }), x, 1.05, z - .3, r.g); npcAt(r, x, z - 1, 0, 'idle', '#1f3a8a').setPose?.('sit'); }
  // waiting chairs
  for (const x of [-9, -8, -7]) { box(.55, .08, .55, blue, x, .45, 6.5, r.g); box(.55, .5, .06, blue, x, .72, 6.8, r.g); const wp = at(r, x, 6.5); addSeat('wache', wp.x, wp.z, Math.PI, 'sit', 'Warten', .03); }
  interacts.push({ loc: 'wache', pos: at(r, -4, 2.4), r: 2.8, label: '🚓 Wache: Anliegen', fn: () => openMenu('Polizeiwache', isCopMe() ? 'Hallo Kollege! 👮' : 'Wie können wir helfen?', [
    ['📋 Wer sitzt gerade im Knast?', 0, () => { const L = Object.values(net.state.jt || {}); toast(L.length ? '🚔 Im Knast: ' + L.slice(0, 6).map(e => `${e.n} (${e.u ? fmtLeft(e.u - Date.now()) : 'für immer'})`).join(' · ') : '👍 Gerade sitzt niemand im Knast.', '#5ab8ff'); }],
    ['ℹ️ Regeln von Neon City', 0, () => toast('Keine Beleidigungen, kein Spam, kein Trollen. Wer beleidigt, kommt automatisch in den Knast. Polizei darf bis 24 Std. geben, der Chef auch länger.', '#5ab8ff')],
    ...(isCopMe() || net.admin ? [['👮 Uniform an/aus', 0, copSkinToggle], ['🚔 Jemanden festnehmen', 0, () => setTimeout(copArrestMenu, 60)]] : []),
  ]) });
  // patrol car parked outside
  lateCarFns.push(() => { const d = shopDoors.wache; if (!d) return; const pc = makePoliceCar(); pc.g.visible = true; const sd = new V3(d.n.z, 0, -d.n.x); pc.pos.copy(d.pos).addScaledVector(d.n, 7).addScaledVector(sd, 6); pc.heading = Math.atan2(sd.x, sd.z); pc.parked = true; });
}
const lateCarFns = []; // cars that must be created after the player's own car (cars[0])
function updateWache(dt) {
  const now = performance.now();
  if (player.loc === 'wache' && wache.g && now - wache.last > 1000) { wache.last = now; drawJailBoard(wache.g, 640, 380); wache.tex.needsUpdate = true; }
  const jr = rooms.jail; if (jr?.tiles && player.loc === 'jail') { const tt = now / 1000, cols = ['#ff3d8b', '#19e3c6', '#ffe14d', '#7b5cff', '#ff7a45'], c = new THREE.Color(); beatPulse = Math.max(0, beatPulse - dt * 4);
    for (let k = 0; k < jr.tiles.count; k++) { const a = k % 10, b = Math.floor(k / 10); c.set(cols[(a + b + Math.floor(tt * 2.07)) % cols.length]).multiplyScalar(.22 + beatPulse * .5 * ((a + b) % 2 ? 1 : .6)); jr.tiles.setColorAt(k, c); }
    jr.tiles.instanceColor.needsUpdate = true; jr.ball.rotation.y += dt * .8; jr.beams.forEach((b, k) => { b.rotation.z = Math.sin(tt * 1.3 + k) * .6; b.rotation.x = Math.cos(tt * .9 + k * 2) * .4; });
    if (now - (jr.lastT || 0) > 1000) { jr.lastT = now; const g = jr.tg, W = 512, H = 256; g.fillStyle = '#12040a'; g.fillRect(0, 0, W, H); g.fillStyle = '#ff3d8b'; g.font = 'bold 30px "Russo One", Impact'; g.textAlign = 'center'; g.fillText(net.jailed ? 'DEINE ZEIT' : 'KNAST-DISCO', W / 2, 52);
      const ji = net.jailInfo; g.fillStyle = '#fff'; g.font = 'bold 58px "Russo One", Impact'; g.fillText(net.jailed ? (ji?.u ? fmtLeft(ji.u - Date.now()) : 'FÜR IMMER') : `${net.state.jail.length} drin`, W / 2, 140); g.fillStyle = '#ffb3cf'; g.font = '600 22px sans-serif'; g.fillText(net.jailed ? (ji?.w ? 'Grund: ' + ji.w : 'Warte auf den Chef') : 'Admin-Ansicht', W / 2, 200); jr.tt.needsUpdate = true; } }
}

// ---------------------------------------------------------------- NEON CITY IRON: pastel art-deco district on its own island east of the fun park, 12 small shops, every building can be entered
const NCI = { x0: 1040, x1: 1440, z0: -200, z1: 200 }, NCI_BR = { x0: 950, x1: 1042, z0: -7, z1: 7 };
const inNci = (x, z, m = 0) => x >= NCI.x0 - m && x <= NCI.x1 + m && z >= NCI.z0 - m && z <= NCI.z1 + m;
WALKWAYS.push(NCI_BR);
const NCI_PAST = ['#ffc8dd', '#bde0fe', '#caffbf', '#ffd6a5', '#e0c3fc', '#a0f0ed', '#fdffb6', '#ffb3c6', '#c1f0d8', '#ffe1c6', '#d7e3fc', '#f9c6ff'], NCI_NEON = ['#ff3d8b', '#19e3ff', '#ffd23f', '#7dffb0', '#b66bff', '#ff7a45'];
// [id, name, sub, kind, welcome]
const NCI_SHOPS = [
  ['nci_eis', 'NEON EIS', 'Eiscafé · Softeis · Shakes', 'eis', '🍦 Willkommen im NEON EIS – heute mit Mango-Sorbet!'],
  ['nci_surf', 'PALMEN SURF', 'Surf · Strand · Sonne', 'surf', '🏄 PALMEN SURF – das Meer wartet!'],
  ['nci_records', 'RETRO RECORDS', 'Platten · Kassetten · Synth', 'records', '📼 RETRO RECORDS – hör mal rein!'],
  ['nci_pizza', 'PIZZA IRON', 'Steinofen · bis spät', 'pizza', '🍕 PIZZA IRON – frisch aus dem Steinofen!'],
  ['nci_hotel', 'HOTEL IRON PALACE', 'Hotel · Lobby-Bar', 'hotel', '🏨 Willkommen im HOTEL IRON PALACE!'],
  ['nci_club', 'CLUB FLAMINGO', 'Tanzen · Drinks · Neon', 'club', '🦩 CLUB FLAMINGO – heute Synthwave-Nacht!'],
  ['nci_cafe', 'SUNSET CAFÉ', 'Kaffee · Kuchen · Meerblick', 'cafe', '☕ SUNSET CAFÉ – Platz nehmen und genießen!'],
  ['nci_salon', 'SALON FLAMINGO', 'Friseur · Bart · Style', 'salon', '💇 SALON FLAMINGO – neuer Look gefällig?'],
  ['nci_juwel', 'JUWELIER DIAMANT', 'Gold · Uhren · Ketten', 'juwel', '💎 JUWELIER DIAMANT – alles glänzt hier!'],
  ['nci_elektro', 'ELEKTRO NEON', 'TV · Handys · Konsolen', 'elektro', '📺 ELEKTRO NEON – die neueste Technik!'],
  ['nci_tattoo', 'INK IRON', 'Tattoo · Piercing', 'tattoo', '🖋️ INK IRON – Kunst auf der Haut!'],
  ['nci_kiosk', 'KIOSK OCEAN', '24/7 · Drinks · Snacks', 'kiosk', '🥤 KIOSK OCEAN – immer offen!'],
];
for (const [id, , , , w] of NCI_SHOPS) SHOP_WELCOME[id] = w;
const nci = { g: null, walkers: [], club: null };
function nciBuilding(g, def, k, cx, cz, n, W, D, H) {
  const [id, name, sub] = def, wallC = NCI_PAST[k % NCI_PAST.length], neon = NCI_NEON[k % NCI_NEON.length], b = new THREE.Group(); b.position.set(cx, 0, cz); b.rotation.y = Math.atan2(n.x, n.z); g.add(b);
  const wall = mat(wallC, { roughness: .8 }), white = mat('#fbf8f2', { roughness: .6 }), glass = new THREE.MeshStandardMaterial({ color: '#1d3a4c', roughness: .08, metalness: .7, emissive: '#0b2030' }), neonM = new THREE.MeshStandardMaterial({ color: neon, emissive: neon, emissiveIntensity: 2.2 });
  box(W, H, D, wall, 0, H / 2, 0, b); box(W + .5, .7, D + .5, white, 0, H + .35, 0, b);
  for (const s of [-1, 1]) { cyl(2.1, 2.1, H + 1.6, white, s * (W / 2 - .4), (H + 1.6) / 2, D / 2 - 1.4, b, 20); cyl(2.2, 2.2, .35, neonM, s * (W / 2 - .4), H + 1.75, D / 2 - 1.4, b, 20); }
  for (let y = 3.9; y < H - 1; y += 3.6) box(W - 3, .3, .3, white, 0, y, D / 2 + .12, b); // art-deco bands
  for (let fl = 1; fl * 3.6 + 2.4 < H; fl++) for (let x = -W / 2 + 4; x <= W / 2 - 4; x += 3.4) { box(2.1, 2, .14, glass, x, fl * 3.6 + 2.1, D / 2 + .06, b); box(2.4, .16, .3, white, x, fl * 3.6 + 1, D / 2 + .15, b); }
  const sw = (W - 9) / 2; if (sw > 1) for (const s of [-1, 1]) box(sw, 2.6, .15, glass, s * (2.4 + sw / 2), 1.7, D / 2 + .06, b);
  box(3.4, 3.4, .2, mat('#2b2b2b'), 0, 1.7, D / 2 + .05, b); box(2.8, 3, .25, new THREE.MeshStandardMaterial({ color: '#9fd8ff', roughness: .1, metalness: .4, emissive: '#2a4a60' }), 0, 1.6, D / 2 + .08, b);
  const aw = box(Math.min(W - 6, 12), .22, 2.3, mat(neon), 0, 3.55, D / 2 + 1.15, b); aw.rotation.x = .16;
  const sm = new THREE.MeshStandardMaterial({ map: signTex(name, sub, '#140a1e', neon, true), emissive: '#fff', emissiveIntensity: .95 }); sm.emissiveMap = sm.map; const sg = new THREE.Mesh(new THREE.PlaneGeometry(Math.min(W - 6, 15), Math.min(W - 6, 15) / 4), sm); sg.position.set(0, 4.9, D / 2 + .3); b.add(sg);
  box(W - 4.4, .22, .22, neonM, 0, H - .25, D / 2 + .18, b); box(.22, H - 4.8, .22, neonM, -W / 2 + 2.3, H / 2 + 2, D / 2 + .7, b); box(.22, H - 4.8, .22, neonM, W / 2 - 2.3, H / 2 + 2, D / 2 + .7, b);
  const hx = n.x ? D / 2 : W / 2 + 1.7, hz = n.x ? W / 2 + 1.7 : D / 2; addBoxC('out', cx, cz, hx, hz);
  const door = new V3(cx, 0, cz).addScaledVector(n, D / 2 + 2.2); shopDoors[id] = { pos: door, n: n.clone() };
  interacts.push({ loc: 'out', door: true, dr: 2.1, dir: n.clone().negate(), pos: door, r: 2.6, label: `${name} betreten`, fn: () => enterShop(id) });
}
function buildNci() {
  const g = new THREE.Group(); g.name = 'nci'; scene.add(g); nci.g = g;
  const iw = NCI.x1 - NCI.x0, idp = NCI.z1 - NCI.z0, cx = (NCI.x0 + NCI.x1) / 2;
  box(iw, 10, idp, mat('#e9d6a6', { roughness: 1 }), cx, -5.02, 0, g);
  const shelf = new THREE.Mesh(new THREE.PlaneGeometry(iw + 60, idp + 60), new THREE.MeshStandardMaterial({ color: '#5fd0c9', roughness: .9, transparent: true, opacity: .45, depthWrite: false })); shelf.rotation.x = -Math.PI / 2; shelf.position.set(cx, WATER_Y + .02, 0); shelf.renderOrder = 1; g.add(shelf);
  const P = (x0, z0, x1, z1, m, y) => { const p = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, z1 - z0), m); p.rotation.x = -Math.PI / 2; p.position.set((x0 + x1) / 2, y, (z0 + z1) / 2); p.receiveShadow = true; g.add(p); return p; };
  const lawnM = new THREE.MeshStandardMaterial({ map: parkTex.clone(), roughness: 1 }); lawnM.map.repeat.set(20, 20); lawnM.map.needsUpdate = true; regGround(lawnM, snowTex);
  const walkM = new THREE.MeshStandardMaterial({ color: '#f1e4d0', roughness: .9 }), roadM = new THREE.MeshStandardMaterial({ map: asphaltTex.clone(), roughness: .9, color: '#c9c3cf' }); roadM.map.repeat.set(30, 3); roadM.map.needsUpdate = true; wetMats.push(roadM); regGround(roadM, slushTex);
  P(NCI.x0 + 4, NCI.z0 + 4, 1380, NCI.z1 - 4, lawnM, .01);
  P(NCI.x0, -13, 1392, 13, walkM, .02); P(NCI.x0, -7, 1392, 7, roadM, .04); // boulevard + sidewalks
  for (const x of [1128, 1248]) { P(x - 12, NCI.z0 + 6, x + 12, NCI.z1 - 6, walkM, .021); P(x - 6, NCI.z0 + 6, x + 6, NCI.z1 - 6, roadM, .041); }
  P(1374, NCI.z0 + 6, 1398, NCI.z1 - 6, walkM, .022); P(1380, NCI.z0 + 6, 1392, NCI.z1 - 6, roadM, .042); // beach road
  const lineM = new THREE.MeshBasicMaterial({ color: '#fff7d6' }); for (let x = NCI.x0 + 4; x < 1376; x += 8) P(x, -.15, x + 4, .15, lineM, .05);
  for (const x of [1116, 1140, 1236, 1260, 1368]) for (let k = 0; k < 5; k++) P(x - 1.6 + k * .8 - 1.6, -6.5, x - 1.6 + k * .8 - 1.2, 6.5, lineM, .051); // crosswalks
  // beach + sea promenade
  const sandM = mat('#f3e2b3', { roughness: 1 }); P(1398, NCI.z0 + 2, NCI.x1, NCI.z1 - 2, sandM, .015); regGround(sandM, snowTex);
  for (let z = NCI.z0 + 14; z < NCI.z1 - 10; z += 26) { const t = new THREE.Group(); t.position.set(1418, 0, z); g.add(t); for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) cyl(.08, .08, 3, mat('#fff'), dx * .9, 1.5, dz * .9, t, 6); box(2.4, .15, 2.4, mat('#fff'), 0, 3, 0, t); box(2.2, 1.4, 2.2, mat(z % 52 ? '#ff7a45' : '#19c3ff'), 0, 3.8, 0, t); box(2.6, .2, 2.6, mat('#ffe14d'), 0, 4.6, 0, t); }
  for (let z = NCI.z0 + 8; z < NCI.z1; z += 9) { const u = cyl(.05, .05, 2.4, mat('#ddd'), 1430, 1.2, z + 3, g, 6); const c = new THREE.Mesh(new THREE.ConeGeometry(1.6, .6, 10), mat(NCI_NEON[(z / 9 | 0) % NCI_NEON.length])); c.position.set(1430, 2.5, z + 3); g.add(c); }
  // palms everywhere
  const palm = (x, z, h) => { const p = makePalm(h || 7 + rnd() * 4); p.position.set(x, 0, z); g.add(p); addBoxC('out', x, z, .4, .4); };
  for (let x = NCI.x0 + 10; x < 1380; x += 14) for (const z of [-11, 11]) if (![1128, 1248].some(c => Math.abs(x - c) < 14)) palm(x, z, 8 + rnd() * 3);
  for (let z = NCI.z0 + 10; z < NCI.z1 - 6; z += 13) { palm(1396, z, 9 + rnd() * 3); if (Math.abs(z) > 16) for (const x of [1116, 1140, 1236, 1260]) palm(x, z); }
  // entry gate over the boulevard
  { const gx = NCI.x0 + 8, gm = mat('#fbf8f2'), nm = new THREE.MeshStandardMaterial({ color: '#ff3d8b', emissive: '#ff3d8b', emissiveIntensity: 2 }); for (const s of [-1, 1]) { cyl(1, 1.2, 11, gm, gx, 5.5, s * 10, g, 16); cyl(1.25, 1.25, .4, nm, gx, 11.2, s * 10, g, 16); addBoxC('out', gx, s * 10, 1.2, 1.2); }
    box(1.4, 2.6, 22, gm, gx, 12, 0, g); const sm = new THREE.MeshStandardMaterial({ map: signTex('NEON CITY IRON', 'Willkommen im Viertel', '#1a0a2a', '#ff3d8b', true), emissive: '#fff', emissiveIntensity: 1 }); sm.emissiveMap = sm.map;
    for (const s of [-1, 1]) { const sg = new THREE.Mesh(new THREE.PlaneGeometry(18, 4.5), sm); sg.position.set(gx + s * .75, 12, 0); sg.rotation.y = s * Math.PI / 2; g.add(sg); } }
  // bridge from the fun park island
  { const br = NCI_BR, bx = (br.x0 + br.x1) / 2, bl = br.x1 - br.x0; box(bl, 1.2, 14, mat('#d9d2c4', { roughness: .8 }), bx, -.6, 0, g); P(br.x0, -5, br.x1, 5, roadM, .02);
    for (let x = br.x0 + 6; x < br.x1; x += 14) { cyl(1, 1, 7, mat('#cfc6b8'), x, -3.8, 0, g, 10); for (const s of [-1, 1]) { const l = cyl(.08, .08, 5, mat('#333'), x, 2.5, s * 6.6, g, 6); box(.6, .3, .6, new THREE.MeshStandardMaterial({ color: '#ff9ecb', emissive: '#ff9ecb', emissiveIntensity: 2 }), x, 5.1, s * 6.6, g); } }
    for (const s of [-1, 1]) { box(bl, 1, .3, mat('#fbf8f2'), bx, .5, s * 6.9, g); addBoxC('out', bx, s * 7.2, bl / 2, .3); } }
  // buildings: 3 blocks along the boulevard, 2 per side
  const blocks = [[1046, 1114], [1142, 1234], [1262, 1366]]; let k = 0;
  for (const [xa, xb] of blocks) for (const side of [-1, 1]) { const W = Math.min(34, (xb - xa - 6) / 2), D = 20; for (const xc of [xa + 3 + W / 2, xb - 3 - W / 2]) { const def = NCI_SHOPS[k]; if (!def) continue; const H = 10 + ((k * 7) % 4) * 2.4 + (def[3] === 'hotel' ? 10 : 0); nciBuilding(g, def, k, xc, side * (13 + D / 2), new V3(0, 0, -side), W, D, H); k++; } }
  // behind the shops: pools, parking, basketball court (open-air)
  { const poolM = new THREE.MeshStandardMaterial({ color: '#2fd3e8', roughness: .05, metalness: .2, emissive: '#06404a' }); for (const [x, z] of [[1080, -70], [1300, 70]]) { box(18, .5, 10, white2(), x, .25, z, g); P(x - 8, z - 4, x + 8, z + 4, poolM, .52); addBoxC('out', x, z, 9, 5); for (let q = 0; q < 4; q++) { box(.9, .3, 2, mat(NCI_NEON[q]), x - 6 + q * 4, .3, z + 7.5, g); } } }
  { const court = P(1180, 60, 1210, 80, mat('#e86a4a', { roughness: .8 }), .03); for (const s of [-1, 1]) { cyl(.12, .12, 3.6, mat('#eee'), 1195 + s * 14, 1.8, 70, g, 6); box(.1, 1, 1.6, mat('#fff'), 1195 + s * 13.8, 3.3, 70, g); } }
  lateCarFns.push(() => { for (let q = 0; q < 6; q++) { const pc = makeCar(['a', 'b', 'c', 'd'][q % 4], NCI_PAST[q * 2 % NCI_PAST.length], 1170 + q * 7, -75, Math.PI / 2); pc.traffic = { parked: true }; } });
  // strolling people
  const loops = [[[1046, -15], [1114, -15], [1114, 15], [1046, 15]], [[1142, -15], [1234, -15], [1234, 15], [1142, 15]], [[1262, -15], [1366, -15], [1366, 15], [1262, 15]], [[1376, -150], [1376, 150]]];
  for (let q = 0; q < (Q.photo ? 10 : 5); q++) { const L = loops[q % loops.length].map(([x, z]) => new V3(x, 0, z)); const n = makeCharacter(pick(['#ff9ecb', '#9ee8ff', '#ffe08a', '#c3a6ff', '#a6ffcf'])); n.play('walk'); roomNPCs.push(n); nci.walkers.push({ n, L, i: q % L.length, u: (q * .37) % 1 }); n.root.position.copy(L[0]); }
}
const white2 = () => mat('#fbf8f2', { roughness: .6 });
function nciShopMenu(def) {
  const [id, name, , kind] = def, C = (l, p, fn) => [l, p, fn, 'card'], eat = (k, n, it, fun, en) => () => consume(k, n, it, fun, en, 0, 'eat'), drink = (k, n, it, fun, en, alc = 0) => () => consume(k, n, it, fun, en, alc);
  const fx = (t, fun) => () => { stats.fun = Math.min(100, stats.fun + fun); updateHUD(); toast(`${t} · Spaß +${fun}`, '#ff9ecb'); };
  const M = {
    eis: [C('🍦 Softeis Vanille', 2.5, eat('soft', 'Softeis', 'cup', 6, 8)), C('🥭 Mango-Sorbet', 3, eat('sorbet', 'Mango-Sorbet', 'cup', 7, 8)), C('🍓 Erdbeer-Becher XXL', 6, eat('becher', 'Erdbeer-Becher', 'cup', 10, 14)), C('🥤 Milchshake', 4, drink('shake2', 'Milchshake', 'cocktail', 6, 12))],
    surf: [hasBoard() ? ['🛹 Hoverboard gehört dir (Taste B)', 0, () => toggleBoard()] : C('🛹 Hoverboard „Neon Glide“', 2500, () => { GEAR.board = true; saveGear(); toast('🛹 Hoverboard gekauft! Draußen Taste B = aufsteigen.', '#ff3d8b'); }), hasShoes() ? ['👟 Jet-Sneaker gehören dir (Taste G)', 0, () => {}] : C('👟 Jet-Sneaker (fliegen!)', 6000, () => { GEAR.shoes = true; saveGear(); toast('👟 Jet-Sneaker gekauft! Taste G = fliegen, Leertaste hoch, Q runter.', '#ff3d8b'); }), C('🏄 Surfbrett mieten (1 Std.)', 25, fx('🏄 Ab in die Wellen! Surf-Session am Strand', 18)), C('🕶️ Sonnenbrille „Neon Wave“', 40, fx('🕶️ Sieht gut aus!', 6)), C('🧴 Sonnencreme LSF 50', 6, fx('🧴 Gut geschützt in der Sonne', 2)), C('🩱 Strandtuch Palmen', 15, fx('🌴 Ab an den Strand!', 4))],
    records: [C('📀 Platte „Neon Nights“', 18, fx('📀 Neue Platte für die Sammlung', 8)), C('📼 Kassette „Sunset Drive“', 9, fx('📼 Retro-Sound!', 6)), C('🎹 Synth ausprobieren', 0, fx('🎹 Du spielst ein paar Akkorde', 5))],
    pizza: [C('🍕 Pizza Margherita', 8, eat('pizza', 'Pizza Margherita', 'burger', 8, 40)), C('🍕 Pizza Iron Spezial', 12, eat('pizza2', 'Pizza Iron Spezial', 'burger', 10, 50)), C('🥗 Insalata', 7, eat('salat', 'Insalata', 'fork', 5, 25)), C('🥤 Cola', 2, drink('cola', 'Cola', 'cola', 4, 10))],
    hotel: [C('🛏️ Zimmer für eine Nacht (Energie voll)', 80, () => { stats.energy = 100; updateHUD(); toast('🛏️ Ausgeschlafen im Iron Palace – Energie voll!', '#ffd23f'); }), C('🥂 Lobby-Bar: Sekt', 6, drink('sekt', 'Sekt „Neon Perle“', 'sekt', 10, 0, .22)), C('🍸 Lobby-Bar: Cocktail', 8, drink('sunrise', 'Cocktail „Iron Sunrise“', 'cocktail', 12, 0, .2)), C('🍹 Virgin Colada', 5, drink('virgin', 'Virgin Colada', 'cocktail', 8, 8))],
    club: [C('🍸 Flamingo-Cocktail', 8, drink('mojito', 'Flamingo-Cocktail', 'cocktail', 12, 0, .2)), C('🍺 Bier', 4, drink('beer', 'Bier „Hafenblond“', 'beer', 8, 0, .15)), C('🥤 Energy-Mate', 4, drink('mate', 'Energy-Mate', 'cola', 4, 20)), C('💧 Wasser', 1.5, drink('water', 'Wasser', 'beer', 2, 8))],
    cafe: [C('☕ Cappuccino', 2.5, drink('cappu', 'Cappuccino', 'cup', 4, 15)), C('☕ Espresso', 1.5, drink('espresso', 'Espresso', 'cup', 3, 12)), C('🍰 Käsekuchen', 4, eat('kuchen', 'Käsekuchen', 'fork', 6, 20)), C('🥪 Sandwich', 4, eat('sandwich', 'Sandwich', 'burger', 3, 25))],
    salon: [C('💇 Haare schneiden', 20, fx('💇 Frisch gestylt – sieht super aus!', 10)), C('🧔 Bart trimmen', 12, fx('🧔 Bart in Form!', 6)), C('🎨 Haare neon färben', 45, fx('🎨 Neon-Look – alle schauen hin!', 14))],
    juwel: [C('⌚ Uhr „Iron Chrono“', 2500, fx('⌚ Edle Uhr gekauft', 20)), C('📿 Goldkette', 1200, fx('📿 Goldkette – Bling-Bling!', 16)), C('💍 Diamantring', 5000, fx('💍 Diamantring – wow!', 25))],
    elektro: [C('📱 Neues Handy', 800, fx('📱 Neues Handy – schick!', 12)), C('🎮 Spielkonsole', 450, fx('🎮 Neue Konsole – Zocken!', 14)), C('📺 OLED-Fernseher', 1500, fx('📺 Riesiger Fernseher gekauft', 15)), C('🎧 Kopfhörer', 120, fx('🎧 Bester Sound!', 8))],
    tattoo: [C('🖋️ Kleines Tattoo', 60, fx('🖋️ Neues Tattoo – sieht stark aus!', 12)), C('🐉 Großes Drachen-Tattoo', 300, fx('🐉 Drachen-Tattoo fertig – Respekt!', 22)), C('💎 Piercing', 35, fx('💎 Piercing gestochen', 8))],
    kiosk: [...drinkItems(['cola', 'water', 'mate', 'beer'], false).map(x => [...x, 'card']), ...foodMenuItems(['chips', 'sandwich'], false).map(x => [...x, 'card'])],
  };
  openMenu(name, 'Neon City Iron', M[kind] || []);
}
function nciRooms() {
  NCI_SHOPS.forEach((def, k) => {
    const [id, name, , kind] = def, W = kind === 'hotel' || kind === 'club' ? 22 : 18, D = kind === 'hotel' || kind === 'club' ? 18 : 14, H = kind === 'hotel' ? 6 : 4.8, wallC = NCI_PAST[k % NCI_PAST.length], neon = NCI_NEON[k % NCI_NEON.length];
    const floor = kind === 'club' ? mat('#120a1c', { roughness: .4 }) : mat(['#f4efe6', '#e8d9c4', '#d8e3ea', '#2a2230'][k % 4], { roughness: .5 });
    const r = room(id, 28 + k, W, D, H, floor, new THREE.MeshStandardMaterial({ color: kind === 'club' ? '#2a1640' : wallC, side: THREE.BackSide, roughness: .9 }), kind === 'club' ? [[0, 4.5, 0, '#ff3d8b', 40], [-7, 4.5, -4, '#19e3ff', 30], [7, 4.5, -4, '#b66bff', 30]] : [[0, H - .4, 1, '#fff4e6', 22], [-W / 4, H - .4, -3, '#fff', 10], [W / 4, H - .4, -3, neon, 6]]); r.soft = kind === 'club' ? .12 : .24; if (kind === 'club') r.dark = true;
    const neonM = new THREE.MeshStandardMaterial({ color: neon, emissive: neon, emissiveIntensity: 1.6 }); box(W - .2, .12, .12, neonM, 0, H - .3, -D / 2 + .1, r.g);
    { const sg = new THREE.Mesh(new THREE.PlaneGeometry(6, 1.3), new THREE.MeshBasicMaterial({ map: signTex(name, 'Neon City Iron', '#140a1e', neon, true), toneMapped: false })); sg.position.set(0, H - 1.3, -D / 2 + .06); r.g.add(sg); }
    const counter = (x, z, w = 6) => { r.cpos = [x, z]; rb(r, w, 1.1, 1, mat('#1b1b22', { roughness: .4 }), x, .55, z); box(w + .1, .06, 1.1, mat(neon, { roughness: .3 }), x, 1.12, z, r.g); npcAt(r, x, z - 1.2, 0, 'idle', neon); };
    const shelves = (z, cols) => { rb(r, W - 4, 2.6, .6, mat('#e9e4da'), 0, 1.3, z); const im = new THREE.InstancedMesh(new THREE.BoxGeometry(.35, .45, .3), new THREE.MeshStandardMaterial({ roughness: .5 }), 60), m4 = new THREE.Matrix4(), c = new THREE.Color(); for (let i = 0; i < 60; i++) { im.setMatrixAt(i, m4.makeTranslation(-W / 2 + 2.6 + (i % 20) * ((W - 5.2) / 19), .7 + Math.floor(i / 20) * .8, z + .32)); im.setColorAt(i, c.set(cols[i % cols.length])); } im.instanceMatrix.needsUpdate = true; r.g.add(im); };
    const tables = (pts) => pts.forEach(([x, z]) => { cyl(.6, .6, .06, mat('#fbf8f2'), x, .78, z, r.g, 16); cyl(.07, .07, .78, mat('#999'), x, .39, z, r.g, 8); for (const s of [-1, 1]) { box(.45, .06, .45, mat(neon), x + s * 1.05, .46, z, r.g); const wp = at(r, x + s * 1.05, z); addSeat(id, wp.x, wp.z, s > 0 ? -Math.PI / 2 : Math.PI / 2, 'sit', 'Hinsetzen', .03); } addBoxC(id, r.base.x + x, r.base.z + z, .6, .6); });
    const chairs = (xs, z) => xs.forEach(x => { box(.7, .1, .7, mat('#222'), x, .55, z, r.g); box(.7, .8, .1, mat('#222'), x, 1, z - .35, r.g); cyl(.08, .08, .5, mat('#aaa'), x, .25, z, r.g, 8); box(1.2, 1.6, .05, new THREE.MeshStandardMaterial({ color: '#cfe3f0', metalness: .9, roughness: .05 }), x, 1.8, -D / 2 + .1, r.g); const wp = at(r, x, z); addSeat(id, wp.x, wp.z, 0, 'sit', 'Platz nehmen', .1); });
    const cases = (pts, item) => pts.forEach(([x, z]) => { rb(r, 2.2, 1, 1, mat('#2b2b33'), x, .5, z); box(2.2, .6, 1, new THREE.MeshStandardMaterial({ color: '#cfefff', transparent: true, opacity: .25, roughness: .05 }), x, 1.3, z, r.g); for (let q = -1; q <= 1; q++) { if (item === 'gold') { const t = new THREE.Mesh(new THREE.TorusGeometry(.12, .035, 8, 16), mat('#f1c84b', { metalness: 1, roughness: .2 })); t.position.set(x + q * .6, 1.15, z); t.rotation.x = Math.PI / 2; r.g.add(t); } else box(.45, .3, .05, new THREE.MeshStandardMaterial({ color: '#111', emissive: ['#19e3ff', '#ff3d8b', '#7dffb0'][q + 1], emissiveIntensity: .7 }), x + q * .65, 1.2, z, r.g); } });
    const C = ['#ff3d8b', '#19e3ff', '#ffd23f', '#7dffb0', '#b66bff', '#ff7a45', '#ffffff'];
    if (kind === 'eis') { counter(-3, -3.5); tables([[3, 0], [5.5, 3], [-4, 3]]); for (let q = 0; q < 8; q++) box(.5, .2, .4, mat(['#fff1c1', '#ffb3c6', '#c1f0d8', '#8b5a3c', '#ffe066', '#cdb4db', '#ff9f68', '#a0e7e5'][q]), -5.6 + q * .75, 1.2, -3.5, r.g); }
    else if (kind === 'surf') { counter(-4, -3); for (let q = 0; q < 6; q++) { const sb = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 8), mat(C[q % C.length], { roughness: .4 })); sb.scale.set(.32, 1.6, .06); sb.position.set(-1 + q * 1.3, 1.9, -D / 2 + .3); r.g.add(sb); } shelves(D / 2 - 3, C); }
    else if (kind === 'records') { counter(5, -3.5, 4); for (let q = 0; q < 4; q++) { rb(r, 2.4, .9, 1, mat('#5a3d2b'), -6 + q * 3, .45, 1); for (let v = 0; v < 6; v++) box(.05, .5, .5, mat(C[(q + v) % C.length]), -6.8 + q * 3 + v * .3, 1.1, 1, r.g); } cyl(.35, .35, .05, mat('#111'), 5, 1.17, -3.5, r.g, 20); }
    else if (kind === 'pizza') { counter(-3, -3.5); tables([[3, 0], [5.5, 3.5], [-4, 2.5], [0, 4]]); const ov = cyl(1.4, 1.6, 2.2, mat('#b5643c', { roughness: 1 }), 6, 1.1, -5.6, r.g, 16); box(1, .7, .1, new THREE.MeshStandardMaterial({ color: '#ff7a1a', emissive: '#ff5a00', emissiveIntensity: 1.5 }), 6, .9, -4.2, r.g); }
    else if (kind === 'hotel') { counter(-5, -4, 7); for (const x of [3, 7]) { box(3, .45, 1.1, mat('#5a2a4a'), x, .3, 3, r.g); box(3, .7, .25, mat('#5a2a4a'), x, .75, 3.5, r.g); const wp = at(r, x, 3); addSeat(id, wp.x, wp.z, Math.PI, 'lounge', 'Aufs Sofa', .05); } for (const x of [-9, 9]) box(.1, 3.2, 2.2, mat('#c9b48a', { metalness: .8, roughness: .3 }), x, 1.6, -6, r.g); box(2.4, 3.2, .1, mat('#c9b48a', { metalness: .9, roughness: .2 }), 6, 1.6, -D / 2 + .1, r.g); }
    else if (kind === 'club') { counter(7, -6, 5); const tl = new THREE.InstancedMesh(new THREE.BoxGeometry(1.45, .08, 1.45), new THREE.MeshStandardMaterial({ color: '#fff', emissive: '#fff', emissiveIntensity: .22 }), 36), o = new THREE.Object3D(); for (let i = 0; i < 36; i++) { o.position.set(-5 + (i % 6) * 1.6, .04, -3 + Math.floor(i / 6) * 1.6); o.updateMatrix(); tl.setMatrixAt(i, o.matrix); tl.setColorAt(i, new THREE.Color('#ff3d8b')); } r.g.add(tl); nci.club = tl; npcAt(r, -1, -D / 2 + 1.3, 0, 'dance', '#ff3d8b'); rb(r, 4, 1.2, 1.2, mat('#111'), -1, .6, -D / 2 + 2.4); for (let q = 0; q < 4; q++) npcAt(r, -4 + q * 2.4, 1 + (q % 2), Math.PI, 'dance', C[q], .8 + q * .1); }
    else if (kind === 'cafe') { counter(-4, -3.5); tables([[3, -1], [5.5, 2.5], [-4, 2.5], [1, 4]]); box(W - 2, 2, .08, new THREE.MeshBasicMaterial({ color: '#ffb36b' }), 0, 2.3, D / 2 - .1, r.g); }
    else if (kind === 'salon') { counter(5, 3.5, 3); chairs([-5, -2, 1], -4.5); }
    else if (kind === 'juwel') { counter(0, -4.5, 5); cases([[-5, 0], [0, 1], [5, 0]], 'gold'); }
    else if (kind === 'elektro') { counter(5, -4.5, 4); cases([[-5, 0], [0, 1.5]], 'tv'); for (let q = 0; q < 4; q++) box(2.4, 1.4, .08, new THREE.MeshStandardMaterial({ color: '#111', emissive: C[q], emissiveIntensity: .35 }), -6 + q * 3.2, 2.2, -D / 2 + .12, r.g); }
    else if (kind === 'tattoo') { counter(5, 3.5, 3); chairs([-4, -1], -4.5); for (let q = 0; q < 6; q++) box(.9, 1.2, .03, mat(C[q]), -6.5 + q * 1.6, 2.6, D / 2 - .1, r.g); }
    else { counter(-3, -3.5); for (let q = 0; q < 3; q++) { rb(r, 1.6, 2.4, .8, mat('#ddd'), 3 + q * 1.8, 1.2, -D / 2 + .6); box(1.4, 2, .05, new THREE.MeshStandardMaterial({ color: '#bfe8ff', emissive: '#7fd8ff', emissiveIntensity: .5, transparent: true, opacity: .7 }), 3 + q * 1.8, 1.3, -D / 2 + 1.02, r.g); } shelves(D / 2 - 3, C); }
    interacts.push({ loc: id, pos: at(r, r.cpos[0], r.cpos[1] + 1.6), r: 2.8, label: `🛍️ ${name}: Angebot`, fn: () => nciShopMenu(def) });
  });
}
function updateNci(dt) {
  if (player.loc === 'out' && inNci(player.pos.x, player.pos.z, 200)) for (const w of nci.walkers) { const a = w.L[w.i], b = w.L[(w.i + 1) % w.L.length], len = a.distanceTo(b) || 1; w.u += dt * 1.3 / len; if (w.u >= 1) { w.u = 0; w.i = (w.i + 1) % w.L.length; continue; } w.n.root.position.lerpVectors(a, b, w.u); w.n.root.rotation.y = Math.atan2(b.x - a.x, b.z - a.z) + CHAR_ROT; }
  if (player.loc === 'nci_club' && nci.club) { const tt = performance.now() / 1000, c = new THREE.Color(); for (let i = 0; i < 36; i++) { const a = i % 6, b = Math.floor(i / 6); nci.club.setColorAt(i, c.set(NCI_NEON[(a + b + Math.floor(tt * 2.07)) % NCI_NEON.length]).multiplyScalar(.18 + beatPulse * .4)); } nci.club.instanceColor.needsUpdate = true; }
}

// ---------------------------------------------------------------- FLY GEAR: flying car "Iron Sky 3000" (IRON MOTORS), hoverboard (PALMEN SURF), jet sneakers (IRON STYLE)
const GEAR = (() => { try { const g = JSON.parse(localStorage.getItem('inc-gear') || '{}'); return { board: !!g.board, shoes: !!g.shoes }; } catch (e) { return { board: false, shoes: false }; } })();
const saveGear = () => { try { localStorage.setItem('inc-gear', JSON.stringify(GEAR)); } catch (e) { } };
const hasBoard = () => GEAR.board || net.admin, hasShoes = () => GEAR.shoes || net.admin;
function makeSkyCar(color) {
  const g = makeKart(color), glow = new THREE.MeshStandardMaterial({ color: '#19e3ff', emissive: '#19e3ff', emissiveIntensity: 2.2 }), dark = mat('#15171c', { metalness: .7, roughness: .3 });
  for (const [x, z] of [[-1.05, 1.35], [1.05, 1.35], [-1.05, -1.4], [1.05, -1.4]]) { const pod = cyl(.42, .5, .28, dark, x, .32, z, g, 16); const ring = cyl(.36, .36, .06, glow, x, .17, z, g, 16); ring.userData.hover = true; }
  for (const s of [-1, 1]) { const w = box(1.1, .06, .7, dark, s * 1.35, .62, -1.3, g); w.rotation.z = s * -.18; box(.9, .05, .08, glow, s * 1.5, .64, -1.62, g); }
  box(1.6, .05, 3.6, new THREE.MeshBasicMaterial({ color: '#19e3ff', transparent: true, opacity: .25, blending: THREE.AdditiveBlending, depthWrite: false }), 0, .08, 0, g);
  return g;
}
function toggleCarFly() {
  const c = cars[playerCarIdx]; if (player.mode !== 'car' || c.kind !== 'sky') return;
  if (c.flyOn) { if (waterAt(c.pos.x, c.pos.z)) return toast('🌊 Über Wasser nicht landen – flieg erst über Land!', '#19e3ff'); c.flyOn = false; toast('🛬 Landeanflug …', '#19e3ff'); }
  else { c.flyOn = true; c.vy = 0; toast('✈️ Flugmodus! Leertaste = hoch, Q = runter, W = Gas. G = landen', '#19e3ff'); }
}
function flyCarStep(c, dt, input, gy) { // vertical motion of the sky car; returns true while airborne
  const wheelsVis = !(c.flyOn || c.y > gy + .4); for (const n in c.wheels) c.wheels[n].visible = wheelsVis;
  if (c.flyOn) { const want = ((input.rise ? 1 : 0) - (input.sink ? 1 : 0)) * 14; c.vy = damp(c.vy || 0, want, 3, dt); c.y = clamp(c.y + c.vy * dt + Math.sin(performance.now() / 400) * .004, gy + .6, 160); return true; }
  if (c.y > gy + .05) { c.vy = (c.vy || 0) - 14 * dt; c.y += c.vy * dt; if (c.y <= gy) { c.y = gy; if (c === cars[playerCarIdx] && c.vy < -6) { shake = .3; thud(-c.vy); toast('🛬 Gelandet!', '#19e3ff'); } c.vy = 0; } return true; }
  c.vy = 0; return false;
}
// hoverboard: B toggles, fast, floats over ground and water
const board = { mesh: null, on: false };
function boardMesh() { const g = new THREE.Group(); const deck = new THREE.Mesh(new THREE.CapsuleGeometry(.28, 1.1, 4, 12), physMat({ color: '#1a1030', metalness: .5, roughness: .25, clearcoat: 1 })); deck.rotation.x = Math.PI / 2; deck.scale.set(1, 1, .18); g.add(deck);
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(.7, 1.7), new THREE.MeshBasicMaterial({ color: '#ff3d8b', transparent: true, opacity: .55, blending: THREE.AdditiveBlending, depthWrite: false })); glow.rotation.x = -Math.PI / 2; glow.position.y = -.08; g.add(glow); g.userData.glow = glow;
  for (const z of [-.45, .45]) { const r = new THREE.Mesh(new THREE.TorusGeometry(.16, .03, 6, 16), new THREE.MeshBasicMaterial({ color: '#19e3ff', toneMapped: false })); r.rotation.x = Math.PI / 2; r.position.set(0, -.06, z); g.add(r); } scene.add(g); g.visible = false; return g; }
function toggleBoard() {
  if (!hasBoard()) return toast('🛹 Ein Hoverboard gibt es bei PALMEN SURF in Neon City Iron.', '#ff3d8b');
  if (player.mode !== 'foot' || player.loc !== 'out' || net.jailed || player.seat) return toast('Hoverboard geht nur draußen zu Fuß.', '#ff3d8b');
  player.board = !player.board; if (player.board) { player.fly = false; toast('🛹 Hoverboard an! W = Gas, Shift = Turbo, Leertaste = Sprung, B = absteigen', '#ff3d8b'); } else toast('🛹 Abgestiegen.', '#ff3d8b');
}
function updateGear(dt) {
  const me = player; if (me.board && (me.mode !== 'foot' || me.loc !== 'out' || net.jailed)) me.board = false;
  if (!board.mesh) board.mesh = boardMesh(); const b = board.mesh; b.visible = !!me.board;
  if (me.board) { b.position.set(me.pos.x, me.y + .12 + Math.sin(performance.now() / 300) * .03, me.pos.z); b.rotation.y = me.yaw; b.userData.glow.material.opacity = .4 + Math.sin(performance.now() / 120) * .15; }
  // jet sneakers: flames under the feet while flying
  if (!gearFx.fl) { gearFx.fl = [0, 1].map(() => { const m = new THREE.Mesh(new THREE.ConeGeometry(.09, .5, 8), new THREE.MeshBasicMaterial({ color: '#ffb347', transparent: true, opacity: .85, blending: THREE.AdditiveBlending, depthWrite: false })); m.rotation.x = Math.PI; scene.add(m); m.visible = false; return m; }); }
  const jet = me.fly && me.mode === 'foot' && hasShoes() && !net.admin ? true : me.fly && me.mode === 'foot';
  gearFx.fl.forEach((m, i) => { m.visible = jet; if (jet) { const s = i ? 1 : -1; m.position.set(me.pos.x + Math.cos(me.yaw) * .14 * s, me.y + .02, me.pos.z - Math.sin(me.yaw) * .14 * s); m.scale.y = .8 + Math.random() * .6; } });
  // remote hoverboards
  for (const r of net.remotes.values()) { const on = !!r.pres?.s?.bd && r.ch?.root?.visible; if (on && !r.board) r.board = boardMesh(); if (r.board) { r.board.visible = on; if (on) { r.board.position.copy(r.ch.root.position).add(_t.set(0, .12, 0)); r.board.rotation.y = r.ch.root.rotation.y - CHAR_ROT; } } }
  // touch buttons
  if ((gearFx.ui = (gearFx.ui || 0) - dt) <= 0) { gearFx.ui = .5; const pc = cars[playerCarIdx], sky = me.mode === 'car' && pc?.kind === 'sky', flyable = sky || (me.mode === 'foot' && (net.admin || isVip() || hasShoes())), T = id => document.getElementById(id);
    if (T('tFly')) { T('tFly').style.display = flyable ? '' : 'none'; T('tDown').style.display = (sky && pc.flyOn) || me.fly ? '' : 'none'; T('tBoard').style.display = hasBoard() && me.mode === 'foot' ? '' : 'none'; } }
}
const gearFx = { fl: null, ui: 0 };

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
  if (it[1] && !(it[3] === 'card' ? payAny(it[1]) : pay(it[1]))) return;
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
const fadeBusy = () => $('fade').style.opacity === '1';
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
function applyOutdoor() { atmo.force = true; updateAtmosphere(0); }
// ---------------------------------------------------------------- day and night, weather, rain, wet streets
// Time and weather come from the clock, so every player sees the same sky. The Chef can fix them in the panel.
const DAY_LEN = 24 * 60; // one game day = 24 real minutes
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
function gameTod() {
  if (curEvent === 'neon') return .0; if (curEvent === 'gold') return .735;
  const m = net.state.tod; if (m === 'morning') return .3; if (m === 'day') return .5; if (m === 'sunset') return .735; if (m === 'night') return .97;
  return ((Date.now() / 1000 / DAY_LEN) + .3) % 1;
}
function weatherNow() {
  const m = net.state.weather; if (m === 'rain') return 1; if (m === 'clear' || isWinter() || curEvent) return 0;
  const slot = Math.floor(Date.now() / 420000); const h = Math.sin(slot * 127.1 + 311.7) * 43758.5453; return (h - Math.floor(h)) < .3 ? 1 : 0;
}
const NIGHT_BG = new THREE.Color('#050814');
const atmo = { force: true, lastDir: new V3(9, 9, 9), lastOc: -1, wet: 0, rain: 0, clock: '', plT: 0, lampOn: 0 };
const C = h => new THREE.Color(h);
const COL = { noon: C('#fff1de'), low: C('#ff9a4a'), moon: C('#8ea6ff'), hD: C('#dfe9f5'), hN: C('#25305e'), gD: C('#5e5446'), gN: C('#121019'), fogD: C('#c4cfd8'), fogLow: C('#e0a374'), fogN: C('#0c1124'), fogRain: C('#7d8894'), fogNeon: C('#140a2a'), fogWin: C('#e3eaf1') };
const _wo = new THREE.Object3D(), _sd = new V3(), _ld = new V3(), _c1 = new THREE.Color(), _c2 = new THREE.Color();
let wetStreaks, stars, lampPools, rainMesh, rainPos, nearLights = [], headLight;
function buildAtmosphere() {
  // stars
  const sp = new Float32Array(1800 * 3); for (let i = 0; i < 1800; i++) { const v = new V3().randomDirection(); v.y = Math.abs(v.y) * .9 + .05; v.normalize().multiplyScalar(700); sp.set([v.x, v.y, v.z], i * 3); }
  const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(sp, 3));
  stars = new THREE.Points(sg, new THREE.PointsMaterial({ color: '#ffffff', size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0, depthWrite: false, fog: false })); stars.frustumCulled = false; scene.add(stars);
  // warm pools of light under the street lamps (cheap fake light, additive)
  const pc = document.createElement('canvas'); pc.width = pc.height = 128; const g = pc.getContext('2d'); const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64); gr.addColorStop(0, 'rgba(255,214,150,1)'); gr.addColorStop(.35, 'rgba(255,190,120,.45)'); gr.addColorStop(1, 'rgba(255,170,90,0)'); g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  const pt = new THREE.CanvasTexture(pc); pt.colorSpace = THREE.SRGBColorSpace;
  lampPools = new THREE.InstancedMesh(new THREE.PlaneGeometry(13, 13), new THREE.MeshBasicMaterial({ map: pt, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, fog: true }), lampHeads.length);
  const o = new THREE.Object3D(); lampHeads.forEach(([x, z], k) => { o.position.set(x, .17, z); o.rotation.set(-Math.PI / 2, 0, 0); o.updateMatrix(); lampPools.setMatrixAt(k, o.matrix); }); lampPools.visible = false; world.add(lampPools);
  // wet street: long glowing reflections of the lamps that point towards the viewer
  const rc = document.createElement('canvas'); rc.width = 64; rc.height = 256; const r2 = rc.getContext('2d');
  for (let x = 0; x < 64; x++) { const fx = Math.exp(-Math.pow((x - 32) / 13, 2)) * (.65 + Math.random() * .35); const gr2 = r2.createLinearGradient(0, 256, 0, 0); gr2.addColorStop(0, `rgba(255,200,140,${fx})`); gr2.addColorStop(.25, `rgba(255,190,130,${fx * .55})`); gr2.addColorStop(1, 'rgba(255,180,120,0)'); r2.fillStyle = gr2; r2.fillRect(x, 0, 1, 256); }
  const rt2 = new THREE.CanvasTexture(rc); rt2.colorSpace = THREE.SRGBColorSpace;
  const sgeo = new THREE.PlaneGeometry(2.4, 1); sgeo.translate(0, .5, 0);
  wetStreaks = new THREE.InstancedMesh(sgeo, new THREE.MeshBasicMaterial({ map: rt2, color: new THREE.Color(2.6, 2.1, 1.6), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, fog: true }), 48);
  wetStreaks.visible = false; wetStreaks.frustumCulled = false; world.add(wetStreaks);
  // rain: short streaks in a box that travels with the camera
  const n = Q.rain; rainPos = new Float32Array(n * 6); const rg = new THREE.BufferGeometry(); rg.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
  for (let i = 0; i < n; i++) { const x = (Math.random() - .5) * 60, y = Math.random() * 30, z = (Math.random() - .5) * 60; rainPos.set([x, y, z, x + .05, y - .7, z], i * 6); }
  rainMesh = new THREE.LineSegments(rg, new THREE.LineBasicMaterial({ color: '#b8c6d6', transparent: true, opacity: 0, depthWrite: false })); rainMesh.frustumCulled = false; rainMesh.visible = false; scene.add(rainMesh);
  // a few real lights that jump to the street lamps closest to the camera
  for (let i = 0; i < Q.pl; i++) { const l = new THREE.PointLight('#ffc98a', 0, 22, 1.6); l.position.set(0, -50, 0); scene.add(l); nearLights.push(l); outLights.push(l); }
  headLight = new THREE.SpotLight('#fff4e0', 0, 55, .5, .55, 1.4); headLight.position.set(0, -50, 0); scene.add(headLight, headLight.target); headLight.visible = Q.pl > 0; outLights.push(headLight);
}
function updateRain(dt, out) {
  const r = atmo.rain; rainMesh.visible = out && r > .02; if (!rainMesh.visible) { rainSound(0); return; }
  rainMesh.material.opacity = .38 * r; rainMesh.position.set(camera.position.x, camera.position.y - 12, camera.position.z);
  const n = Q.rain * Math.min(1, r * 1.2), fall = 26 * dt;
  for (let i = 0; i < Q.rain; i++) { const k = i * 6; if (i > n) { rainPos[k + 1] = rainPos[k + 4] = -99; continue; } let y = rainPos[k + 1] - fall; if (y < 0) { y += 30; const x = (Math.random() - .5) * 60, z = (Math.random() - .5) * 60; rainPos[k] = x; rainPos[k + 2] = z; rainPos[k + 3] = x + .05; rainPos[k + 5] = z; } rainPos[k + 1] = y; rainPos[k + 4] = y - .7; }
  rainMesh.geometry.attributes.position.needsUpdate = true; rainSound(r);
}
function rainSound(v) {
  const ctx = audio.ctx; if (!ctx || !audio.noise) return;
  if (!audio.rain) { const s = ctx.createBufferSource(); s.buffer = audio.noise; s.loop = true; const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 1400; const g = ctx.createGain(); g.gain.value = 0; s.connect(f).connect(g).connect(audio.master); s.start(); audio.rain = g; }
  audio.rain.gain.value = audio.muted ? 0 : v * .12;
}
function updateAtmosphere(dt) {
  if (!lampPools) return;
  const out = player.loc === 'out', tod = gameTod(), a = (tod - .25) * Math.PI * 2;
  const dir = _sd.set(Math.cos(a), Math.sin(a) * .92, -.38).normalize();
  const day = smooth(-.1, .12, dir.y), nightK = 1 - smooth(-.12, .06, dir.y), low = Math.exp(-Math.pow(Math.max(0, dir.y) / .22, 2)) * day;
  const lampOn = 1 - smooth(-.02, .16, dir.y); atmo.lampOn = lampOn;
  const wantRain = weatherNow(); atmo.rain = damp(atmo.rain, wantRain, .5, dt || 1); atmo.wet = clamp(atmo.wet + (wantRain ? dt / 25 : -dt / 90), 0, 1);
  const wint = isWinter(), overcast = Math.max(atmo.rain * .85, wint ? .55 : 0), neonEv = curEvent === 'neon', gold = curEvent === 'gold';
  const mins = Math.floor(tod * 1440) % 1440, ct = (wantRain ? '🌧 ' : nightK > .5 ? '🌙 ' : '☀️ ') + `${String(mins / 60 | 0).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
  if (ct !== atmo.clock) { atmo.clock = ct; $('clock').textContent = ct; }
  updateRain(dt, out);
  if (!out) return;
  const U = sky.material.uniforms; U.sunPosition.value.copy(dir); U.turbidity.value = lerp(gold ? 10 : 4.5, 18, overcast); U.rayleigh.value = lerp(1.4 + low * 1.8, .4, overcast); U.mieCoefficient.value = lerp(.005, .04, overcast); U.mieDirectionalG.value = .82;
  sky.visible = nightK < .97; scene.background = sky.visible ? null : NIGHT_BG;
  if (atmo.force || atmo.lastDir.distanceTo(dir) > .03 || Math.abs(atmo.lastOc - overcast) > .08) { atmo.force = false; atmo.lastDir.copy(dir); atmo.lastOc = overcast; const E = envSky.material.uniforms; for (const k of ['sunPosition']) E[k].value.copy(U[k].value); for (const k of ['turbidity', 'rayleigh', 'mieCoefficient', 'mieDirectionalG']) E[k].value = U[k].value; bakeEnv(); }
  const moon = dir.y < -.02; _ld.copy(dir); if (moon) _ld.set(-dir.x, -dir.y + .25, dir.z).normalize(); else _ld.y = Math.max(_ld.y, .08); SUN_OFF.copy(_ld).normalize().multiplyScalar(180);
  sun.intensity = moon ? .5 * nightK : SUN_I * smooth(-.02, .2, dir.y) * (1 - overcast * .72);
  sun.color.copy(moon ? COL.moon : _c1.copy(COL.noon).lerp(COL.low, low));
  hemi.color.copy(_c1.copy(COL.hN).lerp(COL.hD, day)); hemi.groundColor.copy(_c2.copy(COL.gN).lerp(COL.gD, day)); hemi.intensity = .16 + .42 * day + overcast * .2 * day;
  scene.environmentIntensity = (.1 + .85 * day) * (neonEv ? .4 : 1);
  _c1.copy(COL.fogD).lerp(COL.fogLow, low * .8).lerp(COL.fogRain, overcast * (wint ? 0 : 1)).lerp(COL.fogN, nightK); if (wint) _c1.lerp(COL.fogWin, .7 * day); if (neonEv) _c1.copy(COL.fogNeon);
  outFog.color.copy(_c1); outFog.near = lerp(150, 40, overcast); outFog.far = lerp(480, 280, overcast);
  renderer.toneMappingExposure = lerp(.62, neonEv ? .75 : .8, nightK);
  if (FACADES) for (const m of FACADES) { m.emissive.set(lampOn > .01 ? '#ffffff' : '#000000'); m.emissiveIntensity = 1.15 * lampOn; }
  LAMP_MAT.emissiveIntensity = .6 + 6 * lampOn; neonMesh.visible = lampOn > .3 || neonEv;
  lampPools.visible = lampOn > .02; lampPools.material.opacity = lampOn * (.42 + atmo.wet * .35);
  stars.visible = nightK > .05; stars.material.opacity = nightK * (1 - overcast) * .9; stars.position.copy(camera.position);
  if (bloom) { bloom.strength = .18 + .42 * lampOn + atmo.wet * .08; bloom.threshold = lerp(.92, .78, lampOn); bloom.radius = .45; }
  if (grade) { const gU = grade.uniforms; gU.uTint.value.set(lerp(1, 1.07, low) * lerp(1, .9, nightK), 1, lerp(1, .93, low) * lerp(1, 1.1, nightK)); gU.uSat.value = 1.1 - .22 * overcast; gU.uCon.value = 1.06 + .04 * nightK; gU.uVig.value = .3 + .15 * nightK; }
  for (const m of wetMats) { const b = m.userData.base ||= { c: m.color.clone(), r: m.roughness }; m.roughness = lerp(b.r, .2, atmo.wet); m.color.copy(b.c).multiplyScalar(1 - .32 * atmo.wet); m.envMapIntensity = 1 + 2.2 * atmo.wet; }
  // nearest street lamps get a real light; the player's car gets headlights at night
  atmo.plT -= dt || 1; if (atmo.plT <= 0) { atmo.plT = .4; const cx = camera.position.x, cz = camera.position.z;
    atmo.near = lampHeads.map(p => [p, (p[0] - cx) ** 2 + (p[1] - cz) ** 2]).sort((x, y) => x[1] - y[1]).slice(0, 48).map(x => x[0]);
    nearLights.forEach((l, i) => { const p = atmo.near[i]; if (p) l.position.set(p[0], 6.1, p[1]); }); }
  atmo.plT -= dt || 1; if (atmo.plT <= 0) { atmo.plT = .4; const cx = camera.position.x, cz = camera.position.z;
    atmo.near = lampHeads.map(p => [p, (p[0] - cx) ** 2 + (p[1] - cz) ** 2]).sort((x, y) => x[1] - y[1]).slice(0, 48).map(x => x[0]);
    nearLights.forEach((l, i) => { const p = atmo.near[i]; if (p) l.position.set(p[0], 6.1, p[1]); }); }
  const ws = atmo.wet * lampOn; wetStreaks.visible = ws > .03;
  if (wetStreaks.visible) { wetStreaks.material.opacity = ws * .9; const cx = camera.position.x, cz = camera.position.z, o = _wo; let k = 0;
    for (const p of atmo.near || []) { const dx = cx - p[0], dz = cz - p[1], d2 = dx * dx + dz * dz; if (d2 > 9000 || k >= 48) continue; const d = Math.sqrt(d2) || 1;
      o.position.set(p[0], .19, p[1]); o.rotation.set(-Math.PI / 2, Math.atan2(-dx / d, -dz / d), 0, 'YXZ'); o.scale.set(1, Math.min(d * .85, 16), 1); o.updateMatrix(); wetStreaks.setMatrixAt(k++, o.matrix); }
    wetStreaks.count = k; wetStreaks.instanceMatrix.needsUpdate = true; }
  for (const l of nearLights) l.intensity = 38 * lampOn * (lampPools.visible && !lampBroken(l.position) ? 1 : 0);
  const pc = cars[playerCarIdx];
  if (pc && player.mode === 'car' && lampOn > .15) { const f = new V3(Math.sin(pc.heading), 0, Math.cos(pc.heading)); headLight.position.set(pc.pos.x + f.x * 2.2, (pc.y || 0) + .9, pc.pos.z + f.z * 2.2); headLight.target.position.set(pc.pos.x + f.x * 20, 0, pc.pos.z + f.z * 20); headLight.intensity = 260 * lampOn; }
  else headLight.intensity = 0;
  music.outside = neonEv;
}
const lampBroken = () => false;
function applyLocation(id) {
  player.loc = id; AREA.cache = new WeakMap();
  lightsFor(id !== 'out');
  if (id === 'out') { iLights.forEach(l => l.intensity = 0); music.on = false; scene.fog = outFog; applyOutdoor(); return; }
  const r = rooms[id];
  if (shopDoors[id]) player.outsidePos = { pos: shopDoors[id].pos.clone(), yaw: Math.atan2(shopDoors[id].n.x, shopDoors[id].n.z) };
  r.lights.forEach(([x, y, z, col, int], k) => { iLights[k].position.copy(r.base).add(new V3(x, y, z)); iLights[k].color.set(col); iLights[k].intensity = int; });
  const dark = !!r.dark, soft = r.soft || 1; hemi.intensity = (dark ? .1 : .5) * soft; sun.intensity = (dark ? 0 : 1.2) * soft; scene.environmentIntensity = (dark ? .15 : .6) * (soft < 1 ? .7 : 1);
  music.on = id === 'disco' || id === 'jail' || id === 'nci_club'; sky.visible = false; renderer.toneMappingExposure = .62; stars.visible = false; for (const l of nearLights) l.intensity = 0; headLight.intensity = 0; if (bloom) { bloom.strength = dark || id === 'disco' ? .7 : .25; bloom.threshold = .7; } if (grade) { grade.uniforms.uTint.value.set(1, 1, 1); grade.uniforms.uSat.value = 1.08; grade.uniforms.uVig.value = .35; }
  scene.background = new THREE.Color(dark ? '#05030a' : '#1c1a22'); scene.fog = r.fog || null;
}
function enterShop(id) {
  const r = rooms[id]; if (!r || net.jailed) return;
  if (SHOP_HOURS[id] && !isOpenH(SHOP_HOURS[id]) && !net.admin) return toast(`🔒 Geschlossen. Öffnungszeiten: ${hoursTxt(SHOP_HOURS[id])} Uhr.`, '#ffb347');
  fade(() => {
    applyLocation(id); player.pos.copy(r.spawn); player.yaw = Math.PI; camYaw = player.yaw;
    toast(({ gym: 'Willkommen im Power Gym', disco: 'Willkommen im Neon Club', kiosk: 'Kiosk 24 – immer offen', bank: 'Stadtbank – Guten Tag!', tanke: 'TANKE-Shop', villa: 'Willkommen in der Chefvilla, Chef!', vip: '⭐ Willkommen in der VIP-Lounge, 42. Etage', own: '🏝️ Willkommen zu Hause in der Iron Villa!', burger: '🍔 Willkommen bei Neon Burger!', doener: '🥙 Iron Döner – mit alles?', gold: '🍽️ Willkommen in der Neon Goldenen Mahlzeit. Bitte nehmen Sie Platz.', bar1: '🍺 Hafenbar', bar2: '🍸 Skyline Bar', bar3: '🥂 Neon Lounge', sauna1: '♨️ Finnische Sauna – 90 °C', sauna2: '♨️ Bio-Sauna – 60 °C', steam: '💨 Dampfbad' })[id] || SHOP_WELCOME[id] || '');
  });
}
function exitShop() {
  if (net.jailed) return toast(`Du sitzt im Bannraum. ${jailLeftTxt()}`, '#ff3d8b');
  fade(() => { applyLocation('out'); player.pos.copy(player.outsidePos.pos); player.yaw = player.outsidePos.yaw; camYaw = player.yaw; });
}
function toggleCar() {
  const me = player; if (net.jailed || frozenMe() || ride || mini) return;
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
    if (cars[best].pickup && !net.admin) return toast('Der Riesen-Pickup ist nur für den Chef und Admins.', '#ffb347');
    playerCarIdx = best; me.mode = 'car'; me.ch.root.visible = false; camYaw = cars[best].heading;
  }
}
function inCar(p) { return allCars().some(c => c.pos.distanceTo(p) < 2.2); }

// ---------------------------------------------------------------- multiplayer & admin
let MY_UID = ''; try { MY_UID = localStorage.getItem('inc-uid') || ''; if (!MY_UID) { MY_UID = Math.random().toString(36).slice(2, 12); localStorage.setItem('inc-uid', MY_UID); } } catch (e) { MY_UID = Math.random().toString(36).slice(2, 12); }
let savedVip = []; try { savedVip = JSON.parse(localStorage.getItem('inc-vip') || '[]').filter(x => typeof x === 'string'); } catch (e) { }
const vipKeyOf = r => r?.pres?.s?.u ? 'u:' + String(r.pres.s.u).slice(0, 16) : (r.by || r.peer);
const MAX_PLAYERS = +window.MAX_PLAYERS_TEST || 24;
const net = { room: null, user: null, admin: false, myId: null, myPeer: null, remotes: new Map(), names: {}, state: { frozen: false, jail: [], kick: [], event: null, es: 1, skin: null, vip: [], jt: {}, cops: [] }, jailed: false, kicked: false, sendT: 0, online: 1 };
const frozenMe = () => net.state.frozen && !net.admin;
let ownSkin = 'normal'; try { const v = localStorage.getItem('inc-skin'); if (SKINS[v]) ownSkin = v; } catch (e) { }
const mySkin = () => { const k = (net.admin ? ownSkin : net.state.skin) || ownSkin; return hasSkin(k) || (k === net.state.skin && !net.admin) ? k : 'normal'; };
function rebuildPlayer() { const old = player.ch, vis = old.root.visible; scene.remove(old.root); player.ch = makeCharacter(null, Math.random, myGender, !!SKINS[mySkin()]?.suit); player.ch.player = true; player.ch.root.visible = vis; player.ch.play('idle'); player.ch.setLook(mySkin(), frozenMe()); player.ch.setScarf(myScarf && hasScarf()); setAccOn(player.ch, accStr()); }
const SKIN_PRICE = { normal: 0, sportler: 50, polizei: 100, anzug: 150, astronaut: 250, neon: 400, gold: 1000, street: 80, sommer: 120, leder: 300, trainer: 150, miami: 450, rapper: 600, camo: 200 };
let owned = ['normal']; try { const v = JSON.parse(localStorage.getItem('inc-owned') || '[]'); if (Array.isArray(v)) owned = [...new Set(['normal', ...v.filter(k => SKINS[k] || k === 'scarf' || /^acc_[gckh]$/.test(k))])]; } catch (e) { }
const isChef = () => net.admin && !net.coAdmin;
const hasSkin = k => SKINS[k]?.chef ? isChef() : (net.admin || owned.includes(k) || !SKIN_PRICE[k] || (k === 'polizei' && isCopMe()));
let myScarf = false; try { myScarf = localStorage.getItem('inc-scarf') === '1'; } catch (e) { }
const hasScarf = () => net.admin || owned.includes('scarf');
// male or female figure: chosen on the start screen or in the skin menu (K); other players see it too
let myGender = 'm'; try { myGender = localStorage.getItem('inc-gender') === 'f' ? 'f' : 'm'; } catch (e) { }
function setGender(g) {
  myGender = g === 'f' ? 'f' : 'm'; try { localStorage.setItem('inc-gender', myGender); } catch (e) { }
  document.querySelectorAll('.gsel button').forEach(b => b.classList.toggle('on', b.dataset.g === myGender));
  if (!player.ch) return; rebuildPlayer();
  if (started) toast(myGender === 'f' ? 'Du spielst jetzt eine Frau' : 'Du spielst jetzt einen Mann', '#19e3c6');
}
document.querySelectorAll('.gsel button').forEach(b => { b.onclick = () => setGender(b.dataset.g); b.classList.toggle('on', b.dataset.g === myGender); });
function skinMenu() {
  if (net.state.skin && !net.admin) return toast(`Der Chef hat „${SKIN_NAMES[net.state.skin]}“ für alle festgelegt.`);
  openMenu('Skins', net.admin ? 'Als Chef hast du alle Skins gratis.' : 'Gekaufte Skins gehören dir. Alle Mitspieler sehen sie.', Object.keys(SKINS).filter(k => !SKINS[k].chef || isChef()).map(k => {
    const have = hasSkin(k);
    return [SKIN_NAMES[k] + (k === ownSkin ? ' (aktiv)' : have ? '' : ' kaufen'), have ? 0 : SKIN_PRICE[k], () => {
      if (!have) { owned.push(k); try { localStorage.setItem('inc-owned', JSON.stringify(owned)); } catch (e) { } toast(`Skin „${SKIN_NAMES[k]}“ gekauft!`, '#7dffb0'); }
      ownSkin = k; try { localStorage.setItem('inc-skin', k); } catch (e) { } toast('Skin: ' + SKIN_NAMES[k]); }];
  }).concat([[myScarf && hasScarf() ? '🧣 Schal ablegen' : hasScarf() ? '🧣 Schal anziehen' : '🧣 Schal kaufen', hasScarf() ? 0 : 120, () => { if (!hasScarf()) { owned.push('scarf'); try { localStorage.setItem('inc-owned', JSON.stringify(owned)); } catch (e) { } toast('Schal gekauft!', '#7dffb0'); myScarf = true; } else myScarf = !myScarf; try { localStorage.setItem('inc-scarf', myScarf ? '1' : '0'); } catch (e) { } player.ch.setScarf(myScarf); }], ['Figur: Mann' + (myGender === 'm' ? ' (aktiv)' : ''), 0, () => setGender('m')], ['Figur: Frau' + (myGender === 'f' ? ' (aktiv)' : ''), 0, () => setGender('f')]]));
}
const MY_KEY = 'u:' + MY_UID.slice(0, 16);
const isMe = k => k && (k === net.myId || k === net.myPeer || k === MY_KEY);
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
  room.on('admin.money', m => { const d = m.data; if (!d || !isMe(d.to) || (net.admin && !net.coAdmin)) return; const a = Math.round(clamp(+d.amount || 0, 0, 1e9)); if (a > 0) { stats.cash += a; toast(`Der Chef hat dir ${fmt(a)} geschenkt!`, '#7dffb0'); } });
  room.on('admin.granted', () => { if (net.admin) return; net.admin = true; net.coAdmin = true; updateNetUI(); freezePeds(5); toast('Der Chef hat dir das Admin-Panel gegeben! Öffnen mit P oder oben am Knopf.', '#ffb347'); });
  room.on('admin.npcfreeze', m => { if (!net.admin || net.coAdmin) freezePeds(clamp(+m.data?.s || 5, 1, 10)); });
  room.on('admin.revoked', () => { if (!net.coAdmin) return; net.admin = false; net.coAdmin = false; if (adminOpen) toggleAdmin(); if (player.loc === 'villa') { applyLocation('out'); player.pos.copy(shopDoors.villa.pos); } player.fly = false; player.vy = 0; updateNetUI(); toast('Deine Admin-Rechte wurden entzogen. Mit dem neuen Code kommst du wieder rein.', '#ff6b6b'); codePad(true); });
  room.on('fx', onFx);
  room.on('chat', m => { const d = m.data; if (d && d.id !== net.peer?.id) chatLine(d.n, d.x); });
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
    if (owner) { net.state.vip = [...savedVip]; try { net.state.jt = cleanJT(JSON.parse(localStorage.getItem('inc-jt') || '{}')); net.state.cops = JSON.parse(localStorage.getItem('inc-cops') || '[]').filter(x => typeof x === 'string'); net.state.jail = Object.keys(net.state.jt); } catch (e) { } const room = peerRoom(peer, true, MAIN_ID); wireRoom(room); if (!net.adminTimer) net.adminTimer = setInterval(broadcastState, 3000); toast('Deine Welt läuft. Deine Freunde öffnen einfach denselben Link.', '#ffb347'); }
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
  const L = { dirty: new Map(), chatT: {}, fxT: {}, admins: new Set(), granted: new Set(), authCb: null, isAdmin: false, banned: new Set(), peers: new Map(), on: {}, peerFns: [], connFns: [], ok: false, me: peer.id, conns: new Map(), host: null, mine: {} };
  const P = (id, pres, me) => ({ peer: id, by: null, isMe: !!me, sameTab: !!me, kind: 'viewer', guest: false, presence: pres || {} });
  const snap = () => [P(L.me, L.mine, true), ...[...L.peers].map(([id, pr]) => P(id, pr))];
  const fire = (joined = [], left = []) => { const ps = snap(); L.peerFns.forEach(f => f({ peers: ps, joined, left, updated: [] })); };
  const setOk = ok => { L.ok = ok; L.connFns.forEach(f => f(ok)); };
  const deliver = (topic, data, from) => (L.on[topic] || []).forEach(f => f({ topic, data, peer: from, by: null, isMe: from === L.me, sameTab: from === L.me, kind: 'viewer', guest: false }));
  const bcast = (msg, except) => { for (const [id, c] of L.conns) if (id !== except && c.open) c.send(msg); };
  const okObj = o => o && typeof o === 'object' && !Array.isArray(o);
  if (isHost) {
    peer.on('connection', conn => {
      conn.on('open', () => { if (L.conns.size >= MAX_PLAYERS - 1) { conn.send({ t: 'full', max: MAX_PLAYERS }); setTimeout(() => conn.close(), 600); return; } L.conns.set(conn.peer, conn); L.peers.set(conn.peer, {}); conn.send({ t: 'hello', peers: [[L.me, L.mine], ...[...L.peers].filter(([id]) => id !== conn.peer)] }); bcast({ t: 'join', id: conn.peer }, conn.peer); fire([P(conn.peer)]); });
      conn.on('data', m => { if (okObj(m) && m.t === 'pres' && okObj(m.p) && typeof m.p.nick === 'string' && L.banned.has(m.p.nick)) { conn.send({ t: 'ev', topic: 'admin.state', data: { kick: [conn.peer] }, from: L.me }); setTimeout(() => conn.close(), 800); return; }
        if (okObj(m) && m.t === 'chat' && typeof m.x === 'string') { const now = Date.now(); if (now - (L.chatT[conn.peer] || 0) < 700) return; L.chatT[conn.peer] = now; const pr = L.peers.get(conn.peer) || {}; const bad = isInsult(m.x); const msg = { t: 'chatm', id: conn.peer, n: String(pr.nick || 'Spieler').slice(0, 24), x: bad ? censor(m.x.slice(0, 200)) : m.x.slice(0, 200) }; if (bad) setTimeout(() => insultStrike(conn.peer, pr, (x) => { const sm = { t: 'chatm', id: L.me, n: '🚔 Polizei', x }; bcast(sm); deliver('chat', sm, L.me); }), 50); bcast(msg, conn.peer); deliver('chat', msg, conn.peer); return; }
        if (okObj(m) && m.t === 'fx' && okObj(m.d)) { const now = Date.now(); if (now - (L.fxT[conn.peer] || 0) < 300) return; L.fxT[conn.peer] = now; if (m.d.k === 'dance' && !L.admins.has(conn.peer) && !(net.state.vip || []).includes('u:' + String(L.peers.get(conn.peer)?.s?.u || '').slice(0, 16))) return; const pr = L.peers.get(conn.peer) || {}; const d = { ...m.d, n: String(pr.nick || 'Spieler').slice(0, 24) }; if (JSON.stringify(d).length > 600) return; bcast({ t: 'fxm', d }, conn.peer); deliver('fx', d, conn.peer); return; }
        if (okObj(m) && m.t === 'vipbuy') { const u = L.peers.get(conn.peer)?.s?.u; if (typeof u === 'string' && u) { const key = 'u:' + u.slice(0, 16), v = net.state.vip ||= []; if (!v.includes(key)) { v.push(key); broadcastState(); renderAdmin(); toast(`⭐ ${String(L.peers.get(conn.peer)?.nick || 'Ein Spieler').slice(0, 24)} hat sich VIP gekauft (10.000 €)`, '#ffd23f'); } } return; }
        if (okObj(m) && m.t === 'copjail') { hostCopJail(conn.peer, L.peers.get(conn.peer), m); return; }
        if (okObj(m) && m.t === 'auth') { const jk = 'u:' + String(L.peers.get(conn.peer)?.s?.u || '').slice(0, 16); if (net.state.jail.includes(jk) || net.state.jail.includes(conn.peer)) { conn.send({ t: 'authno' }); return; } const ok = !!net.hostCode && m.code === net.hostCode; if (ok) { L.admins.add(conn.peer); L.granted.delete(conn.peer); } conn.send({ t: ok ? 'authok' : 'authno' }); return; }
        if (okObj(m) && L.admins.has(conn.peer)) {
          if (m.t === 'emit' && typeof m.topic === 'string' && m.topic.startsWith('admin.')) { if (m.topic === 'admin.state' && okObj(m.data)) m.data = { ...m.data, kick: net.state.kick, ownOpen: !!net.state.ownOpen }; // code-admins cannot kick or open the owner island
            bcast({ t: 'ev', topic: m.topic, data: m.data, from: L.me }, conn.peer); deliver(m.topic, m.data, conn.peer); return; }
        }
        if (okObj(m) && m.t === 'pres' && okObj(m.p) && JSON.stringify(m.p).length < 4096) { if (!L.conns.has(conn.peer)) return; L.peers.set(conn.peer, m.p); L.dirty.set(conn.peer, m.p); L.dirtyN = (L.dirtyN || 0) + 1; } });
      const gone = () => { if (!L.conns.delete(conn.peer)) return; L.peers.delete(conn.peer); bcast({ t: 'leave', id: conn.peer }); fire([], [P(conn.peer)]); };
      conn.on('close', gone); conn.on('error', gone);
    });
    setTimeout(() => setOk(true));
    // presence relay in batches (10 per second): one message per player instead of one per update and player
    setInterval(() => { if (!L.dirty.size) return; const all = [...L.dirty]; L.dirty.clear(); for (const [id, c] of L.conns) if (c.open) { const a = all.filter(([pid]) => pid !== id); if (a.length) c.send({ t: 'presb', a }); } fire(); }, 100);
  } else {
    const conn = peer.connect(hostId, { reliable: true }); L.host = conn;
    conn.on('open', () => { setOk(true); conn.send({ t: 'pres', p: L.mine }); });
    conn.on('data', m => {
      if (!okObj(m)) return;
      if (m.t === 'chatm' && typeof m.x === 'string') { deliver('chat', { id: String(m.id), n: String(m.n || 'Spieler').slice(0, 24), x: m.x.slice(0, 200) }, m.id); return; }
      if (m.t === 'fxm' && okObj(m.d)) { deliver('fx', m.d, hostId); return; }
      if (m.t === 'grant') { L.isAdmin = true; deliver('admin.granted', {}, hostId); return; }
      if (m.t === 'revoke' && m.from !== L.me) { L.isAdmin = false; deliver('admin.revoked', {}, hostId); return; }
      if (m.t === 'authok' || m.t === 'authno') { L.isAdmin = m.t === 'authok'; L.authCb?.(L.isAdmin); L.authCb = null; return; }
      if (m.t === 'hello' && Array.isArray(m.peers)) { net.full = false; L.peers.clear(); for (const [id, pr] of m.peers) if (typeof id === 'string') L.peers.set(id, okObj(pr) ? pr : {}); fire(m.peers.map(([id]) => P(id))); }
      else if (m.t === 'join' && typeof m.id === 'string') { L.peers.set(m.id, {}); fire([P(m.id)]); }
      else if (m.t === 'leave') { L.peers.delete(m.id); fire([], [P(m.id)]); }
      else if (m.t === 'pres' && typeof m.id === 'string' && okObj(m.p)) { L.peers.set(m.id, m.p); fire(); }
      else if (m.t === 'presb' && Array.isArray(m.a)) { for (const e of m.a.slice(0, MAX_PLAYERS)) if (Array.isArray(e) && typeof e[0] === 'string' && okObj(e[1])) L.peers.set(e[0], e[1]); fire(); }
      else if (m.t === 'full') { net.full = true; net.status = `Server voll (${+m.max || MAX_PLAYERS}/${+m.max || MAX_PLAYERS} Spieler) – du wirst automatisch verbunden, sobald ein Platz frei ist`; updateNetUI(); toast('🚦 Der Server ist gerade voll. Du spielst solange allein und wirst automatisch verbunden.', '#ffb347'); }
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
    copJail(k, mins, w) { if (isHost) return hostCopJail(null, null, { k, m: mins, w }); if (L.host?.open) L.host.send({ t: 'copjail', k, m: mins, w }); },
    chat(x) { x = String(x).slice(0, 200); if (isHost) bcast({ t: 'chatm', id: L.me, n: String(net.nick || 'Chef').slice(0, 24), x }); else if (L.host?.open) L.host.send({ t: 'chat', x }); else return false; return true; },
    vipBuy() { if (isHost || !L.host?.open) return false; L.host.send({ t: 'vipbuy' }); return true; },
    fx(d) { if (isHost) bcast({ t: 'fxm', d: { ...d, n: String(net.nick || 'Chef').slice(0, 24) } }); else if (L.host?.open) L.host.send({ t: 'fx', d }); },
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
  if (open && (net.jailed || player.loc === 'jail') && !net.admin) { toast('🚫 Im Bannraum kann man keinen PIN oder Code eingeben.', '#ff3d8b'); open = false; }
  codeOpen = open; codeMode = mode; codeBuf = ''; $('cpDots').textContent = '\u00a0';
  $('cpTitle').textContent = mode === 'set' ? 'Admin-Code erstellen' : mode === 'owner' ? 'Chef-Login' : 'Admin-Code';
  $('cpSub').textContent = mode === 'set' ? 'Tippe 4 bis 9 Zahlen für deine Spieler' : mode === 'owner' ? 'Nur für den Ersteller: deine Chef-PIN' : 'Tippe den Code vom Chef (Zahlen 1 bis 9)';
  $('codePad').style.display = open ? 'grid' : 'none';
}
function codeKey(d) { if (codeBuf.length < 12) codeBuf += d; $('cpDots').textContent = (codeMode === 'set' ? codeBuf : '•'.repeat(codeBuf.length)) || '\u00a0'; }
function codeDel() { codeBuf = codeBuf.slice(0, -1); $('cpDots').textContent = (codeMode === 'set' ? codeBuf : '•'.repeat(codeBuf.length)) || '\u00a0'; }
const codeWrong = t => { $('cpSub').textContent = t; codeBuf = ''; $('cpDots').textContent = '\u00a0'; };
async function submitAdminCode(c) {
  if (codeBusy) return; if ((net.jailed || player.loc === 'jail') && !net.admin) return codePad(false);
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
      r = { peer: p.peer, by: p.by, seed: keyOf(p), ch: makeCharacter(null, rng), car, tag: makeTag('…'), name: '', pres: pr, first: true };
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
function ensureRemoteCar(r, color, pk, cm, tu) {
  const kind = pk ? 'pickup' : CAR_SHOP[cm] ? cm : 'sports', t2 = typeof tu === 'string' ? tu.slice(0, 7) : ''; const key = color + kind + t2; if (r.car.key === key) return; r.car.key = key;
  r.car.tune = tuneFromStr(t2); r.car.g.clear(); r.car.model = null; setCarModel(r.car, kind, color || '#888'); addBlob(r.car.g, kind === 'pickup' ? 3.4 : 2.6, kind === 'pickup' ? 7.4 : 5.4, .05); r.car.spin = 0;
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
    const wantSuit = !!SKINS[s2.sk]?.suit;
    if (((s2.gd === 'f' || s2.gd === 'm') && r.gd !== s2.gd) || wantSuit !== !!r.ch.suit) { if (s2.gd === 'f' || s2.gd === 'm') r.gd = s2.gd; const vis = r.ch.root.visible, pos = r.ch.root.position.clone(); scene.remove(r.ch.root); r.ch = makeCharacter(null, hashRng(r.seed || r.peer), r.gd, wantSuit); r.ch.root.position.copy(pos); r.ch.root.visible = vis; if (r.tag) r.ch.root.add(r.tag); }
    r.ch.setLook(SKINS[s2.sk] ? s2.sk : 'normal', !!s2.ice); r.ch.setScarf(!!s2.sc); setAccOn(r.ch, typeof s2.ac === 'string' ? s2.ac.slice(0, 4) : ''); r.ch.play(['idle', 'walk', 'jump', 'dance', 'swim'].includes(s2.a) ? s2.a : 'idle', clamp(+s2.ts || 1, -3, 3)); { const po = Array.isArray(s2.po) ? s2.po : []; r.ch.setPose?.(POSES[po[0]] ? po[0] : null, ACTS[po[1]] ? po[1] : null, HOLD_ITEMS.includes(po[2]) ? po[2] : null); } if (!s2.ice && !r.ch.culled) r.ch.mixer.update(dt); puffCheck(r.ch);
    if (Array.isArray(s2.c)) {
      const [cx, cy, cz, ch2, st] = s2.c.map(Number); ensureRemoteCar(r, typeof s2.col === 'string' && /^#[0-9a-f]{6}$/i.test(s2.col) ? s2.col : '#888', !!s2.pk, s2.cm, s2.tu);
      if ([cx, cz, ch2].every(Number.isFinite)) {
        const car = r.car; const old = car.pos.clone(); car.pos.lerp(_t.set(cx, 0, cz), k); car.heading += angDiff(car.heading, ch2) * k;
        car.g.position.set(car.pos.x, cy || 0, car.pos.z); if (car.kind === 'sky') for (const n in car.wheels) car.wheels[n].visible = !((cy || 0) > 1); car.g.rotation.y = car.heading; car.g.visible = s2.l === 'out';
        car.spin += old.distanceTo(car.pos) / .36 * (Math.cos(car.heading) * (car.pos.z - old.z) + Math.sin(car.heading) * (car.pos.x - old.x) < 0 ? -1 : 1);
        for (const n in car.wheels) { car.wheels[n].rotation.x = car.spin; if (n.includes('front')) car.wheels[n].rotation.y = (+st || 0) * .5; }
      }
    } else r.car.g.visible = false;
  }
  // my own state, about 12 times a second
  net.sendT += dt; if (!net.room || net.kicked || net.sendT < (net.online > 12 ? .16 : net.online > 6 ? .11 : .08)) return; net.sendT = 0;
  const pc = cars[playerCarIdx], me = player; const r2 = v => Math.round(v * 100) / 100;
  const pos = me.mode === 'car' ? pc.pos : me.pos;
  net.room.presence({ s: { p: [r2(pos.x), r2(me.mode === 'car' ? pc.y : me.y), r2(pos.z)], yaw: r2(me.mode === 'car' ? pc.heading : me.yaw), m: me.mode, l: me.loc, a: me.ch.anim, ts: r2(me.ch.ts || 1), c: [r2(pc.pos.x), r2(pc.y), r2(pc.pos.z), r2(pc.heading), r2(pc.steer)], col: pc.color, pk: !!pc.pickup, cm: pc.kind, tu: tuneStr(pc), ac: accStr(), sk: mySkin(), ice: frozenMe(), gd: myGender, sc: myScarf && hasScarf() ? 1 : 0, u: MY_UID, bd: me.board ? 1 : 0, po: me.mode === 'foot' && (me.seat || me.consume) ? [me.seat ? me.seat.pose : '', me.consume ? me.consume.act : '', me.consume ? me.consume.item : ''] : 0 }, nick: net.peerMode ? net.nick : undefined }).then(() => { net.sent = (net.sent || 0) + 1; if (net.presErr) { net.presErr = ''; updateNetUI(); } }).catch(e => { if (net.presErr !== e.code) { net.presErr = e.code || 'Fehler'; updateNetUI(); } });
}
function applyAdminState(d) {
  if (!d || typeof d !== 'object') return;
  const st = { ownOpen: !!d.ownOpen, auto: !!d.auto, event: ['gold', 'neon', 'winter'].includes(d.event) ? d.event : null, es: Number.isFinite(+d.es) ? +d.es : 1, skin: SKINS[d.skin] ? d.skin : null, frozen: !!d.frozen, jail: Array.isArray(d.jail) ? d.jail.filter(x => typeof x === 'string') : [], kick: Array.isArray(d.kick) ? d.kick.filter(x => typeof x === 'string') : [], vip: Array.isArray(d.vip) ? d.vip.filter(x => typeof x === 'string').slice(0, 100) : [], tod: ['morning', 'day', 'sunset', 'night'].includes(d.tod) ? d.tod : null, weather: ['rain', 'clear'].includes(d.weather) ? d.weather : null };
  st.jt = cleanJT(d.jt); st.cops = Array.isArray(d.cops) ? d.cops.filter(x => typeof x === 'string').slice(0, 100) : [];
  const wasVip = isVip(), wasFrozen = net.state.frozen, oldSkin = net.state.skin, wasCop = isCopMe(); net.state = st; if (isCopMe() !== wasCop) toast(isCopMe() ? '👮 Der Chef hat dich zur Polizei gemacht! Handy (N) → Polizei. Du darfst bis 24 Std. Knast geben.' : '👮 Du bist nicht mehr bei der Polizei.', '#5ab8ff'); setEvent(st.event, st.es);
  if (isVip() !== wasVip) { if (isVip()) { if (net.vipPending) { net.vipPending = false; stats.cash -= 10000; toast('⭐ VIP gekauft für 10.000 €! Handy (N) öffnen: Fliegen, VIP-Lounge und Tanzbombe.', '#ffd23f'); } else toast('⭐ Du bist jetzt VIP! Du hast die Tanzbombe: mit R auswählen, mit X werfen.', '#ffd23f'); } else { toast('Dein VIP wurde weggenommen.', '#ff6b6b'); if (!net.admin) { player.fly = false; player.vy = 0; if (player.loc === 'vip') { applyLocation('out'); player.pos.copy(shopDoors.bank.pos); } } } updateThrowHud(); renderPhone(); }
  if (!net.admin && st.skin !== oldSkin) toast(st.skin ? `Der Chef hat allen den Skin „${SKIN_NAMES[st.skin]}“ gegeben` : 'Ihr könnt eure Skins wieder selbst wählen');
  if (!net.admin && st.frozen !== wasFrozen) toast(st.frozen ? 'Der Chef hat alle eingefroren!' : 'Ihr seid wieder aufgetaut.', '#8ecae6');
  if (net.coAdmin && st.kick.some(isMe) && !net.kicked) { kickMe(); return; }
  if (net.admin) { if (adminOpen) renderAdmin(); updateNetUI(); return; }
  const je = myJailEntry(st), j = st.jail.some(isMe) && !(je && je.u && je.u <= Date.now());
  net.jailInfo = j ? (je || { u: 0, w: '', by: 'chef' }) : null; saveLocalJail();
  if (j && !net.jailed) sendToJail(); else if (!j && net.jailed) releaseFromJail();
  if (st.kick.some(isMe) && !net.kicked) kickMe();
  updateNetUI();
}
function broadcastState() { if (net.admin && !net.coAdmin) { expireJail(); try { localStorage.setItem('inc-vip', JSON.stringify(net.state.vip || [])); localStorage.setItem('inc-jt', JSON.stringify(net.state.jt || {})); localStorage.setItem('inc-cops', JSON.stringify(net.state.cops || [])); } catch (e) { } } if (net.room && net.admin) net.room.emit('admin.state', { ...net.state, e: Date.now() }).catch(() => { }); }
function leaveCar() { const me = player; if (me.mode !== 'car') return; const c = cars[playerCarIdx]; if (c.kind === 'sky' && (c.flyOn || c.y > .6)) { if (waterAt(c.pos.x, c.pos.z)) return toast('🌊 Hier kannst du nicht aussteigen – erst über Land landen!', '#19e3ff'); c.flyOn = false; c.y = groundY(c.pos.x, c.pos.z, 'out'); c.vy = 0; for (const n in c.wheels) c.wheels[n].visible = true; } c.vel.set(0, 0, 0); me.mode = 'foot'; me.pos.copy(c.pos).add(new V3(Math.cos(c.heading) * 2.4, 0, -Math.sin(c.heading) * 2.4)); me.yaw = c.heading; me.ch.root.visible = true; }
function sendToJail() {
  net.jailed = true; action = null; closeMenu(); leaveCar(); player.fly = false;
  fade(() => { applyLocation('jail'); player.pos.copy(rooms.jail.spawn); player.y = 0; player.yaw = Math.PI; camYaw = player.yaw; });
  const ji = net.jailInfo; toast(ji?.by === 'polizei' ? `🚔 Die Polizei hat dich festgenommen${ji.w ? ' (' + ji.w + ')' : ''}!` : ji?.by === 'auto' ? `🚔 Automatisch festgenommen: ${ji.w || 'Regelbruch'}!` : 'Der Chef hat dich in den Bannraum gesperrt!', '#ff3d8b');
}
function releaseFromJail() {
  net.jailed = false; net.jailInfo = null; saveLocalJail();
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
  if (!net.admin && !isVip() && !hasShoes()) return; if (player.board) player.board = false; if (net.jailed || frozenMe()) return; if (player.mode === 'car') leaveCar();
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
// money slider: exponential, so a short drag goes from 10 € to a billion
function slideMoney(t) { if (t <= 0) return 0; const v = Math.pow(10, t / 1000 * 9); const p = Math.pow(10, Math.max(0, Math.floor(Math.log10(v)) - 1)); return Math.round(v / p) * p; }
function moneyToSlide(v) { return v <= 1 ? 0 : clamp(Math.log10(v) / 9 * 1000, 0, 1000); }
const doorSpot = id => () => { const d = shopDoors[id]; return d ? ['out', d.pos.clone().addScaledVector(d.n, 5)] : null; };
const TP_SPOTS = { nci: () => ['out', new V3(NCI.x0 + 22, 0, 0)], autohaus: doorSpot('autohaus'), kino: doorSpot('kino'), wache: doorSpot('wache'), city: () => ['out', shopDoors.bank.pos.clone().add(new V3(4, 0, -3))], beach: () => ['out', new V3(SHORE - 8, 0, 30)], island: () => ['out', new V3(VILLA.x - 26, 0, 6)], park: () => ['out', new V3(780, 0, 0)], villa: () => ['villa', rooms.villa.spawn.clone()], spa: () => ['out', new V3(1085, 0, 390)], wald: () => ['out', new V3(804, 0, -250)], stage: () => ['out', new V3(STAGE.x - 20, 0, STAGE.z)], own: () => ownAccess() ? ['out', new V3(OWN.x0 + 10, 0, OWNC.z + 2)] : (toast('🔒 Die Privatinsel ist nur für den Owner.', '#ffb347'), null), vip: () => rooms.vip ? ['vip', rooms.vip.spawn.clone()] : null };
function teleportSpot(k) {
  const t = TP_SPOTS[k]?.(); if (!t || net.jailed) return; const [loc, pos] = t; if (ride || mini) return toast('Erst die Fahrt oder das Spiel beenden.');
  leaveCar(); player.fly = false; action = null; closeMenu();
  fade(() => { if (player.loc === 'out' && loc !== 'out') player.outsidePos = { pos: player.pos.clone(), yaw: player.yaw }; applyLocation(loc); player.pos.copy(pos); player.y = loc === 'out' ? Math.max(0, groundY(pos.x, pos.z, 'out'), nearParkour(pos.x, pos.z) ? platAt(pos.x, pos.z, 999) : 0) : 0; player.vy = 0; camYaw = player.yaw; });
}
document.querySelectorAll('[data-tp]').forEach(b => b.onclick = () => teleportSpot(b.dataset.tp));
// --- phone (all players): teleport + newspaper; VIP section: fly + dance bomb
let phoneOpen = false;
const vipOrAdmin = () => net.admin || isVip();
function togglePhone(force) {
  phoneOpen = force ?? !phoneOpen; $('phone').style.display = phoneOpen ? 'block' : 'none';
  if (phoneOpen) { $('phHome').style.display = ''; $('phPaperView').style.display = 'none'; renderPhone(); }
}
function renderPhone() {
  if (!phoneOpen) return;
  $('phClock').textContent = (atmo.clock || '').replace(/^\S+\s/, '');
  const va = vipOrAdmin();
  $('phVipBox').style.display = va || hasShoes() ? '' : 'none'; $('phDance').style.display = va ? '' : 'none';
  $('phBuyVip').style.display = va ? 'none' : '';
  document.querySelector('[data-ptp="vip"]').style.display = va && rooms.vip ? '' : 'none';
  document.querySelector('[data-ptp="parkour"]').style.display = TP_SPOTS.parkour ? '' : 'none';
  document.querySelector('[data-ptp="own"]').style.display = ownAccess() ? '' : 'none';
  $('phFly').innerHTML = `🕊️<b>${player.fly ? 'Fliegen aus' : 'Fliegen an'}</b>`;
  $('phCopBox').style.display = isCopMe() && !net.jailed ? '' : 'none';
}
$('phArrest').onclick = copArrestMenu; $('phCopSkin').onclick = () => { togglePhone(false); copSkinToggle(); };
function phoneTp(k) {
  if (net.jailed) return toast('Im Bannraum geht das Handy nicht.', '#ff6b6b');
  if (frozenMe()) return toast('Du bist eingefroren.', '#9fd8ff');
  if (k === 'vip' && !vipOrAdmin()) return toast('Nur für VIPs.', '#ffd23f');
  togglePhone(false); teleportSpot(k);
}
document.querySelectorAll('[data-ptp]').forEach(b => b.onclick = () => phoneTp(b.dataset.ptp));
$('phoneBtn').onclick = () => togglePhone(); $('phClose').onclick = () => togglePhone(false);
$('phVipBuy').onclick = () => {
  if (vipOrAdmin()) return renderPhone();
  if (stats.cash < 10000) return toast(`Dir fehlen noch ${fmt(10000 - stats.cash)} Bargeld für VIP. Geld von der Bank abheben?`, '#ff6b6b');
  if (!net.room?.vipBuy?.()) return toast('Der Chef muss online sein, damit du VIP kaufen kannst.', '#ffb347');
  net.vipPending = true; toast('⭐ Kauf wird beim Chef bestätigt …', '#ffd23f'); setTimeout(() => { if (net.vipPending) { net.vipPending = false; toast('Keine Antwort vom Chef. Später nochmal versuchen, es wurde nichts abgebucht.', '#ffb347'); } }, 8000);
};
$('phFly').onclick = () => { toggleFly(); renderPhone(); };
$('phDance').onclick = () => { if (!canDance()) return; const i = THROW.findIndex(t => t.k === 'dance'); if (i >= 0) { throwIdx = i; updateThrowHud(); } togglePhone(false); toast('💣 Tanzbombe bereit: mit X werfen.', '#ffd23f'); };
$('phBack').onclick = () => { $('phHome').style.display = ''; $('phPaperView').style.display = 'none'; };
$('phPaper').onclick = () => { $('phHome').style.display = 'none'; $('phPaperView').style.display = ''; $('paper').innerHTML = paperHtml(); };
const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function paperHtml() {
  const d = new Date(), day = Math.floor(Date.now() / 86400000), rnd = hashRng('paper' + day);
  const pick = a => a[Math.floor(rnd() * a.length)];
  const names = [...net.remotes.values()].map(r => r.name).filter(Boolean);
  const ev = { winter: ['WINTER-WUNDERLAND!', 'Schnee über Neon City: Der Chef hat den Winter bestellt. Autofahrer rutschen, Kinder jubeln.'], gold: ['GOLDRAUSCH IN DER STADT', 'Goldmünzen liegen auf den Straßen. Wer schnell ist, wird reich.'], neon: ['NEON-NACHT!', 'Die ganze Stadt leuchtet. Die Clubs melden Rekordbesuch.'] }[curEvent];
  const rain = weatherNow(), wint = isWinter();
  const wx = wint ? 'Frostig, Schneefall, Glatteisgefahr auf allen Straßen.' : rain ? 'Regen über der Stadt. Die Straßen glänzen im Neonlicht.' : pick(['Klarer Himmel, perfektes Cabrio-Wetter.', 'Sonnig mit leichter Meeresbrise an der Promenade.', 'Trocken und mild. Ideal für den Freizeitpark.']);
  const stories = [
    ['Rekord am Hau-den-Lukas', 'Im Freizeitpark hat ein unbekannter Besucher den Lukas dreimal hintereinander zum Klingeln gebracht. Die Glocke wird geprüft.'],
    ['Geisterbahn: Besucher kommen blass heraus', 'Die Geisterbahn im Freizeitpark gilt als die gruseligste der Region. Taschenlampen werden nicht verliehen.'],
    ['Tankstelle senkt Preise', 'Wer heute volltankt, spart. Der Kiosk daneben verkauft dazu frische Chips.'],
    ['Ampeln: Polizei mahnt zur Vorsicht', 'Immer mehr Fahrer übersehen Rot am Boulevard. Die Fußgänger danken für jedes Bremsen.'],
    ['Disco meldet volle Tanzfläche', 'Der DJ legt bis in die Morgenstunden auf. Die Schlange vor der Tür reicht bis zur Ecke.'],
    ['Fitnessstudio: Neue Hanteln eingetroffen', 'Das Gym hat aufgerüstet. Wer stärker werden will, sollte jetzt trainieren.'],
    ['Brücke zur Insel frisch gestrichen', 'Die Brücke über das Meer erstrahlt in neuem Glanz. Die Villa auf der Insel bleibt für Normalbürger tabu.'],
    ['Bank meldet Zinsen', 'Wer sein Geld auf dem Konto lässt, schläft ruhiger. Bargeld kann man schließlich verlieren.'],
    ['Möwe stiehlt Pommes an der Promenade', 'Zeugen berichten von einem dreisten Überfall aus der Luft. Die Möwe ist weiter flüchtig.'],
    ['Schneeballschlacht auf dem Marktplatz', 'Mit X geworfen, mit Lachen beantwortet: Die Stadt hat ein neues Hobby.']
  ];
  const s1 = stories.splice(Math.floor(rnd() * stories.length), 1)[0], s2 = stories.splice(Math.floor(rnd() * stories.length), 1)[0], s3 = stories.splice(Math.floor(rnd() * stories.length), 1)[0];
  const head = ev || [pick(['CHEF IRON EMPFÄNGT GÄSTE IN DER VILLA', 'NEON CITY BOOMT', 'DIE STADT SCHLÄFT NIE']), 'Neon City wächst weiter. Neue Besucher strömen täglich in die Stadt am Meer.'];
  const ppl = names.length ? `Gerade in der Stadt unterwegs: ${names.slice(0, 8).map(esc).join(', ')}.` : 'Heute ist es ruhig auf den Straßen. Zeit, Freunde einzuladen!';
  return `<div class="pp-mast">Neon Kurier</div><div class="pp-date">${d.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} · 1 €</div>
<h3>${head[0]}</h3><p>${head[1]}</p>
<div class="pp-box"><h4>👥 Wer ist online?</h4><p>${ppl}</p></div>
<div class="pp-box"><h4>${s1[0]}</h4><p>${s1[1]}</p></div>
<div class="pp-box"><h4>${s2[0]}</h4><p>${s2[1]}</p></div>
<div class="pp-box"><h4>${s3[0]}</h4><p>${s3[1]}</p></div>
<div class="pp-box"><h4>🌦️ Wetter</h4><p>${wx}</p></div>`;
}

$('aMySlide').oninput = () => $('aMyVal').textContent = fmt(slideMoney(+$('aMySlide').value));
$('aMySet').onclick = () => { stats.cash = slideMoney(+$('aMySlide').value); updateHUD(); toast(`Kontostand: ${fmt(stats.cash)}`, '#7dffb0'); };
function renderAdmin() {
  if (document.activeElement !== $('aMySlide')) { $('aMySlide').value = moneyToSlide(stats.cash); $('aMyVal').textContent = fmt(slideMoney(+$('aMySlide').value)); }
  document.querySelector('[data-tp="vip"]').style.display = rooms.vip ? '' : 'none';
  const el = $('adminList'); document.querySelector('#admin .ahead h2').textContent = net.admin && !net.coAdmin ? 'Chef-Panel' : 'Admin-Panel';
  $('aFreeze').textContent = net.state.frozen ? 'Alle auftauen' : 'Alle einfrieren';
  $('aFly').textContent = player.fly ? 'Fliegen aus (G)' : 'Fliegen an (G)';
  $('aGold').textContent = net.state.event === 'gold' ? 'Gold-Event beenden' : 'Gold-Event starten';
  $('aNeon').textContent = net.state.event === 'neon' ? 'Neon-Event beenden' : 'Neon-Event starten';
  $('aWinter').textContent = net.state.event === 'winter' ? 'Winter-Event beenden' : 'Winter-Event starten';
  $('aAuto').textContent = net.state.auto ? 'Auto-Events alle 5 Min: AN' : 'Auto-Events alle 5 Min: AUS';
  $('aNpc').textContent = npcAdmin ? 'NPC-Admin wegnehmen' : 'Admin an NPC geben (Test)';
  $('aNpc').style.display = $('aAuto').style.display = net.coAdmin ? 'none' : 'block';
  if (document.activeElement !== $('aSkin')) $('aSkin').value = net.state.skin || ''; if (document.activeElement !== $('aTod')) $('aTod').value = net.state.tod || ''; if (document.activeElement !== $('aWeather')) $('aWeather').value = net.state.weather || '';
  $('aUnkick').style.display = net.state.kick.length && !net.coAdmin ? 'block' : 'none';
  $('aCodeBox').style.display = net.peerMode && !net.coAdmin ? 'grid' : 'none'; $('aLogout').style.display = net.peerMode && !net.coAdmin ? 'block' : 'none';
  $('aCodeTxt').textContent = net.hostCode ? `Admin-Code für Spieler: ${net.hostCode}` : 'Noch kein Admin-Code erstellt';
  $('aCodeDel').style.display = net.hostCode ? 'block' : 'none';
  $('aInvite').style.display = net.peerMode && net.code ? 'grid' : 'none'; if (net.code && $('aLink').value !== inviteLink()) $('aLink').value = inviteLink();
  $('aStatus').textContent = net.peerMode ? (net.remotes.size ? `${net.remotes.size} Mitspieler online` : 'Schick den Einladungslink an deine Freunde.') : !net.room ? 'Mehrspieler nicht verbunden: Mitspieler müssen eingeladen und bei Claude angemeldet sein.' : net.remotes.size ? `${net.remotes.size} Mitspieler online` : 'Noch keine Mitspieler online.';
  const locName = l => ({ out: 'Straße', gym: 'Gym', disco: 'Disco', kiosk: 'Kiosk', bank: 'Bank', tanke: 'Tanke', jail: 'Bannraum' })[l] || '?';
  // rebuild the player rows only when something visible changed, so clicks are never lost
  const sig = [...net.remotes.values()].map(r => [r.by || r.peer, r.name, r.pres.s?.l, r.pres.s?.m, net.state.jail.includes(vipKeyOf(r)) || net.state.jail.includes(r.by || r.peer), (net.state.vip || []).includes(vipKeyOf(r)), (net.state.cops || []).includes(vipKeyOf(r)), Math.round((net.state.jt?.[vipKeyOf(r)]?.u || 0) / 6e4), net.room?.isAdminPeer?.(r.peer)].join('|')).join(';');
  if (sig === adminSig) return; adminSig = sig; el.textContent = '';
  for (const r of net.remotes.values()) {
    const k = r.by || r.peer; const row = document.createElement('div'); row.className = 'arow';
    const nm = document.createElement('div'); nm.className = 'anm'; const b = document.createElement('b'); b.textContent = r.name || 'Spieler'; const sm = document.createElement('small'); sm.textContent = locName(r.pres.s?.l) + (r.pres.s?.m === 'car' ? ' · fährt' : ''); nm.append(b, sm);
    const mk = (t, fn, cls) => { const bt = document.createElement('button'); bt.textContent = t; if (cls) bt.className = cls; bt.onclick = fn; return bt; };
    const mon = document.createElement('div'); mon.className = 'amon'; const sl = document.createElement('input'); sl.type = 'range'; sl.min = 0; sl.max = 1000; sl.value = 400; sl.className = 'aslide'; const mv = document.createElement('b'); const upd = () => mv.textContent = fmt(slideMoney(+sl.value)); sl.oninput = upd; upd();
    mon.append(sl, mv, mk('Geben', () => adminMoney(k, slideMoney(+sl.value))));
    row.append(nm, mon, mk('Zu mir', () => adminTp(k)), mk((net.state.vip || []).includes(vipKeyOf(r)) ? 'VIP weg' : 'VIP geben', () => adminVip(vipKeyOf(r))), ...jailCtl(r, mk), ...(net.coAdmin ? [] : [mk((net.state.cops || []).includes(vipKeyOf(r)) ? 'Polizei weg' : 'Polizei geben', () => adminCop(vipKeyOf(r)))]), ...(net.coAdmin ? [] : [mk('Kicken', () => adminKick(k), 'warn')]), ...(!net.coAdmin && net.room?.grant ? [mk(net.room.isAdminPeer(r.peer) ? 'Admin weg' : 'Admin geben', () => adminGrant(r.peer))] : []));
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
  $('online').textContent = (net.full ? net.status : net.room && net.connected ? `Mehrspieler: ${net.online}/${MAX_PLAYERS} online` + (net.allPeers > net.online ? ` (${net.allPeers} verbunden)` : '') : net.status || 'Einzelspieler') + (net.presErr ? ' · Sendefehler: ' + net.presErr : '') + (net.meName ? ` · Du: ${net.meName}` : '') + (net.admin ? (net.coAdmin ? ' · Admin' : ' · Chef') : isVip() ? ' · VIP' : ''); updateThrowHud();
  $('adminBtn').textContent = net.admin && !net.coAdmin ? 'Chef-Panel (P)' : 'Admin-Panel (P)'; $('adminBtn').style.display = started && !net.kicked ? 'block' : 'none';
  $('frozen').style.display = frozenMe() ? 'block' : 'none';
}
$('adminBtn').onclick = toggleAdmin; $('aClose').onclick = toggleAdmin;
$('aFreeze').onclick = () => { net.state.frozen = !net.state.frozen; broadcastState(); renderAdmin(); toast(net.state.frozen ? 'Alle Spieler eingefroren' : 'Alle Spieler aufgetaut'); };
$('aFly').onclick = toggleFly;
$('aGold').onclick = () => { net.state.event = net.state.event === 'gold' ? null : 'gold'; net.state.es = Date.now() % 100000 + 1; setEvent(net.state.event, net.state.es); broadcastState(); renderAdmin(); };
$('aWinter').onclick = () => { net.state.event = net.state.event === 'winter' ? null : 'winter'; setEvent(net.state.event, net.state.es); broadcastState(); renderAdmin(); };
$('aAuto').onclick = () => { net.state.auto = !net.state.auto; autoT = 0; broadcastState(); renderAdmin(); toast(net.state.auto ? 'Ab jetzt startet alle 5 Minuten automatisch ein Event.' : 'Auto-Events aus.'); };
$('aNpc').onclick = adminNpc;
$('aPickup').onclick = () => { const pk = cars.find(c => c.pickup); if (!pk || player.loc !== 'out') return toast('Erst nach draußen gehen.');
  if (player.mode === 'car' && cars[playerCarIdx] === pk) return toast('Du sitzt schon drin.');
  const me = player.mode === 'car' ? cars[playerCarIdx] : null; const base = me ? me.pos : player.pos, yaw = me ? me.heading : player.yaw;
  pk.pos.set(base.x + Math.cos(yaw) * 5, 0, base.z - Math.sin(yaw) * 5); pk.heading = yaw; pk.vel.set(0, 0, 0); pk.fuel = 60; toast('Dein Riesen-Pickup steht neben dir. Einsteigen mit F.', '#ffb347'); };
$('aNeon').onclick = () => { net.state.event = net.state.event === 'neon' ? null : 'neon'; setEvent(net.state.event, net.state.es); broadcastState(); renderAdmin(); };
$('aSkin').onchange = e => { const v = e.target.value; net.state.skin = SKINS[v] ? v : null; broadcastState(); toast(net.state.skin ? `Alle tragen jetzt „${SKIN_NAMES[v]}“` : 'Jeder wählt seinen Skin wieder selbst'); };
$('aCopy').onclick = () => { navigator.clipboard?.writeText(inviteLink()).then(() => toast('Einladungslink kopiert!'), () => { $('aLink').select(); toast('Link markiert: jetzt kopieren'); }); };
$('aCash').onclick = () => { stats.cash += 1000; updateHUD(); toast('+1.000 € für den Chef', '#7dffb0'); };
$('aJailGo').onclick = () => { if (player.loc === 'jail') return; leaveCar(); player.fly = false; const back = player.loc; fade(() => { if (back === 'out') player.outsidePos = { pos: player.pos.clone(), yaw: player.yaw }; applyLocation('jail'); player.pos.copy(rooms.jail.spawn); player.y = 0; player.yaw = Math.PI; camYaw = player.yaw; }); };
$('aTod').onchange = e => { net.state.tod = e.target.value || null; broadcastState(); atmo.force = true; toast('Tageszeit: ' + e.target.selectedOptions[0].textContent); };
$('aWeather').onchange = e => { net.state.weather = e.target.value || null; broadcastState(); toast('Wetter: ' + e.target.selectedOptions[0].textContent); };
// graphics quality: buttons on the start screen and the ⚙ button in the game (reloads the page)
function markQual() { document.querySelectorAll('.qsel button').forEach(b => b.classList.toggle('on', b.dataset.q === qName)); $('gfxBtn').textContent = '⚙️ ' + Q.name; }
function setQual(q) { if (!QUAL[q] || q === qName) return; try { localStorage.setItem('inc-quality', q); } catch (e) { } if (started) { toast(`Grafik: ${QUAL[q].name}. Lädt neu …`, '#19e3c6'); setTimeout(() => location.reload(), 900); } else location.reload(); }
document.querySelectorAll('.qsel button').forEach(b => b.onclick = () => setQual(b.dataset.q));
$('gfxBtn').onclick = () => { const order = ['low', 'mid', 'ultra']; setQual(order[(order.indexOf(qName) + 1) % 3]); };
markQual();
$('aUnkick').onclick = () => { net.room?.unban?.(); net.state.kick = []; broadcastState(); renderAdmin(); toast('Kick-Liste geleert, alle dürfen wieder rein.'); };

// ---------------------------------------------------------------- text chat & voice chat
let chatOpen = false;
function chatLine(name, text, cls) {
  const d = document.createElement('div'); if (cls) d.className = cls;
  if (name) { const b = document.createElement('b'); b.textContent = name + ': '; d.append(b); } d.append(document.createTextNode(text));
  const log = $('chatLog'); log.append(d); while (log.children.length > 8) log.firstChild.remove();
  setTimeout(() => { if (!chatOpen) d.style.opacity = 0; }, 12000); setTimeout(() => d.remove(), 40000);
}
function openChat() {
  if (!net.room?.chat) return toast('Chat geht, sobald du mit der Welt des Chefs verbunden bist.');
  chatOpen = true; for (const k in keys) keys[k] = false; [...$('chatLog').children].forEach(d => d.style.opacity = 1);
  const i = $('chatIn'); i.style.display = 'block'; i.value = ''; setTimeout(() => i.focus(), 0);
}
function closeChat() { chatOpen = false; const i = $('chatIn'); i.blur(); i.style.display = 'none'; for (const k in keys) keys[k] = false; }
$('chatIn').addEventListener('keydown', e => {
  e.stopPropagation();
  if (e.key === 'Enter') { const t = $('chatIn').value.trim(); if (t && net.room?.chat?.(t)) chatLine(net.meName || 'Du', t, 'me'); closeChat(); }
  else if (e.key === 'Escape') closeChat();
});
$('chatIn').addEventListener('keyup', e => e.stopPropagation());
$('chatIn').addEventListener('blur', () => { if (chatOpen) setTimeout(() => { if (document.activeElement !== $('chatIn')) closeChat(); }, 100); });
$('chatBtn').onclick = () => chatOpen ? closeChat() : openChat();
// voice: every speaker calls every other player (one-way audio per call, so there are never duplicates)
const voice = { stream: null, out: new Map(), audios: new Map(), hooked: false };
function hookVoice() {
  const peer = net.peer; if (!peer || voice.hooked) return; voice.hooked = true;
  peer.on('call', call => {
    voice.inCalls = (voice.inCalls || 0) + 1; call.answer(); // listen only; our own voice travels on our own calls
    call.on('stream', st => { let a = voice.audios.get(call.peer); if (!a) { a = new Audio(); a.autoplay = true; a.setAttribute('playsinline', ''); voice.audios.set(call.peer, a); } a.srcObject = st; a.play().catch(() => toast('Tippe einmal auf den Bildschirm, um den Sprachchat zu hören.')); });
    call.on('close', () => { const a = voice.audios.get(call.peer); if (a) { a.srcObject = null; voice.audios.delete(call.peer); } });
  });
}
function voiceCallAll() {
  if (!voice.stream || !net.peer) return;
  for (const id of net.remotes.keys()) if (!voice.out.has(id)) { const c = net.peer.call(id, voice.stream); if (c) { voice.out.set(id, c); c.on('close', () => voice.out.delete(id)); c.on('error', () => voice.out.delete(id)); } }
  for (const [id, c] of voice.out) if (!net.remotes.has(id)) { c.close(); voice.out.delete(id); }
}
async function toggleMic() {
  if (voice.stream) { voice.stream.getTracks().forEach(t => t.stop()); voice.stream = null; for (const c of voice.out.values()) c.close(); voice.out.clear(); $('micBtn').textContent = '🎤 Aus'; $('micBtn').classList.remove('on'); return toast('Mikrofon aus'); }
  if (!net.peer || !net.room) return toast('Sprachchat geht, sobald du mit der Welt des Chefs verbunden bist.');
  try { voice.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
  catch (e) { return toast('Kein Zugriff aufs Mikrofon. Bitte im Browser erlauben.', '#ff3d8b'); }
  $('micBtn').textContent = '🎤 An'; $('micBtn').classList.add('on'); toast('Mikrofon an: Alle in der Welt hören dich.', '#19e3c6'); voiceCallAll();
}
$('micBtn').onclick = toggleMic;
setInterval(() => { hookVoice(); if (voice.stream) voiceCallAll(); }, 2000);

// ---------------------------------------------------------------- throwing: snowballs, chips and the dance bomb (admins + VIPs)
const THROW = [{ k: 'snow', name: 'Schneeball', ico: '❄️' }, { k: 'chips', name: 'Chips', ico: '🍟' }, { k: 'dance', name: 'Tanzbombe', ico: '💣' }];
let throwIdx = 0, throwCd = 0, danceCd = 0; const projs = [], parts = [], seenFx = new Set();
const isVip = () => (net.state.vip || []).some(k => k === 'u:' + MY_UID || isMe(k));
const canDance = () => net.admin || isVip();
const projMats = { snow: mat('#f4f8ff', { roughness: .9 }), chips: mat('#e8352b', { roughness: .4, metalness: .3 }), dance: mat('#1a1030', { roughness: .3, metalness: .5 }) };
const partGeo = new THREE.BoxGeometry(.07, .07, .02), partMats = {};
const partMat = c => partMats[c] ||= new THREE.MeshBasicMaterial({ color: c });
function makeProj(k) {
  const g = new THREE.Group();
  if (k === 'snow') g.add(new THREE.Mesh(new THREE.SphereGeometry(.13, 10, 8), projMats.snow));
  else if (k === 'chips') { const b = new THREE.Mesh(new THREE.BoxGeometry(.22, .3, .08), projMats.chips); g.add(b); const s = new THREE.Mesh(new THREE.BoxGeometry(.23, .08, .085), mat('#ffd23f')); s.position.y = .03; g.add(s); }
  else { g.add(new THREE.Mesh(new THREE.SphereGeometry(.2, 14, 10), projMats.dance)); const r = new THREE.Mesh(new THREE.TorusGeometry(.2, .025, 6, 20), new THREE.MeshBasicMaterial({ color: '#ff3d8b' })); r.rotation.x = Math.PI / 2; g.add(r); const f = new THREE.Mesh(new THREE.SphereGeometry(.05, 6, 6), new THREE.MeshBasicMaterial({ color: '#ffe066' })); f.position.y = .26; g.add(f); g.userData.fuse = f; }
  scene.add(g); return g;
}
function burst(p, k, n) {
  const cols = k === 'snow' ? ['#ffffff', '#e3f0ff'] : k === 'chips' ? ['#ffd23f', '#f5b82e', '#e8352b'] : ['#ff3d8b', '#19e3c6', '#ffe066', '#7b5cff', '#ffffff'];
  for (let i = 0; i < n; i++) {
    if (parts.length > 260) { const o = parts.shift(); scene.remove(o.m); }
    const m = new THREE.Mesh(partGeo, partMat(cols[i % cols.length])); m.position.copy(p); m.rotation.set(Math.random() * 6, Math.random() * 6, 0);
    const s = k === 'dance' ? 9 : 3.5; scene.add(m);
    parts.push({ m, v: new V3((Math.random() - .5) * s, Math.random() * s * .8 + 1, (Math.random() - .5) * s), life: k === 'dance' ? 2.2 : 1.1 });
  }
}
function throwSfx(k) {
  const ctx = audio.ctx; if (!ctx || audio.muted) return; const t = ctx.currentTime;
  const tone = (f, d, at, type = 'triangle', v = .14) => { const o = ctx.createOscillator(), g = ctx.createGain(); o.type = type; o.frequency.setValueAtTime(f, t + at); if (k === 'boom') o.frequency.exponentialRampToValueAtTime(40, t + at + d); g.gain.setValueAtTime(v, t + at); g.gain.exponentialRampToValueAtTime(.001, t + at + d); o.connect(g); g.connect(audio.master); o.start(t + at); o.stop(t + at + d + .05); };
  if (k === 'throw') tone(520, .12, 0, 'sine', .06);
  else if (k === 'splat') tone(180, .15, 0, 'square', .07);
  else if (k === 'boom') { tone(160, .5, 0, 'sawtooth', .3); [523, 659, 784, 1046].forEach((f, i) => tone(f, .18, .15 + i * .09, 'square', .07)); }
}
function throwNow() {
  const me = player; if (!started || net.kicked || net.jailed || ride || mini || menuOpen || action || frozenMe() || me.danceT > 0) return;
  if (me.mode === 'car') return toast('Steig erst aus, dann kannst du werfen (F)');
  const it = THROW[throwIdx]; if (it.k === 'dance' && !canDance()) { throwIdx = 0; updateThrowHud(); return; }
  if (throwCd > 0) return; if (it.k === 'dance' && danceCd > 0) return toast(`Tanzbombe lädt noch ${Math.ceil(danceCd)} s`, '#ff3d8b');
  throwCd = .45; if (it.k === 'dance') danceCd = 15;
  const fx = Math.sin(me.yaw), fz = Math.cos(me.yaw), sp = it.k === 'dance' ? 13 : 17, r2 = v => Math.round(v * 100) / 100;
  const d = { k: it.k, id: Math.random().toString(36).slice(2, 10), loc: me.loc, p: [r2(me.pos.x + fx * .6), r2(me.y + 1.55), r2(me.pos.z + fz * .6)], v: [r2(fx * sp), it.k === 'dance' ? 6 : 4.2, r2(fz * sp)], n: net.nick || net.meName || 'Jemand' };
  spawnProj(d, true); throwSfx('throw'); me.ch.play('jump', 2);
  if (net.room) { if (net.room.fx) net.room.fx(d); else net.room.emit('fx', d).catch(() => { }); }
}
function spawnProj(d, mine) {
  if (!d || !THROW.some(t => t.k === d.k) || typeof d.id !== 'string' || seenFx.has(d.id)) return; seenFx.add(d.id); if (seenFx.size > 500) seenFx.clear();
  const p = (Array.isArray(d.p) ? d.p : []).map(Number), v = (Array.isArray(d.v) ? d.v : []).map(Number);
  if (p.length !== 3 || v.length !== 3 || ![...p, ...v].every(Number.isFinite) || Math.hypot(...v) > 30) return;
  const m = makeProj(d.k); m.position.set(...p); m.visible = d.loc === player.loc;
  projs.push({ k: d.k, m, v: new V3(...v), loc: String(d.loc), mine, n: String(d.n || 'Jemand').slice(0, 24), life: 4 });
}
function onFx(m) { const d = m.data; if (!d || seenFx.has(d.id)) return; spawnProj(d, false); }
function explodeDance(pos, from, mine, loc) {
  burst(pos, 'dance', 70); throwSfx('boom'); const R = 25;
  for (const p of peds) if (p.ch.root.position.distanceTo(pos) < R && (p.state === 'walk' || p.state === 'dodge')) p.danceT = 10;
  if (loc === 'out') for (const n of roomNPCs) if (n.root?.position.distanceTo(pos) < R) { n.danceT = 10; }
  const me = player, mp = me.mode === 'car' ? cars[playerCarIdx].pos : me.pos;
  if (!mine && loc === me.loc && Math.hypot(mp.x - pos.x, mp.z - pos.z) < R && !ride && !mini) {
    if (me.mode === 'car') leaveCar(); me.fly = false; me.danceT = 10; action = null; closeMenu();
    toast(`💃 Tanzbombe von ${from}! Alle tanzen 10 Sekunden!`, '#ff3d8b');
  } else if (mine) toast('💣 Tanzbombe! Alle in der Nähe tanzen 10 Sekunden', '#ff3d8b');
}
function splatMe(k, from) {
  const el = $('splat'); el.className = k; el.style.transition = 'none'; el.style.opacity = 1; void el.offsetWidth; el.style.transition = 'opacity 1.6s ease-in .5s'; el.style.opacity = 0;
  toast(k === 'snow' ? `❄️ Schneeball von ${from}!` : `🍟 Chips von ${from}!`, k === 'snow' ? '#e3f0ff' : '#ffd23f'); throwSfx('splat');
}
const _pp = new V3();
function updateThrow(dt) {
  throwCd = Math.max(0, throwCd - dt); danceCd = Math.max(0, danceCd - dt);
  const me = player; if (me.danceT > 0) { me.danceT -= dt; if (me.danceT <= 0) toast('Tanzen vorbei!'); }
  const mp = me.mode === 'car' ? cars[playerCarIdx].pos : me.pos, my = me.mode === 'car' ? cars[playerCarIdx].y + 1 : me.y + 1;
  for (let i = projs.length - 1; i >= 0; i--) {
    const q = projs[i]; q.life -= dt; q.v.y -= 14 * dt; q.m.position.addScaledVector(q.v, dt); q.m.rotation.x += dt * 8; q.m.rotation.z += dt * 5; q.m.visible = q.loc === me.loc;
    if (q.m.userData.fuse) q.m.userData.fuse.visible = Math.sin(performance.now() / 40) > 0;
    const pos = q.m.position; let hit = q.life <= 0;
    if (!hit && pos.y <= groundY(pos.x, pos.z, q.loc) + .1) hit = true;
    if (!hit) { _pp.copy(pos); if (pushOut(_pp, .12, q.loc)) hit = true; }
    if (!hit && !q.mine && q.loc === me.loc && Math.hypot(pos.x - mp.x, pos.z - mp.z) < (me.mode === 'car' ? 1.9 : .75) && Math.abs(pos.y - my) < 1.2) { hit = true; if (q.k !== 'dance') splatMe(q.k, q.n); }
    if (!hit && q.loc === 'out') for (const p of peds) { const r = p.ch.root.position; if (Math.hypot(pos.x - r.x, pos.z - r.z) < .7 && pos.y - r.y < 2 && pos.y > r.y) { hit = true; if (q.k !== 'dance' && p.state === 'walk') { p.state = 'dodge'; p.t = 1.2; p.ch.play('jump', 1.6); } break; } }
    if (!hit) for (const r of net.remotes.values()) { if (!r.foot || !r.ch.root.visible) continue; const rp = r.ch.root.position; if (Math.hypot(pos.x - rp.x, pos.z - rp.z) < .7 && pos.y > rp.y && pos.y - rp.y < 2) { hit = true; if (q.mine && q.k !== 'dance') toast(`Treffer! ${q.k === 'snow' ? '❄️' : '🍟'}`, '#7dffb0'); break; } }
    if (hit) { if (q.m.visible) burst(pos, q.k, q.k === 'dance' ? 0 : 14); if (q.k === 'dance') explodeDance(pos.clone(), q.n, q.mine, q.loc); scene.remove(q.m); projs.splice(i, 1); }
  }
  for (let i = parts.length - 1; i >= 0; i--) { const o = parts[i]; o.life -= dt; o.v.y -= 9 * dt; o.m.position.addScaledVector(o.v, dt); o.m.rotation.x += dt * 6; if (o.m.position.y < groundY(o.m.position.x, o.m.position.z, me.loc) + .03) { o.m.position.y = groundY(o.m.position.x, o.m.position.z, me.loc) + .03; o.v.set(0, 0, 0); } if (o.life <= 0) { scene.remove(o.m); parts.splice(i, 1); } }
}
function cycleThrow() { const n = canDance() ? 3 : 2; throwIdx = (throwIdx + 1) % n; updateThrowHud(); }
function updateThrowHud() { if (THROW[throwIdx].k === 'dance' && !canDance()) throwIdx = 0; const it = THROW[throwIdx]; $('throwHud').innerHTML = `${it.ico} ${it.name} <small>${document.body.classList.contains('touch') ? '' : 'X werfen · R wechseln'}${canDance() ? ' · VIP' : ''}</small>`; }
function adminVip(k) { const v = net.state.vip ||= []; const i = v.indexOf(k); if (i >= 0) v.splice(i, 1); else v.push(k); broadcastState(); renderAdmin(); toast(i >= 0 ? 'VIP weggenommen' : 'VIP vergeben: Der Spieler hat jetzt die Tanzbombe', '#ffb347'); }
// ---------------------------------------------------------------- input
addEventListener('keydown', e => {
  const k = e.key.toLowerCase(); keys[k] = true; keys[e.code] = true;
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
  if (chatOpen) { keys[k] = false; return; }
  if (started && (ride || mini)) { if (mini && k === 'escape') endMini(); if (k === 'c') camFar = !camFar; return; }
  if (codeOpen) { if (/^[1-9]$/.test(k)) codeKey(k); else if (k === 'backspace') codeDel(); else if (k === 'enter') submitAdminCode(codeBuf); else if (k === 'escape') codePad(false); keys[k] = false; return; }
  if (!started) return;
  if (net.kicked) return;
  if (menuOpen) { if (/^[1-9]$/.test(k)) choose(+k - 1); else if (k === 'escape' || k === 'e' || k === 'backspace') closeMenu(); return; }
  if (e.repeat) return;
  if (k === 'f' && !action) toggleCar();
  if (k === 'p' && !action) toggleAdmin();
  if (k === 'g') { if (player.mode === 'car' && cars[playerCarIdx].kind === 'sky') toggleCarFly(); else if (net.admin || isVip() || hasShoes()) { toggleFly(); renderPhone(); } }
  if (k === 'b' && !action) toggleBoard();
  if (k === 'n' && !action) togglePhone();
  if (k === 'k' && !action && !net.jailed) skinMenu();
  if (k === 'e' && !action && currentInteract) currentInteract.fn();
  if (k === 't' || (k === 'enter' && !menuOpen)) { e.preventDefault(); openChat(); return; }
  if (k === 'v') toggleMic();
  if (k === 'x') throwNow();
  if (k === 'r') cycleThrow();
  if (k === 'o') { perf.show = !perf.show; try { localStorage.setItem('inc-fps', perf.show ? '1' : '0'); } catch (e) { } }
  if (k === 'm') { audio.muted = !audio.muted; toast(audio.muted ? 'Ton aus' : 'Ton an'); }
  if (k === 'h') $('help').style.display = $('help').style.display === 'none' ? 'block' : 'none';
  if (k === 'c') camFar = !camFar;
  if (k === 'z' && !action) lightUp();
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
  for (const [i, key] of [[1, 'f'], [2, 'e'], [3, 'k'], [9, 'p'], [8, 'c'], [4, 'x'], [13, 'r']]) { const now = bt(i); if (now && !padPrev[i]) dispatchEvent(new KeyboardEvent('keydown', { key })); if (!now && padPrev[i]) dispatchEvent(new KeyboardEvent('keyup', { key })); padPrev[i] = now; }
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
    if (music.vocal && s % 2 === 0) { const mel = [0, 3, 5, 7, 10, 7, 5, 3]; const f = 440 * 2 ** ((song.bass[0] + 24 + mel[(music.step >> 1) % 8] - 69) / 12); note(t, 'sine', f, sp * 1.8, .12); note(t, 'triangle', f * 2.01, sp * 1.6, .03); }
    music.next += sp; music.step++;
  }
}

// ---------------------------------------------------------------- effects: skid marks & smoke
const SKID_N = 900; const skid = new THREE.InstancedMesh(new THREE.PlaneGeometry(.45, .9), new THREE.MeshBasicMaterial({ color: '#111', transparent: true, opacity: .45, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }), SKID_N);
skid.count = 0; skid.frustumCulled = false; scene.add(skid); let skidI = 0; const _o = new THREE.Object3D();
function addSkid(x, y, z, yaw) { _o.position.set(x, y + .03, z); _o.rotation.set(-Math.PI / 2, 0, yaw); _o.updateMatrix(); skid.setMatrixAt(skidI, _o.matrix); skidI = (skidI + 1) % SKID_N; skid.count = Math.min(SKID_N, skid.count + 1); skid.instanceMatrix.needsUpdate = true; }
const smokeTex = canvasTex(64, 64, (g, w) => { const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,255,255,.9)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 64); });
const smoke = []; for (let k = 0; k < 60; k++) { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: smokeTex, transparent: true, depthWrite: false, opacity: 0, color: '#e8e2dc' })); s.visible = false; scene.add(s); smoke.push({ s, life: 0 }); }
let smokeI = 0; function puff(p, col) { const o = smoke[smokeI++ % smoke.length]; o.s.material.color.set(col || '#e8e2dc'); o.s.position.copy(p).add(new V3((Math.random() - .5) * .5, .3, (Math.random() - .5) * .5)); o.life = 1; o.s.visible = true; o.v = new V3((Math.random() - .5), 1.2, (Math.random() - .5)); }

// ---------------------------------------------------------------- simulation
const _f = new V3(), _r = new V3(), _t = new V3();
let shake = 0, driftScore = 0, driftShow = 0;
function updateCar(c, dt, input) {
  const h = c.heading; _f.set(Math.sin(h), 0, Math.cos(h)); _r.set(Math.cos(h), 0, -Math.sin(h)); // _r: car's left in our convention
  let vF = c.vel.dot(_f), vR = c.vel.dot(_r);
  const hb = input.hand && !c.flyOn, gas = input.up && c.fuel > 0, brk = input.down;
  const wint = isWinter() && c.pos.x < 900, tn = c.tune || {}, pw = 1 + (tn.e || 0) * .08 + (c.kind === 'kart' ? .22 : 0); c.nitro = Math.min(1, (c.nitro ?? 1) + dt * .05); c.nitroOn = !!(tn.n && input.nitro && gas && c.nitro > .02); if (c.nitroOn) c.nitro -= dt / 3;
  const ACC = (16 + stats.stamina * .02) * (wint ? .7 : 1) * pw * (tn.tb ? 1.18 : 1) * (c.nitroOn ? 1.9 : 1), MAXF = (c.pickup ? 46 : 42) * pw * (c.nitroOn ? 1.3 : 1), MAXR = 12; const px = c.pos.x, pz = c.pos.z;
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
  const air = c.kind === 'sky' && (c.flyOn || c.y > .6);
  if (!air && waterAt(c.pos.x, c.pos.z)) { c.pos.x = px; c.pos.z = pz; if (c === cars[playerCarIdx] && c.vel.length() > 6) { shake = .4; thud(c.vel.length()); } c.vel.set(0, 0, 0); }
  c.drift = Math.abs(vR);
  // collisions: 3 circles along the body
  if (!(air && c.y > 34)) for (const o of c.pickup ? [-2.1, 0, 2.1] : [-1.5, 0, 1.5]) {
    _t.copy(c.pos).addScaledVector(_f, o); const before = _t.clone();
    const hit = pushOut(_t, c.pickup ? 1.5 : 1.35, 'out');
    if (hit) {
      c.pos.add(_t.sub(before));
      const vn = c.vel.x * hit.x + c.vel.z * hit.z;
      if (vn < 0) { c.vel.x -= hit.x * vn * 1.35; c.vel.z -= hit.z * vn * 1.35; c.vel.multiplyScalar(.75); if (c === cars[playerCarIdx] && -vn > 6) { shake = Math.min(1, -vn / 25); thud(-vn); } }
    }
  }
  // other cars
  if (!(air && c.y > 3)) for (const o of allCars()) if (o !== c) {
    const dx = c.pos.x - o.pos.x, dz = c.pos.z - o.pos.z, d = Math.hypot(dx, dz);
    if (d < 3.2 && d > .01) { const nx = dx / d, nz = dz / d; c.pos.x += nx * (3.2 - d); c.pos.z += nz * (3.2 - d); const vn = c.vel.x * nx + c.vel.z * nz; if (vn < 0) { c.vel.x -= nx * vn * 1.3; c.vel.z -= nz * vn * 1.3; if (-vn > 6) { shake = Math.min(1, -vn / 25); thud(-vn); } } if (!o.traffic) { o.pos.x -= nx * .3; o.pos.z -= nz * .3; } }
  }
  const lim = EXT + 30; c.pos.x = clamp(c.pos.x, -lim, NCI.x1 + 20); c.pos.z = clamp(c.pos.z, -lim, lim);
  { const gy = groundY(c.pos.x, c.pos.z, 'out'); if (!(c.kind === 'sky' && flyCarStep(c, dt, input, Math.max(gy, waterAt(c.pos.x, c.pos.z) ? WATER_Y + .3 : gy)))) c.y = damp(c.y, gy, 14, dt); }
  // effects
  if (c.drift > 3.5 && c.vel.length() > 6) {
    for (const sx of [-.8, .8]) { const p = c.pos.clone().addScaledVector(_f, -1.3).addScaledVector(_r, sx); if (Math.random() < .5) puff(p, c.tune?.sm); addSkid(p.x, c.y, p.z, c.heading); }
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
  const obs = tc.rowdy ? [] : allCars().filter(o => o !== c && o.g.visible).map(o => o.pos); for (const r of net.remotes.values()) if (r.foot) obs.push(r.ch.root.position); if (player.mode === 'foot' && player.loc === 'out') obs.push(player.pos);
  for (const p of obs) { _q.copy(p).sub(c.pos); const ahead = _q.dot(f); if (ahead > 0 && ahead < 9 && Math.abs(_q.x * f.z - _q.z * f.x) < 2.4) { block = true; break; } }
  if (block) { tc.wait += dt; if (tc.wait > 4 && tc.wait < 6) block = false; else if (tc.wait >= 6) tc.wait = 0; } else tc.wait = 0;
  if (!updateRowdyTraffic(c, dt)) tc.speed = damp(tc.speed, block ? 0 : (tc.kind === 'turn' ? tc.max * (tc.rowdy ? .8 : .55) : tc.max), block ? 6 : tc.rowdy ? 3 : 1.5, dt);
  tc.u += tc.speed * dt;
  let p;
  if (tc.kind === 'line') { const t = Math.min(1, tc.u / tc.len); p = tc.p0.clone().lerp(tc.p1, t); if (t >= 1) planTurn(tc); }
  else { const t = Math.min(1, tc.u / tc.len), it = 1 - t; p = tc.b0.clone().multiplyScalar(it * it).addScaledVector(tc.b1, 2 * it * t).addScaledVector(tc.b2, t * t); if (t >= 1) { tc.from = tc.to; tc.to = tc.next; planLeg(tc); } }
  const dx = p.x - (c.pos.x - (tc.ox || 0)), dz = p.z - (c.pos.z - (tc.oz || 0));
  if (dx * dx + dz * dz > 1e-5) { const target = Math.atan2(dx, dz); c.heading += angDiff(c.heading, target) * Math.min(1, dt * 10); }
  if (tc.rowdy || tc.lat) { const tgt = tc.stopped ? 1.8 : tc.rowdy ? Math.sin(performance.now() / 1000 * 2.3) * 1.7 : 0; tc.lat = damp(tc.lat || 0, tgt, tc.stopped ? 2 : 4, dt); if (!tc.rowdy && Math.abs(tc.lat) < .02) tc.lat = 0; const rx = -Math.cos(c.heading), rz = Math.sin(c.heading); tc.ox = rx * tc.lat; tc.oz = rz * tc.lat; p.x += tc.ox; p.z += tc.oz; if (tc.rowdy && !tc.stopped) c.heading += Math.cos(performance.now() / 1000 * 2.3) * dt * .9; } else { tc.ox = tc.oz = 0; }
  c.spin += Math.hypot(dx, dz) / .5; c.pos.copy(p); c.steer = 0; c.y = 0;
}

function hitPed(p, c, sp) {
  const f = c.pickup ? 1.3 : .95; p.state = 'fly'; p.ch.play('static');
  p.fv = new V3(c.vel.x * f + (Math.random() - .5) * 3, 4 + sp * .28 * f, c.vel.z * f + (Math.random() - .5) * 3);
  p.spin = new V3((Math.random() * 2 + 4) * (Math.random() < .5 ? -1 : 1), 0, (Math.random() * 2 + 3) * (Math.random() < .5 ? -1 : 1));
  c.vel.multiplyScalar(c.pickup ? .97 : .88); if (c === cars[playerCarIdx]) { shake = Math.min(1, .25 + sp / 60); thud(sp * .6); }
  toast(pick(['Passant umgefahren!', 'Volltreffer! Der fliegt…', 'Autsch! Pass auf die Leute auf!']), '#ff3d8b');
}
// ---- knockable street furniture (traffic lights, lamps): fall over when hit fast
const props = [];
function addProp(x, z, box, parts) { box.k = { x0: box.x0, x1: box.x1, z0: box.z0, z1: box.z1 }; props.push({ x, z, box, keep: { ...box }, parts, down: 0, ang: 0, ax: new V3(), t: 0 }); }
const _pm = new THREE.Matrix4(), _pr = new THREE.Matrix4(), _pt = new THREE.Matrix4(), _pq = new THREE.Quaternion();
function knockProps(c, dt) {
  const sp = c.vel.length();
  const fx = Math.sin(c.heading || 0), fz = Math.cos(c.heading || 0), rr = c.pickup ? 2.3 : 1.95, offs = c.pickup ? [-2.1, 0, 2.1] : [-1.5, 0, 1.5];
  if (sp > 5) for (const pr of props) { if (pr.down) continue; const ddx = pr.x - c.pos.x, ddz = pr.z - c.pos.z; if (ddx * ddx + ddz * ddz > 40) continue; if (!offs.some(o => { const dx = ddx - fx * o, dz = ddz - fz * o; return dx * dx + dz * dz < rr * rr; })) continue;
    pr.down = 1; pr.t = 0; pr.box.x0 = pr.box.x1 = pr.box.z0 = pr.box.z1 = 1e6; const n = new V3(c.vel.x, 0, c.vel.z).normalize(); pr.ax.set(n.z, 0, -n.x); c.vel.multiplyScalar(c.pickup ? .95 : .78);
    if (c === cars[playerCarIdx]) { shake = Math.min(1, .3 + sp / 50); thud(sp); toast(pick(['Ampel umgenietet!', 'Krach! Das war eine Laterne.', 'Und weg ist der Mast!']), '#ffb347'); } }
  for (const pr of props) if (pr.down === 2 && (pr.t += dt) > 90) { // repaired after 90 s
    const dx = pr.x - c.pos.x, dz = pr.z - c.pos.z; if (dx * dx + dz * dz < 9) continue;
    pr.down = 0; pr.ang = 0; Object.assign(pr.box, pr.keep); for (const [mesh, idx, base] of pr.parts) { mesh.setMatrixAt(idx, base); mesh.instanceMatrix.needsUpdate = true; }
  }
  for (const pr of props) if (pr.down === 1) {
    pr.ang = Math.min(1.5, pr.ang + dt * (1 + pr.ang * 4)); if (pr.ang >= 1.5) pr.down = 2;
    _pq.setFromAxisAngle(pr.ax, pr.ang); _pr.makeRotationFromQuaternion(_pq); _pt.makeTranslation(pr.x, 0, pr.z); _pm.makeTranslation(-pr.x, 0, -pr.z);
    const M4 = _pt.clone().multiply(_pr).multiply(_pm);
    for (const [mesh, idx, base] of pr.parts) { mesh.setMatrixAt(idx, M4.clone().multiply(base)); mesh.instanceMatrix.needsUpdate = true; }
  }
}
function updatePeds(dt) {
  const pc = player.mode === 'car' ? cars[playerCarIdx] : null;
  const threats = traffic.map(c => c).concat(pc ? [pc] : []);
  for (const p of peds) {
    if (p.frozenT > 0) { p.frozenT -= dt; if (p.frozenT <= 0) p.ch.setLook(null, iceOn); continue; }
    const o = ringPoint(p, p.tmp);
    if (p.danceT > 0 && (p.state === 'walk' || p.state === 'dodge')) { p.danceT -= dt; if (p.ch.anim !== 'dance') p.ch.play('dance', .9 + Math.random() * .3); if (p.danceT <= 0) p.ch.play('walk', p.speed * .8); p.ch.mixer.update(dt); continue; }
    if (p.state === 'walk') {
      p.s += p.dir * p.speed * dt; p.off = damp(p.off, 0, 2, dt);
      for (const c of threats) { const d = c.pos.distanceTo(p.ch.root.position); const sp = c.traffic ? 0 : c.vel.length(); if (d < (c.pickup ? 3.2 : 2.4) && sp > 4) { hitPed(p, c, sp); break; } if (!c.traffic && d < 9 && sp > 5) { p.state = 'dodge'; p.t = 1.4; p.ch.play('jump', 1.2); break; } }
    } else if (p.state === 'dodge') { p.off = damp(p.off, 2.6, 6, dt); p.t -= dt; if (p.t <= 0) { p.state = 'walk'; p.ch.play('walk', p.speed * .8); } }
    else if (p.state === 'down') { p.t -= dt; if (p.t <= 0) { p.state = 'walk'; p.ch.play('walk', p.speed * .8); } }
    const root = p.ch.root;
    if (p.state === 'fly') { // thrown through the air, tumbling, then lying on the ground
      p.fv.y -= 22 * dt; root.position.addScaledVector(p.fv, dt); if (!p.ch.real) { root.rotation.x += p.spin.x * dt; root.rotation.z += p.spin.z * dt; } else root.rotation.y += p.spin.x * dt * .3;
      const gy = groundY(root.position.x, root.position.z, 'out') + .25;
      if (root.position.y <= gy) { root.position.y = gy; if (Math.abs(p.fv.y) > 4) { p.fv.y *= -.3; p.fv.x *= .55; p.fv.z *= .55; p.spin.multiplyScalar(.5); } else { p.state = 'lying'; p.t = 6; root.rotation.set(p.ch.real ? 0 : -Math.PI / 2, root.rotation.y, 0, 'YXZ'); if (p.ch.real) root.position.y = gy - .25; } }
      p.ch.mixer.update(dt); continue;
    }
    if (p.state === 'lying') { p.t -= dt; if (p.t <= 0) { p.state = 'walk'; p.off = 0; p.ch.play('walk', p.speed * .8); } else { p.ch.mixer.update(dt); continue; } }
    if (p.state === 'talk') { p.t -= dt; if (p.t <= 0) { p.state = 'walk'; p.ch.play('walk', p.speed * .8); } }
    root.position.copy(o.pos).addScaledVector(new V3(o.nx, 0, o.nz), -p.off);
    if (p.state === 'down') { if (p.ch.real) { root.rotation.set(0, Math.atan2(o.dx, o.dz), 0); if (p.ch.anim !== 'static') p.ch.play('static'); } else { root.rotation.set(-Math.PI / 2, Math.atan2(o.dx, o.dz), 0, 'YXZ'); root.position.y = .3; } }
    else if (p.state === 'talk') root.rotation.set(0, Math.atan2(player.pos.x - root.position.x, player.pos.z - root.position.z) + CHAR_ROT, 0);
    else { root.rotation.set(0, Math.atan2(o.dx, o.dz) + CHAR_ROT, 0); }
    p.ch.mixer.update(dt);
  }
}

function updateFoot(dt) {
  const me = player, ch = me.ch;
  if (frozenMe()) { ch.play('idle'); return; }
  if (me.danceT > 0) { ch.play('dance'); const gy = groundY(me.pos.x, me.pos.z, me.loc); me.vy -= 20 * dt; me.y = Math.max(gy, me.y + me.vy * dt); if (me.y <= gy) me.vy = 0; return; }
  if (me.seat) { // seated: stay on the seat until a move key
    if (!menuOpen && (K('w', 'arrowup') || K('s', 'arrowdown') || K('a', 'arrowleft') || K('d', 'arrowright') || K(' '))) standUp();
    else { me.pos.copy(me.seat.pos); me.yaw = me.seat.yaw; me.y = groundY(me.pos.x, me.pos.z, me.loc) + (me.seat.dy || 0); me.vy = 0; ch.play('idle'); return; }
  }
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
  const pool = me.loc === 'out' && me.pos.x > 1000 ? poolAt(me.pos.x, me.pos.z) : null; const swim = !me.board && me.loc === 'out' && ((waterAt(me.pos.x, me.pos.z) && !isWinter() && me.y < WATER_Y - .5) || (pool && pool.deep && me.y < pool.surf - .5)); me.swim = swim; me.swimY = pool ? pool.surf : WATER_Y;
  const sp = mv * (me.board ? (K('shift', 'ShiftLeft') ? 24 : 13) : swim ? (sprint ? 4.2 : 2.6) : sprint ? 7 + stats.stamina * .04 : 3.6) * (mv < 0 ? .6 : 1);
  me.pos.x += Math.sin(me.yaw) * sp * dt; me.pos.z += Math.cos(me.yaw) * sp * dt;
  if (sprint && !me.board) stats.energy = Math.max(0, stats.energy - dt * .5);
  // collisions
  if (me.loc === 'out') {
    pushOut(me.pos, .45, 'out');
    if (!me.fly) for (const c of allCars()) { const dx = me.pos.x - c.pos.x, dz = me.pos.z - c.pos.z, d = Math.hypot(dx, dz); if (d < 2 && d > .01) { me.pos.x += dx / d * (2 - d); me.pos.z += dz / d * (2 - d); } }
    const lim = EXT + 30; me.pos.x = clamp(me.pos.x, -lim, Math.max(OWN.x1, NCI.x1) + 60); me.pos.z = clamp(me.pos.z, OWN.z0 - 60, SPA.z1 + 60);
  } else {
    const r = rooms[me.loc]; pushOut(me.pos, .45, me.loc);
    me.pos.x = clamp(me.pos.x, r.base.x - r.W / 2 + .6, r.base.x + r.W / 2 - .6); me.pos.z = clamp(me.pos.z, r.base.z - r.D / 2 + .6, r.base.z + r.D / 2 - .6);
  }
  // jump
  let gy = me.loc === 'out' && nearParkour(me.pos.x, me.pos.z) ? Math.max(groundY(me.pos.x, me.pos.z, me.loc), platAt(me.pos.x, me.pos.z, me.y)) : groundY(me.pos.x, me.pos.z, me.loc); if (me.board) gy = Math.max(gy, waterAt(me.pos.x, me.pos.z) ? WATER_Y + .35 : gy) + .3;
  if (K(' ') && me.y <= gy + .01 && !me.swim) me.vy = 6;
  if (me.swim && gy > me.y + .5) me.vy = Math.max(me.vy, 7); // climb out at the quay
  me.vy -= 20 * dt; me.y += me.vy * dt; if (me.y < gy) { me.y = gy; me.vy = 0; }
  if (me.board) { ch.play(me.y > gy + .3 ? 'jump' : 'idle', 1); walkInDoors(mv, dt); return; }
  ch.play(me.swim ? 'swim' : me.y > gy + .05 ? 'jump' : mv ? 'walk' : 'idle', me.swim ? (mv ? 1.6 : .7) : mv ? (sprint ? 2.2 : 1.1) * (mv < 0 ? -1 : 1) : 1);
  if (drunk > 25 && mv) me.yaw += Math.sin(performance.now() / 700) * dt * drunk / 90; // wobbly walk
  walkInDoors(mv, dt);
}
// walk-in doors: walking into a door enters (or leaves) without pressing E
let doorCool = 0;
function walkInDoors(mv, dt) {
  doorCool = Math.max(0, doorCool - dt); if (mv <= 0 || doorCool > 0 || fadeBusy()) return;
  const me = player, fx = Math.sin(me.yaw), fz = Math.cos(me.yaw);
  for (const it of interacts) { if (!it.door || it.loc !== me.loc) continue; const dx = it.pos.x - me.pos.x, dz = it.pos.z - me.pos.z; if (dx * dx + dz * dz > (it.dr || 1.6) ** 2) continue;
    if (fx * it.dir.x + fz * it.dir.z < .35) continue; doorCool = 2; it.fn(); return; }
}

// camera
const camPos = new V3(), camLook = new V3();
function updateCamera(dt) {
  if (camOverride) { camPos.lerp(camOverride.pos, 1 - Math.exp(-(ride ? 30 : 6) * dt)); camLook.lerp(camOverride.look, 1 - Math.exp(-(ride ? 30 : 8) * dt)); camera.position.copy(camPos); if (shake > 0) { camera.position.x += (Math.random() - .5) * shake * .4; camera.position.y += (Math.random() - .5) * shake * .4; shake = Math.max(0, shake - dt * 2.5); } camera.lookAt(camLook); camera.fov = damp(camera.fov, camOverride.fov || 60, 4, dt); camera.updateProjectionMatrix(); sun.target.position.copy(player.pos); sun.position.copy(player.pos).add(SUN_OFF); return; }
  if (!dragging) camOrbit = damp(camOrbit, 0, 1.5, dt);
  let target, look, dist, height;
  if (player.mode === 'car') {
    const c = cars[playerCarIdx]; const velYaw = c.vel.length() > 3 ? Math.atan2(c.vel.x, c.vel.z) : c.heading;
    const dirYaw = c.lastVF < -1 ? c.heading : c.heading + angDiff(c.heading, velYaw) * .5;
    camYaw += angDiff(camYaw, dirYaw) * Math.min(1, dt * 4.5);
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
  if (player.loc !== 'out') { const r = rooms[player.loc]; want.x = clamp(want.x, r.base.x - r.W / 2 + .75, r.base.x + r.W / 2 - .75); want.z = clamp(want.z, r.base.z - r.D / 2 + .75, r.base.z + r.D / 2 + 8); want.y = Math.min(want.y, r.H - .75); }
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
    if (it.loc !== player.loc || (it.admin && !net.admin)) continue; if (!!it.car !== inCarNow) continue; if (it.seat && player.seat) continue;
    const d = Math.hypot(p.x - it.pos.x, p.z - it.pos.z); if (d < it.r && d < bd) { bd = d; best = it; }
  }
  if (inCarNow && best && cars[playerCarIdx].vel.length() > 1.5) best = null;
  if (!best && !inCarNow && player.loc === 'out' && !player.seat) { const q = nearestPed(player.pos, 2.4); if (q) best = { label: '💬 Ansprechen', pos: q.ch.root.position, fn: () => talkTo(q) }; }
  return best;
}

// ---------------------------------------------------------------- HUD
const BARS = [['energy', 'Energie', '#7dffb0'], ['strength', 'Kraft', '#ff7a45'], ['stamina', 'Ausdauer', '#19e3c6'], ['fun', 'Spaß', '#ff3d8b']];
$('bars').innerHTML = BARS.map(([k, l, c]) => `<div class="bar"><span>${l}</span><i><b id="b_${k}" style="background:${c}"></b></i><span id="t_${k}"></span></div>`).join('');
$('help').innerHTML = '<kbd>F</kbd>Ein-/Aussteigen <kbd>E</kbd>Benutzen <kbd>Leertaste</kbd>Drift/Springen <kbd>C</kbd>Kamera <kbd>X</kbd>Werfen <kbd>R</kbd>Wurf wechseln <kbd>N</kbd>Handy <kbd>B</kbd>Hoverboard <kbd>G</kbd>Fliegen <kbd>K</kbd>Skin <kbd>Z</kbd>Rauchen <kbd>M</kbd>Ton <kbd>H</kbd>Hilfe';
const mapCv = $('map'), mg = mapCv.getContext('2d'); let mapBg;
// detailed minimap: pre-rendered at 2 px per metre, rotates with the player like a sat-nav
const MAP = { x0: -EXT - 70, z0: -EXT - 70, x1: NCI.x1 + 30, z1: EXT + 70, s: 2 };
const mx = x => (x - MAP.x0) * MAP.s, mz = z => (z - MAP.z0) * MAP.s;
function drawMapBg() {
  const W = (MAP.x1 - MAP.x0) * MAP.s, H = (MAP.z1 - MAP.z0) * MAP.s, s = MAP.s;
  mapBg = document.createElement('canvas'); mapBg.width = W; mapBg.height = H; const g = mapBg.getContext('2d');
  const R = (x0, z0, x1, z1, col) => { g.fillStyle = col; g.fillRect(mx(x0), mz(z0), (x1 - x0) * s, (z1 - z0) * s); };
  // land + sea
  R(MAP.x0, MAP.z0, SHORE, MAP.z1, '#6f9a4f');
  const sea = g.createLinearGradient(mx(SHORE), 0, mx(MAP.x1), 0); sea.addColorStop(0, '#3f9fc4'); sea.addColorStop(.08, '#2a7fae'); sea.addColorStop(1, '#1c5d8c');
  g.fillStyle = sea; g.fillRect(mx(SHORE), 0, W, H);
  g.strokeStyle = 'rgba(255,255,255,.13)'; g.lineWidth = 1.5; for (let z = MAP.z0 + 8; z < MAP.z1; z += 14) for (let x = SHORE + 20 + (z * 7 % 30); x < MAP.x1; x += 46) { g.beginPath(); g.arc(mx(x), mz(z), 5, Math.PI * 1.15, Math.PI * 1.85); g.stroke(); }
  R(SHORE - 16, MAP.z0, SHORE, MAP.z1, '#d9cfbd'); R(SHORE, MAP.z0, SHORE + 1.2, MAP.z1, '#8f8a80');
  // island
  R(ISL.x0 - 4, ISL.z0 - 4, ISL.x1 + 4, ISL.z1 + 4, '#e9d9a8'); R(ISL.x0 + 12, ISL.z0 + 12, ISL.x1 - 12, ISL.z1 - 12, '#78b04f'); R(WALD.x0, WALD.z0, WALD.x1, WALD.z1, '#14352a'); R(800, -236, 808, -146, '#8a6440'); R(WALDC.x - 6, WALDC.z - 6, WALDC.x + 6, WALDC.z + 6, '#7dffb0'); R(NCI.x0 - 3, NCI.z0 - 3, NCI.x1 + 3, NCI.z1 + 3, '#f3e2b3'); R(NCI.x0 + 4, NCI.z0 + 4, 1380, NCI.z1 - 4, '#78b04f'); R(NCI_BR.x0, -5, NCI_BR.x1, 5, '#8f8a80'); R(NCI.x0, -7, 1392, 7, '#41444c'); for (const x of [1128, 1248]) R(x - 6, NCI.z0 + 6, x + 6, NCI.z1 - 6, '#41444c'); R(1380, NCI.z0 + 6, 1392, NCI.z1 - 6, '#41444c'); for (const k in shopDoors) if (k.startsWith('nci_')) { const d = shopDoors[k]; R(d.pos.x - 6, d.pos.z - 2 + (d.n.z > 0 ? -22 : 2), d.pos.x + 6, d.pos.z + 2 + (d.n.z > 0 ? -2 : 22), '#e0c3fc'); }
  R(ISL.x0, -4, VILLA.x - 14, 4, '#d9cfbd'); R(VILLA.x + 17, -9, VILLA.x + 27, 9, '#2bb6d6');
  // city: asphalt, blocks, sidewalks, plazas, parks
  R(-EXT - RW, -EXT - RW, EXT + RW, EXT + RW, '#41444c');
  R(EXT + RW, -RW, SHORE, RW, '#41444c');
  for (let i = -N; i < N; i++) for (let j = -N; j < N; j++) {
    const park = PARKS.some(p => p[0] === i && p[1] === j);
    R(i * S + RW, j * S + RW, i * S + S - RW, j * S + S - RW, '#cfc9bd');
    R(i * S + RW + SW, j * S + RW + SW, i * S + S - RW - SW, j * S + S - RW - SW, park ? '#7fb257' : '#b5ab9f');
    if (park) { g.fillStyle = '#4f8a35'; for (let k = 0; k < 9; k++) { g.beginPath(); g.arc(mx(i * S + 18 + (k % 3) * 14), mz(j * S + 18 + Math.floor(k / 3) * 14), 4, 0, 7); g.fill(); } }
  }
  // lane markings
  g.strokeStyle = '#e9c44a'; g.lineWidth = 1; g.setLineDash([6, 6]);
  for (let k = -N; k <= N; k++) { g.beginPath(); g.moveTo(mx(-EXT), mz(k * S)); g.lineTo(mx(k === 0 ? BR_END : EXT), mz(k * S)); g.stroke(); g.beginPath(); g.moveTo(mx(k * S), mz(-EXT)); g.lineTo(mx(k * S), mz(EXT)); g.stroke(); }
  g.setLineDash([]);
  // bridge
  R(SHORE, -9.6, BR_END, 9.6, '#9aa0a6'); R(SHORE, -7, BR_END, 7, '#50545c');
  g.strokeStyle = '#e9c44a'; g.setLineDash([6, 6]); g.beginPath(); g.moveTo(mx(SHORE), mz(0)); g.lineTo(mx(BR_END), mz(0)); g.stroke(); g.setLineDash([]);
  for (const x of [SHORE + 110, SHORE + 280]) R(x - 1.5, -12, x + 1.5, 12, '#c0392b');
  // buildings (every solid footprint), with a light roof edge for depth
  for (const b of colliders.out) {
    const w = b.x1 - b.x0, d = b.z1 - b.z0; if (w < 1.5 || d < 1.5 || w > 60 || d > 60) continue;
    R(b.x0, b.z0, b.x1, b.z1, '#6d6a72'); R(b.x0 + .6, b.z0 + .6, b.x1 - .6, b.z1 - .6, '#8b8790');
  }
  for (const rd of Object.values(rides)) { if (rd.loc) continue; g.strokeStyle = { coaster: '#ff3d8b', flume: '#2bb6d6', slide: '#ffb347', wheel: '#ffd166' }[rd.id] || '#fff'; g.lineWidth = rd.id === 'flume' ? 5 : 3; g.beginPath(); for (let k = 0; k <= 200; k++) { const q = rd.curve.getPointAt(k / 200); k ? g.lineTo(mx(q.x), mz(q.z)) : g.moveTo(mx(q.x), mz(q.z)); } g.stroke(); }
  R(VILLA.x - 14, -11, VILLA.x + 14, 11, '#f1ede4'); R(VILLA.x - 7, -8, VILLA.x + 13, 8, '#e0b23c');
  // shops & labels
  g.font = 'bold 15px "Russo One", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  const icon = (x, z, col, t) => { g.fillStyle = col; g.beginPath(); g.arc(mx(x), mz(z), 11, 0, 7); g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 2.5; g.stroke(); g.fillStyle = '#fff'; g.fillText(t, mx(x), mz(z) + 1); };
  for (const sh of SHOPS) { const d = shopDoors[sh.id]; if (d) icon(d.pos.x, d.pos.z, { gym: '#ff7a45', disco: '#ff3d8b', kiosk: '#2a9d8f', bank: '#1d3557', vip: '#d4a017' }[sh.id] || sh.accent, sh.icon); }
  if (shopDoors.tanke) icon(shopDoors.tanke.pos.x, shopDoors.tanke.pos.z, '#e63946', 'T');
  icon(VILLA.x - 18, 0, '#e0b23c', '★'); icon(812, -40, '#ff3d8b', 'A'); icon(803, 44, '#2bb6d6', 'W'); icon(892, -8, '#4b2a5c', 'G'); icon(856, 22, '#ffd166', 'S'); icon(872, 30, '#2e7d32', 'B'); icon(924, -3, '#ffb347', 'R');
  g.font = 'bold 22px "Russo One", sans-serif'; g.fillStyle = 'rgba(255,255,255,.75)';
  g.fillText('MEER', mx(SHORE + 140), mz(-120)); g.fillText('MEER', mx(SHORE + 260), mz(130)); g.fillText('CHEFVILLA', mx(VILLA.x), mz(-30)); g.fillText('NEON-PARK', mx(865), mz(-36)); g.font = 'bold 14px "Russo One", sans-serif'; g.fillText('Neon-Brücke', mx(SHORE + 195), mz(-18));
}
function drawMap() {
  const p = player.loc !== 'out' ? player.outsidePos.pos : player.mode === 'car' ? cars[playerCarIdx].pos : player.pos;
  const yaw = player.mode === 'car' ? cars[playerCarIdx].heading : player.yaw;
  const sp = player.mode === 'car' ? cars[playerCarIdx].vel.length() : 0; mapZ = damp(mapZ, clamp(1.05 - sp / 90, .55, 1.05), 2, .1);
  const Z = mapZ;
  mg.fillStyle = '#1c5d8c'; mg.fillRect(0, 0, 380, 380);
  mg.save(); mg.beginPath(); mg.arc(190, 190, 188, 0, 7); mg.clip();
  mg.translate(190, 220); mg.rotate(yaw - Math.PI); mg.scale(Z, Z); mg.translate(-mx(p.x), -mz(p.z));
  mg.drawImage(mapBg, 0, 0);
  const dot = (x, z, r, col) => { mg.fillStyle = col; mg.strokeStyle = '#000'; mg.lineWidth = 1.5; mg.beginPath(); mg.arc(mx(x), mz(z), r, 0, 7); mg.fill(); mg.stroke(); };
  if (cop.car?.g.visible) { mg.fillStyle = Math.floor(performance.now() / 160) % 2 ? '#ff2030' : '#2060ff'; mg.beginPath(); mg.arc(mx(cop.car.pos.x), mz(cop.car.pos.z), 6, 0, 7); mg.fill(); }
  if (cop.rowdy && cop.state !== 'idle') { mg.strokeStyle = '#ff7a45'; mg.lineWidth = 3; mg.beginPath(); mg.arc(mx(cop.rowdy.pos.x), mz(cop.rowdy.pos.z), 8, 0, 7); mg.stroke(); }
  for (const c of traffic) { mg.save(); mg.translate(mx(c.pos.x), mz(c.pos.z)); mg.rotate(-c.heading); mg.fillStyle = '#f2f2f2'; mg.fillRect(-2.2, -4.5, 4.4, 9); mg.restore(); }
  for (const c of cars) if (!c.traffic && !(c === cars[playerCarIdx] && player.mode === 'car')) { mg.save(); mg.translate(mx(c.pos.x), mz(c.pos.z)); mg.rotate(-c.heading); mg.fillStyle = c.pickup ? '#ff3d8b' : '#ffd166'; mg.strokeStyle = '#000'; mg.lineWidth = 1; mg.fillRect(-3, -6, 6, 12); mg.strokeRect(-3, -6, 6, 12); mg.restore(); }
  for (const pd of peds) if (pd.ch.root.visible) { const q = pd.ch.root.position; mg.fillStyle = pd.admin ? '#ffd166' : 'rgba(255,255,255,.75)'; mg.fillRect(mx(q.x) - 1.5, mz(q.z) - 1.5, 3, 3); }
  for (const r of net.remotes.values()) { const s3 = r.pres.s; if (!s3 || s3.l !== 'out' || !Array.isArray(s3.p)) continue; dot(+s3.p[0], +s3.p[2], 6, '#19e3c6'); }
  if (job) dot(job.target.x, job.target.z, 9 + Math.sin(performance.now() / 150) * 2, '#ffb347');
  if (waypoint) dot(waypoint.x, waypoint.z, 8 + Math.sin(performance.now() / 150) * 2, '#19e3ff'); if (rp?.at) dot(rp.at.x, rp.at.z, 9 + Math.sin(performance.now() / 150) * 2, rp.phase === 'drop' ? '#ffd23f' : '#19e3ff'); if (rp?.bags) for (const b of rp.bags) dot(b.position.x, b.position.z, 5, '#ffd23f');
  mg.restore();
  const th = yaw - Math.PI, rot = (x, y) => [x * Math.cos(th) - y * Math.sin(th), x * Math.sin(th) + y * Math.cos(th)];
  if (job) { const [vx, vy] = rot(job.target.x - p.x, job.target.z - p.z); const d = Math.hypot(vx, vy); if (d * MAP.s * Z > 150) { mg.fillStyle = '#ffb347'; mg.strokeStyle = '#fff'; mg.lineWidth = 3; mg.beginPath(); mg.arc(190 + vx / d * 160, 190 + vy / d * 160, 10, 0, 7); mg.fill(); mg.stroke(); } }
  mg.strokeStyle = 'rgba(255,255,255,.85)'; mg.lineWidth = 4; mg.beginPath(); mg.arc(190, 190, 186, 0, 7); mg.stroke();
  const [nx, ny] = rot(0, -1); const cx = 190 + nx * 166, cy = 190 + ny * 166;
  mg.fillStyle = '#ff3d8b'; mg.beginPath(); mg.arc(cx, cy, 14, 0, 7); mg.fill(); mg.fillStyle = '#fff'; mg.font = 'bold 16px "Russo One", sans-serif'; mg.textAlign = 'center'; mg.textBaseline = 'middle'; mg.fillText('N', cx, cy + 1);
  // player arrow (always points up)
  mg.save(); mg.translate(190, 220); mg.fillStyle = '#fff'; mg.strokeStyle = '#ff3d8b'; mg.lineWidth = 4; mg.beginPath(); mg.moveTo(0, -16); mg.lineTo(11, 12); mg.lineTo(0, 5); mg.lineTo(-11, 12); mg.closePath(); mg.fill(); mg.stroke(); mg.restore();
}
let mapZ = 1;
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

// ---------------------------------------------------------------- performance: character culling, shadow diet, fps meter, auto quality
const allChars = new Set();
let blobTex = null; const blobMat = () => (blobTex ||= canvasTex(64, 64, (g, w, h) => { const gr = g.createRadialGradient(32, 32, 2, 32, 32, 32); gr.addColorStop(0, 'rgba(0,0,0,.55)'); gr.addColorStop(.6, 'rgba(0,0,0,.3)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(0, 0, w, h); }), BLOB_M ||= new THREE.MeshBasicMaterial({ map: blobTex, transparent: true, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2 }));
let BLOB_M = null; const BLOB_G = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
function addBlob(parent, w, d, y = .03) { if (Q.sh) return null; const b = new THREE.Mesh(BLOB_G, blobMat()); b.scale.set(w, 1, d); b.position.y = y; b.renderOrder = 1; parent.add(b); return b; } // classic mobile-style soft blob shadow on low quality
function regChar(ch) { addBlob(ch.root, 1.1, 1.1); ch.cullKids = [...ch.root.children]; allChars.add(ch); charRoots.add(ch.root); return ch; }
const charRoots = new WeakSet();
// areas: inside a shop only that shop is drawn; outside no shop is drawn, and big static island/city pieces past the fog are skipped.
// Objects are hidden only for the draw call and shown again right after, so game logic never sees a change.
const AREA = { cache: new WeakMap(), statics: null, far: [], n: 0, hid: [] }; window.__AREA = AREA;
const _ab = new THREE.Box3(), _av = new V3(), _asp = new THREE.Sphere();
function areaOf(o) {
  if (o.userData.area !== undefined) return o.userData.area;
  let a = AREA.cache.get(o); if (a !== undefined) return a;
  let lit = false; o.traverse(x => { if (x.isLight) lit = true; });
  if (lit) a = null; // hiding a group with a light inside would change the light count and recompile every shader
  else if (_ab.setFromObject(o).isEmpty()) a = null; else { _ab.getCenter(_av); a = _av.z > 1900 ? Math.round((_av.x - 2000) / 120) : -1; }
  AREA.cache.set(o, a); return a;
}
function areaStatics() {
  AREA.statics = [];
  for (const g of scene.children) if (['world', 'sea', 'funpark', 'statue', 'ownisl', 'spaisl', 'waldisl', 'stage', 'nci'].includes(g.name)) g.traverse(o => {
    if (!o.isMesh || o.isSkinnedMesh || o.userData.dyn || o === g) return;
    if (o.isInstancedMesh) { if (!o.boundingSphere) o.computeBoundingSphere(); _asp.copy(o.boundingSphere); } else { if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere(); _asp.copy(o.geometry.boundingSphere); }
    _asp.applyMatrix4(o.matrixWorld); AREA.statics.push({ o, c: _asp.center.clone(), r: _asp.radius });
  });
}
function areaHide() {
  const hid = AREA.hid; hid.length = 0; if (!started || AREA.off) return hid;
  const r = player.loc !== 'out' && rooms[player.loc], ri = r ? (r.base.z > 1900 ? Math.round((r.base.x - 2000) / 120) : null) : -1;
  if (ri === null) return hid; // a room that is not in the shop row: draw everything as before
  for (const o of scene.children) {
    if (!o.visible || o.isLight || o.isCamera || charRoots.has(o)) continue;
    let a; const gm = !o.children.length && o.geometry;
    if (gm) { if (!gm.boundingSphere) gm.computeBoundingSphere(); }
    if (gm && gm.boundingSphere.radius < 60) a = o.position.z > 1900 ? Math.round((o.position.x - 2000) / 120) : -1; // small loose things (smoke, items, flames) can move between areas
    else a = areaOf(o);
    if (a === null || a === ri) continue;
    o.visible = false; hid.push(o);
  }
  if (ri === -1) {
    if (!AREA.statics) areaStatics();
    if (AREA.n++ % 10 === 0) { const cam = camera.position, lim = (scene.fog?.far ?? 480) + 15; AREA.far.length = 0; for (const s of AREA.statics) if (s.c.distanceTo(cam) - s.r > lim) AREA.far.push(s.o); }
    for (const o of AREA.far) if (o.visible) { o.visible = false; hid.push(o); }
  }
  return hid;
}
const _frus = new THREE.Frustum(), _pm2 = new THREE.Matrix4(), _cs = new THREE.Sphere();
// figures: hidden when off screen, too far or in another room; far ones (> LOD_FAR m) swap to the one-mesh version;
// only the nearest SHADOW_N cast real shadows (the rest keep their blob shadow); animation runs only for shown figures, far ones less often
const LOD_FAR = 25, SHADOW_N = 6, _shadowList = [];
function animDt(ch, dt) {
  if (ch.player || !(dt > 0)) return dt;
  if (ch.culled) { ch.acc = 0; return 0; }
  const d = ch.camD ?? 0, every = d < LOD_FAR ? 1 : d < 60 ? 2 : 4;
  ch.acc = (ch.acc || 0) + dt; ch.fc = ((ch.fc ?? Math.floor(Math.random() * 4)) + 1) % every; if (ch.fc) return 0;
  const st = Math.min(ch.acc, .25); ch.acc = 0; return st;
}
function setCharFar(ch, far) {
  if (!!ch.far === far) return; ch.far = far;
  for (const o of ch.parts) { if (far) { o.userData.v0 = o.visible; o.visible = false; } else o.visible = o.userData.v0 ?? true; }
  ch.lodMesh.visible = far;
}
function setCharShadow(ch, on) {
  if (ch.shadowOn === on) return; ch.shadowOn = on;
  ch.shadowMeshes ||= ch.cullKids.flatMap(k => { const a = []; k.traverse(o => { if (o.isMesh && o.castShadow && o !== ch.lodMesh) a.push(o); }); return a; });
  for (const o of ch.shadowMeshes) o.castShadow = on;
}
function cullChars() {
  camera.updateMatrixWorld(); _pm2.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); _frus.setFromProjectionMatrix(_pm2);
  const cam = camera.position, far2 = Q.cull * Q.cull, inRoom = player.loc !== 'out' && rooms[player.loc], rb = inRoom && rooms[player.loc].base;
  _shadowList.length = 0;
  for (const ch of allChars) {
    const r = ch.root; if (!r.parent) { allChars.delete(ch); continue; }
    if (ch.player) { for (const k of ch.cullKids) k.visible = true; ch.culled = false; ch.camD = 0; if (ch.lodMesh) setCharFar(ch, false); continue; }
    r.getWorldPosition(_cs.center); _cs.center.y += .9; _cs.radius = 1.4;
    const d2 = _cs.center.distanceToSquared(cam); ch.camD = Math.sqrt(d2);
    const sameArea = inRoom ? Math.abs(_cs.center.x - rb.x) < 58 && Math.abs(_cs.center.z - rb.z) < 58 : _cs.center.z < 1900;
    const show = sameArea && d2 < far2 && _frus.intersectsSphere(_cs);
    if (show && ch.lodMesh) setCharFar(ch, ch.camD > (ch.far ? LOD_FAR - 2 : LOD_FAR + 2) && (!ch.look || ch.look === '|normal'));
    if (show) _shadowList.push(ch); else setCharShadow(ch, false);
    if (show === !ch.culled) continue; ch.culled = !show; for (const k of ch.cullKids) k.visible = show;
  }
  if (renderer.shadowMap.enabled) { _shadowList.sort((a, b) => a.camD - b.camD); _shadowList.forEach((ch, k) => setCharShadow(ch, k < SHADOW_N && !ch.far)); }
}

// static batching: thousands of small city meshes -> a few hundred merged meshes (one per material and 64 m tile)
function mergeStatic(root) {
  root.updateMatrixWorld(true); const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const groups = new Map(), victims = [], m = new THREE.Matrix4(), c = new V3();
  root.traverse(o => {
    if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh || o.userData.dyn || !o.geometry?.attributes?.position) return;
    if (Array.isArray(o.material) && !(o.geometry.index && o.geometry.groups.length)) return;
    for (let x = o; x && x !== root; x = x.parent) if (!x.visible || x.userData.dyn) return;
    const g = o.geometry, at = Object.keys(g.attributes).filter(k => ['position', 'normal', 'uv', 'color'].includes(k)).sort().join(',');
    if (!at.includes('normal')) return;
    m.multiplyMatrices(inv, o.matrixWorld); if (m.determinant() < 0) return; // mirrored: winding would flip
    if (!g.boundingSphere) g.computeBoundingSphere(); c.copy(g.boundingSphere.center).applyMatrix4(o.matrixWorld);
    const tile = `${Math.floor(c.x / 64)}|${Math.floor(c.z / 64)}`;
    const parts = Array.isArray(o.material) ? o.geometry.groups.map(gr => [o.material[gr.materialIndex], gr]) : [[o.material, null]];
    if (parts.some(([mt]) => !mt)) return; const mm = m.clone();
    for (const [mt, gr] of parts) {
      const key = `${mt.uuid}|${o.castShadow ? 1 : 0}${o.receiveShadow ? 1 : 0}|${at}|${o.renderOrder}|${tile}`;
      let e = groups.get(key); if (!e) groups.set(key, e = { mat: mt, cs: o.castShadow, rs: o.receiveShadow, ro: o.renderOrder, list: [], at: at.split(',') });
      e.list.push([o, mm, gr]);
    }
  });
  let made = 0, removed = 0;
  for (const e of groups.values()) {
    if (e.list.length < 2 && !e.list[0][2] && !Array.isArray(e.list[0][0].material)) continue;
    const geos = e.list.map(([o, mm, gr]) => { let g = o.geometry.clone(); if (gr) g.setIndex(new THREE.BufferAttribute(g.index.array.slice(gr.start, gr.start + gr.count), 1)); for (const k of Object.keys(g.attributes)) if (!e.at.includes(k)) g.deleteAttribute(k); g.morphAttributes = {}; if (!g.index) { const n = g.attributes.position.count, idx = new (n > 65535 ? Uint32Array : Uint16Array)(n); for (let i = 0; i < n; i++) idx[i] = i; g.setIndex(new THREE.BufferAttribute(idx, 1)); } g.clearGroups(); return g.applyMatrix4(mm); });
    const merged = mergeGeometries(geos, false); geos.forEach(g => g.dispose()); if (!merged) continue;
    const mesh = new THREE.Mesh(merged, e.mat); mesh.castShadow = e.cs; mesh.receiveShadow = e.rs; mesh.renderOrder = e.ro; mesh.matrixAutoUpdate = false; root.add(mesh); made++;
    for (const [o] of e.list) if (o.parent) { o.parent.remove(o); removed++; }
  }
  // drop groups left empty
  const empty = []; root.traverse(o => { if (o !== root && !o.isMesh && o.children.length === 0 && (o.type === 'Group' || o.type === 'Object3D')) empty.push(o); }); empty.forEach(o => o.parent?.remove(o));
  return [removed, made];
}
function optimizeScene() { // tiny props don't need to cast shadows: fewer draw calls in the shadow pass
  const sp = new THREE.Sphere();
  scene.traverse(o => { if (!o.isMesh || o.isSkinnedMesh || !o.castShadow) return; if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere(); sp.copy(o.geometry.boundingSphere); const sc = o.getWorldScale(_t).x; if (sp.radius * sc < 1.2) o.castShadow = false; });
  { // find what moves in the fun park: run the animations a few times and compare
    const fp = scene.children.find(r => r.name === 'funpark');
    if (fp) {
      const markDeep = v => { if (v?.isObject3D) v.traverse(o => o.userData.dyn = true); else if (Array.isArray(v)) v.forEach(markDeep); };
      for (const rd of Object.values(rides)) for (const v of Object.values(rd)) markDeep(v);
      fp.updateMatrixWorld(true); const snap = new Map(); fp.traverse(o => { if (o.isMesh) snap.set(o, o.matrixWorld.clone()); });
      const savedLoc = player.loc; for (let k = 1; k <= 4; k++) for (const f of spinners) try { f(.37, 10 + k * 1.3); } catch (e) { }
      fp.updateMatrixWorld(true); for (const [o, mw] of snap) if (!o.matrixWorld.equals(mw)) o.userData.dyn = true; player.loc = savedLoc;
    }
  }
  for (const r of scene.children) if (['world', 'sea', 'funpark', 'statue', 'ownisl', 'spaisl', 'waldisl', 'stage', 'nci'].includes(r.name)) { const [x, y] = mergeStatic(r); console.info(`merge ${r.name}: ${x} -> ${y}`); }
  scene.traverse(o => { if (o.isMesh && !o.geometry.boundingSphere) o.geometry.computeBoundingSphere(); });
}
const perf = { acc: 0, n: 0, fps: 60, low: 0, high: 0, level: 0, show: (() => { try { return localStorage.getItem('inc-fps') !== '0'; } catch (e) { return true; } })() };
function fpsTick(dt) {
  perf.acc += dt; perf.n++; if (perf.acc < .5) return;
  perf.fps = perf.n / perf.acc; perf.acc = 0; perf.n = 0;
  const el = $('fps'); if (el) { el.style.display = perf.show && started ? 'block' : 'none'; el.textContent = `${Math.round(perf.fps)} FPS`; el.style.color = perf.fps >= 50 ? '#7dffb0' : perf.fps >= 30 ? '#ffd23f' : '#ff6b6b'; }
  if (!started || document.hidden || bench.on) return;
  const want = qName === 'ultra' ? 50 : 35;
  if (perf.fps < want) { perf.low += .5; perf.high = 0; } else if (perf.fps > want + 15) { perf.high += .5; perf.low = 0; } else { perf.low = perf.high = 0; }
  if (perf.low >= 4 && perf.level < 3) { perf.level++; perf.low = 0; perf.lastDrop = performance.now(); applyPerfLevel(true); }
  else if (perf.high >= 45 && perf.level > 0 && performance.now() - (perf.lastDrop || 0) > 120000) { perf.level--; perf.high = 0; applyPerfLevel(false); }
}
function applyPerfLevel(down) { // 0 = full quality … 3 = lightest the current setting allows
  // first drop the expensive effects, resolution last and never below the screen's own pixels (faces stay sharp)
  const base = Math.min(devicePixelRatio, Q.pr), pr = perf.level >= 3 ? Math.max(Math.min(1, base), base * .75) : perf.level >= 2 ? Math.max(Math.min(1, base), base * .87) : base;
  renderer.setPixelRatio(pr); resize();
  if (gtao) gtao.enabled = perf.level === 0;
  sun.shadow.mapSize.setScalar(perf.level >= 1 && Q.sh > 2048 ? 2048 : Q.sh || 512); if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
  if (down && perf.level === 1) toast('Grafik automatisch angepasst, damit es flüssig bleibt', '#19e3c6');
}
function gpuHint() {
  try {
    const gl = renderer.getContext(), ext = gl.getExtension('WEBGL_debug_renderer_info'); const name = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    perf.gpu = name;
    const soft = /swiftshader|basic render|llvmpipe|software/i.test(name), igpu = /intel|uhd|iris|radeon\(tm\) graphics|radeon graphics|vega \d+ graphics/i.test(name) && !/arc a\d/i.test(name);
    if (soft) toast('⚠️ Dein Browser zeichnet ohne Grafikkarte (Hardwarebeschleunigung aus). In den Browser-Einstellungen „Grafikbeschleunigung verwenden“ einschalten und neu starten.', '#ff6b6b');
    else if (igpu && /Windows/.test(navigator.userAgent)) toast('💡 Dein Browser nutzt den Onboard-Grafikchip. Hast du eine Gaming-Grafikkarte? Windows-Einstellungen › System › Anzeige › Grafik › Browser auf „Hohe Leistung“.', '#ffd23f');
  } catch (e) { }
}
function frame() {
  const fT0 = performance.now(); if (bench.on) benchBegin();
  const raw = clock.getDelta(); let left = Math.min(raw, .1); const dt = left; fpsTick(dt);
  pollPad();
  if (started && !AREA.pause) { let n = 0; while (left > 1e-4 && n++ < 4) { const h = Math.min(left, 1 / 30); stepPhysics(h); left -= h; } stepWorld(dt); }
  if (bench.on) benchCam(dt);
  cullChars();
  const hid = areaHide(); const fT1 = performance.now();
  if (composer) { grade.uniforms.uTime.value = performance.now() % 1000; composer.render(); } else renderer.render(scene, camera);
  for (const o of hid) o.visible = true;
  if (bench.on) benchEnd(raw, fT1 - fT0, performance.now() - fT0);
  requestAnimationFrame(frame);
}
// physics (cars, traffic, walking, rides) runs in fixed small steps; everything else once per frame
function step(dt) { stepPhysics(dt); stepWorld(dt); }
function stepPhysics(dt) {
  const me = player;
  // player car
  const pc = cars[playerCarIdx];
  const driving = me.mode === 'car' && !menuOpen && !action && !frozenMe();
  const inp = driving ? { rise: K(' '), sink: K('q', 'control'), up: K('w', 'arrowup'), down: K('s', 'arrowdown'), left: K('a', 'arrowleft'), right: K('d', 'arrowright'), hand: K(' '), nitro: K('shift', 'ShiftLeft') } : { hand: me.mode === 'car' };
  if (me.mode === 'car') knockProps(pc, dt); else knockProps({ vel: new V3(), pos: me.pos, heading: 0 }, dt);
  for (const c of cars) if (!c.traffic) { if (c === pc && me.mode === 'car') updateCar(c, dt, inp); else if (c.vel.lengthSq() > .01) updateCar(c, dt, { hand: true }); }
  if (!net.state.frozen) for (const c of traffic) updateTraffic(c, dt); updateCops(dt);
  for (const c of cars) syncCar(c);
  // drift score
  if (me.mode === 'car' && pc.drift > 4 && pc.vel.length() > 8) { driftScore += pc.drift * dt * 10; driftShow = 1.2; }
  else if (driftShow > 0) { driftShow -= dt; if (driftShow <= 0) { if (driftScore > 150) { const bonus = Math.round(driftScore / 50); stats.cash += bonus; stats.fun = Math.min(100, stats.fun + 2); toast(`Drift! ${Math.round(driftScore)} Punkte · +${bonus} €`, '#ff3d8b'); } driftScore = 0; } }
  // player on foot
  if (ride) updateRide(dt); else if (mini) me.ch.play('idle'); else if (me.mode === 'foot') updateFoot(dt);
  else { me.pos.copy(pc.pos); }
}
function stepWorld(dt) {
  const me = player, pc = cars[playerCarIdx];
  if (me.mode !== 'foot' && me.seat) standUp(); if (me.mode !== 'foot' && me.consume) me.consume = null;
  updateConsume(dt); updateOwner(dt); updateSpa(dt); updateFood(dt); updateDealer(dt); updateSites(dt); updatePuffs(dt); puffCheck(me.ch);
  me.ch.root.position.set(me.pos.x, me.y, me.pos.z); me.ch.root.rotation.y = me.yaw + CHAR_ROT; me.ch.mixer.update(dt);
  if (!net.state.frozen) { updatePeds(dt); for (const n of roomNPCs) n.mixer.update(dt); }
  updateThrow(dt); updateParkour(dt); updateAtmosphere(dt); updateWald(dt); updateTVStation(dt); updateKino(dt); updateWache(dt); updateNci(dt); updateGear(dt); updateTalk(dt); updateRp(dt); updateStage(dt); updateIce(); updateSea(dt); updateWater(dt); updateAutoEvents(dt); updatePark(dt); updateTV();
  if (!!SKINS[mySkin()]?.suit !== !!me.ch.suit && (REAL.m.length + REAL.f.length)) rebuildPlayer();
  player.ch.setLook(mySkin(), frozenMe()); player.ch.setScarf(myScarf && hasScarf()); setAccOn(player.ch, accStr());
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
  if (drunk > 8) { const t = performance.now() / 1000, k = Math.min(1, drunk / 100); camera.rotation.z += Math.sin(t * .9) * .06 * k; camera.position.y += Math.sin(t * 1.3) * .15 * k; }
  { const bl = drunk > 40 ? ((drunk - 40) / 60 * 1.6).toFixed(2) : 0; if (bl !== (window._blur ?? 0)) { window._blur = bl; renderer.domElement.style.filter = bl ? `blur(${bl}px) saturate(${1 + bl * .2})` : ''; } }
  currentInteract = findInteract();
  updateNet(dt);
  hudT += dt; if (hudT > .1) { hudT = 0; updateHUD(); drawMap(); }
}


// ---------------------------------------------------------------- benchmark (?bench)
// Budgets: limits per frame that the game should stay under on the "Mittel" setting. Checked at the end of every bench run.
const BUDGET = { calls: 900, tris: 2.5e6, anim: 30, js: 6, fps1: 50 };
const bench = { on: false, t: 0, warm: 2.5, dur: 30, rows: [], phase: '', mixers: new Set() };
function benchStart() {
  started = true; $('start').style.display = 'none'; $('hud').style.display = 'block';
  initAudio(); if (audio.ctx) audio.muted = true; clock.getDelta(); // no network: a bench run never joins the live world
  try { const gl = renderer.getContext(), ext = gl.getExtension('WEBGL_debug_renderer_info'); perf.gpu = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER); } catch (e) { perf.gpu = '?'; }
  if (player.mode === 'car') toggleCar(); player.mode = 'foot'; player.ch.root.visible = false;
  perf.level = 0; applyPerfLevel(false); renderer.info.autoReset = false;
  const el = document.createElement('div'); el.id = 'benchBox'; el.style.cssText = 'position:fixed;left:50%;top:12px;transform:translateX(-50%);z-index:99;background:rgba(10,8,20,.88);color:#fff;font:600 14px system-ui;padding:10px 16px;border-radius:12px;border:2px solid #19e3c6;max-width:94vw;text-align:center;white-space:pre-wrap';
  el.textContent = '⏱ Benchmark läuft … bitte nichts drücken'; document.body.appendChild(el); bench.el = el;
  bench.on = true; bench.t = -bench.warm; window.__benchT = () => bench.t; window.__benchN = () => bench.rows.length;
}
function benchBegin() { renderer.info.reset(); bench.mixers.clear(); }
// route: 0-10 s flight over the city, 10-20 s drive through traffic, 20-30 s inside the cinema
function benchCam(dt) {
  bench.t += dt; const t = Math.max(0, bench.t), me = player, pc = cars[0];
  if (t < 10) {
    if (me.loc !== 'out') applyLocation('out'); bench.phase = 'Stadt';
    const k = t / 10, x = -150 + k * 230, z = -110 + k * 70;
    me.pos.set(x + 20, 0, z + 25); camera.position.set(x, 16 - k * 8, z); camera.lookAt(x + 40, 2, z + 50);
  } else if (t < 20) {
    if (me.loc !== 'out') applyLocation('out'); bench.phase = 'Fahrt';
    const k = (t - 10) / 10, x = -160 + k * 260; // 26 m/s along the main road, among the traffic
    pc.pos.set(x, pc.pos.y, 3.5); pc.heading = Math.PI / 2; pc.vel.set(0, 0, 0); syncCar(pc);
    me.pos.set(x, 0, 3.5); camera.position.set(x - 9, 3.6, 3.5); camera.lookAt(x + 12, 1.2, 3.5);
  } else {
    if (me.loc !== 'kino') { applyLocation('kino'); me.pos.copy(rooms.kino.spawn); } bench.phase = 'Laden';
    const r = rooms.kino, a = Math.PI + Math.sin((t - 20) / 10 * Math.PI) * 1.1, p = r.spawn;
    camera.position.set(p.x, 1.7, p.z); camera.lookAt(p.x + Math.sin(a) * 10, 1.5, p.z + Math.cos(a) * 10);
  }
  camera.fov = 62; camera.updateProjectionMatrix();
}
function benchEnd(dt, upd, js) {
  if (bench.t < 0) return;
  const i = renderer.info.render; bench.rows.push({ dt, upd, js, calls: i.calls, tris: i.triangles, anim: bench.mixers.size, ph: bench.phase, t: bench.t });
  if (bench.t >= bench.dur) benchReport();
}
function benchReport() {
  bench.on = false; renderer.info.autoReset = true;
  const R = bench.rows, n = R.length, avg = f => R.reduce((s, r) => s + f(r), 0) / n, max = f => R.reduce((m, r) => Math.max(m, f(r)), 0);
  const fps = n / R.reduce((s, r) => s + r.dt, 0), worst = R.map(r => r.dt).sort((a, b) => b - a), k1 = Math.max(1, Math.round(n / 100));
  const low1 = 1 / (worst.slice(0, k1).reduce((s, v) => s + v, 0) / k1);
  const ph = ['Stadt', 'Fahrt', 'Laden'].map(p => { const q = R.filter(r => r.ph === p); return `${p} ${Math.round(q.length / q.reduce((s, r) => s + r.dt, 0) || 0)}`; }).join(' / ');
  const v = { fps, low1, calls: avg(r => r.calls), callsMax: max(r => r.calls), tris: avg(r => r.tris), trisMax: max(r => r.tris), js: avg(r => r.js), upd: avg(r => r.upd), jsMax: max(r => r.js), jsAt: (() => { const r = R.reduce((a, b) => b.js > a.js ? b : a, R[0]); return `${r.ph} ${r.t.toFixed(1)} s`; })(), anim: avg(r => r.anim), animMax: max(r => r.anim) };
  const M = x => (x / 1e6).toFixed(2) + ' M';
  const line = `BENCH ${Q.name} ${innerWidth}x${innerHeight}@${renderer.getPixelRatio()} | FPS Ø ${v.fps.toFixed(1)} · 1%-Low ${v.low1.toFixed(1)} (${ph}) | Draw Calls Ø ${Math.round(v.calls)} max ${v.callsMax} | Dreiecke Ø ${M(v.tris)} max ${M(v.trisMax)} | JS Ø ${v.js.toFixed(1)} ms (Update ${v.upd.toFixed(1)}) max ${v.jsMax.toFixed(1)} bei ${v.jsAt} | Figuren animiert Ø ${Math.round(v.anim)} max ${v.animMax} | GPU ${perf.gpu}`;
  const over = [];
  if (v.callsMax > BUDGET.calls) over.push(`Draw Calls ${v.callsMax} > ${BUDGET.calls}`);
  if (v.trisMax > BUDGET.tris) over.push(`Dreiecke ${M(v.trisMax)} > ${M(BUDGET.tris)}`);
  if (v.animMax > BUDGET.anim) over.push(`animierte Figuren ${v.animMax} > ${BUDGET.anim}`);
  if (v.js > BUDGET.js) over.push(`JS ${v.js.toFixed(1)} ms > ${BUDGET.js} ms`);
  if (v.low1 < BUDGET.fps1) over.push(`1%-Low ${v.low1.toFixed(0)} < ${BUDGET.fps1} FPS`);
  const soft = /swiftshader|basic render|llvmpipe|software/i.test(perf.gpu || ''), weak = /intel|uhd|iris/i.test(perf.gpu || '');
  const full = line + (over.length ? `\n⚠️ Über Budget: ${over.join(', ')}` : '\n✅ Alle Budgets eingehalten') + (soft ? '\n⚠️ Browser rendert OHNE Grafikkarte (Software)!' : weak ? '\n⚠️ Browser nutzt den Onboard-Grafikchip, nicht die RTX!' : '');
  console.log(full); window.__bench = { line, v, over, budget: BUDGET };
  bench.el.textContent = full; bench.el.style.borderColor = over.length ? '#ffb347' : '#7dffb0';
  const b = document.createElement('button'); b.textContent = '📋 Kopieren'; b.style.cssText = 'display:block;margin:8px auto 0;padding:6px 14px;border-radius:8px;border:0;font:700 14px system-ui;cursor:pointer';
  b.onclick = () => navigator.clipboard?.writeText(full).then(() => b.textContent = '✓ Kopiert'); bench.el.appendChild(b);
}

// ---------------------------------------------------------------- boot
async function boot() {
  await document.fonts?.load?.('40px "Russo One"').catch(() => { });
  await loadModels(); await loadPeople();
  initFacades();
  buildWorld();
  buildInteriors();
  foodRooms();
  p9Rooms();
  aptRooms();
  tvRooms();
  jobRoom();
  kinoRoom();
  wacheRoom();
  nciRooms();
  buildJail();
  buildSea();
  buildFunPark();
  buildVipLounge();
  buildStatue();
  buildOwnerIsland();
  buildSpaIsland();
  buildWald();
  buildStage();
  buildNci();
  buildParkour();
  // the player's car and a few parked cars
  makeCar('sports', '#b3121b', -30, 3.5, Math.PI / 2);
  makeCar('sports', '#f2b705', -S - 24, -RW - 1.2 + 9.5, Math.PI / 2).fuel = 25;
  makeCar('car_purple', '#1e3a8a', S + 8 + 3.5, S + 30, 0).fuel = 50;
  makeCar('car_green', '#e9e9e9', -2 * S + 3.5, -S + 20, Math.PI).fuel = 30;
  { const pk = makeCar('pickup', '#101318', 700, 26, -Math.PI / 2); pk.pickup = true; pk.fuel = 60; }
  loadMyCar();
  lateCarFns.forEach(f => f());
  spawnTraffic(Q.traffic);
  spawnPeds(Q.peds);
  optimizeScene();
  player.ch = makeCharacter(null, Math.random, myGender); player.ch.player = true; player.ch.root.visible = false; player.ch.play('idle');
  player.pos.copy(cars[0].pos); camYaw = cars[0].heading;
  player.outsidePos = { pos: shopDoors.bank.pos.clone(), yaw: 0 };
  buildAtmosphere(); setupPost(); applyOutdoor();
  drawMapBg(); updateHUD();
  if (BENCH_ON) await warmUp(); else setTimeout(warmUp, 200); // the bench measures a warmed-up game; normal players can start right away
  const btn = $('play'); btn.disabled = false; btn.textContent = 'Spielen'; if (BENCH_ON) setTimeout(start, 300);
  if (failed.length) toast(`${failed.length} Modelle fehlen, Platzhalter aktiv`);
  window.__game = { GEAR, toggleBoard, toggleCarFly, buyCar, waterAt, NCI, renderPhone, codePad, setJail, freeJail, jailTick, isInsult, censor, insultStrike, adminCop, hostCopJail, MY_KEY, wache, cop, startRowdy, traffic, updateCops, kino, kinoNow, kinoMenu, sitDown, seats, FILMS, stage, stageShow, berlinNow, STAGE, talkTo, nearestPed, rpStart, rpStop, get rp() { return rp; }, jobMenu, findInteract, peds, watchTV, closeTV, forecast, cityNews, tvst, waldFx, WALD, aptMenu, enterApt, siteProg, get ownedApts() { return ownedApts; }, buyCar, tuneMenu, setCarModel, applyTune, clothMenu, accMenu, setAccOn, accStr, payAny, TUNE_PADS, get ownedCars() { return ownedCars; }, puffs, spa, waiters, enterShop, get shopDoors() { return shopDoors; }, get drunk() { return drunk; }, broadcastState, cullChars, colliders, pushOut, ISL, POSES, ACTS, seats, sitDown, standUp, consume, interactsLabel: s => (interacts.find(i => i.seat && i.pos === s.pos) || {}).label || '', startFilm, get rooms() { return rooms; }, renderer, setCam: (p, l) => { camOverride = p ? { pos: new V3(...p), look: new V3(...l) } : null; }, perf, PK, setSkin: k => { ownSkin = k; }, setScarf: v => { myScarf = v; }, teleportSpot, playArcade, vipEnter, togglePhone, applyLocation, get wetStreaks() { return wetStreaks; }, updateAtmosphere, atmo, get composer() { return composer; }, throwNow, cycleThrow, projs, isVip, get throwIdx() { return throwIdx; }, voice, rides, startRide, startMini, endMini, get ride() { return ride; }, get mini() { return mini; }, props, net, setEvent, broadcastState, onPeers, updateNetUI, applyAdminState, teleportTo, toggleFly, player, cars, stats, rooms, enterShop, exitShop, toggleCar, step, keys, peds, traffic, failed, camera, scene, renderer, shopDoors, setStarted: v => started = v };
}
// compile every shader (outside fog, no fog in shops, misty fog) and upload every texture while the start screen shows,
// so walking into a shop does not freeze for a moment
async function warmUp() {
  try {
    const f0 = scene.fog, t0 = performance.now();
    for (const f of [outFog, null, new THREE.FogExp2('#000000', .01)]) { scene.fog = f; const w = renderer.compileAsync(scene, camera); scene.fog = f0; await w; } // shaders are picked right away, the fog switch never reaches a drawn frame
    const seen = new Set(); scene.traverse(o => { for (const m of [].concat(o.material || [])) for (const k of ['map', 'normalMap', 'emissiveMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'alphaMap', 'bumpMap']) { const t = m[k]; if (t && !t.isRenderTargetTexture && t.image) seen.add(t); } });
    const list = [...seen]; for (let k = 0; k < list.length; k += 12) { for (const t of list.slice(k, k + 12)) try { renderer.initTexture(t); } catch (e) { } await new Promise(r => setTimeout(r, 0)); } // a few per pause, so the game keeps running
    console.info(`warmup ${Math.round(performance.now() - t0)} ms, ${renderer.info.programs.length} shaders, ${seen.size} textures`);
  } catch (e) { console.warn('warmup', e); }
}
function start() {
  if (started || $('play').disabled) return;
  if (BENCH_ON) return benchStart();
  started = true; $('start').style.display = 'none'; $('hud').style.display = 'block'; if (!perf.hinted) { perf.hinted = true; setTimeout(gpuHint, 2500); }
  initAudio(); clock.getDelta(); updateNetUI();
  toast("Willkommen in iron´s neon city! Fahr los mit W, drifte mit der Leertaste.");
  initNet();
}
$('play').addEventListener('click', start);
addEventListener('keydown', e => { if (!started && e.key === 'Enter') start(); });
boot().catch(e => { console.error(e); $('play').textContent = 'Fehler: ' + e.message; });
requestAnimationFrame(frame);
