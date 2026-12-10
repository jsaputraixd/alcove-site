// Page logic (no 3D): which chapter we're in, text beats, light/dark tone, video toggle, sign-up form.
// scene.js imports `chapters` and `state` from here, so the camera and the copy share one clock.
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const clamp = v => Math.min(1, Math.max(0, v));
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

export const chapters = $$('.ch').map(el => ({
  el, id: el.dataset.ch, pin: 1, hand: 1, map: t => t, dark: el.dataset.tone === 'dark', top: 0, h: 0,
  fx: $$('[data-in]', el).map(e => ({ e, a: +e.dataset.in, z: +e.dataset.out })),
}));
// i: current chapter, t: progress through its pinned part, k: hand-off to the next one
export const state = { i: 0, t: 0, k: 0, video: !reduce, seated: false };

// headlines: wrap each word so it can rise out of a mask, staggered
$$('.beat h1, .beat h2').forEach(h => {
  let n = 0;
  const walk = node => [...node.childNodes].forEach(c => {
    if (c.nodeType === 3) {
      const frag = document.createDocumentFragment();
      c.textContent.split(/(\s+)/).forEach(w => {
        if (!w) return;
        if (/^\s+$/.test(w)) return frag.append(w);
        const o = document.createElement('span'), i = document.createElement('span');
        o.className = 'w'; i.textContent = w; i.style.transitionDelay = `${n++ * 55}ms`; o.append(i); frag.append(o);
      });
      c.replaceWith(frag);
    } else if (c.nodeName !== 'BR') walk(c);
  });
  walk(h);
});
if (matchMedia('(hover: hover)').matches) $$('.tapword').forEach(w => { w.textContent = 'Click'; });

// chapter rail: a tiny doorway per chapter
const rail = document.createElement('nav'); rail.className = 'rail'; rail.setAttribute('aria-label', 'Chapters');
document.body.append(rail);
const progress = document.getElementById('progress');

const vidBtn = document.getElementById('vidBtn');
function update() {
  const y = scrollY, vh = innerHeight;
  let i = 0;
  while (i < chapters.length - 1 && y >= chapters[i + 1].top) i++;
  const c = chapters[i];
  state.i = i;
  const H = c.h * c.hand / (c.pin + c.hand); // hand-off: the flight to the next scene
  state.t = c.map(clamp((y - c.top) / Math.max(1, c.h - H)));
  state.k = clamp((y - (c.top + c.h - H)) / H);
  chapters.forEach((ch, j) => ch.fx.forEach(f => f.e.classList.toggle('on',
    j === i ? state.k < .4 && state.t >= f.a && state.t < f.z : j === i + 1 && state.k > .55 && f.a === 0)));
  const cur = state.k < .5 ? c : chapters[i + 1] || c;
  document.body.classList.toggle('dark', cur.dark); document.body.dataset.now = cur.id;
  const now = state.k < .5 ? i : i + 1;
  rail.querySelectorAll('button').forEach((b, j) => b.setAttribute('aria-current', String(j === now)));
  progress.style.transform = `scaleX(${y / Math.max(1, document.documentElement.scrollHeight - vh)})`;
  vidBtn.classList.toggle('on', cur.id === 'film' || cur.id === 'rooms');
}
chapters.forEach(c => {
  const b = document.createElement('button'); b.type = 'button'; b.setAttribute('aria-label', c.el.dataset.title);
  b.innerHTML = `<svg viewBox="0 0 12 15" aria-hidden="true"><path class="lit" d="M3.6 15V7.4a2.4 2.4 0 0 1 4.8 0V15z"/><path class="frame" d="M1 15V6a5 5 0 0 1 10 0v9"/></svg><span>${c.el.dataset.title}</span>`;
  b.addEventListener('click', () => glide(c.top));
  rail.append(b);
});
// eased scrolling: wheel / trackpad swipes set a target, the page glides to it (touch keeps native momentum)
const SPEED = .4, EASE = 3.4; // ease is per second, so the glide feels the same at any frame rate
let goal = scrollY, pos = scrollY, gliding = false;
const maxY = () => document.documentElement.scrollHeight - innerHeight;
function step() {
  const now = performance.now(), dt = Math.min(.1, (now - (step.last || now)) / 1000); step.last = now;
  pos += (goal - pos) * (1 - Math.exp(-dt * EASE));
  if (Math.abs(goal - pos) < .5) { pos = goal; gliding = false; }
  scrollTo({ top: pos, behavior: 'instant' });
  if (gliding) requestAnimationFrame(step);
}
function glide(y) {
  goal = Math.max(0, Math.min(maxY(), y));
  if (reduce) return scrollTo({ top: goal, behavior: 'instant' });
  if (!gliding) { gliding = true; pos = scrollY; step.last = 0; requestAnimationFrame(step); }
}
if (!reduce) addEventListener('wheel', e => {
  if (e.ctrlKey) return; // pinch-zoom
  e.preventDefault();
  glide((gliding ? goal : scrollY) + e.deltaY * (e.deltaMode === 1 ? 40 : 1) * SPEED);
}, { passive: false });
addEventListener('scroll', () => { if (!gliding) goal = pos = scrollY; }, { passive: true }); // keys, scrollbar, touch

// scene.js sets each chapter's length from camera travel: pin (screens held) + hand (screens of flight)
export function pace(specs) {
  chapters.forEach((c, j) => { Object.assign(c, specs[j]); c.el.style.height = `${(c.pin + c.hand) * 100}vh`; });
  measure();
}
function measure() { chapters.forEach(c => { c.top = c.el.offsetTop; c.h = c.el.offsetHeight; }); update(); }
addEventListener('scroll', update, { passive: true });
addEventListener('resize', measure);
addEventListener('load', measure);
measure();

const label = () => { vidBtn.textContent = state.video ? 'Pause video' : 'Play video'; vidBtn.setAttribute('aria-pressed', String(!state.video)); };
vidBtn.addEventListener('click', () => { state.video = !state.video; label(); });
label();

// pretend sign-up: nothing is sent anywhere
const form = document.getElementById('joinForm'), msg = document.getElementById('formMsg');
form.addEventListener('submit', e => {
  e.preventDefault();
  const ok = form.email.checkValidity();
  msg.textContent = ok ? "Saved you a seat. See you in January." : "That email doesn't look right.";
  if (ok) { form.reset(); state.seated = true; }
});
