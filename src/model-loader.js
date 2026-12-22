import * as THREE from 'three';
import JSZip from 'jszip';
import { MMDLoader } from 'three/addons/loaders/MMDLoader.js';
import { MMDAnimationHelper } from 'three/addons/animation/MMDAnimationHelper.js';
import { CCDIKSolver } from 'three/addons/animation/CCDIKSolver.js';
import { $, params, scene, camera, controls, setStatus } from './context.js';
import { S } from './state.js';
import { ammoReady } from './ammo.js';
import { setupHandles, autoLoadLibrary } from './pose.js';
import { setupBallPhysics } from './ball.js';

/* ---------- zip handling ---------- */
export function normalizePath(p){
  p = p.replace(/\\/g,'/').replace(/^\.\//,'');
  const out = [];
  for (const part of p.split('/')){
    if (part === '..') out.pop();
    else if (part && part !== '.') out.push(part);
  }
  return out.join('/');
}
const MIME = { png:'image/png', jpg:'image/jpeg', jpeg:'image/jpeg', bmp:'image/bmp',
               gif:'image/gif', tga:'image/x-tga', sph:'image/png', spa:'image/png' };

export async function openZip(file){
  S.loadStartedAt = performance.now();
  setStatus('ZIPを読み込んでいるよ…');
  const zip = await JSZip.loadAsync(file, {
    decodeFileName: bytes => new TextDecoder('shift-jis').decode(bytes)
  });
  S.zipEntries = new Map();
  S.pmxList = [];
  zip.forEach((path, entry) => {
    if (entry.dir) return;
    const norm = normalizePath(path);
    S.zipEntries.set(norm, entry);
    const ext = norm.split('.').pop().toLowerCase();
    if (ext === 'pmx' || ext === 'pmd') S.pmxList.push({ path:norm, label:norm.split('/').pop()
        .replace(/^冥鳴ひまり_?/,'').replace(/\.pmx$/i,'').replace(/^v1\.01_/,'') });
  });
  if (!S.pmxList.length) throw new Error('ZIPの中にPMX／PMDモデルが見つからなかったよ。');

  /* textures are decoded on demand by MmdTextureLoader below;
     only TGA files need blob URLs up front for the TGA loader */
  for (const url of S.blobUrls.values()) URL.revokeObjectURL(url);
  S.blobUrls = new Map();
  for (const [path, entry] of S.zipEntries){
    if (path.toLowerCase().endsWith('.tga')){
      const blob = await entry.async('blob');
      S.blobUrls.set(path, URL.createObjectURL(blob));
    }
  }
  /* variant select: prefer Toon調 (readme recommendation), then シェーダー向け */
  const score = p =>
    (p.includes('Toon') ? 0 : p.includes('シェーダー向け') ? 2 : 4) +
    (p.includes('素肌') ? 10 : 0) + (p.includes('揺れ控え目') ? 5 : 0);
  S.pmxList.sort((a,b) => score(a.path) - score(b.path));
  const sel = $('variant');
  sel.innerHTML = '';
  for (const item of S.pmxList){
    const opt = document.createElement('option');
    opt.value = item.path; opt.textContent = item.label;
    sel.appendChild(opt);
  }
  sel.disabled = false;
  await loadModel(S.pmxList[0].path);
}

export function resolveTextureEntry(url){
  /* url looks like mmd-resource/tex/xxx.png */
  const path = normalizePath(decodeURIComponent(url.replace(/^mmd-resource\//,'')));
  if (S.zipEntries.has(path)) return S.zipEntries.get(path);
  const base = path.split('/').pop().toLowerCase();
  for (const [p, entry] of S.zipEntries){
    if (p.split('/').pop().toLowerCase() === base && !p.includes('おまけ')) return entry;
  }
  console.warn('texture not found:', path);
  return null;
}

/* Read pixel size from the file header without decoding the whole image. */
async function imageSizeFromHeader(blob){
  try{
    const head = new DataView(await blob.slice(0, 32).arrayBuffer());
    const b = i => head.getUint8(i);
    if (b(0)===0x89 && b(1)===0x50 && b(2)===0x4E && b(3)===0x47) // PNG
      return { width: head.getUint32(16), height: head.getUint32(20) };
    if (b(0)===0x47 && b(1)===0x49 && b(2)===0x46) // GIF
      return { width: head.getUint16(6, true), height: head.getUint16(8, true) };
    if (b(0)===0x42 && b(1)===0x4D) // BMP
      return { width: Math.abs(head.getInt32(18, true)), height: Math.abs(head.getInt32(22, true)) };
  }catch(e){ /* fall through */ }
  return null;
}

/* Decodes textures straight from the ZIP, capping their size for lightness.
   The original files are never modified. */
class MmdTextureLoader{
  static cache = new Map();
  constructor(manager){ this.manager = manager; }
  load(url, onLoad, onProgress, onError){
    const texture = new THREE.Texture();
    texture.name = url;
    if (this.manager) this.manager.itemStart(url);
    (async () => {
      const entry = resolveTextureEntry(url);
      if (!entry) throw new Error('texture not found: ' + url);
      const cap = parseInt($('quality').value, 10);
      const cacheKey = url + '|' + cap;
      let bitmap = MmdTextureLoader.cache.get(cacheKey);
      if (!bitmap){
        const blob = await entry.async('blob');
        const size = cap > 0 ? await imageSizeFromHeader(blob) : null;
        if (size && Math.max(size.width, size.height) > cap){
          // Ask the browser for the small version directly, so a full-size
          // bitmap never has to sit in memory (important on phones).
          const scale = cap / Math.max(size.width, size.height);
          bitmap = await createImageBitmap(blob, {
            colorSpaceConversion:'none', premultiplyAlpha:'none',
            resizeWidth: Math.max(1, Math.round(size.width * scale)),
            resizeHeight: Math.max(1, Math.round(size.height * scale)),
            resizeQuality: 'high'
          });
        }else{
          bitmap = await createImageBitmap(blob, { colorSpaceConversion:'none', premultiplyAlpha:'none' });
          if (cap > 0 && Math.max(bitmap.width, bitmap.height) > cap){
            const scale = cap / Math.max(bitmap.width, bitmap.height);
            const resized = await createImageBitmap(bitmap, {
              resizeWidth: Math.max(1, Math.round(bitmap.width * scale)),
              resizeHeight: Math.max(1, Math.round(bitmap.height * scale)),
              resizeQuality: 'high'
            });
            bitmap.close();
            bitmap = resized;
          }
        }
        MmdTextureLoader.cache.set(cacheKey, bitmap);
      }
      texture.image = bitmap;
      texture.needsUpdate = true;
      if (onLoad) onLoad(texture);
      if (this.manager) this.manager.itemEnd(url);
    })().catch(err => {
      if (this.manager){ this.manager.itemError(url); this.manager.itemEnd(url); }
      if (onError) onError(err);
    });
    return texture;
  }
}

export async function loadModel(pmxPath){
  setStatus('モデルを読み込んでいるよ…');
  const entry = S.zipEntries.get(pmxPath);
  const buf = await entry.async('arraybuffer');
  const modelUrl = URL.createObjectURL(new Blob([buf], { type:'application/octet-stream' }));

  const manager = new THREE.LoadingManager();
  manager.addHandler(/mmd-resource\/.*\.(png|jpg|jpeg|bmp|gif|sph|spa)$/i, new MmdTextureLoader(manager));
  manager.setURLModifier(url => {
    if (!url.startsWith('mmd-resource/')) return url;
    const path = normalizePath(decodeURIComponent(url.replace(/^mmd-resource\//,'')));
    return S.blobUrls.get(path) || url;
  });
  const loader = new MMDLoader(manager);
  loader.setResourcePath('mmd-resource/');

  const texturesDone = new Promise(resolve => { manager.onLoad = resolve; });
  manager.onProgress = (url, loaded, total) => {
    if (total > 1) setStatus(`テクスチャを読み込んでいるよ… ${loaded}/${total}`);
  };
  const loaded = await new Promise((resolve, reject) => {
    loader.load(modelUrl, resolve, undefined, reject);
  });
  setStatus('テクスチャを読み込んでいるよ…');
  await Promise.race([texturesDone, new Promise(r => setTimeout(r, 90000))]);
  URL.revokeObjectURL(modelUrl);

  if (S.mesh){
    if (S.helper) S.helper.remove(S.mesh);
    scene.remove(S.mesh);
    S.mesh.geometry.dispose();
  }
  S.mesh = loaded;
  scene.add(S.mesh);

  S.bones = {};
  for (const b of S.mesh.skeleton.bones) S.bones[b.name] = b;
  S.userPose = {};
  S.dragState = null;
  S.clearMotion?.();
  S.mesh.pose();
  S.restPos = {};
  for (const b of S.mesh.skeleton.bones) S.restPos[b.name] = b.position.clone();
  setupHandles();
  S.morphIndex = S.mesh.morphTargetDictionary || {};
  S.morphTarget = {}; S.morphCurrent = {};
  for (const name of Object.keys(S.morphIndex)){ S.morphTarget[name] = 0; S.morphCurrent[name] = 0; }
  S.syncMouthSliders?.();

  const physicsOn = $('optPhysics').checked && params.get('physics') !== '0' && await ammoReady;
  S.helper = new MMDAnimationHelper();
  S.helper.add(S.mesh, { physics: physicsOn, warmup: 40 });
  setupBallPhysics();
  S.helper.enable('physics', physicsOn);
  S.helper.enable('ik', false); /* finishPose runs IK/grant itself */
  S.helper.enable('grant', false);
  S.ikSolver = new CCDIKSolver(S.mesh, S.mesh.geometry.userData.MMD.iks);
  S.grantSolver = S.helper.createGrantSolver(S.mesh);

  frameCamera(false);
  $('welcome').style.display = 'none';
  $('resetCam').disabled = false;
  $('shot').disabled = false;

  const secs = ((performance.now() - S.loadStartedAt) / 1000).toFixed(1);
  const verts = S.mesh.geometry.attributes.position.count;
  setStatus(
    `読み込み完了（${secs}秒）\n` +
    `モデル：${pmxPath.split('/').pop()}\n` +
    `頂点 ${verts.toLocaleString()}／材質 ${S.mesh.material.length}／` +
    `ボーン ${S.mesh.skeleton.bones.length}／表情モーフ ${Object.keys(S.morphIndex).length}\n` +
    `物理演算：${physicsOn ? 'オン' : 'オフ'}`
  );
  const modelKey = pmxPath.split('/').pop().replace(/\.(pmx|pmd)$/i,'').split(/[_\s　]/)[0];
  autoLoadLibrary(modelKey);
  window.__appState.loaded = true;
  window.__appState.mesh = S.mesh;
  window.__appState.bones = Object.keys(S.bones);
  window.__appState.morphs = Object.keys(S.morphIndex);
  window.__appState.loadSeconds = parseFloat(secs);

  /* debug hooks for automated checks */
  const expr = params.get('expr');
  if (expr){
    const found = EXPRESSIONS.find(([label]) => label === expr);
    if (found) Object.assign(S.morphTarget, found[1]);
    else if (expr in S.morphTarget) S.morphTarget[expr] = 1;
    for (const k of Object.keys(S.morphTarget)) S.morphCurrent[k] = S.morphTarget[k];
  }
  const act = params.get('action');
  if (act) S.action = { name:act, start:S.elapsed - 0.9 };
}

export function frameCamera(keepAngle){
  if (!S.mesh) return;
  S.mesh.geometry.computeBoundingBox();
  const box = S.mesh.geometry.boundingBox;
  const h = box.max.y - box.min.y;
  const cy = (box.max.y + box.min.y) / 2;
  controls.target.set(0, cy + h * 0.06, 0);
  if (!keepAngle) camera.position.set(h * 0.16, cy + h * 0.18, h * 1.72);
  else {
    const dir = camera.position.clone().sub(controls.target).normalize();
    camera.position.copy(controls.target).addScaledVector(dir, h * 1.8);
  }
  controls.update();
}

$('quality').onchange = async () => {
  if (!S.mesh || !S.zipEntries) return;
  S.loadStartedAt = performance.now();
  try{ await loadModel($('variant').value); }
  catch(err){ reportError(err); }
};
$('variant').onchange = async e => {
  S.loadStartedAt = performance.now();
  try{ await loadModel(e.target.value); }
  catch(err){ reportError(err); }
};

/* ---------- file picking / drag & drop ---------- */
$('pickBtn').onclick = () => $('fileInput').click();
$('fileInput').onchange = async e => {
  const file = e.target.files[0];
  if (file) await handleFile(file);
  e.target.value = '';
};
export async function handleFile(file){
  try{
    if (/\.vmd$/i.test(file.name)) await S.loadMotionFile(file);
    else if (/\.zip$/i.test(file.name)) await openZip(file);
    else throw new Error('テクスチャも一緒に読み込むため、モデル一式のZIPファイルを選んでね。');
  }catch(err){ reportError(err); }
}
export function reportError(err){
  console.error(err);
  window.__appState.error = String(err && err.message || err);
  setStatus('読み込みに失敗したよ。\n' + window.__appState.error, true);
}
let dragDepth = 0;
addEventListener('dragenter', e => { e.preventDefault(); if (++dragDepth === 1) $('drop').style.display = 'flex'; });
addEventListener('dragleave', () => { if (--dragDepth <= 0){ dragDepth = 0; $('drop').style.display = 'none'; } });
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', async e => {
  e.preventDefault(); dragDepth = 0; $('drop').style.display = 'none';
  const file = e.dataTransfer.files[0];
  if (file) await handleFile(file);
});


S.reportError = reportError;
