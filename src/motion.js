import * as THREE from 'three';
import { MMDLoader } from 'three/addons/loaders/MMDLoader.js';
import { $, setStatus } from './context.js';
import { S } from './state.js';
import { finishPose } from './pose.js';

/* ---------- VMD motion playback ---------- */
let mixer = null;
let action = null;
let clip = null;
let motionName = '';
let seeking = false;
let prevTime = 0;

export function isMotionActive(){ return !!action && !!S.mesh; }

function resetPhysics(){
  const physics = S.helper && S.mesh ? S.helper.objects.get(S.mesh)?.physics : null;
  if (physics) physics.reset();
}

function setControlsEnabled(on){
  $('vmdPlay').disabled = !on;
  $('vmdStop').disabled = !on;
  $('vmdSeek').disabled = !on;
  $('vmdPlay').textContent = action && !action.paused ? '一時停止' : '再生';
}

export function clearMotion(){
  if (mixer && S.mesh) mixer.stopAllAction();
  mixer = null; action = null; clip = null; motionName = '';
  S.skipIK = false;
  $('vmdSeek').value = 0;
  setControlsEnabled(false);
  window.__appState.motion = null;
}
S.clearMotion = clearMotion;


/* Some motions key leg rotation on D bones (足D/ひざD/足首D). Models without
   D bones would lose all leg rotation and rely on IK alone, which flips
   knees wildly. Rename those keys to the base bones in the VMD bytes and
   skip IK while such a motion plays. */
const RETARGET = {
  '左足D': [141,182,145,171], '右足D': [137,69,145,171],
  '左ひざD': [141,182,130,208,130,180], '右ひざD': [137,69,130,208,130,180],
  '左足首D': [141,182,145,171,142,241], '右足首D': [137,69,145,171,142,241],
};
const RETARGET_BASE = { '左足D':'左足','右足D':'右足','左ひざD':'左ひざ','右ひざD':'右ひざ','左足首D':'左足首','右足首D':'右足首' };
function retargetDBones(buffer){
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  if (bytes.length < 54) return { buffer, retargeted: false };
  const count = view.getUint32(50, true);
  const decoder = new TextDecoder('shift-jis');
  let retargeted = false;
  for (let i = 0; i < count; i++){
    const off = 54 + i * 111;
    if (off + 15 > bytes.length) break;
    let end = off;
    while (end < off + 15 && bytes[end] !== 0) end++;
    const name = decoder.decode(bytes.subarray(off, end));
    const target = RETARGET[name];
    if (target && !S.bones[name] && S.bones[RETARGET_BASE[name]]){
      bytes.fill(0, off, off + 15);
      bytes.set(target, off);
      retargeted = true;
    }
  }
  return { buffer, retargeted };
}

async function loadMotionFile(file){
  if (!S.mesh) throw new Error('先にモデルZIPを読み込んでから、VMDファイルを選んでね。');
  setStatus('モーションを読み込んでいるよ…');
  const raw = await file.arrayBuffer();
  const { buffer, retargeted } = retargetDBones(raw);
  const url = URL.createObjectURL(new Blob([buffer]));
  try{
    const loaded = await new Promise((resolve, reject) => {
      new MMDLoader().loadAnimation(url, S.mesh, resolve, undefined, reject);
    });
    clearMotion();
    clip = loaded;
    motionName = file.name;
    mixer = new THREE.AnimationMixer(S.mesh);
    action = mixer.clipAction(clip);
    action.setLoop($('vmdLoop').checked ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
    action.clampWhenFinished = true;
    action.timeScale = parseFloat($('vmdSpeed').value);
    action.play();
    S.skipIK = retargeted;
    prevTime = 0;
    S.mesh.pose(); mixer.update(0); S.mesh.updateMatrixWorld(true); resetPhysics();
    setControlsEnabled(true);
    window.__appState.motion = { name: motionName, duration: clip.duration, tracks: clip.tracks.length };
    setStatus(`モーション再生中：${motionName}\n長さ ${clip.duration.toFixed(1)}秒／トラック ${clip.tracks.length}`);
  }finally{
    URL.revokeObjectURL(url);
  }
}
S.loadMotionFile = loadMotionFile;

/* Returns true while a motion owns the pose (procedural pose is skipped). */
export function updateMotion(dt){
  if (!action || !S.mesh) return false;
  /* Do not mesh.pose() every frame: resetting bones before mixer.update
     makes THREE's PropertyMixer skip applying most frames (flicker
     between rest pose and motion). Pose is reset once on load/seek. */
  mixer.update(action.paused ? 0 : dt);
  if ($('vmdInPlace').checked){
    for (const name of ['センター', 'グルーブ']){
      const b = S.bones[name];
      if (b && S.restPos[name]){
        b.position.x = S.restPos[name].x;
        b.position.z = S.restPos[name].z;
      }
    }
  }
  finishPose();
  if (!seeking && clip.duration > 0){
    $('vmdSeek').value = Math.round((action.time % clip.duration) / clip.duration * 1000);
  }
  if (action.time < prevTime - 0.5) resetPhysics(); /* looped back to start */
  prevTime = action.time;
  if (window.__appState.motion) window.__appState.motion.time = action.time;
  return true;
}

/* ---------- UI ---------- */
$('vmdPick').onclick = () => $('vmdFile').click();
$('vmdFile').onchange = async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try{ await loadMotionFile(file); }
  catch(err){ S.reportError?.(err); }
};
$('vmdPlay').onclick = () => {
  if (!action) return;
  if (action.paused){ action.paused = false; }
  else action.paused = true;
  setControlsEnabled(true);
};
$('vmdStop').onclick = () => {
  clearMotion();
  setStatus('モーションを解除したよ。');
};
$('vmdLoop').onchange = e => {
  if (action) action.setLoop(e.target.checked ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
};
$('vmdSpeed').oninput = e => {
  const v = parseFloat(e.target.value);
  $('vmdSpeedVal').textContent = v.toFixed(2).replace(/0$/, '') + '倍';
  if (action) action.timeScale = v;
};
$('vmdSeek').addEventListener('pointerdown', () => { seeking = true; });
addEventListener('pointerup', () => { seeking = false; });
$('vmdSeek').oninput = e => {
  if (!action || !clip) return;
  action.time = parseFloat(e.target.value) / 1000 * clip.duration;
  prevTime = action.time;
  if (S.mesh) S.mesh.pose();
};
$('vmdSeek').onchange = () => { resetPhysics(); };
