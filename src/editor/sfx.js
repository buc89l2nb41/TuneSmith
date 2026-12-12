// TuneSmith 효과음 화면: 소리 목록 → 뽑기(8비트 기본은 무료, fal.ai는 사람이 누를 때만·돈이 듦) → 듣기 → (fal은 다듬기) → WAV·OGG 내려받기.
// 게임에 넣는 일은 쓰는 쪽(사람·MakerHub)이 합니다.
import { CHIP_KINDS, CHIP_KNOBS, CHIP_MODEL } from "../sfx/chip.js";

const $ = (id) => document.getElementById(id);
const icon = (id) => `<svg class="i"><use href="#${id}"/></svg>`;
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const usd = (x) => (x == null ? "?" : x < 0.1 ? `$${x.toFixed(3)}` : `$${x.toFixed(2)}`);

let ctx = null;
const audio = () => { if (!ctx) ctx = new AudioContext(); if (ctx.state === "suspended") ctx.resume(); return ctx; };
const S = { meta: null, bankId: "", st: null, sound: "", jobs: [], sel: 0, clipK: 0, clip: null, showDiscarded: false, synth: null, bufs: new Map(), playing: null, chips: {} };

async function api(url, o) {
  const r = await fetch(url, o && { method: "POST", headers: { "Content-Type": "application/json" }, ...o, body: o.body && JSON.stringify(o.body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `${r.status}`);
  return j;
}
const post = (url, body) => api(url, { body });
function toast(text, kind = "", ms = 2800) {
  const d = document.createElement("div");
  d.className = "toast " + kind;
  d.innerHTML = (kind === "err" ? icon("i-alert") : kind === "ok" ? icon("i-check") : "") + "<span></span>";
  d.querySelector("span").textContent = text;
  $("toasts").appendChild(d);
  setTimeout(() => { d.classList.add("out"); setTimeout(() => d.remove(), 250); }, ms);
}
const fail = (e) => toast(e.message || String(e), "err", 5000);

// ---------- fal 키 (.env의 FAL_KEY. 화면에는 끝 4자리만)
const KEY_FROM = { file: "이 폴더의 .env", hub: "MakerHub 설정" };
let keyInfo = null, balance = null;
function showKey(k) {
  keyInfo = k;
  S.meta.key = S.meta.fake || !!k.source;
  const pill = $("keyPill");
  if (S.meta.fake) { pill.className = "pill fake"; pill.textContent = "가짜 fal (시험)"; pill.title = "TUNESMITH_FAKE_FAL=1: fal.ai를 부르지 않고 시험용 소리로 흉내 냅니다. 누르면 키 창이 열립니다"; }
  else if (k.source) {
    pill.className = "pill ok";
    pill.textContent = balance?.balance !== undefined ? `fal ${money(balance)}` : "fal 키 있음";
    pill.title = `fal 키 있음 · ${KEY_FROM[k.source]}. 누르면 키를 바꾸거나 지웁니다`;
  } else { pill.className = "pill warn"; pill.textContent = "fal 키 없음"; pill.title = "누르면 fal.ai 키를 넣습니다 (유료 모델에 필요)"; }
  if ($("keyDlg").open) renderKeyDlg();
  if (S.st) genButton();
}
const money = (b) => (b.currency === "USD" ? "$" : `${b.currency} `) + b.balance.toFixed(2);
async function loadBalance(fresh = false) {
  if (S.meta.fake || !keyInfo?.source) { balance = null; return; }
  try { balance = await api(`/api/fal-balance${fresh ? "?fresh=1" : ""}`); } catch { balance = { error: "잔액을 받지 못했습니다" }; }
  showKey(keyInfo);
}
function renderKeyDlg() {
  const k = keyInfo || {};
  $("keyState").textContent = k.source ? `있음 · ${KEY_FROM[k.source]}${k.last4 ? ` · 끝 ${k.last4}` : ""}` : "없음";
  $("keyState").className = "keyState " + (k.source ? "ok" : "warn");
  $("keyBalance").textContent = !k.source ? "" : balance?.balance !== undefined ? `남은 금액 ${money(balance)}` : balance?.error || "";
  $("keyDelete").hidden = k.source !== "file";
}
async function openKeyDlg() {
  $("keyMsg").textContent = ""; $("keyInput").value = "";
  renderKeyDlg();
  $("keyDlg").showModal();
  $("keyInput").focus();
  showKey(await api("/api/fal-key"));
  await loadBalance(true);
}
async function saveKey() {
  const value = $("keyInput").value.trim();
  if (!value) { $("keyMsg").textContent = "키를 넣어 주세요"; return; }
  try {
    const k = await post("/api/fal-key", { value });
    $("keyInput").value = "";
    $("keyMsg").textContent = k.last4 ? `저장했습니다 (끝 4자리 ${k.last4})` : "저장했습니다";
    showKey(k); await loadBalance(true);
  } catch (e) { $("keyMsg").textContent = e.message; }
}
async function deleteKey() {
  if (!confirm("이 폴더 .env의 fal 키를 지울까요?")) return;
  try {
    const k = await api("/api/fal-key", { method: "DELETE" });
    $("keyMsg").textContent = k.source === "hub" ? "이 폴더의 키를 지웠습니다. 지금은 MakerHub 설정의 키를 씁니다." : "이 폴더의 키를 지웠습니다.";
    balance = null; showKey(k); await loadBalance(true);
  } catch (e) { $("keyMsg").textContent = e.message; }
}
$("keyPill").addEventListener("click", openKeyDlg);
$("keySave").addEventListener("click", saveKey);
$("keyInput").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); saveKey(); } });
$("keyDelete").addEventListener("click", deleteKey);
$("keyClose").addEventListener("click", () => $("keyDlg").close());

// ---------- 읽기
async function boot() {
  S.meta = await api("/api/sfx");
  const q = new URLSearchParams(location.search);
  const banks = S.meta.banks;
  $("bankSel").innerHTML = ["내 묶음", "예시"].map((w) => {
    const list = banks.filter((b) => b.where === w);
    return list.length ? `<optgroup label="${w}">${list.map((b) => `<option value="${esc(b.id)}">${esc(b.title)}${b.title !== b.id ? ` (${esc(b.id)})` : ""}</option>`).join("")}</optgroup>` : "";
  }).join("");
  $("f_model").innerHTML = `<option value="${CHIP_MODEL}">8비트 기본 · 무료 (이 PC에서 바로 만듦)</option>` + S.meta.models.map((m) => `<option value="${esc(m.id)}">${esc(m.label)}${m.price?.note ? ` · ${esc(m.price.note)}` : ""}</option>`).join("") + `<option value="__other">다른 fal 모델…</option>`;
  showKey(await api("/api/fal-key"));
  loadBalance();
  const want = q.get("bank") || localStorage.getItem("ts.sfx.bank") || banks.find((b) => !b.readOnly)?.id || banks[0]?.id;
  if (want) await openBank(want, q.get("sound"));
  renderAsk(S.meta.ask);
  if (S.meta.gen) showGen(S.meta.gen);
  listen();
}

async function openBank(id, sound) {
  S.bankId = id; $("bankSel").value = id; localStorage.setItem("ts.sfx.bank", id);
  S.st = await api(`/api/sfx/bank/${encodeURIComponent(id)}`);
  S.synth = null; S.bufs.clear();
  $("copyBtn").hidden = !S.st.readOnly;
  $("spentText").textContent = `${usd(S.st.spent.bank.usd)} 이 묶음 · ${usd(S.st.spent.today.usd)} 오늘`;
  renderList();
  const pick = (sound && S.st.sounds.find((s) => s.name === sound)) ? sound : S.st.sounds.find((s) => s.name === S.sound) ? S.sound : S.st.sounds[0]?.name;
  if (pick) await openSound(pick); else { S.sound = ""; renderSound(); }
}
async function refreshBank() {
  const sound = S.sound;
  S.st = await api(`/api/sfx/bank/${encodeURIComponent(S.bankId)}`);
  $("spentText").textContent = `${usd(S.st.spent.bank.usd)} 이 묶음 · ${usd(S.st.spent.today.usd)} 오늘`;
  renderList();
  if (sound) await openSound(sound, true);
}

function renderList() {
  const groups = new Map();
  for (const s of S.st.sounds) { if (!groups.has(s.group)) groups.set(s.group, []); groups.get(s.group).push(s); }
  $("listCount").textContent = `${S.st.sounds.length}개`;
  $("soundList").innerHTML = [...groups].map(([g, list]) => `<div class="grpHead">${esc(g)}</div>` + list.map((s) => {
    const st = s.synth || s.picked || s.cands ? "" : `<span class="st">소리 없음</span>`;
    return `<div class="srow${s.name === S.sound ? " on" : ""}" data-s="${esc(s.name)}"><span class="nm">${esc(s.name)}</span>${st}</div>`;
  }).join("")).join("");
}
$("soundList").addEventListener("click", (e) => { const r = e.target.closest(".srow"); if (r) openSound(r.dataset.s).catch(fail); });

const soundOf = () => S.st?.sounds.find((s) => s.name === S.sound);
const bankSound = () => S.st?.bank.sounds[S.sound];

async function openSound(name, keep = false) {
  const changed = name !== S.sound;
  S.sound = name;
  history.replaceState(null, "", `?bank=${encodeURIComponent(S.bankId)}&sound=${encodeURIComponent(name)}`);
  S.jobs = await api(`/api/sfx/cands?bank=${encodeURIComponent(S.bankId)}&sound=${encodeURIComponent(name)}`);
  if (changed) { S.sel = 0; S.clipK = 0; S.clip = null; }
  renderList();
  renderSound(!keep || changed);
  renderCands();
  await renderTrim();
}

// ---------- 후보 뽑기 칸
function genDefaults() {
  const s = soundOf(), b = bankSound();
  const g = s?.gen || b?.gen || {};
  const sec = g.seconds ?? (b?.layers ? Math.max(0.3, Math.min(5, b.layers.reduce((m, l) => Math.max(m, (l.at || 0) + (l.dur || 0.3)), 0))) : 1);
  return { prompt: g.prompt || "", seconds: Math.round(sec * 10) / 10, model: g.model || (S.meta.key && !S.meta.fake ? S.meta.defaultModel : CHIP_MODEL), count: g.count || 2, negative: g.negative || "" };
}
function renderSound(fill = true) {
  const s = soundOf();
  $("genCard").hidden = $("candCard").hidden = $("trimCard").hidden = !s;
  $("emptyNote").hidden = !!s;
  if (!s) { $("emptyNote").innerHTML = "이 묶음에 소리가 없습니다. 왼쪽 위 <b>새 소리</b>로 이름을 정하고 후보를 뽑아 보세요."; return; }
  $("soundName").textContent = s.name;
  const badges = [S.st.readOnly ? "예시(읽기만)" : ""].filter(Boolean);
  $("soundBadges").innerHTML = badges.map((b) => `<span class="badge">${esc(b)}</span>`).join("") + (S.jobs.some((j) => j.fake) ? `<span class="badge fake">가짜 fal 후보 있음</span>` : "");
  $("f_group").value = bankSound()?.group || (s.group === "기타" || s.group === "새 소리" ? "" : s.group);
  $("f_group").disabled = S.st.readOnly;
  if (fill) {
    const d = genDefaults();
    $("f_prompt").value = d.prompt; $("f_seconds").value = d.seconds; $("f_count").value = String(d.count); $("f_negative").value = d.negative;
    const known = d.model === CHIP_MODEL || S.meta.models.some((m) => m.id === d.model);
    $("f_model").value = known ? d.model : "__other"; $("f_modelId").value = known ? "" : d.model;
  }
  modelChanged();
}
const modelId = () => ($("f_model").value === "__other" ? $("f_modelId").value.trim() : $("f_model").value);
const isChip = () => $("f_model").value === CHIP_MODEL;
const modelInfo = () => S.meta.models.find((m) => m.id === modelId());
function modelChanged() {
  const m = modelInfo(), chip = isChip();
  $("secWrap").hidden = chip;
  $("f_prompt").placeholder = chip ? "예: 동전 먹는 소리, laser, 점프 (비워도 됩니다)" : "예: a single heavy punch hitting a leather bag, dry and close, no music (이 칸을 채워야 뽑을 수 있습니다)";
  $("promptHint").textContent = chip ? "(비워도 됩니다. '동전', '점프', 'laser'처럼 쓰면 그런 소리로, 비우면 소리 이름에서 짐작하고, 모르면 여러 종류로 섞어 뽑습니다)" : "(영어가 잘 됩니다: 무엇이 무엇에 어떻게 부딪히는지, 재질, 공간, 길이감)";
  if (chip) { $("f_modelId").hidden = true; $("negWrap").hidden = true; $("genCost").textContent = "무료"; genButton(); return; }
  $("f_modelId").hidden = $("f_model").value !== "__other";
  $("negWrap").hidden = !m?.negative;
  if (m) { $("f_seconds").min = m.seconds[0]; $("f_seconds").max = m.seconds[1]; }
  $("f_count").title = m?.batch > 1 ? "요청 한 번에 여러 개를 받습니다" : "개수만큼 따로 요청합니다";
  updateCost();
}
let costTimer = 0;
function updateCost() {
  clearTimeout(costTimer);
  if (isChip()) { $("genCost").textContent = "무료"; genButton(); return; }
  costTimer = setTimeout(async () => {
    try {
      const { usd: c } = await post("/api/sfx/estimate", { model: modelId(), seconds: Number($("f_seconds").value), count: Number($("f_count").value) });
      $("genCost").textContent = c == null ? "가격 모름" : `약 ${usd(c)}`;
    } catch { $("genCost").textContent = ""; }
    genButton();
  }, 120);
}
function genButton() {
  if (isChip()) {
    const busy = !!S.gen?.running, ro = S.st?.readOnly;
    $("genBtn").disabled = busy || !!ro;
    $("genBtn").title = ro ? "예시 묶음에는 뽑지 않습니다. 먼저 '내 묶음으로 복사'" : busy ? "앞의 뽑기가 끝나길 기다립니다" : "이 PC에서 바로 만듭니다. 돈이 들지 않습니다";
    $("genWhy").textContent = ro ? "예시 묶음에는 뽑지 않습니다. 먼저 '내 묶음으로 복사'를 눌러 주세요" : "";
    return;
  }
  const busy = !!S.gen?.running, ro = S.st?.readOnly, nokey = !S.meta.key;
  $("genBtn").disabled = busy || ro || nokey || !$("f_prompt").value.trim();
  $("genBtn").title = ro ? "예시 묶음에는 뽑지 않습니다. 먼저 '내 묶음으로 복사'" : nokey ? "fal 키가 없습니다 (위쪽 fal 키 단추)" : busy ? "앞의 요청이 끝나길 기다립니다" : "fal.ai에 요청합니다. 돈이 듭니다";
  $("genWhy").textContent = ro ? "예시 묶음에는 뽑지 않습니다. 먼저 '내 묶음으로 복사'를 눌러 주세요"
    : nokey ? "fal 키가 없어 유료 모델은 쓸 수 없습니다. 위쪽 'fal 키 없음' 단추를 눌러 키를 넣어 주세요"
    : busy ? "" : !$("f_prompt").value.trim() ? "유료 모델은 설명 글이 있어야 뽑을 수 있습니다. 위에 어떤 소리인지 써 주세요 (영어가 잘 됩니다)" : "";
}
["f_seconds", "f_count", "f_modelId"].forEach((id) => $(id).addEventListener("input", updateCost));
$("f_model").addEventListener("change", modelChanged);
$("f_prompt").addEventListener("input", genButton);

async function saveGen() {
  // 설명 글·길이·모델·개수를 소리의 gen에 저장해 둡니다(다음에 열면 그대로). 예시와 아직 묶음에 없는 소리는 건너뜀
  const b = bankSound();
  if (!b || S.st.readOnly) return;
  const gen = { prompt: $("f_prompt").value.trim(), seconds: Number($("f_seconds").value), model: modelId(), count: Number($("f_count").value), ...($("f_negative").value.trim() && !$("negWrap").hidden ? { negative: $("f_negative").value.trim() } : {}) };
  if (JSON.stringify(gen) === JSON.stringify(b.gen)) return;
  const json = structuredClone(S.st.bank); json.sounds[S.sound].gen = gen;
  S.st = await api(`/api/sfx/bank/${encodeURIComponent(S.bankId)}`, { method: "PUT", body: json });
}
$("genBtn").addEventListener("click", async () => {
  try {
    const seconds = Number($("f_seconds").value), count = Number($("f_count").value);
    await saveGen().catch(() => {});
    await post("/api/sfx/generate", { bank: S.bankId, sound: S.sound, prompt: $("f_prompt").value.trim(), seconds, model: modelId(), count, ...(isChip() ? {} : { negative: $("negWrap").hidden ? "" : $("f_negative").value.trim() }) });
  } catch (e) { fail(e); }
});
$("f_group").addEventListener("change", async () => {
  const b = bankSound(); if (!b || S.st.readOnly) return;
  const json = structuredClone(S.st.bank), g = $("f_group").value.trim();
  if (g) json.sounds[S.sound].group = g; else delete json.sounds[S.sound].group;
  try { await api(`/api/sfx/bank/${encodeURIComponent(S.bankId)}`, { method: "PUT", body: json }); await refreshBank(); } catch (e) { fail(e); }
});

function showGen(g) {
  S.gen = g;
  const el = $("genStatus");
  const mine = g && g.bank === S.bankId && g.sound === S.sound;
  el.className = "muted small" + (g?.running ? " busy" : g?.error ? " err" : "");
  el.textContent = !g ? "" : g.running ? `${mine ? "" : `${g.sound}: `}${g.message} · 예상 ${usd(g.estimate)}${g.fake ? " (가짜 fal)" : ""}` : g.error ? `후보 뽑기 실패: ${g.error}` : mine ? g.message : "";
  document.body.classList.toggle("busy", !!g?.running);
  genButton();
}

// ---------- 후보 카드
function allCands() {
  const out = [];
  for (const j of S.jobs) for (const c of j.candidates) if (S.showDiscarded || !c.discarded) out.push({ ...c, job: j });
  return out;
}
const pickedSet = () => new Set((bankSound()?.files || []).map((f) => `${f.from?.job}/${f.from?.n}`));
function renderCands() {
  const b = bankSound(), cands = allCands(), picked = pickedSet();
  const now = "";
  $("candGrid").innerHTML = now + cands.map((c, i) => {
    const on = picked.has(c.id), chip = c.job.model === CHIP_MODEL;
    const dl = (fmt) => `/api/sfx/file?src=${encodeURIComponent(c.url)}&name=${encodeURIComponent(fileStem(i))}&fmt=${fmt}`;
    const price = chip ? `<span class="badge free">무료</span>` : c.job.fake ? `<span class="badge fake">가짜</span>` : c.job.estimate != null ? `<span class="badge">${usd(c.job.estimate / Math.max(1, c.job.candidates.length))}</span>` : "";
    const title = chip ? `8비트 · ${CHIP_KINDS[c.chip?.kind]?.label ?? ""}` : shortModel(c.job.model);
    return `<div class="cand${S.sel === i + 1 ? " sel" : ""}${on ? " picked" : ""}${c.discarded ? " discarded" : ""}" data-i="${i + 1}" data-id="${esc(c.id)}">
      <div class="top"><span class="num">${i + 1 <= 9 ? i + 1 : "·"}</span><span class="ttl" title="${esc(c.job.model)}">${esc(title)} · ${esc(c.job.created.slice(5, 16).replace("T", " "))}</span>${price}</div>
      <canvas data-wave="${esc(c.url)}"></canvas>
      <div class="meta"><span>${c.seconds?.toFixed(2)}초</span><span title="${c.lufs == null ? '0.4초보다 짧아서 크기(LUFS)를 잴 수 없습니다' : ''}">${c.lufs == null ? "—" : c.lufs.toFixed(1)} LUFS</span><span>피크 ${c.peakDb?.toFixed(1)}</span></div>
      <div class="prompt" title="${esc(c.job.prompt)}">${esc(c.job.prompt)}</div>
      <div class="acts">
        <button class="play" data-act="play" title="듣기 (숫자 키 ${i + 1 <= 9 ? i + 1 : ""})">${icon("i-play")}<span>듣기</span></button>
        <a class="btn dl" href="${dl("wav")}" download title="WAV로 내려받기">${icon("i-export")}<span>WAV</span></a>
        <a class="btn dl" href="${dl("ogg")}" download title="OGG로 내려받기 (작은 파일, 게임용)">${icon("i-export")}<span>OGG</span></a>
        <button class="star${on ? " on" : ""}" data-act="star" title="${on ? "다듬는 중 (아래)" : chip ? "앞뒤 자르기·크기·8비트 손잡이 (S)" : "앞뒤 자르기·크기 맞추기 (S)"}">${icon("i-star")}<span>${on ? "다듬는 중" : "다듬기"}</span></button>
        <button class="ghost" data-act="discard" title="${c.discarded ? "다시 보이게 합니다" : "목록에서 숨깁니다. '숨긴 것도 보기'로 다시 볼 수 있습니다 (Del)"}">${c.discarded ? "다시 보이기" : "숨기기"}</button>
        <button class="ghost" data-act="delete" title="파일까지 아주 지웁니다${chip ? "" : " (확인을 받습니다)"}">${icon("i-trash")}<span>지우기</span></button>
      </div></div>`;
  }).join("") + (cands.length ? "" : `<div class="candEmpty">${S.jobs.length ? "보이는 후보가 없습니다. '숨긴 것도 보기'로 숨긴 것을 볼 수 있습니다." : "아직 뽑은 후보가 없습니다. 위에서 설명 글을 쓰고 <b>후보 뽑기</b>를 누르세요."}</div>`);
  $("candGrid").querySelectorAll("canvas[data-wave]").forEach(drawCandWave);
}
const fileStem = (i) => `${S.sound}_${i + 1}`;
const shortModel = (id) => (id === CHIP_MODEL ? "8비트" : S.meta.models.find((m) => m.id === id)?.label || id.split("/").slice(0, 2).join("/"));

async function bufferOf(url) {
  if (S.bufs.has(url)) return S.bufs.get(url);
  const p = fetch(url).then((r) => { if (!r.ok) throw new Error(`${r.status}`); return r.arrayBuffer(); }).then((a) => audio().decodeAudioData(a));
  S.bufs.set(url, p);
  return p;
}
async function drawCandWave(cv) {
  const url = cv.dataset.wave;
  try { drawWave(cv, await bufferOf(url)); } catch { /* 못 그리면 빈 칸 */ }
}
function drawWave(cv, buf, o = {}) {
  const dpr = devicePixelRatio || 1, w = cv.clientWidth || 220, h = cv.clientHeight || 56;
  cv.width = w * dpr; cv.height = h * dpr;
  const g = cv.getContext("2d"); g.scale(dpr, dpr); g.clearRect(0, 0, w, h);
  if (!buf) return;
  const d = buf.getChannelData(0), n = d.length, mid = h / 2;
  const grad = g.createLinearGradient(0, 0, w, 0); grad.addColorStop(0, "#8b7bff"); grad.addColorStop(1, "#38c3ff");
  g.fillStyle = o.color || grad;
  for (let x = 0; x < w; x++) {
    const a = Math.floor((x / w) * n), b = Math.max(a + 1, Math.floor(((x + 1) / w) * n));
    let lo = 0, hi = 0; for (let i = a; i < b; i++) { const v = d[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
    g.fillRect(x, mid - hi * mid * 0.95, 1, Math.max(1, (hi - lo) * mid * 0.95));
  }
  return { w, h };
}

function stopPlaying() { try { S.playing?.stop(); } catch { /* 이미 끝남 */ } S.playing = null; document.querySelectorAll(".cand.playing").forEach((c) => c.classList.remove("playing")); }
async function playCard(i) {
  stopPlaying();
  S.sel = i;
  document.querySelectorAll(".cand").forEach((c) => { c.classList.toggle("sel", Number(c.dataset.i) === i); });
  const card = document.querySelector(`.cand[data-i="${i}"]`);
  if (!card) return;
  card.classList.add("playing");
  const c = allCands()[i - 1];
  const buf = await bufferOf(c.url);
  const src = audio().createBufferSource(); src.buffer = buf; src.connect(audio().destination); src.start();
  src.onended = () => card.classList.remove("playing");
  S.playing = { stop: () => src.stop() };
}
$("candGrid").addEventListener("click", async (e) => {
  const card = e.target.closest(".cand"); if (!card) return;
  const act = e.target.closest("button")?.dataset.act, i = Number(card.dataset.i);
  try {
    if (act === "star") await star(i);
    else if (act === "discard") await discard(i);
    else if (act === "delete") await removeCand(i);
    else await playCard(i);
  } catch (err) { fail(err); }
});
$("showDiscarded").addEventListener("change", () => { S.showDiscarded = $("showDiscarded").checked; renderCands(); });

async function star(i) {
  if (i === 0) return;
  if (S.st.readOnly) return toast("예시 묶음은 고치지 않습니다. 먼저 '내 묶음으로 복사'를 눌러 주세요", "err");
  const c = allCands()[i - 1];
  if (pickedSet().has(c.id)) { const k = (bankSound()?.files || []).findIndex((f) => `${f.from?.job}/${f.from?.n}` === c.id); S.clipK = k; await renderTrim(); $("trimCard").scrollIntoView({ behavior: "smooth", block: "nearest" }); return; }
  const r = await post("/api/sfx/pick", { bank: S.bankId, sound: S.sound, cand: c.id, group: $("f_group").value.trim() || undefined });
  S.st = r.state; S.clipK = r.k; S.clip = r.clip;
  renderList(); renderSound(false); renderCands(); await renderTrim();
  $("trimCard").scrollIntoView({ behavior: "smooth", block: "start" });
  toast(c.job.model === CHIP_MODEL ? "위 다듬기에 넣었습니다. 8비트 손잡이로 음높이·길이를 고치고, 자르고 크기를 맞춘 뒤 내려받으세요" : "위 다듬기에 넣었습니다. 앞뒤를 자르고 크기를 맞춘 뒤 내려받으세요", "ok");
}
async function discard(i) {
  if (i === 0) return;
  const c = allCands()[i - 1];
  if (pickedSet().has(c.id)) return toast("다듬는 중인 소리입니다. 위 다듬기에서 먼저 빼 주세요(빼기 단추)", "err");
  await post("/api/sfx/discard", { id: c.id, on: !c.discarded });
  S.jobs = await api(`/api/sfx/cands?bank=${encodeURIComponent(S.bankId)}&sound=${encodeURIComponent(S.sound)}`);
  renderCands(); refreshBank().catch(fail);
}
async function removeCand(i) {
  const c = allCands()[i - 1]; if (!c) return;
  if (pickedSet().has(c.id)) return toast("다듬는 중인 소리입니다. 위 다듬기에서 먼저 빼 주세요(빼기 단추)", "err");
  const paid = c.job.model !== CHIP_MODEL && !c.job.fake;
  if (paid && !confirm("fal.ai로 받은 소리를 파일까지 지웁니다. 되돌릴 수 없고, 같은 소리를 다시 받으려면 돈이 다시 듭니다. 지울까요?")) return;
  await post("/api/sfx/delete", { bank: S.bankId, id: c.id });
  S.bufs.delete(c.url);
  S.jobs = await api(`/api/sfx/cands?bank=${encodeURIComponent(S.bankId)}&sound=${encodeURIComponent(S.sound)}`);
  renderCands(); refreshBank().catch(fail);
  toast("지웠습니다");
}

// ---------- 다듬기 띠
const T = { dur: 0, buf: null, drag: null };
async function renderTrim() {
  const files = bankSound()?.files || [];
  $("trimEmpty").hidden = files.length > 0; $("trimBody").hidden = files.length === 0;
  $("clipTabs").innerHTML = files.map((f, k) => `<button class="${k === S.clipK ? "on" : ""}" data-k="${k}" title="${esc(f.from?.prompt || "")}">${k + 1}</button>`).join("");
  if (!files.length) { $("clipInfo").textContent = ""; return; }
  if (S.clipK >= files.length) S.clipK = 0;
  const f = files[S.clipK], v = bankSound().vary || { pitch: 0, gain: 0 };
  T.buf = await bufferOf(`/.gen/sfx/${f.from.job}/cand_${f.from.n}.wav`).catch(() => null);
  T.dur = T.buf?.duration || f.trim?.[1] || 1;
  T.trim = f.trim ? [...f.trim] : [0, T.dur];
  setRange("f_fadeIn", Math.round((f.fadeIn ?? 0.002) * 1000)); setRange("f_fadeOut", Math.round((f.fadeOut ?? 0.03) * 1000)); setRange("f_lufs", f.lufs ?? -18);
  setRange("f_varyPitch", v.pitch || 0); setRange("f_varyGain", v.gain || 0);
  const ro = S.st.readOnly; ["f_fadeIn", "f_fadeOut", "f_lufs", "f_varyPitch", "f_varyGain", "clipRemove"].forEach((id) => { $(id).disabled = ro; });
  labels(); drawTrim(); renderKnobs(f); renderLike(f);
  if (!S.clip || S.clip.k !== S.clipK || S.clip.sound !== S.sound) await clipUpdate(false);
  else showClip();
}
// 다듬는 파일의 후보(작업 기록): 8비트면 chip { kind, seed, knobs }가 있습니다
const candOfFile = (f) => S.jobs.find((j) => j.job === f.from?.job)?.candidates.find((c) => c.n === f.from?.n);
const jobOfFile = (f) => S.jobs.find((j) => j.job === f.from?.job);
const KNOB_NUM = ["length", "pitch", "bright", "slide"];
function renderKnobs(f) {
  const c = candOfFile(f), chip = f.from?.model === CHIP_MODEL && c?.chip;
  $("chipKnobs").hidden = !chip;
  if (!chip) return;
  const k = { ...Object.fromEntries(Object.entries(CHIP_KNOBS).map(([n, d]) => [n, d.value])), ...c.chip.knobs };
  for (const n of KNOB_NUM) setRange(`k_${n}`, k[n]);
  $("k_wave").value = k.wave;
  knobLabels();
  $("chipKnobsInfo").textContent = `${CHIP_KINDS[c.chip.kind]?.label ?? c.chip.kind} · seed ${c.chip.seed}`;
  for (const n of [...KNOB_NUM, "wave"]) $(`k_${n}`).disabled = S.st.readOnly;
}
function knobLabels() {
  const v = (n) => Number($(`k_${n}`).value);
  $("kv_length").textContent = `×${v("length").toFixed(2)}`; $("kv_pitch").textContent = `${v("pitch") > 0 ? "+" : ""}${v("pitch")}`;
  $("kv_bright").textContent = `${v("bright") > 0 ? "+" : ""}${v("bright").toFixed(2)}`; $("kv_slide").textContent = `×${v("slide").toFixed(2)}`;
}
let knobTimer = 0;
function knobChanged() {
  knobLabels();
  clearTimeout(knobTimer);
  knobTimer = setTimeout(() => tuneKnobs().catch(fail), 250);
}
async function tuneKnobs() {
  if (S.st.readOnly) return;
  const knobs = Object.fromEntries(KNOB_NUM.map((n) => [n, Number($(`k_${n}`).value)])); knobs.wave = $("k_wave").value;
  const r = await post("/api/sfx/chip/tune", { bank: S.bankId, sound: S.sound, k: S.clipK, knobs });
  S.st = r.state; S.clip = { ...r.clip, k: S.clipK, sound: S.sound }; S.bufs.clear();
  S.jobs = await api(`/api/sfx/cands?bank=${encodeURIComponent(S.bankId)}&sound=${encodeURIComponent(S.sound)}`);
  renderCands(); await renderTrim(); await playClip();
}
for (const n of KNOB_NUM) { $(`k_${n}`).addEventListener("input", () => { setRange(`k_${n}`, Number($(`k_${n}`).value)); knobChanged(); }); }
$("k_wave").addEventListener("change", knobChanged);
function renderLike(f) {
  const j = jobOfFile(f), chip = f.from?.model === CHIP_MODEL, n = Number($("f_count").value) || 2;
  const cost = chip ? "무료" : j?.estimate != null ? `약 ${usd((j.estimate / Math.max(1, j.count || 1)) * n)}` : "가격 모름";
  $("likeCost").textContent = cost;
  $("likeBtn").disabled = S.st.readOnly || !!S.gen?.running || (!chip && !S.meta.key);
  $("likeBtn").title = chip ? `같은 뼈대(종류·시드)에서 손잡이만 조금씩 바꿔 ${n}개 더 뽑습니다 (무료)` : `같은 설명 글·모델로 ${n}개 더 뽑습니다 (fal.ai, 돈이 듦)`;
}
$("likeBtn").addEventListener("click", async () => {
  const f = bankSound()?.files?.[S.clipK]; if (!f) return;
  const j = jobOfFile(f), c = candOfFile(f), count = Number($("f_count").value) || 2;
  try {
    if (f.from.model === CHIP_MODEL) await post("/api/sfx/generate", { bank: S.bankId, sound: S.sound, model: CHIP_MODEL, prompt: j?.prompt || "", count, like: { kind: c.chip.kind, seed: c.chip.seed, knobs: c.chip.knobs } });
    else await post("/api/sfx/generate", { bank: S.bankId, sound: S.sound, model: f.from.model, prompt: f.from.prompt, seconds: j?.seconds ?? f.from.seconds, count, ...(j?.negative ? { negative: j.negative } : {}) });
  } catch (e) { fail(e); }
});
function setRange(id, v) { $(id).value = v; $(id).style.setProperty("--p", `${((v - $(id).min) / ($(id).max - $(id).min)) * 100}%`); }
function labels() {
  $("v_fadeIn").textContent = `${$("f_fadeIn").value}ms`; $("v_fadeOut").textContent = `${$("f_fadeOut").value}ms`; $("v_lufs").textContent = `${$("f_lufs").value} LUFS`;
  $("v_varyPitch").textContent = `${$("f_varyPitch").value}c`; $("v_varyGain").textContent = `${$("f_varyGain").value}dB`;
}
function drawTrim() {
  const cv = $("trimWave"), r = drawWave(cv, T.buf, { color: "#5b6680" });
  if (!r) return;
  const g = cv.getContext("2d"), { w, h } = r, x0 = (T.trim[0] / T.dur) * w, x1 = (T.trim[1] / T.dur) * w;
  // 남는 부분은 밝게, 잘리는 부분은 어둡게
  g.save(); g.beginPath(); g.rect(x0, 0, x1 - x0, h); g.clip(); drawWaveInto(g, w, h); g.restore();
  g.fillStyle = "rgba(5,6,10,.55)"; g.fillRect(0, 0, x0, h); g.fillRect(x1, 0, w - x1, h);
  // 페이드 모양
  const fi = (Number($("f_fadeIn").value) / 1000 / T.dur) * w, fo = (Number($("f_fadeOut").value) / 1000 / T.dur) * w;
  g.strokeStyle = "rgba(251,191,36,.85)"; g.lineWidth = 1.5; g.beginPath(); g.moveTo(x0, h - 2); g.lineTo(x0 + fi, 2); g.lineTo(x1 - fo, 2); g.lineTo(x1, h - 2); g.stroke();
  for (const x of [x0, x1]) { g.fillStyle = "#e8ebf2"; g.fillRect(x - 1.5, 0, 3, h); g.fillRect(x - 5, h / 2 - 12, 10, 24); }
  g.fillStyle = "#b9c0cf"; g.font = "11px " + getComputedStyle(document.body).getPropertyValue("--mono");
  g.fillText(`${T.trim[0].toFixed(3)}s`, Math.min(x0 + 6, w - 60), 14); g.fillText(`${T.trim[1].toFixed(3)}s`, Math.max(x1 - 56, 0), h - 6);
}
function drawWaveInto(g, w, h) {
  const d = T.buf.getChannelData(0), n = d.length, mid = h / 2;
  const grad = g.createLinearGradient(0, 0, w, 0); grad.addColorStop(0, "#8b7bff"); grad.addColorStop(1, "#38c3ff"); g.fillStyle = grad;
  for (let x = 0; x < w; x++) {
    const a = Math.floor((x / w) * n), b = Math.max(a + 1, Math.floor(((x + 1) / w) * n));
    let lo = 0, hi = 0; for (let i = a; i < b; i++) { const v = d[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
    g.fillRect(x, mid - hi * mid * 0.95, 1, Math.max(1, (hi - lo) * mid * 0.95));
  }
}
$("trimWave").addEventListener("pointerdown", (e) => {
  if (!T.buf || S.st.readOnly) return;
  const r = e.currentTarget.getBoundingClientRect(), t = ((e.clientX - r.left) / r.width) * T.dur;
  T.drag = Math.abs(t - T.trim[0]) < Math.abs(t - T.trim[1]) ? 0 : 1;
  e.currentTarget.setPointerCapture(e.pointerId); moveTrim(e);
});
$("trimWave").addEventListener("pointermove", (e) => { if (T.drag != null) moveTrim(e); });
$("trimWave").addEventListener("pointerup", () => { if (T.drag == null) return; T.drag = null; clipUpdate(true).catch(fail); });
function moveTrim(e) {
  const r = $("trimWave").getBoundingClientRect();
  let t = Math.max(0, Math.min(T.dur, ((e.clientX - r.left) / r.width) * T.dur));
  if (T.drag === 0) t = Math.min(t, T.trim[1] - 0.02); else t = Math.max(t, T.trim[0] + 0.02);
  T.trim[T.drag] = Math.round(t * 1000) / 1000; drawTrim();
}
["f_fadeIn", "f_fadeOut", "f_lufs", "f_varyPitch", "f_varyGain"].forEach((id) => {
  $(id).addEventListener("input", () => { labels(); drawTrim(); });
  $(id).addEventListener("change", () => (id.startsWith("f_vary") ? saveVary() : clipUpdate(true)).catch(fail));
});
$("clipTabs").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { S.clipK = Number(b.dataset.k); renderTrim().catch(fail); } });

async function clipUpdate(save) {
  const settings = save && !S.st.readOnly ? { trim: T.trim, fadeIn: Number($("f_fadeIn").value) / 1000, fadeOut: Number($("f_fadeOut").value) / 1000, lufs: Number($("f_lufs").value) } : null;
  const r = await post("/api/sfx/clip", { bank: S.bankId, sound: S.sound, k: S.clipK, settings });
  S.clip = { ...r.clip, k: S.clipK, sound: S.sound };
  if (settings) { const json = S.st.bank.sounds[S.sound].files[S.clipK]; Object.assign(json, settings); }
  showClip();
}
function showClip() {
  const c = S.clip; if (!c) return;
  $("clipInfo").textContent = `${c.seconds.toFixed(3)}초 · ${c.lufs == null ? "—" : c.lufs} LUFS · 피크 ${c.peakDb.toFixed(1)} dBFS · ${c.gainDb >= 0 ? "+" : ""}${c.gainDb} dB${c.problems.length ? " · " + c.problems.join(" / ") : ""}`;
  $("clipInfo").classList.toggle("warn", c.problems.length > 0);
  for (const fmt of ["wav", "ogg"]) $(fmt === "wav" ? "clipWav" : "clipOgg").href = `/api/sfx/file?src=${encodeURIComponent(c.url)}&name=${encodeURIComponent(`${S.sound}_trim${S.clipK + 1}`)}&fmt=${fmt}`;
}
async function saveVary() {
  if (S.st.readOnly) return;
  const json = structuredClone(S.st.bank);
  json.sounds[S.sound].vary = { pitch: Number($("f_varyPitch").value), gain: Number($("f_varyGain").value) };
  S.st = await api(`/api/sfx/bank/${encodeURIComponent(S.bankId)}`, { method: "PUT", body: json });
}
async function playClip() {
  if (!S.clip) return;
  stopPlaying();
  const buf = await bufferOf(S.clip.url);
  const src = audio().createBufferSource(); src.buffer = buf; src.connect(audio().destination); src.start();
  S.playing = { stop: () => src.stop() };
}
$("clipPlay").addEventListener("click", () => playClip().catch(fail));
$("clipRemove").addEventListener("click", async () => {
  try {
    const r = await post("/api/sfx/clip", { bank: S.bankId, sound: S.sound, k: S.clipK, settings: { remove: true } });
    S.st = r.state; S.clipK = 0; S.clip = null; S.synth = null;
    renderList(); renderSound(false); renderCands(); await renderTrim();
    toast("다듬기에서 뺐습니다 (뽑은 소리로는 남아 있음)");
  } catch (e) { fail(e); }
});


// ---------- 묶음 바꾸기·복사·새 소리
$("bankSel").addEventListener("change", () => openBank($("bankSel").value).catch(fail));
$("copyBtn").addEventListener("click", async () => {
  const name = prompt("내 묶음 이름 (영문·숫자·_·-)", `${S.bankId}_mine`);
  if (!name) return;
  try { await post("/api/sfx/copy", { from: S.bankId, name }); S.meta = await api("/api/sfx"); location.search = `?bank=${encodeURIComponent(name)}&sound=${encodeURIComponent(S.sound)}`; } catch (e) { fail(e); }
});
$("addSound").addEventListener("click", async () => {
  if (S.st?.readOnly) return toast("예시 묶음에는 소리를 더하지 않습니다. 먼저 '내 묶음으로 복사'", "err");
  const name = prompt("새 효과음 이름 (영문 소문자·숫자·_, 예: door_open)");
  if (!name) return;
  if (!/^[a-z][a-z0-9_]{0,39}$/.test(name)) return toast("이름은 영문 소문자로 시작하고 소문자·숫자·_만 씁니다", "err");
  if (S.st.bank.sounds[name]) return openSound(name).catch(fail);
  // 고르기 전까지는 묶음에 넣지 않고(빈 소리는 검사에 걸림) 화면에만 둡니다. 후보를 뽑으면 목록에 "새 소리"로 남습니다
  S.st.sounds.push({ name, group: "새 소리", synth: false, picked: 0, cands: 0, gen: null, vary: null, note: "", fresh: true });
  await openSound(name);
});

// ---------- 부탁하기 (설명 글 고치기만)
$("askBtn").addEventListener("click", () => { $("askPanel").hidden = !$("askPanel").hidden; $("askBtn").classList.toggle("on", !$("askPanel").hidden); if (!$("askPanel").hidden) $("askText").focus(); });
$("askClose").addEventListener("click", () => { $("askPanel").hidden = true; $("askBtn").classList.remove("on"); });
$("askNew").addEventListener("click", () => post("/api/sfx/ask/new", {}).then(renderAsk).catch(fail));
$("askStop").addEventListener("click", () => post("/api/sfx/ask/stop", {}).then(renderAsk).catch(fail));
async function sendAsk() {
  const text = $("askText").value.trim(); if (!text) return;
  if (!S.sound) return toast("먼저 왼쪽에서 효과음을 골라 주세요", "err");
  $("askText").value = "";
  try {
    renderAsk(await post("/api/sfx/ask", { text, bank: S.bankId, sound: S.sound, prompt: $("f_prompt").value.trim(), seconds: Number($("f_seconds").value), model: modelInfo()?.label || modelId(), promptMax: modelInfo()?.promptMax, note: bankSound()?.note }));
  } catch (e) { fail(e); }
}
$("askSend").addEventListener("click", sendAsk);
$("askText").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendAsk(); } });
const CHIPS = ["더 묵직하게", "더 짧고 건조하게", "실내 울림을 조금", "금속 느낌을 빼고", "만화처럼 과장되게"];
function renderAsk(st) {
  if (!st) return;
  const log = $("askLog");
  const msgs = st.messages || [];
  log.innerHTML = msgs.length ? msgs.map((m, i) => {
    if (m.who === "me") return `<div class="msg me">${esc(m.text)}</div>`;
    if (m.who === "error") return `<div class="msg err">${esc(m.text)}</div>`;
    const p = m.prompt ? `<div class="newPrompt"><code>${esc(m.prompt)}</code>${m.seconds ? `<span class="muted small"> · ${m.seconds}초</span>` : ""}<button class="mini" data-use="${i}">설명 글에 넣기</button></div>` : "";
    return `<div class="msg claude">${esc(m.text)}${p}</div>`;
  }).join("") + (st.error ? `<div class="msg err">${esc(st.error)}</div>` : "") : `<div class="hint empty"><b>말로 소리를 고쳐 보세요</b>예: "더 묵직하게", "장갑 낀 주먹으로", "멀리서 들리게". 설명 글을 고쳐 드리고, 다시 뽑는 것은 직접 누릅니다(돈이 듦).</div>`;
  log.scrollTop = log.scrollHeight;
  $("askChips").innerHTML = msgs.length ? "" : CHIPS.map((c) => `<button>${esc(c)}</button>`).join("");
  $("askDoing").textContent = st.running ? st.doing || "생각하는 중입니다" : "";
  $("askDoing").className = st.running ? "busy" : "";
  $("askStop").hidden = !st.running; $("askSend").disabled = !!st.running;
  S.askMsgs = msgs;
}
$("askChips").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { $("askText").value = b.textContent; sendAsk(); } });
$("askLog").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-use]"); if (!b) return;
  const m = S.askMsgs[Number(b.dataset.use)];
  $("f_prompt").value = m.prompt; if (m.seconds) $("f_seconds").value = m.seconds;
  updateCost(); toast("설명 글을 바꿨습니다. 마음에 들면 '후보 뽑기'를 누르세요", "ok");
});

// ---------- 서버 소식
function listen() {
  const es = new EventSource("/api/events");
  es.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.type === "sfxask") renderAsk(m.ask);
    if (m.type === "sfxgen") {
      const was = S.gen?.running;
      showGen(m.gen);
      if (was && !m.gen.running) {
        if (m.gen.error) toast(`후보 뽑기 실패: ${m.gen.error}`, "err", 6000);
        else { toast(m.gen.message, "ok"); if (m.gen.bank === S.bankId) refreshBank().then(() => { if (m.gen.sound !== S.sound) openSound(m.gen.sound); }).catch(fail); }
      }
    }
  };
}

// ---------- 단축키
document.addEventListener("keydown", (e) => {
  if (e.target.closest("input, textarea, select, dialog") || e.ctrlKey || e.metaKey || e.altKey) return;
  if (/^[0-9]$/.test(e.key)) { e.preventDefault(); playCard(Number(e.key)).catch(fail); }
  else if (e.key === "s" || e.key === "S") { e.preventDefault(); star(S.sel).catch(fail); }
  else if (e.key === "Delete") { e.preventDefault(); discard(S.sel).catch(fail); }
  else if (e.key === " ") { e.preventDefault(); playClip().catch(fail); }
  else if (e.key === "?") { e.preventDefault(); $("helpDlg").showModal(); }
});
$("helpBtn").addEventListener("click", () => $("helpDlg").showModal());
$("helpClose").addEventListener("click", () => $("helpDlg").close());

boot().catch(fail);
