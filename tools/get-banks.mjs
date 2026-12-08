// 사운드폰트 받기 (없을 때만). node tools/get-banks.mjs [--only musescore]
// MuseScore_General (MIT, 약 206MB): MuseScore 공식 배포처(OSUOSL)
// GeneralUser GS (GeneralUser GS License v2.0, 약 31MB): 제작자의 GitHub 저장소
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { ROOT } from "../src/node/banks.js";

const SETS = {
  musescore: {
    dir: "banks/musescore",
    base: "https://ftp.osuosl.org/pub/musescore/soundfont/MuseScore_General/",
    files: ["MuseScore_General.sf2", "MuseScore_General_License.md", "MuseScore_General_Readme.md", "MuseScore_General_Sample_Sources.csv", "VERSION"],
  },
  generaluser: {
    dir: "banks/generaluser",
    base: "https://raw.githubusercontent.com/mrbumpy409/GeneralUser-GS/main/",
    files: ["GeneralUser-GS.sf2", "documentation/LICENSE.txt", "README.md"],
  },
};

const only = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1] : null;
for (const [name, s] of Object.entries(SETS)) {
  if (only && only !== name) continue;
  mkdirSync(path.join(ROOT, s.dir), { recursive: true });
  for (const f of s.files) {
    const dest = path.join(ROOT, s.dir, path.basename(f));
    if (existsSync(dest)) continue;
    process.stderr.write(`받는 중: ${s.base}${f}\n`);
    const r = await fetch(s.base + f);
    if (!r.ok) { process.stderr.write(`실패 ${r.status}: ${f}\n`); process.exitCode = 1; continue; }
    writeFileSync(dest, Buffer.from(await r.arrayBuffer()));
  }
}
