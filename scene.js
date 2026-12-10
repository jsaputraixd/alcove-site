// Alcove: the whole site is one 3D world (low-fidelity blockout).
// Each page section is a chapter placed further down -z; scrolling flies the camera
// from one to the next, through doorways where it can. Lighting/materials get baked later.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { chapters, state, pace } from './page.js';

const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const C = { paper: '#E0DFDD', night: '#0B0B0E', cream: '#EDE6DA', orange: '#E0532C', yellow: '#F1B53D', blue: '#3B70B5', sage: '#8DA67A', skin: '#F0B58E' };
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = x => (x = clamp(x), x * x * (3 - 2 * x));
const lerp = (a, b, t) => a + (b - a) * t;
const pop = x => (x = clamp(x), 1 - Math.pow(1 - x, 3) + Math.sin(x * Math.PI) * .12);
let narrow = innerWidth / innerHeight < .9;
const SNAP = /[?&]snap/.test(location.search); // testing: camera jumps straight to its mark

// ---------- renderer ----------
const canvas = document.getElementById('scene');
let renderer;
try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' }); }
catch (e) { document.documentElement.classList.add('no-gl'); throw e; }
renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); // sharp on phones (was 1.5x on 3x screens)
renderer.setSize(innerWidth, innerHeight, false);
renderer.toneMapping = THREE.NeutralToneMapping; // keeps brand colours true (AgX greyed them)
renderer.toneMappingExposure = 1;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color(C.paper);
scene.fog = new THREE.Fog(C.paper, 14, 40);
const camera = new THREE.PerspectiveCamera(34, innerWidth / innerHeight, .1, 260);

// ---------- helpers ----------
// fine grain so surfaces read as matte clay / plaster, not plastic
const GRAIN = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d'), d = g.createImageData(256, 256);
  for (let i = 0; i < d.data.length; i += 4) { const v = 128 + (Math.random() - .5) * 90; d.data[i] = d.data[i + 1] = d.data[i + 2] = v; d.data[i + 3] = 255; }
  g.putImageData(d, 0, 0); const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(4, 4); return t;
})();
const mat = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: .7, bumpMap: GRAIN, bumpScale: .35, ...o });
const rbox = (w, h, d, r = .08) => new RoundedBoxGeometry(w, h, d, 3, r);
const shadows = o => { o.traverse(m => { if (m.isMesh) m.castShadow = m.receiveShadow = true; }); return o; };
const canvasTex = (w, h, draw) => {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
};
const radial = stops => canvasTex(256, 256, (g, w, h) => {
  const gr = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
  stops.forEach(([p, c]) => gr.addColorStop(p, c)); g.fillStyle = gr; g.fillRect(0, 0, w, h);
});
const WARM = radial([[0, 'rgba(255,150,80,.8)'], [.4, 'rgba(255,170,90,.3)'], [1, 'rgba(255,170,90,0)']]);
const HALO = radial([[0, 'rgba(255,150,80,.75)'], [.3, 'rgba(255,170,90,.35)'], [.65, 'rgba(241,181,61,.08)'], [1, 'rgba(241,181,61,0)']]);
const sprite = (tex, w, h, pos, flat) => {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false }));
  if (flat) m.rotation.x = -Math.PI / 2; m.position.copy(pos); return m;
};
const doorTex = canvasTex(64, 256, (g, w, h) => {
  const gr = g.createLinearGradient(0, h, 0, 0);
  gr.addColorStop(0, '#FF7A3D'); gr.addColorStop(.45, '#FFB257'); gr.addColorStop(1, '#FFE3A6');
  g.fillStyle = gr; g.fillRect(0, 0, w, h);
});
const glow = (k = 1.5) => { const m = new THREE.MeshBasicMaterial({ map: doorTex, toneMapped: false }); m.color.setScalar(k); return m; };
const planarUV = geo => {
  geo.computeBoundingBox(); const p = geo.attributes.position, uv = geo.attributes.uv, b = geo.boundingBox;
  for (let i = 0; i < p.count; i++) uv.setXY(i, (p.getX(i) - b.min.x) / (b.max.x - b.min.x), (p.getY(i) - b.min.y) / (b.max.y - b.min.y));
  return geo;
};

// an arch standing on the floor (y = 0): r = door half-width, hs = straight part of the door, w = wall, d = depth
function arch({ r = 1.12, hs = 2.95, w = .63, d = .95, color = C.cream, door = glow(1.5) } = {}) {
  const R = r + w, s = new THREE.Shape();
  s.moveTo(-R, 0); s.lineTo(-R, hs); s.absarc(0, hs, R, Math.PI, 0, true); s.lineTo(R, 0);
  s.lineTo(r, 0); s.lineTo(r, hs); s.absarc(0, hs, r, 0, Math.PI, false); s.lineTo(-r, 0); s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: true, bevelThickness: .06, bevelSize: .05, bevelSegments: 3, curveSegments: 40 });
  geo.translate(0, 0, -d / 2);
  const ds = new THREE.Shape(); ds.moveTo(-r, 0); ds.lineTo(-r, hs); ds.absarc(0, hs, r, Math.PI, 0, true); ds.lineTo(r, 0); ds.closePath();
  const dgeo = planarUV(new THREE.ShapeGeometry(ds, 40));
  const g = new THREE.Group(), body = shadows(new THREE.Mesh(geo, mat(color)));
  const doorMesh = new THREE.Mesh(dgeo, typeof door === 'function' ? door(2 * r / (hs + r)) : door);
  g.add(body, doorMesh);
  return { g, body, door: doorMesh, geo, dgeo, doorMid: (hs + r) / 2 };
}

// video in a doorway, cover-cropped to the door's shape; poster until it plays
const vids = {}, screens = [], loader = new THREE.TextureLoader();
const screen = (name, ch) => aspect => {
  const v = vids[name] ||= Object.assign(document.createElement('video'), { src: `media/${name}.mp4`, muted: true, loop: true, playsInline: true, preload: 'auto' });
  const vt = new THREE.VideoTexture(v), pt = loader.load(`media/${name}.jpg`);
  for (const t of [vt, pt]) {
    t.colorSpace = THREE.SRGBColorSpace; const va = 16 / 9;
    if (aspect < va) { t.repeat.set(aspect / va, 1); t.offset.set((1 - aspect / va) / 2, 0); }
    else { t.repeat.set(1, va / aspect); t.offset.set(0, (1 - va / aspect) / 2); }
  }
  const m = new THREE.MeshBasicMaterial({ map: pt, toneMapped: false }); m.color.setScalar(.95);
  screens.push({ m, v, vt, pt, ch }); return m;
};

const GREY = new THREE.Color('#BDB8B0');
// soft "pebble" people: a capsule body with little arms, a round head, a hair cap (4 styles). Feet at y = 0.
const EYE = mat('#1b1b1e', { roughness: .25 }), BLUSH = new THREE.MeshBasicMaterial({ color: '#F08A6E', transparent: true, opacity: .45 });
function person({ hair, body, skin, style = 0 }) {
  const g = new THREE.Group(), tint = [];
  const m = c => { const x = mat(c, { roughness: .55 }); x.userData.c = new THREE.Color(c); tint.push(x); return x; };
  const bodyM = m(body), hairM = m(hair), skinM = m(skin);
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(.42, .5, 8, 24), bodyM); torso.scale.set(1, 1, .82); torso.position.y = .67;
  const armG = new THREE.CapsuleGeometry(.1, .32, 6, 12).translate(0, -.22, 0); // pivot at the shoulder, not mid-arm
  const arms = [-1, 1].map(s => { const a = new THREE.Mesh(armG, bodyM); a.position.set(s * .35, 1.1, .02); a.rotation.z = s * .26; return a; });
  const head = new THREE.Mesh(new THREE.SphereGeometry(.4, 32, 24), skinM); head.position.y = 1.56; head.scale.set(1, .96, .94);
  const cap = new THREE.Mesh(new THREE.SphereGeometry(.425, 32, 16, 0, Math.PI * 2, 0, Math.PI * (style === 3 ? .6 : .42)), hairM);
  cap.position.set(0, 1.58, -.02); cap.rotation.x = style === 3 ? -.75 : -.38;
  const extra = [];
  if (style === 1) { const b = new THREE.Mesh(new THREE.SphereGeometry(.17, 20, 16), hairM); b.position.set(0, 2.0, -.16); extra.push(b); }
  if (style === 2) { const f = new THREE.Mesh(new THREE.SphereGeometry(.2, 20, 16), hairM); f.scale.set(1.4, .55, .8); f.position.set(-.16, 1.85, .2); f.rotation.z = .35; extra.push(f); }
  const eyes = [-.14, .14].map(x => { const e = new THREE.Mesh(new THREE.CapsuleGeometry(.032, .05, 4, 8), EYE); e.position.set(x, 1.6, .37); return e; });
  const smile = new THREE.Mesh(new THREE.TorusGeometry(.085, .016, 8, 20, Math.PI), EYE); smile.rotation.z = Math.PI; smile.position.set(0, 1.47, .375);
  const cheeks = [-1, 1].map(s => { const c = new THREE.Mesh(new THREE.CircleGeometry(.055, 20), BLUSH); c.position.set(s * .22, 1.5, .335); c.rotation.y = s * .55; return c; });
  g.add(torso, ...arms, head, cap, ...extra, ...eyes, smile, ...cheeks);
  g.userData.lit = k => tint.forEach(t => t.color.lerpColors(GREY, t.userData.c, k));
  g.userData.arms = arms;
  return shadows(g);
}
const CAST = { // the regulars
  hair: ['#E07B2E', '#2B2522', '#8A5A3C', '#C9A15A', '#3A2A22'], body: [C.orange, C.blue, C.yellow, C.sage, '#C97B9E'],
  skin: [C.skin, '#C98E68', '#E8A87C', '#8D5A3B', '#F3C6A0'],
};
const regular = i => person({ hair: CAST.hair[i % 5], body: CAST.body[(i * 3) % 5], skin: CAST.skin[(i * 2) % 5], style: i % 4 });

// ---------- light ----------
const hemi = new THREE.HemisphereLight('#FFF7EC', '#CFC6B8', 1.1); scene.add(hemi);
const key = new THREE.DirectionalLight('#FFF1E2', 2.2);
key.castShadow = true; key.shadow.mapSize.setScalar(narrow ? 1024 : 2048); key.shadow.bias = -.0004; key.shadow.normalBias = .03;
Object.assign(key.shadow.camera, { left: -14, right: 14, top: 14, bottom: -14, near: 1, far: 70 });
scene.add(key, key.target);
const floor = new THREE.Mesh(new THREE.PlaneGeometry(1400, 1400).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ opacity: .16 }));
floor.position.z = -250; floor.receiveShadow = true; scene.add(floor);
const lamp = (color, power, dist, pos) => { const l = new THREE.PointLight(color, power, dist, 1.6); l.position.copy(pos); scene.add(l); return l; };

// ---------- chapters ----------
const S = {}, anchors = {}, hoverables = [];
let hover = null;

// 0 hero: one arch, warm light, dust in the doorway. Scroll pushes you through the door.
{
  const g = new THREE.Group(); scene.add(g);
  const a = arch(); g.add(a.g);
  const halo = sprite(HALO, 9, 9, V(0, 2.4, -1.3)); const pool = sprite(WARM, 5.5, 3.8, V(0, .02, 1.7), true);
  g.add(halo, pool);
  const light = lamp('#FF9A55', 7, 9, V(0, 1.6, 1.1));
  const n = 140, pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) pos.set([(Math.random() - .5) * 2.2, Math.random() * 4, Math.random() * 3 - .2], i * 3);
  const dg = new THREE.BufferGeometry(); dg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const dust = new THREE.Points(dg, new THREE.PointsMaterial({ color: '#FFC98A', size: .03, transparent: true, opacity: .9, depthWrite: false, toneMapped: false }));
  g.add(dust);
  // someone's already inside: they lean out from behind the arch once, and again whenever you hover it
  const peeker = regular(1); peeker.scale.setScalar(.8); g.add(peeker);
  let peek = 0, pulse = 0;
  a.body.userData.onClick = () => { pulse = 1; peek = Math.max(peek, .6); };
  hoverables.push(a.body);
  S.hero = {
    g, lift: 0, door: true,
    shot: t => { const e = smooth(t), x = narrow ? 0 : -2.9;
      return { p: V(lerp(x, 0, e), lerp(2.6, 1.9, e), lerp(narrow ? 12.5 : 12.5, .6, e)), l: V(lerp(x, 0, e), lerp(2.2, 1.9, e), lerp(0, -6, e)) }; },
    tick: (t, time) => {
      const flick = reduce || time > 1.3 || time < .5 ? 1 : (Math.sin(time * 47) > -.2 ? 1 : .3); // the bulb catching
      const k = (reduce ? 1 : smooth(time / 1.4)) * flick; // lights come on at load
      peek += (((hover === a.body || (time > 3.2 && time < 6)) && t < .2 ? 1 : 0) - peek) * (reduce ? 1 : .06);
      const pk = smooth(peek);
      peeker.position.set(lerp(1.2, 2.2, pk), 0, lerp(-.95, -.35, pk));
      peeker.rotation.set(0, lerp(-.2, -.75, pk), lerp(0, .22, pk));
      peeker.userData.arms[0].rotation.z = -.26 - (reduce ? 0 : pk * (1.9 + Math.sin(time * 9) * .35)); // a wave
      pulse *= .95;
      a.door.material.color.setScalar(1.5 * k + (reduce ? 0 : Math.sin(time * .9) * .05) + pulse * 1.2);
      light.intensity = 7 * k + pulse * 10; halo.material.opacity = pool.material.opacity = k;
      if (!reduce) { for (let i = 0; i < n; i++) { const y = pos[i * 3 + 1] + .003 * (1 + i % 3) * (1 + pulse * 12); pos[i * 3 + 1] = y > 4 ? 0 : y; } dg.attributes.position.needsUpdate = true; }
    },
  };
}

// 1 field: hundreds of small doorways far apart in the dark; their lights come on as you scroll
{
  const g = new THREE.Group(); scene.add(g);
  const m = arch({ r: .42, hs: .75, w: .2, d: .3 });
  const pts = [];
  const step = narrow ? 5.2 : 4.4; // fewer on phones
  for (let x = -72; x <= 72; x += step) for (let z = -12; z >= -160; z -= step) {
    const p = V(x + (Math.random() - .5) * 2.6, 0, z + (Math.random() - .5) * 2.6);
    if (Math.random() < .55 && (Math.abs(p.x) > 2.2 || p.z < -50)) pts.push(p); // keep a lane for the camera
  }
  const n = pts.length, black = new THREE.Color(0);
  const bodies = new THREE.InstancedMesh(m.geo, mat('#34343B'), n);
  const doors = new THREE.InstancedMesh(m.dgeo, new THREE.MeshBasicMaterial({ toneMapped: false }), n);
  const pools = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: WARM, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }), n);
  const o = new THREE.Object3D(), order = new Float32Array(n);
  pts.forEach((p, i) => {
    o.position.copy(p); o.rotation.set(0, (Math.random() - .5) * 1.1, 0); o.scale.setScalar(.85 + Math.random() * .35); o.updateMatrix();
    bodies.setMatrixAt(i, o.matrix); doors.setMatrixAt(i, o.matrix);
    o.translateZ(.7); o.position.y = .02; o.scale.set(1.8, 1, 1.8); o.updateMatrix(); pools.setMatrixAt(i, o.matrix);
    doors.setColorAt(i, black); pools.setColorAt(i, black);
    order[i] = Math.hypot(p.x, p.z + 12) / 165 + Math.random() * .12;
  });
  g.add(bodies, doors, pools);
  const lit = new THREE.Color('#FF9C52').multiplyScalar(2.4), poolC = new THREE.Color('#FF9C52').multiplyScalar(.55), off = new THREE.Color('#17120E'), c = new THREE.Color();
  const fp = new THREE.CatmullRomCurve3([V(0, 1.5, -4), V(0, 2.8, -16), V(0, 9, -30), V(0, 24, -42)]);
  const fl = new THREE.CatmullRomCurve3([V(0, 1.2, -40), V(0, 1, -50), V(0, 0, -65), V(0, 0, -88)]);
  // tap/click the ground: a ripple of doorways lights up from that spot ("knock knock")
  const born = new Float32Array(n).fill(-99), ground = new THREE.Plane(V(0, 1, 0), 0), hit = V();
  let last = -1, rippling = 0;
  S.field = {
    g, lift: 0,
    shot: t => ({ p: fp.getPoint(smooth(t)), l: fl.getPoint(smooth(t)) }),
    tap: (ray, time) => {
      if (!ray.ray.intersectPlane(ground, hit)) return;
      for (let i = 0; i < n; i++) { const d = Math.hypot(pts[i].x - hit.x, pts[i].z - hit.z); if (d < 16) born[i] = time + d * .06; }
      rippling = time + 6;
    },
    tick: (t, time) => {
      if (t === last && time > rippling) return; last = t;
      for (let i = 0; i < n; i++) {
        const age = time - born[i], ripple = age > 0 && age < 5 ? Math.sin(Math.PI * Math.min(1, age / 5)) * (age < .4 ? age / .4 : 1) : 0;
        const k = Math.max(clamp((t * 1.4 + .06 - order[i]) * 6), ripple);
        doors.setColorAt(i, c.lerpColors(off, lit, k)); pools.setColorAt(i, c.copy(poolC).multiplyScalar(k));
      }
      doors.instanceColor.needsUpdate = pools.instanceColor.needsUpdate = true;
    },
  };
}

// 2 film: a wide arch whose doorway plays the product film; the camera walks up to it, then through
{
  const g = new THREE.Group(); g.position.z = -175; scene.add(g);
  const a = arch({ r: 2.6, hs: 1.1, w: .55, d: 1, door: screen('focus', 'film') }); g.add(a.g);
  g.add(sprite(HALO, 14, 10, V(0, 2.2, -1.4)));
  lamp('#FFD6B0', 6, 10, V(0, 1.8, -173));
  S.film = { g, lift: 0, shot: t => { const e = smooth(t); return { p: V(0, lerp(2.6, 1.95, e), lerp(-149, -166.5, e)), l: V(0, 1.85, -175) }; } };
}

// 3 rooms: three doorways side by side, each playing its room; the camera dwells on each
{
  const g = new THREE.Group(); g.position.z = -230; scene.add(g);
  const X = [-6.4, 0, 6.4], clips = ['cat', 'studio', 'break'];
  X.forEach((x, i) => {
    const a = arch({ r: 1.5, hs: 1.2, w: .45, d: .8, door: screen(clips[i], 'rooms') }); a.g.position.x = x;
    g.add(a.g, sprite(WARM, 4, 2.6, V(x, .02, 1.2), true));
    anchors['room' + i] = V(x, -.2, -229.6);
  });
  lamp('#FFE2C4', 5, 16, V(0, 3, -227));
  const dwell = s => Math.min(2, Math.floor(s) + smooth((s % 1 - .2) / .6));
  S.rooms = {
    g, lift: 3.4, // leaving: up and over the doorways, never through a room or its frame
    shot: t => {
      const w = 1 - smooth(t / .22), x = -6.4 + 6.4 * dwell(clamp((t - .22) / .62) * 2), zw = narrow ? -209 : -211;
      const up = smooth((t - .86) / .14); // done: step back and rise, so the exit sails over the doorways
      return { p: V(lerp(lerp(x, 0, w), 0, up), lerp(lerp(2.0, 2.9, w), 5.8, up), lerp(lerp(-221.5, zw, w), -214, up)),
               l: V(lerp(lerp(x, 0, w), 0, up), lerp(1.5, 1.4, up), lerp(-230, -262, up)) };
    },
  };
}

// 4 results: ten testers; nine light up and hop as you scroll, then they huddle closer. Click one to make it hop.
{
  const g = new THREE.Group(); g.position.z = -280; scene.add(g);
  const OUT = 6; // the one who didn't come back stays unlit
  const ppl = Array.from({ length: 10 }, (_, i) => {
    const p = regular(i); p.scale.setScalar(.66);
    const x = (i - 4.5) * 1.15; g.add(p);
    const pool = sprite(WARM, 1.6, 1.6, V(x, .02, .2), true); pool.material.opacity = 0; g.add(pool);
    const o = { p, x, pool, at: i === OUT ? 9 : .04 + (i < OUT ? i : i - 1) * .045, kick: 0 };
    p.traverse(m => { if (m.isMesh) { m.userData.onClick = () => { o.kick = 1; }; hoverables.push(m); } });
    return o;
  });
  S.results = {
    g, lift: 1.6,
    shot: t => { const e = smooth(t), z = narrow ? -259 : -265.5; return { p: V(lerp(0, 2.2, e), lerp(2.8, 1.5, e), lerp(z, z - 6, e)), l: V(lerp(0, -.3, e), .9, -280) }; },
    tick: (t, time) => {
      const huddle = lerp(1, .64, smooth((t - .55) / .3));
      ppl.forEach((o, i) => {
        const k = clamp((t - o.at) / .07), x = o.x * huddle;
        o.kick *= .93;
        o.p.userData.lit(Math.max(k, o.kick > .05 ? .35 : 0));
        o.p.position.set(x, Math.sin(Math.PI * k) * .55 + Math.sin(Math.PI * (1 - o.kick)) * o.kick * .8 + (reduce ? 0 : Math.abs(Math.sin(time * 1.4 + i)) * .03), 0);
        o.p.rotation.y = Math.atan2(camera.position.x - x, camera.position.z - g.position.z) * .7;
        o.p.userData.arms.forEach((a, s) => { a.rotation.z = (s ? 1 : -1) * (.26 + Math.sin(Math.PI * k) * 1.2); }); // arms up on the hop
        o.pool.position.x = x; o.pool.material.opacity = k * .7;
      });
    },
  };
}

// 5 venn: three glowing rings drift together; where they meet a doorway opens, and the camera goes through it
{
  const g = new THREE.Group(); g.position.set(0, 3.2, -330); scene.add(g);
  const rings = [C.orange, C.yellow, C.blue].map((c, k) => {
    const r = new THREE.Group(), col = new THREE.Color(c);
    r.add(new THREE.Mesh(new THREE.TorusGeometry(2, .045, 12, 128), new THREE.MeshBasicMaterial({ color: col.clone().multiplyScalar(2.2), toneMapped: false })),
      new THREE.Mesh(new THREE.CircleGeometry(2, 72), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: .14, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide })));
    g.add(r); anchors['ring' + k] = V();
    const o = { r, a: Math.PI / 2 + k * Math.PI * 2 / 3, kick: 0 };
    r.children.forEach(m => { m.userData.onClick = () => { o.kick = 1; }; hoverables.push(m); });
    return o;
  });
  const mid = arch({ r: .7, hs: .6, w: .24, d: .4, door: glow(1.9) }); g.add(mid.g);
  S.venn = {
    g, lift: 0, door: true,
    shot: t => {
      const e = smooth(t / .65), d = smooth((t - .68) / .32), x0 = narrow ? 0 : -3.9, z0 = narrow ? -306 : -314, x = lerp(x0, 0, smooth((t - .5) / .3)); // line up on the door first, then dive
      return { p: V(x, lerp(3.2, 3.15, d), lerp(lerp(z0, z0 - 3, e), -329.45, d)), l: V(x, 3.15, -330 - 6 * d) };
    },
    tick: (t, time) => {
      const d = lerp(2.6, 1.15, smooth(t / .6));
      rings.forEach((o, k) => {
        o.kick *= .94;
        o.r.position.set(Math.cos(o.a) * d, Math.sin(o.a) * d, 0);
        o.r.scale.setScalar(1 + Math.sin(time * 18) * o.kick * .06);
        o.r.children[1].material.opacity = .14 + o.kick * .3;
        if (!reduce) o.r.rotation.y = Math.sin(time * .5 + k * 2) * .22 * (1 - smooth((t - .6) / .2));
        anchors['ring' + k].set(Math.cos(o.a) * (d + .9), Math.sin(o.a) * (d + .9) + .3, 0).add(g.position);
      });
      const s = Math.max(.001, pop((t - .45) / .25));
      mid.g.scale.setScalar(s); mid.g.position.y = -mid.doorMid * s;
      mid.door.material.color.setScalar(1.9 + smooth((t - .75) / .25) * 1.5); // brighter as you approach
    },
  };
}

// 6 price: the app is free; around the doorway, a slow carousel of the optional extras
{
  const g = new THREE.Group(); g.position.z = -380; scene.add(g);
  const a = arch({ r: 1.12, hs: 2.3, w: .55, d: .9 });
  g.add(a.g, sprite(HALO, 8, 8, V(0, 2.2, -1.3)), sprite(WARM, 5, 3.4, V(0, .02, 1.5), true));
  lamp('#FF9A55', 6, 8, V(0, 1.5, -378.9));
  const stand = () => new THREE.Mesh(new THREE.CylinderGeometry(.42, .46, .07, 40), mat(C.cream));
  const pom = c => new THREE.Mesh(new THREE.SphereGeometry(.09, 16, 12), mat(c));
  const items = [
    () => { const h = new THREE.Group(), c = new THREE.Mesh(new THREE.ConeGeometry(.26, .6, 40), mat(C.orange)), p = pom(C.yellow); c.position.y = .34; p.position.y = .66; h.add(c, p); return h; }, // party hat
    () => { const h = new THREE.Group(), b = new THREE.Mesh(new THREE.SphereGeometry(.3, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), mat(C.blue)), band = new THREE.Mesh(new THREE.TorusGeometry(.3, .06, 12, 40), mat('#2F5C99')), p = pom('#F4EFE6'); band.rotation.x = Math.PI / 2; b.position.y = band.position.y = .08; p.position.y = .42; h.add(b, band, p); return h; }, // beanie
    () => { const h = new THREE.Group(), pot = new THREE.Mesh(new THREE.CylinderGeometry(.2, .16, .3, 24), mat('#D9D2C6')); pot.position.y = .19; h.add(pot);
      for (let i = 0; i < 5; i++) { const l = new THREE.Mesh(new THREE.SphereGeometry(.13, 16, 12), mat(C.sage)); l.scale.set(.6, 1.5, .3); l.position.set(Math.cos(i * 1.26) * .1, .5, Math.sin(i * 1.26) * .1); l.rotation.set(Math.sin(i * 1.26) * .5, 0, -Math.cos(i * 1.26) * .5); h.add(l); } return h; }, // desk plant
    () => { const h = new THREE.Group(), base = new THREE.Mesh(new THREE.CylinderGeometry(.14, .16, .05, 24), mat('#2B2522')), stem = new THREE.Mesh(new THREE.CylinderGeometry(.02, .02, .45, 8), mat('#2B2522')), shade = new THREE.Mesh(new THREE.ConeGeometry(.18, .2, 32, 1, true), mat(C.yellow, { side: THREE.DoubleSide })), bulb = new THREE.Mesh(new THREE.SphereGeometry(.06, 12, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color('#FFD9A0').multiplyScalar(2), toneMapped: false }));
      base.position.y = .06; stem.position.y = .3; shade.position.y = .58; bulb.position.y = .5; h.add(base, stem, shade, bulb); return h; }, // lamp
    () => { const r = arch({ r: .2, hs: .22, w: .09, d: .16, color: '#DCE6F2', door: new THREE.MeshBasicMaterial({ color: new THREE.Color('#7FB2F0').multiplyScalar(1.6), toneMapped: false }) }); r.g.position.y = .04; return r.g; }, // a special room
  ];
  const ring = new THREE.Group(); ring.position.y = 1.35; g.add(ring);
  const slots = items.map((make, i) => {
    const s = new THREE.Group(), it = make(); it.position.y = .04; s.add(shadows(stand()), shadows(it)); ring.add(s);
    const o = { s, it, a: i / items.length * Math.PI * 2, kick: 0 };
    s.traverse(m => { if (m.isMesh) { m.userData.onClick = () => { o.kick = 1; }; hoverables.push(m); } });
    return o;
  });
  anchors.price0 = V(0, -.2, -379.5); anchors.price1 = V(narrow ? 0 : 3.6, narrow ? 5.6 : 2.9, -379);
  S.price = {
    g, lift: .4,
    shot: t => { const e = smooth(t), z = narrow ? -362 : -366; return { p: V(lerp(0, .3, e), lerp(3.4, 2.6, e), lerp(z, z - 2.5, e)), l: V(0, 1.7, -380) }; },
    tick: (t, time) => {
      const spin = (reduce ? 0 : time * .18) + t * 1.6, open = pop((t - .12) / .35);
      slots.forEach((o, i) => {
        const ang = o.a + spin;
        o.s.position.set(Math.cos(ang) * 3.1 * open, Math.sin(time * .9 + i) * (reduce ? 0 : .08), Math.sin(ang) * 3.1 * open);
        o.s.scale.setScalar(Math.max(.001, open)); o.s.rotation.y = -ang;
        o.kick *= .95; o.it.position.y = .04 + Math.sin(Math.PI * (1 - o.kick)) * o.kick * .9; o.it.rotation.y = (1 - o.kick) * Math.PI * 2 * (o.kick > .01);
      });
    },
  };
}

// 7 join: the arch again, a chair pulled up to it. Sign up and someone takes the seat.
{
  const g = new THREE.Group(); g.position.z = -430; scene.add(g);
  const a = arch(); g.add(a.g, sprite(HALO, 9, 9, V(0, 2.4, -1.3)), sprite(WARM, 5.5, 3.8, V(0, .02, 1.7), true));
  lamp('#FF9A55', 7, 9, V(0, 1.6, -428.9));
  const chair = new THREE.Group(), o = mat(C.orange), leg = mat('#B5532E');
  const seat = new THREE.Mesh(rbox(1.15, .2, 1.05), o); seat.position.y = .62;
  const cushion = new THREE.Mesh(rbox(1, .14, .92, .06), mat('#F4EFE6')); cushion.position.y = .78;
  const back = new THREE.Mesh(rbox(1.15, 1, .2), o); back.position.set(0, 1.15, -.44);
  chair.add(seat, cushion, back, ...[[-.48, -.42], [.48, -.42], [-.48, .42], [.48, .42]].map(([x, z]) => {
    const l = new THREE.Mesh(new THREE.CylinderGeometry(.05, .045, .56, 12), leg); l.position.set(x, .28, z); return l;
  }));
  chair.position.set(.15, 0, 1.25); chair.rotation.y = -.35; g.add(shadows(chair));
  const you = regular(2); you.position.set(0, .82, .05); chair.add(you); // waiting for you
  const table = shadows(new THREE.Mesh(rbox(.8, .75, .8, .1), mat(C.cream))); table.position.set(2.5, .375, .7); g.add(table);
  const plant = new THREE.Group(); // blockout stand-ins for the Poly Haven plant and lamp
  plant.add(new THREE.Mesh(new THREE.CylinderGeometry(.32, .26, .5, 20), mat('#D9D2C6')), new THREE.Mesh(new THREE.SphereGeometry(.55, 16, 12), mat(C.sage)));
  plant.children[0].position.y = .25; plant.children[1].position.y = 1.0; plant.position.set(-2.5, 0, .6); g.add(shadows(plant));
  const bits = Array.from({ length: 46 }, (_, i) => {
    const m = new THREE.Mesh(i % 3 ? new THREE.SphereGeometry(.06, 10, 8) : new THREE.TorusGeometry(.06, .025, 8, 16), mat([C.orange, C.yellow, C.blue, C.sage][i % 4]));
    m.visible = false; g.add(m); return { m, v: V() };
  });
  let sat = 0, wasSeated = false, burst = -1;
  S.join = {
    g, lift: 0,
    shot: t => { const e = smooth(t), x = narrow ? 0 : -3.1; return { p: V(x, lerp(2.9, 2.4, e), lerp(narrow ? -413 : -417, narrow ? -415 : -419.5, e)), l: V(x, 2.0, -430) }; },
    tick: (t, time) => {
      if (state.seated && !wasSeated && !reduce) { burst = time; bits.forEach(o => { o.m.position.set(.15, 1.6, 1.3); o.v.set((Math.random() - .5) * 4, 3 + Math.random() * 3, (Math.random() - .2) * 3); o.m.visible = true; }); }
      wasSeated = state.seated;
      if (burst >= 0) { const dt = 1 / 60; bits.forEach(o => { o.v.y -= 9 * dt; o.m.position.addScaledVector(o.v, dt); if (o.m.position.y < .06) { o.m.position.y = .06; o.v.multiplyScalar(.5); o.v.y *= -.4; } o.m.rotation.x += .2; }); if (time - burst > 6) { burst = -1; bits.forEach(o => { o.m.visible = false; }); } }
      sat += ((state.seated ? 1 : 0) - sat) * (reduce ? 1 : .07);
      you.scale.setScalar(Math.max(.001, pop(sat) * .62));
      you.userData.arms[1].rotation.z = .26 + (reduce ? 0 : smooth(sat) * (1.9 + Math.sin(time * 9) * .35));
      a.door.material.color.setScalar(1.5 + (reduce ? 0 : Math.sin(time * .9) * .05) + Math.sin(Math.PI * clamp(sat * 1.4)) * .8);
    },
  };
}

// ---------- post ----------
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
composer.addPass(new UnrealBloomPass(new THREE.Vector2(innerWidth / 2, innerHeight / 2), .5, .55, .92));
composer.addPass(new OutputPass());
// finish: a soft vignette and fine film grain, like a photo rather than a render
const finish = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, uTime: { value: 0 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform float uTime; varying vec2 vUv;
    void main(){ vec4 c = texture2D(tDiffuse, vUv);
      c.rgb *= 1. - .22 * smoothstep(.38, .9, distance(vUv, vec2(.5)));
      c.rgb += (fract(sin(dot(vUv * 1000. + fract(uTime) * 91., vec2(12.9898, 78.233))) * 43758.5453) - .5) * .028;
      gl_FragColor = c; }`,
});
composer.addPass(finish);
composer.setPixelRatio(Math.min(devicePixelRatio, 2));

// ---------- loop ----------
const order = chapters.map(c => S[c.id]);
const idx = id => chapters.findIndex(c => c.id === id);
const fogs = { hero: [14, 40], field: [6, 115], film: [10, 55], rooms: [14, 48], results: [12, 44], venn: [12, 55], price: [12, 42], join: [12, 42] };
// each chapter's sky (data-sky): brand colours; the near-black ones are lit as night
const bakedFloors = [];
const skies = chapters.map(c => { const col = new THREE.Color(c.el.dataset.sky || C.paper); return { c: col, night: col.getHSL({}).l < .15 ? 1 : 0 }; });
const ember = new THREE.Color('#F2A15F'), bg = new THREE.Color();
const tags = [...document.querySelectorAll('[data-anchor]')];
const fovFor = () => clamp(2 * Math.atan(.4877 / (innerWidth / innerHeight)) * 180 / Math.PI, 34, 72);
let baseFov = fovFor(), kick = 0, lastY = scrollY, first = true;
const camP = V(), camL = V(), P = V(), L = V(), pv = V();
const ptr = { x: 0, y: 0, sx: 0, sy: 0 }, ndc = new THREE.Vector2(-9, -9), ray = new THREE.Raycaster();
const clock = new THREE.Clock();
let mouse = false;
const aim = e => { ptr.x = e.clientX / innerWidth - .5; ptr.y = e.clientY / innerHeight - .5; ndc.set(ptr.x * 2, -ptr.y * 2); mouse = e.pointerType === 'mouse'; };
const shown = o => { for (; o; o = o.parent) if (!o.visible) return false; return true; };
const pick = () => { ray.setFromCamera(ndc, camera); const h = ray.intersectObjects(hoverables, false).find(x => shown(x.object)); return h ? h.object : null; };
addEventListener('pointermove', aim, { passive: true });
// taps and clicks on the world (ignore the copy, links and form)
canvas.ownerDocument.addEventListener('pointerdown', e => {
  if (e.target.closest('a,button,input,label,form,nav')) return;
  aim(e); const o = pick();
  if (o?.userData.onClick) o.userData.onClick(); else order[state.i].tap?.(ray, clock.getElapsedTime());
  navigator.vibrate?.(8);
});
// phones: tilt to look around
addEventListener('deviceorientation', e => {
  if (mouse || e.gamma == null) return;
  ptr.x = clamp(e.gamma / 35, -1, 1) * .5; ptr.y = clamp((e.beta - 50) / 35, -1, 1) * .35;
});
// desktop: the cursor carries a small warm lamp into the scene
const torch = lamp('#FFB070', 0, 6, V());

function frame() {
  requestAnimationFrame(frame);
  const dt = Math.min(clock.getDelta(), .1), time = clock.elapsedTime, { i, t, k } = state, A = order[i], B = order[i + 1];
  const e = lerp(k, smooth(k), .5), a = A.shot(t)  /* gentle ease: flights peak at 1.25x, not 1.5x */, b = B ? B.shot(0) : a;

  // camera: this chapter's shot, blended into the next one during the hand-off
  P.lerpVectors(a.p, b.p, e); P.y += Math.sin(Math.PI * e) * A.lift;
  L.lerpVectors(a.l, b.l, e); if (narrow) L.y += 1.3;
  const f = first || reduce || SNAP ? 1 : 1 - Math.exp(-dt * 2.8); first = false; // gentle follow, same feel at 60 or 120 Hz
  camP.lerp(P, f); camL.lerp(L, f);
  ptr.sx += (ptr.x - ptr.sx) * .05; ptr.sy += (ptr.y - ptr.sy) * .05;
  camera.position.set(camP.x + ptr.sx * .4, camP.y - ptr.sy * .25, camP.z);
  camera.lookAt(camL.x + ptr.sx * .15, camL.y - ptr.sy * .1, camL.z);
  kick += (clamp(Math.abs(scrollY - lastY) * .015, 0, 3) - kick) * .05; lastY = scrollY;
  camera.fov = baseFov + (reduce ? 0 : kick); camera.updateProjectionMatrix();

  // sky: light or dark per chapter; through the hero door it glows warm on the way
  const sA = skies[i], sB = skies[i + 1] || sA, dA = sA.night, dB = sB.night;
  if (A.door && k > 0) bg.copy(sA.c).lerp(ember, smooth(k / .3)).lerp(sB.c, smooth((k - .25) / .45)); // through a doorway: warm flash
  else bg.lerpColors(sA.c, sB.c, e);
  scene.background.copy(bg); scene.fog.color.copy(bg);
  const fa = fogs[chapters[i].id], fb = chapters[i + 1] ? fogs[chapters[i + 1].id] : fa;
  scene.fog.near = lerp(fa[0], fb[0], e); scene.fog.far = lerp(fa[1], fb[1], e);
  const dk = lerp(dA, dB, e);
  hemi.intensity = lerp(1.1, .2, dk); key.intensity = lerp(2.2, .4, dk); floor.material.opacity = .09 * (1 - dk); bakedFloors.forEach(f => f.material.color.copy(bg)); finish.uniforms.uTime.value = time;
  key.target.position.set(camL.x, 0, camL.z); key.position.set(camL.x - 6, 12, camL.z + 9);

  order.forEach((c, j) => { const near = j === i || (j === i + 1 && k > 0); c.g.visible = near; if (near) c.tick?.(j < i ? 1 : j > i ? 0 : t, time); });

  for (const s of screens) {
    const want = state.video && Math.abs(idx(s.ch) - (i + e)) < 1.05;
    if (want && s.v.paused) s.v.play().catch(() => {}); else if (!want && !s.v.paused) s.v.pause();
    s.m.map = !s.v.paused && s.v.readyState >= 2 ? s.vt : s.pt;
  }

  camera.updateMatrixWorld(); // this frame's camera, so labels (and hover) stay glued to the 3D
  hover = pick();
  document.body.style.cursor = hover?.userData.onClick ? 'pointer' : '';
  ray.setFromCamera(ndc, camera);
  torch.position.copy(ray.ray.at(Math.max(2, camera.position.distanceTo(camL) - 2.5), pv));
  torch.intensity += ((mouse && !reduce ? 4 : 0) - torch.intensity) * .08;

  for (const el of tags) {
    if (!el.classList.contains('on')) continue;
    pv.copy(anchors[el.dataset.anchor]).project(camera);
    el.style.transform = `translate(${(pv.x * .5 + .5) * innerWidth}px, ${(-pv.y * .5 + .5) * innerHeight}px) translate(-50%, 0)`;
  }
  composer.render();
}
frame();

// pacing: scroll length follows camera travel, so every swipe moves the camera about the same amount.
// Each chapter gets max(reading time, its travel); each flight gets its travel; inside a chapter the
// camera is re-timed by distance so no stretch rushes or crawls.
const READ = { hero: 1.3, field: 1.6, film: 1.2, rooms: 1.6, results: 1.5, venn: 1.6, price: 1.15, join: 1 }; // screens
const PACE = .045; // screens of scroll per metre of camera travel
function measurePace() {
  const len = (f, n = 120) => { const c = [0]; let a = f(0); for (let s = 1; s <= n; s++) { const b = f(s / n); c.push(c[s - 1] + a.p.distanceTo(b.p) + .35 * a.l.distanceTo(b.l)); a = b; } return c; };
  pace(chapters.map((ch, j) => {
    const A = order[j], B = order[j + 1], cum = len(A.shot), D = cum.at(-1), pin = Math.max(READ[ch.id] || 1.4, D * PACE);
    let F = 0; if (B) { const a = A.shot(1), b = B.shot(0), y = e => a.p.y + (b.p.y - a.p.y) * e + Math.sin(Math.PI * e) * A.lift;
      F = len(e => ({ p: a.p.clone().lerp(b.p, e).setY(y(e)), l: a.l.clone().lerp(b.l, e) })).at(-1); }
    const w = D > 0 ? clamp(D * PACE / pin) : 0, n = cum.length - 1, c = cum.map((v, s) => (1 - w) * s / n + w * (D ? v / D : s / n));
    const map = u => { let lo = 0, hi = n; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (c[m] < u) lo = m; else hi = m; } return (lo + (u - c[lo]) / Math.max(1e-6, c[hi] - c[lo])) / n; };
    return { pin, hand: B ? clamp(F * PACE, .9, 4.6) : 1, map: u => clamp(map(u)) };
  }));
}
measurePace();

addEventListener('resize', () => {
  narrow = innerWidth / innerHeight < .9; baseFov = fovFor();
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight, false); composer.setSize(innerWidth, innerHeight);
  measurePace();
});

// baked light (blender-web/bake_lightmaps.py): every surface gets its chapter's Cycles light-map atlas
// (bounce, soft shadow, colour bleed), multiplied into its colour so live tints still work;
// each scene also stands on a baked floor (contact shadows + warm door spill) tinted to the sky.
if (!new URLSearchParams(location.search).has('bake')) Promise.all([fetch('sets/lm.json').then(r => r.json()), fetch('sets/lm.bin').then(r => r.arrayBuffer())]).then(([j, buf]) => {
  const uvs = new Uint16Array(buf), tex = {}, MIX = .92;
  const load = name => { const t = loader.load(`sets/lm/${name}.jpg`); t.channel = 1; t.anisotropy = 4; return t; };
  const decodeIn = (m, src) => { m.onBeforeCompile = sh => { sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\n' + src); }; m.customProgramCacheKey = () => 'lm'; m.needsUpdate = true; };
  let i = -1;
  scene.traverse(m => {
    if (!m.isMesh) return; i++;
    const e = j.meshes[i]; if (!e || !m.material.isMeshStandardMaterial) return;
    const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
    if (g.attributes.position.count !== e[1]) return;
    const a = new Float32Array(e[1] * 2); for (let k = 0; k < a.length; k++) a[k] = uvs[e[0] / 2 + k] / 65535;
    g.setAttribute('uv1', new THREE.BufferAttribute(a, 2)); m.geometry = g;
    const t = tex[e[2]] ||= load(e[2]);
    if (m.material.lightMap && m.material.lightMap !== t) m.material = m.material.clone();
    m.material.lightMap = t; m.material.lightMapIntensity = 0;
    decodeIn(m.material, `vec3 lmT = texture2D(lightMap, vLightMapUv).rgb; diffuseColor.rgb *= mix(vec3(1.), lmT * lmT * 2., ${MIX});`);
  });
  for (const [ch, c] of Object.entries(j.chapters)) {
    if (!c.floor) continue;
    const t = loader.load(`sets/lm/${ch}_floor.jpg`); t.anisotropy = 8;
    const f = new THREE.Mesh(new THREE.PlaneGeometry(c.floor.w, c.floor.d).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: t }));
    decodeIn(f.material, 'vec4 lmF = texture2D(map, vMapUv); vec2 eF = smoothstep(0., .22, vMapUv) * smoothstep(1., .78, vMapUv); diffuseColor.rgb = diffuse * mix(vec3(1.), lmF.rgb * lmF.rgb * 2., eF.x * eF.y);'); // edges fade into the sky
    f.position.set(c.floor.x, -.01, c.floor.z); f.renderOrder = -1; scene.add(f); bakedFloors.push(f);
  }
}).catch(() => {});

// bake tooling: ?bake exposes the world so the Blender exporter can read it
if (/[?&](bake|debug)/.test(location.search)) window.__bake = { scene, S, chapters, THREE, state, order };
