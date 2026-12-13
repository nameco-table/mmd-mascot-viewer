import * as THREE from 'three';

/* Shared mutable application state. Modules read/write through this object
   instead of relying on top-level variables in a single script. */
export const S = {
  mesh: null, helper: null, ikSolver: null, grantSolver: null,
  bones: {}, morphIndex: {}, morphTarget: {}, morphCurrent: {},
  zipEntries: null, blobUrls: new Map(), pmxList: [],
  loadStartedAt: 0, action: null,
  userPose: {}, restPos: {}, dragState: null,
  pointer: { x: 0, y: 0, active: false },
  gaze: { x: 0, y: 0 },
  nextBlink: 2, blinkStart: -10,
  clock: new THREE.Clock(),
  elapsed: 0, fpsCount: 0, fpsTime: 0
};
export const EXPRESSIONS = [
  ['通常', {}],
  ['笑い', { '笑い':1 }],
  ['ウィンク', { 'ウィンク':1, 'にこり':0.6 }],
  ['なごみ', { 'なごみ':1 }],
  ['困る', { '困る':1, 'まばたき':0.25 }],
  ['怒り', { '怒り':1 }],
  ['びっくり', { 'びっくり':1, 'あ':0.55 }],
  ['じと目', { 'じと目':1 }],
];
export const MOUTH = ['あ','い','う','え','お'];
