/*
 * Partscope (formerly Offline CAD Viewer)
 * Copyright (C) 2026 Noel Chan
 *
 * This program is free software: you can redistribute it and/or modify it under the terms of the
 * GNU General Public License as published by the Free Software Foundation, either version 3 of the
 * License, or (at your option) any later version. This program is distributed in the hope that it
 * will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or
 * FITNESS FOR A PARTICULAR PURPOSE. See the GNU General Public License for more details.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { PLYLoader } from 'three/addons/loaders/PLYLoader.js';
import { ThreeMFLoader } from 'three/addons/loaders/3MFLoader.js';
import { unzipSync, zipSync } from 'three/addons/libs/fflate.module.js';
import { MeshBVH, acceleratedRaycast } from 'three-mesh-bvh';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { combinedProps, enclosedAir, airMesh } from './massprops.js';
import { creasedMesh } from './mesh.js';
import { cutPart, insideCut, cutCorners, cutLines, CutFace } from './section.js';

const APP_VERSION = __APP_VERSION__;
const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));

// ---------------------------------------------------------------- settings
const DEFAULTS = { haptics: true, theme: 'system', up: 'z', quality: 'normal', fileColors: true, display: 'shaded-edges', projection: 'persp', rotation: 'turntable', sidebar: true, sideWidth: 280, modelColor: '#b4bac2', material: 'al-cast', customDensity: 2.7,
  shot: { scale: 2, format: 'png', quality: 0.92, bg: 'theme', measures: true } };
const settings = Object.assign({}, DEFAULTS);
try { Object.assign(settings, JSON.parse(localStorage.getItem('ocv-settings') || '{}')); } catch (e) { /* storage unavailable */ }
settings.shot = Object.assign({}, DEFAULTS.shot, settings.shot || {});
const IS_ANDROID = /Android/i.test(navigator.userAgent);
// Host shells: the Windows app (Tauri exposes window.__TAURI__) and the Android app (WebView exposes window.OcvAndroid).
const ANDROID_HOST = window.OcvAndroid || null;
const TAURI = window.__TAURI__ && window.__TAURI__.core ? window.__TAURI__ : null;
const EDITION = TAURI ? 'windows' : ANDROID_HOST ? 'android' : /^https?:$/.test(location.protocol) ? 'web-online' : 'web-file';
const WEB_URL = 'https://noelchan127.github.io/partscope/';
const mqMobile = window.matchMedia('(max-width: 760px)');
// A phone on its side: too little room for the side panel, so it starts closed there. Opening it is not remembered.
const mqShort = window.matchMedia('(min-width: 761px) and (max-height: 480px) and (pointer: coarse)');
let shortSide = false;
function saveSettings() { try { localStorage.setItem('ocv-settings', JSON.stringify(settings)); } catch (e) { /* ignore */ } }

const QUALITY = {
  coarse: { linearUnit: 'millimeter', linearDeflectionType: 'bounding_box_ratio', linearDeflection: 0.004, angularDeflection: 0.8 },
  normal: { linearUnit: 'millimeter', linearDeflectionType: 'bounding_box_ratio', linearDeflection: 0.001, angularDeflection: 0.5 },
  fine: { linearUnit: 'millimeter', linearDeflectionType: 'bounding_box_ratio', linearDeflection: 0.0003, angularDeflection: 0.25 },
};
const FORMATS = {
  step: 'occt', stp: 'occt', iges: 'occt', igs: 'occt', brep: 'occt', brp: 'occt',
  stl: 'stl', obj: 'obj', ply: 'ply', '3mf': '3mf',
};
const FORMAT_NAMES = { step: 'STEP', stp: 'STEP', iges: 'IGES', igs: 'IGES', brep: 'BREP', brp: 'BREP', stl: 'STL', obj: 'OBJ', ply: 'PLY', '3mf': '3MF' };

// ---------------------------------------------------------------- theme
const mqDark = window.matchMedia('(prefers-color-scheme: dark)');
function effectiveTheme() { return settings.theme === 'system' ? (mqDark.matches ? 'dark' : 'light') : settings.theme; }
function cssVar(n) { return getComputedStyle(document.documentElement).getPropertyValue(n).trim(); }
function applyTheme() {
  document.documentElement.dataset.theme = effectiveTheme();
  $$('[data-theme-opt]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.themeOpt === settings.theme)));
  const tu = document.querySelector('#btn-theme use');
  if (tu) tu.setAttribute('href', effectiveTheme() === 'dark' ? '#i-sun' : '#i-moon');
  if (window.__ocvReady) { updateDisplayMaterials(); requestRender(); }
  if (ANDROID_HOST) { try { ANDROID_HOST.setBarsDark(effectiveTheme() === 'dark', cssVar('--panel')); } catch (e) { /* older app */ } }
  // "System" must not force the window either way, or the app would no longer hear when Windows changes.
  if (TAURI) TAURI.core.invoke('set_theme', { dark: settings.theme === 'system' ? null : settings.theme === 'dark' }).catch(() => {});
}
mqDark.addEventListener('change', () => { if (settings.theme === 'system') applyTheme(); });
applyTheme();

// ---------------------------------------------------------------- renderer / scene
THREE.Mesh.prototype.raycast = acceleratedRaycast;
const viewport = $('#viewport');
const canvas = $('#c');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, stencil: true, powerPreference: 'high-performance' });
} catch (e) {
  const card = document.querySelector('#empty .card');
  if (card) card.innerHTML = '<h2>3D graphics are not available</h2><p>This device or browser has WebGL turned off or unsupported, so models cannot be shown. Try updating the graphics driver or browser, or turning on hardware acceleration in the browser settings.</p>';
  throw e;
}
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.localClippingEnabled = true;
renderer.setClearColor(0x000000, 0);

const scene = new THREE.Scene();
let envTarget = null;
function makeEnvironment() {
  const pmrem = new THREE.PMREMGenerator(renderer), room = new RoomEnvironment();
  if (envTarget) envTarget.dispose();
  envTarget = pmrem.fromScene(room, 0.04);
  scene.environment = envTarget.texture;
  room.dispose(); pmrem.dispose();
}
makeEnvironment();
scene.environmentIntensity = 0.75;
// The graphics driver can restart, or a phone can drop the 3D view while the app is in the background. three.js
// uploads the model again by itself, but not the generated lighting, and nothing would ask for a new frame.
canvas.addEventListener('webglcontextrestored', () => { makeEnvironment(); requestRender(); });
const headlight = new THREE.DirectionalLight(0xffffff, 1.4);
scene.add(headlight, headlight.target);
scene.add(new THREE.HemisphereLight(0xffffff, 0x8890a0, 0.5));

const modelRoot = new THREE.Group();
const overlayRoot = new THREE.Group();
scene.add(modelRoot, overlayRoot);

const persp = new THREE.PerspectiveCamera(40, 1, 0.1, 1000);
const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, -1000, 1000);
let camera = settings.projection === 'ortho' ? ortho : persp;
let orthoHalfH = 100;
let controls = null;

function upVector() { return settings.up === 'y' ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1); }
// The screen's up direction for the current camera.
function screenUp(cam = camera) { return new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion); }
// Orbit with no stop at the top or bottom: the camera can go over the model and see it upside down.
// Sideways drags still turn about the model's up axis (so the view never rolls), reversed when upside down so
// the model keeps following the pointer; up/down drags tilt about the screen's horizontal axis. camera.up is
// kept as the screen's up, so OrbitControls' own update (pan, zoom to cursor, lookAt) works unchanged.
const _ro = new THREE.Vector3(), _ru = new THREE.Vector3(), _ra = new THREE.Vector3(), _rq = new THREE.Quaternion();
// Remove any sideways roll (left over from an interrupted view change), keeping the model upright or upside down
// as it was. Looking almost straight along the up axis, every roll is level, so nothing changes there.
// The screen up that removes the roll (null if the view is level already or looks along the up axis).
function levelUp(cam = camera, target = controls.target) {
  const up = upVector();
  const dir = new THREE.Vector3().subVectors(target, cam.position).normalize();
  const level = up.addScaledVector(dir, -up.dot(dir));
  if (level.lengthSq() < 1e-4) return null;
  level.normalize();
  const su = screenUp(cam);
  if (su.dot(level) < 0) level.negate();
  return su.dot(level) > 0.999999 ? null : level;
}
function levelCamera(cam = camera, target = controls.target) {
  const level = levelUp(cam, target);
  if (!level) return;
  cam.up.copy(level);
  cam.lookAt(target);
  cam.updateMatrixWorld(); // zoom to cursor and panning read the matrix before the next frame
}
class FreeOrbitControls extends OrbitControls {
  _turn(axis, angle) {
    if (!angle) return;
    const cam = this.object;
    _rq.setFromAxisAngle(axis, angle);
    _ro.copy(cam.position).sub(this.target).applyQuaternion(_rq);
    _ru.set(0, 1, 0).applyQuaternion(cam.quaternion).applyQuaternion(_rq);
    cam.position.copy(this.target).add(_ro);
    cam.up.copy(_ru);
    cam.lookAt(this.target);
  }
  _rotateLeft(angle) {
    if (!angle) return;
    // Free (trackball): sideways drags turn about the screen's vertical axis, so the model can be tilted any way.
    if (settings.rotation === 'free') { this._turn(_ra.set(0, 1, 0).applyQuaternion(this.object.quaternion).normalize(), -angle); return; }
    const up = upVector();
    // Upside down reverses sideways turns (so the model follows the pointer). Decide it with some margin: at the
    // Top and Bottom views the test sits at zero, and a pixel of vertical hand drift used to flip the direction.
    const d = _ra.set(0, 1, 0).applyQuaternion(this.object.quaternion).dot(up);
    if (this._upsideDown === undefined || Math.abs(d) > 0.2) this._upsideDown = d < 0;
    this._turn(up, this._upsideDown ? angle : -angle);
  }
  _rotateUp(angle) {
    this._turn(_ra.set(1, 0, 0).applyQuaternion(this.object.quaternion).normalize(), -angle);
  }
}
function makeControls() {
  const target = controls ? controls.target.clone() : new THREE.Vector3();
  if (controls) controls.dispose();
  persp.up.copy(upVector()); ortho.up.copy(upVector());
  controls = new FreeOrbitControls(camera, canvas);
  controls.target.copy(target);
  controls.enableDamping = false;
  controls.screenSpacePanning = true;
  controls.zoomToCursor = true;
  controls.rotateSpeed = 0.9;
  controls.zoomSpeed = 1.2;
  controls.addEventListener('change', requestRender);
  controls.addEventListener('start', () => {
    controls._upsideDown = undefined; // decided afresh for each drag
    // A view change cut short can leave the view rolled; Turntable keeps it level (Free allows any roll).
    if (anim) { anim = null; if (settings.rotation !== 'free') levelCamera(); requestRender(); }
  });
  controls.update();
}

// ---------------------------------------------------------------- render on demand
let renderQueued = 0; // requestAnimationFrame id of the queued frame, or 0
let anim = null;
function requestRender() {
  if (renderQueued) return;
  renderQueued = requestAnimationFrame(frame);
}
let capturing = false; // captureImage has the renderer set up for the picture
function frame(now) {
  if (capturing) { renderQueued = 0; return; } // drawn again when the screenshot is done
  if (renderQueued) { cancelAnimationFrame(renderQueued); renderQueued = 0; } // drawn now: don't draw again this frame
  applySize(); // a size change since the last frame: apply it now, so this frame is drawn only once
  if (anim) stepAnim(now);
  updateCut();
  updateClipRange();
  headlight.position.copy(camera.position);
  headlight.target.position.copy(controls.target);
  renderer.render(scene, camera);
  updateGizmo();
  updateMeasureLabels();
}

let vpW = 0, vpH = 0; // viewport size the renderer is set to
function applySize(force) {
  const w = viewport.clientWidth, h = viewport.clientHeight;
  // Display scaling changes when the window moves to another screen (or with browser zoom): stay sharp.
  const pr = Math.min(window.devicePixelRatio || 1, 2);
  if (pr !== renderer.getPixelRatio()) { renderer.setPixelRatio(pr); force = true; }
  if (!w || !h || (!force && w === vpW && h === vpH)) return false;
  vpW = w; vpH = h;
  renderer.setSize(w, h, false); // clears the canvas, even at the same size
  persp.aspect = w / h;
  persp.updateProjectionMatrix();
  setOrthoFrustum();
  return true;
}
function resize(force) {
  if (capturing) return; // captureImage sets the size back (and draws) when it is done
  // Resizing clears the canvas, so draw again now: waiting for the next frame shows one empty frame (a flash
  // while the side panel is dragged or the window resized).
  if (applySize(force === true)) { if (controls) frame(performance.now()); else requestRender(); }
}
function setOrthoFrustum() {
  const w = viewport.clientWidth || 1, h = viewport.clientHeight || 1;
  const a = w / h;
  ortho.left = -orthoHalfH * a; ortho.right = orthoHalfH * a; ortho.top = orthoHalfH; ortho.bottom = -orthoHalfH;
  ortho.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(viewport);
// Moving the window to a screen with a different display scaling changes no element size, but fires these.
const pixelRatioChanged = () => Math.min(window.devicePixelRatio || 1, 2) !== renderer.getPixelRatio();
window.addEventListener('resize', () => { if (pixelRatioChanged()) resize(true); });
(function watchPixelRatio() {
  const r = window.devicePixelRatio || 1; // a band, as fractional scaling (125 %, 150 %) may not match exactly
  window.matchMedia(`(min-resolution: ${r - 0.005}dppx) and (max-resolution: ${r + 0.005}dppx)`)
    .addEventListener('change', () => { if (pixelRatioChanged()) resize(true); watchPixelRatio(); }, { once: true });
})();
// ---------------------------------------------------------------- model data
// part = { id, name, pos, nrm, idx, edges, color, tris, visible, node, bbox }, and for a part whose faces have
// different colours in the file: cols (the colours, null = none) and vcol (colour number per vertex)
let parts = [];
let treeRoot = null;
let sceneBox = new THREE.Box3();
let sceneSphere = new THREE.Sphere(new THREE.Vector3(), 1);
let loadedFiles = [];
let selection = new Set();
let batches = [];
let edgeLines = null;
let highlightMesh = null;
let modelInfo = null;

// ---------------------------------------------------------------- materials
const clipPlane = new THREE.Plane(new THREE.Vector3(0, 0, -1), 0);
const CUT_COLOR = '#be370b';
const matCache = new Map();
const DEFAULT_COLOR = '#b4bac2';
function shadedMaterial(key) {
  let m = matCache.get(key);
  if (!m) {
    const c = new THREE.Color();
    if (key === 'default') c.set(settings.modelColor || DEFAULT_COLOR);
    else if (key === 'faces') c.set('#ffffff'); // the colours are in the mesh (part.cols)
    else if (key[0] === '#') c.set(key);
    else { const [r, g, b] = key.split(',').map(Number); c.setRGB(r, g, b, THREE.SRGBColorSpace); }
    m = new THREE.MeshStandardMaterial({ color: c, vertexColors: key === 'faces', metalness: 0.08, roughness: 0.55, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
    matCache.set(key, m);
  }
  return m;
}
const hiddenLineMat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
const xrayMat = new THREE.MeshStandardMaterial({ color: settings.modelColor || DEFAULT_COLOR, metalness: 0, roughness: 0.6, transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide });
const edgeMat = new THREE.LineBasicMaterial({ color: 0x1d2127 });
const highlightMat = new THREE.MeshBasicMaterial({ color: 0x2f81f7, transparent: true, opacity: 0.62, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });

// 3D preview of the space counted as air (see showAirPreview)
const airMat = new THREE.MeshLambertMaterial({ color: 0x1e9bff, emissive: 0x0a3d66, transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide });
// The cut face of the section view (see updateCut). These lie on the section plane, so they are not clipped by it.
const cutMat = new THREE.MeshBasicMaterial({ color: CUT_COLOR, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
const cutSelMat = new THREE.MeshBasicMaterial({ color: 0x2f81f7, transparent: true, opacity: 0.62, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
const cutLineMat = new THREE.LineBasicMaterial({ color: 0x1d2127 });
// A cut part that is not a closed solid can't be filled: its inside walls are painted in the cut colour instead.
const cutOpenMat = new THREE.MeshBasicMaterial({ color: CUT_COLOR, side: THREE.BackSide, polygonOffset: true, polygonOffsetFactor: 0.5, polygonOffsetUnits: 0.5 });
const cutFace = new CutFace(modelRoot, cutMat, 0.1), cutSelFace = new CutFace(modelRoot, cutSelMat, 1.1);
function allModelMaterials() { return [...matCache.values(), hiddenLineMat, xrayMat, edgeMat, highlightMat, airMat, cutOpenMat]; }

// The air preview shows X-ray temporarily without changing the saved display style.
let displayOverride = null;
const displayMode = () => displayOverride || settings.display;
function updateDisplayMaterials() {
  const mode = displayMode();
  const fg = cssVar('--fg') || '#222';
  const bg = cssVar('--vp-solid') || '#fff';
  hiddenLineMat.color.set(bg);
  edgeMat.color.set(mode === 'shaded-edges' ? 0x1d2127 : fg);
  const accent = cssVar('--accent') || '#2f81f7';
  highlightMat.color.set(accent); cutSelMat.color.set(accent);
  if (mode === 'shaded') cutLineMat.color.set(CUT_COLOR); else cutLineMat.color.copy(edgeMat.color);
  // X-ray: the cut face is see-through too. Edges only: just its outline.
  const xray = mode === 'xray';
  cutMat.opacity = xray ? 0.4 : 1; cutMat.depthWrite = !xray;
  cutFace.setTransparent(xray);
  cutFace.on = mode !== 'wire';
  cutOpenMat.visible = mode !== 'wire' && !xray;
  cutDirty = true;
  for (const b of batches) {
    b.visible = mode !== 'wire';
    b.material = mode === 'hidden' ? hiddenLineMat : mode === 'xray' ? xrayMat : b.userData.shadedMat;
  }
  if (edgeLines) edgeLines.visible = mode !== 'shaded';
}

// The current cut: plane axis, position used, position shown in the panel, and the cut outline per part.
const cut = { ax: 2, at: 0, shown: 0, parts: new Map() };
let cutDirty = false, cutLinesObj = null;
const cutOpen = new Map(); // part -> mesh painting its inside walls (see cutOpenMat)

// ---------------------------------------------------------------- batching
function partColorKey(p) {
  if (p.userColor) return p.userColor;
  if (settings.fileColors && p.cols) return 'faces';
  if (!settings.fileColors || !p.color) return 'default';
  return p.color.map((v) => Math.round(v * 1000) / 1000).join(',');
}
// Colour per vertex for parts whose faces have different colours. Faces without one get the model colour.
function paintFaces(p, out, at) {
  const c = new THREE.Color(), rgb = p.cols.map((k) => (k ? c.setRGB(k[0], k[1], k[2], THREE.SRGBColorSpace) : c.set(settings.modelColor || DEFAULT_COLOR)).toArray());
  for (let i = 0; i < p.vcol.length; i++) out.set(rgb[p.vcol[i]], at + i * 3);
}
function concatParts(list, colours) {
  if (list.length === 1) { // one part: use its arrays directly instead of copying them
    const p = list[0];
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(p.pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(p.nrm, 3));
    if (p.idx) g.setIndex(new THREE.BufferAttribute(p.idx, 1));
    if (colours) { const c = new Float32Array(p.pos.length); paintFaces(p, c, 0); g.setAttribute('color', new THREE.BufferAttribute(c, 3)); }
    g.computeBoundingBox(); g.computeBoundingSphere();
    return { geometry: g, triPart: p.id };
  }
  let nv = 0, ni = 0;
  for (const p of list) { nv += p.pos.length / 3; ni += p.idx ? p.idx.length : p.pos.length / 3; }
  const pos = new Float32Array(nv * 3), nrm = new Float32Array(nv * 3);
  const index = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  const triPart = new Int32Array(ni / 3), col = colours ? new Float32Array(nv * 3) : null;
  let vo = 0, io = 0;
  for (const p of list) {
    const n = p.pos.length / 3;
    pos.set(p.pos, vo * 3);
    nrm.set(p.nrm, vo * 3);
    if (col) paintFaces(p, col, vo * 3);
    if (p.idx) { const s = p.idx; for (let k = 0; k < s.length; k++) index[io + k] = s[k] + vo; triPart.fill(p.id, io / 3, (io + s.length) / 3); io += s.length; }
    else { for (let k = 0; k < n; k++) index[io + k] = vo + k; triPart.fill(p.id, io / 3, (io + n) / 3); io += n; }
    vo += n;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  if (col) g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setIndex(new THREE.BufferAttribute(index, 1));
  g.computeBoundingBox(); g.computeBoundingSphere();
  return { geometry: g, triPart };
}
// The model colour changed: repaint the uncoloured faces of parts that also have coloured ones.
function repaintFaces() {
  for (const b of batches) {
    if (b.userData.colorKey !== 'faces') continue;
    const c = b.geometry.getAttribute('color'); let at = 0;
    for (const p of b.userData.parts) { paintFaces(p, c.array, at); at += p.pos.length; }
    c.needsUpdate = true;
  }
}
function disposeObj(o) { if (o) { o.geometry.dispose(); o.parent && o.parent.remove(o); } }

let bvhTimer = 0;
function rebuildBatches() {
  const old = batches; batches = [];
  const groups = new Map();
  for (const p of parts) {
    if (!p.visible) continue;
    const k = partColorKey(p);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(p);
  }
  // Drop materials no part uses any more (e.g. colours tried while choosing one).
  for (const [k, m] of matCache) if (k !== 'default' && !groups.has(k)) { m.dispose(); matCache.delete(k); }
  const sameParts = (a, b) => a.length === b.length && a.every((p, i) => p === b[i]);
  for (const [k, list] of groups) {
    // Hiding, showing or recolouring some parts leaves the other groups as they were: keep those meshes.
    // Same parts with another colour (recolouring) keep their geometry too; only the material changes.
    let i = old.findIndex((m) => m.userData.colorKey === k && sameParts(m.userData.parts, list));
    if (i < 0) i = old.findIndex((m) => k !== 'faces' && m.userData.colorKey !== 'faces' && sameParts(m.userData.parts, list)); // 'faces' has its colours in the mesh
    let mesh;
    if (i >= 0) { mesh = old[i]; old.splice(i, 1); mesh.userData.colorKey = k; mesh.material = mesh.userData.shadedMat = shadedMaterial(k); }
    else {
      const { geometry, triPart } = concatParts(list, k === 'faces');
      mesh = new THREE.Mesh(geometry, shadedMaterial(k));
      mesh.userData.triPart = triPart;
      mesh.userData.shadedMat = mesh.material;
      mesh.userData.colorKey = k;
      mesh.userData.parts = list;
      mesh.matrixAutoUpdate = false;
      modelRoot.add(mesh);
    }
    batches.push(mesh);
  }
  old.forEach(disposeObj);
  const vis = parts.filter((p) => p.visible);
  if (!edgeLines || !sameParts(edgeParts, vis)) rebuildEdges(); // edges only change with what is shown
  rebuildHighlight(); // also updates the display materials
  applySection();
  // Build picking acceleration structures when the browser is idle.
  clearTimeout(bvhTimer);
  bvhTimer = setTimeout(() => {
    const todo = batches.slice();
    const step = () => { const b = todo.shift(); if (!b) return; if (batches.includes(b)) ensureBVH(b); idle(step); };
    idle(step);
  }, 400);
  requestRender();
}
const idle = (fn) => ('requestIdleCallback' in window ? requestIdleCallback(fn, { timeout: 1500 }) : setTimeout(fn, 50));
function ensureBVH(mesh) {
  if (!mesh.geometry.boundsTree) mesh.geometry.boundsTree = new MeshBVH(mesh.geometry, { maxLeafSize: 12, indirect: true }) // indirect: keep triangle order so faceIndex still maps to the right part;
}
let edgeParts = []; // the parts whose edges edgeLines holds
function rebuildEdges() {
  disposeObj(edgeLines); edgeLines = null;
  edgeParts = parts.filter((p) => p.visible);
  let n = 0;
  for (const p of parts) if (p.visible && p.edges) n += p.edges.length;
  if (!n) return;
  const arr = new Float32Array(n);
  let o = 0;
  for (const p of parts) if (p.visible && p.edges) { arr.set(p.edges, o); o += p.edges.length; }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
  g.computeBoundingSphere();
  edgeLines = new THREE.LineSegments(g, edgeMat);
  edgeLines.matrixAutoUpdate = false;
  edgeLines.raycast = () => {};
  edgeLines.visible = displayMode() !== 'shaded';
  modelRoot.add(edgeLines);
}
function rebuildHighlight() {
  disposeObj(highlightMesh); highlightMesh = null;
  const list = parts.filter((p) => selection.has(p.id) && p.visible);
  if (list.length) {
    highlightMesh = new THREE.Mesh(concatParts(list).geometry, highlightMat);
    highlightMesh.raycast = () => {};
    highlightMesh.matrixAutoUpdate = false;
    highlightMesh.renderOrder = 1;
    modelRoot.add(highlightMesh);
  }
  updateDisplayMaterials();
  updateInfo();
  requestRender();
}
let edgeRebuildQueued = false;
function queueEdgeRebuild() {
  if (edgeRebuildQueued) return;
  edgeRebuildQueued = true;
  requestAnimationFrame(() => { edgeRebuildQueued = false; rebuildEdges(); applySection(); requestRender(); });
}

// ---------------------------------------------------------------- bounds / camera
function computeBounds(list = parts.filter((p) => p.visible)) {
  const box = new THREE.Box3();
  for (const p of list) box.union(p.bbox);
  return box;
}
function partBBox(pos) {
  const b = new THREE.Box3();
  let mnx = Infinity, mny = Infinity, mnz = Infinity, mxx = -Infinity, mxy = -Infinity, mxz = -Infinity;
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i], y = pos[i + 1], z = pos[i + 2];
    if (x < mnx) mnx = x; if (x > mxx) mxx = x; if (y < mny) mny = y; if (y > mxy) mxy = y; if (z < mnz) mnz = z; if (z > mxz) mxz = z;
  }
  b.min.set(mnx, mny, mnz); b.max.set(mxx, mxy, mxz);
  return b;
}
function updateClipRange() {
  const R = Math.max(sceneSphere.radius, 1e-3);
  if (camera === persp) {
    const d = persp.position.distanceTo(sceneSphere.center);
    persp.near = Math.max(R * 0.0005, d - R * 1.1);
    persp.far = d + R * 1.1;
    persp.updateProjectionMatrix();
  } else {
    const d = ortho.position.distanceTo(sceneSphere.center);
    ortho.near = d - R * 4; ortho.far = d + R * 4;
    ortho.updateProjectionMatrix();
  }
}
const VIEW_DIRS = {
  iso: [1, -1, 1], front: [0, -1, 0], back: [0, 1, 0], left: [-1, 0, 0], right: [1, 0, 0], top: [0, 0, 1], bottom: [0, 0, -1],
};
function viewDir(name) {
  let [x, y, z] = VIEW_DIRS[name];
  const v = settings.up === 'y' ? new THREE.Vector3(x, z, -y) : new THREE.Vector3(x, y, z);
  // Avoid looking exactly along the up axis (camera would be undefined).
  if (Math.abs(v.clone().normalize().dot(upVector())) > 0.9999) v.add(settings.up === 'y' ? new THREE.Vector3(0, 0, 1e-4) : new THREE.Vector3(0, -1e-4, 0));
  return v.normalize();
}
function fitTo(box, dir, animate = true) {
  if (box.isEmpty()) return;
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  const R = Math.max(sphere.radius, 1e-3);
  const dirGiven = !!dir;
  dir = (dir || camera.position.clone().sub(controls.target)).normalize();
  if (!isFinite(dir.x) || dir.lengthSq() === 0) dir = viewDir('iso');
  let dist, zoom = 1, toHalfH = null;
  if (camera === persp) {
    const vfov = THREE.MathUtils.degToRad(persp.fov) / 2;
    const hfov = Math.atan(Math.tan(vfov) * persp.aspect);
    dist = (R / Math.sin(Math.min(vfov, hfov))) * 1.05;
  } else {
    const a = (viewport.clientWidth || 1) / (viewport.clientHeight || 1);
    toHalfH = R * 1.08 / Math.min(1, a);
    dist = R * 4;
    zoom = 1;
  }
  const toPos = sphere.center.clone().addScaledVector(dir, dist);
  // A view direction given (standard view, axis gizmo, new model) also turns the model upright again.
  startAnim(toPos, sphere.center.clone(), zoom, animate, toHalfH, dirGiven ? upVector() : null);
}
function startAnim(toPos, toTarget, toZoom, animate, toHalfH = null, toUp = null) {
  // Orthographic: animate the visible height in step with the camera instead of jumping to it.
  const fromHalfH = orthoHalfH / (camera === ortho ? camera.zoom : 1);
  const fromTarget = controls.target.clone();
  const fromDir = camera.position.clone().sub(fromTarget);
  const fromDist = fromDir.length(); fromDir.normalize();
  const toDir = toPos.clone().sub(toTarget);
  const toDist = toDir.length(); toDir.normalize();
  const up = toUp || screenUp();
  if (!animate || !isFinite(fromDist) || fromDist === 0) {
    if (toHalfH !== null) { orthoHalfH = toHalfH; setOrthoFrustum(); }
    anim = null; // a jump (e.g. a newly opened model) replaces any view change still running
    camera.position.copy(toPos); controls.target.copy(toTarget); camera.up.copy(up); camera.zoom = toZoom; camera.updateProjectionMatrix();
    controls.update(); requestRender(); return;
  }
  if (toHalfH !== null) { orthoHalfH = fromHalfH; camera.zoom = 1; setOrthoFrustum(); toZoom = 1; }
  // Turn the whole camera orientation (direction and which way is up), so leaving an upside-down view is smooth too.
  const fromQ = camera.quaternion.clone();
  const toQ = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(toPos, toTarget, up));
  anim = { t0: performance.now(), dur: 320, fromTarget, toTarget, fromQ, toQ, fromDist, toDist, fromZoom: camera.zoom, toZoom, fromHalfH, toHalfH };
  requestRender();
}
const _q = new THREE.Quaternion();
function stepAnim(now) {
  const a = anim;
  const t = Math.min(1, Math.max(0, (now - a.t0) / a.dur)); // the frame time can be a little before t0
  const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  _q.copy(a.fromQ).slerp(a.toQ, e);
  const dir = new THREE.Vector3(0, 0, 1).applyQuaternion(_q);
  camera.up.set(0, 1, 0).applyQuaternion(_q);
  controls.target.lerpVectors(a.fromTarget, a.toTarget, e);
  camera.position.copy(controls.target).addScaledVector(dir, a.fromDist + (a.toDist - a.fromDist) * e);
  camera.zoom = a.fromZoom + (a.toZoom - a.fromZoom) * e;
  if (a.toHalfH !== null && camera === ortho) { orthoHalfH = a.fromHalfH + (a.toHalfH - a.fromHalfH) * e; setOrthoFrustum(); }
  camera.updateProjectionMatrix();
  controls.update();
  if (t >= 1) anim = null; else requestRender();
}
function setView(name) { if (parts.length) fitTo(computeBounds(), viewDir(name)); }
function setProjection(p) {
  if (p === settings.projection && controls) return;
  if (anim) { anim.t0 = -Infinity; stepAnim(performance.now()); } // finish a running view change on this camera first
  const up = screenUp();
  const target = controls.target.clone();
  const dir = camera.position.clone().sub(target);
  let dist = dir.length(); dir.normalize();
  const vfov = THREE.MathUtils.degToRad(persp.fov) / 2;
  if (p === 'ortho') {
    orthoHalfH = (dist * Math.tan(vfov));
    setOrthoFrustum();
    ortho.zoom = 1;
    ortho.position.copy(target).addScaledVector(dir, Math.max(dist, sceneSphere.radius * 4));
    camera = ortho;
  } else {
    const h = orthoHalfH / ortho.zoom;
    dist = h / Math.tan(vfov);
    persp.position.copy(target).addScaledVector(dir, dist);
    camera = persp;
  }
  settings.projection = p; saveSettings();
  makeControls();
  camera.up.copy(up); // keep the view as it was, even upside down
  controls.target.copy(target); controls.update();
  $('#btn-proj').setAttribute('aria-pressed', String(p === 'ortho'));
  $('#btn-proj .lbl').textContent = p === 'ortho' ? 'Ortho' : 'Persp';
  fitToolbar();
  requestRender();
}

// ---------------------------------------------------------------- axis gizmo (SVG, no extra render pass)
const gizmo = $('#gizmo');
const GZ = [
  { k: 'x', v: [1, 0, 0], c: 'var(--ax-x)', view: 'right' }, { k: 'y', v: [0, 1, 0], c: 'var(--ax-y)', view: 'back' }, { k: 'z', v: [0, 0, 1], c: 'var(--ax-z)', view: 'top' },
  { k: '-x', v: [-1, 0, 0], c: 'var(--ax-x)', view: 'left' }, { k: '-y', v: [0, -1, 0], c: 'var(--ax-y)', view: 'front' }, { k: '-z', v: [0, 0, -1], c: 'var(--ax-z)', view: 'bottom' },
];
gizmo.innerHTML = GZ.map((a) => `<line data-ln="${a.k}" stroke="${a.c}" stroke-width="2.5" stroke-linecap="round" ${a.k[0] === '-' ? 'opacity=".45"' : ''}/>` +
  `<g data-ax="${a.k}" class="gz-dot" tabindex="-1"><circle r="${a.k[0] === '-' ? 6 : 9}" fill="${a.c}" ${a.k[0] === '-' ? 'fill-opacity=".55"' : ''}/>` +
  (a.k[0] === '-' ? '' : `<text text-anchor="middle" dy="3.6">${a.k.toUpperCase()}</text>`) + '</g>').join('');
const _gv = new THREE.Vector3(), _gq = new THREE.Quaternion();
const gzEls = {};
for (const a of GZ) { gzEls[a.k] = { g: gizmo.querySelector(`[data-ax="${a.k}"]`), l: gizmo.querySelector(`[data-ln="${a.k}"]`) }; gzEls[a.k].l.setAttribute('x1', 50); gzEls[a.k].l.setAttribute('y1', 50); }
let gzOrder = '';
function updateGizmo() {
  _gq.copy(camera.quaternion).invert();
  const items = [];
  for (const a of GZ) {
    _gv.fromArray(a.v).applyQuaternion(_gq);
    items.push({ a, x: 50 + _gv.x * 33, y: 50 - _gv.y * 33, z: _gv.z });
  }
  items.sort((p, q) => p.z - q.z);
  const order = items.map((it) => it.a.k).join();
  for (const it of items) {
    const el = gzEls[it.a.k];
    el.g.setAttribute('transform', `translate(${it.x.toFixed(1)} ${it.y.toFixed(1)})`);
    el.l.setAttribute('x2', it.x.toFixed(1)); el.l.setAttribute('y2', it.y.toFixed(1));
    if (order !== gzOrder) { gizmo.appendChild(el.l); gizmo.appendChild(el.g); }
  }
  gzOrder = order;
}
gizmo.addEventListener('click', (e) => {
  const g = e.target.closest('[data-ax]');
  if (!g || !parts.length) return;
  const a = GZ.find((x) => x.k === g.dataset.ax);
  const v = new THREE.Vector3().fromArray(a.v);
  if (Math.abs(v.dot(upVector())) > 0.9999) v.add(settings.up === 'y' ? new THREE.Vector3(0, 0, 1e-4) : new THREE.Vector3(0, -1e-4, 0));
  fitTo(computeBounds(), v.normalize());
});

// ---------------------------------------------------------------- workers
function workerFromScript(id) {
  if (!workerUrls[id]) workerUrls[id] = URL.createObjectURL(new Blob([document.getElementById(id).textContent], { type: 'text/javascript' }));
  return new Worker(workerUrls[id]);
}
const workerUrls = {};
let occtWorker = null, occtReady = null;
function getOcct() {
  if (occtWorker) return occtReady;
  occtWorker = workerFromScript('w-occt');
  occtReady = new Promise((resolve, reject) => {
    const onMsg = (ev) => {
      if (ev.data.type === 'ready') { occtWorker.removeEventListener('message', onMsg); resolve(occtWorker); }
      else if (ev.data.type === 'error') { occtWorker.removeEventListener('message', onMsg); reject(new Error(ev.data.error)); }
    };
    occtWorker.addEventListener('message', onMsg);
    occtWorker.addEventListener('error', (e) => reject(new Error(e.message || 'STEP engine failed to start')), { once: true });
    occtWorker.postMessage({ type: 'init', wasm: document.getElementById('w-wasm').textContent }); // base64, decoded in the worker
  });
  occtReady.catch(() => { killOcct(); });
  return occtReady;
}
function killOcct() { if (occtWorker) occtWorker.terminate(); occtWorker = null; occtReady = null; }
// Finds the edges of OBJ, PLY and 3MF parts. An STL file has a worker of its own (loadSTL), so it never waits for
// the edges of the model before it, and cancelling it does not stop those.
let geoWorker = null;
function getGeo() { if (!geoWorker) geoWorker = workerFromScript('w-geo'); return geoWorker; }
function stopEdges() { // the model is being replaced: nobody needs its edges any more
  if (geoWorker) { geoWorker.terminate(); geoWorker = null; }
  for (const p of parts) if (p.stopEdges) p.stopEdges();
}

let jobSeq = 0;
function runOcct(format, buffer, onProgress) {
  return new Promise((resolve, reject) => {
    let done = false, cleanup = () => {};
    const cancel = () => { killOcct(); finish(reject, new Error('cancelled')); };
    const finish = (fn, v) => { if (done) return; done = true; if (cancelHook === cancel) cancelHook = null; cleanup(); fn(v); };
    cancelHook = cancel;
    getOcct().then((w) => {
      if (done) return;
      const id = ++jobSeq;
      const onMsg = (ev) => {
        const d = ev.data;
        if (d.id !== id) return;
        if (d.type === 'progress') onProgress(d.text);
        else if (d.type === 'result') finish(resolve, d);
        else if (d.type === 'error') { if (d.fatal) killOcct(); finish(reject, new Error(d.error)); }
      };
      // The worker can die outright (e.g. out of memory on a phone): fail instead of waiting forever.
      const onErr = () => { killOcct(); finish(reject, new Error('The STEP engine ran out of memory or stopped. Try STEP detail "Coarse" in Settings, or a smaller file.')); };
      w.addEventListener('message', onMsg);
      w.addEventListener('error', onErr);
      cleanup = () => { w.removeEventListener('message', onMsg); w.removeEventListener('error', onErr); };
      w.postMessage({ type: 'read', id, format, buffer, params: QUALITY[settings.quality] || null }, [buffer]);
    }, (e) => finish(reject, e));
  });
}
let cancelHook = null;
let modelQuality = null; // STEP detail the model shown was made with (null: no STEP, IGES or BREP file in it)
let loadCount = 0;

// ---------------------------------------------------------------- loading
const overlay = $('#loading');
function showLoading(text, sub = '') { overlay.hidden = false; $('#loading-text').textContent = text; $('#loading-sub').textContent = sub; }
function hideLoading() { overlay.hidden = true; cancelHook = null; }
// One long job at a time owns the progress box (opening files, the air calculation). Starting a new one cancels the
// one before it, and whatever that one still does on its way out no longer touches the box.
let busySeq = 0;
function startBusy(text, sub) {
  const cancel = cancelHook, id = ++busySeq;
  cancelHook = null;
  if (cancel) cancel();
  showLoading(text, sub);
  const current = () => id === busySeq;
  return { current, show: (t, s) => { if (current()) showLoading(t, s); }, done: () => { if (current()) hideLoading(); } };
}
$('#btn-cancel').addEventListener('click', () => { if (cancelHook) cancelHook(); });
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
function ext(name) { const m = /\.([^.]+)$/.exec(name.toLowerCase()); return m ? m[1] : ''; }
function fmtBytes(n) { return n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB'; }

async function openFiles(fileList) {
  await readAndOpen(Array.from(fileList), (f) => f.arrayBuffer());
}
// Reads the files (each has a name) with the progress box and Cancel, then opens them.
async function readAndOpen(list, read) {
  const ok = list.filter((f) => FORMATS[ext(f.name)]), rejected = list.filter((f) => !ok.includes(f)); // refused before reading them
  if (!ok.length) { if (rejected.length) toast(`Unsupported file type: ${rejected.map((f) => f.name).join(', ')}`, true); return; }
  const busy = startBusy('Opening ' + ok.map((f) => f.name).join(', '));
  const ctl = new AbortController();
  cancelHook = () => { ctl.abort(); busy.done(); }; // reading can take long, e.g. a file kept in the cloud
  const sources = [], unreadable = [];
  for (const f of ok) {
    try {
      const buf = await read(f, ctl.signal);
      sources.push({ name: f.name, size: buf.byteLength, buffer: buf });
    } catch (e) { unreadable.push(f.name); } // moved, deleted, a folder, or too big for memory
    if (ctl.signal.aborted || !busy.current()) return; // cancelled, or another file was opened meanwhile
  }
  busy.done();
  if (sources.length && [null, 'cancelled'].includes(await loadSources(sources))) return;
  if (unreadable.length) toast(`Could not read ${unreadable.join(', ')}. The file may have been moved or deleted, or be too large for this device.`, true);
  else if (rejected.length) toast(`Skipped unsupported: ${rejected.map((f) => f.name).join(', ')}`, true);
}

// Nothing was opened (cancelled or failed), so the model shown, and the STEP detail it was made with, stay.
function keepDetail() { if (modelQuality) settings.quality = $('#set-quality').value = modelQuality; }
// Returns true when a model was opened, false when not, 'cancelled', or null when another file was opened meanwhile.
async function loadSources(sources, opts = {}) {
  const newParts = [];
  let opened = null;
  try { return opened = await loadInto(newParts, sources, opts); }
  finally { if (opened !== true) for (const p of newParts) if (p.stopEdges) p.stopEdges(); } // not shown: nobody needs its edges
}
async function loadInto(newParts, sources, opts) {
  const busy = startBusy(`Opening ${sources[0].name}`);
  // Keep a copy of the files only if a STEP/IGES/BREP file is among them (needed to re-mesh at another detail level).
  const keepBuffers = sources.some((s) => FORMATS[ext(s.name)] === 'occt');
  const t0 = performance.now();
  const fileNodes = [];
  const pendingEdges = [];
  let tessMs = 0;
  const failed = []; // files that could not be opened; the others still load
  let cancelled = false;
  // Lets the page repaint, and the Cancel button work also where no worker is busy. False: another file took over.
  const pause = async () => { cancelHook = () => { cancelled = true; }; await nextFrame(); if (!busy.current()) return false; cancelHook = null; if (cancelled) throw new Error('cancelled'); return true; };
  try {
    for (const src of sources) {
      const before = newParts.length, edgesBefore = pendingEdges.length;
      try {
      const e = ext(src.name);
      const kind = FORMATS[e];
      const label = `Opening ${src.name}`;
      const keep = keepBuffers ? src.buffer.slice(0) : null;
      busy.show(label, fmtBytes(src.size));
      if (!await pause()) return null;
      let node;
      if (kind === 'occt') {
        if (!occtWorker) busy.show(label, 'Starting the STEP engine…');
        const fmt = e === 'stp' ? 'step' : e === 'igs' ? 'iges' : e === 'brp' ? 'brep' : e;
        const res = await runOcct(fmt, src.buffer, (t) => busy.show(label, t));
        if (!busy.current()) return null;
        if (!res.meshes.length) throw new Error(`No 3D geometry was found in ${src.name}. If it is an assembly, its parts may be stored in separate files; open those, or export the assembly as a single STEP file.`);
        tessMs += res.tessMs;
        const meshParts = res.meshes.map((m) => Object.assign(makePart(m.name, m.pos, m.nrm, m.idx, m.edges, m.color, newParts), m.cols && { cols: m.cols, vcol: m.vcol }));
        node = buildOcctTree(res.root, meshParts, src.name);
      } else if (kind === 'stl') {
        node = await loadSTL(src, newParts, pendingEdges, label);
        if (!busy.current()) return null;
      } else {
        node = loadWithThree(kind, src, newParts, pendingEdges);
      }
      node.file = { name: src.name, size: src.size, format: FORMAT_NAMES[e], buffer: keep };
      fileNodes.push(node);
      } catch (err) {
        if (err.message === 'cancelled' || !busy.current()) throw err;
        newParts.length = before; pendingEdges.length = edgesBefore; // drop anything half-read from this file
        failed.push({ name: src.name, msg: err.message || String(err) });
      }
    }
    busy.show('Building scene…');
    if (!await pause()) return null;
  } catch (err) {
    if (!busy.current()) return null;
    busy.done();
    keepDetail();
    if (err.message === 'cancelled') return 'cancelled';
    toast(err.message || String(err), true);
    return false;
  }
  if (!newParts.length) {
    busy.done();
    if (failed.length === 1) toast(failed[0].msg, true);
    else if (failed.length) toast(`None of the ${failed.length} files could be opened. ${failed[0].msg}`, true);
    else toast('No 3D geometry was found in this file.', true);
    keepDetail();
    return false;
  }
  modelQuality = keepBuffers ? settings.quality : null;
  if (keepBuffers) saveSettings(); // a detail level is remembered once it has worked
  setModel(newParts, fileNodes, performance.now() - t0, tessMs, opts.keepView);
  loadCount++;
  for (const pe of pendingEdges) pe();
  busy.done();
  if (failed.length) toast(`Could not open ${failed.map((f) => f.name).join(', ')}: ${failed.length === 1 ? failed[0].msg : 'no 3D geometry or unreadable.'}`, true);
  return true;
}

function makePart(name, pos, nrm, idx, edges, color, list) {
  if (!nrm) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    if (idx) g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeVertexNormals();
    nrm = g.getAttribute('normal').array;
  }
  const p = { id: list.length, name: name || '', pos, nrm, idx: idx || null, edges: edges || null, color: color || null, tris: (idx ? idx.length : pos.length / 3) / 3, visible: true, node: null, bbox: partBBox(pos) };
  list.push(p);
  return p;
}

function loadSTL(src, newParts, pendingEdges, label) {
  return new Promise((resolve, reject) => {
    const w = workerFromScript('w-geo');
    const id = ++jobSeq;
    let part = null;
    const onMsg = (ev) => {
      const d = ev.data;
      if (d.id !== id) return;
      if (d.type === 'mesh') {
        part = makePart(src.name.replace(/\.[^.]+$/, ''), d.pos, d.nrm, null, null, null, newParts);
        const node = { name: src.name, children: [], parts: [part] };
        part.node = node; part.stopEdges = done;
        if (cancelHook === cancel) cancelHook = null; // from here the worker only finds the edges, in the background
        resolve(node);
      } else if (d.type === 'edges') {
        done();
        if (part) { part.edges = d.edges; if (parts.includes(part)) queueEdgeRebuild(); }
      } else if (d.type === 'error') { done(); reject(new Error(d.error)); }
    };
    const done = () => { w.removeEventListener('message', onMsg); w.removeEventListener('error', onErr); w.terminate(); };
    // If the worker dies (e.g. out of memory on a huge file), fail instead of waiting forever.
    const onErr = () => { done(); reject(new Error('The file is too large to open on this device, or it is damaged.')); };
    w.addEventListener('message', onMsg);
    w.addEventListener('error', onErr);
    const cancel = () => { done(); reject(new Error('cancelled')); };
    cancelHook = cancel;
    showLoading(label, 'Reading triangles…');
    w.postMessage({ type: 'stl', id, buffer: src.buffer }, [src.buffer]);
  });
}

function loadWithThree(kind, src, newParts, pendingEdges) {
  let obj;
  if (kind === 'obj') obj = new OBJLoader().parse(new TextDecoder().decode(src.buffer));
  else if (kind === 'ply') {
    const g = new PLYLoader().parse(src.buffer);
    if (!g.index) { // no triangles, or the loader dropped the index because the file has a colour or texture position per face
      const head = new TextDecoder().decode(new Uint8Array(src.buffer, 0, Math.min(65536, src.buffer.byteLength))).split('end_header')[0];
      const some = (what) => new RegExp(`^\\s*element\\s+${what}\\s+0*[1-9]`, 'm').test(head), n = g.getAttribute('position').count;
      const perFace = /\b(red|diffuse_red|r|diffuse_r|texcoord)\b/.test((/^\s*element\s+face\b([^]*?)(?=^\s*element\b|$(?![^]))/m.exec(head) || [])[1] || '');
      if (!some('face') || !perFace || !['color', 'uv'].some((k) => g.getAttribute(k) && g.getAttribute(k).count === n)) {
        throw new Error(!some('vertex') ? `No 3D geometry was found in ${src.name}.`
          : some('face') ? `${src.name} has no faces with 3 or 4 sides, the only kinds that can be shown from a PLY file.`
          : `${src.name} is a point cloud (it has points but no surfaces), which cannot be shown.`);
      }
    }
    obj = new THREE.Mesh(g, new THREE.MeshStandardMaterial());
    obj.name = src.name.replace(/\.[^.]+$/, '');
  } else if (kind === '3mf') { const { unit, buffer } = prepare3MF(src.buffer); obj = new ThreeMFLoader().parse(buffer); obj.scale.multiplyScalar(unit); }
  const fileNode = { name: src.name, children: [], parts: [] };
  obj.updateMatrixWorld(true);
  const walk = (o, node) => {
    let here = node;
    const meshes = kind === '3mf' && o.isGroup && o.children.length > 0 && o.children.every((c) => c.isMesh);
    if (o !== obj && o.children.length && !o.isMesh && !meshes) {
      here = { name: o.name || 'Group', children: [], parts: [] };
      node.children.push(here);
    }
    // One 3MF object with several colours comes as a mesh per colour. It is one solid: keep it as one part.
    if (meshes) { const m = o.children[0].material; addPart(o.name || (o.children.length === 1 && m.name !== DEFAULT_MATERIAL_NAME && m.name), readMeshes(o.children, true), here); return; }
    if (o.isMesh && o.geometry && o.geometry.getAttribute('position')) {
      const mat = Array.isArray(o.material) ? o.material[0] : o.material;
      addPart(o.name || (mat && mat.name !== DEFAULT_MATERIAL_NAME && mat.name), readMeshes([o], false), here); // OBJ (no .mtl support) and PLY get the loaders' default white: not a file colour
    }
    for (const c of o.children) walk(c, here);
  };
  const addPart = (name, m, here) => {
    if (!m.pos.length) return;
    const p = makePart(name || 'Mesh', m.pos, m.nrm, m.idx, null, m.color, newParts);
    if (m.cols) { p.cols = m.cols; p.vcol = m.vcol; }
    p.node = here; here.parts.push(p);
    pendingEdges.push(() => requestEdges(p));
  };
  walk(obj, fileNode);
  // A single unnamed mesh: name it after the file.
  if (newParts.length && fileNode.parts.length === 1 && !fileNode.children.length && fileNode.parts[0].name === 'Mesh') fileNode.parts[0].name = src.name.replace(/\.[^.]+$/, '');
  return fileNode;
}
const DEFAULT_MATERIAL_NAME = THREE.Loader.DEFAULT_MATERIAL_NAME; // what the loaders call a mesh without a material
// What the 3MF loader leaves out. unit: millimetres per unit of the main model file. buffer: the package, put in order
// for the loader where needed. A package can have several model files (3MF production extension, e.g. from Bambu Studio
// or OrcaSlicer), and the loader: keeps one list of objects for all of them, so equal ids overwrite each other; ignores
// that each file has a unit of its own; and only finds files in the usual places.
const UNITS_3MF = { micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 };
function prepare3MF(buffer) {
  let unit = 1;
  try {
    const zip = unzipSync(new Uint8Array(buffer), { filter: (f) => /\.(model|rels)$/i.test(f.name) }), names = Object.keys(zip).filter((n) => /\.model$/i.test(n));
    const text = (n, end) => new TextDecoder().decode(zip[n].subarray(0, end)), unitOf = (n) => UNITS_3MF[((/<(?:\w+:)?model\b[^>]*?\sunit\s*=\s*["'](\w+)["']/.exec(text(n, 65536)) || [])[1] || '').toLowerCase()] || 1;
    // Paths may be written in several ways; upper and lower case count as the same.
    const plain = (p) => { try { return decodeURIComponent(p); } catch (e) { return p; } }, tidy = (p) => plain(p).replace(/^(\.?\/)+/, '').toLowerCase(), byPath = (p) => names.find((n) => tidy(n) === tidy(p));
    const rels = Object.keys(zip).find((n) => tidy(n) === '_rels/.rels'), target = rels && (/\sTarget\s*=\s*["']([^"']+\.model)["']/i.exec(text(rels)) || [])[1];
    const main = (target && byPath(target)) || names.find((n) => /^3D\/[^/]*\.model$/.test(n)) || names[0];
    unit = unitOf(main);
    const usual = rels === '_rels/.rels' && target === '/' + main && /^3D\/[^/]*\.model$/.test(main) && names.every((n) => n === main || /^3D\/.*\/[^/]*\.model$/.test(n));
    if (names.length > 1 || !usual) buffer = repack3MF(buffer, names, main, byPath, (n) => unitOf(n) / unit, text, usual) || buffer;
  } catch (e) { /* not a readable package: the loader says so */ }
  return { unit, buffer };
}
function repack3MF(buffer, names, main, byPath, ratio, read, usual) {
  const TAG = /<(?:[\w.-]+:)?(object|component|item)\b[^>]*>/g, VERTEX = /<(?:[\w.-]+:)?vertex\b[^>]*>/g, ID = /(\sid\s*=\s*["'])([^"']*)/, REF = /(\sobjectid\s*=\s*["'])([^"']*)/, PATH = /\s(?:[\w.-]+:)?path\s*=\s*["']([^"']*)/;
  const text = {}, seen = new Set(), uses = {}; let needed = !usual;
  for (const n of names) {
    text[n] = read(n); uses[n] = new Set();
    if (ratio(n) !== 1) needed = true;
    for (const m of text[n].matchAll(TAG)) {
      if (m[1] === 'object') { const id = (ID.exec(m[0]) || [])[2]; if (seen.has(id)) needed = true; seen.add(id); } else { const file = byPath((PATH.exec(m[0]) || [])[1] || n); if (file && file !== n) uses[n].add(file); }
    }
    if (n !== main && uses[n].size) needed = true;
  }
  if (!needed) return null;
  // The loader builds the files in the order of the package: one that uses another must come after it.
  const order = new Set(), begun = new Set(), place = (n) => { if (begun.has(n)) return; begun.add(n); uses[n].forEach(place); order.add(n); };
  names.forEach(place);
  const all = unzipSync(new Uint8Array(buffer)), number = (file, id) => (file === main ? id : `${names.indexOf(file)}_${id}`);
  for (const n of Object.keys(all)) if (names.includes(n) || /^(\.?\/)*_rels\/\.rels$/i.test(n)) delete all[n];
  const write = (t) => new TextEncoder().encode(t);
  order.forEach((n) => {
    const k = ratio(n), times = (v) => String(Number(v) * k);
    if (k !== 1) text[n] = text[n].replace(VERTEX, (tag) => tag.replace(/(\s[xyz]\s*=\s*["'])([^"']*)/g, (_, a, v) => a + times(v)));
    all[n === main ? '3D/3dmodel.model' : `3D/Objects/${names.indexOf(n)}.model`] = write(text[n].replace(TAG, (tag, kind) => {
      if (kind === 'object') return tag.replace(ID, (_, a, id) => a + number(n, id));
      if (k !== 1) tag = tag.replace(/(\stransform\s*=\s*["'])([^"']*)/, (_, a, v) => a + v.trim().split(/\s+/).map((x, j) => (j > 8 ? times(x) : x)).join(' '));
      const file = byPath((PATH.exec(tag) || [])[1] || n) || n;
      return tag.replace(REF, (_, a, id) => a + number(file, id));
    }));
    delete text[n];
  });
  all['_rels/.rels'] = write('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>');
  return zipSync(all, { level: 0 }).buffer;
}
// Remembers triangles of pos (nine numbers each) by their exact corners.
function triangleSet(pos) {
  const bits = new Int32Array(pos.buffer, pos.byteOffset, pos.length); let cap = 16; while (cap < pos.length / 9 * 1.5) cap *= 2;
  const table = new Int32Array(cap).fill(-1);
  const find = (t) => {
    let h = 0; for (let i = t * 9; i < t * 9 + 9; i++) h = Math.imul(h ^ bits[i], 0x9e3779b1) ^ (h >>> 13);
    for (h = (h ^ (h >>> 15)) & (cap - 1); ; h = (h + 1) & (cap - 1)) {
      const u = table[h]; if (u < 0) return h;
      let i = 0; while (i < 9 && bits[u * 9 + i] === bits[t * 9 + i]) i++;
      if (i === 9) return h;
    }
  };
  return { has: (t) => table[find(t)] >= 0, add: (t) => { table[find(t)] = t; } };
}
// The meshes of one part (more than one only for a 3MF object with several colours) as typed arrays, in place.
function readMeshes(meshes, fileColours) {
  const read = (o) => {
    const M = o.matrixWorld, g = o.geometry, pa = g.getAttribute('position'), na = g.getAttribute('normal'), ca = fileColours && o.material.vertexColors ? g.getAttribute('color') : null;
    const n = pa.count, pos = new Float32Array(n * 3), v = new THREE.Vector3(), c = new THREE.Color();
    for (let i = 0; i < n; i++) v.fromBufferAttribute(pa, i).applyMatrix4(M).toArray(pos, i * 3);
    let nrm = null;
    if (na && na.count === n) { nrm = new Float32Array(n * 3); const N = new THREE.Matrix3().getNormalMatrix(M); for (let i = 0; i < n; i++) v.fromBufferAttribute(na, i).applyNormalMatrix(N).toArray(nrm, i * 3); }
    let idx = g.index ? new Uint32Array(g.index.array) : null;
    if (M.determinant() < 0) { // a mirrored copy: turn its triangles the right way out again
      if (!idx) idx = Uint32Array.from({ length: n }, (_, i) => i);
      for (let i = 0; i + 2 < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
    }
    if (idx) { // a damaged file: leave out triangles with a corner that does not exist
      let k = 0;
      for (let i = 0; i + 2 < idx.length; i += 3) if (idx[i] < n && idx[i + 1] < n && idx[i + 2] < n) { idx[k++] = idx[i]; idx[k++] = idx[i + 1]; idx[k++] = idx[i + 2]; }
      if (k < idx.length) idx = idx.slice(0, k);
    }
    // Colour of triangle t at its corner k (they blend if they differ): its own, the material's, or none (3MF materials are real colours, except the loader's white
    // for "no material" and for textures, which are not shown).
    const mat = Array.isArray(o.material) ? o.material[0] : o.material, srgb = (k) => { k.convertLinearToSRGB(); return [k.r, k.g, k.b]; };
    const whole = fileColours && !ca && mat && mat.color && !mat.map && mat.name !== DEFAULT_MATERIAL_NAME ? srgb(mat.color.clone()) : null;
    return { pos, nrm, idx, nt: Math.floor((idx ? idx.length : n) / 3), whole, colour: ca ? (t, k) => srgb(c.fromBufferAttribute(ca, idx ? idx[t * 3 + k] : t * 3 + k)) : () => whole, rest: fileColours && !!mat && mat.name === DEFAULT_MATERIAL_NAME };
  };
  const list = meshes.map(read), one = list.length === 1 && !meshes[0].material.vertexColors;
  if (one) { const m = list[0]; return m.nrm ? { ...m, color: m.whole } : { ...creasedMesh(m.pos, m.idx), color: m.whole }; }
  // Put the meshes together. The loader's mesh for "triangles without a colour" holds all triangles of the object,
  // so the coloured ones must be left out of it.
  const nt = list.reduce((a, m) => a + m.nt, 0), pos = new Float32Array(nt * 9), corner = new Uint16Array(nt * 3), cols = [], byKey = new Map(), seen = list.some((m) => m.rest) ? triangleSet(pos) : null;
  const number = (k) => { const key = k ? k.map((x) => Math.round(x * 255)).join() : ''; let i = byKey.get(key); if (i === undefined) { i = cols.length < 65535 ? cols.push(k) - 1 : 0; byKey.set(key, i); } return i; };
  let t = 0;
  for (const m of [...list].sort((a, b) => a.rest - b.rest)) {
    for (let i = 0; i < m.nt; i++) {
      for (let k = 0; k < 3; k++) { const a = (m.idx ? m.idx[i * 3 + k] : i * 3 + k) * 3; pos[t * 9 + k * 3] = m.pos[a]; pos[t * 9 + k * 3 + 1] = m.pos[a + 1]; pos[t * 9 + k * 3 + 2] = m.pos[a + 2]; }
      if (seen) { if (!m.rest) seen.add(t); else if (seen.has(t)) continue; }
      for (let k = 0; k < 3; k++) corner[t * 3 + k] = number(m.colour(i, k));
      t++;
    }
  }
  const out = creasedMesh(pos.subarray(0, t * 9), null, cols.length > 1 ? corner : null);
  return cols.length > 1 ? { ...out, color: null, cols } : { ...out, color: cols[0] || null };
}
function requestEdges(part) {
  const w = getGeo();
  const id = ++jobSeq;
  const onMsg = (ev) => {
    if (ev.data.id !== id) return;
    w.removeEventListener('message', onMsg);
    if (ev.data.type === 'edges') { part.edges = ev.data.edges; if (parts.includes(part)) queueEdgeRebuild(); }
  };
  w.addEventListener('message', onMsg);
  w.postMessage({ type: 'edges', id, part: part.id, pos: part.pos, idx: part.idx });
}

function buildOcctTree(root, meshParts, fileName) {
  const conv = (n) => {
    const node = { name: n.name || '', children: n.children.map(conv), parts: [] };
    for (const mi of n.meshes) { const p = meshParts[mi]; if (p) { node.parts.push(p); p.node = node; if (!p.name) p.name = node.name || 'Body'; } }
    return node;
  };
  let node = conv(root);
  // Collapse unnamed single-child wrappers.
  while (!node.parts.length && node.children.length === 1 && !node.name) node = node.children[0];
  return { name: fileName, children: node.parts.length || node.name ? [node] : node.children, parts: [] };
}

function setModel(newParts, fileNodes, ms, tessMs, keepView) {
  // Same files at another detail level: keep what was hidden, coloured and selected, and the section position.
  const same = keepView && parts.length === newParts.length && parts.every((p, i) => p.name === newParts[i].name);
  if (same) parts.forEach((p, i) => { newParts[i].visible = p.visible; newParts[i].userColor = p.userColor; });
  else selection.clear();
  stopEdges();
  parts = newParts;
  clearMeasurements(); hoverPt.visible = false;
  propsRequested = false; setAirPanel(false); $('#air-result').innerHTML = ''; airKey = null; airGrid = null; clearAirPreview();
  treeRoot = { name: 'root', children: fileNodes, parts: [] };
  loadedFiles = fileNodes.map((n) => n.file);
  sceneBox = computeBounds(parts);
  sceneBox.getBoundingSphere(sceneSphere);
  const tris = parts.reduce((s, p) => s + p.tris, 0);
  const isB = loadedFiles.every((f) => !['STL', 'OBJ', 'PLY'].includes(f.format)); // those carry no unit
  modelInfo = { tris, ms, tessMs, units: isB ? 'mm' : 'mm (assumed)' };
  if (!same) setSectionDefaults();
  rebuildBatches();
  renderTree();
  document.body.classList.add('has-model'); modelButtons(true);
  document.body.classList.remove('drawer-open'); applySidebar();
  const nm = loadedFiles.map((f) => f.name).join(', ');
  document.title = `${nm} — Partscope v${APP_VERSION}`;
  $('#status-file').textContent = nm;
  if (!keepView) fitTo(sceneBox, viewDir('iso'), false);
  requestRender();
  updateInfo();
  setStatus(`Loaded ${parts.length.toLocaleString()} part${parts.length === 1 ? '' : 's'}, ${tris.toLocaleString()} triangles in ${(ms / 1000).toFixed(2)} s`);
}

// ---------------------------------------------------------------- tree
const treeEl = $('#tree');
let nodeSeq = 0;
const nodeById = new Map();
function nodeParts(n) {
  if (!n._all) { n._all = [...n.parts]; for (const c of n.children) for (const p of nodeParts(c)) n._all.push(p); }
  return n._all;
}
function renderTree() {
  treeEl.innerHTML = '';
  nodeSeq = 0;
  nodeById.clear();
  const frag = document.createDocumentFragment();
  for (const n of treeRoot.children) frag.appendChild(treeRow(n, 0, true));
  treeEl.appendChild(frag);
  $('#tree-count').textContent = parts.length ? `${parts.length.toLocaleString()} part${parts.length === 1 ? '' : 's'}` : '';
}
function treeRow(n, depth, open) {
  n._id = ++nodeSeq;
  nodeById.set(n._id, n);
  const li = document.createElement('div');
  li.className = 'tn';
  const kids = n.children.length + (n.children.length || n.parts.length > 1 ? n.parts.length : 0);
  const leafPart = !n.children.length && n.parts.length === 1 ? n.parts[0] : null;
  const row = document.createElement('div');
  row.className = 'tr';
  row.style.paddingLeft = (6 + depth * 14) + 'px';
  row.dataset.node = n._id;
  row.innerHTML = `<button class="tw" aria-label="Expand" ${kids ? '' : 'disabled'}><svg><use href="#i-chev"/></svg></button>` +
    `<button class="eye" aria-label="Toggle visibility"><svg><use href="#i-eye"/></svg></button>` +
    `<span class="nm" title=""></span>`;
  const nm = row.querySelector('.nm');
  const label = n.name || (leafPart && leafPart.name) || 'Unnamed';
  nm.textContent = label; nm.title = label;
  if (leafPart) { row.dataset.part = leafPart.id; leafPart.row = row; }
  n.row = row;
  li.appendChild(row);
  const kidsEl = document.createElement('div');
  kidsEl.className = 'tk';
  li.appendChild(kidsEl);
  const expand = () => {
    if (kidsEl.dataset.built) return;
    kidsEl.dataset.built = '1';
    const frag = document.createDocumentFragment();
    for (const c of n.children) frag.appendChild(treeRow(c, depth + 1, false));
    if (n.children.length || n.parts.length > 1) for (const p of n.parts) frag.appendChild(partRow(p, depth + 1));
    kidsEl.appendChild(frag);
  };
  n.expand = () => { expand(); li.classList.add('open'); };
  row.querySelector('.tw').addEventListener('click', (e) => { e.stopPropagation(); expand(); li.classList.toggle('open'); });
  row.querySelector('.eye').addEventListener('click', (e) => { e.stopPropagation(); setVisible(nodeParts(n), !nodeParts(n).some((p) => p.visible)); });
  row.addEventListener('click', (e) => selectParts(nodeParts(n), e.ctrlKey || e.metaKey || e.shiftKey));
  row.addEventListener('dblclick', () => { selectParts(nodeParts(n), false); zoomSelection(); });
  if (open && kids) n.expand();
  refreshRowState(row, nodeParts(n));
  return li;
}
function partRow(p, depth) {
  const row = document.createElement('div');
  row.className = 'tr';
  row.style.paddingLeft = (6 + depth * 14) + 'px';
  row.dataset.part = p.id;
  row.innerHTML = '<button class="tw" disabled><svg><use href="#i-chev"/></svg></button><button class="eye" aria-label="Toggle visibility"><svg><use href="#i-eye"/></svg></button><span class="nm"></span>';
  row.querySelector('.nm').textContent = p.name || 'Body';
  row.querySelector('.nm').title = p.name || 'Body';
  row.querySelector('.eye').addEventListener('click', (e) => { e.stopPropagation(); setVisible([p], !p.visible); });
  row.addEventListener('click', (e) => selectParts([p], e.ctrlKey || e.metaKey || e.shiftKey));
  row.addEventListener('dblclick', () => { selectParts([p], false); zoomSelection(); });
  p.row = row;
  const w = document.createElement('div'); w.className = 'tn'; w.appendChild(row);
  refreshRowState(row, [p]);
  return w;
}
function refreshRowState(row, list) {
  const vis = list.filter((p) => p.visible).length;
  row.classList.toggle('hidden-part', vis === 0);
  row.classList.toggle('partial', vis > 0 && vis < list.length);
  const sel = list.length > 0 && list.every((p) => selection.has(p.id));
  row.classList.toggle('sel', sel);
  const eye = vis === 0 ? '#i-eye-off' : '#i-eye', use = row.querySelector('.eye use');
  if (use.getAttribute('href') !== eye) use.setAttribute('href', eye); // setting it again would redraw the icon in every row
}
function refreshTree() {
  for (const row of treeEl.querySelectorAll('.tr')) {
    const nodeId = row.dataset.node;
    if (nodeId) { const n = nodeById.get(+nodeId); if (n) refreshRowState(row, nodeParts(n)); }
    else refreshRowState(row, [parts[+row.dataset.part]]);
  }
}
function setVisible(list, v) {
  for (const p of list) p.visible = v;
  for (const p of list) if (!v) selection.delete(p.id);
  rebuildBatches();
  refreshTree();
}
function selectParts(list, additive) {
  if (!list.length && !selection.size) return; // clicking empty space with nothing selected
  if (!additive) selection.clear();
  const all = list.length && list.every((p) => selection.has(p.id));
  for (const p of list) { if (additive && all) selection.delete(p.id); else selection.add(p.id); }
  rebuildHighlight();
  refreshTree();
}
function revealInTree(p) {
  const n = p.node;
  const parentOf = (target, cur = treeRoot, path = []) => {
    if (cur === target) return path;
    for (const c of cur.children) { const r = parentOf(target, c, [...path, c]); if (r) return r; }
    return null;
  };
  const path = parentOf(n) || [];
  for (const x of path) if (x.expand) x.expand(); // new rows get their state when built
  const row = p.row || (n && n.row);
  if (row) row.scrollIntoView({ block: 'nearest' });
}
function zoomSelection() {
  const list = parts.filter((p) => selection.has(p.id) && p.visible);
  fitTo(list.length ? computeBounds(list) : computeBounds());
}

// ---------------------------------------------------------------- info panel
function fmtLen(v) { const a = Math.abs(v); return a >= 1000 ? v.toFixed(1) : a >= 10 ? v.toFixed(2) : v.toFixed(3); }
// Typical densities in g/cm³ (real alloys and grades vary by a few percent).
const MATERIALS = [
  ['al-cast', 'Cast aluminium LM6', 2.65], ['al-6061', 'Aluminium 6061', 2.70],
  ['steel', 'Carbon steel', 7.85], ['ss', 'Stainless 304/316', 8.00], ['brass', 'Brass', 8.50], ['copper', 'Copper', 8.96],
  ['glass', 'Glass, toughened', 2.50], ['boro', 'Glass, borosilicate', 2.23], ['pc', 'Polycarbonate', 1.20],
  ['pa66gf', 'Nylon PA66 GF30', 1.36], ['silicone', 'Silicone rubber', 1.15], ['water', 'Water', 1.00], ['custom', 'Custom density…', null],
];
function density() {
  const m = MATERIALS.find((x) => x[0] === settings.material) || MATERIALS[0];
  const d = m[2] == null ? Number(settings.customDensity) : m[2];
  return d > 0 && isFinite(d) ? d : null;
}
function fmtSig(v, unit) { const a = Math.abs(v); const d = a >= 1000 ? 0 : a >= 100 ? 1 : a >= 10 ? 2 : 3; return v.toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d }) + ' ' + unit; }
// Model units are millimetres (STEP is converted to mm; mesh formats are assumed to be mm).
function fmtVol(mm3) { if (Math.abs(mm3) < 1000) return fmtSig(mm3, 'mm³'); return mm3 >= 1e6 ? fmtSig(mm3 / 1e6, 'L') + ' <span class="muted">(' + fmtSig(mm3 / 1000, 'cm³') + ')</span>' : fmtSig(mm3 / 1000, 'cm³'); }
function fmtArea(mm2) { return Math.abs(mm2) < 100 ? fmtSig(mm2, 'mm²') : fmtSig(mm2 / 100, 'cm²'); }
function fmtMass(g) { return g >= 1000 ? fmtSig(g / 1000, 'kg') : fmtSig(g, 'g'); }
const BIG_PROPS = 400000; // triangles; above this the calculation waits for a click
let propsRequested = false;
function massRows(list, add) {
  const tris = list.reduce((a, p) => a + (p.mp ? 0 : p.tris), 0);
  if (tris > BIG_PROPS && !propsRequested) { add('Volume', '<button class="tb" id="props-calc" style="height:24px;border-color:var(--border)">Calculate</button>'); return ''; }
  let r;
  try { r = combinedProps(list); } catch (e) { add('Volume', '<span class="muted">not enough memory</span>'); return ''; }
  const d = density();
  add('Volume', fmtVol(r.vol));
  add('Surface area', fmtArea(r.area));
  add('Mass', d ? fmtMass(r.vol / 1000 * d) : '<span class="muted">enter a density</span>');
  if (r.com) add('Centre of mass', r.com.map(fmtLen).join(', '));
  let extra = '';
  if (r.openEdges) {
    const who = list.length === 1 ? 'This part is' : r.openParts === 1 ? `1 of these ${list.length} parts is` : `${r.openParts} of these ${list.length} parts are`;
    const edges = r.openEdges === 1 ? '1 open edge' : `${r.openEdges.toLocaleString()} open edges`;
    extra += `<div class="warn">⚠ ${who} not a closed solid (${edges}), so volume and mass are not reliable.</div>`;
  }
  if (list.length > 1) extra += '<div class="note">Parts are added up as they are; overlapping parts are counted twice.</div>';
  return extra;
}
function updateInfo() {
  const el = $('#info');
  if (!parts.length) { el.innerHTML = '<p class="muted">No model loaded.</p>'; return; }
  const selList = parts.filter((p) => selection.has(p.id));
  const rows = [];
  const add = (k, v) => rows.push(`<dt>${k}</dt><dd>${v}</dd>`);
  const extra = '';
  if (selList.length) {
    const b = computeBounds(selList);
    const s = b.getSize(new THREE.Vector3());
    add('Selected', selList.length === 1 ? esc(selList[0].name || 'Body') : `${selList.length} parts`);
    rows.push(massRows(selList, add)); // volume and mass first, so a material change shows without scrolling
    add('Triangles', selList.reduce((a, p) => a + p.tris, 0).toLocaleString());
    add('Size X', fmtLen(s.x)); add('Size Y', fmtLen(s.y)); add('Size Z', fmtLen(s.z));
    add('Centre', [b.min.x + s.x / 2, b.min.y + s.y / 2, b.min.z + s.z / 2].map(fmtLen).join(', '));
  } else {
    const f = loadedFiles;
    const s = sceneBox.getSize(new THREE.Vector3());
    const vis = parts.filter((p) => p.visible);
    if (vis.length) {
      rows.push(massRows(vis, add)); // volume and mass first, so a material change shows without scrolling
      if (vis.length < parts.length) rows.push('<div class="note">Volume and mass are for the visible parts only.</div>');
    }
    add(f.length > 1 ? 'Files' : 'File', f.map((x) => esc(x.name)).join('<br>'));
    add('Format', [...new Set(f.map((x) => x.format))].join(', '));
    add('File size', fmtBytes(f.reduce((a, x) => a + x.size, 0)));
    add('Parts', parts.length.toLocaleString());
    add('Triangles', modelInfo.tris.toLocaleString());
    add('Size X', fmtLen(s.x)); add('Size Y', fmtLen(s.y)); add('Size Z', fmtLen(s.z));
    add('Load time', (modelInfo.ms / 1000).toFixed(2) + ' s');
  }
  add('Units', modelInfo.units);
  el.innerHTML = `<dl>${rows.join('')}${extra}</dl>`;
  const pc = $('#props-calc');
  if (pc) pc.addEventListener('click', () => { pc.disabled = true; pc.textContent = 'Working…'; setTimeout(() => { propsRequested = true; updateInfo(); }, 30); });
  updateAirScope();
}
// material picker
(() => {
  const sel = $('#mat-sel');
  for (const [id, name, d] of MATERIALS) { const o = document.createElement('option'); o.value = id; o.textContent = name; sel.appendChild(o); }
  if (!MATERIALS.some((m) => m[0] === settings.material)) settings.material = DEFAULTS.material;
  sel.value = settings.material;
  const inp = $('#mat-density');
  const sync = () => {
    const m = MATERIALS.find((x) => x[0] === settings.material);
    inp.disabled = m[2] != null;
    inp.value = m[2] != null ? m[2].toFixed(2) : (settings.customDensity || '');
  };
  sync();
  sel.addEventListener('change', () => { settings.material = sel.value; saveSettings(); sync(); if (parts.length) updateInfo(); });
  inp.addEventListener('input', (e) => {
    const v = parseFloat(e.target.value);
    settings.customDensity = v > 0 && isFinite(v) ? v : null; // blank or zero: no mass shown until fixed
    saveSettings(); if (parts.length) updateInfo();
  });
})();

// ---------------------------------------------------------------- air inside (free volume)
function airParts() {
  const sel = parts.filter((p) => selection.has(p.id));
  const r = sel.length ? { list: sel, what: sel.length === 1 ? 'the selected part' : `the ${sel.length} selected parts` } : { list: parts.filter((p) => p.visible), what: parts.some((p) => !p.visible) ? 'all visible parts' : 'the whole model' };
  r.key = r.list.map((p) => p.id).join(',');
  return r;
}
let airKey = null;
let airBusy = false;
function updateAirScope() {
  if ($('#air-panel').hidden || airBusy) return;
  const { what, key, list } = airParts();
  $('#air-scope').textContent = list.length ? `Space enclosed by ${what}, minus the parts themselves. Select the enclosure parts and everything inside them, or nothing for the whole model.`
    : 'No parts are visible. Show or select the enclosure parts first.';
  $('#air-run').disabled = !list.length;
  if (key !== airKey) { $('#air-result').innerHTML = ''; airKey = null; airGrid = null; clearAirPreview(); } // result belongs to other parts
}
function setAirPanel(on) {
  $('#air-panel').hidden = !(on && parts.length);
  if (on && parts.length) {
    if (measuring) setMeasuring(false);
    if (sectionOn) setSection(false);
    if (mqMobile.matches) { document.body.classList.remove('drawer-open'); applySidebar(); }
    updateAirScope();
  }
}
let airGrid = null;      // enclosed voxels from the last result, kept for the preview
let airPreview = null;   // THREE.Mesh of the enclosed air
let airBuildId = 0;
async function showAirPreview(on) {
  if (!on) { clearAirPreview(); return; }
  if (!airGrid || airPreview) return;
  const id = ++airBuildId, grid = airGrid;
  let cancelled = false;
  const busy = startBusy('Building the 3D view of the air…', '');
  cancelHook = () => { cancelled = true; };
  try {
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
    const m = cancelled ? null : await airMesh(grid, () => cancelled, IS_ANDROID || mqMobile.matches ? 4e5 : 1.5e6); // phones: protect GPU memory
    if (!m || id !== airBuildId || grid !== airGrid) { const cb = $('#air-show'); if (cb && !airPreview) cb.checked = false; return; }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(m.pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(m.nrm, 3));
    g.computeBoundingSphere();
    airPreview = new THREE.Mesh(g, airMat);
    airPreview.raycast = () => {}; // never picked
    airPreview.renderOrder = 3;
    airPreview.matrixAutoUpdate = false;
    modelRoot.add(airPreview);
    airMat.clippingPlanes = sectionOn ? [clipPlane] : null;
    // see-through model so the air inside is visible
    if (displayMode() !== 'xray') { displayOverride = 'xray'; displaySel.value = 'xray'; updateDisplayMaterials(); }
    const note = $('#air-show-note');
    if (note) note.remove();
    const cbx = $('#air-show');
    if (cbx) cbx.parentElement.insertAdjacentHTML('afterend', `<p id="air-show-note">Blue is the space counted as air, drawn on the ${m.simplified ? 'coarser ' : ''}grid${m.simplified ? ' to keep the view fast' : ''}. It stays when you close this panel, so you can also look at it in a section view.</p>`);
    requestRender();
  } catch (e) {
    toast('Could not build the 3D view: ' + (e && e.message ? e.message : e), true);
    const cb = $('#air-show'); if (cb) cb.checked = false;
  } finally { busy.done(); }
}
function clearAirPreview() {
  airBuildId++;
  if (airPreview) { modelRoot.remove(airPreview); airPreview.geometry.dispose(); airPreview = null; requestRender(); }
  if (displayOverride) { displayOverride = null; displaySel.value = settings.display; updateDisplayMaterials(); }
  const cb = $('#air-show'); if (cb) cb.checked = false;
  const nt = $('#air-show-note'); if (nt) nt.remove();
}
async function runAir() {
  const { list, what, key } = airParts();
  if (airBusy || !overlay.hidden) return;
  if (!list.length) { updateAirScope(); return; }
  const seal = Math.max(0, parseFloat($('#air-seal').value) || 0);
  const res = Number($('#air-res').value) || 300;
  const out = $('#air-result');
  let cancelled = false;
  airBusy = true;
  const busy = startBusy('Working out the air inside…', '');
  cancelHook = () => { cancelled = true; };
  const t0 = performance.now();
  try {
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0))); // let the spinner appear first
    if (cancelled) { if (busy.current()) out.innerHTML = ''; return; }
    const props = combinedProps(list);
    clearAirPreview();
    const r = await enclosedAir(list, { res, seal, keepGrid: true }, (msg) => busy.show('Working out the air inside…', msg), () => cancelled);
    if (!r || cancelled) { out.innerHTML = ''; return; }
    airKey = key;
    airGrid = r.grid && r.air > 0 && r.enclosedVoxels > 0 ? r.grid : null;
    const rows = [`<dt>Air inside</dt><dd><b>${fmtVol(r.air)}</b></dd>`, `<dt>Parts' volume</dt><dd>${fmtVol(props.vol)}</dd>`];
    if (r.sealed) rows.push(`<dt>Openings sealed</dt><dd>up to ${seal} mm</dd>`);
    rows.push(`<dt>Grid</dt><dd>${fmtLen(r.voxel)} mm${r.reduced ? ' (coarsened to fit memory)' : ''}</dd>`, `<dt>Time</dt><dd>${((performance.now() - t0) / 1000).toFixed(1)} s</dd>`);
    let html = `<dl>${rows.join('')}</dl>`;
    if (airGrid) html += '<label class="air-show"><input type="checkbox" id="air-show"> Show the air in 3D</label>';
    if (r.air < props.vol * 1e-6 + 1e-9) {
      html += `<p class="warn">No closed space found inside ${what}. The inside probably connects to the outside through an opening (a cable entry, vent or gap). Select the parts that close it as well, or seal openings up to a larger size.</p>`;
    } else {
      html += `<p>Measured from the displayed mesh. Gaps narrower than about ${fmtLen(r.voxel)} mm count as closed${r.sealed ? '; air in sealed openings counts as inside' : ''}.</p>`;
      if (r.sealed) html += `<p class="warn">Sealing also fills narrow spaces on the outside, such as gaps between cooling fins or grooves narrower than ${seal} mm, and counts them as inside. Use the smallest size that closes your openings.</p>`;
    }
    if (props.openEdges) html += `<p class="warn">⚠ ${props.openParts} part${props.openParts > 1 ? 's are' : ' is'} not a closed solid, so this result is not reliable.</p>`;
    out.innerHTML = html;
    const cb = $('#air-show');
    if (cb) cb.addEventListener('change', () => showAirPreview(cb.checked));
  } catch (e) {
    if (busy.current()) out.innerHTML = `<p class="warn">${esc(e && e.message ? e.message : String(e))}</p>`;
  } finally {
    airBusy = false;
    busy.done();
    updateAirScope(); // if other parts were selected meanwhile, the result is not theirs: clear it
  }
}
$('#btn-air').addEventListener('click', () => setAirPanel($('#air-panel').hidden));
$('#air-close').addEventListener('click', () => setAirPanel(false));
$('#air-run').addEventListener('click', runAir);
$('#air-seal').addEventListener('keydown', (e) => { if (e.key === 'Enter') runAir(); });

function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

// ---------------------------------------------------------------- picking
const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
function pick(clientX, clientY) {
  const r = canvas.getBoundingClientRect();
  ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  if (camera === ortho) { // orthographic also shows what lies behind the camera's position: start where the view starts
    updateClipRange();
    raycaster.ray.origin.addScaledVector(raycaster.ray.direction, ortho.near);
  }
  const targets = batches; // only visible parts are batched; meshes may be hidden in Edges-only mode but are still pickable
  if (!targets.length) return null;
  for (const b of targets) ensureBVH(b);
  raycaster.firstHitOnly = true;
  const { near, far } = raycaster;
  let cutHit = null;
  if (sectionOn) { // only look along the part of the ray on the visible side of the section plane
    updateCut();
    const d = clipPlane.distanceToPoint(raycaster.ray.origin), rate = clipPlane.normal.dot(raycaster.ray.direction);
    if (d < 0 && rate <= 0) return null;
    const t = rate ? -d / rate : Infinity; // distance to the section plane
    if (d < 0) { raycaster.near = Math.max(near, t); cutHit = pickCut(t); } // looking at the cut face: nothing can be in front of it
    else if (rate < 0) raycaster.far = Math.min(far, t);
  }
  const h = cutHit ? null : raycaster.intersectObjects(targets, false)[0];
  raycaster.near = near; raycaster.far = far;
  if (!h) return cutHit;
  const tp = h.object.userData.triPart;
  h.part = parts[typeof tp === 'number' ? tp : tp[h.faceIndex]];
  return h;
}
// The part whose cut face is under the pointer, if any. t: distance along the ray to the section plane.
function pickCut(t) {
  const point = raycaster.ray.at(t, new THREE.Vector3());
  const u = point.getComponent((cut.ax + 1) % 3), v = point.getComponent((cut.ax + 2) % 3);
  for (const [part, k] of cut.parts) {
    if (!insideCut(k, u, v)) continue;
    point.setComponent(cut.ax, cut.shown); // the position the panel shows, without the hair's breadth added in applySection
    return { point, distance: t, part, cut: true };
  }
  return null;
}

let downPt = null;
const activePointers = new Set();
let multiTouch = false;
let lastTap = null;
canvas.addEventListener('pointerdown', (e) => {
  activePointers.add(e.pointerId);
  if (activePointers.size > 1) multiTouch = true;
  downPt = { x: e.clientX, y: e.clientY, b: e.button, t: performance.now() };
});
const endPointer = (e) => { activePointers.delete(e.pointerId); if (!activePointers.size) setTimeout(() => { if (!activePointers.size) multiTouch = false; }, 0); };
canvas.addEventListener('pointercancel', (e) => { endPointer(e); downPt = null; });
canvas.addEventListener('pointerup', (e) => {
  const wasMulti = multiTouch;
  endPointer(e);
  if (!downPt || downPt.b !== 0 || wasMulti) { downPt = null; return; }
  const touch = e.pointerType !== 'mouse';
  const moved = Math.hypot(e.clientX - downPt.x, e.clientY - downPt.y);
  const held = performance.now() - downPt.t;
  downPt = null;
  if (moved > (touch ? 10 : 4) || (touch && held > 600) || !parts.length) return;
  if (measuring) { measureClick(e); return; }
  const h = pick(e.clientX, e.clientY);
  if (h && h.part) { selectParts([h.part], e.ctrlKey || e.metaKey || e.shiftKey); revealInTree(h.part); }
  else if (!(e.ctrlKey || e.metaKey || e.shiftKey)) selectParts([], false);
  if (touch) { // double-tap = zoom to the tapped part
    const now = performance.now();
    if (lastTap && now - lastTap.t < 350 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 30) { zoomSelection(); lastTap = null; }
    else lastTap = { t: now, x: e.clientX, y: e.clientY };
  }
});
canvas.addEventListener('dblclick', () => { if (!measuring && parts.length) zoomSelection(); });

// ---------------------------------------------------------------- measurement
let measuring = false;
const measurements = [];
let measureStart = null;
const ptsMat = new THREE.PointsMaterial({ color: 0xff3b6b, size: 9, sizeAttenuation: false, depthTest: false, transparent: true });
const lineMat = new THREE.LineBasicMaterial({ color: 0xff3b6b, depthTest: false, transparent: true });
const hoverPt = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3)), new THREE.PointsMaterial({ color: 0xffb000, size: 11, sizeAttenuation: false, depthTest: false, transparent: true }));
hoverPt.visible = false; hoverPt.renderOrder = 10; hoverPt.frustumCulled = false;
overlayRoot.add(hoverPt);
const labelsEl = $('#labels');

function snapPoint(h, clientX, clientY, touch) {
  const r = canvas.getBoundingClientRect();
  let best = null, bestD = touch ? 28 : 12;
  const v = new THREE.Vector3(), s = new THREE.Vector3();
  const consider = () => {
    s.copy(v).project(camera);
    const sx = (s.x + 1) / 2 * r.width + r.left, sy = (1 - s.y) / 2 * r.height + r.top;
    const d = Math.hypot(sx - clientX, sy - clientY);
    if (d < bestD) { bestD = d; best = v.clone(); }
  };
  if (!h.cut) {
    const pa = h.object.geometry.getAttribute('position');
    for (const i of [h.face.a, h.face.b, h.face.c]) {
      v.fromBufferAttribute(pa, i);
      if (!sectionOn || clipPlane.distanceToPoint(v) >= 0) consider(); // not to a corner that is cut away
    }
  }
  if (sectionOn) { // corners of the cut itself
    // On the cut face: of any part, so a corner is also found from the neighbour's side of a joint. On another
    // face: only corners in the plane of that face; the rest are round an edge or hidden behind the part.
    const tol = sceneSphere.radius * 1e-4;
    for (const [part, k] of cut.parts) {
      if (!h.cut && part !== h.part) continue;
      const c = cutCorners(k);
      for (let i = 0; i < c.length; i += 2) {
        v.setComponent(cut.ax, cut.shown).setComponent((cut.ax + 1) % 3, c[i]).setComponent((cut.ax + 2) % 3, c[i + 1]);
        if (h.cut || Math.abs(s.copy(v).sub(h.point).dot(h.face.normal)) < tol) consider();
      }
    }
  }
  return best ? { p: best, snapped: true } : { p: h.point.clone(), snapped: false };
}
let hoverQueued = false, lastHover = null;
canvas.addEventListener('pointermove', (e) => {
  if (!measuring || e.buttons || e.pointerType !== 'mouse') return;
  lastHover = e;
  if (hoverQueued) return;
  hoverQueued = true;
  requestAnimationFrame(() => {
    hoverQueued = false;
    const h = pick(lastHover.clientX, lastHover.clientY);
    if (h) {
      const s = snapPoint(h, lastHover.clientX, lastHover.clientY);
      hoverPt.geometry.attributes.position.setXYZ(0, s.p.x, s.p.y, s.p.z);
      hoverPt.geometry.attributes.position.needsUpdate = true;
      hoverPt.material.color.set(s.snapped ? 0x00c853 : 0xffb000);
      hoverPt.visible = true;
    } else hoverPt.visible = false;
    requestRender();
  });
});
canvas.addEventListener('pointerleave', () => { if (hoverPt.visible) { hoverPt.visible = false; requestRender(); } });

function measureClick(e) {
  const h = pick(e.clientX, e.clientY);
  if (!h) return;
  const { p } = snapPoint(h, e.clientX, e.clientY, e.pointerType !== 'mouse');
  if (!measureStart) {
    measureStart = { p, obj: new THREE.Points(new THREE.BufferGeometry().setFromPoints([p]), ptsMat) };
    measureStart.obj.renderOrder = 9; measureStart.obj.frustumCulled = false;
    overlayRoot.add(measureStart.obj);
    $('#measure-hint').textContent = 'Click the second point.';
  } else {
    const a = measureStart.p, b = p;
    overlayRoot.remove(measureStart.obj); measureStart.obj.geometry.dispose();
    const grp = new THREE.Group();
    const ln = new THREE.Line(new THREE.BufferGeometry().setFromPoints([a, b]), lineMat);
    const pts = new THREE.Points(new THREE.BufferGeometry().setFromPoints([a, b]), ptsMat);
    ln.renderOrder = pts.renderOrder = 9; ln.frustumCulled = pts.frustumCulled = false;
    grp.add(ln, pts);
    overlayRoot.add(grp);
    const d = b.clone().sub(a);
    const label = document.createElement('div');
    label.className = 'mlabel';
    label.textContent = fmtLen(d.length());
    labelsEl.appendChild(label);
    measurements.push({ a, b, d, grp, label });
    measureStart = null;
    showMeasureResult(measurements[measurements.length - 1]);
    $('#measure-hint').textContent = MEASURE_HINT;
  }
  requestRender();
}
function showMeasureResult(m) {
  const u = modelInfo ? modelInfo.units.replace(' (assumed)', '') : '';
  $('#measure-result').innerHTML = m ? `<dl><dt>Distance</dt><dd><b>${fmtLen(m.d.length())}</b> ${u}</dd><dt>ΔX</dt><dd>${fmtLen(Math.abs(m.d.x))}</dd><dt>ΔY</dt><dd>${fmtLen(Math.abs(m.d.y))}</dd><dt>ΔZ</dt><dd>${fmtLen(Math.abs(m.d.z))}</dd></dl>` : '';
}
const _lv = new THREE.Vector3();
function updateMeasureLabels() {
  if (!measurements.length) return;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  for (const m of measurements) {
    _lv.copy(m.a).add(m.b).multiplyScalar(0.5).project(camera);
    const vis = _lv.z < 1 && _lv.z > -1;
    m.label.style.display = vis ? '' : 'none';
    m.label.style.transform = `translate(${((_lv.x + 1) / 2 * w).toFixed(1)}px, ${((1 - _lv.y) / 2 * h).toFixed(1)}px) translate(-50%, -130%)`;
  }
}
const MEASURE_HINT = 'Click two points to measure. Points snap to nearby vertices (green).';
function cancelMeasureStart() {
  if (!measureStart) return;
  overlayRoot.remove(measureStart.obj); measureStart.obj.geometry.dispose(); measureStart = null;
  $('#measure-hint').textContent = MEASURE_HINT;
  requestRender();
}
function clearMeasurements() {
  for (const m of measurements) { overlayRoot.remove(m.grp); m.grp.children.forEach((c) => c.geometry.dispose()); m.label.remove(); }
  measurements.length = 0;
  cancelMeasureStart();
  showMeasureResult(null);
  requestRender();
}
function setMeasuring(on) {
  measuring = on && parts.length > 0;
  if (measuring) $('#air-panel').hidden = true;
  $('#btn-measure').setAttribute('aria-pressed', String(measuring));
  $('#measure-panel').hidden = !measuring;
  canvas.classList.toggle('crosshair', measuring);
  if (!measuring) { hoverPt.visible = false; cancelMeasureStart(); }
  requestRender();
}
$('#btn-measure').addEventListener('click', () => setMeasuring(!measuring));
$('#measure-clear').addEventListener('click', clearMeasurements);
$('#measure-close').addEventListener('click', () => setMeasuring(false));

// ---------------------------------------------------------------- section plane
let sectionOn = false;
const section = { axis: 'z', t: 0.5, flip: false };
function setSectionDefaults() { section.t = 0.5; $('#sec-slider').value = 500; }
function applySection() {
  const ax = { x: 0, y: 1, z: 2 }[section.axis];
  const mn = sceneBox.min.getComponent(ax), mx = sceneBox.max.getComponent(ax);
  const span = mx - mn;
  const c = mn - span * 0.001 + (span * 1.002) * section.t;
  // Cut a hair's breadth into the side that stays. Flat faces lying exactly on the plane (common at the middle of a
  // symmetrical model) are then clearly cut away; exactly on it, rounding decides pixel by pixel.
  const far = Math.max(...sceneBox.min.toArray().map(Math.abs), ...sceneBox.max.toArray().map(Math.abs));
  const at = Math.fround(c + (section.flip ? 1 : -1) * (sceneSphere.radius * 1e-5 + far * 5e-7));
  clipPlane.normal.set(0, 0, 0).setComponent(ax, section.flip ? 1 : -1);
  clipPlane.constant = section.flip ? -at : at;
  const planes = sectionOn ? [clipPlane] : null;
  for (const m of allModelMaterials()) m.clippingPlanes = planes;
  Object.assign(cut, { ax, at, shown: c });
  cutDirty = true;
  $('#sec-val').textContent = parts.length ? `${section.axis.toUpperCase()} = ${fmtLen(c)}` : '';
  requestRender();
}
// The cut face: every visible part's outline where the plane goes through it, filled, with a line around each part.
// Worked out just before drawing (or picking), so dragging the slider does it at most once per frame.
function updateCut() {
  if (!cutDirty) return;
  cutDirty = false;
  if (cutLinesObj) { disposeObj(cutLinesObj); cutLinesObj = null; }
  // Selecting, colouring or changing the display style leaves the plane where it was: keep the outlines already worked out.
  const key = `${cut.ax} ${cut.at}`, known = key === cut.key ? cut.parts : new Map();
  cut.key = key; cut.parts = new Map();
  if (sectionOn) {
    for (const p of parts) {
      const k = p.visible && (known.get(p) || cutPart(p, cut.ax, cut.at));
      if (k) cut.parts.set(p, k);
    }
  }
  for (const [p, m] of cutOpen) if (!cut.parts.has(p) || cut.parts.get(p).filled) { disposeObj(m); cutOpen.delete(p); }
  for (const [p, k] of cut.parts) {
    if (k.filled || cutOpen.has(p)) continue;
    const m = new THREE.Mesh(concatParts([p]).geometry, cutOpenMat);
    m.matrixAutoUpdate = false; m.raycast = () => {};
    modelRoot.add(m); cutOpen.set(p, m);
  }
  const list = [...cut.parts.values()];
  cutFace.set(cutFace.on ? list : [], cut.ax, cut.at);
  cutSelFace.set([...cut.parts].filter(([p]) => selection.has(p.id)).map(([, k]) => k), cut.ax, cut.at);
  if (list.length) { // in plain Shaded they have the cut's own colour: not seen as lines, but they close hairline joints between parts
    cutLinesObj = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(cutLines(list, cut.ax, cut.at), 3)), cutLineMat);
    cutLinesObj.matrixAutoUpdate = false; cutLinesObj.frustumCulled = false; cutLinesObj.renderOrder = 0.4;
    cutLinesObj.raycast = () => {};
    modelRoot.add(cutLinesObj);
  }
}
function setSection(on) {
  sectionOn = on && parts.length > 0;
  if (sectionOn) $('#air-panel').hidden = true;
  $('#btn-section').setAttribute('aria-pressed', String(sectionOn));
  $('#section-panel').hidden = !sectionOn;
  applySection();
}
$('#btn-section').addEventListener('click', () => setSection(!sectionOn));
$('#section-close').addEventListener('click', () => setSection(false));
$('#sec-slider').addEventListener('input', (e) => { section.t = e.target.value / 1000; applySection(); });
$$('[data-sec-axis]').forEach((b) => b.addEventListener('click', () => {
  section.axis = b.dataset.secAxis;
  $$('[data-sec-axis]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  applySection();
}));
$('#sec-flip').addEventListener('change', (e) => { section.flip = e.target.checked; applySection(); });

// ---------------------------------------------------------------- UI wiring
function setStatus(t) { $('#status-msg').textContent = t; }
let toastTimer = 0;
function toast(msg, isErr) {
  const t = $('#toast');
  t.textContent = msg; t.className = isErr ? 'show err' : 'show';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = ''; }, isErr ? 6000 : 3000);
}

const fileInput = $('#file');
if (!IS_ANDROID) fileInput.accept = Object.keys(FORMATS).map((e) => '.' + e).join(','); // Android greys out CAD files if filtered
$('#btn-open').addEventListener('click', () => fileInput.click());
$('#empty-open').addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', () => { if (fileInput.files.length) openFiles(fileInput.files); fileInput.value = ''; });

let dragDepth = 0;
const dragsFiles = (e) => !!e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files'); // not text or a link
const endDrag = () => { dragDepth = 0; document.body.classList.remove('dragging'); };
window.addEventListener('dragenter', (e) => { if (!dragsFiles(e)) return; e.preventDefault(); dragDepth++; document.body.classList.add('dragging'); });
window.addEventListener('dragleave', (e) => { if (dragsFiles(e) && --dragDepth <= 0) endDrag(); });
window.addEventListener('dragover', (e) => { if (dragsFiles(e)) e.preventDefault(); });
window.addEventListener('drop', (e) => {
  e.preventDefault(); endDrag();
  if (e.dataTransfer && e.dataTransfer.files.length) openFiles(e.dataTransfer.files);
});

$('#btn-fit').addEventListener('click', () => fitTo(computeBounds()));
$$('[data-view]').forEach((b) => b.addEventListener('click', () => { setView(b.dataset.view); closeMenus(); }));
$('#btn-proj').addEventListener('click', () => setProjection(settings.projection === 'ortho' ? 'persp' : 'ortho'));

const displaySel = $('#display');
displaySel.value = settings.display;
displaySel.addEventListener('change', () => { settings.display = displaySel.value; displayOverride = null; saveSettings(); updateDisplayMaterials(); requestRender(); });

// ---------------------------------------------------------------- screenshots
const shotDlg = $('#shot-dlg');
function maxShotSide() {
  const gl = renderer.getContext();
  const lim = Math.min(renderer.capabilities.maxTextureSize, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE), ...gl.getParameter(gl.MAX_VIEWPORT_DIMS));
  return Math.min(lim, (IS_ANDROID || mqMobile.matches) ? 4096 : 7680);
}
function shotSize(scale) {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  const dpr = Math.min(Math.max(window.devicePixelRatio || 1, 1), 3); // 1x = the screen's real pixels
  let W = w * dpr * scale, H = h * dpr * scale;
  const f = Math.min(1, maxShotSide() / Math.max(W, H));
  W = Math.round(W * f); H = Math.round(H * f);
  return { W, H, k: W / w };
}
function refreshShotDlg() {
  const o = settings.shot;
  $$('[data-shot-scale]').forEach((b) => {
    const sc = +b.dataset.shotScale;
    const { W, H } = shotSize(sc);
    b.setAttribute('aria-pressed', String(sc === o.scale));
    b.querySelector('small').textContent = `${W}×${H}`;
  });
  $('#shot-format').value = o.format;
  $('#shot-quality').value = Math.round(o.quality * 100);
  $('#shot-qval').textContent = Math.round(o.quality * 100) + '%';
  $('#shot-quality-row').hidden = o.format === 'png';
  const tr = $('#shot-bg option[value=transparent]');
  tr.disabled = o.format === 'jpeg';
  if (o.format === 'jpeg' && o.bg === 'transparent') o.bg = 'theme';
  $('#shot-bg').value = o.bg;
  $('#shot-measures').checked = o.measures;
  $('#shot-measures-row').hidden = !measurements.length;
  const { W, H } = shotSize(o.scale);
  $('#shot-summary').textContent = `${W} × ${H} px, ${o.format.toUpperCase()}`;
}
$('#btn-shot').addEventListener('click', () => { if (!parts.length) return; refreshShotDlg(); shotDlg.showModal(); });
$$('[data-shot-scale]').forEach((b) => b.addEventListener('click', () => { settings.shot.scale = +b.dataset.shotScale; saveSettings(); refreshShotDlg(); }));
$('#shot-format').addEventListener('change', (e) => { settings.shot.format = e.target.value; saveSettings(); refreshShotDlg(); });
$('#shot-quality').addEventListener('input', (e) => { settings.shot.quality = e.target.value / 100; saveSettings(); refreshShotDlg(); });
$('#shot-bg').addEventListener('change', (e) => { settings.shot.bg = e.target.value; saveSettings(); });
$('#shot-measures').addEventListener('change', (e) => { settings.shot.measures = e.target.checked; saveSettings(); });
$('#shot-cancel').addEventListener('click', () => shotDlg.close());
shotDlg.addEventListener('click', (e) => { if (e.target === shotDlg) shotDlg.close(); });
$('#shot-save').addEventListener('click', () => doShot(false));
const shareBtn = $('#shot-share');
shareBtn.hidden = !ANDROID_HOST && !(navigator.canShare && navigator.canShare({ files: [new File([''], 'x.png', { type: 'image/png' })] }));
shareBtn.addEventListener('click', () => doShot(true));

async function doShot(share) {
  const o = settings.shot;
  const btns = [$('#shot-save'), shareBtn];
  btns.forEach((b) => { b.disabled = true; });
  $('#shot-summary').textContent = 'Rendering…';
  await nextFrame();
  try {
    const { blob, W, H } = await captureImage(o);
    const ext = { 'image/jpeg': 'jpg', 'image/webp': 'webp' }[blob.type] || 'png'; // Safari can't make WebP and gives a PNG instead
    const name = `${loadedFiles[0] ? loadedFiles[0].name.replace(/\.[^.]+$/, '') : 'model'}_${W}x${H}.${ext}`;
    if (ANDROID_HOST) {
      const b64 = await blobToBase64(blob);
      if (share) ANDROID_HOST.shareFile(b64, name, blob.type); else ANDROID_HOST.saveFile(b64, name, blob.type);
    } else if (TAURI && !share) {
      const saved = await TAURI.core.invoke('save_file', new Uint8Array(await blob.arrayBuffer()), { headers: { 'x-file-name': encodeURIComponent(name) } });
      if (saved) toast('Saved ' + saved);
    } else if (share) {
      try { await navigator.share({ files: [new File([blob], name, { type: blob.type })], title: name }); }
      catch (e) { if (e.name !== 'AbortError') throw e; }
    } else {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      toast(`Saved ${name}`);
    }
    shotDlg.close();
  } catch (e) {
    toast('Screenshot failed: ' + (e && e.message ? e.message : e) + '. Try a smaller size.', true);
  } finally {
    btns.forEach((b) => { b.disabled = false; });
    refreshShotDlg();
  }
}

async function blobToBase64(blob) {
  const u8 = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
}

async function captureImage(o) {
  const { W, H, k } = shotSize(o.scale);
  const mime = o.format === 'jpeg' ? 'image/jpeg' : o.format === 'webp' ? 'image/webp' : 'image/png';
  const bgMode = o.format === 'jpeg' && o.bg === 'transparent' ? 'theme' : o.bg;
  const bgColor = bgMode === 'white' ? '#ffffff' : cssVar('--vp-solid');
  // Save state
  const prev = { bg: scene.background, pr: renderer.getPixelRatio(), edge: edgeMat.color.clone(), hidden: hiddenLineMat.color.clone(), pts: ptsMat.size, hover: hoverPt.visible };
  const cutLineColor = cutLineMat.color.clone();
  const thin = [], fat = [], measureObjs = []; // thin lines hidden while thicker ones, to suit the size, take their place
  let fatMeasure = null, blob;
  const prevOverlay = overlayRoot.visible;
  try { // from here on the view is changed; whatever goes wrong (e.g. no memory for the thick lines), it is put back
    scene.background = bgMode === 'transparent' ? null : new THREE.Color(bgColor);
    if (bgMode === 'white') { hiddenLineMat.color.set('#ffffff'); if (displayMode() !== 'shaded-edges') edgeMat.color.set('#1c2025'); }
    hoverPt.visible = false;
    ptsMat.size = prev.pts * k;
    updateCut();
    if (displayMode() !== 'shaded') cutLineMat.color.copy(edgeMat.color);
    for (const l of k > 1.01 ? [edgeLines, cutLinesObj].filter((l) => l && l.visible) : []) {
      const m = new LineMaterial({ color: l.material.color, linewidth: Math.max(1, k * 1.05), clippingPlanes: l.material.clippingPlanes });
      m.resolution.set(W, H);
      const f = new LineSegments2(new LineSegmentsGeometry().setPositions(l.geometry.attributes.position.array), m);
      f.frustumCulled = false; f.renderOrder = l.renderOrder;
      l.visible = false; thin.push(l);
      modelRoot.add(f); fat.push(f);
    }
    if (!o.measures || !measurements.length) overlayRoot.visible = false; // leave out measurement lines and points
    else if (k > 1.01) {
      const arr = [];
      for (const m of measurements) { arr.push(m.a.x, m.a.y, m.a.z, m.b.x, m.b.y, m.b.z); const ln = m.grp.children[0]; measureObjs.push(ln); ln.visible = false; }
      const mm = new LineMaterial({ color: 0xff3b6b, linewidth: k * 1.2, depthTest: false, transparent: true });
      mm.resolution.set(W, H);
      fatMeasure = new LineSegments2(new LineSegmentsGeometry().setPositions(arr), mm);
      fatMeasure.renderOrder = 9; fatMeasure.frustumCulled = false;
      overlayRoot.add(fatMeasure);
    }
    capturing = true;
    renderer.setPixelRatio(1);
    renderer.setSize(W, H, false);
    updateClipRange();
    headlight.position.copy(camera.position);
    renderer.render(scene, camera);
    const wantLabels = o.measures && measurements.length;
    if (!wantLabels) {
      blob = await new Promise((res) => canvas.toBlob(res, mime, o.quality));
    } else {
      // Composite the measurement labels onto the image.
      const c2 = document.createElement('canvas');
      c2.width = W; c2.height = H;
      const ctx = c2.getContext('2d');
      ctx.drawImage(canvas, 0, 0);
      const fs = Math.round(12 * k);
      ctx.font = `600 ${fs}px ui-monospace, Consolas, monospace`;
      ctx.textBaseline = 'middle';
      for (const m of measurements) {
        _lv.copy(m.a).add(m.b).multiplyScalar(0.5).project(camera);
        if (_lv.z >= 1 || _lv.z <= -1) continue;
        const x = (_lv.x + 1) / 2 * W, y = (1 - _lv.y) / 2 * H - fs * 1.3;
        const text = fmtLen(m.d.length());
        const tw = ctx.measureText(text).width, padX = 7 * k, bh = fs * 1.6;
        ctx.fillStyle = '#ff3b6b';
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(x - tw / 2 - padX, y - bh / 2, tw + padX * 2, bh, 5 * k); else ctx.rect(x - tw / 2 - padX, y - bh / 2, tw + padX * 2, bh);
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.fillText(text, x - tw / 2, y + k * 0.5);
      }
      blob = await new Promise((res) => c2.toBlob(res, mime, o.quality));
    }
  } finally {
    for (const f of fat) { modelRoot.remove(f); f.geometry.dispose(); f.material.dispose(); }
    for (const l of thin) l.visible = true;
    if (fatMeasure) { overlayRoot.remove(fatMeasure); fatMeasure.geometry.dispose(); fatMeasure.material.dispose(); }
    measureObjs.forEach((o) => { o.visible = true; });
    overlayRoot.visible = prevOverlay;
    scene.background = prev.bg;
    edgeMat.color.copy(prev.edge); cutLineMat.color.copy(cutLineColor); hiddenLineMat.color.copy(prev.hidden);
    ptsMat.size = prev.pts; hoverPt.visible = prev.hover;
    renderer.setPixelRatio(prev.pr);
    capturing = false;
    resize(true); // draws the normal view again
  }
  if (!blob) throw new Error('the image could not be created');
  return { blob, W, H };
}

// ---------------------------------------------------------------- full screen
const fsBtn = $('#btn-fs');
const fsEnabled = ANDROID_HOST || TAURI || document.fullscreenEnabled || document.webkitFullscreenEnabled;
if (!fsEnabled) fsBtn.hidden = true;
let hostFullscreen = false;
function setHostFullscreen(on) {
  if (ANDROID_HOST) ANDROID_HOST.setFullscreen(on);
  else if (TAURI) TAURI.core.invoke('set_fullscreen', { on }).then(() => { hostFullscreen = on; onFs(on); }).catch(() => {});
}
function toggleFullscreen() {
  if (!fsEnabled) return;
  if (ANDROID_HOST) { setHostFullscreen(!ANDROID_HOST.isFullscreen()); return; }
  if (TAURI) { setHostFullscreen(!hostFullscreen); return; }
  const el = document.fullscreenElement || document.webkitFullscreenElement;
  if (el) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
  else { const r = document.documentElement; const req = r.requestFullscreen || r.webkitRequestFullscreen; const pr = req.call(r, { navigationUI: 'hide' }); if (pr && pr.catch) pr.catch(() => toast('Full screen is not available here.', true)); }
}
fsBtn.addEventListener('click', toggleFullscreen);
const onFs = (forced) => {
  const on = typeof forced === 'boolean' ? forced : !!(document.fullscreenElement || document.webkitFullscreenElement);
  fsBtn.setAttribute('aria-pressed', String(on));
  fsBtn.querySelector('use').setAttribute('href', on ? '#i-fs-exit' : '#i-fs');
  fsBtn.querySelector('.lbl').textContent = on ? 'Exit full' : 'Full screen';
  fsBtn.title = on ? 'Exit full screen (Shift+F)' : 'Full screen (Shift+F)';
  fitToolbar();
};
document.addEventListener('fullscreenchange', () => onFs());
document.addEventListener('webkitfullscreenchange', () => onFs());

// ---------------------------------------------------------------- files handed over by the Windows / Android app, or an installed web app
async function pullAndroidFiles() {
  let list = [];
  try { list = JSON.parse(ANDROID_HOST.takeOpenedFiles() || '[]'); } catch (e) { return; }
  await readAndOpen(list, async (f, signal) => {
    const res = await fetch(f.url, { signal });
    if (!res.ok) throw new Error('not readable');
    return res.arrayBuffer();
  });
}
async function pullTauriFiles() {
  let list = [];
  try { list = await TAURI.core.invoke('take_opened_files'); } catch (e) { return; }
  await readAndOpen(list, (f) => TAURI.core.invoke('read_opened_file', { id: f.id }));
}
window.__ocvHostEvent = (type, arg) => {
  if (type === 'open') pullAndroidFiles();
  else if (type === 'fullscreen') onFs(!!arg);
};
// Android back button: close whatever is open first; return '1' if handled.
window.__ocvBack = () => {
  if (!$('#loading').hidden && cancelHook) { cancelHook(); return '1'; }
  const dlg = $$('dialog[open]')[0];
  if (dlg) { dlg.close(); return '1'; }
  if ($$('.menu[open]').length) { closeMenus(); return '1'; }
  if (document.body.classList.contains('drawer-open')) { document.body.classList.remove('drawer-open'); applySidebar(); return '1'; }
  if (measuring) { setMeasuring(false); return '1'; }
  if (sectionOn) { setSection(false); return '1'; }
  if (!$('#air-panel').hidden) { setAirPanel(false); return '1'; }
  if (ANDROID_HOST && ANDROID_HOST.isFullscreen()) { ANDROID_HOST.setFullscreen(false); return '1'; }
  return '';
};
// Android: a short vibration on button presses (also follows the phone's own touch-feedback setting).
if (ANDROID_HOST && ANDROID_HOST.haptic) {
  $('#haptics-row').hidden = false;
  const hs = $('#set-haptics');
  hs.checked = settings.haptics;
  hs.addEventListener('change', () => { settings.haptics = hs.checked; saveSettings(); });
  const TAPPABLE = 'button, summary, select, input[type=checkbox], input[type=color], .tr, .gz-dot';
  document.addEventListener('pointerdown', (e) => {
    if (!settings.haptics || e.pointerType === 'mouse') return;
    const t = e.target.closest(TAPPABLE);
    if (t && !t.disabled) { try { ANDROID_HOST.haptic(); } catch (err) { /* older app */ } }
  }, { passive: true, capture: true });
}

// Links to the project pages open in the normal browser from the apps.
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href^="https://"]');
  if (!a || !TAURI) return;
  e.preventDefault();
  TAURI.core.invoke('open_url', { url: a.href }).catch(() => {});
});

// ---------------------------------------------------------------- colours
const SWATCHES = ['#b4bac2', '#e8e8e8', '#8a9099', '#4a5058', '#d8c9a8', '#c47c3b', '#d64545', '#e0a030', '#4caf50', '#2f6fde', '#7b5cd6', '#1a1a1a'];
$('#swatches').innerHTML = SWATCHES.map((c) => `<button class="sw" style="background:${c}" data-color="${c}" title="${c}" aria-label="Colour ${c}"></button>`).join('');
function refreshColorPop() {
  const sel = parts.filter((p) => selection.has(p.id));
  $('#color-target').textContent = sel.length ? (sel.length === 1 ? `Selected: ${sel[0].name || 'part'}` : `Selected: ${sel.length} parts`) : 'Whole model';
  const cur = sel.length ? (sel[0].userColor || null) : settings.modelColor;
  $('#color-custom').value = cur || settings.modelColor;
  $$('#swatches .sw').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.color === cur)));
  $('#set-colors2').checked = settings.fileColors;
  $('#color-reset').disabled = !parts.some((p) => p.userColor) && settings.modelColor === DEFAULTS.modelColor && settings.fileColors;
}
let colorQueued = null;
function applyColor(hex) {
  hex = hex.toLowerCase();
  const sel = parts.filter((p) => selection.has(p.id));
  if (sel.length) {
    for (const p of sel) p.userColor = hex;
    queueColorRebuild();
  } else {
    settings.modelColor = hex;
    const fromFile = settings.fileColors && parts.some((p) => p.color || p.cols), hadOverrides = parts.some((p) => p.userColor) || fromFile;
    for (const p of parts) p.userColor = null;
    if (fromFile) { settings.fileColors = false; $('#set-colors').checked = false; }
    saveSettings();
    const dm = matCache.get('default');
    if (dm) dm.color.set(hex);
    xrayMat.color.set(hex);
    if (hadOverrides) queueColorRebuild(); else requestRender();
  }
  refreshColorPop();
}
function queueColorRebuild() {
  if (colorQueued) return;
  colorQueued = requestAnimationFrame(() => { colorQueued = null; rebuildBatches(); });
}
$('#swatches').addEventListener('click', (e) => { const b = e.target.closest('[data-color]'); if (b) applyColor(b.dataset.color); });
// Dragging the custom colour: whole-model colour updates live (cheap); part colours update at most ~6 times a second.
let colorDragTimer = 0;
$('#color-custom').addEventListener('input', (e) => {
  if (!selection.size) { applyColor(e.target.value); return; }
  clearTimeout(colorDragTimer);
  colorDragTimer = setTimeout(() => applyColor(e.target.value), 160);
});
$('#color-custom').addEventListener('change', (e) => { clearTimeout(colorDragTimer); applyColor(e.target.value); });
$('#set-colors2').addEventListener('change', (e) => { settings.fileColors = e.target.checked; $('#set-colors').checked = e.target.checked; saveSettings(); rebuildBatches(); refreshColorPop(); });
$('#color-reset').addEventListener('click', () => {
  for (const p of parts) p.userColor = null;
  settings.modelColor = DEFAULTS.modelColor; settings.fileColors = true; $('#set-colors').checked = true; saveSettings();
  const dm = matCache.get('default'); if (dm) dm.color.set(settings.modelColor);
  xrayMat.color.set(settings.modelColor);
  rebuildBatches(); repaintFaces(); refreshColorPop();
});
$('#color-menu').addEventListener('toggle', (e) => { if (e.target.open) refreshColorPop(); });

// Greyed-out buttons can't be reached with the keyboard either.
function modelButtons(on) { $$('.needs-model').forEach((el) => { el.inert = !on; }); }
modelButtons(false);

// Menus
function closeMenus() { $$('.menu[open]').forEach((m) => m.removeAttribute('open')); }
document.addEventListener('click', (e) => { $$('.menu[open]').forEach((m) => { if (!m.contains(e.target)) m.removeAttribute('open'); }); });

// Settings
$$('[data-theme-opt]').forEach((b) => b.addEventListener('click', () => { settings.theme = b.dataset.themeOpt; saveSettings(); applyTheme(); }));
$('#btn-theme').addEventListener('click', () => { settings.theme = effectiveTheme() === 'dark' ? 'light' : 'dark'; saveSettings(); applyTheme(); });
const upSel = $('#set-up'); upSel.value = settings.up;
upSel.addEventListener('change', () => {
  settings.up = upSel.value; saveSettings();
  const su = screenUp(); makeControls(); camera.up.copy(su); controls.update(); // no jump before the turn
  setView('iso');
});
const rotSel = $('#set-rotation'); rotSel.value = settings.rotation === 'free' ? 'free' : 'turntable';
rotSel.addEventListener('change', () => {
  settings.rotation = rotSel.value; saveSettings();
  if (settings.rotation === 'turntable' && parts.length) { // turn a tilted view level again, smoothly
    const level = levelUp();
    if (level) startAnim(camera.position.clone(), controls.target.clone(), camera.zoom, true, null, level);
  }
});
const qSel = $('#set-quality'); qSel.value = settings.quality;
qSel.addEventListener('change', async () => {
  settings.quality = qSel.value;
  if (modelQuality && loadedFiles.every((f) => f.buffer)) {
    const opened = await loadSources(loadedFiles.map((f) => ({ name: f.name, size: f.size, buffer: f.buffer.slice(0) })), { keepView: true });
    if (opened === null) return; // changed again, or another file opened: that one decides
  }
  saveSettings();
});
const colSel = $('#set-colors'); colSel.checked = settings.fileColors;
colSel.addEventListener('change', () => { settings.fileColors = colSel.checked; saveSettings(); rebuildBatches(); });
// (the colour menu has the same switch)

// Tree actions
$('#tree-showall').addEventListener('click', () => setVisible(parts, true));
$('#tree-hide').addEventListener('click', () => { const l = parts.filter((p) => selection.has(p.id)); if (l.length) setVisible(l, false); });
$('#tree-isolate').addEventListener('click', isolate);
function isolate() {
  if (!selection.size) return;
  for (const p of parts) p.visible = selection.has(p.id);
  rebuildBatches(); refreshTree(); zoomSelection();
}
$('#btn-sidebar').addEventListener('click', () => {
  if (mqMobile.matches) { document.body.classList.toggle('drawer-open'); applySidebar(); return; }
  if (mqShort.matches) shortSide = !shortSide; else { settings.sidebar = !settings.sidebar; saveSettings(); }
  applySidebar();
});
$('#drawer-bd').addEventListener('click', () => { document.body.classList.remove('drawer-open'); applySidebar(); });
function applySidebar() {
  const open = mqShort.matches ? shortSide : settings.sidebar;
  document.body.classList.toggle('no-sidebar', !open);
  const on = mqMobile.matches ? document.body.classList.contains('drawer-open') : open;
  $('#btn-sidebar').setAttribute('aria-pressed', String(on));
}
mqMobile.addEventListener('change', () => { document.body.classList.remove('drawer-open'); applySidebar(); });
mqShort.addEventListener('change', () => { shortSide = false; applySidebar(); });
applySidebar();

// Side panel width: drag its right edge (or use the arrow keys on it); double-click resets. Desktop layout only.
const SIDE_MIN = 220, SIDE_DEFAULT = DEFAULTS.sideWidth;
function sideMax() { return Math.max(SIDE_MIN, Math.min(900, window.innerWidth - 360)); }
function applySideWidth() {
  const w = Math.round(Math.min(sideMax(), Math.max(SIDE_MIN, Number(settings.sideWidth) || SIDE_DEFAULT)));
  document.body.style.setProperty('--side-w', w + 'px');
  sideGrip.setAttribute('aria-valuenow', w); sideGrip.setAttribute('aria-valuemin', SIDE_MIN); sideGrip.setAttribute('aria-valuemax', Math.round(sideMax()));
  return w;
}
function setSideWidth(w) { settings.sideWidth = Math.round(Math.min(sideMax(), Math.max(SIDE_MIN, w))); applySideWidth(); }
const sideGrip = $('#side-grip');
let sideDrag = null;
sideGrip.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  e.preventDefault();
  sideGrip.setPointerCapture(e.pointerId);
  sideDrag = { x: e.clientX, w: $('#side').getBoundingClientRect().width };
  document.body.classList.add('side-resizing');
});
sideGrip.addEventListener('pointermove', (e) => { if (sideDrag) setSideWidth(sideDrag.w + e.clientX - sideDrag.x); });
const endSideDrag = () => { if (!sideDrag) return; sideDrag = null; document.body.classList.remove('side-resizing'); saveSettings(); };
sideGrip.addEventListener('pointerup', endSideDrag);
sideGrip.addEventListener('pointercancel', endSideDrag);
sideGrip.addEventListener('lostpointercapture', endSideDrag);
sideGrip.addEventListener('dblclick', () => { setSideWidth(SIDE_DEFAULT); saveSettings(); });
sideGrip.addEventListener('keydown', (e) => {
  const step = e.shiftKey ? 64 : 16;
  const d = { ArrowLeft: -step, ArrowRight: step }[e.key];
  if (d) { setSideWidth($('#side').getBoundingClientRect().width + d); saveSettings(); }
  else if (e.key === 'Home' || e.key === 'Enter') { setSideWidth(SIDE_DEFAULT); saveSettings(); }
  else return;
  e.preventDefault(); e.stopPropagation();
});
window.addEventListener('resize', applySideWidth); // keep it within the window, without changing the saved width
applySideWidth();

// Toolbar: always fits. Labels go first, then the app name, measured against the real width
// (label lengths change with fonts and display scaling, so fixed breakpoints are not enough).
// Phones: the 3D view ends where the bottom toolbar starts, also when larger text makes the toolbar taller.
new ResizeObserver(() => { if (mqMobile.matches) document.body.style.setProperty('--tools-h', $('#tools').offsetHeight + 'px'); }).observe($('#tools'));
function fitToolbar() {
  const topBar = document.getElementById('top');
  const tiers = ['t1', 't2', 't3', 't4'];
  topBar.classList.remove(...tiers);
  for (const t of tiers) {
    if (topBar.scrollWidth <= topBar.clientWidth + 1) break;
    topBar.classList.add(t);
  }
}
new ResizeObserver(() => fitToolbar()).observe(document.getElementById('top'));
mqMobile.addEventListener('change', fitToolbar);

// About dialog
const about = $('#about');
$('#btn-about').addEventListener('click', () => about.showModal());
$('#about-close').addEventListener('click', () => about.close());
about.addEventListener('click', (e) => { if (e.target === about) about.close(); });
$$('.ver').forEach((el) => { el.textContent = 'v' + APP_VERSION; });
$('#edition').textContent = { windows: 'Windows app', android: 'Android app', 'web-online': 'Web version', 'web-file': 'Web (single HTML file)' }[EDITION];
if (EDITION === 'web-online') $('#web-line').hidden = true;

// Keyboard shortcuts
window.addEventListener('keydown', (e) => {
  if (e.target.closest('input:not([type=range]):not([type=checkbox]), select, textarea') || about.open || shotDlg.open) return;
  if (e.ctrlKey || e.metaKey || e.altKey) { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') { e.preventDefault(); fileInput.click(); } return; }
  if (e.repeat) return; // a key held down: once is enough (it used to switch on and off quickly)
  const k = e.key;
  const map = {
    o: () => fileInput.click(), f: () => fitTo(computeBounds()), '0': () => setView('iso'), '1': () => setView('front'), '2': () => setView('back'),
    '3': () => setView('left'), '4': () => setView('right'), '5': () => setView('top'), '6': () => setView('bottom'),
    p: () => setProjection(settings.projection === 'ortho' ? 'persp' : 'ortho'), m: () => setMeasuring(!measuring), s: () => setSection(!sectionOn),
    e: () => { const order = ['shaded-edges', 'shaded', 'hidden', 'xray', 'wire']; displaySel.value = order[(order.indexOf(displayMode()) + 1) % order.length]; displaySel.dispatchEvent(new Event('change')); },
    h: () => { const l = parts.filter((p) => selection.has(p.id)); if (l.length) setVisible(l, false); },
    H: () => setVisible(parts, true), i: isolate, t: () => $('#btn-theme').click(),
    Escape: () => { const menu = $('.menu[open]'); if (!overlay.hidden) { if (cancelHook) cancelHook(); } else if (menu) { if (menu.contains(document.activeElement)) menu.querySelector('summary').focus(); closeMenus(); } else if (TAURI && hostFullscreen) setHostFullscreen(false); else if (!$('#air-panel').hidden) setAirPanel(false); else if (measuring && measureStart) cancelMeasureStart(); else if (measuring) setMeasuring(false); else if (selection.size) selectParts([], false); },
  };
  if (!overlay.hidden && !['Escape', 'o', 'O', 't', 'T', 'F'].includes(k)) return; // a file is being opened or a calculation runs
  const fn = k === 'H' ? map.H : k === 'F' ? toggleFullscreen : (map[k] || map[k.toLowerCase()]);
  if (fn) { fn(); e.preventDefault(); }
});

// ---------------------------------------------------------------- start
makeControls();
persp.position.set(100, -100, 100);
ortho.position.copy(persp.position);
controls.update();
$('#btn-proj').setAttribute('aria-pressed', String(settings.projection === 'ortho'));
$('#btn-proj .lbl').textContent = settings.projection === 'ortho' ? 'Ortho' : 'Persp';
window.__ocvReady = true;
applyTheme();
if (TAURI) { TAURI.event.listen('open-files', () => pullTauriFiles()); pullTauriFiles(); }
if (ANDROID_HOST) pullAndroidFiles();
// Installed web app (PWA): files opened with it from the desktop.
if ('launchQueue' in window) {
  window.launchQueue.setConsumer((params) => {
    if (params.files && params.files.length) readAndOpen(params.files, async (h) => (await h.getFile()).arrayBuffer());
  });
}
// Web version on GitHub Pages: works offline after the first visit.
if (window.isSecureContext && /^https?:$/.test(location.protocol) && 'serviceWorker' in navigator && document.querySelector('link[rel=manifest]')) {
  navigator.serviceWorker.register('sw.js').then((reg) => {
    reg.addEventListener('updatefound', () => {
      const nw = reg.installing;
      if (nw && navigator.serviceWorker.controller) nw.addEventListener('statechange', () => { if (nw.state === 'activated') toast('A new version is ready. Reload the page to use it.'); });
    });
  }).catch(() => {});
}
updateDisplayMaterials();
updateInfo();
resize();
setStatus('Ready — open or drop a file');
// Warm up the STEP engine in the background so the first STEP file opens faster.
const warm = () => { getOcct().then(() => setStatus(parts.length ? $('#status-msg').textContent : 'Ready — STEP engine loaded')).catch(() => {}); };
if ('requestIdleCallback' in window) requestIdleCallback(warm, { timeout: 2500 }); else setTimeout(warm, 1200);
// Test hook (used by the automated tests only).
window.__ocv = { get animating() { return !!anim; }, get renderer() { return renderer; }, get camera() { return camera; }, get controls() { return controls; }, runAir, get airPreview() { return airPreview; }, showAirPreview,  combinedProps: (l) => combinedProps(l || parts),pick, captureImage, get loadCount() { return loadCount; }, loadSources, get parts() { return parts; }, setView, setSection, setMeasuring, get selection() { return selection; }, selectParts, setVisible, get batches() { return batches; }, get cut() { updateCut(); return cut; }, snapPoint };
