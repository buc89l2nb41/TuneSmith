// 에디터 효과음 화면이 쓰는 일: 묶음 목록·읽기·저장, 후보 목록, 다듬은 소리 미리 듣기, 게임에 넣기. Node 전용.
// 후보 뽑기(돈이 듦)는 server/server.mjs가 사람이 누를 때만 falsfx.generateSfx로 부릅니다.
import { existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync, copyFileSync, cpSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readBank } from "../sfx/schema.js";
import { encodeWav } from "../render/wav.js";
import { measure, checkSound } from "../sfx/measure.js";
import { SFX_DIR, makeSfx, filesDirOf } from "./sfxmake.js";
import { listJobs, spent, GEN_DIR } from "./falsfx.js";
import { loadClip } from "./sfxfiles.js";
import { listGames, findGame } from "./songs.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const EXAMPLES = path.join(ROOT, "examples");
export const SFX_CACHE = path.join(ROOT, ".cache", "sfx");
const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const bad = (msg) => Object.assign(new Error(msg), { code: "bad_input" });

/** 묶음 목록: 내 묶음(sfx/, 고칠 수 있음)과 예시(examples/, 읽기만 → 복사해서 고침) */
export function listBanks() {
  const out = [];
  for (const [dir, readOnly] of [[SFX_DIR, false], [EXAMPLES, true]]) {
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".sfx.json")).sort()) {
      const id = f.replace(/\.sfx\.json$/, "");
      if (readOnly && out.some((b) => b.id === id)) continue;
      let title = id; try { title = JSON.parse(readFileSync(path.join(dir, f), "utf8")).title || id; } catch { /* 깨진 파일은 이름만 */ }
      out.push({ id, title, readOnly, where: readOnly ? "예시" : "내 묶음" });
    }
  }
  return out;
}

export function bankFileOf(id) {
  if (!ID.test(id || "")) throw bad("묶음 이름은 영문·숫자·_·-만 씁니다");
  const mine = path.join(SFX_DIR, `${id}.sfx.json`), ex = path.join(EXAMPLES, `${id}.sfx.json`);
  if (existsSync(mine)) return { file: mine, readOnly: false };
  if (existsSync(ex)) return { file: ex, readOnly: true };
  throw bad(`"${id}" 묶음이 없습니다`);
}

/** 묶음 하나와 소리마다 상태: 합성 / 후보 N / 고름 K */
export function bankState(id) {
  const { file, readOnly } = bankFileOf(id);
  const bank = JSON.parse(readFileSync(file, "utf8"));
  const jobs = listJobs({ bank: id });
  const sounds = Object.entries(bank.sounds).map(([name, s]) => {
    const cands = jobs.filter((j) => j.sound === name).reduce((n, j) => n + j.candidates.filter((c) => !c.discarded).length, 0);
    return { name, group: s.group || "기타", synth: !!s.layers, picked: s.files?.length ?? 0, cands, gen: s.gen ?? null, vary: s.vary ?? null, note: s.note ?? "" };
  });
  // 후보만 받고 아직 묶음에 없는 소리(새 소리)도 목록에 보입니다
  for (const name of [...new Set(jobs.filter((j) => j.candidates.length).map((j) => j.sound))].filter((n) => !bank.sounds[n])) {
    const cands = jobs.filter((j) => j.sound === name).reduce((n, j) => n + j.candidates.filter((c) => !c.discarded).length, 0);
    const last = jobs.find((j) => j.sound === name);
    sounds.push({ name, group: "새 소리", synth: false, picked: 0, cands, gen: { prompt: last.prompt, seconds: last.seconds, model: last.model, count: last.count }, vary: null, note: "", fresh: true });
  }
  const today = new Date().toISOString().slice(0, 10);
  return { id, file, readOnly, bank, sounds, spent: { bank: spent({ bank: id }), today: spent({ since: today }) }, games: listGames().filter((g) => !g.missing).map((g) => ({ key: g.key, name: g.name, dir: g.dir, sfxDir: gameSfxDir(g) })) };
}

/** 묶음 저장(검사를 통과해야 함). 예시는 저장하지 않습니다 */
export function saveBankJson(id, json) {
  const { file, readOnly } = bankFileOf(id);
  if (readOnly) throw bad("예시 묶음은 고치지 않습니다. 먼저 내 묶음으로 복사해 주세요");
  const { errors } = readBank(json);
  if (errors.length) throw bad(`묶음 오류: ${errors.slice(0, 4).join(" / ")}`);
  writeFileSync(file, JSON.stringify(json, null, 2) + "\n");
  return bankState(id);
}

/** 예시(또는 내 묶음)를 새 이름의 내 묶음으로 복사. 고른 파일 폴더도 같이 */
export function copyBank(from, name) {
  if (!ID.test(name || "")) throw bad("새 묶음 이름은 영문·숫자·_·-만 씁니다");
  const src = bankFileOf(from).file, dst = path.join(SFX_DIR, `${name}.sfx.json`);
  if (existsSync(dst)) throw bad(`sfx/${name}.sfx.json이 이미 있습니다`);
  mkdirSync(SFX_DIR, { recursive: true });
  const json = JSON.parse(readFileSync(src, "utf8"));
  json.title = name;
  writeFileSync(dst, JSON.stringify(json, null, 2) + "\n");
  if (existsSync(filesDirOf(src))) cpSync(filesDirOf(src), filesDirOf(dst), { recursive: true });
  return bankState(name);
}

/** 소리 하나의 후보(새 것부터). url은 에디터 서버가 주는 /.gen/sfx/… 주소 */
export function soundCandidates(id, sound) {
  return listJobs({ bank: id, sound }).filter((j) => j.candidates.length || j.status === "failed").map((j) => ({
    job: j.id, model: j.model, prompt: j.prompt, seconds: j.seconds, count: j.count, ...(j.negative ? { negative: j.negative } : {}), ...(j.kind ? { kind: j.kind } : {}), created: j.created, status: j.status, error: j.error ?? null, estimate: j.estimate, fake: !!j.fake,
    candidates: j.candidates.map((c) => ({ ...c, id: `${j.id}/${c.n}`, url: `/.gen/sfx/${j.id}/${c.wav}` })),
  }));
}

/** 고른 파일 하나를 다듬은 소리(WAV)로 .cache/sfx/<묶음>/에 쓰고 주소와 잰 값을 돌려줍니다 */
export function clipPreview(id, sound, k) {
  const { file } = bankFileOf(id);
  const bank = JSON.parse(readFileSync(file, "utf8")), entry = bank.sounds[sound]?.files?.[k];
  if (!entry) throw bad(`${sound}에 ${k + 1}번째 고른 파일이 없습니다`);
  const pcm = loadClip(filesDirOf(file), entry), m = measure(pcm);
  const dir = path.join(SFX_CACHE, id);
  mkdirSync(dir, { recursive: true });
  const name = `${sound}_${k + 1}.wav`;
  writeFileSync(path.join(dir, name), encodeWav(pcm.L, pcm.R, pcm.sr));
  const problems = checkSound(pcm, m).filter((x) => x.level !== "pass").map((x) => x.msg);
  if (pcm.limited) problems.push(`목표 ${entry.lufs} LUFS까지 올리면 피크가 -1 dBFS를 넘어서 ${pcm.lufs} LUFS에서 멈췄습니다`);
  return { url: `/.cache/sfx/${id}/${name}?v=${Date.now()}`, file: name, seconds: m.seconds, peakDb: m.peakDb, lufs: pcm.lufs, gainDb: pcm.gainDb, limited: pcm.limited, problems };
}

/** 게임의 효과음 폴더: 연결할 때 정한 sfx 칸, 없으면 게임 안의 *.sfx.json이 있는 폴더, 그것도 없으면 public/sfx */
export function gameSfxDir(g) {
  if (g.sfx) return path.join(g.dir, ...String(g.sfx).split(/[\\/]+/).filter(Boolean));
  const seen = [];
  const walk = (d, depth) => {
    if (depth > 4 || seen.length) return;
    let list = []; try { list = readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      if (e.isFile() && e.name.endsWith(".sfx.json")) { seen.push(d); return; }
    }
    for (const e of list) if (e.isDirectory() && !/^(node_modules|\.git|dist|build|\.cache|tunesmith)$/.test(e.name)) walk(path.join(d, e.name), depth + 1);
  };
  walk(g.dir, 0);
  return seen[0] ?? path.join(g.dir, "public", "sfx");
}

/**
 * 게임에 넣기: 묶음을 구워(sfx_make와 같음) 게임의 효과음 폴더(또는 dir)에 씁니다. 검사에 실패하면 쓰지 않습니다.
 * @param o { game(연결한 게임 key) 또는 dir, ogg }
 */
export function installBank(id, o = {}) {
  const { file } = bankFileOf(id);
  const json = JSON.parse(readFileSync(file, "utf8"));
  let dir = o.dir;
  if (o.game) { const g = findGame(o.game); if (!g || g.missing) throw bad("연결한 게임을 찾지 못했습니다"); dir = gameSfxDir(g); }
  if (!dir) throw bad("어느 게임(또는 폴더)에 넣을지 정해 주세요");
  // 먼저 임시 폴더에 구워 검사하고, 통과하면 게임 폴더로 옮깁니다(실패한 묶음이 게임에 섞이지 않게)
  const tmp = path.join(SFX_CACHE, `_install_${id}`);
  const rep = makeSfx(json, tmp, { ogg: o.ogg !== false, picture: true, filesDir: filesDirOf(file), name: id });
  if (!rep.ok) {
    const why = [...rep.items, ...Object.values(rep.sounds).flatMap((s) => s.items)].filter((x) => x.level === "error").map((x) => x.msg);
    return { ok: false, dir, why: [...new Set(why)].slice(0, 6), summary: rep.summary };
  }
  // 게임에 필요한 것만: 레시피, 재생 모듈, 출처, 파일 소리(OGG, 없으면 WAV). 합성 소리는 게임이 재생 모듈로 바로 합성합니다
  const fileOuts = Object.entries(rep.sounds).filter(([, s]) => s.kind === "file").map(([k]) => (rep.files.includes(`${k}.ogg`) ? `${k}.ogg` : `${k}.wav`));
  const take = rep.files.filter((f) => f.endsWith(".sfx.json") || f === "tunesmith-sfx.js" || f === "sources.json" || fileOuts.includes(f));
  mkdirSync(dir, { recursive: true });
  for (const f of take) copyFileSync(path.join(tmp, f), path.join(dir, f));
  return { ok: true, dir, files: take, ext: fileOuts.some((f) => f.endsWith(".wav")) ? ".wav" : ".ogg", summary: rep.summary, listen: path.join(tmp, "listen.html") };
}

export { GEN_DIR };
