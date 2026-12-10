// 효과음 레시피(*.sfx.json) 형식 검사. 순수 JS.
// 한 파일 = 소리 묶음: { format, kind: "sfx", title, seed, sounds: { 이름: { gain?, seconds?, layers: [...] } } }
import { SFX_FORMAT, OSC, NOISE, FILTERS, points } from "./player.js";

export const LIMITS = { sounds: 64, layers: 32, points: 64, seconds: [0.02, 10] };
const NAME = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;
const KINDS = ["step", "lin", "exp", "target"];
const num = (v) => typeof v === "number" && Number.isFinite(v);

/** 값(숫자 또는 점 목록) 검사. opt: { min, max, positive(exp 곡선 때문에 0 금지) } */
function checkValue(v, where, errs, opt = {}) {
  const range = (x) => (opt.min === undefined || x >= opt.min) && (opt.max === undefined || x <= opt.max);
  if (num(v)) { if (!range(v)) errs.push(`${where}: ${v}은(는) 범위(${opt.min ?? "-∞"}~${opt.max ?? "∞"}) 밖입니다`); return; }
  if (!Array.isArray(v) || !v.length) { errs.push(`${where}: 숫자 또는 점 목록 [[시각, 값, 종류]]이어야 합니다`); return; }
  if (v.length > LIMITS.points) { errs.push(`${where}: 점이 ${v.length}개입니다 (${LIMITS.points}개까지)`); return; }
  let last = -1;
  for (let i = 0; i < v.length; i++) {
    const p = v[i];
    if (!Array.isArray(p) || !num(p[0]) || !num(p[1])) { errs.push(`${where}[${i}]: [시각, 값, 종류] 모양이 아닙니다`); return; }
    if (p[0] < 0 || p[0] < last) { errs.push(`${where}[${i}]: 시각은 0 이상이고 앞 점보다 뒤여야 합니다`); return; }
    last = p[0];
    if (!range(p[1])) errs.push(`${where}[${i}]: 값 ${p[1]}이(가) 범위(${opt.min ?? "-∞"}~${opt.max ?? "∞"}) 밖입니다`);
    const kind = p[2] ?? "step";
    if (!KINDS.includes(kind)) { errs.push(`${where}[${i}]: 종류 "${kind}"을(를) 모릅니다 (${KINDS.join(", ")})`); continue; }
    if (i === 0) continue;
    if (kind === "exp" && !(p[1] * v[i - 1][1] > 0)) errs.push(`${where}[${i}]: exp 곡선은 앞 값과 이 값이 같은 부호이고 0이 아니어야 합니다 (0 대신 0.0001)`);
    if (kind === "target" && !(num(p[3]) && p[3] > 0)) errs.push(`${where}[${i}]: target은 네 번째 값으로 시정수(초, 0보다 큼)가 필요합니다`);
    if ((kind === "lin" || kind === "exp") && (v[i - 1][2] ?? "step") === "target" && i > 1) errs.push(`${where}[${i}]: target 바로 다음에는 lin·exp를 쓸 수 없습니다 (step을 씁니다)`);
    if ((kind === "lin" || kind === "exp") && p[0] <= v[i - 1][0]) errs.push(`${where}[${i}]: 곡선은 앞 점보다 뒤 시각이어야 합니다`);
  }
}

const LAYER_KEYS = ["src", "at", "dur", "freq", "detune", "gain", "filters", "pan", "note"];
const SOUND_KEYS = ["layers", "gain", "seconds", "note"];
const BANK_KEYS = ["format", "kind", "title", "seed", "sounds", "note"];
const unknown = (obj, keys, where, errs) => { for (const k of Object.keys(obj)) if (!keys.includes(k)) errs.push(`${where}: 모르는 칸 "${k}" (쓸 수 있는 칸: ${keys.join(", ")})`); };

function checkLayer(l, where, errs) {
  if (!l || typeof l !== "object" || Array.isArray(l)) { errs.push(`${where}: 층은 객체여야 합니다`); return; }
  unknown(l, LAYER_KEYS, where, errs);
  const osc = OSC.includes(l.src);
  if (!osc && !NOISE.includes(l.src)) errs.push(`${where}.src: "${l.src}"을(를) 모릅니다 (${[...OSC, ...NOISE].join(", ")})`);
  if (l.at !== undefined && !(num(l.at) && l.at >= 0)) errs.push(`${where}.at: 0 이상의 초여야 합니다`);
  if (!(num(l.dur) && l.dur > 0)) errs.push(`${where}.dur: 0보다 큰 초여야 합니다`);
  if (osc) {
    if (l.freq === undefined) errs.push(`${where}.freq: 오실레이터에는 주파수(Hz)가 필요합니다`);
    else checkValue(l.freq, `${where}.freq`, errs, { min: 1, max: 20000 });
    if (l.detune !== undefined) checkValue(l.detune, `${where}.detune`, errs, { min: -4800, max: 4800 });
  } else if (l.freq !== undefined || l.detune !== undefined) errs.push(`${where}: 노이즈에는 freq·detune을 쓰지 않습니다 (filters로 색을 정합니다)`);
  if (l.gain !== undefined) checkValue(l.gain, `${where}.gain`, errs, { min: 0, max: 8 });
  if (l.pan !== undefined && !(num(l.pan) && l.pan >= -1 && l.pan <= 1)) errs.push(`${where}.pan: -1(왼쪽)~1(오른쪽)이어야 합니다`);
  if (l.filters !== undefined) {
    if (!Array.isArray(l.filters) || l.filters.length > 4) errs.push(`${where}.filters: 필터 목록(4개까지)이어야 합니다`);
    else l.filters.forEach((f, i) => {
      const w = `${where}.filters[${i}]`;
      if (!f || typeof f !== "object") { errs.push(`${w}: 객체여야 합니다`); return; }
      unknown(f, ["type", "freq", "q"], w, errs);
      if (!FILTERS.includes(f.type)) errs.push(`${w}.type: "${f.type}"을(를) 모릅니다 (${FILTERS.join(", ")})`);
      if (f.freq === undefined) errs.push(`${w}.freq: 주파수(Hz)가 필요합니다`); else checkValue(f.freq, `${w}.freq`, errs, { min: 10, max: 20000 });
      if (f.q !== undefined) checkValue(f.q, `${w}.q`, errs, { min: -40, max: 40 });
    });
  }
}

/**
 * @returns { bank(빈 칸 채움), errors: string[] }
 */
export function readBank(json) {
  const errs = [];
  if (!json || typeof json !== "object" || Array.isArray(json)) return { bank: null, errors: ["효과음 레시피는 객체여야 합니다"] };
  unknown(json, BANK_KEYS, "레시피", errs);
  if (json.format !== undefined && json.format !== SFX_FORMAT) errs.push(`format ${json.format}은(는) 읽을 수 없습니다 (지금 형식: ${SFX_FORMAT})`);
  if (json.kind !== undefined && json.kind !== "sfx") errs.push(`kind는 "sfx"여야 합니다`);
  if (json.seed !== undefined && !(Number.isInteger(json.seed) && json.seed >= 0 && json.seed <= 4294967295)) errs.push("seed는 0~4294967295 정수여야 합니다");
  const sounds = json.sounds;
  if (!sounds || typeof sounds !== "object" || Array.isArray(sounds) || !Object.keys(sounds).length) return { bank: null, errors: [...errs, "sounds: 소리가 하나 이상 있어야 합니다 ({ 이름: { layers: [...] } })"] };
  const names = Object.keys(sounds);
  if (names.length > LIMITS.sounds) errs.push(`소리가 ${names.length}개입니다 (${LIMITS.sounds}개까지)`);
  for (const name of names) {
    const s = sounds[name], w = `sounds.${name}`;
    if (!NAME.test(name)) errs.push(`${w}: 소리 이름은 영문자로 시작하고 영문·숫자·_만 씁니다 (32자까지)`);
    if (!s || typeof s !== "object" || Array.isArray(s)) { errs.push(`${w}: 객체여야 합니다`); continue; }
    unknown(s, SOUND_KEYS, w, errs);
    if (s.gain !== undefined && !(num(s.gain) && s.gain > 0 && s.gain <= 8)) errs.push(`${w}.gain: 0보다 크고 8 이하여야 합니다`);
    if (!Array.isArray(s.layers) || !s.layers.length) { errs.push(`${w}.layers: 층이 하나 이상 있어야 합니다`); continue; }
    if (s.layers.length > LIMITS.layers) errs.push(`${w}.layers: 층이 ${s.layers.length}개입니다 (${LIMITS.layers}개까지)`);
    const before = errs.length;
    s.layers.forEach((l, i) => checkLayer(l, `${w}.layers[${i}]`, errs));
    if (errs.length > before) continue;
    const end = Math.max(...s.layers.map((l) => (l.at ?? 0) + l.dur));
    const sec = s.seconds ?? end;
    if (s.seconds !== undefined && !(num(s.seconds) && s.seconds >= end - 1e-9)) errs.push(`${w}.seconds: 층이 끝나는 시각(${+end.toFixed(4)}초)보다 짧을 수 없습니다`);
    if (!(sec >= LIMITS.seconds[0] && sec <= LIMITS.seconds[1])) errs.push(`${w}: 길이 ${+sec.toFixed(4)}초는 범위(${LIMITS.seconds[0]}~${LIMITS.seconds[1]}초) 밖입니다`);
  }
  if (errs.length) return { bank: null, errors: errs };
  return { bank: { format: SFX_FORMAT, kind: "sfx", title: json.title ?? "sfx", seed: json.seed ?? 1, ...(json.note ? { note: json.note } : {}), sounds }, errors: [] };
}

export { points };
