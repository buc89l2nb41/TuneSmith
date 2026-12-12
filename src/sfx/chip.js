// 8비트 기본 뽑기: 돈 없이 이 PC에서 효과음 레시피(층 목록)를 만듭니다. 순수 JS, 같은 종류·시드면 늘 같은 레시피.
// 파일 없이 발진기(사각파·삼각파·톱니파)와 노이즈를 미끄러지는 음높이와 짧은 엔벨로프로 냅니다.
// 결과는 효과음 묶음의 소리 { note, layers }이고, 게임에서는 재생 모듈이 그 자리에서 만듭니다.
import { mulberry32 } from "./player.js";

/** 종류: 이름 → { label(화면), words(설명 글·소리 이름에서 찾는 말) } */
export const CHIP_KINDS = {
  coin: { label: "동전·아이템 먹기", words: ["coin", "pickup", "item", "collect", "gem", "money", "동전", "코인", "아이템", "줍", "먹기", "보석"] },
  jump: { label: "점프", words: ["jump", "hop", "bounce", "점프", "뛰", "통통"] },
  powerup: { label: "파워업·레벨업", words: ["power", "level", "upgrade", "grow", "파워", "레벨", "강화", "커지"] },
  laser: { label: "레이저·발사", words: ["laser", "shoot", "shot", "fire", "zap", "gun", "레이저", "발사", "총", "쏘"] },
  hit: { label: "때림·부딪힘", words: ["hit", "punch", "kick", "impact", "bump", "thud", "때", "타격", "펀치", "부딪", "맞"] },
  hurt: { label: "아픔·피해", words: ["hurt", "damage", "ouch", "pain", "아야", "아픔", "피해", "다침"] },
  explosion: { label: "폭발", words: ["explo", "boom", "blast", "crash", "bomb", "폭발", "펑", "쾅", "터지"] },
  blip: { label: "선택·클릭", words: ["blip", "click", "select", "menu", "ui", "tick", "button", "선택", "클릭", "메뉴", "버튼", "딸깍"] },
  win: { label: "성공·클리어", words: ["win", "clear", "success", "victory", "start", "cheer", "성공", "클리어", "승리", "시작", "축하"] },
  lose: { label: "실패·게임 오버", words: ["lose", "fail", "game over", "gameover", "death", "die", "실패", "게임 오버", "게임오버", "죽"] },
};
export const CHIP_MODEL = "tunesmith/chip";

/** 손잡이: 뼈대(종류·시드) 위에서 바꾸는 값. 기본값이면 손대지 않은 소리와 같습니다 */
export const CHIP_KNOBS = {
  length: { min: 0.5, max: 2, value: 1, label: "길이", note: "배율" },
  pitch: { min: -12, max: 12, value: 0, label: "음높이", note: "반음" },
  bright: { min: -1, max: 1, value: 0, label: "밝기", note: "둥글게 −1 … +1 날카롭게" },
  slide: { min: 0, max: 2, value: 1, label: "미끄러짐", note: "0 = 음이 안 움직임, 2 = 두 배로" },
  wave: { values: ["auto", "square", "triangle", "sawtooth"], value: "auto", label: "파형", note: "auto = 시드가 고른 대로" },
};
/** 손잡이 값 정리: 모르는 칸·범위 밖은 오류 */
export function knobsOf(k = {}) {
  const out = {};
  for (const [name, v] of Object.entries(k ?? {})) {
    const d = CHIP_KNOBS[name];
    if (!d) throw new Error(`8비트 손잡이 "${name}"을(를) 모릅니다 (${Object.keys(CHIP_KNOBS).join(", ")})`);
    if (d.values) { if (!d.values.includes(v)) throw new Error(`${name}은(는) ${d.values.join(", ")} 중 하나입니다`); }
    else if (!(typeof v === "number" && Number.isFinite(v) && v >= d.min && v <= d.max)) throw new Error(`${name}은(는) ${d.min}~${d.max}입니다`);
    if (v !== d.value) out[name] = v;
  }
  return out;
}
const OSC_WAVES = ["square", "triangle", "sawtooth"];
const LOUD_OF = (src) => LOUD[src];
/** 손잡이를 층 목록에 입힙니다 (길이는 만들 때 이미 반영) */
function tune(layers, k) {
  const ratio = 2 ** ((k.pitch ?? 0) / 12), slide = k.slide ?? 1, b = k.bright ?? 0;
  const hzc = (f) => Math.max(20, Math.min(18000, r1(f)));
  for (const l of layers) {
    if (l.freq !== undefined) {
      if (Array.isArray(l.freq)) {
        const f0 = l.freq[0][1];
        l.freq = l.freq.map((p, i) => { const f = i === 0 ? f0 : f0 * (p[1] / f0) ** slide; const q = [p[0], hzc(f * ratio)]; if (p[2]) q.push(p[2]); return q; });
      } else l.freq = hzc(l.freq * ratio);
    }
    if (k.wave && k.wave !== "auto" && OSC_WAVES.includes(l.src) && l.src !== k.wave) {
      const g = LOUD_OF(k.wave) / LOUD_OF(l.src);
      l.gain = l.gain.map((p, i) => (i === 1 ? [p[0], r3(p[1] * g), p[2]] : p));
      l.src = k.wave;
    }
    if (b) {
      const f = 4 ** b;
      if (l.filters) l.filters = l.filters.map((x) => ({ ...x, freq: Array.isArray(x.freq) ? x.freq.map((p) => [p[0], Math.round(Math.max(60, Math.min(18000, p[1] * f))), ...(p[2] ? [p[2]] : [])]) : Math.round(Math.max(60, Math.min(18000, x.freq * f))) }));
      else if (b < 0 && l.src !== "sine") l.filters = [{ type: "lowpass", freq: Math.round(9000 * 8 ** b), q: 0.7 }];
    }
  }
  return layers;
}

/** 설명 글·소리 이름에서 종류를 짐작합니다. 못 찾으면 null */
export function guessKind(text) {
  const t = String(text || "").toLowerCase();
  let best = null, at = Infinity;
  for (const [k, { words }] of Object.entries(CHIP_KINDS)) for (const w of words) { const i = t.indexOf(w); if (i >= 0 && i < at) { at = i; best = k; } }
  return best;
}

const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);
const r3 = (x) => Math.round(x * 1000) / 1000;
const r1 = (x) => Math.round(x * 10) / 10;
/** 같은 크기로 들리도록 파형마다 세기를 맞춥니다 */
const LOUD = { sine: 0.5, triangle: 0.5, square: 0.3, sawtooth: 0.3, white: 0.3, pink: 0.35, brown: 0.45 };

/** 한 음: from에서 to로 미끄러지고, 짧게 올라와 사라집니다. cut은 거친 소리를 깎는 저역 필터(Hz) */
function tone(src, at, dur, from, to, vol, cut = 0) {
  const a = r3(Math.min(0.008, dur / 4)), g = r3(LOUD[src] * vol);
  const l = { src, at: r3(at), dur: r3(dur) };
  if (from !== undefined) l.freq = Math.abs(from - to) < 0.5 ? r1(from) : [[0, r1(from)], [r3(dur), r1(to), "exp"]];
  l.gain = [[0, 0.0001], [a, g, "exp"], [r3(dur), 0.0001, "exp"]];
  if (cut) l.filters = [{ type: "lowpass", freq: Math.round(cut), q: 0.7 }];
  return l;
}

/**
 * 종류와 시드로 레시피 한 개를 만듭니다.
 * @param kind CHIP_KINDS의 이름
 * @param seed 정수
 * @param o 손잡이 { length, pitch, bright, slide, wave } (CHIP_KNOBS)
 * @returns { note, layers }
 */
export function chipSound(kind, seed, o = {}) {
  if (!CHIP_KINDS[kind]) throw new Error(`8비트 종류 "${kind}"을(를) 모릅니다 (${Object.keys(CHIP_KINDS).join(", ")})`);
  const rnd = mulberry32((seed >>> 0) ^ 0x9e3779b9);
  const u = (lo, hi) => lo + (hi - lo) * rnd();
  const pick = (list) => list[Math.floor(rnd() * list.length)];
  const k = knobsOf(o);
  const L = k.length ?? 1;
  const wave = pick(["square", "square", "triangle", "sawtooth"]);
  const soft = wave === "square" || wave === "sawtooth" ? u(2500, 6000) : 0;
  const layers = [];
  switch (kind) {
    case "coin": {
      const w = pick(["square", "square", "triangle"]), n = Math.round(u(74, 86)), up = pick([5, 7, 12]), d1 = u(0.04, 0.08) * L;
      layers.push(tone(w, 0, d1, hz(n), hz(n), 1));
      layers.push(tone(w, d1, u(0.15, 0.32) * L, hz(n + up), hz(n + up), 1));
      break;
    }
    case "jump": {
      const f0 = u(160, 380), d = u(0.14, 0.3) * L;
      layers.push(tone(pick(["square", "triangle"]), 0, d, f0, f0 * u(1.8, 3.2), 1, soft));
      break;
    }
    case "powerup": {
      const scale = pick([[0, 4, 7, 12, 16, 19, 24], [0, 2, 4, 7, 9, 12, 14], [0, 5, 7, 12, 17, 19, 24]]);
      const n0 = Math.round(u(60, 72)), k = Math.floor(u(4, 7.99)), step = u(0.045, 0.08) * L, w = pick(["square", "triangle"]);
      for (let i = 0; i < k; i++) {
        const f = hz(n0 + scale[i]);
        layers.push(tone(w, i * step, step * (i === k - 1 ? 3 : 1.3), f, f * (rnd() < 0.5 ? 1 : 1.03), 0.9, soft));
      }
      break;
    }
    case "laser": {
      const f0 = u(800, 1900), d = u(0.1, 0.28) * L, w = pick(["square", "sawtooth"]);
      layers.push(tone(w, 0, d, f0, f0 * u(0.08, 0.3), 1, u(3000, 8000)));
      if (rnd() < 0.4) layers.push(tone(w, 0.012, d, f0 * 1.01, f0 * u(0.08, 0.3), 0.5, u(3000, 8000)));
      break;
    }
    case "hit": {
      const d = u(0.07, 0.16) * L, f0 = u(200, 420);
      layers.push(tone(pick(["white", "pink"]), 0, d, undefined, undefined, 1, u(1500, 4500)));
      layers.push(tone(pick(["square", "triangle"]), 0, d * u(0.8, 1.4), f0, f0 * u(0.25, 0.45), 1.1, 1800));
      break;
    }
    case "hurt": {
      const f0 = u(300, 650), d = u(0.18, 0.4) * L, w = pick(["sawtooth", "square"]);
      if (rnd() < 0.5) layers.push(tone(w, 0, d, f0, f0 * u(0.3, 0.5), 1, u(1000, 2200)));
      else { layers.push(tone(w, 0, d * 0.45, f0, f0 * 0.8, 1, 1800)); layers.push(tone(w, d * 0.45, d * 0.55, f0 * 0.75, f0 * 0.4, 1, 1500)); }
      break;
    }
    case "explosion": {
      const d = u(0.5, 1.2) * L, c0 = u(2500, 6000);
      const noise = tone(pick(["brown", "white", "pink"]), 0, d, undefined, undefined, 1.2);
      noise.filters = [{ type: "lowpass", freq: [[0, Math.round(c0)], [r3(d), Math.round(u(150, 400)), "exp"]], q: 0.7 }];
      layers.push(noise);
      layers.push(tone("sine", 0, d * u(0.4, 0.7), u(110, 160), u(35, 50), 1.2));
      break;
    }
    case "blip": {
      const n = Math.round(u(72, 92)), d = u(0.03, 0.08) * L;
      layers.push(tone(pick(["square", "triangle"]), 0, d, hz(n), hz(n + pick([0, 0, 2, -2])), 0.9));
      break;
    }
    case "win": {
      const n0 = Math.round(u(64, 74)), step = u(0.08, 0.12) * L, notes = pick([[0, 4, 7, 12], [0, 4, 7, 12, 16], [0, 7, 12, 16, 19]]);
      notes.forEach((s, i) => layers.push(tone(wave === "sawtooth" ? "square" : wave, i * step, i === notes.length - 1 ? step * 4 : step * 1.2, hz(n0 + s), hz(n0 + s), 0.9, soft)));
      break;
    }
    case "lose": {
      const n0 = Math.round(u(62, 70)), step = u(0.14, 0.22) * L, notes = pick([[0, -1, -2, -3], [0, -3, -5, -8], [0, -4, -7, -12]]);
      const w = pick(["triangle", "square", "sawtooth"]);
      notes.forEach((s, i) => { const f = hz(n0 + s); layers.push(tone(w, i * step, i === notes.length - 1 ? step * 3 : step * 1.1, f, i === notes.length - 1 ? f * 0.94 : f, 0.9, 2200)); });
      break;
    }
  }
  const knobText = Object.entries(k).map(([n, v]) => `${n} ${v}`).join(", ");
  return { note: `8비트 기본 뽑기: ${CHIP_KINDS[kind].label} (seed ${seed >>> 0}${knobText ? `, ${knobText}` : ""})`, layers: tune(layers, k) };
}
