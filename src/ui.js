import { $, renderer, controls, renderScene, applyBrightness } from './context.js';
import { S, EXPRESSIONS, MOUTH, applyExpressionPreset } from './state.js';
import { frameCamera } from './model-loader.js';

function buildExpressionButtons(){
  exprRow.innerHTML = '';
  const entries = S.emotions?.emotions
    ? Object.entries(S.emotions.emotions).map(([label, def]) => [label, def.morphs || {}])
    : EXPRESSIONS;
  entries.forEach(([label, preset], i) => {
    const b = document.createElement('button');
    b.textContent = label;
    if (i === 0) b.classList.add('active');
    b.onclick = () => {
      exprRow.querySelectorAll('button').forEach(x => x.classList.remove('active'));
      b.classList.add('active');
      applyExpressionPreset(preset);
      syncMouthSliders();
    };
    exprRow.appendChild(b);
  });
  const sel = document.getElementById('replyEmotion');
  if (sel && S.emotions?.emotions){
    sel.innerHTML = '';
    for (const label of Object.keys(S.emotions.emotions)){
      const o = document.createElement('option'); o.textContent = label; sel.appendChild(o);
    }
  }
}
buildExpressionButtons();
S.onEmotionsChanged = buildExpressionButtons;
/* mouth sliders */
const mouthSliders = {};
for (const m of MOUTH){
  const wrap = document.createElement('div'); wrap.className = 'slider';
  wrap.innerHTML = `<span>${m}</span>`;
  const input = document.createElement('input');
  input.type = 'range'; input.min = 0; input.max = 1; input.step = 0.01; input.value = 0;
  input.oninput = () => { S.morphTarget[m] = parseFloat(input.value); };
  wrap.appendChild(input);
  $('mouth').appendChild(wrap);
  mouthSliders[m] = input;
}
function syncMouthSliders(){
  for (const m of MOUTH) mouthSliders[m].value = S.morphTarget[m] ?? 0;
}
document.querySelectorAll('[data-action]').forEach(b => {
  b.onclick = () => { if (S.mesh) S.action = { name:b.dataset.action, start:S.elapsed }; };
});
$('bg').onchange = e => { document.body.className = e.target.value; };
$('brightness').oninput = e => applyBrightness(parseFloat(e.target.value));
applyBrightness(parseFloat($('brightness').value));
$('optRotate').onchange = e => { controls.autoRotate = e.target.checked; controls.autoRotateSpeed = 1.6; };
$('optPhysics').onchange = e => { if (S.helper) S.helper.enable('physics', e.target.checked); };
$('resetCam').onclick = () => frameCamera(true);
$('shot').onclick = () => {
  renderScene();
  renderer.domElement.toBlob(blob => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'mmd-mascot.png';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  });
};
addEventListener('pointermove', e => {
  S.pointer.x = (e.clientX / innerWidth) * 2 - 1;
  S.pointer.y = (e.clientY / innerHeight) * 2 - 1;
  S.pointer.active = true;
});


S.syncMouthSliders = syncMouthSliders;
