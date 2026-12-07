// Little animated "GIF" moments: deploy succeeded / failed, password right / wrong.
// Your own GIFs win: list files in frontend/gifs/gifs.json (see that file); otherwise a random built-in CSS scene plays.
import {h} from './ui.js';

const pick = a => a[Math.floor(Math.random() * a.length)];
const COLORS = ['#4f46e5', '#22c55e', '#f59e0b', '#ef4444', '#06b6d4', '#ec4899', '#a855f7'];

/** n confetti bits with random spread, spin, delay and colour (CSS custom properties drive the animation). */
const confetti = (n = 36) => h('div', {class: 'confetti', 'aria-hidden': 'true'}, [...Array(n)].map(() => {
  const i = h('i', {style: {background: pick(COLORS), borderRadius: Math.random() < 0.4 ? '50%' : '2px'}});
  const v = {'--x': (Math.random() * 100).toFixed(1) + '%', '--dx': (Math.random() * 120 - 60).toFixed(0) + 'px',
    '--r': (Math.random() * 720 - 360).toFixed(0) + 'deg', '--d': (Math.random() * 0.8).toFixed(2) + 's', '--t': (1.6 + Math.random() * 1.4).toFixed(2) + 's'};
  for (const k in v) i.style.setProperty(k, v[k]); // custom properties need setProperty (h() uses Object.assign)
  return i;
}));
const e = (ch, cls) => h('span', {class: 'em ' + cls}, ch);

const SCENES = {
  success: [
    () => ({stage: [e('🚀', 'rocket'), h('i', {class: 'smoke'}), h('i', {class: 'smoke s2'}), confetti()], say: ['Liftoff! It’s live 🚀', 'Shipped to orbit.', 'Houston, we have a deploy.']}),
    () => ({stage: [h('i', {class: 'wave'}), e('🐳', 'whale'), e('📦', 'box b1'), e('📦', 'box b2'), e('📦', 'box b3')], say: ['The whale delivered the containers 🐳', 'Swarm says yes.', 'Containers: stacked. Service: running.']}),
    () => ({stage: [e('🏆', 'trophy'), confetti(48)], say: ['Flawless deploy 🏆', 'Zero downtime. Full glory.', 'GG. Ship it again?']}),
    () => ({stage: [h('i', {class: 'disco-light'}), e('🪩', 'disco'), e('🕺', 'dancer'), e('💃', 'dancer d2')], say: ['Deploy party! 🪩', 'Green across the board — dance break.', 'Production is vibing.']}),
  ],
  failed: [
    () => ({stage: [e('🌧️', 'cloud'), e('🐳', 'whale sad'), ...[1, 2, 3, 4, 5].map(i => h('i', {class: 'drop d' + i}))], say: ['Rough seas. Check the log below.', 'Not this time — the log knows why.']}),
    () => ({stage: [e('🛟', 'buoy'), e('↩️', 'undo')], say: ['Lifebuoy deployed: see the rollback result.', 'Saved by the backup.']}),
  ],
  password_ok: [
    () => ({stage: [e('🔒', 'lock closed'), e('🔓', 'lock open'), e('✨', 'spark s1'), e('✨', 'spark s2')], say: ['Unlocked!', 'Password accepted ✨', 'Open sesame.']}),
    () => ({stage: [e('🔑', 'key'), e('🚪', 'door'), e('✨', 'spark s1')], say: ['Key fits. Come on in.', 'You’re in 🔑']}),
  ],
  password_bad: [
    () => ({stage: [e('🔒', 'lock shake'), e('❌', 'nope')], say: ['Nope. That’s not the one.', 'The lock says no 🔒']}),
    () => ({stage: [e('🙅', 'deny'), e('🔑', 'key bent')], say: ['Wrong key! Try again.', 'Access denied — check Build Packager’s password.']}),
  ],
};

let manifest; // the parsed gifs.json, fetched once
async function gifs() {
  if (manifest === undefined) {
    try { const r = await fetch('/gifs/gifs.json', {cache: 'no-cache'}); manifest = r.ok ? await r.json() : null; } catch { manifest = null; }
  }
  return manifest;
}

/**
 * A "GIF" card for kind (success | failed | password_ok | password_bad). Returns the element right away (built-in
 * scene) and swaps in one of your GIFs once gifs.json has loaded, if it lists any for this kind.
 */
export function fun(kind, {small = false} = {}) {
  const s = pick(SCENES[kind])();
  const cap = h('figcaption', null, pick(s.say));
  const stage = h('div', {class: 'fun-stage', 'aria-hidden': 'true'}, s.stage);
  const el = h('figure', {class: 'fun fun-' + kind + (small ? ' small' : ''), role: 'img', 'aria-label': cap.textContent}, stage, cap);
  gifs().then(m => {
    const list = (m && Array.isArray(m[kind]) ? m[kind] : []).filter(x => typeof x === 'string' && x);
    if (!list.length) return;
    const src = pick(list);
    const url = /^(https?:)?\//.test(src) ? src : '/gifs/' + src;
    // Telegram "GIFs" are short MP4s: play those muted on a loop like a GIF
    const media = /\.(mp4|webm)$/i.test(src)
      ? h('video', {class: 'fun-gif', src: url, autoplay: true, loop: true, muted: true, playsinline: true})
      : h('img', {class: 'fun-gif', alt: '', src: url});
    if (media.tagName === 'VIDEO') media.muted = true; // the attribute alone doesn't mute when set from script
    media.addEventListener(media.tagName === 'VIDEO' ? 'loadeddata' : 'load', () => { stage.replaceChildren(media); media.play?.().catch(() => {}); });
  });
  return el;
}
