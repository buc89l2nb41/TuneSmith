// 곡 파일 찾기·저장 (Node 전용). songs/ 는 사람과 에이전트가 고치는 곡, examples/ 는 예시 곡입니다.
import { existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync, statSync } from "node:fs";
import path from "node:path";
import { ROOT } from "./banks.js";

export const SONGS_DIR = path.join(ROOT, "songs");
export const EXAMPLES_DIR = path.join(ROOT, "examples");

export const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

export function songPath(name) {
  if (!NAME_RE.test(name)) throw Object.assign(new Error(`곡 이름 "${name}"은 영문·숫자·_·-만 씁니다`), { code: "bad_input" });
  const mine = path.join(SONGS_DIR, `${name}.song.json`);
  if (existsSync(mine)) return mine;
  const ex = path.join(EXAMPLES_DIR, `${name}.song.json`);
  if (existsSync(ex)) return ex;
  return mine;
}

export function listSongs() {
  const out = [];
  for (const [dir, kind] of [[SONGS_DIR, "mine"], [EXAMPLES_DIR, "example"]]) {
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir)) {
      if (!f.endsWith(".song.json")) continue;
      const name = f.replace(/\.song\.json$/, "");
      if (kind === "example" && out.some((o) => o.name === name)) continue;
      let title = name, mood = "";
      try { const j = JSON.parse(readFileSync(path.join(dir, f), "utf8")); title = j.title || name; mood = j.mood || ""; } catch {}
      out.push({ name, kind, title, mood, modified: statSync(path.join(dir, f)).mtimeMs });
    }
  }
  return out.sort((a, b) => b.modified - a.modified);
}

/** {file} | {name} | {song} 중 하나로 곡 설계를 읽습니다 */
export function resolveSong({ file, name, song }) {
  if (song && typeof song === "object") return { song, source: "inline" };
  if (name) {
    const p = songPath(name);
    if (!existsSync(p)) throw Object.assign(new Error(`곡 "${name}"이 없습니다 (song_list 참고)`), { code: "bad_input" });
    return { song: JSON.parse(readFileSync(p, "utf8")), source: p };
  }
  if (file) {
    const p = path.isAbsolute(file) ? file : path.join(ROOT, file);
    if (!existsSync(p)) throw Object.assign(new Error(`파일이 없습니다: ${file}`), { code: "bad_input" });
    const st = statSync(p);
    const f = st.isDirectory() ? readdirSync(p).find((x) => x.endsWith(".song.json")) : null;
    const target = f ? path.join(p, f) : p;
    return { song: JSON.parse(readFileSync(target, "utf8")), source: target };
  }
  throw Object.assign(new Error("file, name, song 중 하나가 필요합니다"), { code: "bad_input" });
}

export function saveSong(name, song) {
  if (!NAME_RE.test(name)) throw Object.assign(new Error(`곡 이름 "${name}"은 영문·숫자·_·-만 씁니다`), { code: "bad_input" });
  mkdirSync(SONGS_DIR, { recursive: true });
  const p = path.join(SONGS_DIR, `${name}.song.json`);
  writeFileSync(p, JSON.stringify(song, null, 2) + "\n");
  return p;
}
