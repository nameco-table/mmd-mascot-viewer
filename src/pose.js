import * as THREE from 'three';
import { $, renderer, scene, camera, controls, setStatus } from './context.js';
import { S } from './state.js';

/* ---------- pose handles (drag hands / feet / head / hips) ---------- */
const HANDLE_DEFS = [
  { id:'leftHand',  type:'arm',    boneNames:['左手首'], chain:[['左腕'],['左ひじ','左肘']], color:0xe86a92, offset:[0.7,0,0.4] },
  { id:'rightHand', type:'arm',    boneNames:['右手首'], chain:[['右腕'],['右ひじ','右肘']], color:0xe86a92, offset:[-0.7,0,0.4] },
  { id:'leftFoot',  type:'foot',   boneNames:['左足首'], ikNames:['左足ＩＫ','左足IK'], color:0x4a90d9 },
  { id:'rightFoot', type:'foot',   boneNames:['右足首'], ikNames:['右足ＩＫ','右足IK'], color:0x4a90d9 },
  { id:'head',      type:'head',   boneNames:['頭'], color:0xf2b544, offset:[0,1.5,0.4] },
  { id:'center',    type:'center', boneNames:['センター'], color:0x7c6bd9, offset:[0,0,1.6] },
  { id:'waist',     type:'waist',  boneNames:['上半身'], color:0x2fbfa5, offset:[1.9,0,0.4] },
];
for (const def of HANDLE_DEFS){
  def.mesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.34, 24, 18),
    new THREE.MeshBasicMaterial({ color:def.color, transparent:true, opacity:0.85, depthTest:false })
  );
  def.mesh.renderOrder = 999;
  def.mesh.visible = false;
  def.mesh.userData.def = def;
  scene.add(def.mesh);
}
export function setupHandles(){
  for (const def of HANDLE_DEFS){
    def.bone = bone(...def.boneNames);
    def.chainBones = def.chain ? def.chain.map(names => bone(...names)).filter(Boolean) : [];
    def.ikBone = def.ikNames ? bone(...def.ikNames) : null;
  }
}
export function updateHandles(){
  const show = !!S.mesh && $('optPose').checked;
  for (const def of HANDLE_DEFS){
    def.mesh.visible = show && !!def.bone;
    if (def.mesh.visible){
      def.bone.getWorldPosition(def.mesh.position);
      if (def.offset) def.mesh.position.add(new THREE.Vector3().fromArray(def.offset));
    }
  }
}
function poseEntry(name){
  if (!S.userPose[name]) S.userPose[name] = { q:new THREE.Quaternion(), p:new THREE.Vector3() };
  return S.userPose[name];
}
/* Move a bone (IK target / center) so it sits at a world-space target. */
function moveBoneTo(b, targetWorld){
  if (!b || !S.restPos[b.name]) return;
  S.mesh.updateMatrixWorld(true);
  const local = b.parent ? b.parent.worldToLocal(targetWorld.clone()) : targetWorld.clone();
  poseEntry(b.name).p.copy(local.sub(S.restPos[b.name]));
}
function applyDragTarget(def, targetWorld){
  const target = targetWorld.clone();
  if (def.offset) target.sub(new THREE.Vector3().fromArray(def.offset));
  if (def.type === 'foot') moveBoneTo(def.ikBone || def.bone, target);
  else if (def.type === 'center') moveBoneTo(def.bone, target);
  else if (def.type === 'arm' && S.dragState) S.dragState.target.copy(target);
}
/* CCD IK for a two-bone arm chain; writes the result into S.userPose. */
function solveArmCCD(def, targetWorld, proceduralQuats){
  const end = def.bone;
  if (!end || def.chainBones.length < 2) return;
  const order = [...def.chainBones].reverse(); // elbow first, then upper arm
  const bonePos = new THREE.Vector3(), endPos = new THREE.Vector3();
  const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), axis = new THREE.Vector3();
  for (let iter = 0; iter < 14; iter++){
    for (const b of order){
      S.mesh.updateMatrixWorld(true);
      b.getWorldPosition(bonePos);
      end.getWorldPosition(endPos);
      v1.subVectors(endPos, bonePos);
      v2.subVectors(targetWorld, bonePos);
      if (v1.lengthSq() < 1e-6 || v2.lengthSq() < 1e-6) continue;
      v1.normalize(); v2.normalize();
      const angle = Math.acos(THREE.MathUtils.clamp(v1.dot(v2), -1, 1));
      if (angle < 0.002) continue;
      axis.crossVectors(v1, v2);
      if (axis.lengthSq() < 1e-8) continue;
      axis.normalize();
      const qWorld = new THREE.Quaternion().setFromAxisAngle(axis, Math.min(angle, 0.55));
      const parentWorld = new THREE.Quaternion();
      if (b.parent) b.parent.getWorldQuaternion(parentWorld);
      const qLocal = parentWorld.clone().invert().multiply(qWorld).multiply(parentWorld);
      b.quaternion.premultiply(qLocal);
      if (b === order[0]){ // elbow: keep the bend natural
        const e = new THREE.Euler().setFromQuaternion(b.quaternion, 'XYZ');
        e.x = THREE.MathUtils.clamp(e.x, -2.5, 0.15);
        e.y = THREE.MathUtils.clamp(e.y, -0.7, 0.7);
        e.z = THREE.MathUtils.clamp(e.z, -0.9, 0.9);
        b.quaternion.setFromEuler(e);
      }
    }
  }
  for (const b of def.chainBones){
    const base = proceduralQuats[b.name];
    if (base) poseEntry(b.name).q.copy(base.clone().invert().multiply(b.quaternion));
  }
}
export const raycaster = new THREE.Raycaster();
export function pointerRay(e){
  const rect = renderer.domElement.getBoundingClientRect();
  const ndc = new THREE.Vector2(
    ((e.clientX - rect.left) / rect.width) * 2 - 1,
    -((e.clientY - rect.top) / rect.height) * 2 + 1
  );
  raycaster.setFromCamera(ndc, camera);
  return raycaster.ray;
}
renderer.domElement.addEventListener('pointerdown', e => {
  if (!S.mesh || !$('optPose').checked) return;
  const visible = HANDLE_DEFS.filter(d => d.mesh.visible).map(d => d.mesh);
  pointerRay(e);
  const hit = raycaster.intersectObjects(visible, false)[0];
  if (!hit) return;
  const def = hit.object.userData.def;
  const plane = new THREE.Plane();
  const normal = new THREE.Vector3();
  camera.getWorldDirection(normal);
  plane.setFromNormalAndCoplanarPoint(normal, hit.object.position);
  S.dragState = {
    def, plane,
    target: hit.object.position.clone(),
    startX: e.clientX, startY: e.clientY,
    startHead: def.type === 'head' ? {
      head: poseEntry('頭').q.clone(),
      neck: S.bones['首'] ? poseEntry('首').q.clone() : null
    } : null,
    startWaist: def.type === 'waist' ? poseEntry('上半身').q.clone() : null
  };
  controls.enabled = false;
  renderer.domElement.setPointerCapture(e.pointerId);
  e.preventDefault();
});
renderer.domElement.addEventListener('pointermove', e => {
  if (S.dragState){
    const def = S.dragState.def;
    if (def.type === 'head'){
      const yaw = (e.clientX - S.dragState.startX) * 0.008;
      const pitch = (e.clientY - S.dragState.startY) * 0.008;
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, 0));
      poseEntry('頭').q.copy(S.dragState.startHead.head).multiply(q);
      if (S.dragState.startHead.neck){
        const qn = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch * 0.5, yaw * 0.5, 0));
        poseEntry('首').q.copy(S.dragState.startHead.neck).multiply(qn);
      }
    }else if (def.type === 'waist'){
      /* drag sideways = twist, drag vertically = bend forward/back */
      const yaw = THREE.MathUtils.clamp((e.clientX - S.dragState.startX) * 0.008, -0.75, 0.75);
      const pitch = THREE.MathUtils.clamp((e.clientY - S.dragState.startY) * 0.008, -0.25, 0.65);
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, 0));
      poseEntry('上半身').q.copy(S.dragState.startWaist).multiply(q);
    }else{
      const ray = pointerRay(e);
      const point = new THREE.Vector3();
      if (ray.intersectPlane(S.dragState.plane, point)) applyDragTarget(def, point);
    }
    return;
  }
  if (S.mesh && $('optPose').checked){
    pointerRay(e);
    const visible = HANDLE_DEFS.filter(d => d.mesh.visible).map(d => d.mesh);
    renderer.domElement.style.cursor =
      raycaster.intersectObjects(visible, false).length ? 'grab' : '';
  }
});
function endDrag(e){
  if (!S.dragState) return;
  S.dragState = null;
  controls.enabled = true;
}
renderer.domElement.addEventListener('pointerup', endDrag);
renderer.domElement.addEventListener('pointercancel', endDrag);

$('poseReset').onclick = () => { S.userPose = {}; };
$('poseSave').onclick = () => {
  const data = { version:1, bones:{} };
  for (const [name, entry] of Object.entries(S.userPose)){
    data.bones[name] = { q:entry.q.toArray(), p:entry.p.toArray() };
  }
  const blob = new Blob([JSON.stringify(data, null, 2)], { type:'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'mmd-pose.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
};
$('poseLoadBtn').onclick = () => $('poseFile').click();
$('poseFile').onchange = async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try{
    const data = JSON.parse(await file.text());
    S.userPose = {};
    for (const [name, entry] of Object.entries(data.bones || {})){
      S.userPose[name] = {
        q: new THREE.Quaternion().fromArray(entry.q || [0,0,0,1]),
        p: new THREE.Vector3().fromArray(entry.p || [0,0,0])
      };
    }
    setStatus('ポーズを読み込んだよ。');
  }catch(err){ S.reportError?.(err); }
};
/* automation / debug hook */
window.__appState.pose = {
  dragTo(id, target){
    const def = HANDLE_DEFS.find(d => d.id === id);
    if (!def) return false;
    const v = new THREE.Vector3().fromArray(target);
    if (def.type === 'arm') S.dragState = { def, target:v, plane:new THREE.Plane() };
    else applyDragTarget(def, v);
    return true;
  },
  release(){ S.dragState = null; },
  setWaist(yaw, pitch){
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(
      THREE.MathUtils.clamp(pitch, -0.25, 0.65),
      THREE.MathUtils.clamp(yaw, -0.75, 0.75), 0));
    poseEntry('上半身').q.copy(q);
    return true;
  },
  boneWorld(name){
    const b = S.bones[name];
    if (!b) return null;
    const v = new THREE.Vector3();
    b.getWorldPosition(v);
    return v.toArray();
  }
};



/* ---------- posing ---------- */
export function bone(...names){
  for (const n of names) if (S.bones[n]) return S.bones[n];
  return null;
}
function rot(b, x=0, y=0, z=0){
  if (!b) return;
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z));
  b.quaternion.multiply(q);
}
const ease = t => t <= 0 ? 0 : t >= 1 ? 1 : t*t*(3-2*t);

export function pose(t, dt){
  if (!S.mesh) return;
  S.mesh.pose();
  const posing = $('optPose').checked;

  /* gaze smoothing */
  const gx = (!posing && $('optGaze').checked && S.pointer.active) ? S.pointer.x : 0;
  const gy = (!posing && $('optGaze').checked && S.pointer.active) ? S.pointer.y : 0;
  S.gaze.x += (gx - S.gaze.x) * Math.min(1, dt * 6);
  S.gaze.y += (gy - S.gaze.y) * Math.min(1, dt * 6);

  /* S.action envelope */
  let wave = 0, bow = 0, jump = 0, jumpY = 0, wind = 0, nod = 0, tilt = 0;
  if (S.action && !posing){
    const at = t - S.action.start;
    if (S.action.name === 'wave'){
      wave = ease(at / 0.35) * (1 - ease((at - 2.1) / 0.4));
      if (at > 2.6) S.action = null;
    }else if (S.action.name === 'bow'){
      bow = ease(at / 0.55) * (1 - ease((at - 1.35) / 0.6));
      if (at > 2.1) S.action = null;
    }else if (S.action.name === 'wind'){
      wind = ease(at / 0.3) * (1 - ease((at - 1.5) / 0.8));
      if (at > 2.4) S.action = null;
    }else if (S.action.name === 'nod'){
      nod = Math.sin(Math.min(at / 1.2, 1) * Math.PI * 2) * (1 - ease((at - 1.0) / 0.3));
      if (at > 1.4) S.action = null;
    }else if (S.action.name === 'tilt'){
      tilt = ease(at / 0.4) * (1 - ease((at - 1.2) / 0.5));
      if (at > 1.8) S.action = null;
    }else if (S.action.name === 'jump'){
      const k = at / 0.85;
      if (k >= 1) S.action = null;
      else { jump = Math.sin(k * Math.PI); jumpY = jump * 2.6; }
    }
  }

  const breath = posing ? 0.5 : Math.sin(t * 1.7) * 0.5 + 0.5;
  const sway = posing ? 0 : Math.sin(t * 0.9) * 0.012;

  const center = bone('センター');
  if (center){
    center.position.y += breath * 0.07 + jumpY;
    center.position.x += Math.sin(t * 7.0) * 0.16 * wind;
    center.position.z += Math.sin(t * 5.3) * 0.10 * wind;
    rot(center, 0, Math.sin(t * 0.45) * 0.03, sway + Math.sin(t * 6.1) * 0.05 * wind);
  }
  rot(bone('下半身'), bow * 0.18, 0, 0);
  rot(bone('上半身'), 0.02 + breath * 0.025 + bow * 0.42 - wind * 0.06, S.gaze.x * 0.10, sway * 1.4 + Math.sin(t * 6.1) * 0.04 * wind);
  rot(bone('上半身2','上半身２'), breath * 0.02 + bow * 0.30, S.gaze.x * 0.08, 0);
  rot(bone('首'), S.gaze.y * 0.10 + bow * 0.15, S.gaze.x * 0.22, 0);
  rot(bone('頭'), S.gaze.y * 0.16 + bow * 0.18 - jump * 0.08 + nod * 0.22, S.gaze.x * 0.34, Math.sin(t * 0.7) * 0.02 + tilt * 0.28);
  rot(bone('両目'), S.gaze.y * 0.22, S.gaze.x * 0.38, 0);

  /* arms: T-pose -> relaxed down, wave raises the right arm */
  const armDown = 0.98 + breath * 0.03;
  rot(bone('左肩'), 0, 0, -0.10);
  rot(bone('右肩'), 0, 0, 0.10 + wave * 0.25);
  rot(bone('左腕'), -jump * 0.5, 0, -armDown + jump * 0.55);
  const waveSwing = wave > 0.02 ? Math.sin(t * 11) * 0.38 * wave : 0;
  rot(bone('右腕'), -jump * 0.5, 0,
      armDown * (1 - wave) + 2.42 * wave + jump * -0.55);
  rot(bone('左ひじ','左肘'), -0.18 - jump * 0.3, 0, -0.06);
  rot(bone('右ひじ','右肘'), -0.18 * (1 - wave) - jump * 0.3, 0,
      0.06 * (1 - wave) + (-0.45 + waveSwing) * wave);
  rot(bone('左手首'), 0, 0, -0.05);
  rot(bone('右手首'), 0, 0, 0.05 + waveSwing * 0.7);

  /* legs: tiny stance adjustment, knees soften on jump landing */
  rot(bone('左足'), jump * -0.25, 0, 0.015);
  rot(bone('右足'), jump * -0.25, 0, -0.015);

  /* user pose offsets (dragged handles) */
  const proceduralQuats = {};
  for (const b of S.mesh.skeleton.bones) proceduralQuats[b.name] = b.quaternion.clone();
  finishPose(proceduralQuats);
}

/* Apply user pose offsets, arm IK drag, then IK/grant solvers.
   Shared by the procedural pose and VMD motion playback. */
export function finishPose(proceduralQuats){
  for (const [name, entry] of Object.entries(S.userPose)){
    const b = S.bones[name];
    if (!b) continue;
    b.quaternion.multiply(entry.q);
    b.position.add(entry.p);
  }
  if (S.dragState && S.dragState.def.type === 'arm'){
    solveArmCCD(S.dragState.def, S.dragState.target, proceduralQuats || {});
  }
  S.mesh.updateMatrixWorld(true);
  if (S.ikSolver && !S.skipIK) S.ikSolver.update();
  if (S.grantSolver) S.grantSolver.update();
}

export function updateMorphs(t, dt){
  if (!S.mesh) return;
  /* blink */
  let blink = 0;
  if ($('optBlink').checked){
    if (t > S.nextBlink){ S.blinkStart = t; S.nextBlink = t + 1.8 + Math.random() * 3.2; }
    const bt = (t - S.blinkStart) / 0.22;
    if (bt >= 0 && bt <= 1) blink = Math.sin(bt * Math.PI);
  }
  const k = Math.min(1, dt * 10);
  for (const name of Object.keys(S.morphIndex)){
    let target = S.morphTarget[name] ?? 0;
    if (name === 'まばたき') target = Math.max(target, blink);
    if (name === 'あ') target = Math.max(target, S.talkMouth || 0);
    if (name === 'お') target = Math.max(target, (S.talkMouth || 0) * 0.35);
    S.morphCurrent[name] += (target - S.morphCurrent[name]) * k;
    S.mesh.morphTargetInfluences[S.morphIndex[name]] = S.morphCurrent[name];
  }
}

