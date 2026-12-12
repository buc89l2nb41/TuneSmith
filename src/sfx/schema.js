// 효과음 레시피(*.sfx.json) 형식 검사. 순수 JS.
// 한 파일 = 소리 묶음: { format, kind: "sfx", title, seed, sounds: { 이름: { gain?, seconds?, loop?, params?, bake?, layers: [...] } } }
// 형식 3: 소리에 files(고른 효과음 파일과 다듬기·출처), vary(번갈아 낼 때 음높이·크기 흔들기), group(갈래), gen(후보 뽑기 설정)
import { SFX_FORMAT, OSC, NOISE, FILTERS, LFO_TO, points, isBinding } from "./player.js";

export const LIMITS = { sounds: 64, layers: 32, points: 64, seconds: [0.02, 10], loopSeconds: [0.25, 60], params: 8, bake: 12, files: 8, fileSeconds: 30 };
const NAME = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;
const KINDS = ["step", "lin", "exp", "target"];
const num = (v) => typeof v === "number" && Number.isFinite(v);
const span = (o) => `${o.min ?? "-∞"}~${o.max ?? "∞"}`;

/**
 * 값 검사: 숫자, 점 목록 [[시각, 값, 종류]], 또는 매개변수 식 { base, plus: { 이름: 계수 }, min?, max? }.
 * opt: { min, max, params(선언된 매개변수), curve(점 목록을 쓸 수 있는지) }
 */
function checkValue(v, where, errs, opt = {}) {
  const range = (x) => (opt.min === undefined || x >= opt.min) && (opt.max === undefined || x <= opt.max);
  if (num(v)) { if (!range(v)) errs.push(`${where}: ${v}은(는) 범위(${span(opt)}) 밖입니다`); return; }
  if (isBinding(v)) {
    for (const k of Object.keys(v)) if (!["base", "plus", "min", "max"].includes(k)) errs.push(`${where}: 매개변수 식에 모르는 칸 "${k}" (base, plus, min, max)`);
    if (v.base !== undefined && !num(v.base)) errs.push(`${where}.base: 숫자여야 합니다`);
    if (!v.plus || typeof v.plus !== "object" || !Object.keys(v.plus).length) { errs.push(`${where}.plus: { 매개변수 이름: 계수 }가 필요합니다`); return; }
    let lo = v.base ?? 0, hi = lo;
    for (const [k, c] of Object.entries(v.plus)) {
      const p = opt.params?.[k];
      if (!p) { errs.push(`${where}.plus: 매개변수 "${k}"을(를) 이 소리의 params에 선언하지 않았습니다`); return; }
      if (!num(c)) { errs.push(`${where}.plus.${k}: 계수는 숫자여야 합니다`); return; }
      lo += Math.min(c * p.min, c * p.max); hi += Math.max(c * p.min, c * p.max);
    }
    for (const k of ["min", "max"]) if (v[k] !== undefined && !num(v[k])) errs.push(`${where}.${k}: 숫자여야 합니다`);
    if (num(v.min)) { lo = Math.max(lo, v.min); hi = Math.max(hi, v.min); }
    if (num(v.max)) { lo = Math.min(lo, v.max); hi = Math.min(hi, v.max); }
    if (!range(lo) || !range(hi)) errs.push(`${where}: 매개변수에 따라 ${+lo.toFixed(4)}~${+hi.toFixed(4)}이(가) 되는데 범위(${span(opt)}) 밖입니다 (식에 min·max를 넣어 묶습니다)`);
    return;
  }
  if (opt.curve === false) { errs.push(`${where}: 루프 내내 이어지는 층(dur 없음)에는 숫자나 매개변수 식만 씁니다 (시간에 따라 바꾸려면 lfo나 dur가 있는 층을 씁니다)`); return; }
  if (!Array.isArray(v) || !v.length) { errs.push(`${where}: 숫자, 점 목록 [[시각, 값, 종류]], 매개변수 식 { base, plus } 중 하나여야 합니다`); return; }
  if (v.length > LIMITS.points) { errs.push(`${where}: 점이 ${v.length}개입니다 (${LIMITS.points}개까지)`); return; }
  let last = -1;
  for (let i = 0; i < v.length; i++) {
    const p = v[i];
    if (!Array.isArray(p) || !num(p[0]) || !num(p[1])) { errs.push(`${where}[${i}]: [시각, 값, 종류] 모양이 아닙니다`); return; }
    if (p[0] < 0 || p[0] < last) { errs.push(`${where}[${i}]: 시각은 0 이상이고 앞 점보다 뒤여야 합니다`); return; }
    last = p[0];
    if (!range(p[1])) errs.push(`${where}[${i}]: 값 ${p[1]}이(가) 범위(${span(opt)}) 밖입니다`);
    const kind = p[2] ?? "step";
    if (!KINDS.includes(kind)) { errs.push(`${where}[${i}]: 종류 "${kind}"을(를) 모릅니다 (${KINDS.join(", ")})`); continue; }
    if (i === 0) continue;
    if (kind === "exp" && !(p[1] * v[i - 1][1] > 0)) errs.push(`${where}[${i}]: exp 곡선은 앞 값과 이 값이 같은 부호이고 0이 아니어야 합니다 (0 대신 0.0001)`);
    if (kind === "target" && !(num(p[3]) && p[3] > 0)) errs.push(`${where}[${i}]: target은 네 번째 값으로 시정수(초, 0보다 큼)가 필요합니다`);
    if ((kind === "lin" || kind === "exp") && (v[i - 1][2] ?? "step") === "target" && i > 1) errs.push(`${where}[${i}]: target 바로 다음에는 lin·exp를 쓸 수 없습니다 (step을 씁니다)`);
    if ((kind === "lin" || kind === "exp") && p[0] <= v[i - 1][0]) errs.push(`${where}[${i}]: 곡선은 앞 점보다 뒤 시각이어야 합니다`);
  }
}

const LAYER_KEYS = ["src", "at", "dur", "freq", "detune", "gain", "filters", "pan", "lfo", "note"];
const SOUND_KEYS = ["layers", "gain", "seconds", "loop", "params", "bake", "note", "files", "vary", "group", "gen"];
const FILE_KEYS = ["src", "trim", "fadeIn", "fadeOut", "lufs", "from"];
const FROM_KEYS = ["model", "prompt", "requestId", "date", "job", "n", "seconds", "fake", "note"];
const GEN_KEYS = ["prompt", "seconds", "model", "count", "negative", "loop"];

/** 고른 효과음 파일들(files)·흔들기(vary)·갈래(group)·뽑기 설정(gen) 검사 */
function checkFiles(s, w, errs) {
  if (s.group !== undefined && !(typeof s.group === "string" && s.group.length <= 24)) errs.push(`${w}.group: 24자까지의 글이어야 합니다`);
  if (s.gen !== undefined) {
    if (!s.gen || typeof s.gen !== "object" || Array.isArray(s.gen)) errs.push(`${w}.gen: 객체여야 합니다`);
    else {
      unknown(s.gen, GEN_KEYS, `${w}.gen`, errs);
      if (s.gen.prompt !== undefined && typeof s.gen.prompt !== "string") errs.push(`${w}.gen.prompt: 글이어야 합니다`);
      if (s.gen.seconds !== undefined && !(num(s.gen.seconds) && s.gen.seconds > 0 && s.gen.seconds <= 600)) errs.push(`${w}.gen.seconds: 0보다 크고 600 이하여야 합니다`);
      if (s.gen.count !== undefined && !(Number.isInteger(s.gen.count) && s.gen.count >= 1 && s.gen.count <= 4)) errs.push(`${w}.gen.count: 1~4여야 합니다`);
    }
  }
  if (s.vary !== undefined) {
    if (!s.vary || typeof s.vary !== "object" || Array.isArray(s.vary)) errs.push(`${w}.vary: { pitch(센트), gain(dB) } 객체여야 합니다`);
    else {
      unknown(s.vary, ["pitch", "gain"], `${w}.vary`, errs);
      if (s.vary.pitch !== undefined && !(num(s.vary.pitch) && s.vary.pitch >= 0 && s.vary.pitch <= 1200)) errs.push(`${w}.vary.pitch: 0~1200센트여야 합니다`);
      if (s.vary.gain !== undefined && !(num(s.vary.gain) && s.vary.gain >= 0 && s.vary.gain <= 12)) errs.push(`${w}.vary.gain: 0~12 dB여야 합니다`);
    }
  }
  if (s.files === undefined) return;
  if (!Array.isArray(s.files) || !s.files.length || s.files.length > LIMITS.files) { errs.push(`${w}.files: 고른 파일 목록(1~${LIMITS.files}개)이어야 합니다`); return; }
  if (s.loop === true) errs.push(`${w}: 고른 효과음 파일(files)은 한 번짜리만 됩니다 (loop와 같이 쓰지 않습니다)`);
  s.files.forEach((f, i) => {
    const fw = `${w}.files[${i}]`;
    if (!f || typeof f !== "object" || Array.isArray(f)) { errs.push(`${fw}: 객체여야 합니다`); return; }
    unknown(f, FILE_KEYS, fw, errs);
    if (typeof f.src !== "string" || !/^[A-Za-z0-9_][A-Za-z0-9_./-]{0,160}$/.test(f.src) || f.src.includes("..")) errs.push(`${fw}.src: 묶음 옆 <묶음>.files/ 폴더 안의 상대 경로여야 합니다`);
    if (f.trim !== undefined && !(Array.isArray(f.trim) && f.trim.length === 2 && num(f.trim[0]) && num(f.trim[1]) && f.trim[0] >= 0 && f.trim[1] > f.trim[0] && f.trim[1] <= LIMITS.fileSeconds)) errs.push(`${fw}.trim: [시작초, 끝초] (0 ≤ 시작 < 끝 ≤ ${LIMITS.fileSeconds})여야 합니다`);
    for (const k of ["fadeIn", "fadeOut"]) if (f[k] !== undefined && !(num(f[k]) && f[k] >= 0 && f[k] <= 2)) errs.push(`${fw}.${k}: 0~2초여야 합니다`);
    if (f.lufs !== undefined && f.lufs !== null && !(num(f.lufs) && f.lufs >= -40 && f.lufs <= -6)) errs.push(`${fw}.lufs: -40~-6 LUFS여야 합니다`);
    if (!f.from || typeof f.from !== "object" || Array.isArray(f.from)) errs.push(`${fw}.from: 출처 { model, prompt, requestId, date }가 필요합니다`);
    else {
      unknown(f.from, FROM_KEYS, `${fw}.from`, errs);
      for (const k of ["model", "prompt", "date"]) if (typeof f.from[k] !== "string" || !f.from[k]) errs.push(`${fw}.from.${k}: 출처를 적어야 합니다 (모델, 설명 글, 날짜)`);
      if (typeof f.from.requestId !== "string") errs.push(`${fw}.from.requestId: fal 요청 번호를 적어야 합니다`);
    }
  });
}
const BANK_KEYS = ["format", "kind", "title", "seed", "sounds", "note"];
const unknown = (obj, keys, where, errs) => { for (const k of Object.keys(obj)) if (!keys.includes(k)) errs.push(`${where}: 모르는 칸 "${k}" (쓸 수 있는 칸: ${keys.join(", ")})`); };

function checkLayer(l, where, errs, sound) {
  if (!l || typeof l !== "object" || Array.isArray(l)) { errs.push(`${where}: 층은 객체여야 합니다`); return; }
  unknown(l, LAYER_KEYS, where, errs);
  const osc = OSC.includes(l.src), whole = sound.loop === true && l.dur === undefined;
  const v = { params: sound.params, curve: !whole };
  if (!osc && !NOISE.includes(l.src)) errs.push(`${where}.src: "${l.src}"을(를) 모릅니다 (${[...OSC, ...NOISE].join(", ")})`);
  if (l.at !== undefined && !(num(l.at) && l.at >= 0)) errs.push(`${where}.at: 0 이상의 초여야 합니다`);
  if (whole) { if (l.at !== undefined) errs.push(`${where}: 루프 내내 이어지는 층(dur 없음)에는 at을 쓰지 않습니다`); }
  else if (!(num(l.dur) && l.dur > 0)) errs.push(`${where}.dur: 0보다 큰 초여야 합니다`);
  if (osc) {
    if (l.freq === undefined) errs.push(`${where}.freq: 오실레이터에는 주파수(Hz)가 필요합니다`);
    else checkValue(l.freq, `${where}.freq`, errs, { ...v, min: 1, max: 20000 });
    if (l.detune !== undefined) checkValue(l.detune, `${where}.detune`, errs, { ...v, min: -4800, max: 4800 });
  } else if (l.freq !== undefined || l.detune !== undefined) errs.push(`${where}: 노이즈에는 freq·detune을 쓰지 않습니다 (filters로 색을 정합니다)`);
  if (l.gain !== undefined) checkValue(l.gain, `${where}.gain`, errs, { ...v, min: 0, max: 8 });
  if (l.pan !== undefined && !(num(l.pan) && l.pan >= -1 && l.pan <= 1)) errs.push(`${where}.pan: -1(왼쪽)~1(오른쪽)이어야 합니다`);
  if (l.filters !== undefined) {
    if (!Array.isArray(l.filters) || l.filters.length > 4) errs.push(`${where}.filters: 필터 목록(4개까지)이어야 합니다`);
    else l.filters.forEach((f, i) => {
      const w = `${where}.filters[${i}]`;
      if (!f || typeof f !== "object") { errs.push(`${w}: 객체여야 합니다`); return; }
      unknown(f, ["type", "freq", "q"], w, errs);
      if (!FILTERS.includes(f.type)) errs.push(`${w}.type: "${f.type}"을(를) 모릅니다 (${FILTERS.join(", ")})`);
      if (f.freq === undefined) errs.push(`${w}.freq: 주파수(Hz)가 필요합니다`); else checkValue(f.freq, `${w}.freq`, errs, { ...v, min: 10, max: 20000 });
      if (f.q !== undefined) checkValue(f.q, `${w}.q`, errs, { ...v, min: -40, max: 40 });
    });
  }
  if (l.lfo !== undefined) {
    const w = `${where}.lfo`;
    if (!l.lfo || typeof l.lfo !== "object" || Array.isArray(l.lfo)) { errs.push(`${w}: { to, rate, depth } 객체여야 합니다`); return; }
    unknown(l.lfo, ["to", "rate", "depth"], w, errs);
    if (!LFO_TO.includes(l.lfo.to)) errs.push(`${w}.to: "${l.lfo.to}"을(를) 모릅니다 (${LFO_TO.join(", ")})`);
    else if (l.lfo.to !== "gain" && !osc) errs.push(`${w}.to: 노이즈 층의 lfo는 gain에만 겁니다`);
    if (l.lfo.rate === undefined) errs.push(`${w}.rate: 흔들리는 빠르기(Hz)가 필요합니다`); else checkValue(l.lfo.rate, `${w}.rate`, errs, { params: sound.params, curve: false, min: 0.01, max: 200 });
    if (l.lfo.depth === undefined) errs.push(`${w}.depth: 흔들리는 폭이 필요합니다 (gain이면 이득, freq면 Hz, detune이면 센트)`); else checkValue(l.lfo.depth, `${w}.depth`, errs, { params: sound.params, curve: false, min: 0, max: 4800 });
  }
}

function checkParams(s, w, errs) {
  if (s.params === undefined) return {};
  if (!s.params || typeof s.params !== "object" || Array.isArray(s.params)) { errs.push(`${w}.params: { 이름: { min, max, value } } 객체여야 합니다`); return {}; }
  const out = {};
  if (Object.keys(s.params).length > LIMITS.params) errs.push(`${w}.params: 매개변수가 ${Object.keys(s.params).length}개입니다 (${LIMITS.params}개까지)`);
  for (const [k, p] of Object.entries(s.params)) {
    if (!NAME.test(k)) { errs.push(`${w}.params.${k}: 이름은 영문자로 시작하고 영문·숫자·_만 씁니다`); continue; }
    if (!p || !num(p.min) || !num(p.max) || !num(p.value) || !(p.min <= p.value && p.value <= p.max) || p.min === p.max) { errs.push(`${w}.params.${k}: { min, max, value } 숫자이고 min ≤ value ≤ max, min < max여야 합니다`); continue; }
    unknown(p, ["min", "max", "value", "note"], `${w}.params.${k}`, errs);
    out[k] = p;
  }
  return out;
}

/** 매개변수 값 묶음 { 이름: 값 } 검사 */
export function checkParamValues(given, declared, where, errs) {
  if (!given || typeof given !== "object" || Array.isArray(given)) { errs.push(`${where}: { 매개변수 이름: 값 } 객체여야 합니다`); return; }
  for (const [k, v] of Object.entries(given)) {
    if (!declared[k]) errs.push(`${where}.${k}: 선언하지 않은 매개변수입니다 (있는 것: ${Object.keys(declared).join(", ") || "없음"})`);
    else if (!num(v) || v < declared[k].min || v > declared[k].max) errs.push(`${where}.${k}: ${v}은(는) 범위(${declared[k].min}~${declared[k].max}) 밖입니다`);
  }
}

/**
 * @returns { bank(빈 칸 채움), errors: string[] }
 */
export function readBank(json) {
  const errs = [];
  if (!json || typeof json !== "object" || Array.isArray(json)) return { bank: null, errors: ["효과음 레시피는 객체여야 합니다"] };
  unknown(json, BANK_KEYS, "레시피", errs);
  if (json.format !== undefined && !(Number.isInteger(json.format) && json.format >= 1 && json.format <= SFX_FORMAT)) errs.push(`format ${json.format}은(는) 읽을 수 없습니다 (지금 형식: ${SFX_FORMAT})`);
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
    if (s.loop !== undefined && typeof s.loop !== "boolean") errs.push(`${w}.loop: true 또는 false여야 합니다`);
    const before0 = errs.length;
    checkFiles(s, w, errs);
    if (s.files !== undefined && s.layers === undefined) continue;
    if (errs.length > before0 && s.files !== undefined) continue;
    if (!Array.isArray(s.layers) || !s.layers.length) { errs.push(`${w}.layers: 층이 하나 이상 있어야 합니다 (고른 효과음 파일만 쓰면 files)`); continue; }
    if (s.layers.length > LIMITS.layers) errs.push(`${w}.layers: 층이 ${s.layers.length}개입니다 (${LIMITS.layers}개까지)`);
    const before = errs.length;
    const params = checkParams(s, w, errs);
    if (s.loop === true && !num(s.seconds)) errs.push(`${w}.seconds: 루프 소리에는 루프 길이(초)가 필요합니다`);
    s.layers.forEach((l, i) => checkLayer(l, `${w}.layers[${i}]`, errs, { loop: s.loop === true, params }));
    if (s.bake !== undefined) {
      if (!Array.isArray(s.bake) || !s.bake.length || s.bake.length > LIMITS.bake) errs.push(`${w}.bake: [{ name, params }] 목록(${LIMITS.bake}개까지)이어야 합니다`);
      else {
        const seen = new Set();
        s.bake.forEach((b, i) => {
          if (!b || typeof b.name !== "string" || !/^[A-Za-z0-9_]{1,24}$/.test(b.name) || seen.has(b.name)) errs.push(`${w}.bake[${i}].name: 영문·숫자·_ 이름(24자까지, 겹치지 않게)이 필요합니다`);
          else seen.add(b.name);
          checkParamValues(b?.params ?? {}, params, `${w}.bake[${i}].params`, errs);
        });
      }
    }
    if (errs.length > before) continue;
    if (s.loop === true) {
      const [lo, hi] = LIMITS.loopSeconds;
      if (!(s.seconds >= lo && s.seconds <= hi)) errs.push(`${w}.seconds: 루프 길이 ${s.seconds}초는 범위(${lo}~${hi}초) 밖입니다`);
      s.layers.forEach((l, i) => { if (l.dur !== undefined && ((l.at ?? 0) >= s.seconds || l.dur > s.seconds)) errs.push(`${w}.layers[${i}]: 루프 안에서 나는 층은 루프 길이(${s.seconds}초) 안에서 시작하고 그보다 길지 않아야 합니다`); });
      continue;
    }
    const end = Math.max(...s.layers.map((l) => (l.at ?? 0) + l.dur));
    const sec = s.seconds ?? end;
    if (s.seconds !== undefined && !(num(s.seconds) && s.seconds >= end - 1e-9)) errs.push(`${w}.seconds: 층이 끝나는 시각(${+end.toFixed(4)}초)보다 짧을 수 없습니다`);
    if (!(sec >= LIMITS.seconds[0] && sec <= LIMITS.seconds[1])) errs.push(`${w}: 길이 ${+sec.toFixed(4)}초는 범위(${LIMITS.seconds[0]}~${LIMITS.seconds[1]}초) 밖입니다`);
  }
  if (errs.length) return { bank: null, errors: errs };
  return { bank: { format: SFX_FORMAT, kind: "sfx", title: json.title ?? "sfx", seed: json.seed ?? 1, ...(json.note ? { note: json.note } : {}), sounds }, errors: [] };
}

export { points };
