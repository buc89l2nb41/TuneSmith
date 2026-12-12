// 고른 효과음 파일: 받은 후보(.gen/sfx)를 묶음 옆 <묶음>.files/ 폴더로 복사하고, 묶음의 files에 다듬기 설정과 출처를 적습니다. Node 전용.
//   sfx/street.sfx.json  ←  sounds.punch.files[k] = { src: "punch/<작업>_<N>.wav", trim, fadeIn, fadeOut, lufs, from: { model, prompt, requestId, date, job, n } }
//   sfx/street.files/punch/<작업>_<N>.wav  ←  후보를 풀어 둔 WAV(원본 그대로, 다듬기는 구울 때 함)
import { existsSync, readFileSync, writeFileSync, mkdirSync, copyFileSync } from "node:fs";
import path from "node:path";
import { readBank } from "../sfx/schema.js";
import { processClip } from "../sfx/clip.js";
import { decodeWav } from "../render/wav.js";
import { SFX_FORMAT } from "../sfx/player.js";
import { readJob } from "./falsfx.js";

/** 8비트 후보의 출처 메모: 종류·시드·손잡이 */
export const chipNote = (c) => `8비트 ${c.kind} seed ${c.seed}${Object.keys(c.knobs || {}).length ? " " + JSON.stringify(c.knobs) : ""}`;
const bad = (msg) => Object.assign(new Error(msg), { code: "bad_input" });
const NAME = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;

/** 묶음 파일 옆의 파일 폴더: sfx/street.sfx.json → sfx/street.files */
export const filesDirOf = (bankFile) => bankFile.replace(/\.sfx\.json$/, "") + ".files";

export function readBankFile(bankFile, title) {
  if (!existsSync(bankFile)) return { format: SFX_FORMAT, kind: "sfx", title: title || path.basename(bankFile).replace(/\.sfx\.json$/, ""), seed: 1, sounds: {} };
  return JSON.parse(readFileSync(bankFile, "utf8"));
}
export function writeBankFile(bankFile, json) {
  // 소리가 하나도 없는 묶음은 읽기 검사를 통과하지 못하니, 소리가 있을 때만 검사합니다
  if (Object.keys(json.sounds).length) {
    const { errors } = readBank(json);
    if (errors.length) throw bad(`묶음 오류: ${errors.slice(0, 4).join(" / ")}`);
  }
  mkdirSync(path.dirname(bankFile), { recursive: true });
  json.format = Math.max(json.format ?? 1, json.sounds && Object.values(json.sounds).some((s) => s.files || s.vary || s.group || s.gen) ? 3 : 1);
  writeFileSync(bankFile, JSON.stringify(json, null, 2) + "\n");
  return json;
}

/** "작업/번호" 또는 { job, n } → 후보 */
export function candidateOf(ref) {
  const [job, n] = typeof ref === "string" ? [ref.split("/")[0], Number(ref.split("/")[1])] : [ref?.job, Number(ref?.n)];
  const j = readJob(job), c = j.candidates.find((x) => x.n === n);
  if (!c) throw bad(`후보 ${job}/${n}이(가) 없습니다 (있는 번호: ${j.candidates.map((x) => x.n).join(", ")})`);
  return { job: j, cand: c };
}

/**
 * 후보를 묶음에 넣습니다.
 * @param o { bankFile, sound, cand("작업/번호"), trim, fadeIn, fadeOut, lufs, vary, group }
 * @returns { bank, k(넣은 자리), entry }
 */
export function pickCandidate(o) {
  if (!NAME.test(o.sound || "")) throw bad("효과음 이름(sound)은 영문자로 시작하고 영문·숫자·_만 씁니다");
  const { job, cand } = candidateOf(o.cand);
  if (job.sound !== o.sound && !o.anySound) throw bad(`후보 ${job.id}/${cand.n}은(는) "${job.sound}" 소리로 받은 것입니다 (다른 소리에 넣으려면 anySound)`);
  const bank = readBankFile(o.bankFile, o.title);
  const s = (bank.sounds[o.sound] ??= {});
  if (s.files?.length >= 8) throw bad("한 소리에 고른 파일은 8개까지입니다");
  const rel = `${o.sound}/${job.id}_${cand.n}.wav`, dir = filesDirOf(o.bankFile);
  if ((s.files || []).some((f) => f.src === rel)) throw bad(`이미 고른 후보입니다 (${job.id}/${cand.n})`);
  mkdirSync(path.join(dir, o.sound), { recursive: true });
  copyFileSync(path.join(job.dir, cand.wav), path.join(dir, rel));
  const entry = {
    src: rel, ...(o.trim ? { trim: o.trim } : {}), fadeIn: o.fadeIn ?? 0.002, fadeOut: o.fadeOut ?? 0.03, lufs: o.lufs === undefined ? -18 : o.lufs,
    from: { model: job.model, prompt: job.prompt, requestId: cand.requestId ?? "", date: String(job.created).slice(0, 10), job: job.id, n: cand.n, seconds: cand.seconds, ...(job.fake ? { fake: true } : {}), ...(cand.chip ? { note: chipNote(cand.chip) } : {}) },
  };
  (s.files ??= []).push(entry);
  if (o.vary) s.vary = o.vary; else s.vary ??= { pitch: 60, gain: 1.5 };
  if (o.group) s.group = o.group;
  writeBankFile(o.bankFile, bank);
  return { bank, k: s.files.length - 1, entry };
}

/** 고른 파일의 다듬기 설정 바꾸기(또는 빼기: remove) */
export function setClip(bankFile, sound, k, settings = {}) {
  const bank = readBankFile(bankFile), s = bank.sounds[sound];
  if (!s?.files?.[k]) throw bad(`${sound}에 ${k + 1}번째 고른 파일이 없습니다`);
  if (settings.remove) { s.files.splice(k, 1); if (!s.files.length) { delete s.files; if (!s.layers) delete bank.sounds[sound]; } }
  else for (const key of ["trim", "fadeIn", "fadeOut", "lufs"]) if (settings[key] !== undefined) s.files[k][key] = settings[key];
  writeBankFile(bankFile, bank);
  return bank;
}

/** 묶음의 고른 파일 하나를 다듬은 소리로: { L, R, sr, gainDb, lufs, limited } */
export function loadClip(filesDir, entry) {
  const p = path.join(filesDir, entry.src);
  if (!filesDir || !existsSync(p)) throw bad(`고른 효과음 파일이 없습니다: ${entry.src} (묶음 옆 .files 폴더를 같이 옮겨 주세요)`);
  return processClip(decodeWav(readFileSync(p)), entry);
}

/** 사람이 읽는 출처 목록 (게임 크레딧용) */
export function sourcesOf(bank) {
  const out = [];
  for (const [name, s] of Object.entries(bank.sounds)) (s.files || []).forEach((f, k) => out.push({ file: `${name}_${k + 1}`, sound: name, ...f.from }));
  return out;
}
