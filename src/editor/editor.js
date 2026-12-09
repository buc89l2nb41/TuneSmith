// TuneSmith 에디터 (DAW 모양): 프로젝트 창(트랙·파트·눈금자·구간·화음), 키 에디터(피아노롤), 믹서, 분석.
// 곡 설계를 고치면 서버가 실제 악기 샘플로 다시 연주하고, 화면은 바로 들려주고 보여 줍니다.
const $ = (id) => document.getElementById(id);
const COLORS = ["#e07a5f", "#e0a84a", "#d6cd58", "#8cc65c", "#4fbf9a", "#4fb3d9", "#6d90e3", "#a283e3", "#d672c4", "#c9c9c9", "#e39a9a", "#9fd3c7"];
const SEC_COLORS = ["#5aa0d8", "#d8945a", "#78c27a", "#c77ad8", "#d8c85a", "#5ad0c4", "#d86a6a", "#9a9ad8"];
const ROLE_KO = { melody: "멜로디", counter: "대선율", pad: "패드", chords: "화음", arpeggio: "아르페지오", strum: "스트럼", bass: "베이스", drums: "드럼", ostinato: "오스티나토" };
const DRUM_KO = {
  35: "킥 2", 36: "킥", 37: "림", 38: "스네어", 39: "박수", 40: "스네어 2", 41: "플로어 탐 낮음", 42: "하이햇 닫힘", 43: "플로어 탐 높음",
  44: "하이햇 페달", 45: "탐 낮음", 46: "하이햇 열림", 47: "탐 중저", 48: "탐 중고", 49: "크래시", 50: "탐 높음", 51: "라이드", 52: "차이나",
  53: "라이드 벨", 54: "탬버린", 55: "스플래시", 56: "카우벨", 57: "크래시 2", 58: "비브라슬랩", 59: "라이드 2", 60: "봉고 높음", 61: "봉고 낮음",
  62: "콩가 뮤트", 63: "콩가 높음", 64: "콩가 낮음", 65: "팀발레 높음", 66: "팀발레 낮음", 67: "아고고 높음", 68: "아고고 낮음", 69: "카바사",
  70: "마라카스", 71: "휘슬 짧게", 72: "휘슬 길게", 73: "귀로 짧게", 74: "귀로 길게", 75: "클라베스", 76: "우드블록 높음", 77: "우드블록 낮음",
  78: "쿠이카 뮤트", 79: "쿠이카 열림", 80: "트라이앵글 뮤트", 81: "트라이앵글",
};
const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const MODES = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10], dorian: [0, 2, 3, 5, 7, 9, 10], mixolydian: [0, 2, 4, 5, 7, 9, 10], lydian: [0, 2, 4, 6, 7, 9, 11], phrygian: [0, 1, 3, 5, 7, 8, 10], harmonic: [0, 2, 3, 5, 7, 8, 11],
  // 북인도 타트 (src/core/theory.js와 같음)
  bilawal: [0, 2, 4, 5, 7, 9, 11], yaman: [0, 2, 4, 6, 7, 9, 11], khamaj: [0, 2, 4, 5, 7, 9, 10], kafi: [0, 2, 3, 5, 7, 9, 10], asavari: [0, 2, 3, 5, 7, 8, 10],
  bhairavi: [0, 1, 3, 5, 7, 8, 10], bhairav: [0, 1, 4, 5, 7, 8, 11], todi: [0, 1, 3, 6, 7, 8, 11], purvi: [0, 1, 4, 6, 7, 8, 11], marwa: [0, 1, 4, 6, 7, 9, 11] };
const TH = 52; // 트랙 높이(px)
const nameOf = (p) => NAMES[p % 12] + (Math.floor(p / 12) - 1);
function noteToMidi(s) {
  const m = /^([A-Ga-g])([#b]*)(-?\d)$/.exec(String(s).trim());
  if (!m) return null;
  let pc = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[m[1].toUpperCase()];
  for (const a of m[2]) pc += a === "#" ? 1 : -1;
  return pc + 12 * (Number(m[3]) + 1);
}
function scaleSet(keyText) {
  const m = /^\s*([A-Ga-g][#b]?)\s*(\w+)?/.exec(keyText || "C major");
  const t = m ? noteToMidi(m[1] + "4") % 12 : 0;
  const mode = (m?.[2] || "major").toLowerCase();
  const iv = MODES[mode] || MODES[mode.replace(/minor$/, "")] || (mode.startsWith("m") && mode !== "mixolydian" ? MODES.minor : MODES.major);
  return new Set(iv.map((i) => (t + i) % 12));
}
const round4 = (v) => Math.round(v * 10000) / 10000;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

let META = null;
let songName = null;
let song = null;
let savedJson = "";
const R = { A: null, B: null }; // { result, buffer, peaks, spectro }
let which = "B";
const solo = new Set();
let renderSeq = 0, renderTimer = null;
const V = { sel: 0, keySec: null, tool: "select", snap: 0.5, x0: 0, ppb: 0, fit: true, cycle: { on: false, a: 0, b: 0 } };
const undoStack = [], redoStack = [];
let lastSnap = "";

// ---------------------------------------------------------------- 오디오
const ctx = new AudioContext();
const gain = ctx.createGain();
const analyser = ctx.createAnalyser();
analyser.fftSize = 4096;
analyser.smoothingTimeConstant = 0.75;
gain.connect(analyser).connect(ctx.destination);
gain.gain.value = 0.8;
let src = null, startedAt = 0, startOffset = 0, playing = false, loopSec = null;
let stemSrcs = []; // M/S가 켜져 있으면 트랙별 소리(스템)를 따로 틀고 트랙마다 이득으로 켜고 끔
const needStems = () => !!song && (solo.size > 0 || song.tracks.some((t) => t.mute));
const audible = (t) => !t.mute && (!solo.size || solo.has(t.id));

const cur = () => R[which] || R.B || R.A;
const spbNow = () => cur()?.result?.spb || 60 / (song?.bpm || 100);
function position() {
  const r = cur();
  if (!r?.buffer) return 0;
  if (!playing) return startOffset;
  let p = ctx.currentTime - startedAt + startOffset;
  if (loopSec) { const [a, b] = loopSec; if (p >= b) p = a + ((p - a) % (b - a)); }
  return Math.min(p, r.buffer.duration);
}
const posBeats = () => position() / spbNow();
function stopSrc() {
  if (src) { src.onended = null; try { src.stop(); } catch {} src.disconnect(); src = null; }
  for (const s of stemSrcs) { try { s.src.stop(); } catch {} s.src.disconnect(); s.g.disconnect(); }
  stemSrcs = [];
}
function startAt(offset) {
  const r = cur();
  if (!r?.buffer) return;
  stopSrc();
  const d = r.buffer.duration, spb = r.result.spb;
  const useStems = needStems() && r.stems;
  if (needStems() && !r.stems) ensureStems(r);
  const make = (buffer) => { const s = ctx.createBufferSource(); s.buffer = buffer; return s; };
  src = make(r.buffer);
  loopSec = null;
  let loopOn = false;
  if (V.cycle.on && V.cycle.b > V.cycle.a) {
    loopSec = [Math.min(V.cycle.a * spb, d - 0.05), Math.min(V.cycle.b * spb, d)];
    loopOn = true;
    if (offset < loopSec[0] || offset >= loopSec[1]) offset = loopSec[0];
  } else if (r.result.loop) { loopOn = true; loopSec = [0, d]; }
  const setLoop = (s) => { if (loopOn) { s.loop = true; s.loopStart = loopSec[0]; s.loopEnd = loopSec[1]; } };
  setLoop(src);
  const off = clamp(offset, 0, d - 0.01);
  if (useStems) {
    // 트랙별 소리를 같은 시각에 틀고, 끈 트랙은 이득 0
    const at = ctx.currentTime + 0.02;
    for (const t of song.tracks) {
      const buf = r.stems[t.id];
      if (!buf) continue;
      const s = make(buf), g = ctx.createGain();
      setLoop(s);
      g.gain.value = audible(t) ? 1 : 0;
      s.connect(g).connect(gain);
      s.start(at, off);
      stemSrcs.push({ id: t.id, src: s, g });
    }
    const z = ctx.createGain(); z.gain.value = 0; // 전체 소리는 길이·끝 알림용으로만 (들리지 않게)
    src.connect(z).connect(gain);
    src.start(at, off);
  } else {
    src.connect(gain);
    src.start(0, off);
  }
  startedAt = ctx.currentTime + (useStems ? 0.02 : 0); startOffset = off;
  src.onended = () => { if (playing && !src?.loop) { playing = false; startOffset = 0; stopSrc(); setPlayUi(); } };
}
/** 트랙별 소리를 한 번 받아 둠 (그 소리를 만든 곡 상태마다 한 번) */
function ensureStems(r) {
  if (!r || r.stemsP) return;
  busy(true, "트랙별 소리를 준비하는 중…");
  r.stemsP = (async () => {
    try {
      const { stems } = await post("/api/stems", { song: r.song, gain: r.result.masterGain ?? 1 });
      const out = {};
      await Promise.all(stems.map(async (s) => { out[s.id] = await ctx.decodeAudioData(await (await fetch(s.url)).arrayBuffer()); }));
      r.stems = out;
      busy(false, "");
      if (cur() === r && playing && needStems()) startAt(position());
    } catch (e) { r.stemsP = null; busy(false, ""); toast("트랙별 소리를 만들지 못했습니다: " + e.message, "err", 5000); }
  })();
}
/** M/S를 바꿨을 때: 다시 연주하지 않고 듣는 소리만 바꿈 */
function applyMuteSolo() {
  const r = cur();
  if (!r) return;
  if (needStems() && !r.stems) { ensureStems(r); return; }
  if (!playing) return;
  if (stemSrcs.length && needStems()) { for (const s of stemSrcs) { const t = song.tracks.find((x) => x.id === s.id); s.g.gain.setTargetAtTime(t && audible(t) ? 1 : 0, ctx.currentTime, 0.01); } }
  else startAt(position()); // 전체 소리 ↔ 트랙별 소리 바꾸기
}
function setPlayUi() { $("playBtn").classList.toggle("on", playing); $("playBtn").title = playing ? "멈춤 (Space)" : "재생 (Space)"; }
async function play() { await ctx.resume(); playing = true; startAt(startOffset); setPlayUi(); }
function stop() { startOffset = position(); playing = false; stopSrc(); setPlayUi(); }
function seek(t) { startOffset = Math.max(0, t); if (playing) startAt(startOffset); drawAll(); }
function switchAB(w) {
  if (w === which || !R[w]) return;
  const t = position();
  const from = cur()?.buffer?.duration || 1;
  which = w;
  const to = R[w].buffer.duration;
  const nt = Math.abs(from - to) < 0.01 ? t : (t / from) * to; // 템포가 바뀌었으면 같은 비율 위치로
  startOffset = nt;
  if (playing) startAt(nt);
  $("abA").classList.toggle("on", w === "A");
  $("abB").classList.toggle("on", w === "B");
  drawAll();
}

// ---------------------------------------------------------------- 서버
const api = async (url, opts) => { const r = await fetch(url, opts); const j = await r.json(); if (!r.ok) throw new Error(j.error || r.statusText); return j; };
const post = (url, data) => api(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
const FAM_KO = { organ: "오르간", ensemble: "합주", ethnic: "민속 악기", other: "기타 소리", keys: "건반", mallet: "타악 건반", guitar: "기타", bass: "베이스", strings: "현악", voice: "목소리", brass: "금관", reed: "리드", pipe: "관악", synth: "신스", perc: "타악기", sfx: "효과음", drums: "드럼" };
function famOf(t) { if (t.role === "drums" || t.instrument === "drums") return "drums"; return META.instruments.find((x) => x.name === t.instrument)?.family || "keys"; }
const icon = (id, cls = "i") => `<svg class="${cls}"><use href="#${id}"/></svg>`;
const famIcon = (t) => icon("f-" + famOf(t));
// 화면 아래 알림. kind: "" | "ok" | "err"
function toast(text, kind = "", ms = 2800) {
  const d = document.createElement("div");
  d.className = "toast " + kind;
  d.innerHTML = (kind === "err" ? icon("i-alert") : kind === "ok" ? icon("i-check") : "") + `<span></span>`;
  d.querySelector("span").textContent = text;
  $("toasts").appendChild(d);
  setTimeout(() => { d.classList.add("out"); setTimeout(() => d.remove(), 250); }, ms);
}
// 연주하는 동안: 도구 막대 아래 흐르는 띠 + 프로젝트 창 오른쪽 위 알약
function busy(on, text = "새 소리를 만드는 중…") {
  $("busyBar").classList.toggle("on", on);
  const p = $("renderPill");
  clearTimeout(busy.t);
  if (on) { p.className = "on"; p.textContent = text; }
  else if (text) { p.className = "on done"; p.textContent = text; busy.t = setTimeout(() => (p.className = ""), 1600); }
  else p.className = "";
}
function status(text, cls = "") { const s = $("status"); s.textContent = text; s.className = "status " + cls; }

// 연주는 늘 모든 트랙을 넣고 합니다. M/S는 트랙별 소리로 듣는 쪽에서만 적용합니다(내보내기에는 곡의 mute가 그대로 들어감).
function songForRender() {
  const s = structuredClone(song);
  for (const t of s.tracks) delete t.mute;
  return s;
}
async function renderNow(asA = false) {
  const seq = ++renderSeq;
  status("연주하는 중…", "busy");
  const first = !R.B;
  busy(true, first ? "곡을 연주하는 중…" : "새 소리를 만드는 중…");
  const t0 = performance.now();
  try {
    const sent = songForRender();
    const result = await post("/api/render", { song: sent });
    if (seq !== renderSeq) return;
    showChecks(result);
    if (!result.wavUrl) { busy(false, ""); status(`곡 설계 오류 ${result.errors?.length || 0}개 — 검사 탭을 보세요`, "err"); toast(`곡 설계에 오류가 ${result.errors?.length || 0}개 있습니다. 검사 탭을 보세요`, "err"); return; }
    const bytes = await (await fetch(result.wavUrl)).arrayBuffer();
    const buffer = await ctx.decodeAudioData(bytes);
    if (seq !== renderSeq) return;
    const entry = { result, buffer, peaks: peaks(buffer), spectro: spectrogram(buffer), song: sent, stems: null, stemsP: null };
    if (asA || !R.A) R.A = entry;
    if (!asA) {
      const t = position();
      R.B = entry;
      if (which === "B" && playing) startAt(Math.min(t, buffer.duration - 0.01));
    }
    if (needStems()) ensureStems(entry);
    const ms = Math.round(performance.now() - t0);
    busy(false, first ? "" : `새 소리로 바꿨습니다 · ${(ms / 1000).toFixed(1)}초`);
    status(`연주 ${result.measures.renderMs}ms · 전체 ${ms}ms`);
    $("sbInfo").textContent = `${result.seconds.toFixed(1)}초 · ${result.measures.lufs} LUFS · 피크 ${result.measures.truePeakDb} dBTP · 44.1kHz 스테레오 · ${result.loop ? "루프" : "한 번"}`;
    loadKeyNotes();
    buildMixer();
    refreshMelodyBox();
    drawAll();
  } catch (e) { if (seq === renderSeq) { busy(false, ""); status("오류: " + e.message, "err"); toast("연주하지 못했습니다: " + e.message, "err", 5000); } }
}
function changed({ immediate = false, noUndo = false, noRender = false } = {}) {
  const now = JSON.stringify(song);
  if (!noUndo && lastSnap && now !== lastSnap) { undoStack.push(lastSnap); if (undoStack.length > 200) undoStack.shift(); redoStack.length = 0; }
  lastSnap = now;
  $("json").value = JSON.stringify(song, null, 2);
  $("saveBtn").classList.toggle("dirty", now !== savedJson);
  if (noRender) return;
  clearTimeout(renderTimer);
  renderTimer = setTimeout(() => renderNow(), immediate ? 0 : 350);
}
function undoRedo(from, to) {
  if (!from.length) return;
  to.push(JSON.stringify(song));
  song = JSON.parse(from.pop());
  lastSnap = JSON.stringify(song);
  refreshAll();
  changed({ immediate: true, noUndo: true });
}

// 곡 목록: 내 곡 / 게임마다 / 예시로 묶어서 보여 줍니다
let SONGS = [], GAMES = [];
const songInfo = (name) => SONGS.find((x) => x.name === name);
async function loadSongList(select) {
  const list = await api("/api/songs");
  SONGS = list;
  const opt = (s) => `<option value="${s.name}">${esc(s.title)} (${s.name})</option>`;
  const groups = [["내 곡", list.filter((s) => s.kind === "mine")]];
  for (const g of [...new Set(list.filter((s) => s.kind === "game").map((s) => s.game))]) groups.push([`게임 · ${list.find((s) => s.game === g).gameName}`, list.filter((s) => s.game === g)]);
  groups.push(["예시", list.filter((s) => s.kind === "example")]);
  $("songSel").innerHTML = groups.filter(([, l]) => l.length).map(([label, l]) => `<optgroup label="${esc(label)}">${l.map(opt).join("")}</optgroup>`).join("");
  if (select) $("songSel").value = select;
  return list;
}
async function loadGames() { GAMES = await api("/api/games"); return GAMES; }
const gameQ = (key) => (key ? `?game=${encodeURIComponent(key)}` : "");
async function openSong(name, { keepA = false } = {}) {
  songName = name;
  song = await api(`/api/song/${name}`);
  savedJson = JSON.stringify(song);
  lastSnap = savedJson; undoStack.length = 0; redoStack.length = 0;
  $("songSel").value = name;
  solo.clear();
  if (!keepA) { R.A = null; R.B = null; }
  V.sel = Math.min(V.sel, song.tracks.length - 1);
  V.keySec = WHOLE; // 키 에디터는 곡 전체로 열어서 재생을 따라 흐르게
  V.fit = true; V.cycle.on = false; $("cycleBtn").classList.remove("on");
  refreshAll();
  changed({ immediate: true, noUndo: true });
  if (ASK) showAsk(ASK);
}
function refreshAll() {
  queueMicrotask(() => paintAll?.());
  fillForm(); drawTrackHeads(); drawInspector(); drawSections(); fillKeySelectors(); fillMelodySelectors(); buildMixer(); loadKeyNotes();
  $("json").value = JSON.stringify(song, null, 2);
  drawAll();
}

// ---------------------------------------------------------------- 곡 구조 (곡 설계에서 바로 계산해서, 연주를 기다리지 않고 그림)
function layout() {
  const meter = Number(song.meter) || 4;
  const form = song.form?.length ? song.form : Object.keys(song.sections);
  const occ = [];
  let pos = 0;
  form.forEach((name, i) => {
    const bars = song.sections[name]?.bars || 0;
    occ.push({ name, start: pos, beats: bars * meter, bars, i });
    pos += bars * meter;
  });
  return { meter, occ, total: Math.max(pos, meter) };
}
const secColor = (name) => SEC_COLORS[Math.max(0, Object.keys(song.sections).indexOf(name)) % SEC_COLORS.length];
const trackColor = (i) => COLORS[i % COLORS.length];
const playsIn = (t, sec) => !t.in || t.in.includes(sec);
/** 트랙·구간의 음표 [[박, 길이, 음(숫자), 세기]]: 직접 적은 목록이 있으면 그것, 아니면 마지막 연주의 생성 결과 */
function partEvents(t, sec) {
  const own = t.notes?.[sec];
  if (Array.isArray(own)) {
    const shift = t.role === "drums" ? 0 : 12 * (Number(t.octave) || 0);
    return own.map((e) => [+e[0], +e[1], typeof e[2] === "number" ? e[2] : (noteToMidi(e[2]) ?? 60) + shift, e[3] ?? 90]);
  }
  return cur()?.result?.parts?.[t.id]?.[sec] || [];
}
const isEdited = (t, sec) => t.notes?.[sec] != null;

// ---------------------------------------------------------------- 폼 (도구 막대의 템포·박자·조성, 인스펙터의 프로젝트)
function fillForm() {
  const f = (id, v) => { const el = $("f_" + id); if (el.type === "checkbox") el.checked = !!v; else el.value = v ?? ""; };
  f("title", song.title); f("mood", song.mood); f("key", song.key); f("bpm", song.bpm); f("meter", song.meter ?? 4);
  f("seed", song.seed ?? 1); f("swing", song.swing ?? 0); f("humanize", song.humanize ?? 0.5); f("loudness", song.loudness ?? -16);
  f("reverb", song.reverb ?? 0.35); f("banks", song.banks || "safe"); f("loop", song.loop !== false); f("cc0Only", song.cc0Only === true);
  $("f_form").value = (song.form || Object.keys(song.sections)).join(" ");
}
const NUM = new Set(["bpm", "meter", "seed", "swing", "humanize", "loudness", "reverb"]);
for (const id of ["title", "mood", "key", "bpm", "meter", "seed", "swing", "humanize", "loudness", "reverb", "banks", "loop", "cc0Only"]) {
  $("f_" + id).addEventListener("change", (e) => {
    const el = e.target;
    song[id] = el.type === "checkbox" ? el.checked : NUM.has(id) ? Number(el.value) : el.value;
    if (id === "cc0Only" && !song.cc0Only) delete song.cc0Only;
    if (id === "banks" || id === "cc0Only") drawInspector();
    changed(); drawAll();
  });
}
$("f_form").addEventListener("change", (e) => { song.form = e.target.value.trim().split(/[\s,]+/).filter(Boolean); changed(); drawAll(); });

// ---------------------------------------------------------------- 트랙 머리 (프로젝트 창 왼쪽)
function selectTrack(i, { redraw = true } = {}) {
  if (i < 0 || i >= song.tracks.length) return;
  V.sel = i;
  document.querySelectorAll(".th").forEach((el, k) => el.classList.toggle("sel", k === i));
  document.querySelectorAll(".strip[data-i]").forEach((el) => el.classList.toggle("sel", Number(el.dataset.i) === i));
  $("keyTrack").value = String(i);
  drawInspector(); loadKeyNotes();
  if (redraw) drawAll();
}
function drawTrackHeads() {
  const box = $("trackHeads");
  box.innerHTML = "";
  song.tracks.forEach((t, i) => {
    const inst = META.instruments.find((x) => x.name === t.instrument);
    const d = document.createElement("div");
    d.className = "th" + (i === V.sel ? " sel" : "");
    d.innerHTML = `<span class="col" style="background:${trackColor(i)}"></span><span class="ticon" style="--c:${trackColor(i)}" title="${i + 1}번 · ${FAM_KO[famOf(t)]}">${famIcon(t)}</span>
      <span class="name" title="${t.id}">${t.id}</span>
      <span class="btns"><button class="m ${t.mute ? "on" : ""}" title="끄기 (뮤트)">M</button><button class="s ${solo.has(t.id) ? "on" : ""}" title="이것만 (솔로)">S</button></span>
      <span class="inst">${inst?.ko || t.instrument} · ${ROLE_KO[t.role || "melody"]}${t.style ? " " + t.style : ""}</span>
      <span class="meter"><i></i></span>`;
    d.onmousedown = (e) => { if (!e.target.closest("button")) selectTrack(i); };
    d.querySelector(".m").onclick = () => toggleMute(i);
    d.querySelector(".s").onclick = () => toggleSolo(i);
    box.appendChild(d);
  });
  const add = document.createElement("button");
  add.className = "addRow"; add.type = "button";
  add.innerHTML = `${icon("i-plus")}<span>트랙 더하기</span>`;
  add.onclick = () => $("addTrack").click();
  box.appendChild(add);
}
// M/S는 다시 연주하지 않습니다 (트랙별 소리를 켜고 끔)
function toggleMute(i) { const t = song.tracks[i]; t.mute = !t.mute; if (!t.mute) delete t.mute; drawTrackHeads(); buildMixer(); drawAll(); changed({ noRender: true }); applyMuteSolo(); }
function toggleSolo(i) { const id = song.tracks[i].id; solo.has(id) ? solo.delete(id) : solo.add(id); drawTrackHeads(); buildMixer(); drawAll(); applyMuteSolo(); }
$("addTrack").onclick = () => {
  song.tracks.push({ id: `track${song.tracks.length + 1}`, instrument: "piano", role: "chords", style: "block", volume: 0.6 });
  drawTrackHeads(); fillKeySelectors(); fillMelodySelectors(); selectTrack(song.tracks.length - 1); changed();
};

// ---------------------------------------------------------------- 인스펙터 (고른 트랙)
// 한쪽 사운드폰트에만 있는 소리: 안전 모드(MuseScore만)에서는 GeneralUser 전용을 고를 수 없게
const BANK_TAG = { musescore: "MuseScore 전용", generaluser: "GeneralUser 전용", india: "TuneSmith India" };
const FREE_LICENSE = new Set(["CC0-1.0", "PD"]);
function bankNote(x) {
  // 받은 소리: 라이선스를 붙이고, 곡이 CC0만 쓰기로 했으면 CC BY 소리를 막음
  if (x.pack && x.pack.id !== "india") {
    const free = FREE_LICENSE.has(x.pack.license);
    return { tag: ` · 받은 소리 ${free ? "CC0" : "CC BY(출처 표시)"}`, off: !free && song.cc0Only === true };
  }
  if (!x.banks || x.banks.length > 1) return { tag: "", off: false };
  return { tag: ` · ${BANK_TAG[x.banks[0]]}`, off: x.banks[0] === "generaluser" && song.banks !== "all" };
}
function instOptions(sel) {
  const fam = {};
  for (const i of META.instruments) (fam[(FAM_KO[i.family] || i.family) + (i.variantOf ? " · 변형" : "")] ||= []).push(i);
  const opt = (i) => { const b = bankNote(i); return `<option value="${i.name}" ${i.name === sel ? "selected" : ""} ${b.off && i.name !== sel ? "disabled" : ""}>${esc(i.ko)} (${i.name})${b.tag}</option>`; };
  return Object.entries(fam).map(([f, list]) => `<optgroup label="${f}">${list.map(opt).join("")}</optgroup>`).join("");
}
function kitOptions(sel) {
  return META.kits.map((k) => { const b = bankNote(k); return `<option value="${k.name}" ${k.name === sel ? "selected" : ""} ${b.off && k.name !== sel ? "disabled" : ""}>${esc(k.ko)} (${k.name})${b.tag}${k.nonGM ? " · 음 자리 다름" : ""}</option>`; }).join("");
}
function drawInspector() {
  const box = $("insTrackBody");
  const t = song.tracks[V.sel];
  if (!t) { box.innerHTML = `<span class="muted">트랙이 없습니다</span>`; return; }
  const role = t.role || "melody";
  const styles = META.roles[role] || [];
  const rv = t.reverb ?? song.reverb ?? 0.35;
  const ik = META.instruments.find((x) => x.name === t.instrument);
  box.innerHTML = `<div class="tcard" style="--c:${trackColor(V.sel)}"><span class="ticon big">${famIcon(t)}</span><div><b>${esc(t.id)}</b><small>${ik?.ko || t.instrument} · ${ROLE_KO[role]}</small></div></div>
    <label>이름<input data-k="id" value="${t.id}"></label>
    <label>악기<select data-k="instrument">${instOptions(t.instrument)}</select></label>
    <div class="two">
      <label>역할<select data-k="role">${Object.keys(META.roles).map((r) => `<option value="${r}" ${r === role ? "selected" : ""}>${ROLE_KO[r]}</option>`).join("")}</select></label>
      <label>스타일<select data-k="style">${styles.map((s) => `<option ${s === (t.style || styles[0]) ? "selected" : ""}>${s}</option>`).join("")}</select></label>
    </div>
    ${role === "drums" ? `<label>드럼 세트<select data-k="kit">${kitOptions(t.kit || "standard")}</select></label>` : ""}
    <label>음량 <span class="val" id="iv_vol">${volDb(t.volume ?? 0.8)}</span><input data-k="volume" type="range" min="0" max="1" step="0.01" value="${t.volume ?? 0.8}"></label>
    <label>좌우 <span class="val" id="iv_pan">${panText(t.pan ?? 0)}</span><input data-k="pan" type="range" min="-1" max="1" step="0.05" value="${t.pan ?? 0}"></label>
    <label>잔향 보내기 <span class="val" id="iv_rev">${Math.round(rv * 100)}%${t.reverb == null ? " (곡)" : ""}</span><input data-k="reverb" type="range" min="0" max="1" step="0.05" value="${rv}"></label>
    <div class="two">
      <label>옥타브<input data-k="octave" type="number" min="-3" max="3" value="${t.octave ?? 0}"></label>
      <label>세기<input data-k="velocity" type="number" min="1" max="127" placeholder="자동" value="${t.velocity ?? ""}"></label>
    </div>
    <label>연주할 구간<span class="secs">${Object.keys(song.sections).map((s) => `<label><input type="checkbox" data-sec="${s}" ${playsIn(t, s) ? "checked" : ""}>${s}</label>`).join("")}</span></label>
    <div class="ms"><button class="m ${t.mute ? "on" : ""}">M 끄기</button><button class="s ${solo.has(t.id) ? "on" : ""}">S 이것만</button><button class="del">트랙 지우기</button></div>`;
  const on = (k, ev, fn) => box.querySelector(`[data-k="${k}"]`)?.addEventListener(ev, fn);
  on("id", "change", (e) => { const old = t.id; t.id = e.target.value.trim() || old; if (solo.delete(old)) solo.add(t.id); drawTrackHeads(); fillKeySelectors(); fillMelodySelectors(); buildMixer(); changed(); });
  on("instrument", "change", (e) => {
    t.instrument = e.target.value;
    if (t.instrument === "drums") { t.role = "drums"; t.style = "pop"; } else if (t.role === "drums") { t.role = "chords"; t.style = "block"; }
    afterTrackEdit();
  });
  on("role", "change", (e) => { t.role = e.target.value; t.style = META.roles[t.role][0]; if (t.role === "drums") t.instrument = "drums"; else if (t.instrument === "drums") t.instrument = "piano"; afterTrackEdit(); });
  on("style", "change", (e) => { t.style = e.target.value; afterTrackEdit(); });
  on("kit", "change", (e) => { t.kit = e.target.value; changed(); });
  on("volume", "input", (e) => { $("iv_vol").textContent = volDb(Number(e.target.value)); });
  on("volume", "change", (e) => { t.volume = Number(e.target.value); buildMixer(); changed(); });
  on("pan", "input", (e) => { $("iv_pan").textContent = panText(Number(e.target.value)); });
  on("pan", "change", (e) => { t.pan = Number(e.target.value); buildMixer(); changed(); });
  on("reverb", "input", (e) => { $("iv_rev").textContent = Math.round(Number(e.target.value) * 100) + "%"; });
  on("reverb", "change", (e) => { t.reverb = Number(e.target.value); buildMixer(); changed(); });
  on("octave", "change", (e) => { t.octave = Number(e.target.value) || 0; if (!t.octave) delete t.octave; changed(); });
  on("velocity", "change", (e) => { const v = e.target.value.trim(); if (v) t.velocity = clamp(Number(v), 1, 127); else delete t.velocity; changed(); });
  box.querySelectorAll("[data-sec]").forEach((cb) => cb.onchange = () => {
    const all = Object.keys(song.sections);
    const sel = all.filter((s) => box.querySelector(`[data-sec="${s}"]`).checked);
    if (sel.length === all.length) delete t.in; else t.in = sel;
    changed(); drawAll();
  });
  box.querySelector(".m").onclick = () => { toggleMute(V.sel); drawInspector(); };
  box.querySelector(".s").onclick = () => { toggleSolo(V.sel); drawInspector(); };
  box.querySelector(".del").onclick = () => {
    if (!confirm(`"${t.id}" 트랙을 지울까요? (되돌리기 Ctrl+Z로 되살릴 수 있습니다)`)) return;
    song.tracks.splice(V.sel, 1);
    V.sel = Math.max(0, V.sel - 1);
    drawTrackHeads(); fillKeySelectors(); fillMelodySelectors(); buildMixer(); drawInspector(); loadKeyNotes(); changed(); drawAll();
  };
}
function afterTrackEdit() { drawInspector(); drawTrackHeads(); buildMixer(); fillMelodySelectors(); changed(); }
const volDb = (v) => (v <= 0 ? "−∞ dB" : `${(40 * Math.log10(v)).toFixed(1)} dB`);
const panText = (p) => (Math.abs(p) < 0.01 ? "C" : p < 0 ? `L${Math.round(-p * 100)}` : `R${Math.round(p * 100)}`);

// ---------------------------------------------------------------- 프로젝트 창 (눈금자 + 트랙 레인)
function fitCanvas(c, h) {
  const dpr = window.devicePixelRatio || 1;
  const w = c.clientWidth;
  const hh = h ?? c.clientHeight;
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(hh * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(hh * dpr); }
  if (h != null) c.style.height = h + "px";
  const g = c.getContext("2d");
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { g, w, h: hh };
}
function viewSetup(w) {
  const L = layout();
  if (V.fit || !V.ppb) { V.ppb = (w - 8) / L.total; V.x0 = 0; }
  V.ppb = clamp(V.ppb, 2, 400);
  V.x0 = clamp(V.x0, 0, Math.max(0, L.total - (w - 8) / V.ppb));
  return L;
}
const X = (b) => (b - V.x0) * V.ppb;
const B = (x) => x / V.ppb + V.x0;
function gridStep() { // 눈금 간격(박): 너무 촘촘하지 않게
  for (const s of [0.25, 0.5, 1]) if (s * V.ppb >= 10) return s;
  return 1;
}
function drawRuler() {
  const c = $("ruler");
  const { g, w, h } = fitCanvas(c, 57);
  const L = viewSetup(w);
  g.fillStyle = "#161a22"; g.fillRect(0, 0, w, h);
  // 구간(어레인저) 줄
  for (const o of L.occ) {
    const x0 = X(o.start), x1 = X(o.start + o.beats);
    if (x1 < 0 || x0 > w) continue;
    g.fillStyle = secColor(o.name); g.globalAlpha = o.name === V.keySec ? 1 : 0.7;
    g.beginPath(); g.roundRect(x0 + 1, 2, x1 - x0 - 2, 14, 5); g.fill(); g.globalAlpha = 1;
    g.fillStyle = "#0d0f14"; g.font = "bold 11px Pretendard, Segoe UI, Malgun Gothic";
    const lab = x1 - x0 > 90 ? `${o.name} · ${o.bars}마디` : o.name;
    g.fillText(lab, x0 + 7, 13);
  }
  // 마디 눈금
  g.fillStyle = "#11141a"; g.fillRect(0, 18, w, 20);
  const barW = L.meter * V.ppb;
  const every = barW < 18 ? Math.ceil(18 / barW) : 1;
  for (let bar = 0; bar * L.meter <= L.total + 1e-6; bar++) {
    const x = X(bar * L.meter);
    if (x < -50 || x > w + 2) continue;
    g.fillStyle = "#3a4356"; g.fillRect(x, 26, 1, 12);
    if (bar % every === 0) { g.fillStyle = "#9aa3b5"; g.font = "10px Pretendard, Segoe UI, Malgun Gothic"; g.fillText(String(bar + 1), x + 3, 33); }
    if (barW > 40) for (let k = 1; k < L.meter; k++) { g.fillStyle = "#262d3a"; g.fillRect(X(bar * L.meter + k), 33, 1, 5); }
  }
  // 구간 반복(사이클)
  if (V.cycle.b > V.cycle.a) {
    g.fillStyle = V.cycle.on ? "rgba(224,150,50,.55)" : "rgba(150,150,160,.35)";
    g.fillRect(X(V.cycle.a), 19, X(V.cycle.b) - X(V.cycle.a), 6);
  }
  // 화음 줄
  g.fillStyle = "#11141a"; g.fillRect(0, 38, w, 19);
  const r = cur()?.result;
  if (r?.chords) {
    g.font = "11px Pretendard, Segoe UI, Malgun Gothic";
    let lastX = -99;
    for (const ch of r.chords) {
      const x = X(ch.t / r.spb);
      if (x < -30 || x > w) continue;
      g.fillStyle = "#232a36"; g.fillRect(x, 39, 1, 17);
      if (x - lastX > 24) { g.fillStyle = "#f5c77a"; g.fillText(ch.name, x + 3, 52); lastX = x; }
    }
  }
  drawPlayhead(g, h, true);
}
function drawPlayhead(g, h, head = false) {
  if (!cur()) return;
  const x = Math.round(X(posBeats()));
  g.fillStyle = "#fff"; g.fillRect(x, 0, 1, h);
  if (head) { g.beginPath(); g.moveTo(x - 6, 18); g.lineTo(x + 7, 18); g.lineTo(x + 0.5, 26); g.closePath(); g.fill(); }
}
function drawLanes() {
  const c = $("lanes");
  const n = song.tracks.length;
  const { g, w, h } = fitCanvas(c, Math.max(TH * n, 10));
  const L = viewSetup(w);
  g.fillStyle = "#0d0f14"; g.fillRect(0, 0, w, h);
  // 격자
  const step = gridStep();
  for (let b = Math.floor(V.x0 / step) * step; X(b) <= w; b += step) {
    const isBar = Math.abs(b / L.meter - Math.round(b / L.meter)) < 1e-6;
    g.fillStyle = isBar ? "#1f2531" : "#141821";
    g.fillRect(Math.round(X(b)), 0, 1, h);
  }
  if (V.cycle.on && V.cycle.b > V.cycle.a) { g.fillStyle = "rgba(224,150,50,.07)"; g.fillRect(X(V.cycle.a), 0, X(V.cycle.b) - X(V.cycle.a), h); }
  song.tracks.forEach((t, ti) => {
    const y0 = ti * TH;
    if (ti === V.sel) { g.fillStyle = "rgba(255,255,255,.04)"; g.fillRect(0, y0, w, TH); }
    g.fillStyle = "#0b0d12"; g.fillRect(0, y0 + TH - 1, w, 1);
    const col = trackColor(ti);
    // 이 트랙 음 높이 범위(모든 구간)
    let lo = 127, hi = 0;
    const evs = {};
    for (const name of Object.keys(song.sections)) {
      evs[name] = playsIn(t, name) ? partEvents(t, name) : [];
      for (const e of evs[name]) { lo = Math.min(lo, e[2]); hi = Math.max(hi, e[2]); }
    }
    const span = Math.max(12, hi - lo + 1);
    for (const o of L.occ) {
      if (!playsIn(t, o.name)) continue;
      const x0 = X(o.start) + 1, x1 = X(o.start + o.beats) - 1;
      if (x1 < 0 || x0 > w) continue;
      const selPart = ti === V.sel && o.name === V.keySec;
      g.globalAlpha = t.mute || (solo.size && !solo.has(t.id)) ? 0.35 : 1;
      g.fillStyle = col; g.globalAlpha *= 0.16; g.beginPath(); g.roundRect(x0, y0 + 3, x1 - x0, TH - 7, 6); g.fill();
      g.globalAlpha /= 0.16; g.beginPath(); g.roundRect(x0, y0 + 3, x1 - x0, 13, [6, 6, 0, 0]); g.fill();
      g.fillStyle = "#111"; g.font = "bold 10px Pretendard, Segoe UI, Malgun Gothic";
      g.fillText(`${o.name}${isEdited(t, o.name) ? " ✎" : ""}`, x0 + 6, y0 + 13);
      // 음표 미리보기
      g.fillStyle = col;
      const yTop = y0 + 16, yH = TH - 21;
      g.save(); g.beginPath(); g.rect(x0, y0 + 2, x1 - x0, TH - 5); g.clip();
      for (const e of evs[o.name] || []) {
        const ex = X(o.start + e[0]);
        if (ex > x1) continue;
        const ey = t.role === "drums" ? yTop + ((e[2] * 7) % (yH - 2)) : yTop + (1 - (e[2] - lo + 0.5) / span) * (yH - 2);
        g.globalAlpha = 0.45 + 0.55 * (e[3] / 127);
        g.fillRect(ex, ey, Math.max(1.5, e[1] * V.ppb - 0.5), 2);
      }
      g.restore();
      g.globalAlpha = 1;
      g.strokeStyle = selPart ? "#fff" : col; g.globalAlpha = selPart ? 1 : 0.45; g.lineWidth = selPart ? 1.5 : 1;
      g.beginPath(); g.roundRect(x0 + 0.5, y0 + 3.5, x1 - x0 - 1, TH - 8, 6); g.stroke(); g.globalAlpha = 1;
    }
  });
  drawPlayhead(g, h);
}
function drawOverview() {
  const c = $("overview");
  const { g, w, h } = fitCanvas(c, 18);
  const L = layout();
  g.fillStyle = "#0b0d12"; g.fillRect(0, 0, w, h);
  for (const o of L.occ) { g.fillStyle = secColor(o.name); g.globalAlpha = 0.5; g.fillRect((o.start / L.total) * w, 4, (o.beats / L.total) * w - 1, h - 8); }
  g.globalAlpha = 1;
  const lw = $("lanes").clientWidth;
  const a = V.x0 / L.total, b = Math.min(1, (V.x0 + lw / V.ppb) / L.total);
  g.strokeStyle = "#e8e8e8"; g.strokeRect(a * w + 0.5, 1.5, Math.max(4, (b - a) * w - 1), h - 3);
  if (cur()) { g.fillStyle = "#fff"; g.fillRect((posBeats() / L.total) * w, 0, 1, h); }
}
function zoomAt(factor, px) {
  const w = $("lanes").clientWidth;
  const at = B(px ?? w / 2);
  V.fit = false;
  V.ppb = clamp(V.ppb * factor, 2, 400);
  V.x0 = at - (px ?? w / 2) / V.ppb;
  drawProject();
}
function onWheel(e) {
  if (e.ctrlKey) { e.preventDefault(); const r = e.currentTarget.getBoundingClientRect(); zoomAt(e.deltaY < 0 ? 1.2 : 1 / 1.2, e.clientX - r.left); return; }
  if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
    e.preventDefault(); V.fit = false;
    V.x0 += (e.shiftKey ? e.deltaY : e.deltaX) / V.ppb;
    drawProject();
  }
}
$("lanes").addEventListener("wheel", onWheel, { passive: false });
$("ruler").addEventListener("wheel", onWheel, { passive: false });
$("zoomIn").onclick = () => zoomAt(1.5);
$("zoomOut").onclick = () => zoomAt(1 / 1.5);
$("zoomFit").onclick = () => { V.fit = true; drawProject(); };

function occAt(beat) { return layout().occ.find((o) => beat >= o.start && beat < o.start + o.beats); }
const snapBeat = (b, s = V.snap) => (s > 0 ? Math.round(b / s) * s : b);
$("lanes").addEventListener("mousedown", (e) => {
  const r = e.currentTarget.getBoundingClientRect();
  const ti = Math.floor((e.clientY - r.top) / TH);
  const o = occAt(B(e.clientX - r.left));
  if (o && V.keySec === WHOLE) K.x0 = o.start;
  else if (o) V.keySec = o.name;
  $("keySec").value = V.keySec;
  if (ti >= 0 && ti < song.tracks.length) selectTrack(ti);
  else { loadKeyNotes(); drawAll(); }
});
$("lanes").addEventListener("dblclick", () => showTab("key"));
// 눈금자: 마디 줄을 끌면 구간 반복, 누르기만 하면 재생 위치. 구간 줄을 두 번 누르면 그 구간을 반복.
$("ruler").addEventListener("mousedown", (e) => {
  const r = e.currentTarget.getBoundingClientRect();
  const y = e.clientY - r.top, x = e.clientX - r.left;
  const L = layout();
  if (y < 18) {
    const o = occAt(B(x));
    if (o) { V.keySec = o.name; $("keySec").value = o.name; loadKeyNotes(); drawAll(); }
    return;
  }
  const start = B(x);
  let dragged = false;
  const move = (ev) => {
    const b = B(ev.clientX - r.left);
    if (!dragged && Math.abs(ev.clientX - e.clientX) < 4) return;
    dragged = true;
    const bar = L.meter;
    const a = Math.floor(Math.min(start, b) / bar) * bar, z = Math.ceil(Math.max(start, b) / bar) * bar;
    V.cycle.a = clamp(a, 0, L.total); V.cycle.b = clamp(Math.max(z, a + bar), 0, L.total); V.cycle.on = true;
    $("cycleBtn").classList.add("on");
    drawProject();
  };
  const up = () => {
    window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up);
    if (dragged) { if (playing) startAt(position()); return; }
    seek(clamp(start, 0, L.total) * spbNow());
  };
  window.addEventListener("mousemove", move); window.addEventListener("mouseup", up);
});
$("ruler").addEventListener("dblclick", (e) => {
  const r = e.currentTarget.getBoundingClientRect();
  if (e.clientY - r.top >= 18) return;
  const o = occAt(B(e.clientX - r.left));
  if (!o) return;
  V.cycle = { on: true, a: o.start, b: o.start + o.beats };
  $("cycleBtn").classList.add("on");
  seek(o.start * spbNow());
});
$("overview").addEventListener("mousedown", (e) => {
  const r = e.currentTarget.getBoundingClientRect();
  const L = layout();
  const lw = $("lanes").clientWidth;
  const go = (ev) => { V.fit = false; V.x0 = ((ev.clientX - r.left) / r.width) * L.total - lw / V.ppb / 2; drawProject(); };
  go(e);
  const up = () => { window.removeEventListener("mousemove", go); window.removeEventListener("mouseup", up); };
  window.addEventListener("mousemove", go); window.addEventListener("mouseup", up);
});
function drawProject() { drawRuler(); drawLanes(); drawOverview(); }

// ---------------------------------------------------------------- 키 에디터 (피아노롤)
// 보는 범위: 구간 하나, 또는 "곡 전체"(WHOLE, 순서대로 이은 모든 구간). 음표 b는 보는 범위 안의 박입니다.
// 곡 전체에서 같은 구간이 다시 나오면(반복) 그 자리는 흐리게 보이고, 처음 나오는 자리에서 고치면 반복도 함께 바뀝니다.
const WHOLE = "*";
const FOLLOW_AT = 0.3; // 따라가기: 재생 위치를 화면의 이 비율 자리에 둠
const K = { notes: [], ghost: [], orig: {}, track: -1, sec: null, scroll: null, drag: null, hover: null, zoom: null, x0: 0, follow: true };
window.TS = { K, get V() { return V; }, get song() { return song; } }; // 시험·디버그용 (tools/shot.mjs 등)
const normNotes = (list) => JSON.stringify(list.map((e) => [round4(e[0]), round4(e[1]), e[2], Math.round(e[3])]).sort((a, b) => a[0] - b[0] || a[2] - b[2]));
function keyTimeline() {
  const L = layout();
  if (V.keySec === WHOLE) {
    const seen = new Set();
    const occ = L.occ.map((o) => { const repeat = seen.has(o.name); seen.add(o.name); return { ...o, repeat }; });
    return { whole: true, occ, beats: Math.max(L.meter, L.total), meter: L.meter };
  }
  const bars = song.sections[V.keySec]?.bars || 1;
  return { whole: false, occ: [{ name: V.keySec, start: 0, beats: bars * L.meter, bars, repeat: false }], beats: Math.max(L.meter, bars * L.meter), meter: L.meter };
}
// 재생 위치를 보는 범위의 박으로 (구간 하나를 볼 때 그 구간을 연주하는 중이 아니면 null)
function keyPlayBeat() {
  if (!cur()) return null;
  const pb = posBeats();
  if (V.keySec === WHOLE) return pb;
  const o = layout().occ.find((q) => q.name === V.keySec && pb >= q.start && pb < q.start + q.beats);
  return o ? pb - o.start : null;
}
function fillKeySelectors() {
  $("keyTrack").innerHTML = song.tracks.map((t, i) => `<option value="${i}">${i + 1}. ${t.id}</option>`).join("");
  $("keyTrack").value = String(V.sel);
  $("keySec").innerHTML = `<option value="${WHOLE}">곡 전체</option>` + Object.keys(song.sections).map((s) => `<option value="${s}">${s} 구간</option>`).join("");
  if (V.keySec !== WHOLE && !song.sections[V.keySec]) V.keySec = Object.keys(song.sections)[0];
  $("keySec").value = V.keySec;
}
$("keyTrack").onchange = (e) => selectTrack(Number(e.target.value));
$("keySec").onchange = (e) => { V.keySec = e.target.value; loadKeyNotes(); drawAll(); };
function loadKeyNotes() {
  const t = song.tracks[V.sel];
  if (!t || !V.keySec) { K.notes = []; K.ghost = []; return; }
  if (K.drag) return;
  const TL = keyTimeline();
  const same = K.track === V.sel && K.sec === V.keySec;
  const keep = new Set(same ? K.notes.filter((n) => n.sel).map((n) => `${n.b}/${n.p}`) : []);
  if (!same || !K.notes.length) K.scroll = null; // 처음 열거나 음표가 막 생기면 음표 가운데로
  if (K.sec !== V.keySec) K.x0 = 0;
  K.track = V.sel; K.sec = V.keySec;
  K.notes = []; K.ghost = []; K.orig = {};
  for (const o of TL.occ) {
    const ev = partEvents(t, o.name);
    if (!o.repeat) K.orig[o.name] = normNotes(ev);
    for (const e of ev) (o.repeat ? K.ghost : K.notes).push({ b: o.start + e[0], l: e[1], p: e[2], v: e[3], sel: !o.repeat && keep.has(`${o.start + e[0]}/${e[2]}`) });
  }
  const inst = META.instruments.find((x) => x.name === t.instrument);
  const head = `${inst?.ko || t.instrument} · ${ROLE_KO[t.role || "melody"]} · 음표 ${K.notes.length}개`;
  if (TL.whole) {
    const names = [...new Set(TL.occ.map((o) => o.name))];
    const ed = names.filter((s) => isEdited(t, s));
    const reps = TL.occ.filter((o) => o.repeat).length;
    $("keyInfo").textContent = `${head} · 곡 전체 ${TL.beats / TL.meter}마디${ed.length ? ` · 직접 고친 구간 ${ed.join(", ")}` : " · 생성기 음표"}${reps ? ` · 흐린 곳은 반복(처음 나오는 곳을 고치면 같이 바뀜)` : ""}`;
    $("keyAuto").disabled = !ed.length;
  } else {
    const edited = isEdited(t, V.keySec);
    $("keyInfo").textContent = `${head} · ${edited ? "직접 고친 음표" : "생성기 음표 (고치면 이 구간이 고정됩니다)"}${playsIn(t, V.keySec) ? "" : " · 이 구간에서는 연주하지 않음"}`;
    $("keyAuto").disabled = !edited;
  }
}
function commitKey() {
  const t = song.tracks[K.track];
  if (!t) return;
  t.notes ||= {};
  const TL = keyTimeline();
  // 음표를 시작 박이 들어 있는 구간으로 나눕니다(반복 자리로 옮긴 음은 그 구간의 같은 자리로)
  const groups = {};
  for (const n of K.notes) {
    const o = TL.occ.find((q) => n.b >= q.start - 1e-6 && n.b < q.start + q.beats - 1e-6);
    if (o) (groups[o.name] ||= []).push([n.b - o.start, n.l, n.p, n.v]);
  }
  const names = TL.whole ? [...new Set(TL.occ.map((o) => o.name))] : [K.sec];
  for (const s of names) {
    const list = JSON.parse(normNotes(groups[s] || []));
    if (TL.whole && JSON.stringify(list) === K.orig[s]) continue; // 안 바뀐 구간은 생성기 음표 그대로
    t.notes[s] = list;
    if (!playsIn(t, s)) t.in = [...(t.in || []), s];
  }
  loadKeyNotes();
  drawInspector();
  changed({ immediate: true });
  drawAll();
}
$("keyAuto").onclick = () => {
  const t = song.tracks[V.sel];
  if (!t?.notes) return;
  const names = V.keySec === WHOLE ? Object.keys(t.notes).filter((s) => Array.isArray(t.notes[s])) : [V.keySec];
  if (!names.some((s) => t.notes[s])) return;
  if (V.keySec === WHOLE && names.length > 1 && !confirm(`${names.join(", ")} 구간을 모두 생성기 음표로 되돌릴까요?`)) return;
  for (const s of names) delete t.notes[s];
  K.track = -1; loadKeyNotes(); changed({ immediate: true }); drawAll();
};
$("keyQuant").onclick = () => quantize();
function quantize() {
  const s = V.snap || 0.25;
  const list = K.notes.some((n) => n.sel) ? K.notes.filter((n) => n.sel) : K.notes;
  for (const n of list) { n.b = Math.max(0, Math.round(n.b / s) * s); n.l = Math.max(s, Math.round(n.l / s) * s); }
  commitKey();
}
function keyGeom() {
  const c = $("keyCanvas");
  const t = song.tracks[V.sel];
  const drums = t?.role === "drums";
  const kitKeys = drums ? META.kits.find((k) => k.name === (t.kit || "standard"))?.keys : null; // 타블라처럼 따로 정한 자리
  const TL = keyTimeline();
  const { meter, beats } = TL;
  const rows = drums ? Array.from({ length: 47 }, (_, i) => 81 - i) : Array.from({ length: 128 }, (_, i) => 127 - i);
  const KW = drums ? 112 : 46, RH = TL.whole ? 44 : 32, VH = 54;
  const w = c.clientWidth, h = c.clientHeight;
  const rowH = drums ? 14 : 11;
  const gy0 = RH, gy1 = Math.max(RH + 40, h - VH - 4);
  // 가로: 처음엔 8마디쯤 보이게, 맞춤이면 전부, 확대하면 그 배율
  const avail = Math.max(50, w - KW - 6);
  const fitPpb = avail / beats;
  const ppb = K.zoom === "fit" ? fitPpb : K.zoom ? clamp(K.zoom, fitPpb, 240) : avail / Math.min(beats, 8 * meter);
  const vis = avail / ppb;
  K.x0 = clamp(K.x0 || 0, 0, Math.max(0, beats - vis));
  const maxScroll = Math.max(0, rows.length * rowH - (gy1 - gy0));
  if (K.scroll === null) {
    const ps = K.notes.map((n) => n.p).sort((a, b) => a - b);
    const mid = ps.length ? ps[ps.length >> 1] : drums ? 42 : 64;
    const idx = rows.indexOf(clamp(mid, rows[rows.length - 1], rows[0]));
    K.scroll = idx * rowH - (gy1 - gy0) / 2;
  }
  K.scroll = clamp(K.scroll, 0, maxScroll);
  const x0 = K.x0;
  return { c, t, drums, kitKeys, meter, beats, rows, KW, RH, VH, w, h, rowH, gy0, gy1, ppb, fitPpb, vis, x0, TL,
    xb: (b) => KW + (b - x0) * ppb, bx: (x) => (x - KW) / ppb + x0,
    yOf: (p) => gy0 + rows.indexOf(p) * rowH - K.scroll, pAt: (y) => rows[Math.floor((y - gy0 + K.scroll) / rowH)],
    occAt: (b) => TL.occ.find((q) => b >= q.start - 1e-6 && b < q.start + q.beats - 1e-6) };
}
function keyZoom(factor, px) {
  const G = keyGeom();
  const at = G.bx(px ?? G.KW + (G.w - G.KW) / 2);
  const np = clamp(G.ppb * factor, G.fitPpb, 240);
  K.zoom = np <= G.fitPpb * 1.0001 ? "fit" : np;
  K.x0 = at - ((px ?? G.KW + (G.w - G.KW) / 2) - G.KW) / np;
  drawKey();
}
function drawKey() {
  const c = $("keyCanvas");
  if (!c.clientWidth || !c.clientHeight) return;
  // 재생 따라가기: 재생 위치가 화면 왼쪽 30%를 지나면 그 자리에 두고 악보가 흐름
  if (playing && K.follow && !K.drag) {
    // 구간 하나를 보는 중에 다른 구간으로 넘어가면 그 구간으로 바꿈
    if (V.keySec !== WHOLE && keyPlayBeat() === null) {
      const o = occAt(posBeats());
      if (o && o.name !== V.keySec) { V.keySec = o.name; $("keySec").value = o.name; K.x0 = 0; loadKeyNotes(); drawProject(); }
    }
    const kb = keyPlayBeat();
    if (kb !== null) {
      const G0 = keyGeom();
      if (kb < G0.x0 || kb > G0.x0 + G0.vis * FOLLOW_AT) K.x0 = kb - G0.vis * FOLLOW_AT;
    }
  }
  const { g } = fitCanvas(c);
  const G = keyGeom();
  const { w, h, KW, RH, VH, rowH, gy0, gy1, rows, drums, kitKeys, beats, meter, xb, TL, x0, vis } = G;
  const bEnd = Math.min(beats, x0 + vis + 1);
  const scale = scaleSet(song.key);
  g.fillStyle = "#0f1218"; g.fillRect(0, 0, w, h);
  // 줄(음 높이)
  g.save(); g.beginPath(); g.rect(KW, gy0, w - KW, gy1 - gy0); g.clip();
  rows.forEach((p, i) => {
    const y = gy0 + i * rowH - K.scroll;
    if (y + rowH < gy0 || y > gy1) return;
    g.fillStyle = drums ? (i % 2 ? "#12161d" : "#161b24") : scale.has(p % 12) ? "#1a1f2a" : "#12161d";
    g.fillRect(KW, y, w - KW, rowH);
    if (!drums && p % 12 === 0) { g.fillStyle = "#2b3242"; g.fillRect(KW, y + rowH - 1, w - KW, 1); }
  });
  // 곡 끝 뒤는 어둡게
  if (xb(beats) < w) { g.fillStyle = "rgba(0,0,0,.45)"; g.fillRect(xb(beats), gy0, w - xb(beats), gy1 - gy0); }
  // 반복 자리: 빗금
  for (const o of TL.occ) {
    if (!o.repeat) continue;
    const a = xb(o.start), b = xb(o.start + o.beats);
    if (b < KW || a > w) continue;
    g.fillStyle = "rgba(8,10,14,.45)"; g.fillRect(a, gy0, b - a, gy1 - gy0);
    g.strokeStyle = "rgba(255,255,255,.035)"; g.lineWidth = 6;
    g.beginPath(); for (let k = a - (gy1 - gy0); k < b; k += 22) { g.moveTo(k, gy1); g.lineTo(k + (gy1 - gy0), gy0); } g.stroke(); g.lineWidth = 1;
  }
  // 세로 격자 (보이는 곳만)
  const sub0 = V.snap > 0 ? V.snap : 0.25;
  const sub = sub0 * G.ppb >= 6 ? sub0 : G.ppb >= 6 ? 1 : meter;
  for (let b = Math.floor(x0 / sub) * sub; b <= bEnd + 1e-6; b += sub) {
    const isBar = Math.abs(b / meter - Math.round(b / meter)) < 1e-6, isBeat = Math.abs(b - Math.round(b)) < 1e-6;
    g.fillStyle = isBar ? "#3a4356" : isBeat ? "#242b38" : "#181d26";
    g.fillRect(Math.round(xb(b)), gy0, 1, gy1 - gy0);
  }
  // 구간 경계
  if (TL.whole) for (const o of TL.occ) { g.fillStyle = secColor(o.name); g.globalAlpha = 0.7; g.fillRect(Math.round(xb(o.start)), gy0, 2, gy1 - gy0); g.globalAlpha = 1; }
  const col = trackColor(V.sel);
  const R4 = Math.min(3, rowH / 3);
  // 반복 자리 음표(흐리게, 고칠 수 없음)
  for (const n of K.ghost) {
    if (n.b + n.l < x0 || n.b > bEnd) continue;
    const y = G.yOf(n.p);
    if (y < gy0 - rowH || y > gy1 || rows.indexOf(n.p) < 0) continue;
    g.strokeStyle = col; g.globalAlpha = 0.45; g.setLineDash([3, 2]);
    g.beginPath(); g.roundRect(xb(n.b) + 0.5, y + 1.5, Math.max(3, n.l * G.ppb - 1) - 1, rowH - 3, R4); g.stroke();
    g.setLineDash([]); g.globalAlpha = 0.12; g.fillStyle = col; g.fill(); g.globalAlpha = 1;
  }
  // 음표
  for (const n of K.notes) {
    if (n.b + n.l < x0 || n.b > bEnd) continue;
    const y = G.yOf(n.p);
    if (y < gy0 - rowH || y > gy1 || rows.indexOf(n.p) < 0) continue;
    const x = xb(n.b), wd = Math.max(3, n.l * G.ppb - 1);
    g.fillStyle = n.sel ? "#ffffff" : col;
    g.globalAlpha = 0.55 + 0.45 * (n.v / 127);
    g.beginPath(); g.roundRect(x, y + 1, wd, rowH - 2, R4); g.fill();
    g.globalAlpha = 1;
    g.strokeStyle = n.sel ? col : "rgba(0,0,0,.5)"; g.lineWidth = n.sel ? 1.5 : 1;
    g.beginPath(); g.roundRect(x + 0.5, y + 1.5, wd - 1, rowH - 3, R4); g.stroke();
    if (rowH >= 11 && wd > 26 && !drums) { g.fillStyle = "#111"; g.font = "9px Pretendard, Segoe UI, Malgun Gothic"; g.fillText(nameOf(n.p), x + 3, y + rowH - 3); }
  }
  // 고르기 사각형
  if (K.drag?.mode === "band") {
    const d = K.drag;
    g.strokeStyle = "#a89cff"; g.setLineDash([3, 3]);
    g.strokeRect(Math.min(d.x0, d.x1) + 0.5, Math.min(d.y0, d.y1) + 0.5, Math.abs(d.x1 - d.x0), Math.abs(d.y1 - d.y0));
    g.setLineDash([]);
  }
  g.restore();
  // 건반
  g.save(); g.beginPath(); g.rect(0, gy0, KW, gy1 - gy0); g.clip();
  rows.forEach((p, i) => {
    const y = gy0 + i * rowH - K.scroll;
    if (y + rowH < gy0 || y > gy1) return;
    if (drums) {
      g.fillStyle = i % 2 ? "#1d2330" : "#222938"; g.fillRect(0, y, KW, rowH);
      g.fillStyle = K.notes.some((n) => n.p === p) ? "#fff" : "#9aa3b5"; g.font = "10px Pretendard, Segoe UI, Malgun Gothic";
      g.fillText(`${(kitKeys?.[p] ?? DRUM_KO[p]) || ""} ${p}`, 4, y + rowH - 3);
    } else {
      const black = [1, 3, 6, 8, 10].includes(p % 12);
      g.fillStyle = black ? "#171a22" : "#dfe3ea"; g.fillRect(0, y, KW, rowH);
      g.fillStyle = "#9aa1ad"; g.fillRect(0, y + rowH - 1, KW, 1);
      if (p % 12 === 0) { g.fillStyle = "#333"; g.font = "9px Pretendard, Segoe UI, Malgun Gothic"; g.fillText(nameOf(p), KW - 24, y + rowH - 2); }
      if (K.hover === p) { g.fillStyle = "rgba(124,108,255,.45)"; g.fillRect(0, y, KW, rowH); }
    }
  });
  g.restore();
  g.fillStyle = "#000"; g.fillRect(KW - 1, gy0, 1, gy1 - gy0);
  // 위 눈금자 (곡 전체면 맨 위에 구간 띠)
  g.fillStyle = "#161a22"; g.fillRect(0, 0, w, RH);
  g.save(); g.beginPath(); g.rect(KW, 0, w - KW, h); g.clip();
  const top = TL.whole ? 14 : 0;
  if (TL.whole) for (const o of TL.occ) {
    const a = xb(o.start), b = xb(o.start + o.beats);
    if (b < KW || a > w) continue;
    g.fillStyle = secColor(o.name); g.globalAlpha = o.repeat ? 0.45 : 0.95;
    g.beginPath(); g.roundRect(a + 1, 1, b - a - 2, 12, 4); g.fill(); g.globalAlpha = 1;
    g.fillStyle = "#0d0f14"; g.font = "bold 10px Pretendard, Segoe UI, Malgun Gothic";
    g.fillText(b - a > 70 ? `${o.name}${o.repeat ? " (반복)" : ""} · ${o.bars}마디` : o.name, Math.max(a, KW) + 5, 11);
  }
  const barPx = meter * G.ppb, every = barPx < 22 ? Math.ceil(22 / barPx) : 1;
  for (let bar = Math.floor(x0 / meter); bar * meter < bEnd; bar++) {
    g.fillStyle = "#3a4356"; g.fillRect(xb(bar * meter), top + 2, 1, RH - top - 2);
    if (bar % every === 0) { g.fillStyle = "#9aa3b5"; g.font = "10px Pretendard, Segoe UI, Malgun Gothic"; g.fillText(String(bar + 1), xb(bar * meter) + 4, top + 12); }
  }
  const r = cur()?.result;
  const occ0 = TL.whole ? { start: 0 } : layout().occ.find((o) => o.name === V.keySec);
  if (r?.chords && occ0) {
    g.font = "11px Pretendard, Segoe UI, Malgun Gothic"; g.fillStyle = "#f5c77a";
    let lastX = -99;
    for (const ch of r.chords) {
      const b = ch.t / r.spb - occ0.start;
      if (b < -1e-6 || b >= beats - 1e-6 || b < x0 - 4 || b > bEnd) continue;
      const x = xb(b) + 4;
      if (x - lastX > 26) { g.fillText(ch.name, x, RH - 5); lastX = x; }
    }
  }
  g.restore();
  g.fillStyle = "#11141a"; g.fillRect(0, 0, KW, RH);
  g.fillStyle = "#9aa3b5"; g.font = "10px Pretendard, Segoe UI, Malgun Gothic"; g.fillText(TL.whole ? "곡 전체" : `${V.keySec || ""} 구간`, 4, TL.whole ? 26 : 13); g.fillStyle = "#586174"; g.fillText("화음", 4, RH - 5);
  // 세기 줄
  const vy0 = gy1 + 4;
  g.fillStyle = "#0b0d12"; g.fillRect(0, gy1, w, h - gy1);
  g.fillStyle = "#9aa3b5"; g.font = "10px Pretendard, Segoe UI, Malgun Gothic"; g.fillText("세기", 6, vy0 + 14);
  g.save(); g.beginPath(); g.rect(KW, gy1, w - KW, h - gy1); g.clip();
  for (const n of K.notes) {
    if (n.b + n.l < x0 || n.b > bEnd) continue;
    const x = xb(n.b), vh = (n.v / 127) * (VH - 6);
    g.fillStyle = n.sel ? "#fff" : col;
    g.fillRect(x, h - 3 - vh, Math.max(2, Math.min(6, n.l * G.ppb - 1)), vh);
  }
  // 재생 위치
  const kb = keyPlayBeat();
  g.restore();
  if (kb !== null && xb(kb) >= KW) { g.fillStyle = "#fff"; g.fillRect(Math.round(xb(kb)), 0, 1, h); }
  drawKeyOverview(G);
}
// 키 에디터 아래 띠: 보는 범위 전체와 지금 보이는 곳. 끌거나 눌러서 옮깁니다.
function drawKeyOverview(G = keyGeom()) {
  const c = $("keyOver");
  if (!c?.clientWidth) return;
  const { g, w, h } = fitCanvas(c, 16);
  const { TL, beats, KW } = G;
  g.fillStyle = "#0b0d12"; g.fillRect(0, 0, w, h);
  const sx = (b) => KW + (b / beats) * (w - KW - 6);
  for (const o of TL.occ) { g.fillStyle = secColor(o.name); g.globalAlpha = o.repeat ? 0.18 : 0.32; g.fillRect(sx(o.start), 3, sx(o.start + o.beats) - sx(o.start) - 1, h - 6); }
  g.globalAlpha = 0.9; g.fillStyle = trackColor(V.sel);
  for (const n of [...K.notes, ...K.ghost]) g.fillRect(sx(n.b), 4 + (1 - (n.p % 24) / 24) * (h - 9), Math.max(1, sx(n.b + n.l) - sx(n.b)), 1.5);
  g.globalAlpha = 1;
  const a = sx(G.x0), b = sx(Math.min(beats, G.x0 + G.vis));
  g.fillStyle = "rgba(255,255,255,.08)"; g.fillRect(a, 1, b - a, h - 2);
  g.strokeStyle = "rgba(255,255,255,.75)"; g.lineWidth = 1; g.strokeRect(a + 0.5, 1.5, Math.max(4, b - a - 1), h - 3);
  const kb = keyPlayBeat();
  if (kb !== null) { g.fillStyle = "#fff"; g.fillRect(sx(kb), 0, 1, h); }
  g.fillStyle = "#11141a"; g.fillRect(0, 0, KW, h);
  g.fillStyle = "#7d8699"; g.font = "9px Pretendard, Segoe UI, Malgun Gothic"; g.fillText(`${Math.round((G.vis / beats) * 100 > 100 ? 100 : (G.vis / beats) * 100)}% 보임`, 5, 11);
}
$("keyOver").addEventListener("mousedown", (e) => {
  const c = e.currentTarget, r = c.getBoundingClientRect();
  const to = (ev) => { const G = keyGeom(); const f = (ev.clientX - r.left - G.KW) / (r.width - G.KW - 6); K.x0 = f * G.beats - G.vis / 2; drawKey(); };
  to(e);
  const up = () => { window.removeEventListener("mousemove", to); window.removeEventListener("mouseup", up); };
  window.addEventListener("mousemove", to); window.addEventListener("mouseup", up);
});
$("keyZoomIn").onclick = () => keyZoom(1.5);
$("keyZoomOut").onclick = () => keyZoom(1 / 1.5);
$("keyZoomFit").onclick = () => { K.zoom = "fit"; K.x0 = 0; drawKey(); };
function toggleFollow() { K.follow = !K.follow; $("followBtn").classList.toggle("on", K.follow); toast(K.follow ? "재생 위치를 따라 화면이 흐릅니다" : "따라가기를 껐습니다. 화면이 고정됩니다"); }
$("followBtn").onclick = toggleFollow;
function keyHit(G, x, y) {
  const p = G.pAt(y);
  const b = G.bx(x);
  for (let i = K.notes.length - 1; i >= 0; i--) {
    const n = K.notes[i];
    if (n.p === p && b >= n.b && b <= n.b + n.l) return { n, edge: G.xb(n.b + n.l) - x < 6 && n.l * G.ppb > 10 };
  }
  return null;
}
const kc = $("keyCanvas");
kc.addEventListener("mousedown", (e) => {
  kc.focus();
  const G = keyGeom();
  const r = kc.getBoundingClientRect();
  const x = e.clientX - r.left, y = e.clientY - r.top;
  if (x < G.KW) return;
  const minLen = V.snap > 0 ? V.snap : 1 / 16;
  if (y >= G.gy1) { // 세기 줄
    const setVel = (ev) => {
      const xx = ev.clientX - r.left, yy = ev.clientY - r.top;
      const v = clamp(Math.round(((G.h - 3 - yy) / (G.VH - 6)) * 127), 1, 127);
      const hasSel = K.notes.some((n) => n.sel);
      for (const n of K.notes) {
        const nx = G.xb(n.b);
        if (xx >= nx - 3 && xx <= nx + Math.max(6, Math.min(n.l * G.ppb, 8))) if (!hasSel || n.sel) n.v = v;
      }
      drawKey();
    };
    K.drag = { mode: "vel" };
    setVel(e);
    const up = () => { window.removeEventListener("mousemove", setVel); window.removeEventListener("mouseup", up); K.drag = null; commitKey(); };
    window.addEventListener("mousemove", setVel); window.addEventListener("mouseup", up);
    return;
  }
  if (y < G.gy0) { // 위 눈금자: 재생 위치
    const occ = G.TL.whole ? { start: 0 } : layout().occ.find((o) => o.name === V.keySec);
    if (occ) seek((occ.start + clamp(G.bx(x), 0, G.beats)) * spbNow());
    return;
  }
  const hit = keyHit(G, x, y);
  const tool = e.button === 2 ? "erase" : V.tool;
  if (tool === "erase" || (tool === "draw" && hit)) {
    let removed = false;
    const erase = (ev) => {
      const hh = keyHit(G, ev.clientX - r.left, ev.clientY - r.top);
      if (hh) { K.notes.splice(K.notes.indexOf(hh.n), 1); removed = true; drawKey(); }
    };
    K.drag = { mode: "erase" };
    erase(e);
    const up = () => { window.removeEventListener("mousemove", erase); window.removeEventListener("mouseup", up); K.drag = null; if (removed) commitKey(); };
    window.addEventListener("mousemove", erase); window.addEventListener("mouseup", up);
    return;
  }
  let mode, targets;
  if (hit) {
    if (e.shiftKey || e.ctrlKey) hit.n.sel = !hit.n.sel;
    else if (!hit.n.sel) { for (const n of K.notes) n.sel = false; hit.n.sel = true; }
    mode = hit.edge ? "resize" : "move";
    targets = K.notes.filter((n) => n.sel);
  } else if (tool === "draw") {
    const p = G.pAt(y);
    if (p === undefined) return;
    const b = V.snap > 0 ? Math.floor(G.bx(x) / V.snap) * V.snap : G.bx(x);
    const at = G.occAt(b);
    if (!at) return;
    if (at.repeat) { toast(`여기는 ${at.name} 구간의 반복입니다. 처음 나오는 ${at.name}에서 고치면 여기도 같이 바뀝니다`); return; }
    for (const n of K.notes) n.sel = false;
    const n = { b: clamp(b, 0, G.beats - minLen), l: minLen, p, v: clamp(Number($("keyVel").value) || 90, 1, 127), sel: true };
    K.notes.push(n);
    mode = "resize"; targets = [n];
  } else {
    if (!e.shiftKey) for (const n of K.notes) n.sel = false;
    K.drag = { mode: "band", x0: x, y0: y, x1: x, y1: y };
  }
  if (mode) K.drag = { mode, x0: x, y0: y, orig: targets.map((n) => ({ n, b: n.b, l: n.l, p: n.p })), moved: tool === "draw" && !hit };
  drawKey();
  const move = (ev) => {
    const d = K.drag;
    const xx = ev.clientX - r.left, yy = ev.clientY - r.top;
    if (d.mode === "band") {
      d.x1 = xx; d.y1 = yy;
      const b0 = G.bx(Math.min(d.x0, xx)), b1 = G.bx(Math.max(d.x0, xx));
      const pa = G.pAt(Math.min(d.y0, yy)), pb = G.pAt(Math.max(d.y0, yy));
      const i0 = G.rows.indexOf(pa), i1 = G.rows.indexOf(pb);
      for (const n of K.notes) { const ri = G.rows.indexOf(n.p); n.sel = n.b < b1 && n.b + n.l > b0 && ri >= (i0 < 0 ? 0 : i0) && ri <= (i1 < 0 ? G.rows.length - 1 : i1); }
    } else {
      const dbRaw = G.bx(xx) - G.bx(d.x0);
      const db = V.snap > 0 ? Math.round(dbRaw / V.snap) * V.snap : dbRaw;
      if (Math.abs(xx - d.x0) > 2 || Math.abs(yy - d.y0) > 2) d.moved = true;
      if (d.mode === "move") {
        const drow = Math.round((yy - d.y0) / G.rowH);
        for (const o of d.orig) {
          o.n.b = clamp(o.b + db, 0, G.beats - Math.min(o.l, 1 / 16));
          const ri = clamp(G.rows.indexOf(o.p) + drow, 0, G.rows.length - 1);
          o.n.p = G.rows[ri];
        }
        K.hover = d.orig[0]?.n.p;
      } else {
        for (const o of d.orig) {
          const end = V.snap > 0 ? Math.round((G.bx(xx)) / V.snap) * V.snap : G.bx(xx);
          o.n.l = clamp(d.orig.length === 1 ? end - o.b : o.l + db, minLen, G.beats - o.b);
        }
      }
    }
    drawKey();
  };
  const up = () => {
    window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up);
    const d = K.drag; K.drag = null; K.hover = null;
    if (d && d.mode !== "band" && d.moved) commitKey(); else drawKey();
  };
  window.addEventListener("mousemove", move); window.addEventListener("mouseup", up);
});
kc.addEventListener("contextmenu", (e) => e.preventDefault());
kc.addEventListener("wheel", (e) => {
  e.preventDefault();
  const G = keyGeom();
  if (e.ctrlKey) { keyZoom(e.deltaY < 0 ? 1.2 : 1 / 1.2, e.clientX - kc.getBoundingClientRect().left); return; }
  if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) { K.x0 += (e.deltaX || e.deltaY) / G.ppb; drawKey(); return; }
  K.scroll = (K.scroll || 0) + e.deltaY * 0.6; drawKey();
}, { passive: false });
kc.addEventListener("mousemove", (e) => {
  if (K.drag) return;
  const G = keyGeom();
  const r = kc.getBoundingClientRect();
  const x = e.clientX - r.left, y = e.clientY - r.top;
  const hit = x > G.KW && y > G.gy0 && y < G.gy1 ? keyHit(G, x, y) : null;
  kc.style.cursor = y >= G.gy1 ? "ns-resize" : hit?.edge ? "ew-resize" : V.tool === "draw" ? "crosshair" : V.tool === "erase" ? "not-allowed" : hit ? "move" : "default";
  const p = y > G.gy0 && y < G.gy1 ? G.pAt(y) : null;
  if (p !== K.hover) { K.hover = p; drawKey(); }
});
function keyKeys(e) {
  const sel = K.notes.filter((n) => n.sel);
  if ((e.key === "Delete" || e.key === "Backspace") && sel.length) { K.notes = K.notes.filter((n) => !n.sel); commitKey(); return true; }
  if (e.ctrlKey && (e.key === "a" || e.key === "A")) { for (const n of K.notes) n.sel = true; drawKey(); return true; }
  if (e.key === "Escape") { for (const n of K.notes) n.sel = false; drawKey(); return true; }
  if ((e.key === "q" || e.key === "Q") && !e.ctrlKey) { quantize(); return true; }
  if (!sel.length) return false;
  const G = keyGeom();
  if (e.key === "ArrowUp" || e.key === "ArrowDown") {
    const d = (e.key === "ArrowUp" ? 1 : -1) * (e.shiftKey ? 12 : 1);
    for (const n of sel) { const ri = G.rows.indexOf(n.p) - (G.drums ? d : 0); n.p = G.drums ? G.rows[clamp(ri, 0, G.rows.length - 1)] : clamp(n.p + d, 0, 127); }
    commitKey(); return true;
  }
  if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
    const s = (V.snap || 0.25) * (e.key === "ArrowLeft" ? -1 : 1);
    for (const n of sel) n.b = clamp(n.b + s, 0, G.beats - n.l);
    commitKey(); return true;
  }
  return false;
}

// ---------------------------------------------------------------- 믹서
let meterPeak = [];
function buildMixer() {
  const box = $("mixer");
  box.innerHTML = "";
  meterPeak = [];
  song.tracks.forEach((t, i) => {
    const inst = META.instruments.find((x) => x.name === t.instrument);
    const rv = t.reverb ?? song.reverb ?? 0.35;
    const d = document.createElement("div");
    d.className = "strip" + (i === V.sel ? " sel" : "");
    d.dataset.i = i;
    d.innerHTML = `<span class="ticon" style="--c:${trackColor(i)}">${famIcon(t)}</span><div class="sub">${inst?.ko || t.instrument}<br>${ROLE_KO[t.role || "melody"]}${song.banks === "all" && !(inst?.banks?.length === 1 && inst.banks[0] === "musescore") ? " · GU" : ""}</div>
      <div class="knob"><span>잔향<b class="rv">${Math.round(rv * 100)}</b></span><input class="rev" type="range" min="0" max="1" step="0.05" value="${rv}"></div>
      <div class="knob"><span>좌우<b class="pn">${panText(t.pan ?? 0)}</b></span><input class="pan" type="range" min="-1" max="1" step="0.05" value="${t.pan ?? 0}"></div>
      <div class="ms"><button class="m ${t.mute ? "on" : ""}">M</button><button class="s ${solo.has(t.id) ? "on" : ""}">S</button></div>
      <div class="fader"><input class="vol" type="range" min="0" max="1" step="0.01" value="${t.volume ?? 0.8}"><canvas></canvas></div>
      <div class="db">${volDb(t.volume ?? 0.8).replace(" dB", "")}</div>
      <div class="nm" style="background:${trackColor(i)}" title="${t.id}">${t.id}</div>`;
    const q = (s) => d.querySelector(s);
    d.onmousedown = (e) => { if (!e.target.closest("input, button")) selectTrack(i); };
    q(".vol").oninput = (e) => { q(".db").textContent = volDb(Number(e.target.value)).replace(" dB", ""); };
    q(".vol").onchange = (e) => { t.volume = Number(e.target.value); drawInspector(); changed(); };
    q(".pan").oninput = (e) => { q(".pn").textContent = panText(Number(e.target.value)); };
    q(".pan").onchange = (e) => { t.pan = Number(e.target.value); drawInspector(); changed(); };
    q(".rev").oninput = (e) => { q(".rv").textContent = Math.round(Number(e.target.value) * 100); };
    q(".rev").onchange = (e) => { t.reverb = Number(e.target.value); drawInspector(); changed(); };
    q(".m").onclick = () => { toggleMute(i); drawInspector(); };
    q(".s").onclick = () => { toggleSolo(i); drawInspector(); };
    box.appendChild(d);
  });
  const m = cur()?.result?.measures;
  const d = document.createElement("div");
  d.className = "strip master";
  d.innerHTML = `<span class="ticon master">${icon("i-vol")}</span><div class="sub">마스터<br>${m ? `${m.lufs} LUFS` : ""}</div>
    <div class="knob"><span>목표<b>${song.loudness ?? -16} LUFS</b></span></div>
    <div class="knob"><span>피크<b>${m?.truePeakDb ?? "-"}</b></span></div>
    <div class="fader"><input class="vol" type="range" min="0" max="1" step="0.01" value="${gain.gain.value}" title="듣는 음량"><canvas></canvas></div>
    <div class="db">모니터</div>
    <div class="nm master">Stereo Out</div>`;
  d.querySelector(".vol").oninput = (e) => { gain.gain.value = Number(e.target.value); $("vol").value = e.target.value; };
  box.appendChild(d);
}
function meterColor(g, h) {
  const gr = g.createLinearGradient(0, h, 0, 0);
  gr.addColorStop(0, "#0f9f6e"); gr.addColorStop(0.62, "#34d399"); gr.addColorStop(0.82, "#fbbf24"); gr.addColorStop(1, "#f87171");
  return gr;
}
const dbToY = (db) => clamp((db + 60) / 60, 0, 1);
function drawMeters() {
  const r = cur()?.result;
  const M = r?.meters;
  const idx = M ? Math.floor(position() / M.hop) : -1;
  const now = performance.now();
  const level = (arr) => (playing && arr && idx >= 0 && idx < arr.length ? arr[idx] : -60);
  // 트랙 머리의 작은 미터
  document.querySelectorAll(".th .meter i").forEach((el, i) => { el.style.width = `${dbToY(level(M?.tracks?.[i])) * 100}%`; });
  if ($("tab-mix").classList.contains("on")) {
    const strips = document.querySelectorAll("#mixer .strip");
    strips.forEach((s, i) => {
      const c = s.querySelector("canvas");
      if (!c) return;
      const master = s.classList.contains("master");
      const { g, w, h } = fitCanvas(c);
      g.fillStyle = "#07090c"; g.fillRect(0, 0, w, h);
      const vals = master ? [level(M?.master?.rms), level(M?.master?.peak)] : [level(M?.tracks?.[i])];
      const vol = master ? 20 * Math.log10(Math.max(gain.gain.value, 1e-4)) : 0;
      vals.forEach((db, k) => {
        const v = dbToY(db + vol);
        const bw = w / vals.length;
        g.fillStyle = meterColor(g, h); g.fillRect(k * bw + 1, h * (1 - v), bw - 2, h * v);
      });
      const top = dbToY(Math.max(...vals) + vol);
      const pk = meterPeak[i] || { v: 0, t: 0 };
      if (top >= pk.v || now - pk.t > 1200) meterPeak[i] = { v: top, t: now };
      g.fillStyle = "#fff"; g.fillRect(0, h * (1 - meterPeak[i].v), w, 1);
      g.fillStyle = "rgba(255,255,255,.18)";
      for (const db of [-6, -12, -24, -36, -48]) g.fillRect(0, h * (1 - dbToY(db)), w, 1);
    });
  }
}

// ---------------------------------------------------------------- 구간·화성
function drawSections() {
  const box = $("sections");
  box.innerHTML = "";
  for (const [name, sec] of Object.entries(song.sections)) {
    const d = document.createElement("div");
    d.className = "sec";
    d.innerHTML = `<div class="head" style="background:${secColor(name)}"><input class="name" value="${name}" title="이름"><input class="bars" type="number" min="1" max="64" value="${sec.bars ?? ""}" title="마디 수"> 마디 <span class="grow"></span><button class="mini del" title="지우기">✕</button></div>
      <div class="body"><label>화성 진행<input class="chords" value="${(sec.chords || "").replace(/"/g, "&quot;")}" placeholder="D | Bm | G A | D"></label>
      <label>기운 (악기 밀도·세기) <input class="energy" type="range" min="0" max="1" step="0.05" value="${sec.energy ?? 0.6}"></label></div>`;
    d.querySelector(".name").onchange = (e) => {
      const nn = e.target.value.trim();
      if (!nn || song.sections[nn]) { e.target.value = name; return; }
      song.sections = Object.fromEntries(Object.entries(song.sections).map(([k, v]) => [k === name ? nn : k, v]));
      song.form = (song.form || []).map((f) => (f === name ? nn : f));
      for (const t of song.tracks) {
        if (t.notes?.[name] != null) { t.notes[nn] = t.notes[name]; delete t.notes[name]; }
        if (t.in) t.in = t.in.map((x) => (x === name ? nn : x));
      }
      if (V.keySec === name) V.keySec = nn;
      refreshAll(); changed();
    };
    d.querySelector(".bars").onchange = (e) => { sec.bars = Number(e.target.value); changed(); drawAll(); };
    d.querySelector(".chords").onchange = (e) => { sec.chords = e.target.value; changed(); };
    d.querySelector(".energy").onchange = (e) => { sec.energy = Number(e.target.value); changed(); };
    d.querySelector(".del").onclick = () => {
      if (Object.keys(song.sections).length < 2) return;
      delete song.sections[name];
      song.form = (song.form || []).filter((f) => f !== name);
      refreshAll(); changed();
    };
    box.appendChild(d);
  }
}
$("addSec").onclick = () => {
  let n = "A".charCodeAt(0);
  while (song.sections[String.fromCharCode(n)]) n++;
  const name = String.fromCharCode(n);
  song.sections[name] = { bars: 4, chords: "C | G | Am | F", energy: 0.6 };
  song.form = [...(song.form || []), name];
  refreshAll(); changed();
};

// ---------------------------------------------------------------- 멜로디 글 표기 · JSON
function fillMelodySelectors() {
  const cur0 = $("melTrack").value;
  $("melTrack").innerHTML = song.tracks.map((t) => `<option>${t.id}</option>`).join("");
  if (song.tracks.some((t) => t.id === cur0)) $("melTrack").value = cur0;
  else { const m = song.tracks.find((t) => t.role === "melody"); if (m) $("melTrack").value = m.id; }
  const cs = $("melSec").value;
  $("melSec").innerHTML = Object.keys(song.sections).map((s) => `<option>${s}</option>`).join("");
  if (song.sections[cs]) $("melSec").value = cs;
  refreshMelodyBox();
}
function refreshMelodyBox() {
  const t = song.tracks.find((x) => x.id === $("melTrack").value);
  const sec = $("melSec").value;
  if (!t) { $("melText").value = ""; $("melNote").textContent = ""; return; }
  const own = t.notes?.[sec];
  const gen = cur()?.result?.generated?.[t.id]?.[sec];
  if (typeof own === "string") { $("melText").value = own; $("melNote").textContent = "직접 적은 글 표기입니다"; }
  else if (Array.isArray(own)) { $("melText").value = ""; $("melNote").textContent = "키 에디터에서 고친 음표 목록입니다. 글로 적어 적용하면 글 표기로 바뀝니다."; }
  else { $("melText").value = gen || ""; $("melNote").textContent = gen ? "생성기가 채운 멜로디입니다. 고쳐서 적용하면 이 글을 씁니다." : "이 트랙은 생성기가 연주합니다. 글을 적어 적용하면 그 음을 씁니다."; }
}
$("melTrack").onchange = refreshMelodyBox;
$("melSec").onchange = refreshMelodyBox;
$("melApply").onclick = () => {
  const t = song.tracks.find((x) => x.id === $("melTrack").value);
  if (!t) return;
  const v = $("melText").value.trim();
  t.notes ||= {};
  if (v) t.notes[$("melSec").value] = v; else delete t.notes[$("melSec").value];
  K.track = -1;
  changed({ immediate: true });
};
$("jsonApply").onclick = () => {
  try { song = JSON.parse($("json").value); refreshAll(); changed({ immediate: true }); }
  catch (e) { status("JSON 오류: " + e.message, "err"); }
};

// ---------------------------------------------------------------- 검사
function showChecks(r) {
  const s = $("summary");
  const sum = r.summary;
  s.className = "summary " + (sum.ok ? "ok" : "bad");
  s.textContent = sum.ok ? `통과 ${sum.passed}/${sum.total}${sum.warns ? ` · 주의 ${sum.warns}` : ""}` : `실패 ${sum.errors} · 주의 ${sum.warns} · 통과 ${sum.passed}/${sum.total}`;
  $("checks").innerHTML = r.items.map((i) => `<li class="${i.level}" title="${i.id}">${i.msg}</li>`).join("");
  const b = $("checkBadge");
  b.textContent = sum.ok ? (sum.warns ? `주의 ${sum.warns}` : "통과") : `실패 ${sum.errors}`;
  b.className = "badge " + (sum.ok ? (sum.warns ? "warn" : "ok") : "bad");
}

// ---------------------------------------------------------------- 분석 (파형·스펙트로그램·실시간 스펙트럼)
function peaks(buffer, n = 1600) {
  const L = buffer.getChannelData(0), Rr = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : L;
  const out = new Float32Array(n * 2), per = L.length / n;
  for (let x = 0; x < n; x++) {
    let mn = 0, mx = 0;
    for (let i = Math.floor(x * per); i < Math.floor((x + 1) * per); i++) { const v = (L[i] + Rr[i]) / 2; if (v < mn) mn = v; if (v > mx) mx = v; }
    out[x * 2] = mn; out[x * 2 + 1] = mx;
  }
  return out;
}
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len;
    for (let i = 0; i < n; i += len) for (let k = 0; k < len / 2; k++) {
      const wr = Math.cos(ang * k), wi = Math.sin(ang * k), a = i + k, b = a + len / 2;
      const vr = re[b] * wr - im[b] * wi, vi = re[b] * wi + im[b] * wr;
      re[b] = re[a] - vr; im[b] = im[a] - vi; re[a] += vr; im[a] += vi;
    }
  }
}
function heat(v) {
  const stops = [[8, 8, 20], [60, 15, 90], [180, 40, 90], [250, 140, 40], [255, 240, 160]];
  const x = clamp(v, 0, 0.9999) * (stops.length - 1), i = Math.floor(x), f = x - i;
  return stops[i].map((c, k) => Math.round(c + (stops[i + 1][k] - c) * f));
}
function spectrogram(buffer, cols = 600, rows = 140) {
  const L = buffer.getChannelData(0), N = 2048, sr = buffer.sampleRate;
  const img = new ImageData(cols, rows);
  const re = new Float64Array(N), im = new Float64Array(N);
  const fLo = Math.log(40), fHi = Math.log(16000);
  for (let x = 0; x < cols; x++) {
    const c = Math.floor((x + 0.5) * L.length / cols) - N / 2;
    for (let i = 0; i < N; i++) { const j = clamp(c + i, 0, L.length - 1); re[i] = L[j] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / N)); im[i] = 0; }
    fft(re, im);
    for (let y = 0; y < rows; y++) {
      const f = Math.exp(fHi - (fHi - fLo) * y / (rows - 1));
      const bin = Math.min(N / 2 - 1, Math.round(f / sr * N));
      const db = 20 * Math.log10(Math.hypot(re[bin], im[bin]) / (N / 4) + 1e-12);
      const [r, g, b] = heat((db + 100) / 80);
      const o = (y * cols + x) * 4;
      img.data[o] = r; img.data[o + 1] = g; img.data[o + 2] = b; img.data[o + 3] = 255;
    }
  }
  const c = document.createElement("canvas");
  c.width = cols; c.height = rows;
  c.getContext("2d").putImageData(img, 0, 0);
  return c;
}
function drawWave() {
  const c = $("wave");
  if (!c.clientWidth) return;
  const { g, w, h } = fitCanvas(c, 100);
  g.fillStyle = "#0b0d12"; g.fillRect(0, 0, w, h);
  const half = h / 2;
  [["A", 0, "#8d8f98"], ["B", half, "#3fa9f5"]].forEach(([k, y0, col]) => {
    const e = R[k];
    if (which === k) { g.fillStyle = "rgba(63,169,245,.07)"; g.fillRect(0, y0, w, half); }
    g.fillStyle = "#7d8699"; g.font = "10px Pretendard, Segoe UI, Malgun Gothic"; g.fillText(k === "A" ? "A 전" : "B 후", 4, y0 + 11);
    if (!e) return;
    const p = e.peaks, n = p.length / 2, mid = y0 + half / 2;
    g.fillStyle = col;
    for (let x = 0; x < w; x++) { const i = Math.floor((x / w) * n); g.fillRect(x, mid - p[i * 2 + 1] * half / 2, 1, Math.max(1, (p[i * 2 + 1] - p[i * 2]) * half / 2)); }
  });
  const e = cur();
  if (e) { const x = (position() / e.buffer.duration) * w; g.fillStyle = "#fff"; g.fillRect(x, 0, 1.5, h); }
  $("abInfo").textContent = R.A && R.B ? `A ${R.A.result.seconds.toFixed(1)}초 ${R.A.result.measures.lufs} LUFS · B ${R.B.result.seconds.toFixed(1)}초 ${R.B.result.measures.lufs} LUFS${R.A.result.sha === R.B.result.sha ? " · 같은 소리" : ""}` : "";
}
function drawSpectro() {
  const c = $("spectro");
  if (!c.clientWidth) return;
  const { g, w, h } = fitCanvas(c);
  g.fillStyle = "#0b0d12"; g.fillRect(0, 0, w, h);
  const e = cur();
  if (e?.spectro) { g.imageSmoothingEnabled = true; g.drawImage(e.spectro, 0, 0, w, h); const x = (position() / e.buffer.duration) * w; g.fillStyle = "#fff"; g.fillRect(x, 0, 1.5, h); }
  g.fillStyle = "#cfd5e6"; g.font = "10px Pretendard, Segoe UI, Malgun Gothic"; g.fillText("16k", 3, 10); g.fillText("40Hz", 3, h - 3);
}
const liveData = new Float32Array(analyser.frequencyBinCount);
function drawLive() {
  const c = $("live");
  if (!c.clientWidth) return;
  const { g, w, h } = fitCanvas(c);
  g.fillStyle = "#0b0d12"; g.fillRect(0, 0, w, h);
  analyser.getFloatFrequencyData(liveData);
  const bars = 48, fLo = Math.log(40), fHi = Math.log(16000);
  for (let b = 0; b < bars; b++) {
    const f0 = Math.exp(fLo + (fHi - fLo) * b / bars), f1 = Math.exp(fLo + (fHi - fLo) * (b + 1) / bars);
    let m = -140;
    for (let i = Math.floor(f0 / ctx.sampleRate * analyser.fftSize); i <= Math.ceil(f1 / ctx.sampleRate * analyser.fftSize) && i < liveData.length; i++) m = Math.max(m, liveData[i]);
    const v = Math.max(0, (m + 100) / 80);
    const [r, gg, bb] = heat(v);
    g.fillStyle = `rgb(${r},${gg},${bb})`;
    g.fillRect((b / bars) * w + 1, h - v * h, w / bars - 2, v * h);
  }
}
$("wave").onclick = (e) => { const e2 = cur(); if (!e2) return; const r = e.currentTarget.getBoundingClientRect(); seek(((e.clientX - r.left) / r.width) * e2.buffer.duration); };

// ---------------------------------------------------------------- 그리기 · 시간 표시
function drawAll() {
  if (!song || !META) return;
  drawProject();
  if ($("tab-key").classList.contains("on")) drawKey();
  if ($("tab-ana").classList.contains("on")) { drawWave(); drawSpectro(); }
}
function fmtTime(t) { const m = Math.floor(t / 60), s = t - m * 60; return `${m}:${s.toFixed(1).padStart(4, "0")}`; }
function fmtBars(b) {
  const meter = Number(song?.meter) || 4;
  const bar = Math.floor(b / meter) + 1, beat = Math.floor(b % meter) + 1, six = Math.floor((b % 1) * 4) + 1;
  return `${bar}. ${beat}. ${six}`;
}
let lastPos = -1;
function frame() {
  const p = position();
  if (playing || p !== lastPos) {
    lastPos = p;
    // 따라가기: 재생 위치가 화면 왼쪽 30%를 지나면 그 자리에 두고 트랙이 흐름 (곡 전체가 보이면 움직이지 않음)
    if (playing && K.follow && !V.fit) {
      const vis = $("lanes").clientWidth / V.ppb, pb = posBeats();
      if (pb < V.x0 || pb > V.x0 + vis * FOLLOW_AT) V.x0 = pb - vis * FOLLOW_AT;
    }
    drawProject();
    if ($("tab-key").classList.contains("on")) drawKey();
    if ($("tab-ana").classList.contains("on")) { drawWave(); drawSpectro(); }
  }
  if ($("tab-ana").classList.contains("on")) drawLive();
  drawMeters();
  $("posBars").textContent = fmtBars(posBeats());
  $("posTime").textContent = fmtTime(p);
  requestAnimationFrame(frame);
}

// ---------------------------------------------------------------- 탭 · 나누개
function showTab(name) {
  document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === name));
  document.querySelectorAll(".tabpane").forEach((p) => p.classList.toggle("on", p.id === "tab-" + name));
  if (name === "mix") buildMixer();
  drawAll();
}
document.querySelectorAll("#tabs button").forEach((b) => (b.onclick = () => showTab(b.dataset.tab)));
$("splitter").addEventListener("mousedown", (e) => {
  const startY = e.clientY, startH = $("lower").offsetHeight;
  const move = (ev) => { $("lower").style.height = clamp(startH - (ev.clientY - startY), 120, window.innerHeight - 260) + "px"; drawAll(); };
  const up = () => { window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up); };
  window.addEventListener("mousemove", move); window.addEventListener("mouseup", up);
});
new ResizeObserver(() => drawAll()).observe(document.body);

// ---------------------------------------------------------------- 도구 막대 · 단축키
function setTool(t) { V.tool = t; document.querySelectorAll("[data-tool]").forEach((b) => b.classList.toggle("on", b.dataset.tool === t)); }
document.querySelectorAll("[data-tool]").forEach((b) => (b.onclick = () => setTool(b.dataset.tool)));
$("snap").onchange = (e) => { V.snap = Number(e.target.value); drawKey(); };
$("playBtn").onclick = () => (playing ? stop() : play());
$("stopBtn").onclick = () => { if (playing) stop(); else seek(V.cycle.on ? V.cycle.a * spbNow() : 0); };
$("rewBtn").onclick = () => seek(V.cycle.on ? V.cycle.a * spbNow() : 0);
function toggleCycle() {
  if (V.cycle.b <= V.cycle.a) { const o = layout().occ.find((q) => q.name === V.keySec) || layout().occ[0]; if (o) { V.cycle.a = o.start; V.cycle.b = o.start + o.beats; } }
  V.cycle.on = !V.cycle.on;
  $("cycleBtn").classList.toggle("on", V.cycle.on);
  if (playing) startAt(position());
  drawProject();
}
$("cycleBtn").onclick = toggleCycle;
$("undoBtn").onclick = () => undoRedo(undoStack, redoStack);
$("redoBtn").onclick = () => undoRedo(redoStack, undoStack);
document.addEventListener("keydown", (e) => {
  if (document.querySelector("dialog[open]")) return; // 대화 상자가 열려 있으면 Esc·Enter는 대화 상자 몫
  if ((e.key === "f" || e.key === "F") && !e.ctrlKey && !e.target.closest?.("input, textarea, select")) { e.preventDefault(); toggleFollow(); return; }
  if (e.ctrlKey && (e.key === "s" || e.key === "S")) { e.preventDefault(); $("saveBtn").click(); return; }
  if (e.target.closest?.("input, textarea, select")) return;
  if (e.ctrlKey && (e.key === "z" || e.key === "Z")) { e.preventDefault(); undoRedo(e.shiftKey ? redoStack : undoStack, e.shiftKey ? undoStack : redoStack); return; }
  if (e.ctrlKey && (e.key === "y" || e.key === "Y")) { e.preventDefault(); undoRedo(redoStack, undoStack); return; }
  if ($("tab-key").classList.contains("on") && keyKeys(e)) { e.preventDefault(); return; }
  if (e.code === "Space") { e.preventDefault(); playing ? stop() : play(); return; }
  if (e.key === "Home" || e.key === ".") { seek(0); return; }
  if (e.key === "/") { toggleCycle(); return; }
  if (e.key === "1") setTool("select");
  if (e.key === "8") setTool("draw");
  if (e.key === "5") setTool("erase");
  if (e.key === "a" || e.key === "A") switchAB("A");
  if (e.key === "b" || e.key === "B") switchAB("B");
  if (e.key === "e" || e.key === "E") showTab("key");
  if ((e.key === "m" || e.key === "M") && !e.ctrlKey) showTab("mix");
});
$("abA").onclick = () => switchAB("A");
$("abB").onclick = () => switchAB("B");
$("pinBtn").onclick = () => { if (R.B) { R.A = R.B; drawAll(); status("지금 소리를 A(기준)로 고정했습니다"); } };
$("vol").oninput = (e) => (gain.gain.value = Number(e.target.value));
$("songSel").onchange = (e) => openSong(e.target.value);
$("saveBtn").onclick = async () => {
  let name = songName;
  const list = await api("/api/songs");
  if (list.find((s) => s.name === name)?.kind === "example") {
    name = prompt("예시 곡은 songs/에 새 이름으로 저장합니다. 이름(영문):", `${songName}_mine`);
    if (!name) return;
  }
  const r = await api(`/api/song/${name}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(song) });
  savedJson = JSON.stringify(song);
  songName = name;
  await loadSongList(name);
  $("saveBtn").classList.remove("dirty");
  status(`${r.saved} 에 저장했습니다`);
  toast("저장했습니다", "ok");
};
$("newBtn").onclick = async () => {
  await loadGames();
  const cur = songInfo(songName)?.game || "";
  $("n_game").innerHTML = `<option value="">없음 (songs/)</option>` + GAMES.filter((g) => !g.missing).map((g) => `<option value="${g.key}">${esc(g.name)}</option>`).join("");
  $("n_game").value = GAMES.some((g) => g.key === cur) ? cur : "";
  $("newDlg").showModal();
};
$("n_ok").onclick = async (e) => {
  e.preventDefault();
  const name = $("n_name").value.trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(name)) { alert("이름은 영문·숫자·_·-만 씁니다"); return; }
  if (SONGS.some((x) => x.name === name)) { alert(`"${name}" 이름의 곡이 이미 있습니다. 다른 이름을 적어 주세요`); return; }
  const s = await post("/api/sketch", { mood: $("n_mood").value, seed: Number($("n_seed").value), banks: $("n_banks").value });
  await api(`/api/song/${name}${gameQ($("n_game").value)}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(s) });
  $("newDlg").close();
  await loadSongList(name);
  await openSong(name);
  toast("새 곡 초안을 만들었습니다", "ok");
};
$("variantSel").onchange = async (e) => {
  const kind = e.target.value;
  e.target.value = "";
  if (!kind) return;
  const s = await post("/api/variant", { song, kind });
  const name = `${songName}_${kind}`;
  await api(`/api/song/${name}${gameQ(songInfo(songName)?.game)}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(s) });
  await loadSongList(name);
  openSong(name);
  toast(`${{ battle: "전투 변주", menu: "메뉴 변주", calm: "휴식 변주", intense: "긴장 변주", victory: "승리 징글", defeat: "패배 징글" }[kind]}를 새 곡으로 만들었습니다`, "ok");
};
// ---------------------------------------------------------------- 내보내기 (저장 위치 / 게임 폴더)
// 게임에 속한 곡은 그 게임의 음악 폴더로 갑니다. 아니면 고른 저장 위치(이 PC에 기억) 안 tunesmith/<이름>/, 비우면 exports/<이름>/.
const LS = { get: (k, d = "") => { try { return localStorage.getItem(k) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };
let lastExportDir = "";
function exportHint() {
  const to = $("x_to").value.trim().replace(/^"(.*)"$/, "$1").replace(/[\\/]+$/, "");
  $("x_hint").textContent = to ? `→ ${to}\\tunesmith\\${songName}\\ 에 만듭니다. 같은 곡을 다시 내보내면 같은 폴더를 덮어씁니다.` : `→ TuneSmith의 exports\\${songName}\\ 에 만듭니다.`;
}
$("exportBtn").onclick = async () => {
  await loadGames().catch(() => {});
  const info = songInfo(songName), g = info?.kind === "game" ? GAMES.find((x) => x.key === info.game) : null;
  $("x_game").hidden = !g;
  $("x_placeBox").hidden = !!g;
  if (g) $("x_game").innerHTML = `<b>게임 「${esc(g.name)}」의 곡</b>이라 그 게임의 음악 폴더로 바로 내보냅니다.<br><code>${esc(g.musicDir)}\\${songName}\\</code>`;
  $("x_to").value = LS.get("ts_export_to");
  $("x_stems").checked = LS.get("ts_export_stems", "1") === "1";
  $("x_out").hidden = true; $("x_reveal").hidden = true; $("x_ok").disabled = false;
  exportHint();
  $("exportDlg").showModal();
};
$("x_to").oninput = exportHint;
$("x_browse").onclick = async () => {
  try { const r = await post("/api/pick-folder", { start: $("x_to").value }); if (r.folder) { $("x_to").value = r.folder; exportHint(); } }
  catch (e) { toast(e.message, "err", 4000); }
};
$("x_reveal").onclick = () => post("/api/reveal", { dir: lastExportDir }).catch((e) => toast(e.message, "err"));
$("x_ok").onclick = async () => {
  const to = $("x_placeBox").hidden ? "" : $("x_to").value.trim(), stems = $("x_stems").checked;
  if (!$("x_placeBox").hidden) LS.set("ts_export_to", to);
  LS.set("ts_export_stems", stems ? "1" : "0");
  $("x_ok").disabled = true;
  const out = $("x_out"); out.hidden = false; out.className = "xout"; out.textContent = stems ? "내보내는 중입니다. 트랙 수만큼 시간이 걸립니다…" : "내보내는 중입니다…";
  status("내보내는 중…", "busy");
  try {
    const r = await post("/api/export", { name: songName, song, stems, to });
    lastExportDir = r.dir;
    out.className = "xout" + (r.ok ? "" : " bad");
    out.innerHTML = `${r.ok ? "내보냈습니다" : "내보냈지만 검사에서 문제가 있습니다. 검사 탭을 보세요"} · 파일 ${r.files.length}개<br><code>${esc(r.dir)}</code>`;
    $("x_reveal").hidden = false;
    status(`${r.ok ? "통과" : "검사 실패"} · ${r.dir} 에 ${r.files.length}개 · sha ${r.wavSha256.slice(0, 12)}`, r.ok ? "" : "err");
    toast(r.ok ? `내보냈습니다 · 파일 ${r.files.length}개` : "내보냈지만 검사에서 문제가 있습니다", r.ok ? "ok" : "err", 4000);
  } catch (err) { out.className = "xout bad"; out.textContent = "내보내지 못했습니다: " + err.message; status("내보내기 오류: " + err.message, "err"); }
  $("x_ok").disabled = false;
};

// ---------------------------------------------------------------- 게임 폴더 연결
async function drawGames() {
  await loadGames();
  $("g_list").innerHTML = GAMES.length ? GAMES.map((g) => `<div class="g${g.missing ? " missing" : ""}"><b>${esc(g.name)}${g.engine ? ` <span class="muted">· ${g.engine}</span>` : ""}${g.missing ? " · 폴더가 없습니다" : ""}</b>
    <span class="p">곡 설계: ${esc(g.songsDir)}</span><span class="p">음악: ${esc(g.musicDir)}</span><button type="button" data-key="${g.key}">연결 끊기</button></div>`).join("")
    : `<p class="muted xhint">아직 연결한 게임이 없습니다.</p>`;
  $("g_list").querySelectorAll("button[data-key]").forEach((b) => (b.onclick = async () => {
    const g = GAMES.find((x) => x.key === b.dataset.key);
    if (!confirm(`「${g.name}」 연결을 끊을까요? 게임 폴더의 파일은 지우지 않습니다. 그 게임의 곡은 다시 연결할 때까지 목록에서 빠집니다.`)) return;
    await post("/api/games/disconnect", { key: g.key });
    await loadSongList(songName); drawGames();
  }));
  // 지금 곡을 어느 게임에 둘지
  const info = songInfo(songName), box = $("g_move");
  if (!info || !GAMES.some((g) => !g.missing)) { box.innerHTML = ""; return; }
  if (info.kind === "example") { box.innerHTML = `<span class="muted">예시 곡은 먼저 저장(내 곡으로)한 뒤 게임에 넣을 수 있습니다.</span>`; return; }
  box.innerHTML = `<span>지금 곡 <code>${songName}</code>을 둘 곳</span><select id="g_moveSel"><option value="">내 곡 (songs/)</option>${GAMES.filter((g) => !g.missing).map((g) => `<option value="${g.key}">게임 · ${esc(g.name)}</option>`).join("")}</select><button type="button" id="g_moveOk">옮기기</button>`;
  $("g_moveSel").value = info.game || "";
  $("g_moveOk").onclick = async () => {
    const to = $("g_moveSel").value;
    if ((info.game || "") === to) return;
    if (JSON.stringify(song) !== savedJson) await api(`/api/song/${songName}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(song) });
    savedJson = JSON.stringify(song); $("saveBtn").classList.remove("dirty");
    try { const r = await post(`/api/song/${songName}/move`, { game: to }); await loadSongList(songName); drawGames(); toast("옮겼습니다", "ok"); status(`${r.saved} 로 옮겼습니다`); }
    catch (e) { toast(e.message, "err", 5000); }
  };
}
async function guessMusic() {
  const dir = $("g_dir").value.trim().replace(/^"(.*)"$/, "$1");
  if (!dir) { $("g_hint").textContent = ""; return; }
  const r = await api(`/api/games/guess?dir=${encodeURIComponent(dir)}`).catch(() => ({ ok: false }));
  if (!r.ok) { $("g_hint").textContent = "폴더를 찾지 못했습니다"; return; }
  $("g_music").value = r.music;
  if (!$("g_name").value.trim()) $("g_name").value = dir.split(/[\\/]/).filter(Boolean).pop();
  $("g_hint").textContent = r.engine ? `${r.engine} 프로젝트로 보여서 음악 폴더를 ${r.music} 로 정했습니다. 바꿔도 됩니다.` : "엔진을 알아보지 못해 음악 폴더를 audio/music 로 정했습니다. 바꿔도 됩니다.";
}
$("gamesBtn").onclick = async () => { $("g_dir").value = ""; $("g_name").value = ""; $("g_music").value = ""; $("g_hint").textContent = ""; await drawGames(); $("gamesDlg").showModal(); };
$("g_dir").onchange = guessMusic;
$("g_browse").onclick = async () => {
  try { const r = await post("/api/pick-folder", { start: $("g_dir").value }); if (r.folder) { $("g_dir").value = r.folder; $("g_name").value = ""; guessMusic(); } }
  catch (e) { toast(e.message, "err", 4000); }
};
$("g_ok").onclick = async () => {
  try {
    const g = await post("/api/games/connect", { dir: $("g_dir").value, name: $("g_name").value, music: $("g_music").value });
    toast(`게임 「${g.name}」을(를) 연결했습니다`, "ok");
    $("g_dir").value = ""; $("g_name").value = ""; $("g_music").value = ""; $("g_hint").textContent = "";
    await loadSongList(songName); drawGames();
  } catch (e) { $("g_hint").textContent = e.message; }
};

// ---------------------------------------------------------------- 악기 소리 묶음
async function drawPacks() {
  const { packs, getting } = await api("/api/packs");
  const inst = (p) => (p.instruments || []).map((i) => `${esc(i.ko)} (${i.name}${i.kind === "kit" ? ", 드럼 세트" : ""})`).join(", ");
  $("p_list").innerHTML = packs.map((p) => {
    const free = FREE_LICENSE.has(p.license?.code);
    const busy = getting && !getting.done && getting.id === p.id;
    const btn = p.builtin ? (p.installed ? "" : `<button type="button" data-get="${p.id}" ${busy ? "disabled" : ""}>${busy ? "받는 중…" : `받기 (약 30MB)`}</button>`)
      : `<button type="button" data-del="${p.id}">지우기</button>`;
    if (p.broken) return `<div class="g missing"><b>${esc(p.id)}</b><span class="p">읽지 못했습니다: ${esc(p.broken)}</span><button type="button" data-del="${p.id}">지우기</button></div>`;
    return `<div class="g${p.installed ? "" : " missing"}"><b>${esc(p.title)}<span class="lic${free ? "" : " by"}">${esc(p.license?.ko || p.license?.code || "")}</span>${p.installed ? "" : " · 아직 안 받음"}</b>
      <span class="p">${inst(p)}</span>
      <span class="p">만든 사람: ${esc(p.license?.credit || "")}${p.sizeMB ? ` · ${p.sizeMB}MB` : ""}${p.addedOn ? ` · 받은 날 ${p.addedOn}` : ""}</span>
      <span class="p">출처: ${/^https?:/.test(p.source || "") ? `<a href="${esc(p.source)}" target="_blank" rel="noopener">${esc(p.source)}</a>` : esc(p.source || "")}${p.license?.url ? ` · <a href="${esc(p.license.url)}" target="_blank" rel="noopener">라이선스 글</a>` : ""}</span>
      ${btn}</div>`;
  }).join("");
  $("p_hint").textContent = getting?.error || (getting && !getting.done ? "인도 악기를 받아 사운드폰트로 묶는 중입니다 (1~2분)" : "");
  $("p_list").querySelectorAll("button[data-del]").forEach((b) => (b.onclick = async () => {
    const p = packs.find((x) => x.id === b.dataset.del);
    const users = (p.instruments || []).map((i) => i.name);
    const inSong = song.tracks.some((t) => users.includes(t.instrument) || users.includes(t.kit));
    if (!confirm(`「${p.title || p.id}」을(를) 지울까요? 받은 파일과 사운드폰트를 이 PC에서 지웁니다(되돌릴 수 없음).${inSong ? "\n지금 곡이 이 소리를 쓰고 있어서, 지우면 그 트랙은 악기를 찾지 못합니다." : ""}`)) return;
    try { await post("/api/packs/remove", { id: p.id }); await reloadMeta(); drawPacks(); toast("지웠습니다", "ok"); } catch (e) { toast(e.message, "err", 5000); }
  }));
  $("p_list").querySelectorAll("button[data-get]").forEach((b) => (b.onclick = async () => {
    try { await post("/api/packs/get", { id: b.dataset.get }); drawPacks(); } catch (e) { toast(e.message, "err", 5000); }
  }));
}
async function reloadMeta() {
  META = await api("/api/meta");
  drawInspector(); drawTrackHeads();
}
$("packsBtn").onclick = async () => { await drawPacks(); $("packsDlg").showModal(); };

// 에이전트(MCP)가 songs/ 파일을 바꾸면 화면이 따라갑니다. 바뀌기 전 소리는 A(전)로 남습니다.
const es = new EventSource("/api/events");
es.onmessage = async (ev) => {
  const m = JSON.parse(ev.data);
  if (m.type === "ask") return showAsk(m.ask);
  if (m.type === "games") { await loadSongList(songName); return loadGames().catch(() => {}); }
  if (m.type === "packs") { await reloadMeta(); if ($("packsDlg").open) drawPacks(); if (m.getting?.done && !m.getting.error) toast("인도 악기를 받았습니다", "ok"); return; }
  if (m.type !== "song") return;
  await loadSongList(songName);
  // 부탁으로 새 곡이 처음 저장되면 그 곡을 엽니다
  if (ASK?.song === m.name && m.name !== songName && (ASK.running || !ASK.error)) { await openSong(m.name); document.querySelector("input[name=askMode][value=edit]").checked = true; status("부탁한 새 곡을 열었습니다. 이어서 부탁하면 이 곡을 고칩니다"); return; }
  if (m.name !== songName) return;
  const fresh = await api(`/api/song/${m.name}`);
  if (JSON.stringify(fresh) === JSON.stringify(song)) return;
  if (R.B) R.A = R.B;
  song = fresh; savedJson = JSON.stringify(song);
  K.track = -1;
  refreshAll();
  status("파일이 바뀌어 다시 연주합니다 (바뀌기 전 = A)", "busy");
  changed({ immediate: true });
};

// ---------------------------------------------------------------- 부탁하기 (말로 곡 만들기·고치기)
// 이 PC에 로그인된 Claude Code가 곡 도구로 곡 파일을 고치고, 저장될 때마다 위의 SSE로 화면이 따라갑니다.
// 바뀌기 전 곡은 되돌리기(Ctrl+Z)에 남고, 소리는 A(전)로 남습니다.
let ASK = null;
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
function askMode() { return document.querySelector("input[name=askMode]:checked").value; }
function showAsk(st) {
  const prev = ASK;
  ASK = st;
  // 다른 곡에 대한 지난 대화는 감춥니다(그 곡을 열면 다시 보임). 만드는 중이면 늘 보입니다.
  const mine = st.running || !st.song || st.song === songName;
  const msgs = mine ? st.messages : [];
  const log = msgs.map((m) => `<div class="msg ${m.who}">${esc(m.text)}</div>`).join("") + (st.error && mine ? `<div class="msg err">${esc(st.error)}</div>` : "");
  $("askLog").innerHTML = log || `<div class="hint empty"><b>어떤 음악을 원하세요?</b>만들고 싶은 분위기나 고치고 싶은 점을 평소 말로 적어 주세요. 음악 용어를 몰라도 됩니다.</div>`;
  drawChips({ ...st, messages: msgs });
  $("askLog").scrollTop = 1e9;
  $("askDoing").textContent = st.running ? `${st.doing}… (${st.seconds}초)` : "";
  $("askDoing").classList.toggle("busy", st.running);
  $("askSend").hidden = st.running; $("askStop").hidden = !st.running;
  $("askSend").textContent = st.available ? "보내기" : "부탁 글 복사";
  $("askNote").textContent = st.available
    ? "이 PC에 로그인된 Claude가 고칩니다(요금제 사용량). 마음에 안 들면 Ctrl+Z로 되돌립니다."
    : "이 PC에서 Claude Code를 찾지 못했습니다. 글을 복사해 Claude 채팅에 붙여넣으면, TuneSmith 플러그인으로 같은 일을 할 수 있습니다.";
  $("askBtn").classList.toggle("on", st.running);
  if (prev?.running && !st.running) { status(st.error ? "부탁을 끝내지 못했습니다" : "부탁한 대로 고쳤습니다. 들어 보세요", st.error ? "err" : ""); toast(st.error ? "부탁을 끝내지 못했습니다" : "부탁한 대로 고쳤습니다. 들어 보세요", st.error ? "err" : "ok", 4000); }
}
// 눌러서 바로 쓰는 부탁 예시 (모드마다 다름). 누르면 입력 칸에 채우고, 고쳐서 보낼 수 있습니다.
const CHIPS = {
  edit: ["더 신나게", "조금 더 느리고 차분하게", "드럼을 더 강하게", "멜로디를 바이올린으로", "끝 구간을 더 웅장하게", "피아노 반주를 부드럽게"],
  new: ["평화로운 숲속 마을", "긴박한 보스전", "슬픈 이별 장면", "신나는 메뉴 화면", "신비로운 동굴 탐험", "레트로 느낌 퍼즐 게임", "비 오는 밤 로파이 힙합", "기타 록 밴드 보스전"],
};
function drawChips(st) {
  const box = $("askChips");
  const n = st.song === songName || !st.song ? st.messages.length : 0;
  if (st.running || (n > 2 && askMode() === "edit")) { box.innerHTML = ""; return; }
  box.innerHTML = CHIPS[askMode()].map((c) => `<button type="button">${esc(c)}</button>`).join("");
  box.querySelectorAll("button").forEach((b) => (b.onclick = () => { const t = $("askText"); t.value = t.value.trim() ? `${t.value.trim()}, ${b.textContent}` : b.textContent; t.focus(); }));
}
document.querySelectorAll("input[name=askMode]").forEach((r) => (r.onchange = () => { if (ASK) drawChips(ASK); $("askText").placeholder = askMode() === "new" ? "예: 비 오는 밤 골목처럼 쓸쓸하게, 피아노와 첼로로 천천히" : "예: 2구간 드럼을 더 신나게, 템포를 조금 빠르게"; }));
function stamp() { const d = new Date(), z = (n) => String(n).padStart(2, "0"); return `${d.getFullYear() % 100}${z(d.getMonth() + 1)}${z(d.getDate())}_${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}`; }
async function sendAsk() {
  const text = $("askText").value.trim();
  if (!text) { $("askText").focus(); return; }
  const isNew = askMode() === "new";
  if (!ASK?.available) {
    const what = isNew ? "새 곡을 만들어 주세요" : `"${songName}" 곡을 고쳐 주세요`;
    try { await navigator.clipboard.writeText(`TuneSmith로 ${what}.
${text}`); status("복사했습니다. Claude 채팅에 붙여넣으세요."); } catch { status("복사하지 못했습니다. 브라우저 클립보드 권한을 확인해 주세요.", "err"); }
    return;
  }
  let name = songName;
  try {
    if (isNew) name = `tune_${stamp()}`;
    else {
      // 예시 곡은 내 곡으로 복사하고, 저장 안 한 고침은 먼저 저장해서 Claude가 지금 화면 그대로를 읽게 합니다
      const list = await api("/api/songs");
      if (list.find((x) => x.name === name)?.kind === "example") {
        let n = `${name}_mine`, i = 2;
        while (list.some((x) => x.name === n && x.kind !== "example")) n = `${name}_mine${i++}`;
        name = n;
      }
      if (name !== songName || JSON.stringify(song) !== savedJson) {
        await api(`/api/song/${name}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(song) });
        savedJson = JSON.stringify(song); songName = name;
        await loadSongList(name);
        $("saveBtn").classList.remove("dirty");
      }
    }
    showAsk(await post("/api/ask", { text, song: name, isNew, game: isNew ? songInfo(songName)?.game || "" : "" }));
    $("askText").value = "";
  } catch (e) { status("부탁하지 못했습니다: " + e.message, "err"); }
}
function toggleAsk(open = $("askPanel").hidden, focus = true) { $("askPanel").hidden = !open; $("askBtn").classList.toggle("open", open); localStorage.setItem("ts_ask_open", open ? "1" : "0"); if (!focus) { if (open) requestAnimationFrame(() => ($("askLog").scrollTop = 1e9)); drawAll(); return; } if (open) { $("askLog").scrollTop = 1e9; $("askText").focus(); } drawAll(); }
$("askBtn").onclick = () => toggleAsk();
$("askClose").onclick = () => toggleAsk(false);
$("askSend").onclick = sendAsk;
$("askStop").onclick = () => post("/api/ask/stop", {}).catch(() => {});
$("askNew").onclick = async () => showAsk(await post("/api/ask/new", {}));
$("askText").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendAsk(); } });
setInterval(() => { if (ASK?.running) { ASK.seconds++; $("askDoing").textContent = `${ASK.doing}… (${ASK.seconds}초)`; } }, 1000);

// ---------------------------------------------------------------- 슬라이더 채움 표시
function paintRange(r) { const a = Number(r.min || 0), b = Number(r.max || 100); r.style.setProperty("--p", `${((Number(r.value) - a) / (b - a || 1)) * 100}%`); }
const paintAll = () => document.querySelectorAll("input[type=range]").forEach(paintRange);
document.addEventListener("input", (e) => { if (e.target.type === "range") paintRange(e.target); }, true);
new MutationObserver(() => paintAll()).observe(document.body, { childList: true, subtree: true });

// ---------------------------------------------------------------- 처음 쓰는 법
const openHelp = () => { if (!$("helpDlg").open) $("helpDlg").showModal(); };
$("helpBtn").onclick = openHelp;
document.addEventListener("keydown", (e) => { if (e.key === "?" && !e.target.closest?.("input, textarea, select")) { e.preventDefault(); openHelp(); } });
$("helpDlg").addEventListener("close", () => localStorage.setItem("ts_seen_help", "1"));

// ---------------------------------------------------------------- 시작
META = await api("/api/meta");
const list = await loadSongList();
const first = new URLSearchParams(location.search).get("song") || list[0]?.name;
if (first) await openSong(first);
showAsk(await api("/api/ask"));
// 부탁하기 칸은 처음엔 열어 둡니다(가장 쉬운 시작점). 닫으면 다음에도 닫혀 있습니다.
if (ASK.running || new URLSearchParams(location.search).has("ask") || localStorage.getItem("ts_ask_open") !== "0") toggleAsk(true, false);
if (!localStorage.getItem("ts_seen_help") && !new URLSearchParams(location.search).has("nohelp")) openHelp();
paintAll();
requestAnimationFrame(frame);
