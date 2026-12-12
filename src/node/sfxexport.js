// 8비트 효과음(무료)을 fal 후보와 같은 방식으로: .gen/sfx/<작업>/job.json + cand_N.wav. 에디터 뽑기·다듬기·내려받기와 MCP sfx_chip이 같이 씁니다.
//   fal 작업과 다른 점: model은 "tunesmith/chip", 예상 비용 0, requests 없음, 후보마다 chip { kind, seed, knobs }.
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync, readFileSync, copyFileSync } from "node:fs";
import path from "node:path";
import { chipSound, CHIP_KINDS, CHIP_KNOBS, CHIP_MODEL, guessKind, knobsOf } from "../sfx/chip.js";
import { readBank } from "../sfx/schema.js";
import { renderSound } from "../sfx/synth.js";
import { measure } from "../sfx/measure.js";
import { encodeWav } from "../render/wav.js";
import { ffmpegPath } from "./make.js";
import { GEN_DIR, readJob } from "./falsfx.js";
import { readBankFile, writeBankFile, filesDirOf, chipNote } from "./sfxfiles.js";

const bad = (msg, code = "bad_input") => Object.assign(new Error(msg), { code });
const SOUND = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;

/** 8비트 소리 한 개 → { pcm, wav, recipe } */
export function chipPcm(kind, seed, knobs = {}) {
  if (!CHIP_KINDS[kind]) throw bad(`8비트 종류 "${kind}"을(를) 모릅니다 (${Object.keys(CHIP_KINDS).join(", ")})`);
  if (!Number.isInteger(seed) || seed < 0) throw bad("seed는 0 이상의 정수여야 합니다");
  let recipe;
  try { recipe = chipSound(kind, seed, knobs); } catch (e) { throw bad(e.message); }
  const { bank, errors } = readBank({ seed: 1, sounds: { s: recipe } });
  if (errors.length) throw bad(`8비트 레시피 오류: ${errors[0]}`, "internal");
  const pcm = renderSound(bank, "s");
  return { pcm, wav: encodeWav(pcm.L, pcm.R, pcm.sr), recipe };
}

/** WAV 바이트 → OGG 바이트 (ffmpeg, 품질 6: 곡·효과음 굽기와 같음) */
export function wavToOgg(wav) {
  const ff = ffmpegPath();
  if (!ff) throw bad("ffmpeg를 찾지 못해 OGG를 만들 수 없습니다 (FFMPEG 환경 변수로 경로를 알려 주세요). WAV는 받을 수 있습니다", "missing_program");
  const r = spawnSync(ff, ["-loglevel", "error", "-f", "wav", "-i", "pipe:0", "-c:a", "libvorbis", "-q:a", "6", "-f", "ogg", "pipe:1"], { input: wav, maxBuffer: 64 << 20 });
  if (r.status !== 0) throw bad(`OGG 변환 실패: ${String(r.stderr).slice(0, 200)}`, "internal");
  return r.stdout;
}

const stamp = (d) => d.toISOString().replace(/[-:]/g, "").replace(/\..*/, "").replace("T", "-");
const clamp = (v, k) => Math.max(CHIP_KNOBS[k].min, Math.min(CHIP_KNOBS[k].max, v));
const r2 = (x) => Math.round(x * 100) / 100;
/** 비슷하게: 같은 뼈대(종류·시드)에서 손잡이만 조금씩 흔듭니다 */
function nearby(knobs, rnd) {
  const k = { ...knobs };
  k.pitch = clamp(Math.round((k.pitch ?? 0) + (rnd() * 4 - 2)), "pitch");
  k.length = r2(clamp((k.length ?? 1) * (0.85 + rnd() * 0.3), "length"));
  k.bright = r2(clamp((k.bright ?? 0) + (rnd() * 0.6 - 0.3), "bright"));
  k.slide = r2(clamp((k.slide ?? 1) * (0.8 + rnd() * 0.45), "slide"));
  return knobsOf(k);
}

/**
 * 8비트 후보 뽑기 (무료). fal 작업과 같은 기록을 남깁니다.
 * @param o { sound, bank?, prompt?, kind?, count(1~8), seed?(첫 시드, 없으면 무작위), knobs?, like?: { kind, seed, knobs } (비슷하게 더), random?(0~1 함수) }
 * @returns job (job.json 내용 + dir)
 */
export function generateChips(o) {
  const sound = String(o.sound ?? "").trim();
  if (!SOUND.test(sound)) throw bad("효과음 이름(sound)은 영문자로 시작하고 영문·숫자·_만 씁니다 (32자까지)");
  const bank = o.bank ? String(o.bank) : null;
  if (bank && !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(bank)) throw bad("묶음 이름(bank)은 영문·숫자·_·-만 씁니다");
  const count = Number(o.count ?? 3);
  if (!(Number.isInteger(count) && count >= 1 && count <= 8)) throw bad("개수는 1~8입니다");
  const prompt = String(o.prompt ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
  const rnd = o.random ?? Math.random;
  const like = o.like;
  const kind = like?.kind ?? (o.kind || guessKind(`${prompt} ${sound.replace(/_/g, " ")}`));
  if (o.kind && !CHIP_KINDS[o.kind]) throw bad(`8비트 종류 "${o.kind}"을(를) 모릅니다 (${Object.keys(CHIP_KINDS).join(", ")})`);
  let base;
  try { base = knobsOf(like?.knobs ?? o.knobs ?? {}); } catch (e) { throw bad(e.message); }
  const kinds = Object.keys(CHIP_KINDS);
  const now = new Date();
  const id = `${stamp(now)}-${sound}-${Math.floor(rnd() * 36 ** 4).toString(36).padStart(4, "0")}`;
  const dir = path.join(GEN_DIR, id);
  mkdirSync(dir, { recursive: true });
  const candidates = [];
  for (let i = 0; i < count; i++) {
    const k = kind ?? kinds[Math.floor(rnd() * kinds.length)];
    const seed = like ? like.seed : Number.isInteger(o.seed) ? o.seed + i : Math.floor(rnd() * 2 ** 31);
    const knobs = like ? nearby(base, rnd) : base;
    const { pcm, wav } = chipPcm(k, seed, knobs);
    const n = i + 1;
    writeFileSync(path.join(dir, `cand_${n}.wav`), wav);
    const m = measure(pcm);
    candidates.push({ n, file: `cand_${n}.wav`, wav: `cand_${n}.wav`, seconds: m.seconds, peakDb: m.peakDb, lufs: m.lufs, centroidHz: m.centroidHz, chip: { kind: k, seed, knobs } });
  }
  const label = kind ? CHIP_KINDS[kind].label : "여러 종류";
  const job = {
    id, sound, bank, model: CHIP_MODEL, prompt: prompt || `8비트 ${label}`, ...(kind ? { kind } : {}), ...(like ? { like: { kind: like.kind, seed: like.seed } } : {}),
    seconds: +Math.max(...candidates.map((c) => c.seconds)).toFixed(2), count, estimate: 0, currency: "USD", created: now.toISOString(),
    requests: [], candidates, status: "done",
  };
  writeFileSync(path.join(dir, "job.json"), JSON.stringify(job, null, 2) + "\n");
  return { ...job, dir };
}

/**
 * 다듬기 칸의 8비트 손잡이: 고른 8비트 파일을 새 손잡이 값으로 다시 굽습니다(후보 WAV와 묶음 옆 복사본 모두).
 * @returns { entry, cand }
 */
export function tuneChip(bankFile, sound, k, knobs) {
  const bank = readBankFile(bankFile), entry = bank.sounds[sound]?.files?.[k];
  if (!entry) throw bad(`${sound}에 ${k + 1}번째 고른 파일이 없습니다`);
  const job = readJob(entry.from?.job), cand = job.candidates.find((c) => c.n === entry.from?.n);
  if (!cand?.chip) throw bad("8비트로 뽑은 파일만 손잡이로 고칠 수 있습니다");
  let clean;
  try { clean = knobsOf(knobs); } catch (e) { throw bad(e.message); }
  const { pcm, wav } = chipPcm(cand.chip.kind, cand.chip.seed, clean);
  const m = measure(pcm);
  writeFileSync(path.join(job.dir, cand.wav), wav);
  Object.assign(cand, { seconds: m.seconds, peakDb: m.peakDb, lufs: m.lufs, centroidHz: m.centroidHz, chip: { ...cand.chip, knobs: clean } });
  const { dir, ...rest } = job;
  writeFileSync(path.join(dir, "job.json"), JSON.stringify(rest, null, 2) + "\n");
  copyFileSync(path.join(job.dir, cand.wav), path.join(filesDirOf(bankFile), entry.src));
  entry.from.note = chipNote(cand.chip); entry.from.seconds = m.seconds;
  if (entry.trim && entry.trim[1] > m.seconds) entry.trim = [Math.min(entry.trim[0], Math.max(0, m.seconds - 0.02)), m.seconds];
  writeBankFile(bankFile, bank);
  return { entry, cand };
}

/**
 * MCP sfx_chip: 8비트 후보를 뽑아 작업 기록을 남기고, 파일을 out 폴더에 <name>_N.wav(+ogg)로 복사합니다.
 * @param o generateChips 입력 + { name, out, ogg(기본 true) }
 */
export function writeChips(o) {
  const name = String(o.name || "");
  if (!/^[a-z][a-z0-9_]{0,31}$/.test(name)) throw bad("name은 영문 소문자로 시작하고 소문자·숫자·_만 씁니다 (32자까지)");
  if (!o.kind && !o.like && !guessKind(`${o.prompt || ""} ${name.replace(/_/g, " ")}`)) throw bad(`종류를 짐작하지 못했습니다. kind를 정해 주세요 (${Object.keys(CHIP_KINDS).join(", ")})`);
  const job = generateChips({ ...o, sound: name, seed: Number.isInteger(o.seed) ? o.seed : 1 });
  mkdirSync(o.out, { recursive: true });
  const files = job.candidates.map((c) => {
    const stem = job.candidates.length === 1 ? name : `${name}_${c.n}`;
    const wav = readFileSync(path.join(job.dir, c.wav));
    writeFileSync(path.join(o.out, `${stem}.wav`), wav);
    const f = { wav: path.join(o.out, `${stem}.wav`), cand: `${job.id}/${c.n}`, ...c.chip, seconds: c.seconds, peakDb: c.peakDb };
    if (o.ogg !== false) { writeFileSync(path.join(o.out, `${stem}.ogg`), wavToOgg(wav)); f.ogg = path.join(o.out, `${stem}.ogg`); }
    return f;
  });
  return { job: job.id, kind: job.kind, label: CHIP_KINDS[job.kind].label, files, note: "파일 없이 이 PC에서 만든 8비트 소리입니다(무료). 같은 kind·seed·knobs면 늘 같은 소리입니다. 후보는 sfx_candidates에도 보입니다." };
}
