import { $, params, renderer, controls, renderScene, setStatus } from './context.js';
import { S } from './state.js';
import './ui.js';
import './model-loader.js';
import { pose, updateMorphs, updateHandles } from './pose.js';
import { updateBallBeforePhysics, updateBallAfterPhysics } from './ball.js';
import { updateMotion } from './motion.js';

/* ---------- main loop ---------- */
function animate(){
  requestAnimationFrame(animate);
  const dt = Math.min(S.clock.getDelta(), 0.05);
  S.elapsed += dt;
  if (!updateMotion(dt)){
    pose(S.elapsed, dt);
    updateMorphs(S.elapsed, dt);
  }
  updateBallBeforePhysics(dt);
  if (S.helper && S.mesh) S.helper.update(dt);
  updateBallAfterPhysics();
  updateHandles();
  controls.update();
  renderScene();
  S.fpsCount++; S.fpsTime += dt;
  if (S.fpsTime >= 0.5){
    window.__appState.fps = Math.round(S.fpsCount / S.fpsTime);
    if (S.mesh) $('fps').textContent = 'FPS：' + window.__appState.fps;
    S.fpsCount = 0; S.fpsTime = 0;
  }
}
animate();
window.__appState.ready = true;
setStatus('ZIPファイルを選んでね。モデルはこのブラウザの中だけで読み込むよ。');

/* optional: ?model=URL to auto-load a zip hosted next to this page */
const autoUrl = params.get('model');
if (autoUrl){
  fetch(autoUrl)
    .then(r => { if (!r.ok) throw new Error('自動読み込みに失敗（HTTP ' + r.status + '）'); return r.blob(); })
    .then(blob => openZip(blob))
    .catch(reportError);
}
