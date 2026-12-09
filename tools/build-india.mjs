// TuneSmith India 사운드폰트 만들기: banks/india/src/의 CC0 샘플 → banks/india/TuneSmith_India.sf2
// 받기는 tools/get-banks.mjs (tools/packs/india.sources.json). 실행: node tools/build-india.mjs [--inspect]
// - 샘플마다 실제 음높이를 재서(YIN) 건반 위치·미세 조율을 정합니다(원본 SFZ의 위치는 참고만).
// - 셰나이·하모늄처럼 길게 끄는 소리는 반복 구간을 찾아 이음매를 섞어 둡니다. 시타르·타악기는 반복하지 않습니다.
// - 같은 입력이면 같은 파일이 나옵니다(난수 없음).
import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { BasicInstrument, SoundBankLoader } from "spessasynth_core";
import { SR, decode, trim, peak, cap, rootOf, makeLoop, SfWriter } from "../src/node/sfbuild.js";
import { ROOT } from "../src/node/banks.js";
import { ffmpegPath } from "../src/node/make.js";

const SRC = path.join(ROOT, "banks/india/src");
const OUT = path.join(ROOT, "banks/india/TuneSmith_India.sf2");
const INSPECT = process.argv.includes("--inspect");

const ff = ffmpegPath();
if (!ff) { console.error("ffmpeg가 필요합니다 (FFMPEG 환경 변수)"); process.exit(1); }

// ---------------------------------------------------------------- 사운드폰트 짜기 (읽기·음높이·반복 구간은 src/node/sfbuild.js)
const W = new SfWriter("TuneSmith India", {
  copyright: "CC0 1.0. Sitar/Shanai: Dr. Narayan Bhagawan Raikar. Tabla: dio_333 via Sonic Pi. Harmonium: cabled_mess/donyaquick. Finger cymbals, frame drum: Versilian Community Sample Library.",
  comment: "Built by TuneSmith tools/build-india.mjs from CC0 samples (tools/packs/india.sources.json).",
});
const report = [];
const sample = (...a) => W.sample(...a);
const zone = (...a) => W.zone(...a);
const preset = (...a) => W.preset(...a);
const sfzNote = (n) => { const m = /^([a-g])(#?)(-?\d)$/i.exec(n); return "c d ef g a b".indexOf(m[1].toLowerCase()) + (m[2] ? 1 : 0) + (Number(m[3]) + 1) * 12; };
// 원본 SFZ는 같은 영역을 두 무리(trigger=first / legato)로 두 번 적어서, 첫 무리만 씁니다
function sfzRegions(file) {
  const seen = new Set();
  return readFileSync(file, "utf8").split(/\r?\n/).filter((l) => /^<region>/.test(l.trim())).map((l) => {
    const g = (k) => new RegExp(`\\b${k}=(\\S+)`, "i").exec(l)?.[1];
    return { key: sfzNote(g("pitch_keycenter")), lo: sfzNote(g("lokey")), hi: sfzNote(g("hikey")), file: path.basename(g("sample")) };
  }).filter((r) => !seen.has(r.file) && seen.add(r.file));
}
// 1) 선율 악기: SFZ 건반 배치 + 잰 음높이
// shift: 원본 SFZ 건반이 실제 음과 다른 만큼(반음). 셰나이는 실제가 두 옥타브 높음(잰 값으로 확인)
function melodic(name, program, dir, sfz, { loop = false, from = 0.15, gens = {}, shift = 0, maxSec = 0 } = {}) {
  const inst = new BasicInstrument(); inst.name = name;
  const regs = sfzRegions(path.join(SRC, dir, sfz)).map((r) => ({ ...r, key: r.key + shift, lo: r.lo + shift, hi: r.hi + shift }));
  regs.forEach((r, i) => {
    let x = trim(decode(path.join(SRC, dir, r.file)));
    if (maxSec) x = cap(x, maxSec);
    const pk = peak(x); if (pk > 0) x = x.map((v) => (v / pk) * 0.9); // 샘플마다 크기 맞춤(세기는 연주가 정함)
    const root = rootOf(x, r.key, from);
    let lp = null;
    if (loop) { lp = makeLoop(x, 440 * 2 ** ((root.key - root.cents / 100 - 69) / 12)); if (lp) x = lp.data; }
    const s = sample(`${name.slice(0, 8)}${String(i + 1).padStart(2, "0")}`, x, root.key, root.cents, lp);
    const lo = i === 0 ? 0 : r.lo, hi = i === regs.length - 1 ? 127 : r.hi;
    zone(inst, s, lo, hi, { ...gens, ...(lp ? { sampleModes: 1 } : {}) });
    report.push({ inst: name, file: r.file, sfzKey: r.key, measured: root.measured, key: root.key, cents: root.cents, sec: +(x.length / SR).toFixed(2), loop: lp ? [lp.loopStart, lp.loopEnd] : null });
  });
  preset(name, program, inst);
}
// 하모늄: 파일 이름이 음 이름 (a2.mp3, cs4.mp3)
function harmonium(program) {
  const dir = path.join(SRC, "harmonium");
  const files = readdirSync(dir).filter((f) => /^[a-g]s?\d\.mp3$/.test(f));
  const notes = files.map((f) => ({ f, key: sfzNote(f.replace(/^([a-g])s/, "$1#").replace(".mp3", "")) })).sort((a, b) => a.key - b.key);
  const inst = new BasicInstrument(); inst.name = "Harmonium";
  notes.forEach((n, i) => {
    let x = trim(decode(path.join(dir, n.f)));
    const pk = peak(x); if (pk > 0) x = x.map((v) => (v / pk) * 0.9);
    const root = rootOf(x, n.key, 0.2);
    const lp = makeLoop(x, 440 * 2 ** ((root.key - root.cents / 100 - 69) / 12));
    if (lp) x = lp.data;
    const s = sample(`Harm${String(i + 1).padStart(2, "0")}`, x, root.key, root.cents, lp);
    const lo = i === 0 ? 0 : Math.floor((notes[i - 1].key + n.key) / 2) + 1, hi = i === notes.length - 1 ? 127 : Math.floor((n.key + notes[i + 1].key) / 2);
    zone(inst, s, lo, hi, { sampleModes: lp ? 1 : 0, attackVolEnv: -3600, releaseVolEnv: -2400 });
    report.push({ inst: "Harmonium", file: n.f, sfzKey: n.key, measured: root.measured, key: root.key, cents: root.cents, sec: +(x.length / SR).toFixed(2), loop: lp ? [lp.loopStart, lp.loopEnd] : null });
  });
  preset("Harmonium", program, inst);
}
// 2) 타악기 세트: 건반 하나에 소리 하나 (음높이 그대로, 다시 조율하지 않음)
function kit(name, program, map) {
  const inst = new BasicInstrument(); inst.name = name;
  for (const [key, file, gens = {}] of map) {
    let x = trim(decode(path.join(SRC, file)));
    const pk = peak(x); if (pk > 0) x = x.map((v) => (v / pk) * 0.9);
    const s = sample(path.basename(file).replace(/\.\w+$/, "").slice(0, 20), x, key, 0, null);
    zone(inst, s, key, key, { releaseVolEnv: 2400, ...gens }); // 짧게 끊어 적어도 북 울림이 끝까지 남게(놓은 뒤 약 4초에 걸쳐 줄어듦)
    report.push({ inst: name, file, key, sec: +(x.length / SR).toFixed(2) });
  }
  preset(name, program, inst, { drums: true });
}

// ---------------------------------------------------------------- 악기 목록 (건반 배치는 src/core/instruments.js의 INDIA와 같아야 함)
export const TABLA_KEYS = {
  ghe1: 36, ghe2: 37, ghe3: 38, ghe4: 39, ghe5: 40, ghe6: 41, ghe7: 42, ghe8: 43, // 바얀(왼손 큰북) 게
  ke1: 44, ke2: 45, ke3: 46, dhec: 47,                                             // 바얀 막은 소리 케
  na: 48, na_o: 49, na_s: 50, tun1: 51, tun2: 52, tun3: 53,                        // 다얀(오른손) 나·툰
  te1: 54, te2: 55, te_m: 56, te_ne: 57, re: 58, tas1: 59, tas2: 60, tas3: 61,     // 다얀 테·레·타스
  manjira: 62,
};
const tabla = Object.entries(TABLA_KEYS).map(([n, k]) => (n === "manjira" ? [k, "manjira/Fing_Cymb.wav"] : [k, `tabla/tabla_${n}.flac`]));
const DHOLAK_KEYS = { big: 36, big_muted: 37, big_hand: 38, small: 40, small_muted: 41, small_hand: 42, manjira: 62 };
const dholak = [
  [36, "framedrum/HDrumL_Hit_v3_rr1_Sum.wav"], [37, "framedrum/HDrumL_HitMuted_v3_rr1_Sum.wav"], [38, "framedrum/HDrumL_Hand_rr1_Sum.wav"],
  [40, "framedrum/HDrumS_Hit_v3_rr1_Sum.wav"], [41, "framedrum/HDrumS_HitMuted_v3_rr1_Sum.wav"], [42, "framedrum/HDrumS_Hand_v1_rr1_Sum.wav"],
  [62, "manjira/Fing_Cymb.wav"],
];

melodic("Sitar", 104, "sitar", "Sitar.sfz", { from: 0.2, maxSec: 4.5, gens: { releaseVolEnv: 600 } });
melodic("Shehnai", 111, "shanai", "Shanai.sfz", { loop: true, from: 0.3, shift: 24, gens: { attackVolEnv: -2400, releaseVolEnv: -3000 } });
harmonium(20);
kit("Tabla", 0, tabla);
kit("Dholak", 1, dholak);

if (INSPECT) { console.table(report.filter((r) => r.measured !== undefined)); }
mkdirSync(path.dirname(OUT), { recursive: true });
const bytes = W.write();
writeFileSync(OUT, Buffer.from(bytes));
writeFileSync(path.join(ROOT, "banks/india/build-report.json"), JSON.stringify(report, null, 2));
writeFileSync(path.join(ROOT, "banks/india/LICENSE.txt"), `TuneSmith India soundfont\n\nAll source samples are dedicated to the public domain (CC0 1.0), https://creativecommons.org/publicdomain/zero/1.0/\n\n${JSON.parse(readFileSync(path.join(ROOT, "tools/packs/india.sources.json"), "utf8")).sources.map((s) => `- ${s.id}: ${s.credit} (https://github.com/${s.repo}/tree/${s.commit})`).join("\n")}\n`);
// 다시 읽어서 확인
const back = SoundBankLoader.fromArrayBuffer(bytes);
console.log(`만들었습니다: ${path.relative(ROOT, OUT)} (${(bytes.byteLength / 1048576).toFixed(1)}MB, 프리셋 ${back.presets.length}개: ${back.presets.map((p) => `${p.name}${p.isGMGSDrum ? "(드럼)" : ""}`).join(", ")}, 샘플 ${back.samples.length}개)`);
