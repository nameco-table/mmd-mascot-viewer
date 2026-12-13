import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { OutlineEffect } from 'three/addons/effects/OutlineEffect.js';

export const $ = id => document.getElementById(id);
const statusEl = $('status');
export const params = new URLSearchParams(location.search);
window.__appState = { ready:false, loaded:false, error:null, fps:0, bones:[], morphs:[] };
if (matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 900){
  $('quality').value = '512';
}

export function setStatus(msg, isError=false){
  statusEl.textContent = msg;
  statusEl.classList.toggle('error', isError);
}

/* ---------- renderer / scene ---------- */
export const renderer = new THREE.WebGLRenderer({ antialias:true, alpha:true, preserveDrawingBuffer:true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
$('stage').appendChild(renderer.domElement);
const outline = new OutlineEffect(renderer, { defaultThickness:0.0022, defaultColor:[0.16,0.12,0.2], defaultAlpha:0.85 });
const useOutline = new URLSearchParams(location.search).get('outline') !== '0';
export function renderScene(){ if (useOutline) outline.render(scene, camera); else renderer.render(scene, camera); }

export const scene = new THREE.Scene();
export const camera = new THREE.PerspectiveCamera(38, innerWidth/innerHeight, 0.1, 300);
camera.position.set(0, 11, 34);
export const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 9.5, 0);
controls.enableDamping = true;
controls.minDistance = 6; controls.maxDistance = 90;
controls.maxPolarAngle = Math.PI * 0.62;

export const ambient = new THREE.AmbientLight(0xffffff, 0.55);
scene.add(ambient);
export const sun = new THREE.DirectionalLight(0xffffff, 0.95);
sun.position.set(12, 24, 18);
scene.add(sun);
export const fill = new THREE.DirectionalLight(0xffe4ee, 0.25);
fill.position.set(-14, 8, -10);
scene.add(fill);

/* soft ground shadow */
{
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(128,128,10,128,128,128);
  grad.addColorStop(0,'rgba(70,50,90,0.22)'); grad.addColorStop(1,'rgba(70,50,90,0)');
  g.fillStyle = grad; g.fillRect(0,0,256,256);
  const tex = new THREE.CanvasTexture(c);
  const disc = new THREE.Mesh(
    new THREE.PlaneGeometry(11.5,11.5),
    new THREE.MeshBasicMaterial({ map:tex, transparent:true, depthWrite:false })
  );
  disc.rotation.x = -Math.PI/2; disc.position.y = 0.01;
  scene.add(disc);
}

addEventListener('resize', () => {
  camera.aspect = innerWidth/innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});


export function applyBrightness(k){
  /* three.js physical lights: Lambert BRDF divides by pi, so MMD-style
     brightness needs intensities well above 1 */
  ambient.intensity = 1.55 * k;
  sun.intensity = 2.35 * k;
  fill.intensity = 0.7 * k;
}
export { THREE };
