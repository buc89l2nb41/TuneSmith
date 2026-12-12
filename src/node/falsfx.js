// fal.ai 효과음 모델로 후보 소리 받기. Node 전용. 돈이 드는 호출이라 MCP에서는 paid 도구, 에디터에서는 사람이 누를 때만 부릅니다.
//   키: TuneSmith/.env의 FAL_KEY → 없으면 환경 변수 FAL_KEY. 키는 로그·job.json·화면에 쓰지 않습니다.
//   기록: .gen/sfx/<번호>/job.json(모델, 설명 글, 길이, requestId, 예상 비용), 받은 원본(cand_N.*)과 풀어 둔 WAV(cand_N.wav)
//   시험: fetch와 sleep을 넘겨 가짜 응답으로 돌립니다(tools/selftest.mjs). 가짜로 만든 후보는 fake: true로 남고 게임 묶음에 넣을 수 없습니다.
import { existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync, rmSync, copyFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ffmpegPath } from "./make.js";
import { encodeWav, decodeWav } from "../render/wav.js";
import { sfxPicture } from "./sfxpicture.js";
import { measure } from "../sfx/measure.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const GEN_DIR = process.env.TUNESMITH_GEN ? path.resolve(process.env.TUNESMITH_GEN) : path.join(ROOT, ".gen", "sfx");
export const ENV_FILE = process.env.TUNESMITH_ENV ? path.resolve(process.env.TUNESMITH_ENV) : path.join(ROOT, ".env"); // 시험은 가짜 .env로
const QUEUE = "https://queue.fal.run";
const bad = (msg, code = "bad_input") => Object.assign(new Error(msg), { code });

/**
 * 모델 표. 값은 fal 모델 페이지와 OpenAPI 스키마에서 읽었습니다(2026-12-11).
 * input(o): o = { prompt, seconds, count, negative, loop } → fal 입력. batch: 한 번에 여러 개를 받는 입력 칸.
 * price: 1초당(perSecond, 개수마다) 또는 1개당(perAudio) 달러. 실제 금액은 fal 사용량 화면이 기준입니다.
 */
export const SFX_MODELS = {
  "elevenlabs/sound-effects/v3": {
    label: "ElevenLabs Sound Effects V3", seconds: [0.5, 30], promptMax: 450, loop: true,
    price: { perSecond: 0.002, note: "1초 $0.002" },
    input: (o) => ({ text: o.prompt, duration_seconds: o.seconds, prompt_influence: 0.3, loop: !!o.loop, output_format: "mp3_44100_128" }),
  },
  "sonilo/v1.1/text-to-sound-effects": {
    label: "Sonilo v1.1", seconds: [0.5, 180],
    price: { perSecond: 0.0018, note: "1초·1개 $0.0018" },
    input: (o) => ({ prompt: o.prompt, duration: o.seconds, audio_format: "wav" }),
  },
  "mirelo-ai/sfx2.0/text-to-audio": {
    label: "Mirelo SFX 2.0", seconds: [0.1, 600], promptMax: 2000, negative: true, batch: { field: "num_samples", max: 4 },
    price: { perSecond: 0.015, note: "1초·1개 $0.015 (2026-12-13까지는 할인가 $0.010, 예상은 정가로 셉니다)" },
    input: (o) => ({ prompt: o.prompt, duration: o.seconds, num_samples: o.count, ...(o.negative ? { negative_prompt: o.negative } : {}), upload_audio_format: "wav" }),
  },
  "fal-ai/stable-audio-3/small/sfx/text-to-audio": {
    label: "Stable Audio 3 Small SFX", seconds: [1, 120], negative: true,
    price: { perAudio: 0.0206, note: "1개 $0.0206" },
    input: (o) => ({ prompt: o.prompt, duration: o.seconds, output_format: "wav", ...(o.negative ? { negative_prompt: o.negative } : {}) }),
  },
};
export const DEFAULT_MODEL = "elevenlabs/sound-effects/v3";
const MODEL_RE = /^[a-z0-9][a-z0-9._-]*(\/[a-z0-9][a-z0-9._-]*){1,5}$/;

/** 표에 없는 모델 이름도 씁니다(입력은 prompt·duration, 값은 모름) */
export function modelOf(id = DEFAULT_MODEL) {
  if (SFX_MODELS[id]) return { id, ...SFX_MODELS[id] };
  if (!MODEL_RE.test(id)) throw bad(`모델 이름 "${id}"을(를) 읽지 못했습니다 (예: ${DEFAULT_MODEL})`);
  return { id, label: id, seconds: [0.1, 600], price: null, input: (o) => ({ prompt: o.prompt, duration: o.seconds }) };
}
export const modelList = () => Object.entries(SFX_MODELS).map(([id, m]) => ({ id, label: m.label, seconds: m.seconds, batch: m.batch?.max ?? 1, negative: !!m.negative, loop: !!m.loop, promptMax: m.promptMax ?? null, price: m.price }));

/** 예상 비용(달러). 모르는 모델이면 null */
export function estimateCost(model, seconds, count = 1) {
  const p = modelOf(model).price;
  if (!p) return null;
  return +(p.perAudio ? p.perAudio * count : p.perSecond * seconds * count).toFixed(4);
}

export function readFalKey(envPath = ENV_FILE) {
  const fromEnv = process.env.FAL_KEY?.trim() ?? "";
  if (!existsSync(envPath)) return fromEnv;
  const m = readFileSync(envPath, "utf8").match(/^FAL_KEY=(.*)$/m);
  return m?.[1]?.trim().replace(/^["']|["']$/g, "") || fromEnv;
}

/** 키가 섞인 글에서 키를 지웁니다(오류 문구에 키가 실리지 않게) */
const hide = (text, key) => (key ? String(text).split(key).join("***") : String(text));

async function falJson(fetchFn, url, key, body) {
  const r = await fetchFn(url, { method: body === undefined ? "GET" : "POST", headers: { Authorization: `Key ${key}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) }, body });
  const text = await r.text();
  let j = {};
  try { j = text ? JSON.parse(text) : {}; } catch { j = { raw: text.slice(0, 300) }; }
  if (!r.ok) {
    const d = j.detail ?? j.message ?? j.error ?? r.statusText;
    throw bad(`fal ${r.status}: ${hide(typeof d === "string" ? d : JSON.stringify(d), key).slice(0, 500)}`, "upstream_failed");
  }
  return j;
}

/** 결과 JSON에서 소리 주소들: audios[] → audio[] → audio → audio_file */
export function audioUrls(result) {
  const list = Array.isArray(result?.audios) ? result.audios : Array.isArray(result?.audio) ? result.audio : [result?.audio ?? result?.audio_file].filter(Boolean);
  return list.map((a) => (typeof a === "string" ? a : a?.url)).filter((u) => typeof u === "string");
}

/** 받은 소리 파일 → { L, R, sr: 44100 } (ffmpeg) */
export function decodeAudioFile(file) {
  const ff = ffmpegPath();
  if (!ff) throw bad("ffmpeg를 찾지 못했습니다 (FFMPEG 환경 변수로 경로를 알려 주세요)", "missing_program");
  const r = spawnSync(ff, ["-v", "error", "-i", file, "-f", "f32le", "-ac", "2", "-ar", "44100", "-"], { maxBuffer: 1 << 30 });
  if (r.status !== 0) throw bad(`소리 파일을 풀지 못했습니다: ${String(r.stderr).slice(0, 300)}`, "upstream_failed");
  const f = new Float32Array(r.stdout.buffer, r.stdout.byteOffset, r.stdout.byteLength >> 2);
  const n = f.length >> 1, L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i++) { L[i] = f[2 * i]; R[i] = f[2 * i + 1]; }
  return { L, R, sr: 44100 };
}

const extOf = (url, type = "") => {
  const m = /\.([a-z0-9]{2,5})(?:\?|$)/i.exec(url);
  if (m) return m[1].toLowerCase();
  return /wav/.test(type) ? "wav" : /mpeg|mp3/.test(type) ? "mp3" : /ogg/.test(type) ? "ogg" : /flac/.test(type) ? "flac" : /aac|mp4/.test(type) ? "m4a" : "bin";
};
const stamp = (d) => d.toISOString().replace(/[-:]/g, "").replace(/\..*/, "").replace("T", "-");

/** 받기 전에 입력 확인. @returns 정리한 요청 */
export function checkRequest(o) {
  const model = modelOf(o.model || DEFAULT_MODEL);
  const prompt = String(o.prompt ?? "").replace(/\s+/g, " ").trim();
  if (!prompt) throw bad("설명 글(prompt)이 비어 있습니다");
  if (model.promptMax && prompt.length > model.promptMax) throw bad(`설명 글이 ${prompt.length}자입니다 (${model.label}은 ${model.promptMax}자까지)`);
  const seconds = Number(o.seconds ?? 2);
  if (!(seconds >= model.seconds[0] && seconds <= model.seconds[1])) throw bad(`길이 ${seconds}초는 ${model.label}의 범위(${model.seconds[0]}~${model.seconds[1]}초) 밖입니다`);
  const count = Number(o.count ?? 1);
  if (!(Number.isInteger(count) && count >= 1 && count <= 4)) throw bad("개수는 1~4입니다");
  const sound = String(o.sound ?? "").trim();
  if (!/^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(sound)) throw bad("효과음 이름(sound)은 영문자로 시작하고 영문·숫자·_만 씁니다 (32자까지)");
  const bank = o.bank ? String(o.bank) : null;
  if (bank && !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(bank)) throw bad("묶음 이름(bank)은 영문·숫자·_·-만 씁니다");
  if (o.loop && !model.loop) throw bad(`${model.label}에는 루프 옵션이 없습니다`);
  if (o.negative && !model.negative) throw bad(`${model.label}에는 빼고 싶은 소리(negative) 칸이 없습니다`);
  return { model, prompt, seconds, count, sound, bank, negative: o.negative ? String(o.negative).trim() : "", loop: !!o.loop };
}

/**
 * 후보 뽑기. 요청 하나(batch가 없는 모델은 개수만큼 따로)를 대기열에 넣고 기다렸다가 받습니다.
 * @param o { sound, prompt, seconds, model, count, bank, negative, loop, key, fetch, sleep, onProgress, fake }
 * @returns job (job.json 내용 + dir)
 */
export async function generateSfx(o) {
  const req = checkRequest(o);
  const key = o.key ?? readFalKey();
  if (!key) throw bad("FAL_KEY가 없습니다. TuneSmith/.env에 FAL_KEY=... 한 줄을 넣거나 허브 설정에 넣어 주세요.", "missing_key");
  const fetchFn = o.fetch ?? globalThis.fetch;
  const wait = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const prog = o.onProgress ?? (() => {});
  const now = new Date();
  const id = `${stamp(now)}-${req.sound}-${Math.random().toString(36).slice(2, 6)}`;
  const dir = path.join(GEN_DIR, id);
  mkdirSync(dir, { recursive: true });
  const calls = req.model.batch ? [req.count] : Array.from({ length: req.count }, () => 1);
  const job = {
    id, sound: req.sound, bank: req.bank, model: req.model.id, prompt: req.prompt, seconds: req.seconds, count: req.count,
    ...(req.negative ? { negative: req.negative } : {}), ...(req.loop ? { loop: true } : {}),
    estimate: estimateCost(req.model.id, req.seconds, req.count), currency: "USD", created: now.toISOString(),
    ...(o.fake ? { fake: true } : {}), requests: [], candidates: [], status: "queued",
  };
  const save = () => writeFileSync(path.join(dir, "job.json"), JSON.stringify(job, null, 2) + "\n");
  save();
  try {
    for (let c = 0; c < calls.length; c++) {
      const input = req.model.input({ ...req, prompt: req.prompt, count: calls[c] });
      prog(c / calls.length, `대기열에 넣는 중입니다 (${c + 1}/${calls.length})`);
      const sub = await falJson(fetchFn, `${QUEUE}/${req.model.id}`, key, JSON.stringify(input));
      const r = { requestId: String(sub.request_id ?? ""), statusUrl: sub.status_url, responseUrl: sub.response_url, input };
      job.requests.push(r); save();
      if (typeof r.statusUrl !== "string" || typeof r.responseUrl !== "string") throw bad("fal 대기열 주소가 없습니다. fal 화면의 요청 기록을 확인해 주세요. 같은 요청을 다시 보내지 마세요.", "upstream_failed");
      const deadline = Date.now() + (o.timeoutMs ?? 5 * 60 * 1000);
      let state = "IN_QUEUE";
      while (Date.now() < deadline) {
        const st = await falJson(fetchFn, r.statusUrl, key);
        state = String(st.status ?? "");
        if (state === "COMPLETED") { if (st.error || st.error_type) throw bad(`fal 생성 실패: ${hide(st.error_type || st.error, key)}`, "upstream_failed"); break; }
        if (state !== "IN_QUEUE" && state !== "IN_PROGRESS") throw bad(`알 수 없는 fal 상태: ${state}`, "upstream_failed");
        prog((c + 0.5) / calls.length, state === "IN_PROGRESS" ? "소리를 만드는 중입니다" : "대기열에서 기다리는 중입니다");
        await wait(1500);
      }
      if (state !== "COMPLETED") throw bad("5분 안에 끝나지 않았습니다. job.json의 requestId로 fal 화면에서 확인해 주세요. 같은 요청을 다시 보내지 마세요.", "upstream_failed");
      const result = await falJson(fetchFn, r.responseUrl, key);
      const urls = audioUrls(result);
      if (!urls.length) throw bad("결과에 소리 주소가 없습니다", "upstream_failed");
      r.seed = result.seed ?? result.seeds ?? undefined;
      for (const url of urls) {
        if (!/^https:\/\//.test(url)) throw bad("소리 주소가 https가 아닙니다", "upstream_failed");
        const got = await fetchFn(url);
        if (!got.ok) throw bad(`소리 받기 실패: ${got.status}`, "upstream_failed");
        const n = job.candidates.length + 1, ext = extOf(url, got.headers?.get?.("content-type") || "");
        const file = `cand_${n}.${ext === "wav" ? "src.wav" : ext}`;
        writeFileSync(path.join(dir, file), Buffer.from(await got.arrayBuffer()));
        const pcm = decodeAudioFile(path.join(dir, file));
        writeFileSync(path.join(dir, `cand_${n}.wav`), encodeWav(pcm.L, pcm.R, pcm.sr));
        const m = measure(pcm);
        job.candidates.push({ n, file, wav: `cand_${n}.wav`, requestId: r.requestId, seconds: m.seconds, peakDb: m.peakDb, lufs: m.lufs, centroidHz: m.centroidHz });
      }
      save();
    }
    job.status = "done";
  } catch (e) {
    job.status = "failed"; job.error = hide(e.message, key);
    save();
    // 요청을 보낸 뒤의 실패는 돈이 나갔을 수 있습니다
    throw Object.assign(new Error(`${job.error}${job.requests.length ? ` (기록: .gen/sfx/${id}/job.json, requestId ${job.requests.map((r) => r.requestId).join(", ")})` : ""}`), { code: e.code === "bad_input" ? "bad_input" : "upstream_failed", job: id });
  }
  save();
  prog(1, "후보를 받았습니다");
  return { ...job, dir };
}

/** 받은 후보 목록(새 것부터). filter { bank, sound, fake(포함 여부) } */
export function listJobs({ bank, sound, fake = true } = {}) {
  if (!existsSync(GEN_DIR)) return [];
  const out = [];
  for (const id of readdirSync(GEN_DIR)) {
    const p = path.join(GEN_DIR, id, "job.json");
    if (!existsSync(p)) continue;
    let j; try { j = JSON.parse(readFileSync(p, "utf8")); } catch { continue; }
    if (sound && j.sound !== sound) continue;
    if (bank !== undefined && (j.bank ?? null) !== (bank ?? null)) continue;
    if (!fake && j.fake) continue;
    out.push({ ...j, dir: path.join(GEN_DIR, id) });
  }
  return out.sort((a, b) => String(b.created).localeCompare(String(a.created)));
}
export function readJob(id) {
  if (!/^[A-Za-z0-9_.-]{1,120}$/.test(String(id))) throw bad("후보 작업 번호를 읽지 못했습니다");
  const p = path.join(GEN_DIR, id, "job.json");
  if (!existsSync(p)) throw bad(`후보 작업 ${id}이(가) 없습니다`);
  return { ...JSON.parse(readFileSync(p, "utf8")), dir: path.join(GEN_DIR, id) };
}
/** 후보 하나 버리기(파일은 남기고 표시만: 돈 주고 받은 것이라 지우지 않습니다) */
export function discardCandidate(id, n, on = true) {
  const j = readJob(id), c = j.candidates.find((x) => x.n === n);
  if (!c) throw bad(`${id}에 ${n}번 후보가 없습니다`);
  c.discarded = !!on || undefined;
  const { dir, ...rest } = j;
  writeFileSync(path.join(dir, "job.json"), JSON.stringify(rest, null, 2) + "\n");
  return c;
}
/**
 * 후보 하나를 아주 지웁니다(파일까지). fal 작업은 job.json을 남겨 요청 기록과 쓴 돈 합계를 지킵니다.
 * 8비트처럼 돈이 들지 않은 작업은 후보가 하나도 안 남으면 폴더째 지웁니다.
 */
export function deleteCandidate(id, n) {
  const j = readJob(id), i = j.candidates.findIndex((x) => x.n === n);
  if (i < 0) throw bad(`${id}에 ${n}번 후보가 없습니다`);
  const c = j.candidates[i];
  for (const f of new Set([c.wav, c.file])) rmSync(path.join(j.dir, f), { force: true });
  j.candidates.splice(i, 1);
  const { dir, ...rest } = j;
  if (!j.candidates.length && !j.requests?.length) { rmSync(dir, { recursive: true, force: true }); return { removedJob: true }; }
  writeFileSync(path.join(dir, "job.json"), JSON.stringify(rest, null, 2) + "\n");
  return { removedJob: false };
}
/** 쓴 돈(예상): 가짜 응답과 실패 전 요청이 없는 작업은 빼고 더합니다 */
export function spent({ bank, since } = {}) {
  let sum = 0, n = 0;
  for (const j of listJobs({ fake: false })) {
    if (bank !== undefined && (j.bank ?? null) !== bank) continue;
    if (since && String(j.created) < since) continue;
    if (!j.requests?.length || j.estimate === null) continue;
    sum += j.estimate; n++;
  }
  return { usd: +sum.toFixed(4), jobs: n };
}
/** 시험이 만든 작업 지우기 */
export function removeJob(id) { const j = readJob(id); rmSync(j.dir, { recursive: true, force: true }); }

/** 후보를 MCP 작업 폴더로 복사하고, 후보마다 파형·스펙트로그램 한 칸인 overview.png를 그립니다 */
export function copyCandidates(job, outDir) {
  const files = [];
  const tiles = [];
  for (const c of job.candidates) {
    for (const f of new Set([c.wav, c.file])) { if (f === c.wav || !f.endsWith(".src.wav")) { copyFileSync(path.join(job.dir, f), path.join(outDir, f)); files.push(f); } }
    const pcm = decodeWav(readFileSync(path.join(job.dir, c.wav)));
    tiles.push({ name: `${job.sound} ${c.n}`, pcm, measures: measure(pcm), ok: true });
  }
  const { dir, ...rest } = job;
  writeFileSync(path.join(outDir, "job.json"), JSON.stringify(rest, null, 2) + "\n"); files.push("job.json");
  if (tiles.length) { writeFileSync(path.join(outDir, "overview.png"), sfxPicture(tiles)); files.push("overview.png"); }
  return files;
}
