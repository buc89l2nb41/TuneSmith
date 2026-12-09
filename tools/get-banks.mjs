// 사운드폰트 받기 (없을 때만). node tools/get-banks.mjs [--only musescore]
// MuseScore_General (MIT, 약 206MB): MuseScore 공식 배포처(OSUOSL)
// GeneralUser GS (GeneralUser GS License v2.0, 약 31MB): 제작자의 GitHub 저장소
// TuneSmith India (원본 모두 CC0, 약 29MB): tools/packs/india.sources.json의 저장소·커밋에서 샘플을 받아
//   tools/build-india.mjs가 banks/india/TuneSmith_India.sf2로 묶습니다. 받은 파일은 git 해시로 확인합니다.
import { existsSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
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

// ---------------------------------------------------------------- TuneSmith India (CC0 샘플을 받아 사운드폰트로 묶기)
if (!only || only === "india") {
  const src = JSON.parse(readFileSync(path.join(ROOT, "tools/packs/india.sources.json"), "utf8"));
  const gitSha = (buf) => createHash("sha1").update(`blob ${buf.length}\0`).update(buf).digest("hex");
  let bad = 0;
  for (const s of src.sources) {
    const dir = path.join(ROOT, "banks/india/src", s.id);
    mkdirSync(dir, { recursive: true });
    for (const f of s.files) {
      const dest = path.join(dir, path.basename(f.path));
      if (existsSync(dest) && gitSha(readFileSync(dest)) === f.sha1) continue;
      const url = `https://raw.githubusercontent.com/${s.repo}/${s.commit}/${f.path.split("/").map(encodeURIComponent).join("/")}`;
      process.stderr.write(`받는 중: ${s.id}/${path.basename(f.path)}
`);
      const r = await fetch(url);
      const buf = r.ok ? Buffer.from(await r.arrayBuffer()) : null;
      if (!buf || gitSha(buf) !== f.sha1) { process.stderr.write(`실패(${r.status}, 해시 다름): ${url}
`); bad++; continue; }
      writeFileSync(dest, buf);
    }
  }
  if (bad) { process.exitCode = 1; process.stderr.write(`India: ${bad}개를 받지 못해 사운드폰트를 만들지 않았습니다
`); }
  else if (!existsSync(path.join(ROOT, "banks/india/TuneSmith_India.sf2")) || process.argv.includes("--rebuild")) {
    const r = spawnSync(process.execPath, [path.join(ROOT, "tools/build-india.mjs")], { stdio: "inherit" });
    if (r.status !== 0) process.exitCode = 1;
  }
}
