// TuneSmith 효과음 재생 모듈: 레시피(*.sfx.json)를 Web Audio로 그대로 합성해 냅니다. 소리 파일이 필요 없습니다.
// 의존하는 것이 없는 ES 모듈 하나입니다. sfx_make가 결과 폴더에 tunesmith-sfx.js로 같이 냅니다.
//
//   import { createSfx } from "./tunesmith-sfx.js";
//   const sfx = createSfx(audioContext, bank);          // bank = *.sfx.json 내용
//   sfx.play("coin");                                    // 한 번짜리
//   sfx.play("coin", { to: someGainNode, delay: 0.1, gain: 0.5 });
//
// 굽는 쪽(src/sfx/synth.js)이 이 파일의 난수·노이즈·기본값을 가져다 써서, 구운 파일과 같은 레시피 해석을 합니다.
// 노이즈는 시드로 만들어 구운 파일과 같은 샘플입니다. 오실레이터 파형표와 필터는 브라우저 구현을 따르므로
// 구운 파일과 비트 단위로 같지는 않습니다(잰 값이 같은지는 sfx_check {web: true}로 봅니다).

export const SFX_FORMAT = 1;
export const SR = 44100;
export const OSC = ["sine", "triangle", "square", "sawtooth"];
export const NOISE = ["white", "pink", "brown"];
export const FILTERS = ["lowpass", "highpass", "bandpass", "notch"];

export function hashString(s) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h >>> 0;
}
export function mulberry32(a) {
  a >>>= 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** 층마다 따로 도는 노이즈 시드: 묶음 시드 + 소리 이름 + 층 번호 */
export const noiseSeed = (bankSeed, sound, layer) => ((Number(bankSeed) || 0) >>> 0) ^ hashString(`${sound}/${layer}`);

/** 시드 노이즈 n샘플. white: 고른 분포, pink: -3 dB/옥타브, brown: -6 dB/옥타브(낮게 웅웅) */
export function makeNoise(kind, n, seed) {
  const r = mulberry32(seed), d = new Float32Array(n);
  if (kind === "brown") {
    let last = 0;
    for (let i = 0; i < n; i++) { last = (last + 0.02 * (r() * 2 - 1)) / 1.02; d[i] = last * 3.5; }
  } else if (kind === "pink") {
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < n; i++) {
      const w = r() * 2 - 1;
      b0 = 0.99765 * b0 + w * 0.099046; b1 = 0.963 * b1 + w * 0.2965164; b2 = 0.57 * b2 + w * 1.0526913;
      d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.25;
    }
  } else for (let i = 0; i < n; i++) d[i] = r() * 2 - 1;
  return d;
}

/** 값(숫자 또는 점 목록)을 점 목록 [[시각, 값, 종류, 시정수]]로 */
export function points(v) {
  if (typeof v === "number") return [[0, v, "step", 0]];
  return v.map((p) => [p[0], p[1], p[2] || "step", p[3] || 0]);
}
/** 층의 빈 칸을 채운 사본 */
export function layerOf(l) {
  return { src: l.src, at: l.at ?? 0, dur: l.dur, freq: l.freq ?? 440, detune: l.detune ?? 0, gain: l.gain ?? 1, filters: l.filters ?? [], pan: l.pan ?? 0 };
}
export const soundSeconds = (s) => s.seconds ?? Math.max(...s.layers.map((l) => (l.at ?? 0) + l.dur));

function automate(param, v, T, scale = 1) {
  const p = points(v);
  // 처음 값은 param.value에도 넣습니다. setValueAtTime(T)만 쓰면, 렌더 블록(128샘플) 가운데에서 시작하는 소리는
  // 첫 블록을 기본값(주파수 440 Hz 등)으로 계산하는 브라우저가 있습니다(Chrome에서 잼, 2026-12-10).
  param.value = p[0][1] * scale;
  param.setValueAtTime(p[0][1] * scale, T);
  for (let i = p[0][0] > 0 ? 0 : 1; i < p.length; i++) {
    const [t, val, kind, tc] = p[i];
    if (i === 0 || kind === "step") param.setValueAtTime(val * scale, T + t);
    else if (kind === "lin") param.linearRampToValueAtTime(val * scale, T + t);
    else if (kind === "exp") param.exponentialRampToValueAtTime(val * scale, T + t);
    else param.setTargetAtTime(val * scale, T + t, tc);
  }
}

/**
 * @param ctx AudioContext 또는 OfflineAudioContext
 * @param bank *.sfx.json 내용
 */
export function createSfx(ctx, bank) {
  const noise = new Map();
  function noiseBuffer(name, i, kind, dur) {
    const key = `${name}/${i}`;
    if (!noise.has(key)) {
      const n = Math.max(1, Math.round(dur * SR));
      const b = ctx.createBuffer(1, n, SR);
      b.getChannelData(0).set(makeNoise(kind, n, noiseSeed(bank.seed, name, i)));
      noise.set(key, b);
    }
    return noise.get(key);
  }

  /** @param o { to, delay(초), when(ctx 시각), gain } @returns { stop() } */
  function play(name, o = {}) {
    const sound = bank.sounds[name];
    if (!sound) return null;
    const T0 = o.when ?? ctx.currentTime + (o.delay ?? 0);
    const out = ctx.createGain();
    out.gain.value = (sound.gain ?? 1) * (o.gain ?? 1);
    out.connect(o.to || ctx.destination);
    const sources = [];
    sound.layers.forEach((raw, i) => {
      const l = layerOf(raw), T = T0 + l.at;
      let node;
      if (OSC.includes(l.src)) {
        node = ctx.createOscillator(); node.type = l.src;
        automate(node.frequency, l.freq, T);
        automate(node.detune, l.detune, T);
      } else { node = ctx.createBufferSource(); node.buffer = noiseBuffer(name, i, l.src, l.dur); }
      sources.push(node);
      let tail = node;
      for (const f of l.filters) {
        const b = ctx.createBiquadFilter(); b.type = f.type;
        automate(b.frequency, f.freq, T); automate(b.Q, f.q ?? 1, T);
        tail.connect(b); tail = b;
      }
      const g = ctx.createGain();
      automate(g.gain, l.gain, T);
      tail.connect(g); tail = g;
      if (l.pan) { const p = ctx.createStereoPanner(); p.pan.value = l.pan; tail.connect(p); tail = p; }
      tail.connect(out);
      node.start(T); node.stop(T + l.dur);
    });
    return { stop() { for (const s of sources) { try { s.stop(); } catch { /* 이미 끝남 */ } } out.disconnect(); } };
  }

  return { play, names: Object.keys(bank.sounds), seconds: (name) => soundSeconds(bank.sounds[name]) };
}
