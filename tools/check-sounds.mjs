// 모든 악기·드럼 세트를 쓸 수 있는 사운드폰트마다 잠깐 연주해 봅니다.
// 소리가 나는지(무음 아님), 변형 음색이 기본 음색과 실제로 다른 소리인지(뱅크 고르기가 먹혔는지) 확인합니다.
// node tools/check-sounds.mjs [--json 결과.json]
import { writeFileSync } from "node:fs";
import { arrange } from "../src/core/arrange.js";
import { INSTRUMENTS, KITS } from "../src/core/instruments.js";
import { renderScore } from "../src/render/render.js";
import { banksFor } from "../src/node/banks.js";
import { sha } from "../src/node/make.js";

const BANKS = ["musescore", "generaluser"];
const base = (extra) => ({ title: "check", seed: 1, key: "C major", bpm: 120, meter: 4, loop: false, tail: 0.5, humanize: 0, reverb: 0, banks: "all", sections: { A: { bars: extra.bars || 1, chords: "C" } }, form: ["A"], ...extra, bars: undefined });

function play(track, bars = 1) {
  const score = arrange(base({ tracks: [track], bars }));
  if (score.errors.length) return { error: score.errors.join("; ") };
  const pcm = renderScore(score, banksFor(score));
  let sum = 0;
  for (let i = 0; i < pcm.L.length; i++) sum += pcm.L[i] * pcm.L[i] + pcm.R[i] * pcm.R[i];
  const rms = Math.sqrt(sum / (2 * pcm.L.length));
  return { rmsDb: rms > 0 ? 20 * Math.log10(rms) : -Infinity, hash: sha(Buffer.from(pcm.L.buffer)).slice(0, 16) };
}

const melodic = (name, bank) => {
  const [lo, hi] = INSTRUMENTS[name].range;
  const mid = Math.round((lo + hi) / 2);
  const p = (d) => Math.max(lo, Math.min(hi, mid + d));
  return { id: "t", instrument: name, role: "melody", bank, volume: 1, notes: { A: [[0, 1, p(0), 100], [1, 1, p(4), 100], [2, 2, p(7), 100]] } };
};

const rows = [];
const baseHash = {};
const t0 = performance.now();
// 기본 GM 악기 먼저 (변형과 비교할 기준)
const order = Object.keys(INSTRUMENTS).sort((a, b) => (INSTRUMENTS[a].bankMSB ? 1 : 0) - (INSTRUMENTS[b].bankMSB ? 1 : 0));
for (const name of order) {
  const inst = INSTRUMENTS[name];
  for (const bank of inst.banks || BANKS) {
    const r = play(melodic(name, bank));
    const row = { kind: "instrument", name, bank, program: inst.program, bankMSB: inst.bankMSB || 0, ...r };
    if (!inst.bankMSB) baseHash[`${bank}/${name}`] = r.hash;
    else {
      const b = { ...melodic(inst.variantOf, bank) };
      const key = `${bank}/${inst.variantOf}`;
      // 같은 음으로 기본 음색을 연주해 비교 (음역이 같으므로 같은 음)
      if (!baseHash[`cmp/${key}`]) baseHash[`cmp/${key}`] = play(b).hash;
      row.sameAsBase = r.hash === baseHash[`cmp/${key}`];
    }
    rows.push(row);
  }
}
for (const [name, kit] of Object.entries(KITS)) {
  for (const bank of kit.banks) {
    // 반음씩 27~99를 모두 쳐 봅니다 (행진 타악 세트는 GM 드럼 자리가 아니라서)
    const notes = Array.from({ length: 73 }, (_, i) => [i * 0.25, 0.25, 27 + i, 100]);
    const r = play({ id: "d", instrument: "drums", role: "drums", kit: name, bank, volume: 1, notes: { A: notes } }, 5);
    rows.push({ kind: "kit", name, bank, program: kit.program, ...r });
  }
}
// 드럼 세트: standard와 같은 소리인지 (없는 세트를 고르면 standard로 돌아가는지)
for (const r of rows.filter((x) => x.kind === "kit")) {
  const std = rows.find((x) => x.kind === "kit" && x.name === "standard" && x.bank === r.bank);
  if (r.name !== "standard") r.sameAsBase = r.hash === std.hash;
}

const bad = rows.filter((r) => r.error || !(r.rmsDb > -60) || r.sameAsBase);
for (const r of bad) console.log(`문제  ${r.kind} ${r.name} [${r.bank}] ${r.error || (r.sameAsBase ? "기본 음색과 같은 소리" : `소리 없음 (${r.rmsDb.toFixed(1)} dB)`)}`);
const n = (k) => rows.filter((r) => r.kind === k).length;
console.log(`악기 연주 ${n("instrument")}번, 드럼 세트 연주 ${n("kit")}번, 문제 ${bad.length}개, ${Math.round(performance.now() - t0)}ms`);
const i = process.argv.indexOf("--json");
if (i > 0) writeFileSync(process.argv[i + 1], JSON.stringify(rows, null, 1));
process.exitCode = bad.length ? 1 : 0;
