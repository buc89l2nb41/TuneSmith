// 사운드폰트를 디스크에서 읽어 한 번만 불러 둡니다 (Node 전용).
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SoundBankLoader } from "spessasynth_core";
import { registerPack, unregisterPacks, packBank, PACK_LICENSES } from "../core/instruments.js";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export const BANK_FILES = {
  musescore: { file: "banks/musescore/MuseScore_General.sf2", license: "MIT", note: "MuseScore_General 0.2 (FluidR3Mono 기반). 안전 모드에서 이것만 씁니다." },
  generaluser: { file: "banks/generaluser/GeneralUser-GS.sf2", license: "GeneralUser GS License v2.0", note: "음악 제작에 자유 사용. 제작자가 일부 샘플 출처를 100% 확신하지 못한다고 적었습니다." },
  india: { file: "banks/india/TuneSmith_India.sf2", license: "CC0 1.0", note: "인도 악기. CC0 샘플(시타르·셰나이: Narayan Bhagawan Raikar, 타블라: Sonic Pi/Freesound, 하모늄: Freesound, 만지라·프레임 드럼: VCSL)을 tools/build-india.mjs로 묶음.", get: "node tools/get-banks.mjs --only india" },
};

const cache = {};

// ---------------------------------------------------------------- 받은 소리 묶음 (banks/packs/<id>/pack.json + <id>.sf2)
export const PACKS_DIR = path.join(ROOT, "banks/packs");
let packSig = null, PACKS = [];
/** 설치된 묶음을 다시 읽어 악기 목록에 넣습니다. 바뀐 것이 없으면 바로 돌아갑니다(연주·목록 전에 부릅니다). */
export function refreshPacks() {
  let ids = [];
  try { ids = readdirSync(PACKS_DIR).filter((d) => existsSync(path.join(PACKS_DIR, d, "pack.json"))).sort(); } catch { /* 없음 */ }
  const sig = ids.map((d) => `${d}:${statSync(path.join(PACKS_DIR, d, "pack.json")).mtimeMs}`).join("|");
  if (sig === packSig) return PACKS;
  packSig = sig;
  unregisterPacks();
  for (const k of Object.keys(BANK_FILES)) if (k.startsWith("pack_")) { delete BANK_FILES[k]; delete cache[k]; }
  PACKS = [];
  for (const d of ids) {
    try {
      const p = JSON.parse(readFileSync(path.join(PACKS_DIR, d, "pack.json"), "utf8"));
      const clashes = registerPack(p);
      BANK_FILES[packBank(p.id)] = { file: `banks/packs/${p.id}/${p.id}.sf2`, license: PACK_LICENSES[p.license.code]?.ko || p.license.code, note: `받은 소리 「${p.title}」: ${p.license.credit}`, pack: p.id };
      PACKS.push({ ...p, ...(clashes.length ? { clashes } : {}) });
    } catch (e) { PACKS.push({ id: d, broken: e.message }); }
  }
  return PACKS;
}
export const installedPacks = () => refreshPacks();

export function bankAvailable(name) {
  return existsSync(path.join(ROOT, BANK_FILES[name].file));
}

export function loadBank(name) {
  if (cache[name]) return cache[name];
  const f = path.join(ROOT, BANK_FILES[name].file);
  if (!existsSync(f)) {
    const e = new Error(`사운드폰트 ${name}이 없습니다: ${BANK_FILES[name].file}. ${BANK_FILES[name].get ? `"${BANK_FILES[name].get}"로 받아 주세요.` : 'README의 "사운드폰트 받기"를 따라 주세요.'}`);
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

refreshPacks();
