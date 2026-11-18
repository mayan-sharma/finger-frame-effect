// Water Breathing — 水の呼吸
//
// Your index finger is the blade, and the air in front of the camera is a
// fluid. Sweep the blade and it drags water through that fluid: a real
// simulation, so the stream curls, sheds eddies, sags and breaks up by itself.
// Keep the blade turning and the flow grows with every full circle (壱, 弐,
// 参). On the third it becomes the Tenth Form, Constant Flux: a dragon, which
// here is a living current with an eye, that rides your hand. Shove your hand
// at the camera and it leaves you, coils round your body (behind you, through
// the person mask), climbs over your head and comes down on the lens: white
// water fills the room, and drains away.
//
// How it is drawn: a 2D fluid solver runs on the GPU in this effect's own
// WebGL2 canvas (velocity and "how much water" on a coarse grid; Stam's stable
// fluids, as in Pavel Dobryakov's WebGL-Fluid-Simulation). The effect only
// ever pushes on it: each emitter adds velocity and water along the path it
// just moved. A last pass shades the water over the camera frame: it bends the
// frame by the water's slope, tints it by depth, and adds the light caught
// inside, the highlights, foam and a glow.

import { canvas, clamp, clamp01, ctx, defineEffect, demoPerson, dist, fingerUp, fit,
  flashStatus, frame, gagClock, hum, INDEX_MCP, INDEX_TIP, jpFont, KAME_PUSH, latinFont,
  maskAvailable, maskCanvas, maskImageData, MIDDLE_MCP, playSound, shakeScreen, smoothstep,
  spill, titleCardAt, trackedHands, WRIST } from "../api.js";

const TAU = Math.PI * 2;

// The blade.
const FLOW_MIN = 1.5;            // palm lengths / s: slower than this is at rest
const FLOW_REST_S = 0.9;         // at rest this long and the turns drain away
const TURN_JUMP = 1.3;           // rad between tracker frames: more is a reversal, not a turn
const TURNS_DRAGON = 3;          // full circles before the Tenth Form

// The fluid.
const SIM_H = 176;               // grid rows for velocity and pressure
const DYE_H = 560;               // grid rows for the water itself
const GL_MAX = 1280;             // px: the shaded water's longest side (the water grid is no finer)
const SLOW_MS = 24;              // frames averaging slower than this: shade at a lower resolution
const PRESSURE_ITERS = 18;
const CURL = 26;                 // how hard small eddies are kept spinning
const GRAVITY = 0.4;             // screen heights / s² that a full depth of water falls at
const DRAGON_FADE = 1.7;          // per second: what strays from the dragon goes fast, so it stays a shape
const WATER_FADE = 1.5;          // per second: a splash thins out
const FOAM_FADE = 2.6;           // per second: foam goes sooner
const VEL_FADE = 0.45;           // per second: the air comes to rest
const MAX_SPLATS = 96;

// The dragon.
const NODE_GAP = 0.011;          // of screen height, between points along its body
const DRAGON_W = 0.043;          // of screen height: the reach of its neck
const DRAGON_LEN = 2.1;          // screen heights of body
const BODY_STEP = 9;             // body points between emitters
const DRAGON_LOST_S = 1.4;       // blade put away this long: it comes apart
const COIL_S = 2.3, COIL_TURNS = 1.75;
const DIVE_S = 1.15;
const DIVE_OUT = 0.38;           // of the dive: swinging out wide before it turns on the lens
const CRASH_S = 4.2;             // white water, the room under, the flood draining
const DEMO_LOOP = 17000;

const GLOW = "rgba(40,120,255,0.95)";
const KANJI = ["壱", "弐", "参"];

// Sizes hang off the screen's height, but no wider than a phone held upright allows.
const span = () => Math.min(canvas.height, canvas.width * 0.9);

const wb = {
  // The blade, from the tracker.
  on: false, lost: 0, tx: 0, ty: 0, palm: 60, hasPrev: false, px: 0, py: 0, pt: 0,
  vx: 0, vy: 0, speed: 0, heading: 0, hasHeading: false, turn: 0, movedAt: 0, offAt: 0, sizes: [],
  // The emitter, which chases the blade every frame (or flies the dragon's path).
  hasHead: false, hx: 0, hy: 0, phx: 0, phy: 0, hvx: 0, hvy: 0, hang: 0, ex: 0, ey: 0, swirl: 0,
  spine: [], ticks: [],
  power: 0, stage: 0, veil: 0, cool: 0, whooshAt: 0, wetAt: -99,
  dragon: null, crash: null, title: 99, name: 99,
};

// --- The blade ---------------------------------------------------------------

function updateWater(res, t) {
  let tip = null, palm = 0;
  for (const h of trackedHands(res, t)) {
    if (!fingerUp(h.w, INDEX_MCP, wb.on)) continue;
    const p = h.pts, a = p[INDEX_MCP], b = p[INDEX_TIP], l = dist(a, b) || 1;
    palm = dist(p[WRIST], p[MIDDLE_MCP]) || 1;
    // The water leaves the blade a little past the fingertip.
    tip = { x: b.x + (b.x - a.x) / l * palm * 0.3, y: b.y + (b.y - a.y) / l * palm * 0.3 };
    break;
  }
  trackBlade(tip, palm, t);
}

// The blade's tip this tracker frame ({x, y} in canvas px, or null) and the
// palm's length on screen. Counts the turns, and watches for the shove.
function trackBlade(tip, palm, t) {
  const now = t / 1000;
  if (!tip) {
    if (++wb.lost > 8 && wb.on) {
      wb.on = false;
      wb.hasPrev = wb.hasHeading = false;
      wb.speed = 0;
      wb.offAt = now;
    }
    return;
  }
  wb.lost = 0;
  if (!wb.on) { wb.on = true; wb.hasPrev = false; wb.sizes.length = 0; }
  wb.tx = tip.x;
  wb.ty = tip.y;
  wb.palm = palm;
  if (wb.hasPrev && now > wb.pt) {
    const dt = now - wb.pt;
    wb.vx += ((tip.x - wb.px) / dt - wb.vx) * 0.5;
    wb.vy += ((tip.y - wb.py) / dt - wb.vy) * 0.5;
    wb.speed = Math.hypot(wb.vx, wb.vy) / palm;
    if (wb.speed > FLOW_MIN) {
      // Turns are the heading's own rotation, summed with its sign: circles
      // one way add up, a wave back and forth cancels itself out.
      const hd = Math.atan2(wb.vy, wb.vx);
      if (wb.hasHeading) {
        const d = Math.atan2(Math.sin(hd - wb.heading), Math.cos(hd - wb.heading));
        if (Math.abs(d) < TURN_JUMP) wb.turn += d;
      }
      wb.heading = hd;
      wb.hasHeading = true;
      wb.movedAt = now;
    } else {
      wb.hasHeading = false;
    }
    // The same shove test as Kamehameha: the hand growing fast on screen.
    const sz = wb.sizes;
    sz.push({ t: now, palm });
    while (sz.length && now - sz[0].t > 0.25) sz.shift();
    const d = wb.dragon;
    if (d && d.phase === "ride" && d.age > 1.2 && sz.length >= 3) {
      const span0 = now - sz[0].t;
      if (span0 > 0.06 && (palm / sz[0].palm - 1) / span0 > KAME_PUSH) unleash();
    }
  } else {
    wb.vx = wb.vy = 0;
  }
  wb.px = tip.x;
  wb.py = tip.y;
  wb.pt = now;
  wb.hasPrev = true;
}

// --- The emitter ---------------------------------------------------------------

// Where the emitter is going this frame, or false when it has nowhere to be.
// At rest it circles the fingertip, so there is always an eddy turning there.
function headGoal(dt, out) {
  const d = wb.dragon;
  if (d && d.phase === "coil") return coilPoint(d, out);
  if (d && d.phase === "dive") return divePoint(d, out);
  if (d && d.phase === "fade") return false;
  if (!wb.on && !d) return false;
  const calm = 1 - smoothstep(FLOW_MIN * 0.5, FLOW_MIN * 2, wb.speed);
  wb.swirl += dt * (d ? 3.4 : 7.5) * (wb.turn < 0 ? -1 : 1);
  const r = wb.palm * (d ? 1.15 : 0.42) * calm;
  out.x = wb.tx + Math.cos(wb.swirl) * r;
  out.y = wb.ty + Math.sin(wb.swirl) * r * (d ? 0.6 : 1);
  out.snap = false;
  return true;
}

const goal = { x: 0, y: 0, snap: false, ang: null };

function stepHead(dt) {
  const d = wb.dragon, H = canvas.height;
  goal.ang = null;
  if (!headGoal(dt, goal)) { wb.hasHead = false; return; }
  if (!wb.hasHead) {
    wb.hasHead = true;
    wb.hx = wb.phx = wb.ex = goal.x;
    wb.hy = wb.phy = wb.ey = goal.y;
    wb.hvx = wb.hvy = 0;
    return;
  }
  if (dt <= 0) return;
  wb.phx = wb.hx;
  wb.phy = wb.hy;
  const k = goal.snap ? 1 : 1 - Math.exp(-dt * (d ? 9 : 22));
  wb.hx += (goal.x - wb.hx) * k;
  wb.hy += (goal.y - wb.hy) * k;
  wb.hvx += ((wb.hx - wb.phx) / dt - wb.hvx) * 0.5;
  wb.hvy += ((wb.hy - wb.phy) / dt - wb.hvy) * 0.5;
  // The dragon's head turns toward where it is going.
  if (goal.ang !== null || Math.hypot(wb.hvx, wb.hvy) > H * 0.05) {
    const a = goal.ang !== null ? goal.ang : Math.atan2(wb.hvy, wb.hvx);
    wb.hang += Math.atan2(Math.sin(a - wb.hang), Math.cos(a - wb.hang)) * (1 - Math.exp(-dt * 14));
  }
  if (!d) return;
  // The dragon remembers where it has been: that path is its body.
  const gap = H * NODE_GAP;
  let dd = Math.hypot(wb.hx - wb.ex, wb.hy - wb.ey), n = 0;
  if (d.scale > 2.5) { wb.ex = wb.hx; wb.ey = wb.hy; return; }       // in the lens: no more body
  while (dd >= gap && n++ < 60) {
    wb.ex += (wb.hx - wb.ex) / dd * gap;
    wb.ey += (wb.hy - wb.ey) / dd * gap;
    dd -= gap;
    wb.spine.push({ x: wb.ex, y: wb.ey, back: d.back, depth: d.depth * d.scale });
  }
  const keep = Math.max(2, Math.round(d.len / gap));
  if (wb.spine.length > keep) wb.spine.splice(0, wb.spine.length - keep);
}

const dragonProfile = (f) => (0.8 + 0.3 * smoothstep(0, 0.12, f)) * Math.pow(Math.max(0, 1 - f), 0.6);

// One push on the fluid: along the segment a -> b (canvas px), set the fluid
// moving (px / s) and add water. `r` is its reach in px; `hold` 0..1 is how
// firmly the fluid there is made to move at that velocity.
const splats = Array.from({ length: MAX_SPLATS }, () => ({ ax: 0, ay: 0, bx: 0, by: 0, vx: 0, vy: 0, r: 1, water: 0, foam: 0, back: 0, hold: 0 }));
let splatCount = 0;

function addSplat(ax, ay, bx, by, vx, vy, r, water, foam, back, hold) {
  if (splatCount >= MAX_SPLATS) return;
  const s = splats[splatCount++];
  s.ax = ax; s.ay = ay; s.bx = bx; s.by = by; s.vx = vx; s.vy = vy;
  s.r = r; s.water = water; s.foam = foam; s.back = back; s.hold = hold;
}

// A burst of water thrown outward from a point.
function burst(x, y, n, speed, r, water) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * TAU, sp = speed * (0.4 + Math.random() * 0.6), o = r * (0.5 + Math.random());
    addSplat(x + Math.cos(a) * o, y + Math.sin(a) * o, x + Math.cos(a) * o * 2.2, y + Math.sin(a) * o * 2.2,
             Math.cos(a) * sp, Math.sin(a) * sp, r * (0.35 + Math.random() * 0.4), water, water * 0.5, 0, 0.8);
  }
}

// This frame's pushes: the blade's stream, or the dragon's head and body, or
// the churn that keeps the flood alive.
function emit(dt, now) {
  const d = wb.dragon, W = canvas.width, H = canvas.height, U = span(), k60 = dt * 60;
  const c = wb.crash;
  if (c && c.age < CRASH_S - 1.3) {
    // The flood: stirred from inside all the time it stands, and seeded with
    // whitewater for the stirring to draw out. Only below where its top has
    // sunk to, or the churn would leave water hanging in the air.
    c.churn += dt * 260;
    const top = c.fall * H + H * 0.1;
    for (let i = 0; c.churn >= 1 && i < 10; i++, c.churn--) {
      const x = Math.random() * W, y = top + Math.random() * (H - top), a = Math.random() * TAU;
      const sp = H * (0.35 + Math.random() * 0.9), len = H * (0.03 + Math.random() * 0.1);
      addSplat(x, y, x + Math.cos(a) * len, y + Math.sin(a) * len, Math.cos(a) * sp, Math.sin(a) * sp,
               H * (0.008 + Math.random() * 0.02), 0.1 + Math.random() * 0.25, 0.4 + Math.random() * 0.7, 0, 0.6);
    }
  }
  if (!d) {
    if (!wb.hasHead) return;
    // A slow, deliberate circle still has to carry water: past a walking
    // pace the stream never thins below a fair flow, and every turn adds to it.
    const sp = Math.hypot(wb.hvx, wb.hvy), moving = sp > H * 0.2;
    const k = Math.max(clamp01(sp / (H * 2.2)), moving ? 0.3 : 0);
    const pw = 1 + 0.5 * Math.min(TURNS_DRAGON, Math.abs(wb.turn) / TAU);
    const r = U * (0.0105 + 0.013 * k) * Math.pow(pw, 0.4);
    addSplat(wb.phx, wb.phy, wb.hx, wb.hy, wb.hvx * 0.65, wb.hvy * 0.65, r,
             (0.7 + 1.4 * k) * pw * k60, k > 0.45 ? (k - 0.45) * 0.8 * k60 : 0, 0, 0.75);
    if (moving) {
      // Two thinner strands that weave either side of it, thrown slightly outward.
      const nx = -wb.hvy / sp, ny = wb.hvx / sp;
      for (let sd = -1; sd <= 1; sd += 2) {
        const off = r * (1.5 + 0.6 * Math.sin(now * 7 + sd * 1.3)) * sd, ox = nx * off, oy = ny * off;
        addSplat(wb.phx + ox, wb.phy + oy, wb.hx + ox, wb.hy + oy, wb.hvx * 0.5 + nx * sd * sp * 0.18, wb.hvy * 0.5 + ny * sd * sp * 0.18,
                 r * 0.4, (0.22 + 0.6 * k) * pw * k60, 0.2 * k * k60, 0, 0.55);
      }
    }
    return;
  }
  if (wb.hasHead) {
    // The head: a dense knot of water driven hard the way it faces, and two
    // thin jets thrown back off it, which the flow draws out into whiskers.
    const c = Math.cos(wb.hang), s = Math.sin(wb.hang);
    const sp = Math.max(Math.hypot(wb.hvx, wb.hvy), H * 0.9) * 0.8;
    const R = d.size * d.depth * Math.min(d.scale, 5) * d.grow, b = d.back ? 1 : 0;
    addSplat(wb.phx, wb.phy, wb.hx, wb.hy, c * sp, s * sp, R * 0.85, 1.9 * k60, 0.35 * k60 / Math.max(1, d.scale * d.scale), b, 0.9);
    for (let sd = -1; sd <= 1; sd += 2) {
      const ox = -s * sd, oy = c * sd, jx = wb.hx + ox * R * 0.75 + c * R * 0.5, jy = wb.hy + oy * R * 0.75 + s * R * 0.5;
      addSplat(jx, jy, jx, jy, (ox * 0.8 - c * 0.3) * H * 1.5, (oy * 0.8 - s * 0.3) * H * 1.5, R * 0.3, 1.1 * k60, 0.3 * k60 / Math.max(1, d.scale * d.scale), b, 0.7);
    }
  }
  // The body: the path it flew is kept running as a river toward the head.
  const sp = wb.spine, n = sp.length, gap = H * NODE_GAP;
  for (let i = n - 1 - BODY_STEP; i >= 0; i -= BODY_STEP) {
    const a = sp[i], b = sp[i + BODY_STEP], f = (n - 1 - i) * gap / d.len, p = dragonProfile(f) * d.grow;
    if (p <= 0.02) continue;
    const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    addSplat(a.x, a.y, b.x, b.y, (b.x - a.x) / l * H * 0.6, (b.y - a.y) / l * H * 0.6,
             d.size * a.depth * p * 0.6, 1.3 * p * k60, 0, a.back ? 1 : 0, 0.55);
  }
}

// --- The fluid -------------------------------------------------------------------
// Velocity is in screen heights per second, +y up. uPx is one grid cell in uv.

const VS = `#version 300 es
layout(location = 0) in vec2 p;
out vec2 v;
void main() { v = p * 0.5 + 0.5; gl_Position = vec4(p, 0., 1.); }`;

const FS_HEAD = `#version 300 es
precision highp float;
in vec2 v;
out vec4 o;
`;

// Carry a field along the flow, and let it fade. Nothing comes in from off screen.
const FS_ADVECT = FS_HEAD + `
uniform sampler2D uVel, uSrc;
uniform vec2 uAspect, uDrift;
uniform float uDt;
uniform vec4 uFade, uMax;
void main() {
  vec2 c = v - uDt * (texture(uVel, v).xy + uDrift) * uAspect;
  vec4 s = texture(uSrc, c);
  if (c.x < 0. || c.y < 0. || c.x > 1. || c.y > 1.) s = vec4(0.);
  o = clamp(s * exp(-uFade * uDt), -uMax, uMax);
}`;

// A push, along a segment, with a soft round falloff. It is blended straight
// onto the field, inside a scissor box, so a push costs only the cells it
// touches. With uLay the field under it is moved toward uAdd.rgb (by
// uAdd.a at the centre); without, uAdd is added.
const FS_SPLAT = FS_HEAD + `
uniform vec2 uA, uB, uAsp;
uniform vec4 uAdd;
uniform float uR, uLay;
void main() {
  vec2 p = (v - uA) * uAsp, ba = (uB - uA) * uAsp;
  float h = clamp(dot(p, ba) / max(dot(ba, ba), 1e-9), 0., 1.);
  vec2 d = p - ba * h;
  float g = exp(-dot(d, d) / uR);
  o = uLay > 0.5 ? vec4(uAdd.rgb, min(1., g) * uAdd.a) : uAdd * g;
}`;

const FS_CURL = FS_HEAD + `
uniform sampler2D uVel;
uniform vec2 uPx;
void main() {
  float L = texture(uVel, v - vec2(uPx.x, 0.)).y, R = texture(uVel, v + vec2(uPx.x, 0.)).y;
  float B = texture(uVel, v - vec2(0., uPx.y)).x, T = texture(uVel, v + vec2(0., uPx.y)).x;
  o = vec4(0.5 * (R - L - T + B), 0., 0., 1.);
}`;

// Keep the small eddies spinning (vorticity confinement), and let water fall.
const FS_FORCE = FS_HEAD + `
uniform sampler2D uVel, uCurlT, uDye;
uniform vec2 uPx;
uniform float uCurl, uDt, uGravity;
void main() {
  float L = texture(uCurlT, v - vec2(uPx.x, 0.)).x, R = texture(uCurlT, v + vec2(uPx.x, 0.)).x;
  float B = texture(uCurlT, v - vec2(0., uPx.y)).x, T = texture(uCurlT, v + vec2(0., uPx.y)).x;
  float C = texture(uCurlT, v).x;
  vec2 f = 0.5 * vec2(abs(T) - abs(B), abs(R) - abs(L));
  f = f / (length(f) + 1e-4) * uCurl * C;
  f.y = -f.y;
  vec2 vel = texture(uVel, v).xy + f * uDt;
  vel.y -= uGravity * min(texture(uDye, v).r, 2.) * uDt;
  o = vec4(vel, 0., 1.);
}`;

const FS_DIV = FS_HEAD + `
uniform sampler2D uVel;
uniform vec2 uPx;
void main() {
  float L = texture(uVel, v - vec2(uPx.x, 0.)).x, R = texture(uVel, v + vec2(uPx.x, 0.)).x;
  float B = texture(uVel, v - vec2(0., uPx.y)).y, T = texture(uVel, v + vec2(0., uPx.y)).y;
  o = vec4(0.5 * (R - L + T - B), 0., 0., 1.);
}`;

const FS_PRESSURE = FS_HEAD + `
uniform sampler2D uP, uDivT;
uniform vec2 uPx;
void main() {
  float L = texture(uP, v - vec2(uPx.x, 0.)).x, R = texture(uP, v + vec2(uPx.x, 0.)).x;
  float B = texture(uP, v - vec2(0., uPx.y)).x, T = texture(uP, v + vec2(0., uPx.y)).x;
  o = vec4((L + R + B + T - texture(uDivT, v).x) * 0.25, 0., 0., 1.);
}`;

const FS_SCALE = FS_HEAD + `
uniform sampler2D uT;
uniform float uK;
void main() { o = texture(uT, v) * uK; }`;

// The water at an eighth of the size: seen out of focus, it is the glow round it.
const FS_SOFT = FS_HEAD + `
uniform sampler2D uT;
uniform vec2 uPx;
void main() {
  o = vec4(0.25 * (texture(uT, v + uPx * vec2(-2., -2.)).r + texture(uT, v + uPx * vec2(2., -2.)).r
                 + texture(uT, v + uPx * vec2(-2., 2.)).r + texture(uT, v + uPx * vec2(2., 2.)).r), 0., 0., 1.);
}`;

// Take out whatever part of the velocity would pile fluid up: what is left swirls.
const FS_PROJECT = FS_HEAD + `
uniform sampler2D uP, uVel;
uniform vec2 uPx;
void main() {
  float L = texture(uP, v - vec2(uPx.x, 0.)).x, R = texture(uP, v + vec2(uPx.x, 0.)).x;
  float B = texture(uP, v - vec2(0., uPx.y)).x, T = texture(uP, v + vec2(0., uPx.y)).x;
  o = vec4(texture(uVel, v).xy - vec2(R - L, T - B), 0., 1.);
}`;

// The water over the camera frame, premultiplied. The dye's r is how much
// water, g foam, b how much of the water here is behind you. uE is one 720th
// of the screen's height in uv, so lengths below are in "720p pixels".
const FS_SHOW = FS_HEAD + `
uniform sampler2D uDye, uBg, uMask, uSoft;
uniform vec2 uPx, uE, uSx;
uniform vec4 uM;
uniform float uMaskOn, uTime, uGlow, uFlood;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1., 0.)), f.x), mix(hash(i + vec2(0., 1.)), hash(i + vec2(1., 1.)), f.x), f.y);
}
void main() {
  vec4 q = texture(uDye, v);
  float d = q.r;
  // The same water, seen out of focus: the glow round it.
  float soft = 0.25 * (texture(uSoft, v + uSx * vec2(1.3, 0.5)).r + texture(uSoft, v + uSx * vec2(-0.5, 1.3)).r
                     + texture(uSoft, v + uSx * vec2(-1.3, -0.5)).r + texture(uSoft, v + uSx * vec2(0.5, -1.3)).r);
  if (d + soft + q.g < 0.004) { o = vec4(0.); return; }

  // Its surface slopes where the depth changes.
  vec2 e = uPx * 1.5;
  vec2 g = vec2(texture(uDye, v + vec2(e.x, 0.)).r - texture(uDye, v - vec2(e.x, 0.)).r,
                texture(uDye, v + vec2(0., e.y)).r - texture(uDye, v - vec2(0., e.y)).r);
  // The flood is clearer than a splash, so the room shows through it.
  float dd = d * (1. - 0.45 * uFlood);
  float t = 1. - exp(-dd * 1.5);                   // how much of what you see is water
  // Deep, still water has its own slow chop, so the flood is never a flat sheet.
  vec2 chop = vec2(0.);
  if (uFlood > 0.) {
    vec2 rq = v / uE * 0.012 + vec2(uTime * 0.35, uTime * 0.25);
    float r0 = noise(rq) + 0.5 * noise(rq * 2.3);
    chop = (vec2(noise(rq + vec2(0.12, 0.)) + 0.5 * noise((rq + vec2(0.12, 0.)) * 2.3),
                 noise(rq + vec2(0., 0.12)) + 0.5 * noise((rq + vec2(0., 0.12)) * 2.3)) - r0)
         * 2.2 * uFlood * smoothstep(0.5, 1.5, d);
  }
  vec3 n = normalize(vec3(-g * 2.4 - chop, 1.));

  // The room, bent through it, each colour a little differently, and dyed
  // by how much water the light came through.
  vec2 off = n.xy * 0.045 * t;
  vec3 refr = vec3(texture(uBg, v + off * 0.9).r, texture(uBg, v + off).g, texture(uBg, v + off * 1.1).b);
  vec3 col = refr * exp(-dd * vec3(0.7, 0.2, 0.05));
  // Light caught inside it: a clear aqua where it is thin, pale where it is thick.
  // Lit from above: pale on the faces that look up, deep underneath.
  float lit = 0.5 + 0.5 * dot(n.xy, vec2(-0.4, 0.92));
  col += (vec3(0.05, 0.2, 0.4) * t + vec3(0.1, 0.38, 0.66) * t * t * (0.45 + 0.4 * uGlow)) * (0.55 + 0.8 * lit) * (1. - 0.6 * uFlood);
  // Under the flood, light comes down through the surface in a moving net.
  if (uFlood > 0.) {
    vec2 cq = vec2(v.x * uE.y / uE.x, v.y) * 7.;
    float net = sin(cq.x * 1.7 + sin(cq.y * 2.3 + uTime * 1.1) * 1.3 + uTime * 0.7)
              * sin(cq.y * 2.1 + sin(cq.x * 1.9 - uTime * 0.9) * 1.4 - uTime * 0.5);
    col += vec3(0.3, 0.5, 0.6) * pow(1. - abs(net), 9.) * uFlood * smoothstep(0.5, 1.5, d) * 0.3;
    col *= mix(1., 0.66 + 0.4 * v.y, uFlood * smoothstep(0.5, 1.5, d));        // darker toward the floor
  }
  // Its thickest cores go pale, so a heavy stream has a heart rather than a flat fill.
  col += vec3(0.16, 0.26, 0.3) * smoothstep(1.4, 4.4, d) * (0.5 + 0.7 * lit) * (1. - 0.7 * uFlood);
  // A pale sky mirrored where the surface turns away, and a hard highlight.
  float fres = pow(1. - n.z, 1.5);
  vec3 env = mix(vec3(0.75, 0.9, 1.), vec3(0.04, 0.1, 0.26), smoothstep(-0.5, 0.6, -n.y));
  col = mix(col, env, clamp(fres, 0., 0.8) * t);
  col += pow(max(dot(n, normalize(vec3(-0.3, 0.55, 1.2))), 0.), 80.) * 1.5 * t;
  // Foam, broken up so it reads as froth rather than paint.
  float fm = 0.;
  if (q.g > 0.02) {
    float fz = noise(v / uE * 0.2 + uTime * 2.5) * 0.65 + noise(v / uE * 0.55 - uTime * 3.) * 0.35;
    fm = clamp(q.g * 1.4 - fz * 0.9, 0., 1.) * 0.8;
    col = mix(col, vec3(0.9, 0.96, 1.) * (0.75 + 0.35 * lit), fm);
  }

  float a = clamp(t * 1.25 + fm * 0.4, 0., 0.97 - 0.07 * uFlood);
  vec3 halo = vec3(0.22, 0.55, 1.) * soft * (0.2 + 0.22 * uGlow);
  // Water that is behind you is hidden where you are.
  if (uMaskOn > 0.) {
    float you = smoothstep(0.35, 0.65, texture(uMask, vec2(uM.x + uM.y * v.x, uM.z + uM.w * v.y)).a);
    float hide = you * clamp(q.b / max(d, 1e-3), 0., 1.) * uMaskOn;
    a *= 1. - hide;
    halo *= 1. - hide;
  }
  o = vec4(col * a + halo * (1. - a * 0.6), a);
}`;

const F = { tried: false, ok: false, c: null, gl: null, p: {}, vel: null, dye: null, prs: null, div: null, curl: null, soft: null,
            tBg: null, tMask: null, sw: 0, sh: 0, dw: 0, dh: 0, dirty: false, quality: 1, ms: 16, lastT: 0, heldAt: 0 };

function makeProgram(gl, fs, names) {
  const prog = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, fs]]) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
    gl.attachShader(prog, sh);
  }
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
  const u = {};
  for (const n of names) u[n] = gl.getUniformLocation(prog, n);
  return { prog, u };
}

function makeTexture(gl) {
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return t;
}

// A grid the solver can draw into: a half-float texture on a framebuffer.
function makeTarget(gl, w, h, internal, format) {
  const tex = makeTexture(gl);
  gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, gl.HALF_FLOAT, null);
  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error("half-float targets unsupported");
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  return { tex, fbo, w, h };
}

// Two of them, read from one and written to the other, then swapped.
function makePair(gl, w, h, internal, format) {
  return { read: makeTarget(gl, w, h, internal, format), write: makeTarget(gl, w, h, internal, format) };
}
function swap(pair) { const t = pair.read; pair.read = pair.write; pair.write = t; }
function freeTarget(gl, t) { if (t) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fbo); } }

// Its own WebGL2 canvas, made the first time there is water to move. Anything
// missing leaves F.ok false, and the effect falls back to a plain glow.
function initFluid() {
  F.tried = true;
  try {
    const c = document.createElement("canvas");
    const gl = c.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false });
    if (!gl) throw new Error("no WebGL2");
    if (!gl.getExtension("EXT_color_buffer_float") && !gl.getExtension("EXT_color_buffer_half_float")) {
      throw new Error("cannot render to float textures");
    }
    F.p.advect = makeProgram(gl, FS_ADVECT, ["uVel", "uSrc", "uAspect", "uDrift", "uDt", "uFade", "uMax"]);
    F.p.splat = makeProgram(gl, FS_SPLAT, ["uA", "uB", "uAsp", "uAdd", "uR", "uLay"]);
    F.p.curl = makeProgram(gl, FS_CURL, ["uVel", "uPx"]);
    F.p.force = makeProgram(gl, FS_FORCE, ["uVel", "uCurlT", "uDye", "uPx", "uCurl", "uDt", "uGravity"]);
    F.p.div = makeProgram(gl, FS_DIV, ["uVel", "uPx"]);
    F.p.pressure = makeProgram(gl, FS_PRESSURE, ["uP", "uDivT", "uPx"]);
    F.p.scale = makeProgram(gl, FS_SCALE, ["uT", "uK"]);
    F.p.project = makeProgram(gl, FS_PROJECT, ["uP", "uVel", "uPx"]);
    F.p.soft = makeProgram(gl, FS_SOFT, ["uT", "uPx"]);
    F.p.show = makeProgram(gl, FS_SHOW, ["uDye", "uBg", "uMask", "uSoft", "uPx", "uE", "uSx", "uM", "uMaskOn", "uTime", "uGlow", "uFlood"]);
    gl.bindVertexArray(gl.createVertexArray());
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    F.tBg = makeTexture(gl);
    F.tMask = makeTexture(gl);
    gl.disable(gl.BLEND);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    c.addEventListener("webglcontextlost", (e) => { e.preventDefault(); F.ok = false; });
    F.c = c;
    F.gl = gl;
    sizeFluid();
    F.ok = true;
  } catch (err) {
    console.warn("Water Breathing: the fluid needs WebGL2 with float targets; using a plain glow.", err);
    flashStatus("Water Breathing: no WebGL2 fluid here, so it is only a glow", 3500);
  }
}

// The grids follow the stage's shape, so a cell is square on screen.
function sizeFluid() {
  const gl = F.gl, W = canvas.width, H = canvas.height;
  const sw = Math.min(512, Math.max(8, Math.round(SIM_H * W / H))), dw = Math.min(1400, Math.max(8, Math.round(DYE_H * W / H)));
  if (sw === F.sw && dw === F.dw) return;
  for (const t of [F.div, F.curl, F.soft]) freeTarget(gl, t);
  for (const pr of [F.vel, F.dye, F.prs]) if (pr) { freeTarget(gl, pr.read); freeTarget(gl, pr.write); }
  F.sw = sw; F.sh = SIM_H; F.dw = dw; F.dh = DYE_H;
  F.vel = makePair(gl, sw, SIM_H, gl.RG16F, gl.RG);
  F.prs = makePair(gl, sw, SIM_H, gl.R16F, gl.RED);
  F.div = makeTarget(gl, sw, SIM_H, gl.R16F, gl.RED);
  F.curl = makeTarget(gl, sw, SIM_H, gl.R16F, gl.RED);
  F.dye = makePair(gl, dw, DYE_H, gl.RGBA16F, gl.RGBA);
  F.soft = makeTarget(gl, Math.ceil(dw / 8), Math.ceil(DYE_H / 8), gl.R16F, gl.RED);
}

function clearFluid() {
  if (!F.ok) return;
  const gl = F.gl;
  gl.clearColor(0, 0, 0, 0);
  for (const t of [F.vel.read, F.vel.write, F.dye.read, F.dye.write, F.prs.read, F.prs.write]) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }
  F.dirty = false;
}

function pass(target) {
  const gl = F.gl;
  gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fbo : null);
  if (target) gl.viewport(0, 0, target.w, target.h);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
}

// Draws the current push onto a grid, only inside the uv box it can reach.
function splatInto(target, x0, y0, x1, y1) {
  const gl = F.gl, w = target.w, h = target.h;
  const px0 = clamp(Math.floor(x0 * w), 0, w), py0 = clamp(Math.floor(y0 * h), 0, h);
  const px1 = clamp(Math.ceil(x1 * w), 0, w), py1 = clamp(Math.ceil(y1 * h), 0, h);
  if (px1 <= px0 || py1 <= py0) return;
  gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
  gl.viewport(0, 0, w, h);
  gl.scissor(px0, py0, px1 - px0, py1 - py0);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
}

function bind(unit, tex) {
  const gl = F.gl;
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, tex);
}

// One step of the solver: this frame's pushes, then forces, then the
// pressure solve that makes it swirl instead of pile up, then carry
// everything along. `drift` (screen heights / s, +y up) slides the water
// itself, which is how the flood drains.
function stepFluid(dt, drift, waterFade) {
  const gl = F.gl, W = canvas.width, H = canvas.height, P = F.p;
  sizeFluid();
  const px = 1 / F.sw, py = 1 / F.sh;

  // The pushes: velocity on the coarse grid, water on the fine one.
  gl.useProgram(P.splat.prog);
  gl.uniform2f(P.splat.u.uAsp, W / H, 1);
  gl.enable(gl.BLEND);
  gl.enable(gl.SCISSOR_TEST);
  for (let i = 0; i < splatCount; i++) {
    const s = splats[i], r = s.r / H, reach = s.r * 3.3;       // past that the falloff is nothing
    const x0 = (Math.min(s.ax, s.bx) - reach) / W, x1 = (Math.max(s.ax, s.bx) + reach) / W;
    const y0 = 1 - (Math.max(s.ay, s.by) + reach) / H, y1 = 1 - (Math.min(s.ay, s.by) - reach) / H;
    gl.uniform2f(P.splat.u.uA, s.ax / W, 1 - s.ay / H);
    gl.uniform2f(P.splat.u.uB, s.bx / W, 1 - s.by / H);
    gl.uniform1f(P.splat.u.uR, r * r);
    if (s.hold > 0) {
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.uniform4f(P.splat.u.uAdd, s.vx / H, -s.vy / H, 0, s.hold);
      gl.uniform1f(P.splat.u.uLay, 1);
      splatInto(F.vel.read, x0, y0, x1, y1);
    }
    if (s.water > 0 || s.foam > 0) {
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.uniform4f(P.splat.u.uAdd, s.water, s.foam, s.water * s.back, 0);
      gl.uniform1f(P.splat.u.uLay, 0);
      splatInto(F.dye.read, x0, y0, x1, y1);
    }
  }
  gl.disable(gl.SCISSOR_TEST);
  gl.disable(gl.BLEND);
  splatCount = 0;

  gl.useProgram(P.curl.prog);
  gl.uniform1i(P.curl.u.uVel, 0);
  gl.uniform2f(P.curl.u.uPx, px, py);
  bind(0, F.vel.read.tex);
  pass(F.curl);

  gl.useProgram(P.force.prog);
  gl.uniform1i(P.force.u.uVel, 0);
  gl.uniform1i(P.force.u.uCurlT, 1);
  gl.uniform1i(P.force.u.uDye, 2);
  gl.uniform2f(P.force.u.uPx, px, py);
  gl.uniform1f(P.force.u.uCurl, CURL);
  gl.uniform1f(P.force.u.uDt, dt);
  gl.uniform1f(P.force.u.uGravity, GRAVITY);
  bind(1, F.curl.tex);
  bind(2, F.dye.read.tex);
  bind(0, F.vel.read.tex);
  pass(F.vel.write);
  swap(F.vel);

  gl.useProgram(P.div.prog);
  gl.uniform1i(P.div.u.uVel, 0);
  gl.uniform2f(P.div.u.uPx, px, py);
  bind(0, F.vel.read.tex);
  pass(F.div);

  gl.useProgram(P.scale.prog);                     // last frame's pressure is a good first guess
  gl.uniform1i(P.scale.u.uT, 0);
  gl.uniform1f(P.scale.u.uK, 0.8);
  bind(0, F.prs.read.tex);
  pass(F.prs.write);
  swap(F.prs);

  gl.useProgram(P.pressure.prog);
  gl.uniform1i(P.pressure.u.uP, 0);
  gl.uniform1i(P.pressure.u.uDivT, 1);
  gl.uniform2f(P.pressure.u.uPx, px, py);
  bind(1, F.div.tex);
  for (let i = 0; i < PRESSURE_ITERS; i++) {
    bind(0, F.prs.read.tex);
    pass(F.prs.write);
    swap(F.prs);
  }

  gl.useProgram(P.project.prog);
  gl.uniform1i(P.project.u.uP, 0);
  gl.uniform1i(P.project.u.uVel, 1);
  gl.uniform2f(P.project.u.uPx, px, py);
  bind(1, F.vel.read.tex);
  bind(0, F.prs.read.tex);
  pass(F.vel.write);
  swap(F.vel);

  gl.useProgram(P.advect.prog);
  gl.uniform1i(P.advect.u.uVel, 0);
  gl.uniform1i(P.advect.u.uSrc, 1);
  gl.uniform2f(P.advect.u.uAspect, H / W, 1);
  gl.uniform1f(P.advect.u.uDt, dt);
  gl.uniform2f(P.advect.u.uDrift, 0, 0);
  gl.uniform4f(P.advect.u.uFade, VEL_FADE, VEL_FADE, 0, 0);
  gl.uniform4f(P.advect.u.uMax, 8, 8, 8, 8);
  bind(0, F.vel.read.tex);
  bind(1, F.vel.read.tex);
  pass(F.vel.write);
  swap(F.vel);
  gl.uniform2f(P.advect.u.uDrift, 0, drift);
  gl.uniform4f(P.advect.u.uFade, waterFade, FOAM_FADE, waterFade, 0);
  gl.uniform4f(P.advect.u.uMax, 5, 2.5, 5, 1);
  bind(0, F.vel.read.tex);
  bind(1, F.dye.read.tex);
  pass(F.dye.write);
  swap(F.dye);
  F.dirty = true;
}

// Shades the water and lays it over the stage. `flood` 0..1 is the room
// under water; `masked` hides, where you are, the water that is behind you.
function showFluid(time, glow, flood, masked) {
  const gl = F.gl, W = canvas.width, H = canvas.height, P = F.p.show;
  const k = Math.min(1, GL_MAX / Math.max(W, H)) * F.quality;
  const gw = Math.max(2, Math.round(W * k)), gh = Math.max(2, Math.round(H * k));
  if (F.c.width !== gw || F.c.height !== gh) { F.c.width = gw; F.c.height = gh; }
  gl.useProgram(F.p.soft.prog);
  gl.uniform1i(F.p.soft.u.uT, 0);
  gl.uniform2f(F.p.soft.u.uPx, 1 / F.dw, 1 / F.dh);
  bind(0, F.dye.read.tex);
  pass(F.soft);
  gl.useProgram(P.prog);
  bind(3, F.soft.tex);
  gl.uniform1i(P.u.uSoft, 3);
  gl.uniform2f(P.u.uSx, 1 / F.soft.w, 1 / F.soft.h);
  bind(1, F.tBg);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, frame);
  bind(2, F.tMask);
  if (masked) {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, maskCanvas);
    // Canvas uv (+y up) -> the mask's uv: the mask is the unmirrored video, fitted to cover.
    const mw = fit.s * fit.vw, mh = fit.s * fit.vh;
    gl.uniform4f(P.u.uM, 1 + fit.ox / mw, -W / mw, 1 - (H - fit.oy) / mh, H / mh);
  }
  bind(0, F.dye.read.tex);
  gl.uniform1i(P.u.uDye, 0);
  gl.uniform1i(P.u.uBg, 1);
  gl.uniform1i(P.u.uMask, 2);
  gl.uniform2f(P.u.uPx, 1 / F.dw, 1 / F.dh);
  gl.uniform2f(P.u.uE, H / W / 720, 1 / 720);
  gl.uniform1f(P.u.uMaskOn, masked ? 1 : 0);
  gl.uniform1f(P.u.uTime, time % 1000);
  gl.uniform1f(P.u.uGlow, glow);
  gl.uniform1f(P.u.uFlood, flood);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.viewport(0, 0, gw, gh);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  ctx.drawImage(F.c, 0, 0, W, H);
}

// --- The dragon ----------------------------------------------------------------

function summonDragon(auto) {
  const H = canvas.height, U = span();
  wb.dragon = { phase: "ride", age: 0, t: 0, size: U * DRAGON_W, len: U * DRAGON_LEN, grow: 0.25,
                scale: 1, depth: 1, back: false, auto: !!auto,
                cx: 0, rx: 0, ry: 0, x0: 0, y0: 0, yLow: 0, yMid: 0, yHigh: 0, th0: 0, dir: 1, sx: 0, sy: 0 };
  wb.spine.length = 0;
  wb.ex = wb.hx;
  wb.ey = wb.hy;
  wb.title = 0;
  wb.stage = TURNS_DRAGON;
  burst(wb.hx, wb.hy, 14, H * 1.6, U * 0.05, 1.6);
  shakeScreen(H * 0.012);
  playSound("roar", { pan: wb.hx });
  playSound("splash", { pan: wb.hx, pitch: 0.7, duration: 0.9 });
}

// The blade was put away: the dragon comes apart from the tail up.
function dismissDragon() {
  const d = wb.dragon;
  d.phase = "fade";
  d.t = 0;
  playSound("splash", { pan: wb.hx, pitch: 0.8, duration: 1.1, volume: 0.7 });
}

// Where you are, from the person mask: your middle, the top of your head and
// half your width, in canvas px. A guess at the middle of the screen without it.
function personBox() {
  const W = canvas.width, H = canvas.height;
  const box = { cx: W * 0.5, top: H * 0.24, half: W * 0.12 };
  if (!maskAvailable()) return box;
  const px = maskImageData.data, mw = maskImageData.width, mh = maskImageData.height;
  const step = Math.max(1, Math.round(mw / 80));
  let sx = 0, sxx = 0, n = 0, top = mh;
  for (let y = 0; y < mh; y += step) {
    for (let x = 0; x < mw; x += step) {
      if (px[(y * mw + x) * 4 + 3] < 128) continue;
      sx += x;
      sxx += x * x;
      n++;
      if (y < top) top = y;
    }
  }
  if (n < 12) return box;
  const mean = sx / n, k = fit.s * fit.vw / mw;
  box.cx = fit.ox + fit.s * fit.vw * (1 - mean / mw);          // mask space is the unmirrored video
  box.top = fit.oy + fit.s * fit.vh * (top / mh);
  box.half = Math.sqrt(Math.max(0, sxx / n - mean * mean)) * 1.73 * k;
  return box;
}

// It leaves the hand and winds round you.
function unleash() {
  const d = wb.dragon;
  if (!d || d.phase !== "ride") return;
  const W = canvas.width, H = canvas.height, box = personBox();
  d.phase = "coil";
  d.t = 0;
  d.cx = clamp(box.cx, W * 0.25, W * 0.75);
  d.rx = clamp(box.half * 1.7, W * 0.17, W * 0.3);
  d.ry = d.rx * 0.26;
  d.x0 = wb.hx;
  d.y0 = wb.hy;
  d.yLow = H * 0.86;
  d.yMid = box.top + (H - box.top) * 0.62;
  d.yHigh = Math.max(H * 0.24, box.top);
  // It starts across the front of you, from whichever side it is on.
  d.th0 = wb.hx >= d.cx ? 0 : Math.PI;
  d.dir = wb.hx >= d.cx ? 1 : -1;
  wb.name = 0;
  wb.title = Math.max(wb.title, 2.7);            // the form's card makes way for its name
  shakeScreen(H * 0.01);
  playSound("swell", { pan: wb.hx, duration: COIL_S * 0.9 });
  playSound("whoosh", { pan: wb.hx, duration: 0.7, pitch: 0.6 });
}

// The coil: 1.75 turns of a rising orbit seen from a little above, so the
// far side is higher on screen and behind you.
function coilPoint(d, out) {
  const k = clamp01(d.t / COIL_S);
  const th = d.th0 + d.dir * TAU * COIL_TURNS * Math.pow(k, 1.1);
  const b = smoothstep(0, 0.22, k), z = Math.sin(th), turn = COIL_TURNS * Math.pow(k, 1.1);
  // Twice across your chest, low, then up behind your head on the last half turn.
  const yc = turn < 1.25 ? d.yLow + (d.yMid - d.yLow) * smoothstep(0, 1.25, turn)
                         : d.yMid + (d.yHigh - d.yMid) * smoothstep(1.25, COIL_TURNS, turn);
  d.back = b >= 1 && z < -0.06;
  d.depth = 1 + 0.3 * z * b;
  out.x = d.x0 + (d.cx + d.rx * Math.cos(th) - d.x0) * b;
  out.y = d.y0 + (yc + d.ry * z - d.y0) * b;
  out.snap = true;
  return true;
}

function startDive() {
  const d = wb.dragon;
  d.phase = "dive";
  d.t = 0;
  d.sx = wb.hx;
  d.sy = wb.hy;
  playSound("roar", { pan: wb.hx, pitch: 1.25, duration: DIVE_S + 0.3 });
}

// Out wide to a top corner, getting smaller; then it turns and comes across
// the screen at the lens, growing all the way.
function divePoint(d, out) {
  const W = canvas.width, H = canvas.height, k = clamp01(d.t / DIVE_S);
  const ox = clamp(d.cx + d.dir * W * 0.42, W * 0.08, W * 0.92), oy = H * 0.15;
  d.back = k < 0.12;
  d.depth = 1;
  if (k < DIVE_OUT) {
    const a = smoothstep(0, DIVE_OUT, k);
    d.scale = 1 - 0.2 * a;
    out.x = d.sx + (ox - d.sx) * a;
    out.y = d.sy + (oy - d.sy) * a - H * 0.07 * Math.sin(a * Math.PI);
  } else {
    const b = Math.pow((k - DIVE_OUT) / (1 - DIVE_OUT), 1.7);
    // It faces where it is going from the moment it turns, not once it has got there.
    out.ang = Math.atan2(H * 0.5 - oy, W * 0.5 - ox);
    d.scale = 0.8 * Math.pow(9, b);
    out.x = ox + (W * 0.5 - ox) * b;
    out.y = oy + (H * 0.5 - oy) * b;
  }
  out.snap = true;
  return true;
}

// It hits the lens: the room fills with white water, thrown every way at once.
function startCrash() {
  const W = canvas.width, H = canvas.height;
  wb.crash = { age: 0, churn: 0, fall: 0 };
  wb.dragon = null;
  wb.spine.length = 0;
  wb.hasHead = false;
  wb.turn = 0;
  wb.stage = 0;
  wb.cool = CRASH_S;
  splatCount = 0;
  addSplat(W / 2, H / 2, W / 2, H / 2, 0, 0, H * 4, 1.5, 1.3, 0, 0);
  for (let i = 0; i < 44; i++) {
    // Churned every which way, not thrown clear: it has to stay in the room.
    const x = Math.random() * W, y = Math.random() * H, a = Math.random() * TAU, sp = H * (0.3 + Math.random() * 0.9);
    addSplat(x, y, x + Math.cos(a) * H * 0.1, y + Math.sin(a) * H * 0.1, Math.cos(a) * sp, Math.sin(a) * sp,
             H * (0.06 + Math.random() * 0.1), 0.3 + Math.random() * 0.9, Math.random() * 0.5, 0, 0.9);
  }
  shakeScreen(H * 0.04);
  playSound("boom", { duration: 1.8 });
  playSound("wave", { delay: 0.08 });
}

// Its eye, alight inside the current.
function eyeGlow(d) {
  const s = d.size * d.depth * Math.min(d.scale, 2.2) * d.grow;
  if (s < 2 || !wb.hasHead) return;
  const ex = wb.hx + Math.cos(wb.hang) * s * 0.45, ey = wb.hy + Math.sin(wb.hang) * s * 0.45, r = s * 1.5;
  const gr = ctx.createRadialGradient(ex, ey, 0, ex, ey, r);
  gr.addColorStop(0, "rgba(255,255,255,1)");
  gr.addColorStop(0.12, "rgba(200,242,255,0.95)");
  gr.addColorStop(0.35, "rgba(70,170,255,0.4)");
  gr.addColorStop(1, "rgba(30,90,255,0)");
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.fillStyle = gr;
  ctx.fillRect(ex - r, ey - r, r * 2, r * 2);
  ctx.restore();
}

// --- The frame -----------------------------------------------------------------

function drawTitles() {
  const W = canvas.width, H = canvas.height, T = span();
  const env = (c, a, b, c0, d0) => smoothstep(a, b, c) * (1 - smoothstep(c0, d0, c));
  // As the dragon wakes: the style and the form.
  titleCardAt("水の呼吸　拾ノ型", W / 2, H * 0.13, T * 0.07, env(wb.title, 0.05, 0.35, 2.4, 3), T * 0.018, jpFont, GLOW);
  titleCardAt("WATER BREATHING · TENTH FORM", W / 2, H * 0.13 + T * 0.075, T * 0.022, env(wb.title, 0.15, 0.45, 2.4, 3), T * 0.012, latinFont, GLOW);
  // As it is loosed: its name.
  titleCardAt("生生流転", W / 2, H * 0.15, T * 0.12, env(wb.name, 0.1, 0.45, COIL_S * 0.62, COIL_S * 0.85), T * 0.03, jpFont, GLOW);
  titleCardAt("CONSTANT FLUX", W / 2, H * 0.15 + T * 0.105, T * 0.028, env(wb.name, 0.25, 0.6, COIL_S * 0.62, COIL_S * 0.85), T * 0.02, latinFont, GLOW);
  // Each full turn, counted off by the blade.
  for (const k of wb.ticks) {
    const q = k.age / 0.9;
    titleCardAt(KANJI[k.n - 1] || "", k.x, k.y - wb.palm * (0.9 + 0.7 * q), wb.palm * 0.8,
                smoothstep(0, 0.15, q) * (1 - smoothstep(0.6, 1, q)), 0, jpFont, GLOW);
  }
}

function renderWater(t) {
  const dt = gagClock(t), now = t / 1000;
  const W = canvas.width, H = canvas.height;
  wb.cool = Math.max(0, wb.cool - dt);
  wb.title += dt;
  wb.name += dt;
  let n = 0;
  for (const k of wb.ticks) { k.age += dt; if (k.age < 0.9) wb.ticks[n++] = k; }
  wb.ticks.length = n;

  // The flow: turns drain once the blade rests, and each whole one is a step up.
  let d = wb.dragon;
  if (!d && (!wb.on || now - wb.movedAt > FLOW_REST_S)) wb.turn *= Math.exp(-dt * 4);
  const turns = Math.abs(wb.turn) / TAU;
  if (!d && !wb.crash && wb.cool <= 0) {
    const stage = Math.floor(turns);
    if (stage > wb.stage && wb.on) {
      if (stage >= TURNS_DRAGON) {
        summonDragon(false);
      } else {
        wb.ticks.push({ x: wb.tx, y: wb.ty, n: stage, age: 0 });
        burst(wb.hx, wb.hy, 5 + 3 * stage, H * 1.1, span() * 0.035, 1);
        playSound("splash", { pan: wb.tx, pitch: 0.9 + 0.2 * stage, volume: 0.6 });
      }
    }
    if (!wb.dragon) wb.stage = stage;
  }
  d = wb.dragon;
  if (d) {
    d.age += dt;
    d.t += dt;
    d.grow = Math.min(1, d.grow + dt * 2);
    if (d.phase === "ride") {
      if (d.auto && d.age > 1.6) unleash();
      else if (!d.auto && !wb.on && now - wb.offAt > DRAGON_LOST_S) dismissDragon();
    } else if (d.phase === "coil" && d.t >= COIL_S) {
      startDive();
    } else if (d.phase === "dive" && d.t >= DIVE_S) {
      startCrash();
    } else if (d.phase === "fade") {
      d.len -= span() * DRAGON_LEN * dt / 0.8;
      const keep = Math.max(0, Math.round(d.len / (H * NODE_GAP)));
      if (wb.spine.length > keep) wb.spine.splice(0, wb.spine.length - keep);
      if (wb.spine.length < BODY_STEP + 2) {
        burst(wb.hx, wb.hy, 12, H * 1.2, span() * 0.05, 1.2);
        wb.dragon = null;
        wb.spine.length = 0;
        wb.hasHead = false;
        wb.turn = 0;
        wb.stage = 0;
        wb.cool = 0.5;
      }
    }
  }
  d = wb.dragon;
  wb.power += ((d ? 1 : clamp01(turns / TURNS_DRAGON)) - wb.power) * (1 - Math.exp(-dt * 5));
  if (wb.crash) {
    wb.crash.age += dt;
    if (wb.crash.age >= CRASH_S) wb.crash = null;
  }

  stepHead(dt);
  emit(dt, now);
  if (splatCount) wb.wetAt = now;

  // Sound: the stream runs with the blade, a slash cuts the air, the dragon rumbles.
  const hs = wb.hasHead ? Math.hypot(wb.hvx, wb.hvy) / H : 0;
  hum("stream", wb.hasHead ? clamp01(0.12 + hs * 0.4) * (0.6 + 0.4 * wb.power) : 0, 0.8 + 0.5 * wb.power);
  hum("rumble", d ? 0.5 * d.grow : 0);
  if (!d && hs > 2 && now - wb.whooshAt > 0.4) {
    wb.whooshAt = now;
    playSound("whoosh", { pan: wb.hx, pitch: 0.7 + Math.random() * 0.3, volume: 0.7 });
    playSound("splash", { pan: wb.hx, volume: 0.35, pitch: 1.3 });
  }

  ctx.save();
  // The room dims as the flow builds, so the water is the brightest thing in it.
  wb.veil += ((wb.crash ? 0.12 : 0.1 * (wb.hasHead ? 1 : 0) + 0.3 * wb.power) - wb.veil) * (1 - Math.exp(-dt * 4));
  if (wb.veil > 0.004) {
    ctx.fillStyle = `rgba(3,8,34,${wb.veil})`;
    ctx.fillRect(0, 0, W, H);
  }

  // The fluid runs for as long as there is water left in the air.
  const wet = now - wb.wetAt < 7;
  if (!wet) F.ms = 16;
  if (wet && dt > 0) {
    if (!F.tried) initFluid();
    if (F.ok) {
      // On a machine that cannot keep up, shade the water smaller (it is
      // soft anyway) rather than drop frames. It only ever steps down.
      F.ms += (Math.min(100, t - F.lastT) - F.ms) * 0.04;
      if (F.ms > SLOW_MS && F.quality > 0.5 && t - F.heldAt > 2500) {
        F.quality -= 0.25;
        F.heldAt = t;
        F.ms = 16;
      }
      // The flood: it lingers while the room is under, then the whole body of
      // water slides down and out of frame.
      const a = wb.crash ? wb.crash.age : 0;
      const drift = wb.crash ? -0.62 * smoothstep(0.9, 1.7, a) : 0;
      if (wb.crash) wb.crash.fall -= drift * dt;
      stepFluid(dt, drift, wb.crash ? 0.12 + 0.5 * smoothstep(2.6, CRASH_S, a) : d ? DRAGON_FADE : WATER_FADE - 0.35 * wb.power);
      showFluid(now, d ? d.grow : 0.3 * wb.power, wb.crash ? 1 - smoothstep(CRASH_S - 1.2, CRASH_S, a) : 0,
                !!d && (d.phase === "coil" || d.phase === "dive") && maskAvailable());
    } else {
      splatCount = 0;
      if (wb.hasHead) spill(wb.hx, wb.hy, H * (0.2 + 0.3 * wb.power), "70,150,255", 0.35 + 0.3 * wb.power);
    }
  } else {
    splatCount = 0;
    if (F.dirty) clearFluid();
  }
  if (d) eyeGlow(d);
  // The moment it lands: white.
  if (wb.crash && wb.crash.age < 0.5) {
    ctx.fillStyle = `rgba(235,246,255,${0.9 * (1 - smoothstep(0.03, 0.5, wb.crash.age))})`;
    ctx.fillRect(0, 0, W, H);
  }
  ctx.restore();
  drawTitles();
  F.lastT = t;
}

function resetWater() {
  wb.on = wb.hasPrev = wb.hasHeading = wb.hasHead = false;
  wb.lost = 0;
  wb.speed = wb.turn = wb.power = wb.veil = wb.cool = 0;
  wb.stage = 0;
  wb.wetAt = -99;
  wb.spine.length = wb.ticks.length = wb.sizes.length = 0;
  wb.dragon = wb.crash = null;
  wb.title = wb.name = 99;
  splatCount = 0;
  if (F.dirty) clearFluid();
}

// `f`: wakes the dragon without the three turns; again, looses it. With no
// blade up, it does both by itself.
function triggerWater() {
  const d = wb.dragon;
  if (wb.crash) return;
  if (d) { if (d.phase === "ride") unleash(); return; }
  if (!wb.on) {
    wb.tx = canvas.width * 0.3;
    wb.ty = canvas.height * 0.58;
    wb.palm = canvas.height * 0.12;
  }
  if (!wb.hasHead) {
    wb.hasHead = true;
    wb.hx = wb.phx = wb.ex = wb.tx;
    wb.hy = wb.phy = wb.ey = wb.ty;
    wb.hvx = wb.hvy = 0;
  }
  summonDragon(!wb.on);
}

// The silhouette draws three circles with its finger, rides the dragon in a
// figure of eight, then looses it: the whole form, once every 17 s.
function demoWater(t) {
  const h = frame.height, s = (t % DEMO_LOOP) / 1000;
  const d = wb.dragon, riding = !!d && d.phase === "ride";
  const up = s > 0.4 && s < 9.6 && !wb.crash && (!d || riding);
  const { hx, hy, m } = demoPerson(t, (x, m) => {
    if (!up) return { x: x + m * 0.17, y: h * 0.86, fingers: [[-1.57, 0.06]] };
    const a = s * TAU / 1.5, b = riding ? smoothstep(0, 0.9, d.age) : 0, e = riding ? d.age * 1.7 : 0;
    const cx = x + m * 0.2 + Math.cos(a) * m * 0.09, cy = h * 0.5 + Math.sin(a) * m * 0.09;
    const ex = x + m * 0.04 + Math.sin(e) * m * 0.25, ey = h * 0.44 + Math.sin(e * 2) * m * 0.09;
    return { x: cx + (ex - cx) * b, y: cy + (ey - cy) * b, fingers: [[-1.57, 0.1]] };
  });
  if (riding && s > 9.3) unleash();
  trackBlade(up ? { x: hx, y: hy - m * 0.11 } : null, m * 0.095, t);
}

export default defineEffect({
  id: "water-breathing",
  name: "Water Breathing",
  kind: "overlay",
  hint: "🌊 Point and sweep: water follows your finger. Circle 3 times to wake the dragon, then shove it at the camera",
  needs: { mask: true },
  hands: updateWater,
  demo: demoWater,
  render: renderWater,
  reset: resetWater,
  trigger: triggerWater,
});
