// Malevolent Shrine — 🙏 Domain Expansion (伏魔御厨子), as an ink painting
//
// Press your hands together and hold. The screen flashes to bare paper, you
// are a black silhouette, and one stroke of a brush crosses it. Then the
// domain soaks in from your hands the way ink spreads through wet paper,
// and the painting is made in front of you: a red sun in one stroke,
// mountains in grey wash, and from the ground up the shrine (tiered roofs
// hung with fangs and tipped with horns, fanged maws for doors) on its
// mound of horned skulls, in a still sea that mirrors it, inside a cage of
// giant ribs. Its name is written down the side a character at a time, and
// last a red seal is stamped under it. You are drawn in ink too.
//
// The domain cuts, and never stops. Each cut is a brush stroke that splits
// the world along its length (the two halves slide apart, then heal) and
// flings ink. Every few seconds a storm of them dices the screen into a
// lattice, the picture snaps to a negative, and one great cleave ends it.
// Swing a hand, or tap, and you make the cut yourself. The same sign again
// draws the ink back into your hands.

import { canvas, cellHash, clamp01, ctx, defineEffect, demoPerson, dist, drawMaskSpace,
  filmGrain, flashStatus, frame, gagClock, hum, jpFont, latinFont, lerpPt, makeScratch,
  maskAvailable, maskCanvas, maskImageData, MIDDLE_MCP, openCount, palmCentre, playSound,
  rayToEdge, shakeScreen, sizeScratch, smoothstep, toScreen, trackedHands, unit, WRIST } from "../api.js";

// The sign: two open, upright hands with their palm centres within
// SHRINE_GAP palm lengths, held for SHRINE_HOLD_S. Pressed palms often reach
// the tracker as one hand, so once the two have been seen coming together a
// single hand in the same place keeps the sign for SHRINE_MERGE_S.
const SHRINE_GAP = 1.7;
const SHRINE_HOLD_S = 0.5;
const SHRINE_MERGE_S = 0.6;
const SHRINE_IMPACT_S = 0.15;    // the paper frame with the first stroke
const SHRINE_OPEN_S = 2.6, SHRINE_CLOSE_S = 1.2; // the ink soaking in, and drawn back
const SEAL_S = 3.3;              // when the seal is stamped on the finished painting
const SHRINE_CALM_S = 3;         // seconds in before the domain starts cutting
const SHRINE_STORM_S = 6.5;      // first storm; then one every SHRINE_CYCLE_S
const SHRINE_CYCLE_S = 8;
const STORM_CUTS = 27, STORM_GAP_S = 0.04;
const CUT_SPEED = 9;             // palm lengths / s: a hand swing that cuts
const CUT_LIFE_S = 1.1;
const FLECKS = 90;
const FRONT_Z = 0.82;            // ink flecks nearer than this pass in front of you
const INVERT_S = 0.085;          // how long the negative frame holds

const PAPER = "239,230,211", INK = "26,22,20";

const sScene = makeScratch(false);  // the domain, below full resolution
const sBack = makeScratch(false);   // painted once per size: the shrine on its mound, the far ribs
const sRibs = makeScratch(false);   // and the near ribs, which slide further as you move
const sTmp = makeScratch(false);    // working space while the layers are painted
const sMask = makeScratch(false);   // you: the mask at screen size, your cut-out, your outline
const sMe = makeScratch(false), sAura = makeScratch(false);
const sSil = makeScratch(false);    // you, as a black silhouette, for the first frame

const shrine = {
  phase: "idle", t: 0, cast: 99, x: 0, y: 0, hx: 0, hy: 0,
  signOn: false, since: 0, armed: true, lost: 0,
  near: -9, nx: 0, ny: 0, npalm: 1,           // the two hands, last seen close
  swing: new Map(),                           // per hand: where it was, for hand cuts
  cuts: [], flecks: [], rings: [], splats: [], stamped: false,
  nextCut: 0, stormAt: SHRINE_STORM_S, storm: -1, stormN: 0, flash: 0, invert: 0,
  par: 0,                                     // where you stand, -1 (left) .. 1 (right)
};

const rnd = (i, j) => cellHash(i + 1, j + 1);

// The scene's unit of size: the screen height on a wide screen. On a tall
// one (a phone held upright) it stays large enough that the shrine still
// fills the width.
const sceneUnit = (W, H) => Math.min(H, Math.max(W / 1.6, H * 0.62));

// --- The sign -----------------------------------------------------------------

const upright = (h) => openCount(h.w) >= 3 && h.pts[MIDDLE_MCP + 3].y < h.pts[WRIST].y;
const palmPx = (h) => dist(h.pts[WRIST], h.pts[MIDDLE_MCP]) || 1;

function updateShrine(res, t) {
  const now = t / 1000, s = shrine;
  const hands = trackedHands(res, t), up = hands.filter(upright);
  let sign = null;
  if (up.length >= 2) {
    const ca = palmCentre(up[0].pts), cb = palmCentre(up[1].pts);
    const palm = (palmPx(up[0]) + palmPx(up[1])) / 2, gap = dist(ca, cb) / palm;
    if (gap < SHRINE_GAP * 1.6) {
      const mid = lerpPt(ca, cb, 0.5);
      s.near = now; s.nx = mid.x; s.ny = mid.y; s.npalm = palm;
      if (gap < SHRINE_GAP) sign = mid;
    }
  } else if (up.length === 1 && now - s.near < SHRINE_MERGE_S) {
    const c = palmCentre(up[0].pts);
    if (dist(c, { x: s.nx, y: s.ny }) < SHRINE_GAP * s.npalm) {
      sign = c;
      s.near = now; s.nx = c.x; s.ny = c.y;
    }
  }
  shrineSign(sign, t);
  handCuts(hands, now, !!sign);
}

// The sign's centre this frame, or null. Held for SHRINE_HOLD_S it casts (or
// collapses); it has to be dropped before it can fire again.
function shrineSign(p, t) {
  const now = t / 1000, s = shrine;
  if (!p) {
    if (++s.lost > 5) { s.signOn = false; s.armed = true; }
    return;
  }
  s.lost = 0;
  if (!s.signOn) { s.signOn = true; s.since = now; }
  s.hx = p.x;
  s.hy = p.y;
  if (s.armed && now - s.since >= SHRINE_HOLD_S) {
    s.armed = false;
    toggleShrine(p.x, p.y);
  }
}

// While the domain stands, a hand swung fast enough cuts along its swing.
function handCuts(hands, now, signing) {
  const s = shrine, seen = new Set();
  for (const h of hands) {
    seen.add(h.key);
    const c = palmCentre(h.pts), prev = s.swing.get(h.key);
    const st = { x: c.x, y: c.y, t: now, last: prev ? prev.last : -9 };
    s.swing.set(h.key, st);
    if (!prev || signing || s.phase !== "open") continue;
    const dt = now - prev.t;
    if (dt <= 0 || dt > 0.2 || now - st.last < 0.25) continue;
    const vx = (c.x - prev.x) / dt, vy = (c.y - prev.y) / dt;
    if (Math.hypot(vx, vy) / palmPx(h) > CUT_SPEED) {
      st.last = now;
      addCut(c.x, c.y, Math.atan2(vy, vx), 1.4);
    }
  }
  for (const k of s.swing.keys()) if (!seen.has(k)) s.swing.delete(k);
}

function toggleShrine(x, y) {
  const s = shrine;
  s.x = x;
  s.y = y;
  s.t = 0;
  if (s.phase === "idle" || s.phase === "closing") {
    s.phase = "opening";
    s.cast = 0;
    s.cuts.length = 0;
    s.nextCut = 0;
    s.stormAt = SHRINE_STORM_S;
    s.storm = -1;
    s.flash = 0;
    s.invert = 0;
    s.stamped = false;
    s.splats.length = 0;
    seedFlecks();
    if (!maskAvailable()) flashStatus("Malevolent Shrine keeps you in front once the person mask loads", 2500);
    // The stroke, then the air pulled in as the ink spreads, then the gong.
    playSound("snikt", { pan: x, pitch: 0.7 });
    playSound("swell", { pan: x, delay: SHRINE_IMPACT_S, duration: SHRINE_OPEN_S });
    playSound("gong", { pan: x, delay: SHRINE_IMPACT_S + SHRINE_OPEN_S * 0.95, volume: 0.7, pitch: 0.8 });
    playSound("ryoiki-tenkai");
    playSound("fukuma-mizushi", { delay: 1.5 });
    shakeScreen(canvas.height * 0.02);
  } else {
    s.phase = "closing";
    playSound("swell", { pan: x, duration: SHRINE_CLOSE_S * 0.8, pitch: 1.4, volume: 0.7 });
    playSound("thud", { pan: x, delay: SHRINE_CLOSE_S * 0.8, pitch: 0.6 });
    shakeScreen(canvas.height * 0.01);
  }
  prepareBlot(x, y);
}

// --- Cuts ---------------------------------------------------------------------

// A cut through (x, y) along `ang`, from one edge of the screen to the other.
function addCut(x, y, ang, power = 1, quiet = false) {
  const s = shrine, W = canvas.width, H = canvas.height, u = unit();
  x = Math.min(W, Math.max(0, x));
  y = Math.min(H, Math.max(0, y));
  const dx = Math.cos(ang), dy = Math.sin(ang);
  const a = rayToEdge(x, y, -dx, -dy), b = rayToEdge(x, y, dx, dy);
  if (s.cuts.length >= 40) s.cuts.shift();
  const cut = { x0: x - dx * a, y0: y - dy * a, x1: x + dx * b, y1: y + dy * b, dx, dy,
                age: 0, life: CUT_LIFE_S * (0.8 + 0.4 * power), power,
                side: Math.random() < 0.5 ? 1 : -1, seed: Math.floor(Math.random() * 900) };
  s.cuts.push(cut);
  // Ink flung off the brush, to either side of the stroke.
  for (let i = 0; i < (quiet ? 3 : 9); i++) {
    const k = Math.random(), off = (Math.random() - 0.5) * (Math.random() + 0.3) * 90 * u * (0.5 + power);
    s.splats.push({ x: cut.x0 + (cut.x1 - cut.x0) * k - dy * off, y: cut.y0 + (cut.y1 - cut.y0) * k + dx * off,
                    r: u * (1 + 5 * Math.random() ** 3) * (0.6 + 0.5 * power), age: 0, life: 1.2 + Math.random() });
  }
  if (s.splats.length > 160) s.splats.splice(0, s.splats.length - 160);
  // Flecks near the line are thrown clear of it, to either side.
  const reach = 70 * u * (0.6 + power);
  for (const p of s.flecks) {
    const d = (p.x - cut.x0) * -dy + (p.y - cut.y0) * dx;
    if (Math.abs(d) > reach) continue;
    const k = (d < 0 ? -1 : 1) * (1 - Math.abs(d) / reach) * 420 * u * power;
    p.kx += -dy * k;
    p.ky += dx * k;
    p.vr += k * 0.01;
  }
  if (!quiet) {
    playSound("slash", { pan: x, volume: 0.5 + 0.2 * power, pitch: 1.25 - 0.15 * power });
    shakeScreen(H * 0.004 * power);
  }
  return cut;
}

// The storm ends on one great cleave across the whole screen.
function cleave() {
  const s = shrine, W = canvas.width, H = canvas.height;
  const cut = addCut(W * 0.5, H * (0.45 + Math.random() * 0.1), (Math.random() - 0.5) * 0.3, 3);
  s.flash = 1;
  s.invert = INVERT_S;
  shakeScreen(H * 0.035);
  playSound("snikt", { pan: W / 2, pitch: 0.55, volume: 1 });
  playSound("gong", { pan: W / 2, volume: 0.6, pitch: 0.7 });
  // What it cut, flung off it.
  for (let i = 0; i < 80; i++) {
    const k = Math.random(), side = i % 2 ? 1 : -1, sp = H * (0.15 + Math.random() * 0.6);
    const p = newFleck();
    p.x = cut.x0 + (cut.x1 - cut.x0) * k;
    p.y = cut.y0 + (cut.y1 - cut.y0) * k;
    p.kx = -cut.dy * side * sp + (Math.random() - 0.5) * sp * 0.6;
    p.ky = cut.dx * side * sp;
    p.life = 1.6 + Math.random() * 1.6;
    s.flecks.push(p);
  }
}

// What the domain does by itself once it stands: a cut now and then, and a
// storm of them every SHRINE_CYCLE_S.
function conduct(dt) {
  const s = shrine, W = canvas.width, H = canvas.height;
  if (s.phase !== "open" || s.cast < SHRINE_CALM_S) return;
  if (s.storm < 0) {
    s.nextCut -= dt;
    if (s.nextCut <= 0) {
      s.nextCut = 0.8 + Math.random() * 1.2;
      const steep = Math.random() < 0.3;
      const ang = (Math.random() < 0.5 ? 1 : -1) * (steep ? 1.1 + Math.random() * 0.4 : 0.2 + Math.random() * 0.6);
      addCut(W * (0.15 + 0.7 * Math.random()), H * (0.2 + 0.55 * Math.random()), ang, 1);
    }
    if (s.cast >= s.stormAt) {
      s.stormAt += SHRINE_CYCLE_S;
      s.storm = 0;
      s.stormN = 0;
      s.invert = INVERT_S;
    }
    return;
  }
  // The lattice: three families of near-parallel cuts (two diagonals and
  // one near upright), each marching across the screen, so it ends up diced.
  s.storm += dt;
  while (s.stormN < STORM_CUTS && s.storm >= s.stormN * STORM_GAP_S) {
    const n = s.stormN++, fam = n % 3, row = Math.floor(n / 3) / (STORM_CUTS / 3 - 1);
    const ang = fam === 2 ? 1.5 + (Math.random() - 0.5) * 0.2 : (fam ? 1 : -1) * (0.6 + (Math.random() - 0.5) * 0.12);
    const cut = addCut(W * (0.06 + 0.88 * row), H * (0.3 + 0.4 * Math.random()), ang, 0.5, true);
    cut.life = 1.7;
    if (n % 3 === 0) playSound("slash", { pan: cut.x0, volume: 0.35, pitch: 1 + n * 0.03 });
    shakeScreen(H * 0.006);
  }
  if (s.storm >= STORM_CUTS * STORM_GAP_S + 0.3) {
    s.storm = -1;
    s.nextCut = 1.6;
    cleave();
  }
}

function stepCuts(dt) {
  const list = shrine.cuts;
  let n = 0;
  for (const c of list) {
    c.age += dt;
    if (c.age < c.life) list[n++] = c;
  }
  list.length = n;
  const sp = shrine.splats;
  n = 0;
  for (const d of sp) {
    d.age += dt;
    if (d.age < d.life) sp[n++] = d;
  }
  sp.length = n;
}

// A stroke of a loaded brush: its body, then stray bristles alongside that
// start late and trail off.
function brush(x0, y0, x1, y1, w, a, seed) {
  ctx.fillStyle = `rgba(${INK},${a})`;
  lens(x0, y0, x1, y1, w);
  const l = Math.hypot(x1 - x0, y1 - y0) || 1, nx = -(y1 - y0) / l, ny = (x1 - x0) / l;
  ctx.fillStyle = `rgba(${INK},${a * 0.55})`;
  for (let i = 0; i < 5; i++) {
    const off = (rnd(i, seed) - 0.5) * w * 3.6, k0 = 0.15 + 0.5 * rnd(i, seed + 1);
    const k1 = Math.min(1, k0 + 0.3 + 0.5 * rnd(i, seed + 2));
    lens(x0 + (x1 - x0) * k0 + nx * off, y0 + (y1 - y0) * k0 + ny * off,
         x0 + (x1 - x0) * k1 + nx * off, y0 + (y1 - y0) * k1 + ny * off, w * 0.14);
  }
}

// The world slides apart along the freshest cuts, then heals: one half of the
// scene is redrawn shifted along the line.
function shearScene(W, H) {
  const cuts = shrine.cuts, L = W + H;
  for (let i = cuts.length - 1, n = 0; i >= 0 && n < 5; i--) {
    const c = cuts[i];
    const d = c.side * Math.min(2.5, c.power) * H * 0.03 * Math.exp(-c.age * 7);
    if (Math.abs(d) < 0.5) continue;
    n++;
    const nx = -c.dy * c.side * L, ny = c.dx * c.side * L;
    const ax = c.x0 - c.dx * L, ay = c.y0 - c.dy * L, bx = c.x1 + c.dx * L, by = c.y1 + c.dy * L;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.lineTo(bx + nx, by + ny);
    ctx.lineTo(ax + nx, ay + ny);
    ctx.closePath();
    ctx.clip();
    ctx.drawImage(sScene.c, c.dx * d, c.dy * d, W, H);
    ctx.restore();
  }
}

// A lens from (x0, y0) to (x1, y1), `hw` wide at its middle: the shape of a
// blade stroke, sharp at both ends.
function lens(x0, y0, x1, y1, hw) {
  const l = Math.hypot(x1 - x0, y1 - y0) || 1;
  const ox = -(y1 - y0) / l * hw * 2, oy = (x1 - x0) / l * hw * 2;
  const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.quadraticCurveTo(mx + ox, my + oy, x1, y1);
  ctx.quadraticCurveTo(mx - ox, my - oy, x0, y0);
  ctx.fill();
}

// Each cut: one stroke of the brush, drawn end to end in 70 ms, and the ink
// it flung, both fading as they dry.
function drawCuts(u) {
  ctx.save();
  for (const d of shrine.splats) {
    ctx.fillStyle = `rgba(${INK},${0.9 * (1 - smoothstep(0.5, 1, d.age / d.life))})`;
    ctx.beginPath();
    ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
    ctx.fill();
  }
  for (const c of shrine.cuts) {
    const head = clamp01(c.age / 0.07), fade = 1 - smoothstep(0.35, 1, c.age / c.life);
    brush(c.x0, c.y0, c.x0 + (c.x1 - c.x0) * head, c.y0 + (c.y1 - c.y0) * head,
          (1.6 + 2.6 * c.power) * u * 1.5, fade, c.seed);
  }
  ctx.restore();
}

// --- Flecks of ink ---------------------------------------------------------------

const FLECK = new Path2D();
FLECK.moveTo(0, -1);
FLECK.bezierCurveTo(0.75, -0.55, 0.6, 0.75, 0, 1);
FLECK.bezierCurveTo(-0.6, 0.75, -0.75, -0.55, 0, -1);

// What is left of whatever the domain has cut: flecks of ink, rising. `z`
// is depth: the near ones are bigger and faster.
function newFleck() {
  const u = unit(), z = Math.random();
  return { x: 0, y: 0, z, size: (2 + 7 * z * z) * u, vx: (Math.random() - 0.5) * 40 * u,
           vy: -(18 + 70 * z) * u, kx: 0, ky: 0, rot: Math.random() * 6.28,
           vr: (Math.random() - 0.5) * 4, ph: Math.random() * 6.28, tone: Math.random(),
           age: 0, life: 0 };
}

function seedFlecks() {
  const list = shrine.flecks;
  list.length = 0;
  for (let i = 0; i < FLECKS; i++) {
    const p = newFleck();
    p.x = Math.random() * canvas.width;
    p.y = Math.random() * canvas.height;
    list.push(p);
  }
}

function stepFlecks(dt, time) {
  const list = shrine.flecks, W = canvas.width, H = canvas.height, u = unit();
  const damp = Math.exp(-3 * dt);
  let n = 0;
  for (const p of list) {
    p.x += (p.vx + p.kx + Math.sin(time * 1.3 + p.ph) * 26 * u) * dt;
    p.y += (p.vy + p.ky + Math.cos(time * 0.9 + p.ph) * 12 * u) * dt;
    p.kx *= damp;
    p.ky *= damp;
    p.rot += p.vr * dt;
    if (p.life) {                       // flung off a cleave: fades, never wraps
      p.age += dt;
      if (p.age >= p.life) continue;
    } else if (p.y < -p.size * 2 || p.x < -W * 0.1 || p.x > W * 1.1 || p.y > H * 1.2) {
      p.x = Math.random() * W;          // back in at the bottom
      p.y = H + p.size * 2;
      p.kx = p.ky = 0;
    }
    list[n++] = p;
  }
  list.length = n;
}

// They tumble: each is squashed across its width by a slow cosine.
function drawFlecks(front, time) {
  ctx.save();
  ctx.fillStyle = `rgb(${INK})`;
  for (const p of shrine.flecks) {
    if ((p.z > FRONT_Z) !== front) continue;
    const face = Math.abs(Math.cos(time * 2.2 * (0.6 + p.tone) + p.ph));
    const c = Math.cos(p.rot), s = Math.sin(p.rot), sx = p.size * Math.max(0.2, face) * 0.7, sy = p.size;
    ctx.setTransform(c * sx, s * sx, -s * sy, c * sy, p.x, p.y);
    ctx.globalAlpha = 0.78 * (p.life ? 1 - smoothstep(0.5, 1, p.age / p.life) : 1);
    ctx.fill(FLECK);
  }
  ctx.restore();
}

// --- Bones --------------------------------------------------------------------

const cub = (a, b, c, d, u) => { const v = 1 - u; return v * v * v * a + 3 * v * v * u * b + 3 * v * u * u * c + u * u * u * d; };

// Bone, from deep in shadow (0) through the red of the light it stands in
// to pale where it is fully lit (1).
function bone(t) {
  const k = Math.max(0, Math.min(1, t)), a = Math.min(1, k * 2), b = Math.max(0, k * 2 - 1);
  return `rgb(${34 + 126 * a + 62 * b | 0},${7 + 63 * a + 136 * b | 0},${8 + 50 * a + 126 * b | 0})`;
}

// A horn, a tusk or a rib: the cubic P (x0, y0, ... x3, y3) as a path that
// is `w` to each side at its root and tapers to a point.
function taperPath(g, P, w, pow = 0.75) {
  const N = 22, L = [], R = [];
  for (let i = 0; i <= N; i++) {
    const u = i / N, a = Math.max(0, u - 0.02), b = Math.min(1, u + 0.02);
    const x = cub(P[0], P[2], P[4], P[6], u), y = cub(P[1], P[3], P[5], P[7], u);
    const tx = cub(P[0], P[2], P[4], P[6], b) - cub(P[0], P[2], P[4], P[6], a);
    const ty = cub(P[1], P[3], P[5], P[7], b) - cub(P[1], P[3], P[5], P[7], a);
    const l = Math.hypot(tx, ty) || 1, hw = w * Math.pow(1 - u, pow);
    L.push(x - ty / l * hw, y + tx / l * hw);
    R.push(x + ty / l * hw, y - tx / l * hw);
  }
  g.beginPath();
  g.moveTo(L[0], L[1]);
  for (let i = 2; i < L.length; i += 2) g.lineTo(L[i], L[i + 1]);
  for (let i = R.length - 2; i >= 0; i -= 2) g.lineTo(R[i], R[i + 1]);
  g.closePath();
  return [L, R];
}

// A horned ox skull, face on, `s` tall, lit to `tone` (0..1).
function drawSkull(g, x, y, s, rot, tone) {
  g.save();
  g.translate(x, y);
  g.rotate(rot);
  g.scale(s, s);
  g.fillStyle = bone(tone * 0.75);
  g.beginPath();
  for (const m of [-1, 1]) {
    g.moveTo(m * 0.3, -0.44);
    g.quadraticCurveTo(m * 0.86, -0.4, m * 1.0, -0.92);
    g.quadraticCurveTo(m * 0.74, -0.52, m * 0.36, -0.28);
    g.closePath();
  }
  g.fill();
  g.fillStyle = bone(tone);
  g.beginPath();
  g.moveTo(-0.34, -0.42);
  g.quadraticCurveTo(0, -0.58, 0.34, -0.42);
  g.lineTo(0.41, -0.2);
  g.quadraticCurveTo(0.3, 0.02, 0.17, 0.12);
  g.lineTo(0.13, 0.44);
  g.quadraticCurveTo(0, 0.55, -0.13, 0.44);
  g.lineTo(-0.17, 0.12);
  g.quadraticCurveTo(-0.3, 0.02, -0.41, -0.2);
  g.closePath();
  g.fill();
  g.lineWidth = 0.025;
  g.strokeStyle = "rgba(8,0,1,0.55)";
  g.stroke();
  // One side in shadow, so it reads as a solid thing.
  g.fillStyle = "rgba(20,2,3,0.3)";
  g.beginPath();
  g.moveTo(0, -0.5);
  g.lineTo(0.34, -0.42);
  g.lineTo(0.41, -0.2);
  g.quadraticCurveTo(0.3, 0.02, 0.17, 0.12);
  g.lineTo(0.13, 0.44);
  g.quadraticCurveTo(0.06, 0.52, 0, 0.52);
  g.closePath();
  g.fill();
  g.fillStyle = "#070102";
  for (const m of [-1, 1]) {
    g.beginPath();
    g.ellipse(m * 0.21, -0.17, 0.105, 0.075, m * 0.35, 0, Math.PI * 2);
    g.fill();
  }
  g.beginPath();
  g.moveTo(0, 0.1);
  g.lineTo(0.07, 0.3);
  g.quadraticCurveTo(0, 0.4, -0.07, 0.3);
  g.closePath();
  g.fill();
  g.restore();
}

// A rib rising out of the blood at (bx, by) and arching back over the
// shrine: dark where it stands in the water, bone where the light reaches.
function drawRib(g, bx, by, side, h, w, lit) {
  const P = [bx, by, bx + side * h * 0.42, by - h * 0.4, bx + side * h * 0.3, by - h * 0.98,
             bx - side * h * 0.36, by - h * 1.04];
  const grad = g.createLinearGradient(0, by, 0, by - h);
  grad.addColorStop(0, "#0d0203");
  grad.addColorStop(0.4, bone(lit * 0.45));
  grad.addColorStop(1, bone(lit));
  const [L, R] = taperPath(g, P, w, 0.6);
  g.fillStyle = grad;
  g.fill();
  g.strokeStyle = "rgba(10,0,1,0.6)";
  g.lineWidth = w * 0.14;
  g.stroke();
  // Growth rings across it.
  g.strokeStyle = "rgba(8,0,1,0.28)";
  g.lineWidth = Math.max(1, w * 0.07);
  g.beginPath();
  for (let i = 4; i < L.length - 8; i += 4) {
    g.moveTo(L[i], L[i + 1]);
    g.lineTo(R[i], R[i + 1]);
  }
  g.stroke();
  taperPath(g, P, w * 0.32, 0.6);
  g.fillStyle = `rgba(255,225,200,${0.2 * lit})`;
  g.fill();
}

// --- The shrine ---------------------------------------------------------------

// A fanged mouth, `hw` by `hh`, centred on (x, y). The throat is left dark
// here: it is lit every frame, so it can pulse.
function drawMaw(g, x, y, hw, hh, n) {
  const up = [x - hw, y, x - hw * 0.6, y - hh * 1.3, x + hw * 0.6, y - hh * 1.3, x + hw, y];
  const lo = [x - hw, y, x - hw * 0.6, y + hh * 1.15, x + hw * 0.6, y + hh * 1.15, x + hw, y];
  g.beginPath();
  g.moveTo(up[0], up[1]);
  g.bezierCurveTo(up[2], up[3], up[4], up[5], up[6], up[7]);
  g.bezierCurveTo(lo[4], lo[5], lo[2], lo[3], lo[0], lo[1]);
  g.closePath();
  g.fillStyle = "#120002";
  g.fill();
  g.lineWidth = hh * 0.12;
  g.strokeStyle = "#3d0a0d";
  g.stroke();
  g.fillStyle = "#e6dbc2";
  g.strokeStyle = "rgba(70,30,22,0.8)";
  g.lineWidth = hh * 0.025;
  for (const [P, dir, len] of [[up, 1, 0.62], [lo, -1, 0.5]]) {
    for (let i = 1; i <= n; i++) {
      const u = i / (n + 1), px = cub(P[0], P[2], P[4], P[6], u), py = cub(P[1], P[3], P[5], P[7], u);
      const fang = i === 2 || i === n - 1 ? 1.5 : 1;          // the canines
      const L = hh * len * fang * (0.55 + 0.45 * Math.sin(Math.PI * u)), tw = hw / (n + 1) * 0.78;
      g.beginPath();
      g.moveTo(px - tw, py);
      g.quadraticCurveTo(px - tw * 0.2, py + dir * L * 0.6, px, py + dir * L);
      g.quadraticCurveTo(px + tw * 0.2, py + dir * L * 0.6, px + tw, py);
      g.closePath();
      g.fill();
      g.stroke();
    }
  }
}

// One tier of roof: `e` is the eave line, `hw` its half width, `h` its
// height. The eave is hung with fangs and each tip carries a horn.
function drawRoof(g, e, hw, h) {
  g.beginPath();
  g.moveTo(-hw * 1.03, e - h * 0.68);
  g.quadraticCurveTo(-hw * 0.83, e + h * 0.05, -hw * 0.66, e);
  g.lineTo(hw * 0.66, e);
  g.quadraticCurveTo(hw * 0.83, e + h * 0.05, hw * 1.03, e - h * 0.68);
  g.quadraticCurveTo(hw * 0.75, e - h * 0.27, hw * 0.45, e - h);
  g.lineTo(-hw * 0.45, e - h);
  g.quadraticCurveTo(-hw * 0.75, e - h * 0.27, -hw * 1.03, e - h * 0.68);
  g.closePath();
  const rg = g.createLinearGradient(0, e - h, 0, e);
  rg.addColorStop(0, "#2a080b");
  rg.addColorStop(0.5, "#130406");
  rg.addColorStop(1, "#060102");
  g.fillStyle = rg;
  g.fill();
  // Rows of tile, fanning down from the ridge.
  g.save();
  g.clip();
  g.strokeStyle = "rgba(160,34,34,0.32)";
  g.lineWidth = 0.004;
  g.beginPath();
  for (let i = -14; i <= 14; i++) {
    const k = i / 14;
    g.moveTo(k * hw * 0.45, e - h);
    g.quadraticCurveTo(k * hw * 0.62, e - h * 0.4, k * hw * 1.05, e - h * 0.6 * k * k);
  }
  g.stroke();
  g.restore();
  g.fillStyle = "#4b1114";
  g.fillRect(-hw * 0.47, e - h - 0.012, hw * 0.94, 0.02);
  g.strokeStyle = "#7d1719";
  g.lineWidth = 0.012;
  g.lineCap = "round";
  g.beginPath();
  g.moveTo(-hw * 1.03, e - h * 0.68);
  g.quadraticCurveTo(-hw * 0.83, e + h * 0.05, -hw * 0.66, e);
  g.lineTo(hw * 0.66, e);
  g.quadraticCurveTo(hw * 0.83, e + h * 0.05, hw * 1.03, e - h * 0.68);
  g.stroke();
  g.fillStyle = "#c9b594";
  g.beginPath();
  const n = Math.round(hw * 60);
  for (let i = 0; i <= n; i++) {
    const x = -hw * 0.64 + hw * 1.28 * i / n, tw = hw * 0.64 / n * 0.8, L = i % 2 ? 0.02 : 0.032;
    g.moveTo(x - tw, e + 0.005);
    g.lineTo(x, e + 0.005 + L);
    g.lineTo(x + tw, e + 0.005);
  }
  g.fill();
  // A lantern under every fourth fang: small, but they give it its size.
  g.fillStyle = "#ffd28c";
  for (let i = 2; i < n; i += 4) {
    g.beginPath();
    g.arc(-hw * 0.64 + hw * 1.28 * i / n, e + 0.052, 0.0065, 0, Math.PI * 2);
    g.fill();
  }
  const hg = g.createLinearGradient(0, e - h * 0.5, 0, e - h * 1.75);
  hg.addColorStop(0, "#2b0d0c");
  hg.addColorStop(1, "#ecd7ae");
  g.fillStyle = hg;
  for (const m of [-1, 1]) {
    taperPath(g, [m * hw * 0.98, e - h * 0.55, m * hw * 1.16, e - h * 0.75, m * hw * 1.2, e - h * 1.3,
                  m * hw * 1.08, e - h * 1.75], 0.033 * hw);
    g.fill();
  }
}

// The shrine, standing on (cx, y0), `k` px to its unit (it is about 1.3
// units wide and 1 tall). Records where its mouths are, for their light.
function drawShrine(g, cx, y0, k, maws) {
  g.save();
  g.translate(cx, y0);
  g.scale(k, k);
  const wood = g.createLinearGradient(0, -0.7, 0, 0);
  wood.addColorStop(0, "#070103");
  wood.addColorStop(1, "#210809");
  // The plinth and its steps.
  g.fillStyle = "#12040a";
  g.beginPath();
  g.moveTo(-0.47, 0.004);
  g.lineTo(-0.43, -0.032);
  g.lineTo(0.43, -0.032);
  g.lineTo(0.47, 0.004);
  g.closePath();
  g.fill();
  // The hall, a wing on either side, and the pillars that carry the roof.
  g.fillStyle = wood;
  g.fillRect(-0.52, -0.17, 1.04, 0.14);
  g.fillRect(-0.34, -0.225, 0.68, 0.195);
  g.fillStyle = "#2e0c0e";
  for (const x of [-0.52, -0.345, -0.24, 0.215, 0.32, 0.495]) g.fillRect(x, -0.225, 0.025, 0.195);
  g.fillRect(-0.52, -0.05, 1.04, 0.012);
  // Slits of firelight between the pillars.
  g.fillStyle = "#ff8a45";
  for (const m of [-1, 1]) {
    for (let j = 0; j < 4; j++) g.fillRect(m * (0.262 + 0.017 * j) - 0.004, -0.2, 0.008, 0.032);
  }
  drawMaw(g, 0, -0.125, 0.185, 0.07, 9);
  for (const m of [-1, 1]) drawMaw(g, m * 0.43, -0.1, 0.075, 0.04, 5);
  maws.push([0, -0.125, 0.185], [-0.43, -0.1, 0.075], [0.43, -0.1, 0.075]);
  drawRoof(g, -0.225, 0.66, 0.15);
  // The upper storey, under a horned skull.
  g.fillStyle = wood;
  g.fillRect(-0.22, -0.485, 0.44, 0.115);
  g.fillStyle = "#2e0c0e";
  for (const x of [-0.22, 0.195]) g.fillRect(x, -0.485, 0.025, 0.115);
  g.fillStyle = "#ff8a45";
  for (const m of [-1, 1]) {
    for (let j = 0; j < 3; j++) g.fillRect(m * (0.105 + 0.028 * j) - 0.004, -0.465, 0.008, 0.055);
  }
  drawSkull(g, 0, -0.415, 0.085, 0, 0.72);
  drawRoof(g, -0.485, 0.42, 0.115);
  g.fillStyle = wood;
  g.fillRect(-0.11, -0.655, 0.22, 0.06);
  g.fillStyle = "#ff8a45";
  for (const x of [-0.05, 0, 0.05]) g.fillRect(x - 0.004, -0.645, 0.008, 0.032);
  drawRoof(g, -0.655, 0.24, 0.1);
  // The crest: a spike between two great horns.
  const crest = g.createLinearGradient(0, -0.75, 0, -1.02);
  crest.addColorStop(0, "#3a1410");
  crest.addColorStop(1, "#f3e2bc");
  g.fillStyle = crest;
  g.fillRect(-0.006, -0.87, 0.012, 0.12);
  for (const m of [-1, 1]) {
    taperPath(g, [m * 0.03, -0.75, m * 0.2, -0.76, m * 0.27, -0.9, m * 0.15, -1.02], 0.03);
    g.fill();
  }
  g.restore();
}

// The mound the shrine stands on: hundreds of horned skulls, small enough
// that the shrine above them is vast. Brighter where the door's light falls,
// and the stair up to it is left clear.
function drawMound(g, cx, hy, U) {
  for (let r = 7; r >= 0; r--) {
    const n = 40 - r * 3, half = U * (1.05 - 0.075 * r), y = hy - U * 0.0105 * r;
    for (let i = 0; i < n; i++) {
      const id = r * 60 + i, k = i / (n - 1) * 2 - 1, edge = Math.abs(k);
      const x = cx + k * half + (rnd(id, 61) - 0.5) * U * 0.03;
      if (Math.abs(x - cx) < U * 0.125) continue;
      const s = U * (0.02 + 0.014 * rnd(id, 62)) * (1 - 0.2 * edge) * (1.25 - 0.03 * r);
      const lit = Math.max(0, 1 - Math.abs(x - cx) / (U * 0.45));
      const tone = (0.2 + 0.35 * rnd(id, 63)) * (1 - 0.55 * edge) + 0.3 * lit;
      drawSkull(g, x, y - s * 0.2 + rnd(id, 65) * U * 0.008, s, (rnd(id, 64) - 0.5) * 1.3, tone);
    }
  }
}

// The stair from the water up to the door, a torch post on every third step.
function drawStairs(g, cx, y0, k, hy) {
  const top = y0 - 0.03 * k, bot = hy + 2, hwAt = (f) => k * (0.075 + 0.115 * f);
  g.fillStyle = "#0d0204";
  g.beginPath();
  g.moveTo(cx - hwAt(0), top);
  g.lineTo(cx + hwAt(0), top);
  g.lineTo(cx + hwAt(1), bot);
  g.lineTo(cx - hwAt(1), bot);
  g.closePath();
  g.fill();
  g.strokeStyle = "rgba(150,52,34,0.55)";
  g.lineWidth = Math.max(1, k * 0.002);
  g.beginPath();
  for (let i = 1; i < 16; i++) {
    const f = Math.pow(i / 16, 1.4), y = top + (bot - top) * f;
    g.moveTo(cx - hwAt(f), y);
    g.lineTo(cx + hwAt(f), y);
  }
  g.stroke();
  g.fillStyle = "#1c0709";
  for (let i = 0; i < 5; i++) {
    const f = (i + 0.5) / 5, y = top + (bot - top) * f, hw = hwAt(f) + k * 0.022, ph = k * (0.022 + 0.022 * f);
    for (const m of [-1, 1]) g.fillRect(cx + m * hw - k * 0.0025, y - ph, k * 0.005, ph);
  }
}

// Light from behind and above: everything painted so far gets a thin bright
// edge wherever it faces up. (The layer in gold, minus itself moved down.)
function addRim(s, dy, color, alpha) {
  const w = s.c.width, h = s.c.height, r = sizeScratch(sTmp, w, h);
  r.setTransform(1, 0, 0, 1, 0, 0);
  r.globalCompositeOperation = "copy";
  r.fillStyle = color;
  r.fillRect(0, 0, w, h);
  r.globalCompositeOperation = "destination-in";
  r.drawImage(s.c, 0, 0);
  r.globalCompositeOperation = "destination-out";
  r.drawImage(s.c, 0, dy);
  r.globalCompositeOperation = "source-over";
  s.g.save();
  s.g.globalCompositeOperation = "lighter";
  s.g.globalAlpha = alpha;
  s.g.drawImage(sTmp.c, 0, 0);
  s.g.restore();
}

// Everything that never moves is painted once per screen size, into two
// layers wider than the screen (so they can slide with the parallax): first
// in tone, lit from above, and then gone over in ink.
const sprite = { key: "", pad: 0, maws: [] };

function buildSprites(W, H, U, hy) {
  const pad = Math.ceil(U * 0.12), cx = W / 2 + pad, y0 = hy - U * 0.06, k = U * 0.62;
  sprite.key = `${W}x${H}`;
  sprite.pad = pad;
  let g = sizeScratch(sBack, W + pad * 2, H);
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, W + pad * 2, H);
  for (let i = 1; i >= 0; i--) {
    for (const side of [-1, 1]) {
      drawRib(g, cx + side * U * (0.5 + 0.17 * i), hy + 2, side, U * (0.5 - 0.1 * i), U * (0.02 - 0.004 * i), 0.2 - 0.07 * i);
    }
  }
  g.fillStyle = "#0a0203";
  g.beginPath();
  g.moveTo(cx - U * 0.95, hy + 2);
  g.bezierCurveTo(cx - U * 0.5, hy - U * 0.02, cx - U * 0.35, hy - U * 0.1, cx, hy - U * 0.1);
  g.bezierCurveTo(cx + U * 0.35, hy - U * 0.1, cx + U * 0.5, hy - U * 0.02, cx + U * 0.95, hy + 2);
  g.closePath();
  g.fill();
  const maws = [];
  drawShrine(g, cx, y0, k, maws);
  drawMound(g, cx, hy, U);
  drawStairs(g, cx, y0, k, hy);
  addRim(sBack, Math.max(1.5, U * 0.0035), "#ffd9a0", 0.8);
  // The mouths, relative to the middle of the screen, in layer pixels.
  sprite.maws = maws.map(([x, y, r]) => ({ x: x * k, y: y0 + y * k, r: r * k }));

  g = sizeScratch(sRibs, W + pad * 2, H);
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, W + pad * 2, H);
  for (const side of [-1, 1]) {
    drawRib(g, cx + side * U * 0.84, hy + U * 0.3, side, U * 0.92, U * 0.04, 0.2);
    drawRib(g, cx + side * U * 0.64, hy + U * 0.22, side, U * 0.78, U * 0.032, 0.26);
  }
  addRim(sRibs, Math.max(1.5, U * 0.004), "#ffcf90", 0.9);
  inkOver(sBack);
  inkOver(sRibs);
}

// A double beat every 1.7 s: the whole domain breathes with it.
function heartbeat(time) {
  const p = (time % 1.7) / 1.7;
  return Math.exp(-p * 9) + (p > 0.18 ? 0.6 * Math.exp(-(p - 0.18) * 12) : 0);
}

// How far left or right of centre you are, -1..1, from the person mask.
function personSide() {
  if (!maskAvailable()) return 0;
  const d = maskImageData.data, mw = maskCanvas.width, mh = maskCanvas.height;
  const step = Math.max(1, mw >> 6);
  let sx = 0, n = 0;
  for (let y = 0; y < mh; y += step) {
    for (let x = 0; x < mw; x += step) {
      if (d[(y * mw + x) * 4 + 3] > 128) { sx += x; n++; }
    }
  }
  if (!n) return 0;
  const x = toScreen({ x: (sx / n + 0.5) / mw, y: 0.5 }).x;
  return Math.max(-1, Math.min(1, (x / canvas.width - 0.5) * 2.5));
}

function stepAir(dt) {
  const s = shrine;
  s.par += (personSide() - s.par) * Math.min(1, dt * 3);
  // Rings spreading on the water, as if something were dripping into it.
  if (s.rings.length < 14 && Math.random() < dt * 5) {
    s.rings.push({ x: Math.random(), f: 0.06 + Math.random() * 0.94, age: 0 });
  }
  let n = 0;
  for (const r of s.rings) {
    r.age += dt;
    if (r.age < 1.8) s.rings[n++] = r;
  }
  s.rings.length = n;
}

// --- Ink ------------------------------------------------------------------------

// Goes over a finished layer in ink. Each pixel keeps its place and its
// alpha; its tone and its edges decide how much of the paper shows through
// the black, so every edge in the painting (a fang, a tile, an eye socket)
// becomes a pale line. (Runs once per screen size, not per frame.)
function inkOver(s) {
  const w = s.c.width, h = s.c.height, img = s.g.getImageData(0, 0, w, h), d = img.data;
  const v = new Float32Array(w * h);
  for (let i = 0, p = 0; i < v.length; i++, p += 4) {
    if (d[p + 3]) v[i] = 0.16 + 0.84 * Math.sqrt((0.3 * d[p] + 0.59 * d[p + 1] + 0.11 * d[p + 2]) / 255) * d[p + 3] / 255;
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x, p = i * 4;
      if (!d[p + 3]) continue;
      const xm = x ? i - 1 : i, xp = x < w - 1 ? i + 1 : i, ym = y ? i - w : i, yp = y < h - 1 ? i + w : i;
      const e = Math.min(1, (Math.abs(v[xp] - v[xm]) + Math.abs(v[yp] - v[ym])) * 3.2);
      const k = Math.min(1, e * 1.1) * 0.85 + Math.max(0, (v[i] - 0.16) / 0.84) * 0.12;
      d[p] = 26 + 213 * k;
      d[p + 1] = 22 + 208 * k;
      d[p + 2] = 20 + 191 * k;
      d[p + 3] *= 0.84 + 0.16 * cellHash(x >> 1, y);       // the brush running dry
    }
  }
  s.g.putImageData(img, 0, 0);
}

// The sea as a mirror: everything above the horizon again, upside down, in
// strips that the ripples push sideways, further the nearer they are.
function mirror(c, alpha) {
  const { g, W, H, U, hy, time } = c, depth = H - hy;
  for (let y = 0; y < depth; y += 2) {
    const f = y / depth, sy = hy - 2 - y * 1.12;
    if (sy < 0) break;
    const dx = (Math.sin(y * 0.31 + time * 2.1) * (0.6 + 6 * f) + Math.sin(y * 0.83 - time * 3.3) * 2 * f) * U / 540;
    g.globalAlpha = alpha * (1 - 0.6 * f);
    g.drawImage(sScene.c, 0, sy, W, 2, dx, hy + y, W, 2);
  }
  g.globalAlpha = 1;
}

// The far ridges, with a valley left where the shrine stands. `paint(top)`
// returns the fill for a ridge whose crest is at `top`.
function ridges(c, list, paint) {
  const { g, W, U, hy, cx } = c;
  for (const [hgt, f, ph, tone] of list) {
    g.fillStyle = paint(hy - U * hgt, tone);
    g.beginPath();
    g.moveTo(0, hy + 1);
    for (let i = 0; i <= 64; i++) {
      const x = (i / 64) * W, v = (x / U) * f + ph;
      const r = 0.5 + 0.3 * Math.sin(v * 3.1) + 0.2 * Math.sin(v * 7.3 + 1) + 0.12 * Math.abs(Math.sin(v * 13.7));
      g.lineTo(x, hy - U * hgt * r * (1 - 0.8 * Math.exp(-(((x - cx) / (U * 0.55)) ** 2))));
    }
    g.lineTo(W, hy + 1);
    g.closePath();
    g.fill();
  }
}

// One of the painted layers, as far as the brush has got: `rv` of the way
// up from `from`, with a soft wet edge where it is still being laid in.
function painted(s, rv, c, from) {
  if (rv >= 1) return s.c;
  const w = s.c.width, h = s.c.height, t = sizeScratch(sTmp, w, h);
  t.setTransform(1, 0, 0, 1, 0, 0);
  t.globalCompositeOperation = "copy";
  t.drawImage(s.c, 0, 0);
  t.globalCompositeOperation = "destination-in";
  const top = from - rv * (from + c.U * 0.14), edge = t.createLinearGradient(0, top, 0, top + c.U * 0.12);
  edge.addColorStop(0, "rgba(0,0,0,0)");
  edge.addColorStop(1, "rgba(0,0,0,1)");
  t.fillStyle = edge;
  t.fillRect(0, 0, w, h);
  t.globalCompositeOperation = "source-over";
  return sTmp.c;
}

// The painting is made in front of you: the sun in one stroke, the
// mountains in washes, the shrine and the ribs from the ground up, the
// inscription a character at a time, and last the seal.
function sceneInk(c) {
  const { g, W, H, U, hy, cx, time, lit, cast, beat, far, near } = c, depth = H - hy;
  const ax = cx + far, ay = hy - U * 0.43, R = U * 0.3;
  g.fillStyle = `rgb(${PAPER})`;
  g.fillRect(0, 0, W, H);
  // The sun, the only colour on the page, painted the way an ensō is: one
  // stroke round, then filled.
  const round = smoothstep(0.3, 1.0, cast) * lit, fill = smoothstep(0.8, 1.6, cast) * lit;
  if (round > 0.01) {
    const wash = g.createRadialGradient(ax, ay, R * 0.9, ax, ay, R * 2.1);
    wash.addColorStop(0, `rgba(196,44,32,${0.2 * fill})`);
    wash.addColorStop(1, "rgba(196,44,32,0)");
    g.fillStyle = wash;
    g.fillRect(ax - R * 2.1, ay - R * 2.1, R * 4.2, R * 4.2);
    g.strokeStyle = `rgba(188,36,26,${0.9 * lit})`;
    g.lineWidth = R * 0.14;
    g.lineCap = "round";
    g.beginPath();
    g.arc(ax, ay, R * 0.93, -Math.PI * 0.6, -Math.PI * 0.6 + Math.PI * 2 * round);
    g.stroke();
    if (fill > 0.01) {
      g.fillStyle = `rgba(188,36,26,${0.92 * fill})`;
      g.beginPath();
      g.arc(ax, ay, R, 0, Math.PI * 2);
      g.fill();
      const dry = g.createRadialGradient(ax - R * 0.35, ay - R * 0.35, 0, ax, ay, R);
      dry.addColorStop(0, `rgba(${PAPER},${0.26 * fill})`);
      dry.addColorStop(1, `rgba(${PAPER},0)`);
      g.fillStyle = dry;
      g.fill();
    }
  }
  // Mountains in wash: ink at each crest, thinning to nothing below it.
  ridges(c, [[0.36, 0.7, 0.4, 0.14], [0.25, 1.1, 2.2, 0.22], [0.15, 1.7, 4.1, 0.34]], (top, tone) => {
    const late = (tone - 0.14) * 4, a = tone * smoothstep(0.5 + late, 1.4 + late, cast);   // far ridge first
    const wash = g.createLinearGradient(0, top, 0, hy);
    wash.addColorStop(0, `rgba(${INK},${a})`);
    wash.addColorStop(1, `rgba(${INK},0)`);
    return wash;
  });
  // Mist: bands of bare paper drifting across them.
  for (let i = 0; i < 6; i++) {
    const L = U * (0.5 + 0.5 * rnd(i, 21)), span = W + L * 2;
    const x = ((rnd(i, 22) * span + time * U * (0.006 + 0.012 * rnd(i, 23))) % span) - L;
    g.save();
    g.translate(x, hy - U * (0.05 + 0.07 * i + 0.03 * rnd(i, 24)));
    g.scale(1, 0.07);
    const cg = g.createRadialGradient(0, 0, 0, 0, 0, L);
    cg.addColorStop(0, `rgba(${PAPER},0.9)`);
    cg.addColorStop(0.6, `rgba(${PAPER},0.5)`);
    cg.addColorStop(1, `rgba(${PAPER},0)`);
    g.fillStyle = cg;
    g.fillRect(-L, -L, L * 2, L * 2);
    g.restore();
  }
  // The shrine: once soft, where the ink bled into the paper, then sharp.
  const back = painted(sBack, smoothstep(0.8, 2.4, cast), c, hy);
  g.save();
  g.filter = `blur(${(U * 0.006).toFixed(1)}px)`;
  g.globalAlpha = 0.4;
  g.drawImage(back, far - sprite.pad, 0);
  g.restore();
  g.drawImage(back, far - sprite.pad, 0);
  // Its throats, in the sun's red.
  g.fillStyle = `rgba(188,36,26,${(0.6 + 0.3 * beat) * smoothstep(2, 2.6, cast)})`;
  for (const m of sprite.maws) {
    g.beginPath();
    g.ellipse(cx + far + m.x, m.y, m.r * 0.62, m.r * 0.15, 0, 0, Math.PI * 2);
    g.fill();
  }
  // The sea: a grey wash, the mirror in it, and long strokes of a dry brush.
  const sea = g.createLinearGradient(0, hy, 0, H);
  sea.addColorStop(0, `rgba(${INK},0.1)`);
  sea.addColorStop(1, `rgba(${INK},0.36)`);
  g.fillStyle = sea;
  g.fillRect(0, hy, W, depth);
  mirror(c, 0.45);
  g.strokeStyle = `rgb(${INK})`;
  g.lineCap = "round";
  for (let i = 0; i < 18; i++) {
    const f = rnd(i, 91), len = U * (0.1 + 0.5 * rnd(i, 92)) * (0.5 + f), span = W + len;
    const x = ((rnd(i, 93) * span + time * U * 0.012 * (1 + f)) % span) - len / 2, y = hy + depth * (0.06 + 0.92 * f);
    g.globalAlpha = 0.16 + 0.3 * rnd(i, 94);
    g.lineWidth = U * (0.0015 + 0.004 * f);
    g.beginPath();
    g.moveTo(x - len / 2, y);
    g.quadraticCurveTo(x, y + U * 0.004, x + len / 2, y);
    g.stroke();
  }
  g.globalAlpha = 1;
  g.lineWidth = Math.max(1, U * 0.0018);
  for (const r of shrine.rings) {
    const rx = U * (0.006 + 0.07 * r.age) * (0.25 + r.f);
    g.strokeStyle = `rgba(${INK},${0.4 * (1 - r.age / 1.8)})`;
    g.beginPath();
    g.ellipse(r.x * W, hy + depth * r.f, rx, rx * 0.2, 0, 0, Math.PI * 2);
    g.stroke();
  }
  g.drawImage(painted(sRibs, smoothstep(1.3, 2.7, cast), c, H), near - sprite.pad, 0);
  // Crows, crossing the sun.
  g.strokeStyle = `rgba(${INK},${smoothstep(2.2, 3.2, cast)})`;
  g.lineWidth = Math.max(1, U * 0.003);
  g.beginPath();
  for (let i = 0; i < 9; i++) {
    const span = W + U * 0.4, bs = U * (0.011 + 0.012 * rnd(i, 51));
    const x = ((rnd(i, 52) * U * 0.6 + time * U * 0.035) % span) - U * 0.2 + rnd(i, 55) * U * 0.1;
    const y = hy - U * (0.42 + 0.2 * rnd(i, 53)) + Math.sin(time * 0.6 + i) * U * 0.012;
    const flap = Math.sin(time * 7 + i * 2.1) * 0.7;
    g.moveTo(x - bs, y - bs * flap);
    g.quadraticCurveTo(x - bs * 0.5, y - bs * (0.3 + 0.5 * flap), x, y);
    g.quadraticCurveTo(x + bs * 0.5, y - bs * (0.3 + 0.5 * flap), x + bs, y - bs * flap);
  }
  g.stroke();
  // The inscription down the right-hand side, a character at a time, and
  // under it the painter's seal, stamped last.
  const col = W - U * 0.1, fs = U * 0.062;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.font = jpFont(fs);
  [..."伏魔御厨子"].forEach((ch, i) => {
    const a = smoothstep(1.9 + 0.24 * i, 2.25 + 0.24 * i, cast) * lit;
    if (a <= 0) return;
    g.fillStyle = `rgba(${INK},${a})`;
    g.fillText(ch, col, U * (0.085 + 0.074 * i) - (1 - a) * U * 0.012);
  });
  const st = cast - SEAL_S;
  if (st > 0 && lit > 0.01) {
    const sz = U * 0.056 * (1 + 0.6 * (1 - smoothstep(0, 0.1, st))), sy = U * 0.5 - sz * 0.95;
    g.globalAlpha = smoothstep(0, 0.05, st) * lit;
    g.fillStyle = "#b8281e";
    g.fillRect(col - sz / 2, sy, sz, sz * 1.9);
    g.fillStyle = `rgb(${PAPER})`;
    g.font = jpFont(sz * 0.72);
    g.fillText("宿", col, sy + sz * 0.52);
    g.fillText("儺", col, sy + sz * 1.4);
    g.globalAlpha = 1;
  }
  // The paper, darker toward its edges.
  const stain = g.createRadialGradient(cx, H * 0.5, Math.min(W, H) * 0.4, cx, H * 0.5, Math.hypot(W, H) * 0.62);
  stain.addColorStop(0, "rgba(120,92,56,0)");
  stain.addColorStop(1, "rgba(120,92,56,0.34)");
  g.fillStyle = stain;
  g.fillRect(0, 0, W, H);
}

// The domain, into its own layer.
function drawShrineScene(time, lit, cast) {
  const k = Math.min(1, Math.max(0.5, 1280 / canvas.width));
  const W = Math.max(2, Math.round(canvas.width * k)), H = Math.max(2, Math.round(canvas.height * k));
  const g = sizeScratch(sScene, W, H);
  const U = sceneUnit(W, H), hy = Math.round(H * 0.72);
  if (sprite.key !== `${W}x${H}`) buildSprites(W, H, U, hy);
  // You are the viewpoint: lean, and the near ribs slide across the shrine.
  const par = shrine.par;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalCompositeOperation = "source-over";
  g.globalAlpha = 1;
  g.filter = "none";
  sceneInk({ g, W, H, U, hy, cx: W / 2, time, lit, cast, beat: heartbeat(time),
             far: -par * U * 0.02, near: -par * U * 0.08 });
  g.globalAlpha = 1;
}

// You, in front of all of it, drawn in ink: greyscale with deeper blacks
// and paler lights, tinted by the paper, a dark line round your edge, and
// thinning out into the wash toward the bottom.
function drawInkPerson() {
  if (!maskAvailable()) return;
  const W = canvas.width, H = canvas.height, u = unit();
  const m = sizeScratch(sMask, W, H);
  m.setTransform(1, 0, 0, 1, 0, 0);
  m.clearRect(0, 0, W, H);
  drawMaskSpace(m, maskCanvas, 2 * u);

  const edge = sizeScratch(sAura, W, H);
  edge.globalCompositeOperation = "copy";
  edge.fillStyle = "#15110f";
  edge.fillRect(0, 0, W, H);
  edge.globalCompositeOperation = "destination-in";
  edge.filter = `blur(${(3 * u).toFixed(1)}px)`;
  edge.drawImage(sMask.c, 0, 0);
  edge.filter = "none";
  ctx.save();
  ctx.globalAlpha = 0.9;
  ctx.drawImage(sAura.c, 0, 0);
  ctx.drawImage(sAura.c, 0, 0);
  ctx.restore();

  const p = sizeScratch(sMe, W, H);
  p.globalCompositeOperation = "copy";
  p.drawImage(frame, 0, 0);
  p.globalCompositeOperation = "saturation";
  p.fillStyle = "#000";
  p.fillRect(0, 0, W, H);
  p.globalCompositeOperation = "overlay";        // over itself: deeper blacks, paler lights
  p.drawImage(sMe.c, 0, 0);
  p.globalCompositeOperation = "multiply";
  p.fillStyle = `rgb(${PAPER})`;
  p.fillRect(0, 0, W, H);
  p.globalCompositeOperation = "source-atop";
  const thin = p.createLinearGradient(0, 0, 0, H);
  thin.addColorStop(0.55, `rgba(${PAPER},0)`);
  thin.addColorStop(1, `rgba(${PAPER},0.55)`);
  p.fillStyle = thin;
  p.fillRect(0, 0, W, H);
  p.globalCompositeOperation = "destination-in";
  p.drawImage(sMask.c, 0, 0);
  ctx.drawImage(sMe.c, 0, 0);
}

// --- The ink blot ---------------------------------------------------------------

// The domain does not open as a circle. It soaks in, the way ink spreads
// through wet paper: out from your hands, running ahead along some
// fibres and lagging on others, with a dark wet edge. `T` is when the ink
// reaches each cell of a coarse grid (0 at your hands, 1 at the last
// corner); it is worked out once per cast, and each frame only compares it
// with how far the ink has got.
const BLOT_W = 320;
const sBlot = makeScratch(false), sBlotRim = makeScratch(false), sFeed = makeScratch(false);
const blot = { T: null, mask: null, rim: null };

// Smooth noise, 0..1, about one feature per unit.
function vnoise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const a = cellHash(xi, yi), b = cellHash(xi + 1, yi), c = cellHash(xi, yi + 1), d = cellHash(xi + 1, yi + 1);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

function prepareBlot(x, y) {
  const W = canvas.width, H = canvas.height, w = BLOT_W, h = Math.max(2, Math.round(w * H / W));
  const seed = Math.random() * 100, ox = x / W * w, oy = y / H * h;
  const far = Math.hypot(Math.max(ox, w - ox), Math.max(oy, h - oy));
  const T = new Float32Array(w * h);
  let lo = Infinity, hi = -Infinity;
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const dx = i - ox, dy = j - oy, d = Math.hypot(dx, dy) / far, ang = Math.atan2(dy, dx);
      const n = 0.5 * vnoise(i * 0.035 + seed, j * 0.035) + 0.3 * vnoise(i * 0.09 + seed, j * 0.09 + 7)
              + 0.2 * vnoise(i * 0.17, j * 0.17 + seed);
      const run = 0.5 + 0.5 * Math.sin(ang * 7 + seed) * Math.sin(ang * 3 + seed * 1.3);   // fingers
      const v = d * (0.75 + 0.25 * (1 - run)) + 0.22 * (n - 0.5) * Math.min(1, d * 4);
      T[j * w + i] = v;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  }
  for (let i = 0; i < T.length; i++) T[i] = (T[i] - lo) / (hi - lo);
  blot.T = T;
  blot.mask = sizeScratch(sBlot, w, h).createImageData(w, h);
  blot.rim = sizeScratch(sBlotRim, w, h).createImageData(w, h);
  const m = blot.mask.data, r = blot.rim.data;
  for (let p = 0; p < m.length; p += 4) {
    m[p] = m[p + 1] = m[p + 2] = 255;
    r[p] = 26; r[p + 1] = 22; r[p + 2] = 20;
  }
}

// Where the ink has reached at `q` (0: nowhere; a little past 1: everywhere),
// and its edge: a dark line where it is wettest, a grey bloom just ahead.
function paintBlot(q) {
  const { T, mask, rim } = blot, m = mask.data, r = rim.data;
  for (let i = 0, p = 3; i < T.length; i++, p += 4) {
    const d = q - T[i];
    m[p] = d <= 0 ? 0 : d >= 0.05 ? 255 : d * 5100;
    const e = (d - 0.012) / 0.022, e2 = (d + 0.02) / 0.05;
    r[p] = 255 * Math.max(0.85 * Math.exp(-e * e), 0.22 * Math.exp(-e2 * e2));
  }
  sBlot.g.putImageData(mask, 0, 0);
  sBlotRim.g.putImageData(rim, 0, 0);
}

// The camera, laid back over the domain wherever the ink has not reached
// yet, and then the wet edge. (Scaled up from the coarse grid, which is
// what feathers it.)
function drawBlotOver() {
  const W = canvas.width, H = canvas.height, f = sizeScratch(sFeed, W, H);
  f.globalCompositeOperation = "copy";
  f.drawImage(frame, 0, 0);
  const soft = `blur(${(W / BLOT_W * 0.9).toFixed(1)}px)`;
  f.globalCompositeOperation = "destination-out";
  f.imageSmoothingQuality = "high";
  f.filter = soft;
  f.drawImage(sBlot.c, 0, 0, W, H);
  f.filter = "none";
  ctx.drawImage(sFeed.c, 0, 0);
  ctx.save();
  ctx.imageSmoothingQuality = "high";
  ctx.filter = soft;
  ctx.drawImage(sBlotRim.c, 0, 0, W, H);
  ctx.restore();
}

// The first frames: bare paper, you as a black silhouette, and one stroke
// of the brush across it, flinging ink.
function drawImpact(k) {
  const s = shrine, W = canvas.width, H = canvas.height, u = unit();
  ctx.save();
  ctx.fillStyle = `rgba(${PAPER},0.97)`;
  ctx.fillRect(0, 0, W, H);
  if (maskAvailable()) {
    const m = sizeScratch(sSil, W, H);
    m.globalCompositeOperation = "copy";
    m.fillStyle = `rgb(${INK})`;
    m.fillRect(0, 0, W, H);
    m.globalCompositeOperation = "destination-in";
    drawMaskSpace(m, maskCanvas, 1.5 * u);
    m.globalCompositeOperation = "source-over";
    ctx.drawImage(sSil.c, 0, 0);
  }
  const dx = Math.cos(-0.42), dy = Math.sin(-0.42), head = clamp01(k * 2.2);
  const a = rayToEdge(s.x, s.y, -dx, -dy), b = rayToEdge(s.x, s.y, dx, dy) * head;
  const x0 = s.x - dx * a, y0 = s.y - dy * a, x1 = s.x + dx * b, y1 = s.y + dy * b;
  brush(x0, y0, x1, y1, 15 * u, 1, 7);
  ctx.fillStyle = `rgb(${INK})`;
  for (let i = 0; i < 30; i++) {
    const at = rnd(i, 3) * head, off = (rnd(i, 4) - 0.5) * rnd(i, 5) * H * 0.34;
    ctx.beginPath();
    ctx.arc(x0 + (x1 - x0) * at - dy * off, y0 + (y1 - y0) * at + dx * off, u * (1.5 + 13 * rnd(i, 6) ** 3), 0, Math.PI * 2);
    ctx.fill();
  }
  filmGrain(0, 0, W, H, 0.12);
  ctx.restore();
}

// --- Putting it together --------------------------------------------------------

// 領域展開, in ink at the top of the page while the domain soaks in. (Its
// own name is written into the painting.)
function drawShrineTitles(c) {
  const W = canvas.width, H = canvas.height, T = Math.min(H, W * 1.1);
  const a0 = smoothstep(0.15, 0.45, c) * (1 - smoothstep(1.5, 2.0, c));
  const a1 = smoothstep(0.25, 0.55, c) * (1 - smoothstep(1.5, 2.0, c));
  const card = (text, size, y, a, spacing, font) => {
    if (a <= 0) return;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = font(size);
    try { ctx.letterSpacing = `${spacing}px`; } catch (e) { /* older canvas */ }
    ctx.shadowColor = `rgba(${PAPER},0.95)`;       // a halo of bare paper round the ink
    ctx.shadowBlur = size * 0.4;
    ctx.fillStyle = "#1a1614";
    ctx.fillText(text, W / 2, y);
    ctx.shadowBlur = 0;
    ctx.fillText(text, W / 2, y);
    ctx.restore();
  };
  card("領域展開", T * 0.075, H * 0.085, a0, T * 0.02, jpFont);
  card("DOMAIN EXPANSION", T * 0.02, H * 0.085 + T * 0.063, a1, T * 0.012, latinFont);
}

function renderShrine(t) {
  const s = shrine, dt = gagClock(t), time = t / 1000;
  s.t += dt;
  s.cast += dt;
  const W = canvas.width, H = canvas.height, u = unit();
  let k = 0;                                           // how far open the domain is
  if (s.phase === "opening") {
    k = clamp01((s.t - SHRINE_IMPACT_S) / SHRINE_OPEN_S);
    if (k >= 1) s.phase = "open";
  } else if (s.phase === "open") {
    k = 1;
  } else if (s.phase === "closing") {
    k = 1 - clamp01(s.t / SHRINE_CLOSE_S);
    if (k <= 0) { s.phase = "idle"; s.cuts.length = 0; s.flecks.length = 0; s.splats.length = 0; }
  }
  // A low drone while the domain stands, and a rumble under each storm.
  hum("drone", s.phase === "idle" ? 0 : s.phase === "closing" ? 0.6 * k : clamp01(s.cast / 1.2), 0.62);
  if (s.storm >= 0) hum("rumble", clamp01(s.storm * 4));

  if (k > 0.001) {
    conduct(dt);
    stepCuts(dt);
    stepFlecks(dt, time);
    stepAir(dt);
    // The painting is laid in on its own clock, and fades as the domain closes.
    drawShrineScene(time, s.phase === "closing" ? k : 1, s.cast);
    ctx.save();
    ctx.drawImage(sScene.c, 0, 0, W, H);
    shearScene(W, H);
    drawFlecks(false, time);
    drawCuts(u);
    if (s.flash > 0.01 && s.invert <= 0) {
      ctx.fillStyle = `rgba(255,250,240,${0.55 * s.flash})`;
      ctx.fillRect(0, 0, W, H);
      s.flash *= Math.exp(-dt * 7);
    }
    drawInkPerson();
    drawFlecks(true, time);
    filmGrain(0, 0, W, H, 0.12);                 // the tooth of the paper, over you as well
    if (s.invert > 0) {
      // The impact frame: everything, you included, as a negative for a
      // few frames: white ink on black paper.
      s.invert -= dt;
      ctx.globalCompositeOperation = "saturation";
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, W, H);
      ctx.globalCompositeOperation = "difference";
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, W, H);
    }
    ctx.restore();
    if (s.phase !== "open") {
      // Soaking in fast and slowing as it thins; drawn back into your hands
      // when it closes.
      if (!blot.T) prepareBlot(s.x, s.y);
      paintBlot(1.16 * (s.phase === "opening" ? 1 - Math.pow(1 - k, 2) : k * k));
      drawBlotOver();
    } else if (!s.stamped && s.cast >= SEAL_S) {
      s.stamped = true;
      playSound("thud", { pan: W * 0.9, pitch: 1.5, volume: 0.6 });
      shakeScreen(H * 0.004);
    }
    if (s.phase !== "closing") drawShrineTitles(s.cast);
  }
  if (s.phase === "opening" && s.t < SHRINE_IMPACT_S) drawImpact(s.t / SHRINE_IMPACT_S);

  // While the sign is held, ink gathers between the palms: a pool of black,
  // drops of it drawn in from all round, and hairline strokes through it.
  if (s.signOn && s.armed) {
    const q = clamp01((time - s.since) / SHRINE_HOLD_S), rad = H * (0.015 + 0.05 * q);
    ctx.save();
    const g = ctx.createRadialGradient(s.hx, s.hy, 0, s.hx, s.hy, rad * 1.3);
    g.addColorStop(0, `rgba(${INK},${0.2 + 0.75 * q})`);
    g.addColorStop(0.5, `rgba(${INK},${0.4 * q})`);
    g.addColorStop(1, `rgba(${INK},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(s.hx - rad * 1.3, s.hy - rad * 1.3, rad * 2.6, rad * 2.6);
    ctx.fillStyle = `rgba(${INK},0.85)`;
    for (let i = 0; i < 9; i++) {
      const a = time * 3 + i * 0.7, d = H * 0.14 * (1 - q) * (0.4 + 0.6 * rnd(i, 5)) + rad * 0.4;
      ctx.beginPath();
      ctx.arc(s.hx + Math.cos(a) * d, s.hy + Math.sin(a) * d, u * (1.5 + 3 * rnd(i, 6)), 0, Math.PI * 2);
      ctx.fill();
    }
    for (let i = 0; i < 3; i++) {
      const a = Math.random() * Math.PI, l = H * (0.03 + 0.12 * q) * (0.5 + Math.random());
      lens(s.hx - Math.cos(a) * l, s.hy - Math.sin(a) * l, s.hx + Math.cos(a) * l, s.hy + Math.sin(a) * l, 1.2 * u);
    }
    ctx.restore();
  }
}

function resetShrine() {
  const s = shrine;
  s.phase = "idle";
  s.t = 0;
  s.cast = 99;
  s.signOn = false;
  s.armed = true;
  s.lost = 0;
  s.near = -9;
  s.storm = -1;
  s.flash = 0;
  s.invert = 0;
  s.stamped = false;
  s.par = 0;
  s.swing.clear();
  s.cuts.length = s.flecks.length = s.rings.length = s.splats.length = 0;
}

// `f`: expands from the middle of the screen, or collapses it.
function triggerShrine() {
  const s = shrine;
  toggleShrine(s.signOn ? s.hx : canvas.width * 0.5, s.signOn ? s.hy : canvas.height * 0.5);
}

// A tap or click, while the domain stands, cuts through that point.
function clickShrine(x, y) {
  if (shrine.phase !== "open") return false;
  addCut(x, y, (Math.random() < 0.5 ? 1 : -1) * (0.25 + Math.random() * 0.9), 1.2);
  return true;
}

// The silhouette with its hand raised at its chest. The domain stands for
// most of each 20 s cycle: the sign is held whenever it should be up and is
// not (or the other way round), so the demo is right whenever it starts.
function demoShrine(t) {
  const { hx, hy, m } = demoPerson(t, (x, m) => ({
    x: x + m * 0.02, y: frame.height * 0.62,
    fingers: [[-1.7, 0.1], [-1.6, 0.105], [-1.5, 0.1], [-1.4, 0.085]] }));
  const c = t % 20000, want = c > 800 && c < 18500;
  const up = shrine.phase === "opening" || shrine.phase === "open";
  shrineSign(want !== up ? { x: hx + m * 0.01, y: hy - m * 0.08 } : null, t);
}

export default defineEffect({
  id: "malevolent-shrine",
  name: "Malevolent Shrine",
  kind: "overlay",
  hint: "🙏 Press your hands together and hold — Domain Expansion. Swing a hand or tap to cut",
  needs: { mask: true },
  hands: updateShrine,
  demo: demoShrine,
  render: renderShrine,
  reset: resetShrine,
  trigger: triggerShrine,
  onClick: clickShrine,
  locksSwipe: () => shrine.phase !== "idle" || shrine.signOn,
});
