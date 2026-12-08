// 분위기 초안·변주·징글을 모두 만들어 검사 요약만 찍습니다: node tools/try-moods.mjs [출력폴더]
import { sketchSong, variant, jingle, MOOD_NAMES } from "../src/core/sketch.js";
import { makeSong } from "../src/node/make.js";
import path from "node:path";
const out = process.argv[2] || "outputs/try";
const songs = [];
for (const m of Object.keys(MOOD_NAMES)) songs.push(sketchSong({ mood: m, seed: 3 }));
const base = songs[0];
for (const k of ["battle", "menu", "calm", "intense"]) songs.push(variant(base, k));
songs.push(jingle(base, "victory"), jingle(base, "defeat"));
for (const s of songs) {
  const name = s.title.replace(/[^A-Za-z0-9가-힣]+/g, "_");
  const rep = makeSong(s, path.join(out, name), { ogg: false, name: "song" });
  const bad = rep.items.filter((i) => i.level !== "pass").map((i) => `${i.level}:${i.id}(${i.msg.slice(0, 60)})`);
  console.log(`${rep.ok ? "OK " : "BAD"} ${s.title.padEnd(28)} ${s.key.padEnd(10)} ${s.bpm}bpm render=${rep.measures?.renderMs}ms ${bad.join(" | ")}`);
}
