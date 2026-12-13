import * as THREE from 'three';
import { $, renderer, scene, controls } from './context.js';
import { S } from './state.js';
import { raycaster, pointerRay } from './pose.js';

/* ---------- physics ball (push cloth / hair) ---------- */
const ball = {
  mesh: new THREE.Mesh(
    new THREE.SphereGeometry(1, 36, 24),
    new THREE.MeshStandardMaterial({ color:0xf2a7c3, roughness:0.35, metalness:0.0 })
  ),
  body: null, groundBody: null, world: null,
  held: false, target: new THREE.Vector3(3.6, 8.5, 2.0),
  velocity: new THREE.Vector3(), lastTarget: new THREE.Vector3(),
  radius: 1.2
};
ball.mesh.visible = false;
ball.mesh.castShadow = false;
scene.add(ball.mesh);

/* Slider left = front of the character, right = behind; world z+ is front. */
function ballDepthZ(){ return -parseFloat($('ballDepth').value); }
function ballSpawnPosition(){
  return new THREE.Vector3(3.6, 8.5, ballDepthZ());
}
function removeBallBodies(){
  if (ball.world){
    if (ball.body) ball.world.removeRigidBody(ball.body);
    if (ball.groundBody) ball.world.removeRigidBody(ball.groundBody);
  }
  ball.body = null; ball.groundBody = null; ball.world = null;
}
export function setupBallPhysics(){
  removeBallBodies();
  ball.held = false;
  const physics = S.helper && S.mesh ? S.helper.objects.get(S.mesh)?.physics : null;
  if (!physics || !window.Ammo){ ball.mesh.visible = false; return; }
  const Ammo = window.Ammo;
  ball.world = physics.world;
  ball.radius = parseFloat($('ballSize').value);
  const pos = ballSpawnPosition();
  ball.target.copy(pos);
  ball.mesh.position.copy(pos);
  ball.mesh.scale.setScalar(ball.radius);
  ball.mesh.visible = $('optBall').checked;

  const shape = new Ammo.btSphereShape(ball.radius);
  const mass = 0.8;
  const inertia = new Ammo.btVector3(0, 0, 0);
  shape.calculateLocalInertia(mass, inertia);
  const transform = new Ammo.btTransform();
  transform.setIdentity();
  transform.setOrigin(new Ammo.btVector3(pos.x, pos.y, pos.z));
  const state = new Ammo.btDefaultMotionState(transform);
  const info = new Ammo.btRigidBodyConstructionInfo(mass, state, shape, inertia);
  info.set_m_friction(0.6);
  info.set_m_restitution(0.25);
  ball.body = new Ammo.btRigidBody(info);
  ball.body.setDamping(0.05, 0.2);
  ball.body.setSleepingThresholds(0, 0);
  ball.body.setActivationState(4);
  // Collide with every model rigid-body group (skirt, hair, body).
  ball.world.addRigidBody(ball.body, 0xFFFF, 0xFFFF);

  const groundShape = new Ammo.btBoxShape(new Ammo.btVector3(60, 0.1, 60));
  const groundTransform = new Ammo.btTransform();
  groundTransform.setIdentity();
  groundTransform.setOrigin(new Ammo.btVector3(0, -0.1, 0));
  const groundState = new Ammo.btDefaultMotionState(groundTransform);
  const groundInfo = new Ammo.btRigidBodyConstructionInfo(0, groundState, groundShape, new Ammo.btVector3(0,0,0));
  groundInfo.set_m_friction(0.8);
  groundInfo.set_m_restitution(0.25);
  ball.groundBody = new Ammo.btRigidBody(groundInfo);
  ball.world.addRigidBody(ball.groundBody, 0xFFFF, 0xFFFF);
  if (!ball.mesh.visible) removeBallBodiesKeepWorld();
}
function removeBallBodiesKeepWorld(){
  if (ball.world){
    if (ball.body) ball.world.removeRigidBody(ball.body);
    if (ball.groundBody) ball.world.removeRigidBody(ball.groundBody);
  }
  ball.body = null; ball.groundBody = null;
}
function setBallHeld(held){
  if (!ball.body) return;
  ball.held = held;
  const flags = ball.body.getCollisionFlags();
  if (held){
    ball.body.setCollisionFlags(flags | 2); // kinematic while held
    ball.body.setActivationState(4);
    ball.body.setLinearVelocity(new window.Ammo.btVector3(0,0,0));
    ball.body.setAngularVelocity(new window.Ammo.btVector3(0,0,0));
    ball.lastTarget.copy(ball.target);
    ball.velocity.set(0,0,0);
  }else{
    ball.body.setCollisionFlags(flags & ~2);
    ball.body.setActivationState(1);
    const v = ball.velocity.clone().clampLength(0, 8);
    ball.body.setLinearVelocity(new window.Ammo.btVector3(v.x, v.y, v.z));
    ball.body.setAngularVelocity(new window.Ammo.btVector3(0,0,0));
  }
}
function ballBodyPosition(){
  if (!ball.body) return ball.mesh.position.clone();
  const t = new window.Ammo.btTransform();
  ball.body.getMotionState().getWorldTransform(t);
  const o = t.getOrigin();
  return new THREE.Vector3(o.x(), o.y(), o.z());
}
/* Move the held (kinematic) ball toward its target before physics steps,
   so it pushes cloth and hair instead of teleporting through them. */
export function updateBallBeforePhysics(dt){
  if (!ball.body || !ball.held || dt <= 0) return;
  const Ammo = window.Ammo;
  ball.target.z = ballDepthZ();
  const current = ballBodyPosition();
  const maxStep = 26 * dt;
  const next = current.clone();
  const delta = ball.target.clone().sub(current);
  if (delta.length() > maxStep) delta.setLength(maxStep);
  next.add(delta);
  ball.velocity.copy(next.clone().sub(current).divideScalar(dt));
  const transform = new Ammo.btTransform();
  transform.setIdentity();
  transform.setOrigin(new Ammo.btVector3(next.x, next.y, next.z));
  // Kinematic bodies impart velocity through their motion state, so
  // update only that and let Bullet derive the push from the movement.
  ball.body.getMotionState().setWorldTransform(transform);
  ball.body.activate(true);
}
export function updateBallAfterPhysics(){
  if (!ball.body) return;
  const Ammo = window.Ammo;
  const t = new Ammo.btTransform();
  ball.body.getMotionState().getWorldTransform(t);
  const o = t.getOrigin(), q = t.getRotation();
  ball.mesh.position.set(o.x(), o.y(), o.z());
  ball.mesh.quaternion.set(q.x(), q.y(), q.z(), q.w());
  if (o.y() < -5) resetBall();
}
export function resetBall(){
  if (!ball.body){ setupBallPhysics(); return; }
  const Ammo = window.Ammo;
  const pos = ballSpawnPosition();
  ball.target.copy(pos);
  const transform = new Ammo.btTransform();
  transform.setIdentity();
  transform.setOrigin(new Ammo.btVector3(pos.x, pos.y, pos.z));
  ball.body.setWorldTransform(transform);
  ball.body.getMotionState().setWorldTransform(transform);
  ball.body.setLinearVelocity(new Ammo.btVector3(0,0,0));
  ball.body.setAngularVelocity(new Ammo.btVector3(0,0,0));
  ball.body.activate(true);
  ball.mesh.position.copy(pos);
}
let ballDrag = null;
renderer.domElement.addEventListener('pointerdown', e => {
  if (!ball.mesh.visible || !ball.body) return;
  pointerRay(e);
  if (!raycaster.intersectObject(ball.mesh, false).length) return;
  ballDrag = { pointerId: e.pointerId };
  ball.target.copy(ball.mesh.position);
  $('ballDepth').value = String(-THREE.MathUtils.clamp(ball.mesh.position.z, -4, 4));
  setBallHeld(true);
  controls.enabled = false;
  renderer.domElement.setPointerCapture(e.pointerId);
  e.preventDefault();
  e.stopImmediatePropagation();
}, true);
renderer.domElement.addEventListener('pointermove', e => {
  if (!ballDrag) return;
  const ray = pointerRay(e);
  const depth = ballDepthZ();
  const plane = new THREE.Plane(new THREE.Vector3(0,0,1), -depth);
  const point = new THREE.Vector3();
  if (ray.intersectPlane(plane, point)){
    point.y = Math.max(point.y, ball.radius * 0.6);
    ball.target.copy(point);
  }
});
function endBallDrag(){
  if (!ballDrag) return;
  ballDrag = null;
  setBallHeld(false);
  controls.enabled = true;
}
renderer.domElement.addEventListener('pointerup', endBallDrag);
renderer.domElement.addEventListener('pointercancel', endBallDrag);
$('optBall').onchange = e => {
  ball.mesh.visible = e.target.checked && !!S.mesh;
  if (e.target.checked) setupBallPhysics();
  else { setBallHeld(false); removeBallBodiesKeepWorld(); }
};
$('ballReset').onclick = () => { if ($('optBall').checked) resetBall(); };
$('ballDepth').oninput = () => {
  const z = ballDepthZ();
  ball.target.z = z;
  if (!ball.body || ball.held) return;
  const Ammo = window.Ammo;
  const pos = ballBodyPosition();
  pos.z = z;
  const transform = new Ammo.btTransform();
  transform.setIdentity();
  transform.setOrigin(new Ammo.btVector3(pos.x, pos.y, pos.z));
  ball.body.setWorldTransform(transform);
  ball.body.getMotionState().setWorldTransform(transform);
  ball.body.setLinearVelocity(new Ammo.btVector3(0,0,0));
  ball.body.setAngularVelocity(new Ammo.btVector3(0,0,0));
  ball.body.activate(true);
  ball.mesh.position.copy(pos);
};
$('ballSize').oninput = e => {
  ball.radius = parseFloat(e.target.value);
  ball.mesh.scale.setScalar(ball.radius);
};
$('ballSize').onchange = () => { if ($('optBall').checked) setupBallPhysics(); };
window.__appState.ball = {
  pos: () => ball.mesh.position.toArray(),
  holdAt(target){
    if (!ball.body) setupBallPhysics();
    ball.target.fromArray(target);
    $('ballDepth').value = String(-target[2]);
    setBallHeld(true);
  },
  release(){ setBallHeld(false); },
  boneWorld(name){
    const b = S.bones[name];
    if (!b) return null;
    const v = new THREE.Vector3();
    b.getWorldPosition(v);
    return v.toArray();
  }
};


