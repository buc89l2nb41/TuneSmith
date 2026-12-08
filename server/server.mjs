// TuneSmith 에디터 서버: 화면 파일, 곡 읽기·저장, 연주(워커), 내보내기, 곡 파일이 바뀌면 화면에 알림(SSE).
// 실행: npm start  →  http://localhost:5191
import http from "node:http";
import { readFileSync, existsSync, mkdirSync, writeFileSync, watch, statSync } from "node:fs";
import { Worker } from "node:worker_threads";
import path from "node:path";
import { ROOT, BANK_FILES, bankAvailable } from "../src/node/banks.js";
import { listSongs, resolveSong, saveSong, SONGS_DIR, NAME_RE } from "../src/node/songs.js";
import { catalog, kitList } from "../src/core/instruments.js";
import { ROLES } from "../src/core/schema.js";
import { MOOD_NAMES, sketchSong, variant, jingle } from "../src/core/sketch.js";
import { makeSong } from "../src/node/make.js";
import { Ask, fromElsewhere } from "./ask.mjs";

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

// SSE: songs/ 파일이 바뀌면 알림
const clients = new Set();
let debounce = null;
watch(SONGS_DIR, (ev, file) => {
  if (!file || !file.endsWith(".song.json")) return;
  clearTimeout(debounce);
  debounce = setTimeout(() => { for (const c of clients) c.write(`data: ${JSON.stringify({ type: "song", name: file.replace(/\.song\.json$/, "") })}\n\n`); }, 120);
});

// 부탁하기: 일하는 상태가 바뀌면 화면에 알림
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
    if (p === "/") { res.writeHead(302, { Location: "/src/editor/index.html" }); return res.end(); }
    if (p === "/api/events") {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
      res.write(": hi\n\n");
      clients.add(res);
      req.on("close", () => clients.delete(res));
      return;
    }
    if (p === "/api/meta") return send(res, 200, {
      instruments: catalog(), roles: ROLES, kits: kitList(), moods: MOOD_NAMES,
      banks: Object.fromEntries(Object.entries(BANK_FILES).map(([k, v]) => [k, { ...v, available: bankAvailable(k) }])),
    });
    if (p.startsWith("/api/ask") && req.method === "POST") {
      if (fromElsewhere(req)) return send(res, 403, { error: "이 PC의 에디터에서만 부탁할 수 있습니다" });
      const j = await body(req);
      if (p === "/api/ask") {
        if (!NAME_RE.test(j.song || "")) return send(res, 400, { error: "곡 이름은 영문·숫자·_·-만 씁니다" });
        if (!String(j.text || "").trim()) return send(res, 400, { error: "부탁할 말을 적어 주세요" });
        ask.start(String(j.text).slice(0, 4000), j.song, !!j.isNew);
      } else if (p === "/api/ask/stop") ask.stop();
      else if (p === "/api/ask/new") { ask.stop(); ask.clear(); }
      else return send(res, 404, { error: "없음" });
      return send(res, 200, ask.state());
    }
    if (p === "/api/ask") return send(res, 200, ask.state());
    if (p === "/api/songs") return send(res, 200, listSongs());
    let m = /^\/api\/song\/([^/]+)$/.exec(p);
    if (m && req.method === "GET") return send(res, 200, resolveSong({ name: m[1] }).song);
    if (m && req.method === "PUT") { const j = await body(req); return send(res, 200, { saved: saveSong(m[1], j) }); }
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
      const { name, song, stems } = await body(req);
      if (!NAME_RE.test(name || "")) return send(res, 400, { error: "이름은 영문·숫자·_·-만 씁니다" });
      const dir = path.join(ROOT, "exports", name);
      const rep = makeSong(song, dir, { stems: !!stems, name });
      return send(res, 200, { dir, ok: rep.ok, summary: rep.summary, files: rep.files, wavSha256: rep.wavSha256 });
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
    send(res, 500, { error: e.message });
  }
});
server.listen(PORT, "127.0.0.1", () => console.log(`TuneSmith 에디터: http://localhost:${PORT}`));
