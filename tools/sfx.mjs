// 효과음 굽기 CLI: node tools/sfx.mjs <레시피.sfx.json 또는 이름> [출력폴더] [--no-ogg] [--web] [--only=a,b] [--params=speed=8,throttle=0.5]
//   --web: 구운 뒤 머리 없는 Chrome에서 웹 합성과 비교(sfx_check {web: true}와 같음)
import path from "node:path";
import { resolveBank, makeSfx, checkSfxDir, sfxBrief, filesDirOf } from "../src/node/sfxmake.js";

const args = process.argv.slice(2), flags = args.filter((a) => a.startsWith("--")), rest = args.filter((a) => !a.startsWith("--"));
if (!rest[0]) { console.error("쓰는 법: node tools/sfx.mjs <레시피.sfx.json 또는 이름> [출력폴더] [--no-ogg] [--web] [--only=a,b]"); process.exit(2); }
const ref = rest[0].endsWith(".json") ? { file: path.resolve(rest[0]) } : { name: rest[0] };
const { json, source } = resolveBank(ref);
const out = path.resolve(rest[1] || `exports/sfx/${json.title || "sfx"}`);
const only = flags.find((f) => f.startsWith("--only="))?.slice(7).split(",");
const pf = flags.find((f) => f.startsWith("--params="))?.slice(9);
const params = pf ? Object.fromEntries(pf.split(",").map((kv) => { const [k, v] = kv.split("="); return [k, Number(v)]; })) : undefined;
const rep = makeSfx(json, out, { ogg: !flags.includes("--no-ogg"), only, params, filesDir: source ? filesDirOf(source) : undefined });
console.log(JSON.stringify(sfxBrief(rep), null, 1));
if (flags.includes("--web") && rep.ok) {
  const chk = await checkSfxDir(out, { web: true });
  for (const [n, s] of Object.entries(chk.sounds)) console.log(`웹 비교 ${n}: ${JSON.stringify(s.web)} ${s.ok ? "통과" : "실패"}`);
  if (!chk.ok) process.exitCode = 1;
}
console.log(`${rep.ok ? "검사 통과" : "검사 실패"}: ${out}`);
if (!rep.ok) process.exitCode = 1;
