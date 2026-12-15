import { $, setStatus } from './context.js';
import { S } from './state.js';

/* ---------- voice test: browser TTS + lip sync ---------- */
let speaking = false;
let speakStartedAt = 0;
let estimatedSeconds = 0;
let syllableSeed = 0;

function setSpeaking(on){
  speaking = on;
  $('voiceSpeak').disabled = on;
  $('voiceStop').disabled = !on;
  if (!on) S.talkMouth = 0;
  window.__appState.voice = { speaking: on };
}

function loadVoices(){
  const select = $('voiceSelect');
  const voices = speechSynthesis.getVoices().filter(v => v.lang && v.lang.startsWith('ja'));
  select.innerHTML = '';
  if (!voices.length){
    const opt = document.createElement('option');
    opt.textContent = '（日本語の声が見つからないよ）';
    select.appendChild(opt);
    return;
  }
  for (const v of voices){
    const opt = document.createElement('option');
    opt.value = v.name;
    opt.textContent = v.name;
    select.appendChild(opt);
  }
}
if ('speechSynthesis' in window){
  loadVoices();
  speechSynthesis.onvoiceschanged = loadVoices;
}

export function speakText(text){
  text = (text || '').trim();
  if (!text) return;
  if (!('speechSynthesis' in window)){
    setStatus('このブラウザは読み上げに対応していないよ。', true);
    return;
  }
  speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = 'ja-JP';
  const voice = speechSynthesis.getVoices().find(v => v.name === $('voiceSelect').value);
  if (voice) utter.voice = voice;
  utter.rate = parseFloat($('voiceRate').value);
  utter.pitch = parseFloat($('voicePitch').value);
  estimatedSeconds = Math.max(1, text.length / (7 * utter.rate));
  utter.onstart = () => { speakStartedAt = performance.now(); setSpeaking(true); };
  utter.onboundary = () => { syllableSeed = Math.random() * 100; };
  utter.onend = () => setSpeaking(false);
  utter.onerror = () => setSpeaking(false);
  setSpeaking(true);
  speakStartedAt = performance.now();
  speechSynthesis.speak(utter);
  setStatus('読み上げ中だよ。口の動きを見てみてね。');
}

$('voiceSpeak').onclick = () => speakText($('voiceText').value);
$('voiceStop').onclick = () => { speechSynthesis.cancel(); setSpeaking(false); };
$('voiceRate').oninput = e => { $('voiceRateVal').textContent = parseFloat(e.target.value).toFixed(2).replace(/0$/, '') + '倍'; };
$('voicePitch').oninput = e => { $('voicePitchVal').textContent = parseFloat(e.target.value).toFixed(2).replace(/0$/, ''); };

/* Lip sync: browser TTS gives no audio level, so oscillate the mouth
   with a syllable-like rhythm while speaking. Boundary events (when the
   browser provides them) reshuffle the rhythm per phrase. */
export function updateVoice(t){
  if (!speaking){ S.talkMouth = 0; return; }
  const elapsed = (performance.now() - speakStartedAt) / 1000;
  if (elapsed > estimatedSeconds + 2 && !speechSynthesis.speaking){
    setSpeaking(false);
    return;
  }
  const a = Math.abs(Math.sin(t * 11 + syllableSeed));
  const b = Math.abs(Math.sin(t * 5.3 + syllableSeed * 2));
  S.talkMouth = 0.15 + 0.65 * a * (0.4 + 0.6 * b);
}
window.__appState.voice = { speaking: false };
