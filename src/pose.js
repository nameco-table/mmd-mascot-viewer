import * as THREE from 'three';
import { $, renderer, scene, camera, controls, setStatus } from './context.js';
import { S } from './state.js';

/* ---------- pose handles (drag hands / feet / head / hips) ---------- */
const HANDLE_DEFS = [
  { id:'leftHand',  type:'arm',    boneNames:['左手首'], chain:[['左腕'],['左ひじ','左肘']], color:0xe86a92, offset:[0.7,0,0.4] },
  { id:'rightHand', type:'arm',    boneNames:['右手首'], chain:[['右腕'],['右ひじ','右肘']], color:0xe86a92, offset:[-0.7,0,0.4] },
  { id:'leftElbow', type:'elbow',  boneNames:['左ひじ','左肘'], armId:'leftHand', color:0xf28bb4, radius:0.24, offset:[0.5,0,0.3] },
  { id:'rightElbow',type:'elbow',  boneNames:['右ひじ','右肘'], armId:'rightHand', color:0xf28bb4, radius:0.24, offset:[-0.5,0,0.3] },
  { id:'leftFoot',  type:'foot',   boneNames:['左足首'], ikNames:['左足ＩＫ','左足IK'], color:0x4a90d9 },
  { id:'rightFoot', type:'foot',   boneNames:['右足首'], ikNames:['右足ＩＫ','右足IK'], color:0x4a90d9 },
  { id:'head',      type:'head',   boneNames:['頭'], color:0xf2b544, offset:[0,1.5,0.4] },
  { id:'center',    type:'center', boneNames:['センター'], color:0x7c6bd9, offset:[0,0,1.6] },
  { id:'waist',     type:'waist',  boneNames:['上半身'], color:0x2fbfa5, offset:[1.9,0,0.4] },
];
for (const def of HANDLE_DEFS){
  def.mesh = new THREE.Mesh(
    new THREE.SphereGeometry(def.radius || 0.34, 24, 18),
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
    if (def.armId) def.armDef = HANDLE_DEFS.find(d => d.id === def.armId);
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
  else if (def.type === 'elbow' && S.dragState) S.dragState.pole.copy(target);
}
/* Two-bone IK for an arm: hand target + elbow pole direction.
   Writes the result into S.userPose as offsets from the procedural pose. */
function aimBone(b, childWorldPos, targetWorld){
  S.mesh.updateMatrixWorld(true);
  const bonePos = new THREE.Vector3(); b.getWorldPosition(bonePos);
  const cur = childWorldPos.clone().sub(bonePos);
  const des = targetWorld.clone().sub(bonePos);
  if (cur.lengthSq() < 1e-8 || des.lengthSq() < 1e-8) return;
  cur.normalize(); des.normalize();
  const qWorld = new THREE.Quaternion().setFromUnitVectors(cur, des);
  const parentWorld = new THREE.Quaternion();
  if (b.parent) b.parent.getWorldQuaternion(parentWorld);
  const qLocal = parentWorld.clone().invert().multiply(qWorld).multiply(parentWorld);
  b.quaternion.premultiply(qLocal);
}
function solveArmTwoBone(def, targetWorld, poleWorld, proceduralQuats){
  const upper = def.chainBones[0], elbow = def.chainBones[1], wrist = def.bone;
  if (!upper || !elbow || !wrist) return;
  S.mesh.updateMatrixWorld(true);
  const S0 = new THREE.Vector3(); upper.getWorldPosition(S0);
  const E0 = new THREE.Vector3(); elbow.getWorldPosition(E0);
  const W0 = new THREE.Vector3(); wrist.getWorldPosition(W0);
  const L1 = S0.distanceTo(E0), L2 = E0.distanceTo(W0);
  if (L1 < 1e-6 || L2 < 1e-6) return;
  const toT = targetWorld.clone().sub(S0);
  let dist = toT.length();
  const maxDist = (L1 + L2) * 0.999, minDist = Math.abs(L1 - L2) * 1.01 + 0.01;
  dist = THREE.MathUtils.clamp(dist, minDist, maxDist);
  const dir = toT.normalize();
  const target = S0.clone().addScaledVector(dir, dist);
  /* elbow position: law of cosines + pole direction */
  const a = (L1*L1 - L2*L2 + dist*dist) / (2*dist);
  const h = Math.sqrt(Math.max(0, L1*L1 - a*a));
  let poleDir = poleWorld.clone().sub(S0).addScaledVector(dir, -poleWorld.clone().sub(S0).dot(dir));
  if (poleDir.lengthSq() < 1e-8) poleDir = new THREE.Vector3(0, -1, -0.3).addScaledVector(dir, -new THREE.Vector3(0,-1,-0.3).dot(dir));
  poleDir.normalize();
  const elbowPos = S0.clone().addScaledVector(dir, a).addScaledVector(poleDir, h);
  aimBone(upper, E0, elbowPos);
  S.mesh.updateMatrixWorld(true);
  const W1 = new THREE.Vector3(); wrist.getWorldPosition(W1);
  aimBone(elbow, W1, target);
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
  const armDef = def.type === 'arm' ? def : def.armDef;
  let handTarget = hit.object.position.clone(), pole = null;
  if (armDef && armDef.bone && armDef.chainBones[1]){
    S.mesh.updateMatrixWorld(true);
    handTarget = new THREE.Vector3(); armDef.bone.getWorldPosition(handTarget);
    pole = new THREE.Vector3(); armDef.chainBones[1].getWorldPosition(pole);
    pole.y -= 2; pole.z -= 1;
  }
  S.dragState = {
    def, plane,
    target: handTarget, pole,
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

$('poseReset').onclick = () => { S.userPose = {}; S.poseMotion = null; };

/* ---------- named poses & motions (JSON library) ---------- */
function capturePose(){
  const bones = {};
  for (const [name, entry] of Object.entries(S.userPose)){
    bones[name] = { q:entry.q.toArray(), p:entry.p.toArray() };
  }
  const morphs = {};
  for (const [name, value] of Object.entries(S.morphTarget)){
    if (value) morphs[name] = value;
  }
  return { bones, morphs };
}
function applyPoseData(data){
  S.userPose = {};
  for (const [name, entry] of Object.entries(data?.bones || {})){
    S.userPose[name] = {
      q: new THREE.Quaternion().fromArray(entry.q || [0,0,0,1]),
      p: new THREE.Vector3().fromArray(entry.p || [0,0,0])
    };
  }
  for (const k of Object.keys(S.morphTarget)) S.morphTarget[k] = 0;
  for (const [name, value] of Object.entries(data?.morphs || {})){
    if (name in S.morphTarget) S.morphTarget[name] = value;
  }
}
function refreshPoseUI(){
  const poseSel = $('poseSelect'), motionSel = $('motionSelect');
  const curPose = poseSel.value, curMotion = motionSel.value;
  poseSel.innerHTML = '';
  const ph = document.createElement('option'); ph.value = ''; ph.textContent = '（未選択）';
  poseSel.appendChild(ph);
  for (const name of Object.keys(S.poseLibrary.poses)){
    const o = document.createElement('option'); o.value = name; o.textContent = name;
    poseSel.appendChild(o);
  }
  if (S.poseLibrary.poses[curPose]) poseSel.value = curPose;
  motionSel.innerHTML = '';
  for (const name of Object.keys(S.poseLibrary.motions)){
    const o = document.createElement('option'); o.value = name; o.textContent = name;
    motionSel.appendChild(o);
  }
  if (S.poseLibrary.motions[curMotion]) motionSel.value = curMotion;
}
$('poseAdd').onclick = () => {
  const name = $('poseName').value.trim();
  if (!name){ setStatus('ポーズ名を入れてね。'); return; }
  if (S.poseLibrary.poses[name] && !confirm(`「${name}」を上書きする？`)) return;
  S.poseLibrary.poses[name] = capturePose();
  refreshPoseUI();
  $('poseSelect').value = name;
  setStatus(`ポーズ「${name}」を保存したよ。`);
};
$('poseSelect').onchange = e => {
  const data = S.poseLibrary.poses[e.target.value];
  if (data){ S.poseMotion = null; applyPoseData(data); }
};
$('poseDelete').onclick = () => {
  const name = $('poseSelect').value;
  if (!name) return;
  delete S.poseLibrary.poses[name];
  refreshPoseUI();
  setStatus(`ポーズ「${name}」を削除したよ。`);
};
$('poseSave').onclick = () => {
  const blob = new Blob([JSON.stringify(S.poseLibrary, null, 2)], { type:'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'mmd-poses.json';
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
    if (data.poses || data.motions){
      S.poseLibrary = { version:data.version || 1, model:data.model || '',
                        poses:data.poses || {}, motions:data.motions || {} };
    }else if (data.bones){ /* old single-pose format */
      S.poseLibrary.poses['読み込んだポーズ'] = { bones:data.bones, morphs:{} };
    }
    S.manualPoseLibrary = true;
    refreshPoseUI();
    setStatus(`JSONを読み込んだよ（ポーズ${Object.keys(S.poseLibrary.poses).length}件、モーション${Object.keys(S.poseLibrary.motions).length}件）。`);
  }catch(err){ S.reportError?.(err); }
};

/* motion playback: interpolate between named poses */
const EASINGS = {
  linear: t => t,
  easeIn: t => t*t,
  easeOut: t => 1-(1-t)*(1-t),
  easeInOut: t => t*t*(3-2*t)
};
function playMotion(name){
  const motion = S.poseLibrary.motions[name];
  if (!motion || !motion.keys?.length){ setStatus('モーションがないよ。'); return false; }
  S.poseMotion = { name, motion, start:S.elapsed };
  return true;
}
$('motionPlay').onclick = () => playMotion($('motionSelect').value);
$('motionStop').onclick = () => { S.poseMotion = null; };
function updatePoseMotion(){
  const pm = S.poseMotion;
  if (!pm) return;
  const keys = [...pm.motion.keys].sort((a,b) => a.time - b.time);
  const duration = keys[keys.length-1].time;
  if (duration <= 0){ S.poseMotion = null; return; }
  let t = S.elapsed - pm.start;
  const loop = pm.motion.loop ?? 1;
  if (loop !== 'infinite' && t >= duration * loop){
    applyPoseData(S.poseLibrary.poses[keys[keys.length-1].pose]);
    S.poseMotion = null;
    return;
  }
  t = t % duration;
  let i = 0;
  while (i < keys.length-2 && keys[i+1].time <= t) i++;
  const k0 = keys[i], k1 = keys[i+1] || keys[i];
  const span = Math.max(1e-6, k1.time - k0.time);
  const raw = THREE.MathUtils.clamp((t - k0.time) / span, 0, 1);
  const f = (EASINGS[k1.easing] || EASINGS.easeInOut)(raw);
  const a = S.poseLibrary.poses[k0.pose] || { bones:{}, morphs:{} };
  const b = S.poseLibrary.poses[k1.pose] || { bones:{}, morphs:{} };
  const names = new Set([...Object.keys(a.bones||{}), ...Object.keys(b.bones||{})]);
  S.userPose = {};
  for (const name of names){
    const ea = a.bones?.[name], eb = b.bones?.[name];
    const qa = new THREE.Quaternion().fromArray(ea?.q || [0,0,0,1]);
    const qb = new THREE.Quaternion().fromArray(eb?.q || [0,0,0,1]);
    const pa = new THREE.Vector3().fromArray(ea?.p || [0,0,0]);
    const pb = new THREE.Vector3().fromArray(eb?.p || [0,0,0]);
    S.userPose[name] = { q:qa.slerp(qb, f), p:pa.lerp(pb, f) };
  }
  const morphNames = new Set([...Object.keys(a.morphs||{}), ...Object.keys(b.morphs||{})]);
  for (const name of morphNames){
    if (name in S.morphTarget)
      S.morphTarget[name] = THREE.MathUtils.lerp(a.morphs?.[name] || 0, b.morphs?.[name] || 0, f);
  }
}
refreshPoseUI();

/* ---------- mirror (left/right symmetry) ---------- */
function mirrorEntry(entry){
  return {
    q: new THREE.Quaternion(entry.q.x, -entry.q.y, -entry.q.z, entry.q.w),
    p: new THREE.Vector3(-entry.p.x, entry.p.y, entry.p.z)
  };
}
const ARM_BONES = side => [`${side}肩`, `${side}腕`, `${side}ひじ`, `${side}肘`, `${side}手首`];
const LEG_BONES = side => [`${side}足`, `${side}ひざ`, `${side}膝`, `${side}足首`,
  `${side}足ＩＫ`, `${side}足IK`, `${side}つま先ＩＫ`, `${side}つま先IK`];
function mirrorSide(fromSide, toSide, boneList){
  for (const fromName of boneList(fromSide)){
    const toName = fromName.replace(fromSide, toSide);
    if (S.userPose[fromName]) S.userPose[toName] = mirrorEntry(S.userPose[fromName]);
    else delete S.userPose[toName];
  }
}
function mirrorAll(){
  const next = {};
  for (const [name, entry] of Object.entries(S.userPose)){
    const swapped = name.startsWith('左') ? '右' + name.slice(1)
      : name.startsWith('右') ? '左' + name.slice(1) : name;
    next[swapped] = mirrorEntry(entry);
  }
  S.userPose = next;
}
$('mirrorArmRL').onclick = () => mirrorSide('右', '左', ARM_BONES);
$('mirrorArmLR').onclick = () => mirrorSide('左', '右', ARM_BONES);
$('mirrorLegRL').onclick = () => mirrorSide('右', '左', LEG_BONES);
$('mirrorLegLR').onclick = () => mirrorSide('左', '右', LEG_BONES);
$('mirrorAll').onclick = () => mirrorAll();

/* automation / debug hook */
window.__appState.pose = {
  dragTo(id, target){
    const def = HANDLE_DEFS.find(d => d.id === id);
    if (!def) return false;
    const v = new THREE.Vector3().fromArray(target);
    if (def.type === 'arm' || def.type === 'elbow'){
      const armDef = def.type === 'arm' ? def : def.armDef;
      S.mesh.updateMatrixWorld(true);
      const hand = new THREE.Vector3(); armDef.bone.getWorldPosition(hand);
      const pole = new THREE.Vector3(); armDef.chainBones[1].getWorldPosition(pole);
      pole.y -= 2; pole.z -= 1;
      S.dragState = { def, target: def.type === 'arm' ? v : hand,
                      pole: def.type === 'elbow' ? v : pole, plane:new THREE.Plane() };
    }
    else applyDragTarget(def, v);
    return true;
  },
  release(){ S.dragState = null; },
  savePose(name){ S.poseLibrary.poses[name] = capturePose(); refreshPoseUI(); return true; },
  applyPose(name){ const d = S.poseLibrary.poses[name]; if (d) applyPoseData(d); return !!d; },
  setLibrary(lib){ S.poseLibrary = lib; refreshPoseUI(); return true; },
  getLibrary(){ return JSON.parse(JSON.stringify(S.poseLibrary)); },
  playMotion(name){ return playMotion(name); },
  mirror(kind){
    if (kind === 'armRL') mirrorSide('右','左',ARM_BONES);
    else if (kind === 'armLR') mirrorSide('左','右',ARM_BONES);
    else if (kind === 'legRL') mirrorSide('右','左',LEG_BONES);
    else if (kind === 'legLR') mirrorSide('左','右',LEG_BONES);
    else if (kind === 'all') mirrorAll();
    return true;
  },
  setWaist(yaw, pitch){
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(
      THREE.MathUtils.clamp(pitch, -0.25, 0.65),
      THREE.MathUtils.clamp(yaw, -0.75, 0.75), 0));
    poseEntry('上半身').q.copy(q);
    return true;
  },
  debug(){ return { userPose:Object.keys(S.userPose), drag:S.dragState?.def?.id||null,
    target:S.dragState?.target?.toArray()||null, pole:S.dragState?.pole?.toArray()||null,
    poseMotion:!!S.poseMotion, posing:document.getElementById('optPose').checked }; },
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
  updatePoseMotion();
  for (const [name, entry] of Object.entries(S.userPose)){
    const b = S.bones[name];
    if (!b) continue;
    b.quaternion.multiply(entry.q);
    b.position.add(entry.p);
  }
  if (S.dragState && (S.dragState.def.type === 'arm' || S.dragState.def.type === 'elbow')){
    const armDef = S.dragState.def.type === 'arm' ? S.dragState.def : S.dragState.def.armDef;
    if (armDef) solveArmTwoBone(armDef, S.dragState.target, S.dragState.pole, proceduralQuats || {});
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



/* ---------- emotion / pose library auto-load ---------- */
const PROCEDURAL_MOTIONS = {
  'うなずき':'nod', 'お辞儀':'bow', 'ジャンプ':'jump', '首かしげ':'tilt',
  '手を振る':'wave', '風':'wind',
  nod:'nod', bow:'bow', jump:'jump', tilt:'tilt', wave:'wave', wind:'wind'
};
/* Play a motion by name: pose-library motion first, procedural fallback. */
export function playNamedMotion(name){
  if (!name || name === 'none') return false;
  if (S.poseLibrary.motions[name]) return playMotion(name);
  const action = PROCEDURAL_MOTIONS[name];
  if (action && S.mesh){ S.action = { name:action, start:S.elapsed }; return true; }
  return false;
}
async function fetchJson(path){
  const urls = [path,
    'https://raw.githubusercontent.com/nameco-table/mmd-mascot-viewer/main/' + path];
  for (const url of urls){
    try{
      const res = await fetch(url, { cache:'no-cache' });
      if (res.ok) return await res.json();
    }catch(e){ /* try next */ }
  }
  return null;
}
export async function autoLoadLibrary(modelKey){
  const emotions = await fetchJson('emotions.json');
  if (emotions?.emotions){
    S.emotions = emotions;
    S.onEmotionsChanged?.();
  }
  if (!S.manualPoseLibrary && modelKey){
    const lib = await fetchJson('poses/' + encodeURIComponent(modelKey) + '.json');
    if (lib?.poses){
      S.poseLibrary = { version:lib.version || 1, model:lib.model || modelKey,
                        poses:lib.poses || {}, motions:lib.motions || {} };
      refreshPoseUI();
      if (S.poseLibrary.poses['デフォルト']){
        applyPoseData(S.poseLibrary.poses['デフォルト']);
        $('poseSelect').value = 'デフォルト';
      }
    }
  }
}
