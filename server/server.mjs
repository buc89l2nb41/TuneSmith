// TuneSmith 에디터 서버: 화면 파일, 곡 읽기·저장, 연주(워커), 내보내기, 곡 파일이 바뀌면 화면에 알림(SSE).
// 실행: npm start  →  http://localhost:5191
import http from "node:http";
import { readFileSync, existsSync, mkdirSync, writeFileSync, watch, statSync } from "node:fs";
import { execFile, spawn } from "node:child_process";
import { Worker } from "node:worker_threads";
import path from "node:path";
import { ROOT, BANK_FILES, bankAvailable, refreshPacks, PACKS_DIR } from "../src/node/banks.js";
import { packList, removePack } from "../src/node/packs.js";
import { listSongs, resolveSong, saveSong, moveSong, SONGS_DIR, NAME_RE, listGames, connectGame, disconnectGame, guessGame, gameSongsDir, gameMusicDir, exportPlace, clearLastExport } from "../src/node/songs.js";
import { catalog, kitList } from "../src/core/instruments.js";
import { ROLES } from "../src/core/schema.js";
import { MOOD_NAMES, sketchSong, variant, jingle } from "../src/core/sketch.js";
import { makeSong } from "../src/node/make.js";
import { Ask, fromElsewhere, badHost } from "./ask.mjs";
import { keyState, writeKey, falBalance } from "../src/node/falkey.js";
import { listBanks, bankState, saveBankJson, copyBank, soundCandidates, clipPreview, SFX_CACHE } from "../src/node/sfxstudio.js";
import { generateSfx, readFalKey, ENV_FILE, modelList, estimateCost, discardCandidate, deleteCandidate, DEFAULT_MODEL, GEN_DIR } from "../src/node/falsfx.js";
import { pickCandidate, setClip } from "../src/node/sfxfiles.js";
import { bankFileOf } from "../src/node/sfxstudio.js";
import { wavToOgg, generateChips, tuneChip } from "../src/node/sfxexport.js";
import { CHIP_MODEL, CHIP_KINDS, CHIP_KNOBS } from "../src/sfx/chip.js";

/** 내려받기: 파일 이름을 붙여 보냅니다 */
function download(res, bytes, name, fmt) {
  res.writeHead(200, { "Content-Type": fmt === "ogg" ? "audio/ogg" : "audio/wav", "Content-Disposition": `attachment; filename="${name}.${fmt}"`, "Cache-Control": "no-store" });
  res.end(Buffer.from(bytes));
}

const PORT = Number(process.env.PORT || process.argv.find((a) => a.startsWith("--port="))?.slice(7) || 5191);
const CACHE = path.join(ROOT, ".cache");
mkdirSync(CACHE, { recursive: true });
mkdirSync(SONGS_DIR, { recursive: true });

// 연주 워커 하나 (요청은 줄 세움)
const worker = new Worker(new URL("./render-worker.mjs", import.meta.url));
const pending = new Map();
let nextId = 1;
worker.on("message", (m) => { const p = pending.get(m.id); if (!p) return; pending.delete(m.id); m.error ? p.reject(new Error(m.error)) : p.resolve(m); });
const render = (song, stemsGain) => new Promise((resolve, reject) => { const id = nextId++; pending.set(id, { resolve, reject }); worker.postMessage({ id, song, stemsGain }); });

// SSE: songs/와 연결한 게임의 곡 폴더(<게임>/tunesmith/)에서 곡 파일이 바뀌면 알림
const clients = new Set();
const debounce = new Map();
const onSongFile = (ev, file) => {
  if (!file || !file.endsWith(".song.json")) return;
  const name = path.basename(file).replace(/\.song\.json$/, "");
  clearTimeout(debounce.get(name));
  debounce.set(name, setTimeout(() => { debounce.delete(name); for (const c of clients) c.write(`data: ${JSON.stringify({ type: "song", name })}\n\n`); }, 120));
};
watch(SONGS_DIR, onSongFile);
const gameWatchers = new Map();
function watchGames() {
  const want = new Set();
  for (const g of listGames()) {
    const dir = gameSongsDir(g);
    if (g.missing || !existsSync(dir)) continue;
    want.add(dir);
    if (!gameWatchers.has(dir)) try { gameWatchers.set(dir, watch(dir, onSongFile)); } catch {}
  }
  for (const [dir, w] of gameWatchers) if (!want.has(dir)) { w.close(); gameWatchers.delete(dir); }
}
watchGames();
// 받은 소리 묶음이 바뀌면(부탁하기가 sound_add로 넣었을 때 등) 화면이 악기 목록을 다시 읽게 알림
mkdirSync(PACKS_DIR, { recursive: true });
let packTimer = null;
const tellPacks = () => { clearTimeout(packTimer); packTimer = setTimeout(() => { refreshPacks(); for (const c of clients) c.write(`data: ${JSON.stringify({ type: "packs", getting })}

`); }, 300); };
watch(PACKS_DIR, { recursive: true }, (ev, file) => { if (file && /pack.json$/.test(file)) tellPacks(); });
// 미리 정한 묶음(인도 악기) 받기: tools/get-banks.mjs를 따로 돌림
let getting = null; // { id, log, error }
function getPack(id) {
  if (id !== "india") throw Object.assign(new Error("미리 정한 묶음은 india만 있습니다"), { code: "bad_input" });
  if (getting && !getting.done) throw Object.assign(new Error("이미 받는 중입니다"), { code: "bad_input" });
  getting = { id, log: "", done: false, error: null };
  const g = getting;
  const child = spawn(process.execPath, [path.join(ROOT, "tools/get-banks.mjs"), "--only", id], { cwd: ROOT, windowsHide: true });
  const add = (d) => { g.log = (g.log + d).slice(-600); };
  child.stdout.setEncoding("utf8").on("data", add); child.stderr.setEncoding("utf8").on("data", add);
  child.on("close", (code) => { g.done = true; g.error = code ? `받지 못했습니다: ${g.log.trim().split("\n").pop()}` : null; tellPacks(); });
  return g;
}
const tellGames = () => { watchGames(); for (const c of clients) c.write(`data: ${JSON.stringify({ type: "games" })}\n\n`); };

// Windows 폴더 고르기 창 (이 PC에서만). 시험할 때는 TUNESMITH_PICK에 고를 폴더를 넣습니다.
let pickOpen = false;
function pickFolder(start = "") {
  if (process.env.TUNESMITH_PICK) return Promise.resolve(process.env.TUNESMITH_PICK);
  if (process.platform !== "win32") return Promise.reject(new Error("폴더 고르기 창은 지금 Windows에서만 열립니다. 경로를 직접 적어 주세요"));
  if (pickOpen) return Promise.reject(new Error("폴더 고르기 창이 이미 열려 있습니다"));
  pickOpen = true;
  const ps = `$ProgressPreference='SilentlyContinue'; [Console]::OutputEncoding=[Text.Encoding]::UTF8; Add-Type -AssemblyName System.Windows.Forms
$o=New-Object Windows.Forms.Form -Property @{TopMost=$true; ShowInTaskbar=$false; Opacity=0; StartPosition='CenterScreen'}; $o.Show(); $o.Activate()
$d=New-Object Windows.Forms.FolderBrowserDialog; $d.Description='TuneSmith: 폴더를 골라 주세요'; $d.ShowNewFolderButton=$true
if($env:TS_START -and (Test-Path -LiteralPath $env:TS_START)){$d.SelectedPath=$env:TS_START}
if($d.ShowDialog($o) -eq 'OK'){$d.SelectedPath}`;
  return new Promise((ok, bad) => execFile("powershell", ["-NoProfile", "-STA", "-EncodedCommand", Buffer.from(ps, "utf16le").toString("base64")],
    { encoding: "utf8", timeout: 600000, windowsHide: true, env: { ...process.env, TS_START: String(start).trim().replaceAll("/", "\\") } },
    (e, out) => { pickOpen = false; e ? bad(new Error("폴더 고르기 창을 열지 못했습니다")) : ok(out.trim()); }));
}
const gameOut = (g) => ({ ...g, songsDir: gameSongsDir(g), musicDir: gameMusicDir(g), engine: g.missing ? null : guessGame(g.dir).engine });

// 부탁하기: 일하는 상태가 바뀌면 화면에 알림
// 효과음 화면: 후보 뽑기(fal.ai, 돈이 듦)는 사람이 누를 때 하나씩만. TUNESMITH_FAKE_FAL=1이면 가짜 응답(tools/fakefal.mjs)으로 돌립니다(화면 시험용, 돈 안 듦)
const FAKE_FAL = process.env.TUNESMITH_FAKE_FAL === "1";
let sfxGen = null; // { running, bank, sound, message, error, job, estimate }
const tellSfx = () => { for (const c of clients) c.write(`data: ${JSON.stringify({ type: "sfxgen", gen: sfxGen })}\n\n`); };
async function startSfxGen(o) {
  if (sfxGen?.running) throw Object.assign(new Error("앞의 후보 뽑기가 아직 끝나지 않았습니다"), { code: "bad_input" });
  if (bankFileOf(o.bank).readOnly) throw Object.assign(new Error("예시 묶음에는 후보를 뽑지 않습니다. 먼저 내 묶음으로 복사해 주세요"), { code: "bad_input" });
  if (o.model === CHIP_MODEL) {
    // 8비트(무료): 이 PC에서 바로 굽지만, 알림은 fal과 같은 모양으로 보냅니다
    sfxGen = { running: true, bank: o.bank, sound: o.sound, message: "8비트 소리를 만드는 중입니다", error: null, job: null, estimate: 0, fake: false };
    tellSfx();
    setTimeout(() => {
      try { const j = generateChips({ sound: o.sound, bank: o.bank, prompt: o.prompt, kind: o.kind || undefined, count: Number(o.count) || 1, like: o.like || undefined }); Object.assign(sfxGen, { running: false, message: `8비트 ${j.candidates.length}개를 만들었습니다`, job: j.id }); }
      catch (e) { Object.assign(sfxGen, { running: false, message: "", error: e.message }); }
      tellSfx();
    }, 0);
    return sfxGen;
  }
  const fake = FAKE_FAL ? (await import("../tools/fakefal.mjs")).fakeFal({ sound: o.sound }) : null;
  const req = { sound: o.sound, prompt: o.prompt, seconds: Number(o.seconds), model: o.model || DEFAULT_MODEL, count: Number(o.count) || 1, bank: o.bank, ...(o.negative ? { negative: o.negative } : {}),
    ...(fake ? { fetch: fake.fetch, key: "fake", sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 300))), fake: true } : {}) };
  if (!fake && !readFalKey()) throw Object.assign(new Error("fal 키가 없습니다. 위쪽 'fal 키' 단추에서 넣어 주세요"), { code: "bad_input" });
  sfxGen = { running: true, bank: o.bank, sound: o.sound, message: "fal 대기열에 넣는 중입니다", error: null, job: null, estimate: estimateCost(req.model, req.seconds, req.count), fake: !!fake };
  tellSfx();
  generateSfx({ ...req, onProgress: (f, m) => { sfxGen.message = m; tellSfx(); } })
    .then((j) => { Object.assign(sfxGen, { running: false, message: `후보 ${j.candidates.length}개를 받았습니다`, job: j.id }); tellSfx(); })
    .catch((e) => { Object.assign(sfxGen, { running: false, message: "", error: e.message }); tellSfx(); });
  return sfxGen;
}
const sfxAsk = new Ask(ROOT, { mode: "sfx", onChange: () => { const st = sfxAsk.state(); for (const c of clients) c.write(`data: ${JSON.stringify({ type: "sfxask", ask: st })}\n\n`); } });

const ask = new Ask(ROOT, { onChange: () => { const st = ask.state(); for (const c of clients) c.write(`data: ${JSON.stringify({ type: "ask", ask: st })}

`); } });

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".wav": "audio/wav", ".png": "image/png", ".svg": "image/svg+xml", ".ogg": "audio/ogg" };

function send(res, code, body, type = "application/json") {
  res.writeHead(code, { "Content-Type": type, "Cache-Control": "no-store" });
  res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
async function body(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}
function serveFile(res, file) {
  if (!existsSync(file) || !statSync(file).isFile()) return send(res, 404, { error: "없음" });
  send(res, 200, readFileSync(file), TYPES[path.extname(file)] || "application/octet-stream");
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const p = decodeURIComponent(url.pathname);
  try {
    // 이 PC 이름으로 온 요청만 받고, 읽기가 아닌 요청은 이 서버의 화면에서 온 것만 받습니다
    if (badHost(req)) return send(res, 403, { error: "이 PC에서만 열 수 있습니다" });
    if (req.method !== "GET" && req.method !== "HEAD" && fromElsewhere(req)) return send(res, 403, { error: "이 PC의 에디터에서만 할 수 있습니다" });
    if (p === "/") { res.writeHead(302, { Location: "/src/editor/index.html" }); return res.end(); }
    // fal 키: .env의 FAL_KEY 한 줄만 고칩니다. 응답에는 끝 4자리만
    if (p === "/api/fal-key") {
      const keyOut = () => ({ ...keyState(ENV_FILE), fake: FAKE_FAL });
      if (req.method === "GET") return send(res, 200, keyOut());
      if (req.method === "POST") { const j = await body(req).catch(() => ({})); writeKey(ENV_FILE, typeof j.value === "string" ? j.value.trim() : j.value); return send(res, 200, keyOut()); }
      if (req.method === "DELETE") { writeKey(ENV_FILE, null); return send(res, 200, keyOut()); }
      return send(res, 405, { error: "없음" });
    }
    if (p === "/api/fal-balance" && req.method === "GET") return send(res, 200, FAKE_FAL ? { error: "가짜 fal이라 잔액을 보지 않습니다" } : await falBalance(readFalKey(), { fresh: url.searchParams.get("fresh") === "1" }));
    if (p === "/api/events") {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
      res.write(": hi\n\n");
      clients.add(res);
      req.on("close", () => clients.delete(res));
      return;
    }
    if (p === "/api/meta") { refreshPacks(); return send(res, 200, {
      instruments: catalog(), roles: ROLES, kits: kitList(), moods: MOOD_NAMES,
      banks: Object.fromEntries(Object.entries(BANK_FILES).map(([k, v]) => [k, { ...v, available: bankAvailable(k) }])),
    }); }
    if (p === "/api/packs" && req.method === "GET") return send(res, 200, { packs: packList(), getting });
    if (p.startsWith("/api/packs/") && req.method === "POST") {
      if (fromElsewhere(req)) return send(res, 403, { error: "이 PC의 에디터에서만 할 수 있습니다" });
      const j = await body(req);
      if (p === "/api/packs/remove") { removePack(String(j.id || "")); tellPacks(); return send(res, 200, { packs: packList() }); }
      if (p === "/api/packs/get") { getPack(String(j.id || "")); tellPacks(); return send(res, 200, { getting }); }
      return send(res, 404, { error: "없음" });
    }
    // ---- 효과음 화면
    if (p.startsWith("/api/sfx")) {
      if (req.method !== "GET" && fromElsewhere(req)) return send(res, 403, { error: "이 PC의 에디터에서만 할 수 있습니다" });
      if (p === "/api/sfx" && req.method === "GET") return send(res, 200, { banks: listBanks(), models: modelList(), defaultModel: DEFAULT_MODEL, chip: { model: CHIP_MODEL, kinds: Object.fromEntries(Object.entries(CHIP_KINDS).map(([k, v]) => [k, v.label])), knobs: CHIP_KNOBS }, key: FAKE_FAL || !!readFalKey(), fake: FAKE_FAL, gen: sfxGen, ask: sfxAsk.state() });
      let s = /^\/api\/sfx\/bank\/([^/]+)$/.exec(p);
      if (s && req.method === "GET") return send(res, 200, bankState(s[1]));
      if (s && req.method === "PUT") return send(res, 200, saveBankJson(s[1], await body(req)));
      if (p === "/api/sfx/cands" && req.method === "GET") return send(res, 200, soundCandidates(url.searchParams.get("bank"), url.searchParams.get("sound")));
      // 내려받기: 뽑은 후보(8비트·fal) 또는 다듬은 파일. fmt=wav|ogg
      if (p === "/api/sfx/file" && req.method === "GET") {
        const q = url.searchParams, fmt = q.get("fmt") === "ogg" ? "ogg" : "wav";
        const name = /^[A-Za-z0-9_-]{1,60}$/.test(q.get("name") || "") ? q.get("name") : "sfx";
        try {
          let wav;
          {
            const src = String(q.get("src") || "").split("?")[0];
            const [root, rest] = src.startsWith("/.gen/sfx/") ? [GEN_DIR, src.slice(10)] : src.startsWith("/.cache/sfx/") ? [SFX_CACHE, src.slice(12)] : [null, ""];
            const file = root && path.resolve(root, rest);
            if (!file || !file.startsWith(root + path.sep) || !file.endsWith(".wav") || !existsSync(file)) return send(res, 404, { error: "그 소리 파일이 없습니다" });
            wav = readFileSync(file);
          }
          return download(res, fmt === "ogg" ? wavToOgg(wav) : wav, name, fmt);
        } catch (e) { return send(res, 400, { error: e.message }); }
      }
      if (req.method === "POST") {
        const j = await body(req);
        if (p === "/api/sfx/copy") return send(res, 200, copyBank(j.from, j.name));
        if (p === "/api/sfx/estimate") return send(res, 200, { usd: j.model === CHIP_MODEL ? 0 : estimateCost(j.model || DEFAULT_MODEL, Number(j.seconds), Number(j.count) || 1) });
        if (p === "/api/sfx/generate") return send(res, 200, await startSfxGen(j));
        if (p === "/api/sfx/delete") {
          const [job, n] = String(j.id || "").split("/");
          const { file } = bankFileOf(j.bank);
          const bank = JSON.parse(readFileSync(file, "utf8"));
          if (Object.values(bank.sounds).some((x) => (x.files || []).some((f) => f.from?.job === job && f.from?.n === Number(n)))) return send(res, 400, { error: "다듬기에 들어 있는 소리입니다. 다듬기에서 먼저 빼 주세요" });
          return send(res, 200, deleteCandidate(job, Number(n)));
        }
        if (p === "/api/sfx/discard") { const [job, n] = String(j.id || "").split("/"); discardCandidate(job, Number(n), j.on !== false); return send(res, 200, { ok: true }); }
        if (p === "/api/sfx/pick") {
          const { file, readOnly } = bankFileOf(j.bank);
          if (readOnly) return send(res, 400, { error: "예시 묶음은 고치지 않습니다. 먼저 내 묶음으로 복사해 주세요" });
          const r = pickCandidate({ bankFile: file, sound: j.sound, cand: j.cand, ...(j.group ? { group: j.group } : {}) });
          return send(res, 200, { k: r.k, clip: clipPreview(j.bank, j.sound, r.k), state: bankState(j.bank) });
        }
        if (p === "/api/sfx/chip/tune") {
          const { file, readOnly } = bankFileOf(j.bank);
          if (readOnly) return send(res, 400, { error: "예시 묶음은 고치지 않습니다" });
          const r = tuneChip(file, j.sound, Number(j.k), j.knobs || {});
          return send(res, 200, { cand: r.cand, clip: clipPreview(j.bank, j.sound, Number(j.k)), state: bankState(j.bank) });
        }
        if (p === "/api/sfx/clip") {
          const { file, readOnly } = bankFileOf(j.bank);
          if (j.settings && !readOnly) setClip(file, j.sound, Number(j.k), j.settings);
          if (j.settings?.remove) return send(res, 200, { state: bankState(j.bank) });
          return send(res, 200, { clip: clipPreview(j.bank, j.sound, Number(j.k)) });
        }
        if (p === "/api/sfx/ask") {
          if (!String(j.text || "").trim()) return send(res, 400, { error: "부탁할 말을 적어 주세요" });
          sfxAsk.start(String(j.text).slice(0, 2000), `${j.bank}/${j.sound}`, false, "", { sound: j.sound, prompt: j.prompt, seconds: j.seconds, model: j.model, promptMax: j.promptMax, note: j.note });
          return send(res, 200, sfxAsk.state());
        }
        if (p === "/api/sfx/ask/stop") { sfxAsk.stop(); return send(res, 200, sfxAsk.state()); }
        if (p === "/api/sfx/ask/new") { sfxAsk.stop(); sfxAsk.clear(); return send(res, 200, sfxAsk.state()); }
      }
      return send(res, 404, { error: "없음" });
    }
    // 받은 효과음 후보 파일 (.gen/sfx/<작업>/cand_N.wav)
    if (p.startsWith("/.gen/sfx/")) {
      const file = path.join(GEN_DIR, p.slice("/.gen/sfx/".length));
      if (!file.startsWith(GEN_DIR) || /job\.json$/.test(file)) return send(res, 403, { error: "막힘" });
      return serveFile(res, file);
    }
    if (p.startsWith("/api/ask") && req.method === "POST") {
      if (fromElsewhere(req)) return send(res, 403, { error: "이 PC의 에디터에서만 부탁할 수 있습니다" });
      const j = await body(req);
      if (p === "/api/ask") {
        if (!NAME_RE.test(j.song || "")) return send(res, 400, { error: "곡 이름은 영문·숫자·_·-만 씁니다" });
        if (!String(j.text || "").trim()) return send(res, 400, { error: "부탁할 말을 적어 주세요" });
        ask.start(String(j.text).slice(0, 4000), j.song, !!j.isNew, /^[a-z0-9_]+$/.test(j.game || "") ? j.game : "");
      } else if (p === "/api/ask/stop") ask.stop();
      else if (p === "/api/ask/new") { ask.stop(); ask.clear(); }
      else return send(res, 404, { error: "없음" });
      return send(res, 200, ask.state());
    }
    if (p === "/api/ask") return send(res, 200, ask.state());
    // 게임 폴더·저장 위치: 이 PC의 파일을 쓰고 창을 여는 일이라 이 PC의 에디터에서만 받습니다
    if ((p.startsWith("/api/games") || p === "/api/pick-folder" || p === "/api/reveal" || p === "/api/export" || /\/move$/.test(p)) && req.method === "POST" && fromElsewhere(req))
      return send(res, 403, { error: "이 PC의 에디터에서만 할 수 있습니다" });
    if (p === "/api/games" && req.method === "GET") return send(res, 200, listGames().map(gameOut));
    if (p === "/api/games/guess" && req.method === "GET") {
      const dir = url.searchParams.get("dir") || "";
      return send(res, 200, existsSync(dir) ? { ok: true, ...guessGame(dir) } : { ok: false });
    }
    if (p === "/api/games/connect" && req.method === "POST") { const j = await body(req); const g = connectGame(j.dir, j); tellGames(); return send(res, 200, gameOut(g)); }
    if (p === "/api/games/disconnect" && req.method === "POST") { const j = await body(req); disconnectGame(j.key); tellGames(); return send(res, 200, { ok: true }); }
    if (p === "/api/pick-folder" && req.method === "POST") { const j = await body(req); return send(res, 200, { folder: await pickFolder(j.start) }); }
    if (p === "/api/reveal" && req.method === "POST") {
      const j = await body(req);
      if (!existsSync(j.dir || "") || !statSync(j.dir).isDirectory()) return send(res, 400, { error: "폴더가 없습니다" });
      if (process.platform === "win32") execFile("explorer.exe", [path.resolve(j.dir)], () => {});
      return send(res, 200, { ok: true });
    }
    if (p === "/api/songs") return send(res, 200, listSongs());
    let m = /^\/api\/song\/([^/]+)$/.exec(p);
    if (m && req.method === "GET") return send(res, 200, resolveSong({ name: m[1] }).song);
    if (m && req.method === "PUT") { const j = await body(req); const saved = saveSong(m[1], j, { game: url.searchParams.get("game") || undefined }); watchGames(); return send(res, 200, { saved }); }
    m = /^\/api\/song\/([^/]+)\/move$/.exec(p);
    if (m && req.method === "POST") { const j = await body(req); return send(res, 200, { saved: moveSong(m[1], j.game || null) }); }
    if (p === "/api/render" && req.method === "POST") {
      const { song } = await body(req);
      const r = await render(song);
      if (r.wav) writeFileSync(path.join(CACHE, `${r.result.sha}.wav`), Buffer.from(r.wav.buffer ?? r.wav));
      return send(res, 200, { ...r.result, wavUrl: r.wav ? `/.cache/${r.result.sha}.wav` : null });
    }
    if (p === "/api/stems" && req.method === "POST") {
      // 트랙별 소리 (에디터의 M/S를 다시 연주 없이 듣기용)
      const { song, gain } = await body(req);
      const r = await render(song, Number(gain) || 1);
      const stems = r.result.stems.map((s, i) => { writeFileSync(path.join(CACHE, `${s.sha}.wav`), Buffer.from(r.wavs[i].buffer ?? r.wavs[i])); return { id: s.id, url: `/.cache/${s.sha}.wav` }; });
      return send(res, 200, { stems });
    }
    if (p === "/api/sketch" && req.method === "POST") { const j = await body(req); return send(res, 200, sketchSong(j)); }
    if (p === "/api/variant" && req.method === "POST") {
      const { song, kind } = await body(req);
      return send(res, 200, kind === "victory" || kind === "defeat" ? jingle(song, kind) : variant(song, kind));
    }
    if (p === "/api/export" && req.method === "POST") {
      const { name, song, stems, to } = await body(req);
      if (!NAME_RE.test(name || "")) return send(res, 400, { error: "이름은 영문·숫자·_·-만 씁니다" });
      // 게임에 속한 곡은 그 게임의 음악 폴더로, 저장 위치를 골랐으면 그 안 tunesmith/<이름>/로, 아니면 exports/<이름>/로
      const place = exportPlace(name, { to });
      clearLastExport(place.dir);
      const rep = makeSong(song, place.dir, { stems: !!stems, name });
      return send(res, 200, { dir: place.dir, where: place.where, game: place.game?.name ?? null, ok: rep.ok, summary: rep.summary, files: rep.files, wavSha256: rep.wavSha256 });
    }
    // 정적 파일: src/, .cache/, exports/, media/
    m = /^\/(src|\.cache|exports|media)\/(.+)$/.exec(p);
    if (m) {
      const file = path.join(ROOT, m[1], m[2]);
      if (!file.startsWith(path.join(ROOT, m[1]))) return send(res, 403, { error: "막힘" });
      return serveFile(res, file);
    }
    send(res, 404, { error: "없음" });
  } catch (e) {
    send(res, e.code === "bad_input" ? 400 : 500, { error: e.message });
  }
});
server.listen(PORT, "127.0.0.1", () => console.log(`TuneSmith 에디터: http://localhost:${PORT}`));
