// 사운드폰트를 디스크에서 읽어 한 번만 불러 둡니다 (Node 전용).
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SoundBankLoader } from "spessasynth_core";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export const BANK_FILES = {
  musescore: { file: "banks/musescore/MuseScore_General.sf2", license: "MIT", note: "MuseScore_General 0.2 (FluidR3Mono 기반). 안전 모드에서 이것만 씁니다." },
  generaluser: { file: "banks/generaluser/GeneralUser-GS.sf2", license: "GeneralUser GS License v2.0", note: "음악 제작에 자유 사용. 제작자가 일부 샘플 출처를 100% 확신하지 못한다고 적었습니다." },
};

const cache = {};

export function bankAvailable(name) {
  return existsSync(path.join(ROOT, BANK_FILES[name].file));
}

export function loadBank(name) {
  if (cache[name]) return cache[name];
  const f = path.join(ROOT, BANK_FILES[name].file);
  if (!existsSync(f)) {
    const e = new Error(`사운드폰트 ${name}이 없습니다: ${BANK_FILES[name].file}. README의 "사운드폰트 받기"를 따라 주세요.`);
    e.code = "missing_program";
    throw e;
  }
  const b = readFileSync(f);
  cache[name] = SoundBankLoader.fromArrayBuffer(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  return cache[name];
}

export function banksFor(score) {
  const out = {};
  for (const t of score.tracks) if (!out[t.bank]) out[t.bank] = loadBank(t.bank);
  return out;
}

/** 프리셋 이름 찾기 (화면·목록용) */
export function presetName(bankName, program, drums) {
  const bank = loadBank(bankName);
  const p = bank.presets.find((x) => x.program === program && (drums ? x.isAnyDrums || x.bankMSB === 128 : !x.isAnyDrums && x.bankMSB === 0 && x.bankLSB === 0));
  return p ? p.name : null;
}
