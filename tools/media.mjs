// README용 소리·그림 만들기: node tools/media.mjs
// 장르별 곡 8개(songs/)와 승리·패배 징글 → media/*.ogg, media/*_overview.png, media/measures.json
import { readFileSync, writeFileSync, copyFileSync, mkdirSync } from "node:fs";
import { makeSong } from "../src/node/make.js";
import { jingle } from "../src/core/sketch.js";
mkdirSync("media", { recursive: true });
const SONGS = ["jazz_waltz", "bossa_tarde", "neon_drive", "harbor_jig", "moon_shrine", "pulse_house", "rain_window", "iron_gate"];
const load = (n) => JSON.parse(readFileSync(`songs/${n}.song.json`, "utf8"));
const jobs = [
  ...SONGS.map((n) => [n, load(n)]),
  ["victory_jingle", jingle(load("bossa_tarde"), "victory")],
  ["defeat_jingle", jingle(load("bossa_tarde"), "defeat")],
];
const rows = [];
for (const [name, song] of jobs) {
  const dir = `outputs/media/${name}`;
  const t0 = performance.now();
  const rep = makeSong(song, dir, { name, ogg: true, stems: false });
  const ms = Math.round(performance.now() - t0);
  copyFileSync(`${dir}/${name}.ogg`, `media/${name}.ogg`);
  copyFileSync(`${dir}/overview.png`, `media/${name}_overview.png`);
  rows.push({ name, ok: rep.ok, summary: `${rep.summary.passed}/${rep.summary.total}`, seconds: rep.measures.seconds, bpm: song.bpm, lufs: rep.measures.lufs, truePeakDb: rep.measures.truePeakDb, renderMs: rep.measures.renderMs, totalMs: ms, seamRatio: rep.measures.seamRatio ?? null, sha: rep.wavSha256.slice(0, 16) });
  console.log(JSON.stringify(rows.at(-1)));
}
writeFileSync("media/measures.json", JSON.stringify({ measuredAt: new Date().toISOString(), pc: "i7-8086K, Windows 10, Node " + process.version, rows }, null, 2));
