"use strict";

/* ========== state ========== */
const STRINGS = { E2: 82.41, A2: 110.00, D3: 146.83, G3: 196.00, B3: 246.94, E4: 329.63 };
const NAMES = ["A", "A♯", "B", "C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯"];
const SCALE_MM = 650, NUT = 45, BRIDGE = 955, SPAN = BRIDGE - NUT;
const DEFAULTS = { string: "E2", pos: 0, tension: 100, gauge: 100, force: 80, decay: 65, bright: 55, amp: 100, snap: false, guides: true };
const S = Object.assign({ sound: true }, DEFAULTS);
const SLIDERS = [["tensionSlider", "tension"], ["gaugeSlider", "gauge"], ["forceSlider", "force"], ["decaySlider", "decay"], ["brightSlider", "bright"], ["ampSlider", "amp"]];
const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const $ = id => document.getElementById(id);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

const openFreq = () => STRINGS[S.string] * Math.sqrt(S.tension / S.gauge);
const curFreq = () => openFreq() / (1 - S.pos / 100);
const fretToPos = n => (1 - Math.pow(2, -n / 12)) * 100;
const posToFret = p => Math.round(-12 * Math.log2(1 - p / 100));
const fretX = n => NUT + (1 - Math.pow(2, -n / 12)) * SPAN;

function noteInfo(f) {
  const n = Math.round(12 * Math.log2(f / 440));
  // n counts semitones from A4, but octave numbers change at C, 9 semitones below A
  const octave = 4 + Math.floor((n + 9) / 12);
  const exact = 440 * Math.pow(2, n / 12);
  return { name: NAMES[((n % 12) + 12) % 12] + octave, cents: Math.round(1200 * Math.log2(f / exact)) };
}

/* ========== audio (Karplus-Strong) ========== */
let AC = null, master = null;
const active = [];

function ensureCtx() {
  if (AC) return;
  const Ctor = window.AudioContext || window.webkitAudioContext;
  if (!Ctor) return;
  AC = new Ctor();
  master = AC.createGain();
  master.gain.value = S.sound ? 0.9 : 0;
  master.connect(AC.destination);
}

function renderPluck(freq) {
  const sr = AC.sampleRate, len = Math.floor(sr * 2.6);
  const buf = AC.createBuffer(1, len, sr), out = buf.getChannelData(0);
  const N = Math.max(2, Math.round(sr / freq));
  const line = new Float32Array(N);
  const bIn = 0.35 + 0.65 * (S.bright / 100);
  let lp = 0;
  for (let i = 0; i < N; i++) {
    lp += (Math.random() * 2 - 1 - lp) * bIn;
    line[i] = lp;
  }
  const damp = 0.990 + (S.decay / 100) * 0.0095;
  const b = 0.25 + 0.75 * (S.bright / 100);
  let idx = 0, peak = 0;
  for (let i = 0; i < len; i++) {
    const cur = line[idx], nxt = line[(idx + 1) % N];
    out[i] = cur;
    peak = Math.max(peak, Math.abs(cur));
    line[idx] = damp * (b * cur + (1 - b) * 0.5 * (cur + nxt));
    idx = (idx + 1) % N;
  }
  const g = (0.25 + 0.75 * (S.force / 100)) / (peak || 1);
  for (let i = 0; i < len; i++) out[i] *= g;
  const fade = Math.floor(sr * 0.12);
  for (let i = 0; i < fade; i++) out[len - 1 - i] *= i / fade;
  return buf;
}

let ampEnv = 0;

function pluck(freq) {
  freq = freq || curFreq();
  ampEnv = 1;
  if (!S.sound) return;
  ensureCtx();
  if (!AC) return;
  if (AC.state === "suspended") AC.resume();
  const src = AC.createBufferSource();
  src.buffer = renderPluck(freq);
  const lp = AC.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.value = 2400 + (S.bright / 100) * 7200;
  src.connect(lp);
  lp.connect(master);
  src.start();
  active.push(src);
  if (active.length > 6) active.shift().stop();
  src.onended = () => {
    const i = active.indexOf(src);
    if (i > -1) active.splice(i, 1);
  };
}

function encodeWAV(buf) {
  const d = buf.getChannelData(0), sr = buf.sampleRate, n = d.length;
  const ab = new ArrayBuffer(44 + n * 2), v = new DataView(ab);
  const ws = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  ws(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); ws(8, "WAVE"); ws(12, "fmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  ws(36, "data"); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const s = clamp(d[i], -1, 1);
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
  }
  return new Blob([ab], { type: "audio/wav" });
}

/* ========== draw the two necks ========== */
const svgNS = "http://www.w3.org/2000/svg";
function el(tag, attrs, parent) {
  const e = document.createElementNS(svgNS, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  parent.appendChild(e);
  return e;
}

function inlayDots(parent, y) {
  [3, 5, 7, 9, 12, 15, 17, 19, 21, 24].forEach(n => {
    const cx = (fretX(n - 1) + fretX(n)) / 2;
    (n % 12 === 0 ? [cx - 9, cx + 9] : [cx]).forEach(x => el("circle", { class: "dot", cx: x, cy: y, r: 5 }, parent));
  });
}

const labFrets = $("labFrets");
for (let n = 1; n <= 24; n++) {
  el("line", { class: "fretline", x1: fretX(n), y1: 60, x2: fretX(n), y2: 200 }, labFrets);
}
inlayDots(labFrets, 185);

const fretSvg = $("fretSvg");
el("rect", { class: "board", x: 20, y: 40, width: 960, height: 130 }, fretSvg);
const fretHi = el("rect", { class: "fret-hi", x: NUT, y: 41, width: 0, height: 128 }, fretSvg);
for (let n = 0; n <= 24; n++) {
  const x = fretX(n);
  el("line", { class: "fretline", x1: x, y1: 40, x2: x, y2: 170 }, fretSvg);
  if ([0, 3, 5, 7, 9, 12, 15, 19, 24].includes(n)) el("text", { x: n === 0 ? x : (fretX(n - 1) + x) / 2, y: 28, "text-anchor": "middle" }, fretSvg).textContent = n;
}
inlayDots(fretSvg, 140);
el("line", { x1: NUT, y1: 105, x2: BRIDGE, y2: 105, stroke: "#222", "stroke-width": 2.5 }, fretSvg);
const fretMarker = el("circle", { class: "finger", cx: NUT, cy: 105, r: 10 }, fretSvg);
for (let n = 0; n <= 24; n++) {
  const x0 = n === 0 ? 20 : fretX(n - 1);
  const x1 = n === 0 ? NUT + 8 : fretX(n);
  const zone = el("rect", { class: "fret-zone", x: x0, y: 40, width: x1 - x0, height: 130 }, fretSvg);
  zone.addEventListener("click", () => {
    setPos(fretToPos(n));
    showFretInfo(n);
    pluck();
  });
}

function showFretInfo(n) {
  const length = SCALE_MM * Math.pow(2, -n / 12);
  const f = openFreq() * Math.pow(2, n / 12);
  $("fretReadout").textContent = "Fret " + n + (n === 0 ? " (open)" : "") + ": " + length.toFixed(1) + " mm vibrating, " + f.toFixed(2) + " Hz, " + noteInfo(f).name;
}

for (let n = 1; n <= 24; n++) {
  const gap = SCALE_MM * (Math.pow(2, -(n - 1) / 12) - Math.pow(2, -n / 12));
  const widest = SCALE_MM * (1 - Math.pow(2, -1 / 12));
  const bar = document.createElement("button");
  bar.type = "button";
  bar.className = "gap-bar";
  bar.style.height = (gap / widest * 100) + "%";
  bar.setAttribute("aria-label", "Gap before fret " + n);
  bar.addEventListener("click", () => { $("gapReadout").textContent = "Gap before fret " + n + ": " + gap.toFixed(1) + " mm"; });
  $("gapChart").appendChild(bar);
}

/* ========== keep the screen up to date ========== */
const posSlider = $("posSlider");
let hashTimer = null;

function scheduleHash() {
  clearTimeout(hashTimer);
  hashTimer = setTimeout(() => {
    const p = new URLSearchParams({ p: S.pos.toFixed(1), s: S.string, t: S.tension, g: S.gauge });
    history.replaceState(null, "", "#" + p.toString());
  }, 350);
}

function setPos(v, fromScale) {
  if (!fromScale) stopScale();
  v = clamp(v, 0, 90);
  if (S.snap) v = fretToPos(clamp(posToFret(v), 0, 24));
  S.pos = v;
  updateUI();
  scheduleHash();
}

function syncControls() {
  posSlider.value = S.pos;
  $("stringSel").value = S.string;
  SLIDERS.forEach(([id, key]) => { $(id).value = S[key]; });
  $("snapTgl").checked = S.snap;
  $("guidesTgl").checked = S.guides;
}

function updateUI() {
  const rem = 1 - S.pos / 100;
  const f0 = openFreq();
  const f = curFreq();
  const note = noteInfo(f);
  const fx = NUT + (S.pos / 100) * SPAN;
  const fret = clamp(posToFret(S.pos), 0, 24);
  const nearFret = Math.abs(fretToPos(fret) - S.pos) < 0.35;

  posSlider.value = S.pos;
  $("posOut").textContent = S.pos.toFixed(1) + "%";
  SLIDERS.forEach(([id, key]) => { $(id.replace("Slider", "Out")).textContent = S[key] + "%"; });

  $("freqVal").textContent = f.toFixed(1);
  $("noteVal").textContent = note.name;
  $("centsVal").textContent = (note.cents >= 0 ? "+" : "") + note.cents;
  $("ratioVal").textContent = "×" + (1 / rem).toFixed(2);
  $("lenLbl").textContent = "vibrating: " + Math.round(SCALE_MM * rem) + " mm";
  $("fingerLbl").textContent = nearFret ? "fret " + fret : S.pos.toFixed(1) + "%";

  $("deadStr").setAttribute("x2", fx);
  $("fingerG").setAttribute("transform", "translate(" + fx + ",0)");
  labFrets.style.display = S.guides ? "" : "none";

  $("barOpen").style.width = clamp(Math.sqrt(f0 / 13200) * 100, 1.5, 100) + "%";
  $("barPressed").style.width = clamp(Math.sqrt(f / 13200) * 100, 1.5, 100) + "%";
  $("barOpenVal").textContent = f0.toFixed(1) + " Hz";
  $("barPressedVal").textContent = f.toFixed(1) + " Hz";

  fretMarker.setAttribute("cx", fx);
  const hx0 = fret === 0 ? NUT : fretX(fret - 1);
  fretHi.setAttribute("x", hx0);
  fretHi.setAttribute("width", fretX(fret) - hx0);

  $("liveL").textContent = "Now: L = " + Math.round(SCALE_MM * rem) + " mm, f = " + f.toFixed(1) + " Hz";
  $("liveT").textContent = "Now: tension ×" + (S.tension / 100).toFixed(2) + ", pitch ×" + Math.sqrt(S.tension / 100).toFixed(2);
  $("liveM").textContent = "Now: mass ×" + (S.gauge / 100).toFixed(2) + ", pitch ×" + (1 / Math.sqrt(S.gauge / 100)).toFixed(2);

  updateHuntMeter(1 / rem);
}

/* ========== dragging the finger ========== */
const stringSvg = $("stringSvg");
let dragging = false;

function posFromEvent(e) {
  const r = stringSvg.getBoundingClientRect();
  const x = (e.clientX - r.left) / r.width * 1000;
  return clamp((x - NUT) / SPAN * 100, 0, 90);
}
stringSvg.addEventListener("pointerdown", e => {
  dragging = true;
  stringSvg.setPointerCapture(e.pointerId);
  setPos(posFromEvent(e));
});
stringSvg.addEventListener("pointermove", e => { if (dragging) setPos(posFromEvent(e)); });
stringSvg.addEventListener("pointerup", () => {
  if (!dragging) return;
  dragging = false;
  pluck();
});
stringSvg.addEventListener("pointercancel", () => { dragging = false; });

/* ========== controls ========== */
posSlider.addEventListener("input", () => setPos(parseFloat(posSlider.value)));
$("stringSel").addEventListener("change", e => {
  S.string = e.target.value;
  updateUI();
  showFretInfo(clamp(posToFret(S.pos), 0, 24));
  scheduleHash();
  pluck();
});
SLIDERS.forEach(([id, key]) => {
  $(id).addEventListener("input", e => {
    S[key] = parseInt(e.target.value, 10);
    updateUI();
    scheduleHash();
  });
});
$("snapTgl").addEventListener("change", e => { S.snap = e.target.checked; setPos(S.pos); });
$("guidesTgl").addEventListener("change", e => { S.guides = e.target.checked; updateUI(); });
$("pluckBtn").addEventListener("click", () => pluck());
$("heroPluck").addEventListener("click", () => {
  setPos(0);
  pluck();
  $("lab").scrollIntoView();
});
$("resetBtn").addEventListener("click", () => {
  stopScale();
  Object.assign(S, DEFAULTS);
  syncControls();
  updateUI();
  showFretInfo(0);
  scheduleHash();
  $("status").textContent = "Reset to the open low E string.";
});
$("randBtn").addEventListener("click", () => {
  stopScale();
  S.tension = 50 + Math.round(Math.random() * 150);
  S.gauge = 60 + Math.round(Math.random() * 100);
  S.bright = 20 + Math.round(Math.random() * 70);
  syncControls();
  setPos(5 + Math.random() * 70);
  pluck();
});
$("exportBtn").addEventListener("click", () => {
  ensureCtx();
  if (!AC) {
    $("status").textContent = "This browser does not support audio.";
    return;
  }
  const f = curFreq();
  const a = document.createElement("a");
  a.href = URL.createObjectURL(encodeWAV(renderPluck(f)));
  a.download = "git-guitarist-" + noteInfo(f).name.replace("♯", "s") + "-" + f.toFixed(1) + "Hz.wav";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  $("status").textContent = "Saved " + a.download;
});

function setSound(on) {
  S.sound = on;
  if (master) master.gain.value = on ? 0.9 : 0;
  $("soundBtn").setAttribute("aria-pressed", String(on));
  $("soundBtn").textContent = on ? "Sound: on" : "Sound: off";
}
$("soundBtn").addEventListener("click", () => setSound(!S.sound));

/* ========== octave hunt ========== */
const TARGETS = [
  { r: 2, label: "one octave up" },
  { r: 3, label: "an octave and a fifth up" },
  { r: 4, label: "two octaves up" }
];
let round = 0, attempts = 0, huntOver = false, best = null;
try { best = parseInt(localStorage.getItem("stringlab-best"), 10) || null; } catch (e) {}

function updateHuntMeter(ratio) {
  $("meterNeedle").style.left = clamp(Math.log(ratio) / Math.log(4) * 100, 0, 100) + "%";
  if (huntOver) return;
  const t = TARGETS[round];
  $("meterTarget").style.left = (Math.log(t.r) / Math.log(4) * 100) + "%";
  const cents = Math.round(1200 * Math.log2(ratio / t.r));
  $("centsChip").textContent = (cents >= 0 ? "+" : "") + cents + " cents from the target";
}

function setRound() {
  const t = TARGETS[round];
  $("targetChip").textContent = "Target: ×" + t.r + " (" + t.label + ")";
  $("roundVal").textContent = round + 1;
  $("huntMsg").textContent = "";
  updateHuntMeter(1 / (1 - S.pos / 100));
}

$("lockBtn").addEventListener("click", () => {
  if (huntOver) return;
  attempts++;
  $("attemptsVal").textContent = attempts;
  const ratio = 1 / (1 - S.pos / 100);
  const t = TARGETS[round];
  const cents = Math.round(1200 * Math.log2(ratio / t.r));
  pluck();
  if (Math.abs(cents) > 25) {
    $("huntMsg").textContent = cents < 0
      ? Math.abs(cents) + " cents too low. Move your finger toward the bridge."
      : cents + " cents too high. Move your finger toward the nut.";
    return;
  }
  $("huntMsg").textContent = "Correct. You pressed at " + S.pos.toFixed(1) + "%.";
  round++;
  if (round < TARGETS.length) {
    $("lockBtn").disabled = true;
    setTimeout(() => { $("lockBtn").disabled = false; setRound(); }, 1500);
    return;
  }
  huntOver = true;
  if (!best || attempts < best) {
    best = attempts;
    try { localStorage.setItem("stringlab-best", String(best)); } catch (e) {}
  }
  $("bestVal").textContent = best;
  $("finalScore").textContent = "Attempts: " + attempts + ". Your best: " + best + ".";
  $("huntPlay").hidden = true;
  $("huntDone").hidden = false;
});

$("hearTargetBtn").addEventListener("click", () => {
  if (huntOver) return;
  const f0 = openFreq();
  pluck(f0);
  setTimeout(() => pluck(f0 * TARGETS[round].r), 500);
});

$("huntRestart").addEventListener("click", () => {
  round = 0;
  attempts = 0;
  huntOver = false;
  $("attemptsVal").textContent = "0";
  $("huntDone").hidden = true;
  $("huntPlay").hidden = false;
  setRound();
});

/* ========== scale player ========== */
const SCALE_FRETS = [0, 2, 3, 5, 7, 8, 10, 12];
let scaleTimer = null, scaleIdx = 0;

function stopScale() {
  clearTimeout(scaleTimer);
  scaleTimer = null;
  scaleIdx = 0;
  $("scaleBtn").textContent = "Play the E minor scale";
  $("scaleStatus").textContent = "Frets 0, 2, 3, 5, 7, 8, 10, 12";
}

function stepScale() {
  if (scaleIdx >= SCALE_FRETS.length) {
    stopScale();
    return;
  }
  const n = SCALE_FRETS[scaleIdx];
  setPos(fretToPos(n), true);
  showFretInfo(n);
  pluck();
  $("scaleStatus").textContent = "Playing fret " + n;
  scaleIdx++;
  scaleTimer = setTimeout(stepScale, 430);
}

$("scaleBtn").addEventListener("click", () => {
  if (scaleTimer) {
    stopScale();
    return;
  }
  // the scale is an E minor scale only on an E string
  if (S.string !== "E2" && S.string !== "E4") S.string = "E2";
  $("stringSel").value = S.string;
  $("scaleBtn").textContent = "Stop";
  stepScale();
});

/* ========== keyboard ========== */
window.addEventListener("keydown", e => {
  if (["input", "select", "textarea", "button"].includes(e.target.tagName.toLowerCase())) return;
  const dir = e.code === "ArrowLeft" ? -1 : e.code === "ArrowRight" ? 1 : 0;
  if (e.code === "Space") {
    e.preventDefault();
    pluck();
  } else if (dir) {
    e.preventDefault();
    // with snapping on, small steps would snap straight back, so move by frets
    if (S.snap) setPos(fretToPos(clamp(posToFret(S.pos) + dir * (e.shiftKey ? 3 : 1), 0, 24)));
    else setPos(S.pos + dir * (e.shiftKey ? 5 : 0.5));
  } else if (e.code === "KeyM") {
    setSound(!S.sound);
  }
});

/* ========== string animation ========== */
let phase = 0, last = performance.now();

function tick(t) {
  const dt = clamp((t - last) / 1000, 0, 0.05);
  last = t;
  const rem = 1 - S.pos / 100;
  phase += Math.PI * 2 * clamp(curFreq() / 45, 1.2, 14) * dt;
  ampEnv *= Math.exp(-dt / (0.5 + (S.decay / 100) * 1.6));
  const A = (reduced ? 0 : ampEnv) * (S.amp / 100) * 26 * (0.35 + 0.65 * rem);
  const fx = NUT + (S.pos / 100) * SPAN;
  let d = "M" + fx.toFixed(1) + ",130";
  for (let i = 1; i <= 56; i++) {
    const u = i / 56;
    const y = 130 + A * Math.sin(Math.PI * u) * Math.sin(phase + u * 0.6)
                  + A * 0.18 * Math.sin(2 * Math.PI * u) * Math.sin(phase * 2.02);
    d += "L" + (fx + (BRIDGE - fx) * u).toFixed(1) + "," + y.toFixed(1);
  }
  $("liveStr").setAttribute("d", d);
  requestAnimationFrame(tick);
}

/* ========== start: restore a shared link ========== */
const params = new URLSearchParams(location.hash.slice(1));
if (params.has("p")) S.pos = clamp(parseFloat(params.get("p")) || 0, 0, 90);
if (STRINGS[params.get("s")]) S.string = params.get("s");
if (params.has("t")) S.tension = clamp(parseInt(params.get("t"), 10) || 100, 25, 400);
if (params.has("g")) S.gauge = clamp(parseInt(params.get("g"), 10) || 100, 25, 400);

syncControls();
$("bestVal").textContent = best || "none yet";
stopScale();
setRound();
updateUI();
showFretInfo(clamp(posToFret(S.pos), 0, 24));
requestAnimationFrame(tick);
