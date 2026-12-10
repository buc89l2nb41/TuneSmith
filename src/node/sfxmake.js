// 효과음 레시피 → 내보내기 폴더 (소리마다 WAV·OGG, 레시피, 웹 재생 모듈, 듣기 페이지, 한 장 그림, 검사 보고). Node 전용.
import { mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readBank } from "../sfx/schema.js";
import { renderSound } from "../sfx/synth.js";
import { measure, checkSound, diffMeasures, compareSounds } from "../sfx/measure.js";
import { encodeWav, decodeWav } from "../render/wav.js";
import { summarize } from "../check/check.js";
import { sha, ffmpegPath } from "./make.js";
import { sfxPicture } from "./sfxpicture.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const PLAYER = path.join(ROOT, "src/sfx/player.js");
export const SFX_DIR = path.join(ROOT, "sfx");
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

/** 더블클릭으로 열리는 듣기 페이지: 웹 합성(재생 모듈)과 구운 WAV를 나란히 듣습니다 */
export function listenHtml(bank, report) {
  const player = readFileSync(PLAYER, "utf8");
  const rows = Object.keys(report.sounds).map((n) => {
    const s = report.sounds[n], m = s.measures;
    return `<tr><td class="n">${n}</td><td><button data-web="${n}">웹 합성</button> <button data-wav="${s.file}">구운 파일</button></td><td>${m.seconds}초 · 피크 ${m.peakDb} dB · 중심 ${m.centroidHz} Hz</td><td class="${!s.ok ? "bad" : s.problems.length ? "warn" : "ok"}">${s.problems.length ? s.problems.map((p) => p.msg).join("<br>") : "검사 통과"}</td></tr>`;
  }).join("\n");
  return `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><title>${bank.title} — 효과음 듣기</title>
<style>body{font:15px/1.5 system-ui,sans-serif;background:#14161c;color:#dde;margin:24px}table{border-collapse:collapse}td{padding:6px 12px;border-bottom:1px solid #2a2e3a;vertical-align:top}
.n{font-weight:600}button{font:inherit;padding:4px 10px;border-radius:6px;border:1px solid #556;background:#232733;color:#dde;cursor:pointer}button:hover{background:#2f3545}.ok{color:#8d8}.warn{color:#fc6}.bad{color:#f88}img{max-width:100%;margin-top:16px}</style></head>
<body><h1>${bank.title} 효과음</h1>
<p>"웹 합성"은 레시피를 브라우저가 바로 합성한 소리(게임에 넣는 재생 모듈과 같음)이고, "구운 파일"은 WAV입니다. 두 소리가 같게 들리는지 들어 보세요.</p>
<table>${rows}</table>
<img src="overview.png" alt="파형과 스펙트로그램">
<script type="module">
${player.replace(/<\/script/g, "<\\/script")}
const bank = ${JSON.stringify(bank).replace(/</g, "\\u003c")};
let ctx = null, sfx = null;
document.addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.web) { if (!ctx) { ctx = new AudioContext(); sfx = createSfx(ctx, bank); } ctx.resume(); sfx.play(b.dataset.web); }
  else if (b.dataset.wav) new Audio(b.dataset.wav).play();
});
</script></body></html>
`;
}

/**
 * @param opts { name, only: string[], ogg, picture, previous(앞 회차 report), onProgress }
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
  const top = [{ id: "format", ok: !errors.length, level: errors.length ? "error" : "pass", msg: errors.length ? `레시피 오류 ${errors.length}개: ${errors.slice(0, 6).join(" / ")}` : "레시피를 읽었습니다", value: errors.length, limit: 0 }];
  if (!bank) {
    const report = { ok: false, name, summary: summarize(top), items: top, errors, sounds: {}, files: ["report.json"] };
    write("report.json", JSON.stringify(report, null, 2));
    return report;
  }
  const names = Object.keys(bank.sounds).filter((n) => !opts.only?.length || opts.only.includes(n));
  const missing = (opts.only || []).filter((n) => !bank.sounds[n]);
  if (missing.length) throw bad(`only에 없는 소리 이름이 있습니다: ${missing.join(", ")} (있는 소리: ${Object.keys(bank.sounds).join(", ")})`);
  write(`${name}.sfx.json`, JSON.stringify(bank, null, 2) + "\n");
  const sounds = {}, tiles = [];
  const ff = opts.ogg !== false ? ffmpegPath() : null;
  if (opts.ogg !== false && !ff) top.push({ id: "ogg", ok: false, level: "warn", msg: "ffmpeg를 찾지 못해 OGG를 만들지 않았습니다 (FFMPEG 환경 변수로 경로를 알려 주세요)" });
  names.forEach((n, i) => {
    prog(0.05 + (0.8 * i) / names.length, `${n} 소리를 굽는 중입니다`);
    const t0 = performance.now();
    const pcm = renderSound(bank, n);
    const renderMs = Math.round(performance.now() - t0);
    const m = measure(pcm), items = checkSound(pcm, m);
    const wav = encodeWav(pcm.L, pcm.R, pcm.sr, pcm.loop);
    write(`${n}.wav`, wav);
    if (ff) {
      const r = spawnSync(ff, ["-y", "-loglevel", "error", "-i", path.join(outDir, `${n}.wav`), "-c:a", "libvorbis", "-q:a", "6", path.join(outDir, `${n}.ogg`)]);
      if (r.status === 0) files.push(`${n}.ogg`);
      else items.push({ id: "ogg", ok: false, level: "warn", msg: `OGG 변환 실패: ${String(r.stderr).slice(0, 200)}` });
    }
    const sum = summarize(items);
    const prev = opts.previous?.sounds?.[n];
    const changed = prev ? diffMeasures(prev.measures, m) : null;
    sounds[n] = { ok: sum.ok, file: `${n}.wav`, wavSha256: sha(wav), layers: bank.sounds[n].layers.length, renderMs, measures: m, problems: items.filter((x) => x.level !== "pass"), items,
      ...(prev ? { changed: prev.wavSha256 === sha(wav) ? "앞 회차와 같은 소리입니다" : changed } : {}) };
    tiles.push({ name: n, pcm, measures: m, ok: sum.ok });
  });
  const all = [...top, ...Object.values(sounds).flatMap((s) => s.items)];
  const report = { ok: summarize(all).ok, name, title: bank.title, format: bank.format, seed: bank.seed, sampleRate: 44100, summary: summarize(all), items: top, sounds, files: [] };
  prog(0.9, "그림과 듣기 페이지를 만드는 중입니다");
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
      return [n, { ok: s.ok, seconds: m.seconds, peakDb: m.peakDb, rmsDb: m.rmsDb, lufs: m.lufs, centroidHz: m.centroidHz, rolloffHz: m.rolloffHz, bands: m.bands, tonal: m.tonal,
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
    const names = Object.keys(bank.sounds).filter((n) => existsSync(path.join(dir, `${n}.wav`)));
    let web = null;
    if (opts.web) {
      prog(0.1, "브라우저에서 합성하는 중입니다");
      const { renderInBrowser } = await import("./sfxweb.js");
      web = await renderInBrowser(bank, names);
    }
    names.forEach((n, i) => {
      prog(0.3 + (0.6 * i) / names.length, `${n} 소리를 검사하는 중입니다`);
      const bytes = readFileSync(path.join(dir, `${n}.wav`));
      const pcm = decodeWav(bytes);
      const m = measure(pcm), list = checkSound(pcm, m);
      const fresh = renderSound(bank, n);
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
    if (!names.length) items.push({ id: "files", ok: false, level: "error", msg: "레시피의 소리에 맞는 WAV가 폴더에 하나도 없습니다" });
  }
  prog(1, "끝났습니다");
  return { ok: summarize(items).ok, summary: summarize(items), items: items.filter((x) => x.level !== "pass" || !x.id.includes(".")), sounds, dir };
}
