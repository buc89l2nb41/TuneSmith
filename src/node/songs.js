// 곡 파일 찾기·저장 (Node 전용).
//   songs/      사람과 에이전트가 고치는 곡
//   examples/   예시 곡
//   게임 폴더    games.json에 연결한 게임마다 <게임>/tunesmith/<이름>.song.json (곡 설계가 게임 저장소에 같이 들어감)
// 곡 이름은 이 모두를 통틀어 하나뿐입니다. 이름으로 찾을 때 songs/ → 게임 → examples/ 순서로 봅니다.
import { existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync, statSync, renameSync, rmSync } from "node:fs";
import path from "node:path";
import { ROOT } from "./banks.js";

export const SONGS_DIR = path.join(ROOT, "songs");
export const EXAMPLES_DIR = path.join(ROOT, "examples");
export const EXPORTS_DIR = path.join(ROOT, "exports");
export const GAMES_FILE = process.env.TUNESMITH_GAMES || path.join(ROOT, "games.json");

export const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const bad = (msg) => Object.assign(new Error(msg), { code: "bad_input" });
const checkName = (name) => { if (!NAME_RE.test(name || "")) throw bad(`곡 이름 "${name}"은 영문·숫자·_·-만 씁니다`); };

// ---------------------------------------------------------------- 게임 폴더
/** 엔진을 보고 음악을 내보낼 폴더(게임 폴더 기준)를 고릅니다 */
export function guessGame(dir) {
  const has = (f) => existsSync(path.join(dir, f));
  let files = [];
  try { files = readdirSync(dir); } catch {}
  if (has("Assets") && has("ProjectSettings")) return { engine: "Unity", music: "Assets/Audio/Music" };
  if (has("project.godot")) return { engine: "Godot", music: "audio/music" };
  if (files.some((f) => f.endsWith(".uproject"))) return { engine: "Unreal", music: "Content/Audio/Music" };
  return { engine: null, music: "audio/music" };
}
function readGames() {
  try { const j = JSON.parse(readFileSync(GAMES_FILE, "utf8")); return Array.isArray(j.games) ? j.games : []; } catch { return []; }
}
function writeGames(games) { writeFileSync(GAMES_FILE, JSON.stringify({ games }, null, 2) + "\n"); }
export function listGames() {
  return readGames().map((g) => ({ ...g, missing: !existsSync(g.dir) }));
}
export function findGame(key) { return listGames().find((g) => g.key === key) ?? null; }
export const gameSongsDir = (g) => path.join(g.dir, "tunesmith");
export const gameMusicDir = (g) => path.join(g.dir, ...String(g.music).split(/[\\/]+/).filter(Boolean));
function cleanMusic(music) {
  const m = String(music ?? "").trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (!m || m.split("/").some((p) => p === ".." || p === ".") || path.isAbsolute(m) || /^[A-Za-z]:/.test(m)) throw bad("음악 폴더는 게임 폴더 안의 경로로 적어 주세요 (예: Assets/Audio/Music)");
  return m;
}

/** 게임 폴더를 연결합니다. 같은 폴더면 이름·음악 폴더만 고칩니다. 파일은 tunesmith/ 폴더 하나만 만듭니다 */
export function connectGame(dir, { name, music } = {}) {
  const d = path.resolve(String(dir ?? "").trim().replace(/^"(.*)"$/, "$1"));
  if (!String(dir ?? "").trim() || !existsSync(d) || !statSync(d).isDirectory()) throw bad(`폴더가 없습니다: ${dir}`);
  if (d === ROOT || d.startsWith(ROOT + path.sep)) throw bad("TuneSmith 폴더 안은 게임 폴더로 연결할 수 없습니다");
  const games = readGames();
  const same = games.find((g) => path.resolve(g.dir).toLowerCase() === d.toLowerCase());
  const g = same ?? { key: "", name: "", dir: d, music: "" };
  g.name = String(name ?? "").trim() || g.name || path.basename(d);
  g.music = cleanMusic(music || g.music || guessGame(d).music);
  if (!same) {
    const base = path.basename(d).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "game";
    let key = base, i = 2;
    while (games.some((x) => x.key === key)) key = `${base}_${i++}`;
    g.key = key;
    games.push(g);
  }
  mkdirSync(gameSongsDir(g), { recursive: true });
  writeGames(games);
  return { ...g, missing: false };
}
/** 연결만 끊습니다. 게임 폴더의 파일은 그대로 둡니다 */
export function disconnectGame(key) {
  const games = readGames();
  if (!games.some((g) => g.key === key)) throw bad(`연결된 게임이 아닙니다: ${key}`);
  writeGames(games.filter((g) => g.key !== key));
}

// ---------------------------------------------------------------- 곡 찾기
/** 이름 → { file, kind: "mine" | "game" | "example", game? } (없으면 null) */
export function songHome(name) {
  checkName(name);
  const mine = path.join(SONGS_DIR, `${name}.song.json`);
  if (existsSync(mine)) return { file: mine, kind: "mine" };
  for (const g of listGames()) {
    if (g.missing) continue;
    const f = path.join(gameSongsDir(g), `${name}.song.json`);
    if (existsSync(f)) return { file: f, kind: "game", game: g };
  }
  const ex = path.join(EXAMPLES_DIR, `${name}.song.json`);
  if (existsSync(ex)) return { file: ex, kind: "example" };
  return null;
}
export function songPath(name) { return songHome(name)?.file ?? path.join(SONGS_DIR, `${name}.song.json`); }

export function listSongs() {
  const out = [];
  const add = (dir, kind, game) => {
    if (!existsSync(dir)) return;
    for (const f of readdirSync(dir)) {
      if (!f.endsWith(".song.json")) continue;
      const name = f.replace(/\.song\.json$/, "");
      if (!NAME_RE.test(name) || out.some((o) => o.name === name)) continue; // 같은 이름은 먼저 찾는 쪽만 (songHome과 같은 순서)
      let title = name, mood = "";
      try { const j = JSON.parse(readFileSync(path.join(dir, f), "utf8")); title = j.title || name; mood = j.mood || ""; } catch {}
      out.push({ name, kind, title, mood, modified: statSync(path.join(dir, f)).mtimeMs, ...(game ? { game: game.key, gameName: game.name } : {}) });
    }
  };
  add(SONGS_DIR, "mine");
  for (const g of listGames()) if (!g.missing) add(gameSongsDir(g), "game", g);
  add(EXAMPLES_DIR, "example");
  return out.sort((a, b) => b.modified - a.modified);
}

/** {file} | {name} | {song} 중 하나로 곡 설계를 읽습니다 */
export function resolveSong({ file, name, song }) {
  if (song && typeof song === "object") return { song, source: "inline" };
  if (name) {
    const h = songHome(name);
    if (!h) throw bad(`곡 "${name}"이 없습니다 (song_list 참고)`);
    return { song: JSON.parse(readFileSync(h.file, "utf8")), source: h.file };
  }
  if (file) {
    const p = path.isAbsolute(file) ? file : path.join(ROOT, file);
    if (!existsSync(p)) throw bad(`파일이 없습니다: ${file}`);
    const st = statSync(p);
    const f = st.isDirectory() ? readdirSync(p).find((x) => x.endsWith(".song.json")) : null;
    const target = f ? path.join(p, f) : p;
    return { song: JSON.parse(readFileSync(target, "utf8")), source: target };
  }
  throw bad("file, name, song 중 하나가 필요합니다");
}

/**
 * 곡을 저장합니다. 이미 있는 곡은 있던 곳(songs/ 또는 게임 폴더)에, 새 곡은 game을 주면 그 게임 폴더에, 아니면 songs/에.
 * 예시 곡 이름으로는 저장하지 않고 songs/에 같은 이름으로 씁니다(예시는 그대로 남음).
 */
export function saveSong(name, song, { game } = {}) {
  checkName(name);
  const h = songHome(name);
  let file;
  if (h && h.kind !== "example") file = h.file;
  else if (game) {
    const g = findGame(game);
    if (!g || g.missing) throw bad(`연결된 게임이 아닙니다: ${game}`);
    mkdirSync(gameSongsDir(g), { recursive: true });
    file = path.join(gameSongsDir(g), `${name}.song.json`);
  } else { mkdirSync(SONGS_DIR, { recursive: true }); file = path.join(SONGS_DIR, `${name}.song.json`); }
  writeFileSync(file, JSON.stringify(song, null, 2) + "\n");
  return file;
}

/** 곡 파일을 게임 폴더로(game) 또는 songs/로(null) 옮깁니다 */
export function moveSong(name, game) {
  const h = songHome(name);
  if (!h) throw bad(`곡 "${name}"이 없습니다`);
  if (h.kind === "example") throw bad("예시 곡은 먼저 내 곡으로 저장한 뒤 옮길 수 있습니다");
  let dir = SONGS_DIR;
  if (game) {
    const g = findGame(game);
    if (!g || g.missing) throw bad(`연결된 게임이 아닙니다: ${game}`);
    dir = gameSongsDir(g);
  }
  const to = path.join(dir, `${name}.song.json`);
  if (path.resolve(to) === path.resolve(h.file)) return to;
  if (existsSync(to)) throw bad(`옮길 곳에 같은 이름의 곡이 이미 있습니다: ${to}`);
  mkdirSync(dir, { recursive: true });
  renameSync(h.file, to);
  return to;
}

// ---------------------------------------------------------------- 내보낼 곳
/**
 * 내보낼 폴더를 정합니다.
 *   게임에 속한 곡 → <게임>/<음악 폴더>/<이름>/
 *   to(사람이 고른 폴더) → <to>/tunesmith/<이름>/
 *   둘 다 아니면 → TuneSmith/exports/<이름>/
 * 폴더가 이미 있는데 TuneSmith가 만든 것(report.json)이 아니면 덮어쓰지 않고 멈춥니다.
 * @returns { dir, where: "game" | "folder" | "exports", game? }
 */
export function exportPlace(name, { to } = {}) {
  checkName(name);
  const h = songHome(name);
  let out;
  if (h?.kind === "game") out = { dir: path.join(gameMusicDir(h.game), name), where: "game", game: h.game };
  else if (String(to ?? "").trim()) {
    const base = path.resolve(String(to).trim().replace(/^"(.*)"$/, "$1"));
    if (!existsSync(base) || !statSync(base).isDirectory()) throw bad(`저장 위치 폴더가 없습니다: ${to}`);
    out = { dir: path.join(base, "tunesmith", name), where: "folder" };
  } else out = { dir: path.join(EXPORTS_DIR, name), where: "exports" };
  if (existsSync(out.dir) && readdirSync(out.dir).length && !existsSync(path.join(out.dir, "report.json")))
    throw bad(`${out.dir} 에 TuneSmith가 만들지 않은 파일이 있어 덮어쓰지 않았습니다. 다른 곳을 골라 주세요`);
  return out;
}
/** 지난번 내보내기에서 쓴 파일(report.json의 files)을 지웁니다. 없어진 트랙의 스템이 남지 않게 */
export function clearLastExport(dir) {
  let files = [];
  try { files = JSON.parse(readFileSync(path.join(dir, "report.json"), "utf8")).files ?? []; } catch { return; }
  const root = path.resolve(dir) + path.sep;
  for (const f of files) {
    const p = path.resolve(dir, String(f));
    if (p.startsWith(root)) rmSync(p, { force: true });
  }
}
