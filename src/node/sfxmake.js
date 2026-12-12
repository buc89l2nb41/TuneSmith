// 효과음 레시피 → 내보내기 폴더 (소리마다 WAV·OGG, 레시피, 웹 재생 모듈, 듣기 페이지, 한 장 그림, 검사 보고). Node 전용.
import { mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readBank, checkParamValues } from "../sfx/schema.js";
import { renderSound } from "../sfx/synth.js";
import { measure, checkSound, diffMeasures, compareSounds } from "../sfx/measure.js";
import { encodeWav, decodeWav } from "../render/wav.js";
import { summarize } from "../check/check.js";
import { sha, ffmpegPath } from "./make.js";
import { sfxPicture } from "./sfxpicture.js";
import { loadClip, sourcesOf, filesDirOf } from "./sfxfiles.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const PLAYER = path.join(ROOT, "src/sfx/player.js");
export const SFX_DIR = process.env.TUNESMITH_SFX ? path.resolve(process.env.TUNESMITH_SFX) : path.join(ROOT, "sfx"); // 시험은 다른 폴더로
const SAFE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const bad = (msg) => Object.assign(new Error(msg), { code: "bad_input" });

/** 레시피 찾기: { bank } 직접, { file } 경로(내보낸 폴더도 됨), { name } sfx/ 또는 examples/ */
export function resolveBank({ file, name, bank } = {}) {
  if (bank) return { json: bank, source: null };
  let p = null;
  if (file) {
    p = path.isAbsolute(file) ? file : path.join(ROOT, file);
    if (existsSync(p) && !p.endsWith(".json")) { const f = readdirSync(p).find((x) => x.endsWith(".sfx.json")); if (f) p = path.join(p, f); }
  } else if (name) {
    if (!SAFE.test(name)) throw bad("이름은 영문·숫자·_·-만 씁니다");
    p = [path.join(SFX_DIR, `${name}.sfx.json`), path.join(ROOT, "examples", `${name}.sfx.json`)].find((x) => existsSync(x)) || null;
    if (!p) throw bad(`"${name}" 효과음 레시피가 sfx/에도 examples/에도 없습니다`);
  } else throw bad("bank, file, name 중 하나가 필요합니다");
  if (!existsSync(p)) throw bad(`파일이 없습니다: ${p}`);
  try { return { json: JSON.parse(readFileSync(p, "utf8")), source: p }; } catch (e) { throw bad(`JSON을 읽지 못했습니다: ${e.message}`); }
}

export function saveBank(name, json) {
  if (!SAFE.test(name)) throw bad("이름은 영문·숫자·_·-만 씁니다");
  mkdirSync(SFX_DIR, { recursive: true });
  const p = path.join(SFX_DIR, `${name}.sfx.json`);
  writeFileSync(p, JSON.stringify(json, null, 2) + "\n");
  return p;
}

/** 더블클릭으로 열리는 듣기 페이지: 웹 합성(재생 모듈)과 구운 파일을 나란히 듣습니다. 루프 소리는 켜 두고 매개변수를 움직여 봅니다 */
export function listenHtml(bank, report) {
  const player = readFileSync(PLAYER, "utf8");
  const bySound = {};
  for (const [key, o] of Object.entries(report.sounds)) (bySound[o.sound] ??= []).push([key, o]);
  const rows = Object.entries(bySound).map(([n, outs]) => {
    const sound = bank.sounds[n], loop = sound.loop === true;
    const sliders = Object.entries(sound.params || {}).map(([k, p]) => `<label>${k} <input type="range" data-sound="${n}" data-param="${k}" min="${p.min}" max="${p.max}" step="${(p.max - p.min) / 200}" value="${p.value}"> <span>${p.value}</span></label>`).join(" ");
    const web = sound.files ? `<button data-game="${n}">게임처럼 5번</button>` : loop ? `<button data-voice="${n}">웹 합성 켜기</button>` : `<button data-web="${n}">웹 합성</button>`;
    const baked = outs.map(([key, o]) => `<button data-wav="${o.file}" ${loop ? "data-loop=1" : ""}>${sound.files ? "파일" : "구운 파일"}${outs.length > 1 ? " " + key.slice(n.length + 1) : ""}</button>`).join(" ");
    const src = sound.files ? `<div class=p><small>${sound.files.map((f, k) => `${k + 1}: ${f.from.model.split("/")[0]} · "${String(f.from.prompt).replace(/[<&"]/g, "")}" · ${f.from.date}`).join("<br>")}</small></div>` : "";
    const info = outs.map(([key, o]) => { const m = o.measures; return `<div class="${!o.ok ? "bad" : o.problems.length ? "warn" : "ok"}">${outs.length > 1 ? key + ": " : ""}${m.seconds}초 · 피크 ${m.peakDb} dB · 중심 ${m.centroidHz} Hz · ${o.problems.length ? o.problems.map((p) => p.msg).join(" / ") : "검사 통과"}</div>`; }).join("");
    return `<tr><td class="n">${n}${loop ? "<br><small>루프</small>" : sound.files ? "<br><small>fal.ai 파일</small>" : ""}</td><td>${web} ${baked}${sliders ? "<div class=p>" + sliders + "</div>" : ""}${src}</td><td>${info}</td></tr>`;
  }).join("\n");
  return `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><title>${bank.title} — 효과음 듣기</title>
<style>body{font:15px/1.5 system-ui,sans-serif;background:#14161c;color:#dde;margin:24px}table{border-collapse:collapse}td{padding:6px 12px;border-bottom:1px solid #2a2e3a;vertical-align:top}
.n{font-weight:600}small{color:#99a;font-weight:400}button{font:inherit;padding:4px 10px;border-radius:6px;border:1px solid #556;background:#232733;color:#dde;cursor:pointer}button:hover{background:#2f3545}button.on{background:#2d5a3a;border-color:#6c6}
.p{margin-top:6px}.p label{margin-right:14px;white-space:nowrap}.ok{color:#8d8}.warn{color:#fc6}.bad{color:#f88}img{max-width:100%;margin-top:16px}</style></head>
<body><h1>${bank.title} 효과음</h1>
<p>"웹 합성"은 레시피를 브라우저가 바로 합성한 소리(게임에 넣는 재생 모듈과 같음)이고, "구운 파일"은 WAV입니다. 두 소리가 같게 들리는지 들어 보세요. 루프 소리는 켜 둔 채로 막대를 움직이면 소리가 따라 바뀝니다. fal.ai로 만든 소리는 "게임처럼 5번"이 고른 파일을 번갈아 음높이·크기를 조금씩 흔들어 냅니다(이 페이지는 흔드는 폭만큼 조금 작게 냅니다).</p>
<table>${rows}</table>
<img src="overview.png" alt="파형과 스펙트로그램">
<script type="module">
${player.replace(/<\/script/g, "<\\/script")}
const bank = ${JSON.stringify(bank).replace(/</g, "\\u003c")};
let ctx = null, sfx = null;
const voices = {}, files = {}, values = {}, turn = {};
// 파일 소리를 게임처럼: 고른 파일을 번갈아, vary만큼 재생 속도(음높이)·크기를 흔듦. 더블클릭으로 연 페이지에서도 되게 Audio 요소로 냅니다
function like(n) {
  const s = bank.sounds[n], k = (turn[n] = (turn[n] ?? -1) + 1) % s.files.length, v = s.vary || {};
  const a = new Audio(n + '_' + (k + 1) + '.wav'), p = (v.pitch ?? 0) * (Math.random() * 2 - 1), g = (v.gain ?? 0) * (Math.random() * 2 - 1);
  a.preservesPitch = false; a.playbackRate = 2 ** (p / 1200); a.volume = Math.min(1, 10 ** ((g - (v.gain ?? 0)) / 20)); a.play();
}
const ready = () => { if (!ctx) { ctx = new AudioContext(); sfx = createSfx(ctx, bank); } ctx.resume(); };
document.addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.game) { for (let i = 0; i < 5; i++) setTimeout(() => like(b.dataset.game), i * 380); }
  else if (b.dataset.web) { ready(); sfx.play(b.dataset.web, { params: values[b.dataset.web] }); }
  else if (b.dataset.voice) {
    ready();
    const n = b.dataset.voice;
    if (voices[n]) { voices[n].stop(); delete voices[n]; b.classList.remove("on"); b.textContent = "웹 합성 켜기"; }
    else { voices[n] = sfx.voice(n, { params: values[n] }); b.classList.add("on"); b.textContent = "웹 합성 끄기"; }
  } else if (b.dataset.loop) {
    const f = b.dataset.wav;
    if (files[f]) { files[f].stop(); delete files[f]; b.classList.remove("on"); return; }
    ready();
    fetch(f).then((r) => r.arrayBuffer()).then((d) => ctx.decodeAudioData(d)).then((buf) => { const s = ctx.createBufferSource(); s.buffer = buf; s.loop = true; s.connect(ctx.destination); s.start(); files[f] = s; b.classList.add("on"); })
      .catch(() => { const a = new Audio(f); a.loop = true; a.play(); files[f] = { stop: () => a.pause() }; b.classList.add("on"); });
  } else if (b.dataset.wav) new Audio(b.dataset.wav).play();
});
document.addEventListener("input", (e) => {
  const i = e.target; if (!i.dataset.param) return;
  (values[i.dataset.sound] ??= {})[i.dataset.param] = +i.value;
  i.nextElementSibling.textContent = (+i.value).toFixed(2);
  voices[i.dataset.sound]?.set(values[i.dataset.sound]);
});
</script></body></html>
`;
}

/** 구울 것 목록: 소리마다 기본 하나, bake가 있으면 그 매개변수 값마다 하나, 고른 파일(files)이 있으면 파일마다 하나(<소리>_<번호>) */
export function outputsOf(bank, names, given = {}) {
  const out = [];
  for (const n of names) {
    const sound = bank.sounds[n], mine = Object.fromEntries(Object.entries(given || {}).filter(([k]) => sound.params?.[k]));
    if (sound.files) sound.files.forEach((f, k) => out.push({ key: `${n}_${k + 1}`, sound: n, params: {}, file: k }));
    else if (sound.bake) for (const b of sound.bake) out.push({ key: `${n}_${b.name}`, sound: n, params: { ...mine, ...(b.params || {}) } });
    else out.push({ key: n, sound: n, params: mine });
  }
  return out;
}

/** 레시피 파일 경로 → 고른 효과음 파일 폴더 */
export { filesDirOf };

/**
 * @param opts { name, only: string[], params(매개변수 값), ogg, picture, previous(앞 회차 report), onProgress, filesDir(고른 파일 폴더: 묶음 옆 <묶음>.files) }
 * @returns report
 */
export function makeSfx(json, outDir, opts = {}) {
  mkdirSync(outDir, { recursive: true });
  const files = [];
  const write = (f, data) => { writeFileSync(path.join(outDir, f), data); files.push(f); };
  const prog = opts.onProgress || (() => {});
  prog(0.02, "레시피를 읽는 중입니다");
  const { bank, errors } = readBank(json);
  const name = String(opts.name || json?.title || "sfx").replace(/[^A-Za-z0-9_-]+/g, "_").toLowerCase();
  if (bank && opts.params) {
    const all = Object.assign({}, ...Object.values(bank.sounds).map((x) => x.params || {}));
    checkParamValues(opts.params, all, "params", errors);
  }
  const top = [{ id: "format", ok: !errors.length, level: errors.length ? "error" : "pass", msg: errors.length ? `레시피 오류 ${errors.length}개: ${errors.slice(0, 6).join(" / ")}` : "레시피를 읽었습니다", value: errors.length, limit: 0 }];
  if (!bank || errors.length) {
    const report = { ok: false, name, summary: summarize(top), items: top, errors, sounds: {}, files: ["report.json"] };
    write("report.json", JSON.stringify(report, null, 2));
    return report;
  }
  const names = Object.keys(bank.sounds).filter((n) => !opts.only?.length || opts.only.includes(n));
  const missing = (opts.only || []).filter((n) => !bank.sounds[n]);
  if (missing.length) throw bad(`only에 없는 소리 이름이 있습니다: ${missing.join(", ")} (있는 소리: ${Object.keys(bank.sounds).join(", ")})`);
  write(`${name}.sfx.json`, JSON.stringify(bank, null, 2) + "\n");
  const sounds = {}, tiles = [], loops = [];
  const ff = opts.ogg !== false ? ffmpegPath() : null;
  if (opts.ogg !== false && !ff) top.push({ id: "ogg", ok: false, level: "warn", msg: "ffmpeg를 찾지 못해 OGG를 만들지 않았습니다 (FFMPEG 환경 변수로 경로를 알려 주세요)" });
  const outs = outputsOf(bank, names, opts.params);
  outs.forEach((o, i) => {
    const n = o.key;
    prog(0.05 + (0.8 * i) / outs.length, `${n} 소리를 굽는 중입니다`);
    const t0 = performance.now();
    const entry = o.file !== undefined ? bank.sounds[o.sound].files[o.file] : null;
    let pcm, clipErr = null;
    if (entry) { try { pcm = loadClip(opts.filesDir, entry); } catch (e) { clipErr = e.message; pcm = { L: new Float32Array(441), R: new Float32Array(441), sr: 44100 }; } }
    else pcm = renderSound(bank, o.sound, o.params);
    const renderMs = Math.round(performance.now() - t0);
    const m = measure(pcm), items = checkSound(pcm, m);
    if (clipErr) items.unshift({ id: "file", ok: false, level: "error", msg: clipErr });
    if (entry?.from?.fake) items.unshift({ id: "fake", ok: false, level: "error", msg: "시험용 가짜 fal 응답으로 만든 소리입니다. 게임 묶음에 넣을 수 없습니다" });
    if (entry && pcm.limited) items.push({ id: "lufs", ok: false, level: "warn", msg: `목표 ${entry.lufs} LUFS까지 올리면 피크가 -1 dBFS를 넘어서 ${pcm.lufs} LUFS에서 멈췄습니다`, value: pcm.lufs, limit: entry.lufs });
    const wav = encodeWav(pcm.L, pcm.R, pcm.sr, pcm.loop);
    write(`${n}.wav`, wav);
    if (ff) {
      const meta = pcm.loop ? ["-metadata", `LOOPSTART=${pcm.loop.start}`, "-metadata", `LOOPLENGTH=${pcm.loop.end - pcm.loop.start}`] : [];
      const r = spawnSync(ff, ["-y", "-loglevel", "error", "-i", path.join(outDir, `${n}.wav`), "-c:a", "libvorbis", "-q:a", "6", ...meta, path.join(outDir, `${n}.ogg`)]);
      if (r.status === 0) files.push(`${n}.ogg`);
      else items.push({ id: "ogg", ok: false, level: "warn", msg: `OGG 변환 실패: ${String(r.stderr).slice(0, 200)}` });
    }
    const sum = summarize(items);
    const prev = opts.previous?.sounds?.[n];
    const changed = prev ? diffMeasures(prev.measures, m) : null;
    const declared = Object.keys(bank.sounds[o.sound].params || {}).length > 0;
    sounds[n] = { ok: sum.ok, sound: o.sound, file: `${n}.wav`, wavSha256: sha(wav), layers: bank.sounds[o.sound].layers?.length ?? 0, renderMs,
      ...(entry ? { kind: "file", source: entry.from, clip: { gainDb: pcm.gainDb, lufs: pcm.lufs, limited: pcm.limited } } : {}),
      ...(declared ? { params: pcm.params } : {}), ...(pcm.loop ? { loop: true, grid: pcm.grid } : {}),
      measures: m, problems: items.filter((x) => x.level !== "pass"), items,
      ...(prev ? { changed: prev.wavSha256 === sha(wav) ? "앞 회차와 같은 소리입니다" : changed } : {}) };
    if (pcm.loop) loops.push({ name: n, sound: o.sound, file: `${n}.wav`, ...(files.includes(`${n}.ogg`) ? { ogg: `${n}.ogg` } : {}), sampleRate: pcm.sr, frames: pcm.L.length, seconds: +(pcm.L.length / pcm.sr).toFixed(4), params: pcm.params,
      oscillators: pcm.grid.filter((g) => g.what === "freq").map((g) => ({ layer: g.layer, hz: g.hz })), note: "처음부터 끝까지가 한 바퀴입니다. 음높이를 바꾸려면 재생 속도를 바꾸고(속도 2배 = 한 옥타브 위), 매개변수 값이 다른 루프끼리는 겹쳐 섞습니다." });
    tiles.push({ name: n, pcm, measures: m, ok: sum.ok });
  });
  const all = [...top, ...Object.values(sounds).flatMap((x) => x.items)];
  const report = { ok: summarize(all).ok, name, title: bank.title, format: bank.format, seed: bank.seed, sampleRate: 44100, summary: summarize(all), items: top, sounds, files: [] };
  prog(0.9, "그림과 듣기 페이지를 만드는 중입니다");
  if (loops.length) write("loops.json", JSON.stringify({ format: 1, title: bank.title, loops }, null, 2) + "\n");
  const sources = sourcesOf(bank).filter((x) => names.includes(x.sound));
  if (sources.length) write("sources.json", JSON.stringify({ note: "fal.ai로 만든 효과음 파일의 출처입니다. 모델의 이용 조건을 따릅니다.", sources }, null, 2) + "\n");
  if (opts.picture !== false) write("overview.png", sfxPicture(tiles));
  write("tunesmith-sfx.js", readFileSync(PLAYER));
  write("listen.html", listenHtml(bank, report));
  report.files = [...files, "report.json"];
  write("report.json", JSON.stringify(report, null, 2));
  prog(1, "끝났습니다");
  return report;
}

/** 에이전트가 바로 읽는 요약: 소리마다 잰 값 한 줄 + 걸린 검사 */
export function sfxBrief(report) {
  return {
    ok: report.ok, summary: report.summary, ...(report.errors ? { errors: report.errors } : {}),
    sounds: Object.fromEntries(Object.entries(report.sounds).map(([n, s]) => {
      const m = s.measures;
      return [n, { ok: s.ok, ...(s.loop ? { loop: true, grid: s.grid } : {}), ...(s.params ? { params: s.params } : {}), seconds: m.seconds, peakDb: m.peakDb, rmsDb: m.rmsDb, lufs: m.lufs, centroidHz: m.centroidHz, rolloffHz: m.rolloffHz, bands: m.bands, tonal: m.tonal,
        pitchHz: [m.pitchStartHz, m.pitchEndHz], onsetMs: m.onsetMs, attackMs: m.attackMs, decayMs: m.decayMs, envelopeDb: m.envelopeDb,
        ...(s.problems.length ? { problems: s.problems.map((p) => `${p.id}(${p.level}): ${p.msg}`) } : {}), ...(s.changed ? { changed: s.changed } : {}), sha: s.wavSha256.slice(0, 16) }];
    })),
    files: report.files,
  };
}

// 웹 재생(브라우저 Web Audio)과 구운 파일이 같다고 보는 범위. 2026-12-10에 Chrome으로 잰 차이를 보고 정했습니다(docs/DESIGN.md).
export const WEB_LIMITS = { secondsDiff: 0.001, peakDbDiff: 0.5, rmsDbDiff: 0.3, centroidRatio: [0.97, 1.03], envelopeCorr: 0.995 };
export function webVerdict(c) {
  const why = [];
  if (Math.abs(c.secondsDiff) > WEB_LIMITS.secondsDiff) why.push(`길이 차이 ${c.secondsDiff}초`);
  if (Math.abs(c.peakDbDiff) > WEB_LIMITS.peakDbDiff) why.push(`피크 차이 ${c.peakDbDiff} dB`);
  if (Math.abs(c.rmsDbDiff) > WEB_LIMITS.rmsDbDiff) why.push(`RMS 차이 ${c.rmsDbDiff} dB`);
  if (c.centroidRatio !== null && (c.centroidRatio < WEB_LIMITS.centroidRatio[0] || c.centroidRatio > WEB_LIMITS.centroidRatio[1])) why.push(`주파수 중심 비율 ${c.centroidRatio}`);
  if (c.envelopeCorr !== null && c.envelopeCorr < WEB_LIMITS.envelopeCorr) why.push(`포락선 상관 ${c.envelopeCorr}`);
  return why;
}

/**
 * 내보낸 폴더 다시 검사: WAV를 읽어 검사, 같은 레시피로 다시 구워 해시 비교, (web) 브라우저 합성과 비교.
 * @param opts { web, onProgress }
 */
export async function checkSfxDir(dir, opts = {}) {
  if (!existsSync(dir)) throw bad(`폴더가 없습니다: ${dir}`);
  const recipe = readdirSync(dir).find((f) => f.endsWith(".sfx.json"));
  if (!recipe) throw bad("폴더에 .sfx.json이 없습니다 (sfx_make가 만든 폴더를 넘겨 주세요)");
  const prog = opts.onProgress || (() => {});
  const { bank, errors } = readBank(JSON.parse(readFileSync(path.join(dir, recipe), "utf8")));
  const items = [{ id: "format", ok: !errors.length, level: errors.length ? "error" : "pass", msg: errors.length ? `레시피 오류: ${errors.slice(0, 6).join(" / ")}` : "레시피를 읽었습니다" }];
  const sounds = {};
  if (bank) {
    // 어떤 파일이 어떤 소리·매개변수인지는 report.json에서 읽고, 없으면 레시피의 기본 목록을 씁니다
    let outs = outputsOf(bank, Object.keys(bank.sounds));
    try { const rep = JSON.parse(readFileSync(path.join(dir, "report.json"), "utf8")); outs = Object.entries(rep.sounds).filter(([, o]) => bank.sounds[o.sound]).map(([key, o]) => ({ key, sound: o.sound, params: o.params || {}, ...(o.kind === "file" ? { file: Number(key.split("_").pop()) - 1 } : {}) })); } catch { /* 보고가 없으면 기본 목록 */ }
    outs = outs.filter((o) => existsSync(path.join(dir, `${o.key}.wav`)));
    let web = null;
    if (opts.web) {
      prog(0.1, "브라우저에서 합성하는 중입니다");
      const { renderInBrowser } = await import("./sfxweb.js");
      web = await renderInBrowser(bank, outs.filter((o) => o.file === undefined));
    }
    outs.forEach((o, i) => {
      const n = o.key;
      prog(0.3 + (0.6 * i) / outs.length, `${n} 소리를 검사하는 중입니다`);
      const bytes = readFileSync(path.join(dir, `${n}.wav`));
      const pcm = decodeWav(bytes);
      if (o.file !== undefined) {
        const list = checkSound(pcm);
        if (bank.sounds[o.sound].files?.[o.file]?.from?.fake) list.unshift({ id: "fake", ok: false, level: "error", msg: "시험용 가짜 fal 응답으로 만든 소리입니다" });
        list.push({ id: "repro", ok: true, level: "pass", msg: "고른 효과음 파일은 레시피만으로 다시 굽지 않습니다(원본이 묶음 옆 .files 폴더에 있음). 소리 검사만 했습니다" });
        sounds[n] = { ok: summarize(list).ok, measures: measure(pcm), problems: list.filter((x) => x.level !== "pass"), items: list };
        items.push(...list.map((x) => ({ ...x, id: `${n}.${x.id}` })));
        return;
      }
      const fresh = renderSound(bank, o.sound, o.params);
      if (pcm.loop && fresh.loop) pcm.settle = fresh.settle;
      const m = measure(pcm), list = checkSound(pcm, m);
      const again = sha(encodeWav(fresh.L, fresh.R, fresh.sr, fresh.loop));
      const same = again === sha(bytes);
      list.push({ id: "repro", ok: same, level: same ? "pass" : "error", msg: same ? "같은 레시피로 다시 구우니 WAV 해시가 같습니다" : "다시 구운 WAV 해시가 다릅니다 (WAV나 레시피를 따로 고쳤나요?)", value: again.slice(0, 16), limit: sha(bytes).slice(0, 16) });
      let webCompare;
      if (web) {
        webCompare = compareSounds(fresh, web[n]);
        const why = webVerdict(webCompare);
        list.push({ id: "web", ok: !why.length, level: why.length ? "error" : "pass", msg: why.length ? `웹 합성이 구운 파일과 다릅니다: ${why.join(", ")}` : `웹 합성과 구운 파일의 잰 값이 범위 안입니다 (피크 ${webCompare.peakDbDiff} dB, RMS ${webCompare.rmsDbDiff} dB, 포락선 상관 ${webCompare.envelopeCorr})`, value: webCompare });
      }
      sounds[n] = { ok: summarize(list).ok, measures: m, problems: list.filter((x) => x.level !== "pass"), items: list, ...(webCompare ? { web: webCompare } : {}) };
      items.push(...list.map((x) => ({ ...x, id: `${n}.${x.id}` })));
    });
    if (!outs.length) items.push({ id: "files", ok: false, level: "error", msg: "레시피의 소리에 맞는 WAV가 폴더에 하나도 없습니다" });
  }
  prog(1, "끝났습니다");
  return { ok: summarize(items).ok, summary: summarize(items), items: items.filter((x) => x.level !== "pass" || !x.id.includes(".")), sounds, dir };
}
