// The on-screen chrome outside the canvas: the status pill, the demo badge
// and the row of effect chips.

const statusEl = document.getElementById("status");
export const badgeEl = document.getElementById("badge");
export const hintEl = document.getElementById("hint");
export const fireEl = document.getElementById("fire");

export const FRAME_HINT = "Show both hands — thumb + index like a picture frame 🤳";

// Shows `text` in the status pill until replaced; null hides it.
export function setStatus(text) {
  if (text === null) { statusEl.classList.add("hidden"); return; }
  statusEl.textContent = text;
  statusEl.classList.remove("hidden");
}

// The loading panel under the status pill: one entry for the camera and for
// each model that has been asked for, with a spinner, a green dot or a red
// one. It shows while anything is loading and bows out once all of it is up.
const modelsEl = document.getElementById("models");
const LOAD_LABELS = { camera: "Camera", hands: "Hand tracker", face: "Face tracker", mask: "Person mask" };
const LOAD_WORDS = { loading: "loading", ready: "ready", error: "failed" };
let modelsTimer = 0;
export function showLoadState(state) {
  if (!modelsEl) return;
  const keys = Object.keys(LOAD_LABELS).filter((k) => state[k] !== "idle");
  modelsEl.replaceChildren(...keys.map((k) => {
    const el = document.createElement("span");
    el.className = `m ${state[k]}`;
    el.textContent = LOAD_LABELS[k];
    el.setAttribute("aria-label", `${LOAD_LABELS[k]}: ${LOAD_WORDS[state[k]]}`);
    return el;
  }));
  clearTimeout(modelsTimer);
  if (keys.some((k) => state[k] === "loading")) {
    modelsEl.classList.remove("hidden");
  } else {
    // All up: stay long enough to be read. A failure stays longer.
    const failed = keys.some((k) => state[k] === "error");
    if (failed) modelsEl.classList.remove("hidden");
    modelsTimer = setTimeout(() => modelsEl.classList.add("hidden"), failed ? 6000 : 1500);
  }
}

// Shows `text` for `ms`, then hides the pill.
let flashTimer = 0;
export function flashStatus(text, ms = 1600) {
  setStatus(text);
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => setStatus(null), ms);
}
