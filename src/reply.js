import { $, setStatus } from './context.js';
import { S, EXPRESSIONS, applyExpressionPreset } from './state.js';
import { speakText } from './voice.js';
import { playNamedMotion } from './pose.js';

/* ---------- reply playback: emotion + motion mapping ---------- */
/* A chat reply arrives as { text, emotion, motion }. Emotion picks the
   facial expression preset; motion picks a procedural action. When motion
   is omitted, a default action for the emotion is used. */
export const EMOTION_MOTION = {
  '通常': 'nod',
  '笑い': 'jump',
  'ウィンク': 'wave',
  'なごみ': 'bow',
  '困る': 'tilt',
  '怒り': 'tilt',
  'びっくり': 'jump',
  'じと目': 'tilt',
};

export function playReply(reply){
  const emotions = S.emotions?.emotions;
  const emotion = (emotions && emotions[reply.emotion]) ? reply.emotion
    : (S.emotions?.defaultEmotion || reply.emotion || '通常');
  const preset = emotions?.[emotion]?.morphs
    || (EXPRESSIONS.find(([label]) => label === emotion) || EXPRESSIONS[0])[1];
  applyExpressionPreset(preset);
  S.syncMouthSliders?.();
  const motion = reply.motion && reply.motion !== 'none'
    ? reply.motion
    : (reply.motion === 'none' ? null
       : (emotions?.[emotion]?.motion || EMOTION_MOTION[emotion]));
  if (motion && S.mesh) playNamedMotion(motion);
  window.__appState.reply = { text: reply.text, emotion, motion: motion || 'none' };
  setStatus(`返答再生中（感情：${emotion}／モーション：${motion || 'なし'}）\n${reply.text}`);
  speakText(reply.text);
}
S.playReply = playReply;

/* ---------- simulator UI ---------- */
const SAMPLES = [
  { text: 'こんにちは。おつかれさま。今日は無理せず、ゆっくり休んでね。', emotion: 'なごみ', motion: 'bow' },
  { text: 'やったね！それはうれしい知らせだよ。', emotion: '笑い', motion: 'jump' },
  { text: 'うーん、それはちょっと難しいかも。ゆっくり考えよう。', emotion: '困る', motion: 'tilt' },
  { text: 'えっ、本当に？びっくりしたよ。', emotion: 'びっくり', motion: 'jump' },
];
const row = $('replySamples');
for (const sample of SAMPLES){
  const b = document.createElement('button');
  b.textContent = `${sample.emotion}：${sample.text.slice(0, 12)}…`;
  b.onclick = () => playReply(sample);
  row.appendChild(b);
}
$('replyPlay').onclick = () => playReply({
  text: $('replyText').value,
  emotion: $('replyEmotion').value,
  motion: $('replyMotion').value,
});
