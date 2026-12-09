// 악기 목록: 이름 → General MIDI 프로그램, 연주 음역, 한국어 이름, 갈래.
// 음역은 실제 악기의 실용 음역(MIDI 번호, C4 = 60)입니다. 검사기가 이 음역으로 판정합니다.
// GM 128개는 두 사운드폰트에 다 있습니다. 변형 음색(뱅크 1 이상)과 드럼 세트는 presets.js(사운드폰트에서 읽은 목록)로 만들고,
// 한쪽 사운드폰트에만 있으면 banks에 그쪽만 적습니다.
import { VARIANT_PRESETS, KIT_PRESETS } from "./presets.js";

const I = (program, lo, hi, ko, family, extra = {}) => ({ program, range: [lo, hi], ko, family, ...extra });

export const INSTRUMENTS = {
  // 건반
  piano: I(0, 21, 108, "그랜드 피아노", "keys"),
  bright_piano: I(1, 21, 108, "밝은 피아노", "keys"),
  epiano: I(4, 28, 103, "일렉트릭 피아노", "keys"),
  fm_epiano: I(5, 28, 103, "FM 일렉트릭 피아노", "keys"),
  clavinet: I(7, 29, 88, "클라비넷", "keys"),
  harpsichord: I(6, 29, 89, "하프시코드", "keys"),
  celesta: I(8, 60, 108, "첼레스타", "keys"),
  organ: I(19, 24, 96, "파이프 오르간", "keys"),
  drawbar_organ: I(16, 24, 96, "드로바 오르간", "keys"),
  rock_organ: I(18, 24, 96, "록 오르간", "keys"),
  accordion: I(21, 41, 89, "아코디언", "keys"),
  // 말렛·벨
  glockenspiel: I(9, 79, 108, "글로켄슈필", "mallet"),
  music_box: I(10, 60, 103, "오르골", "mallet"),
  vibraphone: I(11, 53, 89, "비브라폰", "mallet"),
  marimba: I(12, 45, 96, "마림바", "mallet"),
  xylophone: I(13, 65, 108, "실로폰", "mallet"),
  tubular_bells: I(14, 60, 77, "튜블러 벨", "mallet"),
  kalimba: I(108, 55, 91, "칼림바", "mallet"),
  steel_drums: I(114, 52, 88, "스틸 드럼", "mallet"),
  // 기타·현을 뜯는 악기
  nylon_guitar: I(24, 40, 83, "나일론 기타", "guitar"),
  steel_guitar: I(25, 40, 83, "어쿠스틱 기타", "guitar"),
  jazz_guitar: I(26, 40, 86, "재즈 기타", "guitar"),
  clean_guitar: I(27, 40, 86, "클린 일렉 기타", "guitar"),
  muted_guitar: I(28, 40, 76, "뮤트 기타", "guitar"),
  overdrive_guitar: I(29, 40, 86, "오버드라이브 기타", "guitar"),
  distortion_guitar: I(30, 40, 86, "디스토션 기타", "guitar"),
  harp: I(46, 24, 103, "하프", "guitar"),
  banjo: I(105, 48, 84, "밴조", "guitar"),
  koto: I(107, 48, 91, "고토", "guitar"),
  sitar: I(104, 48, 84, "시타르", "guitar"),
  // 베이스
  acoustic_bass: I(32, 28, 60, "콘트라베이스(재즈)", "bass"),
  finger_bass: I(33, 28, 67, "핑거 베이스", "bass"),
  pick_bass: I(34, 28, 67, "피크 베이스", "bass"),
  slap_bass: I(36, 28, 67, "슬랩 베이스", "bass"),
  fretless_bass: I(35, 28, 67, "프렛리스 베이스", "bass"),
  synth_bass: I(38, 24, 67, "신스 베이스", "bass"),
  synth_bass2: I(39, 24, 67, "신스 베이스 2", "bass"),
  // 현악
  violin: I(40, 55, 100, "바이올린", "strings"),
  viola: I(41, 48, 88, "비올라", "strings"),
  cello: I(42, 36, 76, "첼로", "strings"),
  contrabass: I(43, 28, 60, "콘트라베이스", "strings"),
  tremolo_strings: I(44, 36, 96, "트레몰로 현악", "strings"),
  pizzicato: I(45, 36, 91, "피치카토 현악", "strings"),
  strings: I(48, 28, 96, "현악 합주", "strings"),
  slow_strings: I(49, 28, 96, "느린 현악 합주", "strings"),
  synth_strings: I(50, 28, 96, "신스 현악", "strings"),
  fiddle: I(110, 55, 96, "피들", "strings"),
  // 목소리
  choir: I(52, 48, 81, "합창(아)", "voice"),
  voice_oohs: I(53, 48, 79, "허밍(우)", "voice"),
  // 금관
  trumpet: I(56, 54, 82, "트럼펫", "brass"),
  trombone: I(57, 40, 72, "트롬본", "brass"),
  tuba: I(58, 28, 58, "튜바", "brass"),
  french_horn: I(60, 34, 77, "호른", "brass"),
  brass: I(61, 40, 84, "금관 합주", "brass"),
  synth_brass: I(62, 36, 96, "신스 브라스", "brass"),
  // 목관
  soprano_sax: I(64, 56, 87, "소프라노 색소폰", "reed"),
  alto_sax: I(65, 49, 81, "알토 색소폰", "reed"),
  tenor_sax: I(66, 44, 76, "테너 색소폰", "reed"),
  oboe: I(68, 58, 91, "오보에", "reed"),
  english_horn: I(69, 52, 81, "잉글리시 호른", "reed"),
  bassoon: I(70, 34, 75, "바순", "reed"),
  clarinet: I(71, 50, 94, "클라리넷", "reed"),
  piccolo: I(72, 74, 108, "피콜로", "pipe"),
  flute: I(73, 60, 96, "플루트", "pipe"),
  recorder: I(74, 60, 96, "리코더", "pipe"),
  pan_flute: I(75, 60, 96, "팬플루트", "pipe"),
  ocarina: I(79, 60, 91, "오카리나", "pipe"),
  harmonica: I(22, 60, 96, "하모니카", "reed"),
  bagpipe: I(109, 55, 81, "백파이프", "reed"),
  // 신스
  square_lead: I(80, 36, 96, "사각파 리드", "synth"),
  saw_lead: I(81, 36, 96, "톱니파 리드", "synth"),
  warm_pad: I(89, 36, 96, "따뜻한 패드", "synth"),
  poly_pad: I(90, 36, 96, "폴리신스 패드", "synth"),
  choir_pad: I(91, 36, 96, "합창 패드", "synth"),
  // 타악
  timpani: I(47, 40, 57, "팀파니", "perc"),
  orchestra_hit: I(55, 36, 84, "오케스트라 히트", "perc"),
  // 나머지 GM 악기 (2026-12-08 추가)
  electric_grand: I(2, 21, 108, "일렉트릭 그랜드 피아노", "keys"),
  honky_tonk: I(3, 21, 108, "홍키통크 피아노", "keys"),
  dulcimer: I(15, 48, 91, "덜시머", "mallet"),
  perc_organ: I(17, 24, 96, "퍼커시브 오르간", "keys"),
  reed_organ: I(20, 36, 96, "리드 오르간", "keys"),
  bandoneon: I(23, 40, 89, "반도네온", "keys"),
  guitar_harmonics: I(31, 52, 88, "기타 하모닉스", "guitar"),
  slap_bass2: I(37, 28, 67, "슬랩 베이스 2", "bass"),
  synth_strings2: I(51, 28, 96, "신스 현악 2", "strings"),
  synth_voice: I(54, 48, 84, "신스 보이스", "voice"),
  muted_trumpet: I(59, 54, 82, "약음 트럼펫", "brass"),
  synth_brass2: I(63, 36, 96, "신스 브라스 2", "brass"),
  bari_sax: I(67, 36, 69, "바리톤 색소폰", "reed"),
  blown_bottle: I(76, 60, 96, "병 불기", "pipe"),
  shakuhachi: I(77, 55, 88, "샤쿠하치", "pipe"),
  whistle: I(78, 60, 96, "휘파람", "pipe"),
  calliope_lead: I(82, 36, 96, "칼리오페 리드", "synth"),
  chiff_lead: I(83, 36, 96, "치프 리드", "synth"),
  charang: I(84, 36, 96, "차랑 리드(기타풍)", "synth"),
  voice_lead: I(85, 36, 96, "보이스 리드", "synth"),
  fifths_lead: I(86, 36, 96, "5도 리드", "synth"),
  bass_lead: I(87, 24, 84, "베이스+리드", "synth"),
  fantasia_pad: I(88, 36, 96, "판타지아 패드", "synth"),
  bowed_pad: I(92, 36, 96, "보우 패드", "synth"),
  metal_pad: I(93, 36, 96, "메탈 패드", "synth"),
  halo_pad: I(94, 36, 96, "헤일로 패드", "synth"),
  sweep_pad: I(95, 36, 96, "스윕 패드", "synth"),
  rain_fx: I(96, 36, 96, "빗방울 신스", "synth"),
  soundtrack_fx: I(97, 36, 96, "사운드트랙 신스", "synth"),
  crystal_fx: I(98, 36, 96, "크리스털", "synth"),
  atmosphere_fx: I(99, 36, 96, "애트모스피어", "synth"),
  brightness_fx: I(100, 36, 96, "브라이트니스", "synth"),
  goblin_fx: I(101, 36, 96, "고블린", "synth"),
  echoes_fx: I(102, 36, 96, "에코 드롭", "synth"),
  scifi_fx: I(103, 36, 96, "SF 신스", "synth"),
  shamisen: I(106, 48, 84, "샤미센", "guitar"),
  shanai: I(111, 60, 91, "셰나이", "reed"),
  tinkle_bell: I(112, 72, 108, "팅클 벨", "mallet"),
  agogo: I(113, 60, 84, "아고고", "perc"),
  woodblock: I(115, 60, 84, "우드블록", "perc"),
  taiko: I(116, 36, 60, "타이코", "perc"),
  melodic_tom: I(117, 40, 72, "멜로딕 톰", "perc"),
  synth_drum: I(118, 36, 72, "신스 드럼", "perc"),
  reverse_cymbal: I(119, 48, 84, "리버스 심벌", "perc"),
  // 효과음 (음 높이를 바꿔 칠 수 있는 소리라 음역을 넓게 둡니다)
  fret_noise: I(120, 24, 108, "기타 줄 소리", "sfx"),
  breath_noise: I(121, 24, 108, "숨소리", "sfx"),
  seashore: I(122, 24, 108, "파도 소리", "sfx"),
  bird: I(123, 24, 108, "새소리", "sfx"),
  telephone: I(124, 24, 108, "전화벨", "sfx"),
  helicopter: I(125, 24, 108, "헬리콥터", "sfx"),
  applause: I(126, 24, 108, "박수", "sfx"),
  gunshot: I(127, 24, 108, "총소리", "sfx"),
};

const BOTH = ["musescore", "generaluser"];
// 소리 나는 건반이 좁은 변형 (2026-12-08 측정: 이 밖에서는 소리가 나지 않음)
const RANGE_FIX = { temple_blocks: [58, 62] };
const slug = (s) => s.toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
const BASE = {}; // 프로그램 → 기본 악기 이름
for (const [name, v] of Object.entries(INSTRUMENTS)) if (BASE[v.program] === undefined) BASE[v.program] = name;

// 변형 음색: 이름이 두 사운드폰트에서 같으면 하나로, 다르면 사운드폰트마다 따로
for (const [program, msb, ms, gu] of VARIANT_PRESETS) {
  const base = INSTRUMENTS[BASE[program]];
  const add = (label, banks) => {
    let key = slug(label);
    if (INSTRUMENTS[key]) key = `${key}_${banks.length === 1 ? (banks[0] === "musescore" ? "ms" : "gu") : msb}`;
    if (INSTRUMENTS[key]) key = `${key}_${msb}`;
    INSTRUMENTS[key] = { program, bankMSB: msb, range: RANGE_FIX[key] || base.range, ko: label, family: base.family, variantOf: BASE[program], banks };
  };
  if (ms && gu && ms === gu) add(ms, BOTH);
  else { if (ms) add(ms, ["musescore"]); if (gu) add(gu, ["generaluser"]); }
}

// 드럼 세트: 사운드폰트 드럼 뱅크의 프로그램 번호. 예전 이름(standard, room …)은 그대로 둡니다.
const KIT_NAMES = { 0: "standard", 8: "room", 16: "power", 24: "electronic", 25: "tr808", 32: "jazz", 40: "brush", 48: "orchestra" };
export const KITS = {};
for (const [program, ms, gu] of KIT_PRESETS) {
  // 행진 타악 세트(MuseScore 56~59·95·96)는 GM 드럼 자리(킥 36, 스네어 38 …)가 아니라 따로 정한 자리에 소리가 있습니다.
  const add = (key, ko, banks) => { KITS[key] = { program, ko, banks, ...(banks.length === 1 && banks[0] === "musescore" && program >= 56 ? { nonGM: true } : {}) }; };
  if (KIT_NAMES[program] && ms && gu) add(KIT_NAMES[program], ms, BOTH);
  else if (ms && gu && program < 8) add(`standard_${program}`, ms, BOTH);
  else if (ms && gu) add(slug(ms), ms, BOTH);
  else {
    if (ms) add(KITS[slug(ms)] ? `${slug(ms)}_ms` : slug(ms), ms, ["musescore"]);
    if (gu) add(KITS[slug(gu)] ? `${slug(gu)}_gu` : slug(gu), gu, ["generaluser"]);
  }
}

// TuneSmith India (원본 모두 CC0, tools/build-india.mjs가 만듦): 인도 연주자가 녹음한 시타르·셰나이, 하모늄, 타블라·돌락.
// 라이선스가 CC0이라 안전 모드에서도 씁니다. 사운드폰트가 없으면 연주할 때 "받기" 안내가 나옵니다.
const IN = ["india"];
const INDIA_PACK = { id: "india", title: "인도 악기", license: "CC0-1.0", credit: "Narayan Bhagawan Raikar (시타르·셰나이), dio_333 via Sonic Pi (타블라), cabled_mess (하모늄), Versilian Community Sample Library (만지라·프레임 드럼)", source: "tools/packs/india.sources.json" };
Object.assign(INSTRUMENTS, {
  sitar_india: { program: 104, range: [36, 84], ko: "시타르 (인도 연주자 녹음)", family: "guitar", variantOf: "sitar", banks: IN, pack: INDIA_PACK },
  shehnai: { program: 111, range: [48, 86], ko: "셰나이 (인도 연주자 녹음)", family: "reed", variantOf: "shanai", banks: IN, pack: INDIA_PACK },
  harmonium: { program: 20, range: [36, 77], ko: "하모늄", family: "keys", variantOf: "reed_organ", banks: IN, pack: INDIA_PACK },
});
// 타블라 세트 건반 (build-india.mjs의 TABLA_KEYS와 같음). 다(dha) = 게 + 나, 딘(dhin) = 게 + 툰처럼 두 건반을 같이 칩니다.
export const TABLA_KEYS = {
  ghe1: 36, ghe2: 37, ghe3: 38, ghe4: 39, ghe5: 40, ghe6: 41, ghe7: 42, ghe8: 43,
  ke1: 44, ke2: 45, ke3: 46, dhec: 47,
  na: 48, na_o: 49, na_s: 50, tun1: 51, tun2: 52, tun3: 53,
  te1: 54, te2: 55, te_m: 56, te_ne: 57, re: 58, tas1: 59, tas2: 60, tas3: 61,
  manjira: 62,
};
export const DHOLAK_KEYS = { dholak_big: 36, dholak_big_muted: 37, dholak_big_hand: 38, dholak_small: 40, dholak_small_muted: 41, dholak_small_hand: 42, manjira: 62 };
const keysKo = (m, ko) => Object.fromEntries(Object.entries(m).map(([k, v]) => [v, ko[k] || k]));
KITS.tabla = { program: 0, ko: "타블라 (인도 녹음)", banks: IN, nonGM: true, pack: INDIA_PACK, keys: keysKo(TABLA_KEYS, {
  ghe1: "게 (바얀)", ghe2: "게 2", ghe3: "게 3", ghe4: "게 4", ghe5: "게 5", ghe6: "게 6", ghe7: "게 7", ghe8: "게 8", ke1: "케 (막음)", ke2: "케 2", ke3: "케 3", dhec: "데크",
  na: "나 (다얀)", na_o: "나 열림", na_s: "나 짧게", tun1: "툰", tun2: "툰 2", tun3: "툰 3", te1: "테", te2: "테 2", te_m: "테 (막음)", te_ne: "테네", re: "레", tas1: "타스", tas2: "타스 2", tas3: "타스 3", manjira: "만지라" }) };
KITS.dholak = { program: 1, ko: "돌락풍 손북 (프레임 드럼)", banks: IN, nonGM: true, pack: INDIA_PACK, keys: keysKo(DHOLAK_KEYS, {
  dholak_big: "큰 북", dholak_big_muted: "큰 북 막음", dholak_big_hand: "큰 북 손", dholak_small: "작은 북", dholak_small_muted: "작은 북 막음", dholak_small_hand: "작은 북 손", manjira: "만지라" }) };

// GM 드럼 음 번호 (타블라·돌락 이름도 함께: 패턴에서 이름으로 씀)
export const DRUM = {
  ...Object.fromEntries(Object.entries(TABLA_KEYS).map(([k, v]) => [k.replace(/^(ghe|ke|tun|tas)1$/, "$1").replace(/^te1$/, "te"), v])),
  ...DHOLAK_KEYS,
  kick: 36, kick2: 35, rim: 37, snare: 38, clap: 39, snare2: 40,
  floor_tom: 41, hihat: 42, low_tom: 45, pedal_hat: 44, open_hat: 46, mid_tom: 47, high_tom: 50,
  crash: 49, ride: 51, ride_bell: 53, tambourine: 54, splash: 55, cowbell: 56, crash2: 57,
  shaker: 70, triangle: 81, open_triangle: 81, conga_hi: 62, conga_lo: 64, bongo_hi: 60, bongo_lo: 61, sticks: 31,
};

export function instrument(name) {
  if (name === "drums") return { program: 0, range: [27, 87], ko: "드럼", family: "drums", drums: true };
  return INSTRUMENTS[name] || null;
}

const BANK_KO = { musescore: "MuseScore", generaluser: "GeneralUser GS", india: "TuneSmith India" };

// ---------------------------------------------------------------- 받은 소리 묶음 (banks/packs/<id>/pack.json, src/node/banks.js가 읽어 등록)
// 라이선스: 받을 수 있는 것은 CC0·퍼블릭 도메인·CC BY(출처 표시)만. 곡의 cc0Only가 켜져 있으면 CC BY 소리는 곡 설계 오류입니다.
export const PACK_LICENSES = {
  "CC0-1.0": { ko: "CC0 (조건 없음)", free: true, url: "https://creativecommons.org/publicdomain/zero/1.0/" },
  PD: { ko: "퍼블릭 도메인 (조건 없음)", free: true, url: "" },
  "CC-BY-4.0": { ko: "CC BY 4.0 (출처 표시 필요)", free: false, url: "https://creativecommons.org/licenses/by/4.0/" },
  "CC-BY-3.0": { ko: "CC BY 3.0 (출처 표시 필요)", free: false, url: "https://creativecommons.org/licenses/by/3.0/" },
};
export const packBank = (id) => `pack_${id}`;
/** 묶음의 악기·드럼 세트를 목록에 넣습니다. 이름이 이미 있으면 넣지 않고 그 이름을 돌려줍니다. */
export function registerPack(pack) {
  const bank = packBank(pack.id), info = { id: pack.id, title: pack.title, license: pack.license.code, credit: pack.license.credit, source: pack.source };
  const clashes = [];
  for (const it of pack.instruments || []) {
    if (it.kind === "kit") {
      if (KITS[it.name] && KITS[it.name].pack?.id !== pack.id) { clashes.push(it.name); continue; }
      KITS[it.name] = { program: it.program, ko: it.ko, banks: [bank], nonGM: true, keys: it.keys || {}, pack: info };
    } else {
      if (INSTRUMENTS[it.name] && INSTRUMENTS[it.name].pack?.id !== pack.id) { clashes.push(it.name); continue; }
      INSTRUMENTS[it.name] = { program: it.program, range: it.range, ko: it.ko, family: it.family || "other", banks: [bank], pack: info };
    }
  }
  return clashes;
}
/** 받은 묶음(india 말고)을 모두 목록에서 뺍니다 (다시 읽기 전) */
export function unregisterPacks() {
  for (const m of [INSTRUMENTS, KITS]) for (const [k, v] of Object.entries(m)) if (v.pack && v.pack.id !== "india") delete m[k];
}
/** 곡에서 쓰는 소리 묶음과 출처 (내보내기의 CREDITS.txt, 보고서용) */
export function usedPacks(song) {
  const out = new Map();
  for (const t of song.tracks || []) {
    if (t.mute) continue;
    const item = t.role === "drums" ? KITS[t.kit] : INSTRUMENTS[t.instrument];
    if (item?.pack) out.set(item.pack.id, item.pack);
  }
  return [...out.values()];
}
/**
 * 트랙이 쓸 사운드폰트. 곡의 banks로 정하고(safe = MuseScore, all = GeneralUser GS),
 * 악기(또는 드럼 세트)가 그쪽에 없으면 있는 쪽으로 바꿉니다.
 * @returns { bank, error? }  error는 곡 설계 오류 문구
 */
export function resolveBank(track, song) {
  const pref = song.banks === "all" ? "generaluser" : "musescore";
  const item = track.role === "drums" ? KITS[track.kit] : INSTRUMENTS[track.instrument];
  if (song.cc0Only && item?.pack && !PACK_LICENSES[item.pack.license]?.free) {
    const label = track.role === "drums" ? `드럼 세트 "${track.kit}"` : `악기 "${track.instrument}"`;
    return { bank: item.banks[0], error: `${track.id}: ${label}은 ${PACK_LICENSES[item.pack.license]?.ko || item.pack.license} 소리입니다. 곡이 "받은 소리는 CC0·퍼블릭 도메인만"(cc0Only)이라 쓸 수 없습니다` };
  }
  const banks = item?.banks || BOTH;
  if (banks.includes(pref)) return { bank: pref };
  const label = track.role === "drums" ? `드럼 세트 "${track.kit}"` : `악기 "${track.instrument}"`;
  if (banks[0] === "generaluser" && song.banks !== "all") return { bank: pref, error: `${track.id}: ${label}은 GeneralUser GS에만 있습니다. 곡의 사운드폰트(banks)를 "all"로 바꿔야 씁니다` };
  return { bank: banks[0] };
}

export function catalog() {
  const items = Object.entries(INSTRUMENTS).map(([name, v]) => ({ name, ...v, banks: v.banks || BOTH }));
  items.push({ name: "drums", ko: "드럼 세트", family: "drums", kits: Object.keys(KITS) });
  return items;
}

/** 드럼 세트 목록 (화면·MCP용) */
export function kitList() {
  return Object.entries(KITS).map(([name, v]) => ({ name, ko: v.ko, program: v.program, banks: v.banks, ...(v.nonGM ? { nonGM: true } : {}), ...(v.keys ? { keys: v.keys } : {}), ...(v.pack ? { pack: v.pack } : {}) }));
}
