// 두 사운드폰트에 든 변형 음색·드럼 세트 목록을 읽어 src/core/presets.js로 씁니다.
// 사운드폰트를 바꾸거나 새로 받았을 때만 다시 돌립니다: node tools/scan-banks.mjs
import { writeFileSync } from "node:fs";
import path from "node:path";
import { loadBank, ROOT } from "../src/node/banks.js";

const BANKS = ["musescore", "generaluser"];
// MuseScore의 파트별 현악(Violins/Violas/Celli/Basses, 프로그램 44·45·48·49, 뱅크 20 이상)은
// 현악 합주와 같은 샘플이라 같은 음에서 소리가 똑같습니다(2026-12-08, tools/check-sounds.mjs로 확인). 목록에서 뺍니다.
// MuseScore의 "… Expr." 음색(뱅크 17·18)은 같은 샘플을 숨(CC2)으로 크기만 바꾸는 판이라, 같은 세기로 치면 원래 음색과 똑같습니다(같은 날 확인). 이것도 뺍니다.
const SAME_AS_ENSEMBLE = (b, p) => b === "musescore" && (([44, 45, 48, 49].includes(p.program) && p.bankMSB >= 20) || / Expr.$/.test(p.name.trim()));
const variants = new Map(); // "program/msb" → { musescore?: name, generaluser?: name }
const kits = new Map(); // program → { musescore?: name, generaluser?: name }
for (const b of BANKS) {
  for (const p of loadBank(b).presets) {
    if (p.isGMGSDrum) {
      if (!kits.has(p.program)) kits.set(p.program, {});
      kits.get(p.program)[b] = p.name.trim();
      continue;
    }
    if (p.bankMSB === 0 || p.bankMSB >= 120 || p.bankLSB !== 0 || SAME_AS_ENSEMBLE(b, p)) continue; // 기본 GM 128개는 instruments.js에, XG 드럼 사본(120)은 뺌
    const k = `${p.program}/${p.bankMSB}`;
    if (!variants.has(k)) variants.set(k, {});
    variants.get(k)[b] = p.name.trim();
  }
}
const byKey = (a, b) => { const [p1, m1] = a[0].split("/").map(Number), [p2, m2] = b[0].split("/").map(Number); return p1 - p2 || m1 - m2; };
const vRows = [...variants.entries()].sort(byKey).map(([k, v]) => [...k.split("/").map(Number), v.musescore ?? null, v.generaluser ?? null]);
const kRows = [...kits.entries()].sort((a, b) => a[0] - b[0]).map(([p, v]) => [p, v.musescore ?? null, v.generaluser ?? null]);
const fmt = (rows) => rows.map((r) => "  " + JSON.stringify(r)).join(",\n");
const out = `// 자동 생성: node tools/scan-banks.mjs (손으로 고치지 않습니다)
// 사운드폰트 안의 변형 음색과 드럼 세트. [프로그램, 뱅크(MSB), MuseScore 이름, GeneralUser 이름] — 없으면 null.

export const VARIANT_PRESETS = [
${fmt(vRows)},
];

// 드럼 세트: [프로그램, MuseScore 이름, GeneralUser 이름]
export const KIT_PRESETS = [
${fmt(kRows)},
];
`;
writeFileSync(path.join(ROOT, "src/core/presets.js"), out);
console.log(`변형 음색 ${vRows.length}개, 드럼 세트 ${kRows.length}개 → src/core/presets.js`);
