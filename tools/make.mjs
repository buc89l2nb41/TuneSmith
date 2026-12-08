// 곡 설계 → 내보내기: node tools/make.mjs <song.json> [출력폴더] [--stems] [--no-ogg]
import { readFileSync } from "node:fs";
import path from "node:path";
import { makeSong } from "../src/node/make.js";
const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith("--"));
const out = args.filter((a) => !a.startsWith("--"))[1] || path.join("exports", path.basename(file).replace(/\.song\.json$|\.json$/, ""));
const t0 = performance.now();
const rep = makeSong(JSON.parse(readFileSync(file, "utf8")), out, { stems: args.includes("--stems"), ogg: !args.includes("--no-ogg"), onProgress: (f, m) => process.stderr.write(`\r${Math.round(f * 100)}% ${m}          `) });
process.stderr.write("\n");
for (const i of rep.items) console.log(`${i.level === "pass" ? "통과" : i.level === "warn" ? "주의" : "실패"}  ${i.id}: ${i.msg}`);
console.log(JSON.stringify({ ok: rep.ok, summary: rep.summary, measures: rep.measures, sha: rep.wavSha256?.slice(0, 16), out, totalMs: Math.round(performance.now() - t0) }));
