// Keyboard, mouse and touch. Effect keys come from the registry; `m` mutes;
// anything else is offered to the live effect first, and `f` falls through to
// its trigger. On a touch screen, swiping the stage does what the arrow keys
// do and the fire button is `f`.

import { currentEffect, currentIndex, cycleVariant, ensureModels, keyIndex, setEffect } from "./runtime.js";
import { touchScreen } from "./env.js";
import { canvas } from "./stage.js";
import { fireEl, flashStatus } from "./ui.js";
import { isMuted, setMuted } from "../lib/sound.js";

const soundBtn = document.getElementById("sound");

function toggleMute() {
  setMuted(!isMuted());
  showMute();
  flashStatus(isMuted() ? `🔇 Sound off — ${touchScreen ? "tap" : "m"} to turn it back on` : "🔊 Sound on");
}

function showMute() {
  soundBtn.textContent = isMuted() ? "🔇" : "🔊";
  soundBtn.setAttribute("aria-pressed", String(isMuted()));
}

export function bindInput() {
  showMute();
  soundBtn.addEventListener("click", toggleMute);

  addEventListener("keydown", (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const idx = keyIndex(key);
    const fx = currentEffect();
    if (idx >= 0) setEffect(idx);
    else if (key === "ArrowRight") setEffect(currentIndex() + 1);
    else if (key === "ArrowLeft") setEffect(currentIndex() - 1);
    else if (key === "ArrowUp" || key === "ArrowDown") cycleVariant(key === "ArrowUp" ? 1 : -1);
    else if (key === "m") toggleMute();
    else if (fx.onKey && fx.onKey(key)) ensureModels(fx);
    else if (key === "f" && fx.trigger) fx.trigger();
  });

  fireEl.addEventListener("click", () => {
    const fx = currentEffect();
    if (fx.trigger) fx.trigger();
  });

  canvas.addEventListener("click", (e) => {
    if (swiped) { swiped = false; return; }
    const k = canvas.width / (canvas.clientWidth || 1);
    const fx = currentEffect();
    if (fx.onClick && fx.onClick(e.offsetX * k, e.offsetY * k)) return;
    setEffect(currentIndex() + 1);
  });

  canvas.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "touch") swipeStart = { x: e.clientX, y: e.clientY };
  });
  canvas.addEventListener("pointercancel", () => { swipeStart = null; });
  canvas.addEventListener("pointerup", (e) => {
    if (!swipeStart) return;
    const dx = e.clientX - swipeStart.x, dy = e.clientY - swipeStart.y;
    swipeStart = null;
    const horizontal = Math.abs(dx) >= TOUCH_SWIPE_PX && Math.abs(dx) >= Math.abs(dy) * 1.5;
    const vertical = Math.abs(dy) >= TOUCH_SWIPE_PX && Math.abs(dy) >= Math.abs(dx) * 1.5;
    if (!horizontal && !vertical) return;
    swiped = true;               // the click that may follow is not a tap
    setTimeout(() => { swiped = false; }, 400);
    // Like a carousel: drag left for the next effect, up for the next variant.
    if (horizontal) setEffect(currentIndex() + (dx < 0 ? 1 : -1));
    else cycleVariant(dy < 0 ? 1 : -1);
  });
}

const TOUCH_SWIPE_PX = 40;
let swipeStart = null;
let swiped = false;
