// 효과음 굽기: 레시피 → PCM. 순수 JS, 확정적(같은 레시피 = 같은 샘플).
// Web Audio와 같은 뜻으로 계산합니다: 자동화 곡선 4가지, 바이쿼드 필터 식(저역·고역통과의 q는 dB), 같은 세기 좌우 놓기.
// 오실레이터도 브라우저와 같은 대역 제한 파형표 방식이라 웹 재생 모듈이 내는 소리와 크기·모양이 같습니다.
import { fft } from "./fft.js";
import { SR, OSC, makeNoise, noiseSeed, points, layerOf, soundSeconds, paramValues, loopHz } from "./player.js";

/** 점 목록을 n샘플 곡선으로. 상수면 숫자를 돌려줍니다. */
export function sampleCurve(v, n, sr = SR) {
  const p = points(v);
  if (p.length === 1) return p[0][1];
  const out = new Float64Array(n);
  let i = 0, start = p[0][1]; // start: p[i] 시각의 값(target이면 그 직전 값)
  const at = (t) => {
    const cur = p[i], nx = p[i + 1];
    if (nx && (nx[2] === "lin" || nx[2] === "exp") && t > cur[0]) {
      const u = (t - cur[0]) / (nx[0] - cur[0]);
      return nx[2] === "lin" ? start + (nx[1] - start) * u : start * (nx[1] / start) ** u;
    }
    if (i > 0 && cur[2] === "target") return cur[1] + (start - cur[1]) * Math.exp(-(t - cur[0]) / cur[3]);
    return start;
  };
  for (let k = 0; k < n; k++) {
    const t = k / sr;
    while (i + 1 < p.length && p[i + 1][0] <= t) { const nx = p[i + 1]; start = nx[2] === "target" ? at(nx[0]) : nx[1]; i++; }
    out[k] = at(t);
  }
  return out;
}
const valAt = (c, k) => (typeof c === "number" ? c : c[k]);

// 오실레이터: 브라우저(Web Audio OscillatorNode)와 같은 방식의 대역 제한 파형표.
// 푸리에 급수로 4096샘플 표를 만들고(옥타브당 3장, 음이 높을수록 배음을 덜 넣음), 가장 배음이 많은 표의 최댓값으로 정규화합니다.
// 그래서 사각·톱니파의 평평한 부분은 ±1이 아니라 약 ±0.85입니다(깁스 봉우리가 1). 브라우저 소리와 크기·모양이 같아집니다.
const TS = 4096, RANGES = 36, LOWEST = SR / 2 / (TS / 2);
const tableCache = {};
function partial(type, n) {
  const w = 1 / (n * Math.PI);
  if (type === "sine") return n === 1 ? 1 : 0;
  if (type === "square") return n & 1 ? 4 * w : 0;
  if (type === "sawtooth") return 2 * w * (n & 1 ? 1 : -1);
  return n & 1 ? 8 * w * w * (((n - 1) >> 1) & 1 ? -1 : 1) : 0; // triangle
}
function rawTable(type, range) {
  const count = Math.min(Math.floor(2 ** (-range / 3) * (TS / 2)), TS / 2 - 1);
  const re = new Float64Array(TS), im = new Float64Array(TS);
  for (let n = 1; n <= count; n++) { const b = partial(type, n) / 2; im[n] = b; im[TS - n] = -b; }
  fft(re, im); // re[i] = Σ b_n sin(2π n i / TS)
  return re;
}
function waveTable(type, range) {
  const key = type + range;
  if (!tableCache[key]) {
    const norm = (tableCache[type] ??= 1 / rawTable(type, 0).reduce((m, v) => Math.max(m, Math.abs(v)), 0));
    tableCache[key] = Float32Array.from(rawTable(type, range), (v) => v * norm);
  }
  return tableCache[key];
}

/** 오실레이터 n샘플. 위상 0에서 시작합니다(사인·삼각·톱니는 0에서 올라가고, 사각은 0 다음 바로 +). */
export function oscillator(type, freq, detune, n, sr = SR) {
  const out = new Float64Array(n), step = TS / sr;
  let idx = 0, lastF = -1, t1 = null, t2 = null, mix = 0;
  for (let k = 0; k < n; k++) {
    const d = valAt(detune, k);
    const f = valAt(freq, k) * (d ? 2 ** (d / 1200) : 1);
    if (f !== lastF) {
      const pr = Math.min(RANGES - 1, Math.max(0, 1 + Math.log2(f > 0 ? f / LOWEST : 0.5) * 3));
      const r1 = Math.floor(pr);
      t1 = waveTable(type, r1); t2 = waveTable(type, Math.min(r1 + 1, RANGES - 1)); mix = pr - r1; lastF = f;
    }
    const i0 = Math.floor(idx), fr = idx - i0, i1 = (i0 + 1) & (TS - 1);
    const a = t1[i0] + (t1[i1] - t1[i0]) * fr, b = t2[i0] + (t2[i1] - t2[i0]) * fr;
    out[k] = a + (b - a) * mix;
    idx += f * step; if (idx >= TS) idx -= TS * Math.floor(idx / TS);
  }
  return out;
}

/** 바이쿼드 필터를 제자리에서 적용 (Web Audio BiquadFilterNode 식) */
export function biquad(x, type, freq, q, sr = SR) {
  const fixed = typeof freq === "number" && typeof q === "number";
  let b0, b1, b2, a1, a2;
  const coef = (f, Q) => {
    const w = (2 * Math.PI * Math.min(sr / 2 - 1, Math.max(10, f))) / sr, c = Math.cos(w), s = Math.sin(w);
    const alpha = type === "lowpass" || type === "highpass" ? s / (2 * 10 ** (Q / 20)) : s / (2 * Math.max(1e-4, Q));
    const a0 = 1 + alpha;
    if (type === "lowpass") { b0 = (1 - c) / 2 / a0; b1 = (1 - c) / a0; b2 = b0; }
    else if (type === "highpass") { b0 = (1 + c) / 2 / a0; b1 = -(1 + c) / a0; b2 = b0; }
    else if (type === "bandpass") { b0 = alpha / a0; b1 = 0; b2 = -alpha / a0; }
    else { b0 = 1 / a0; b1 = (-2 * c) / a0; b2 = 1 / a0; }
    a1 = (-2 * c) / a0; a2 = (1 - alpha) / a0;
  };
  if (fixed) coef(freq, q);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let k = 0; k < x.length; k++) {
    if (!fixed) coef(valAt(freq, k), valAt(q, k));
    const v = b0 * x[k] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x[k]; y2 = y1; y1 = v; x[k] = v;
  }
  return x;
}

/**
 * 층 하나의 모노 신호(이득까지 적용) n샘플.
 * @param period 루프 내내 이어지는 층이면 루프 길이(샘플): 노이즈를 이 길이로 되풀이하고, 주파수는 이미 루프 격자에 맞춰져 있습니다
 */
function renderLayer(l, n, seed, period = 0) {
  const lfo = l.lfo ? (() => { const o = new Float64Array(n); for (let k = 0; k < n; k++) o[k] = l.lfo.depth * Math.sin((2 * Math.PI * l.lfo.rate * k) / SR); return o; })() : null;
  const plus = (c, to) => { if (!lfo || l.lfo.to !== to) return c; const o = new Float64Array(n); for (let k = 0; k < n; k++) o[k] = valAt(c, k) + lfo[k]; return o; };
  let x;
  if (OSC.includes(l.src)) x = oscillator(l.src, plus(sampleCurve(l.freq, n), "freq"), plus(sampleCurve(l.detune, n), "detune"), n);
  else {
    const nz = makeNoise(l.src, period || Math.max(1, Math.round(l.dur * SR)), seed);
    x = new Float64Array(n);
    for (let k = 0; k < n; k++) x[k] = period ? nz[k % period] : nz[k] ?? 0;
  }
  for (const f of l.filters) biquad(x, f.type, sampleCurve(f.freq, n), sampleCurve(f.q ?? 1, n));
  const g = plus(sampleCurve(l.gain, n), "gain");
  for (let k = 0; k < n; k++) x[k] *= valAt(g, k);
  return x;
}

/**
 * @param bank readBank()가 돌려준 묶음
 * @param given 매개변수 값 { 이름: 값 } (없으면 기본값)
 * @returns { L, R, sr, loop, params, grid }
 *   루프 소리: 세 바퀴를 굽고 두 번째를 돌려줍니다. 이어지는 층의 주파수·LFO 빠르기는 1/길이 격자에 맞춥니다(grid에 옮긴 양).
 *   settle = 두 번째와 세 번째 바퀴의 가장 큰 샘플 차이: 0에 가까우면 두 번째 바퀴가 그대로 되풀이된다는 뜻이라 끝 → 처음이 이어집니다
 *   (필터 울림이나 층의 꼬리가 한 바퀴보다 길면 커집니다).
 */
export function renderSound(bank, name, given = {}) {
  const sound = bank.sounds[name];
  if (!sound.layers) throw Object.assign(new Error(`${name}은(는) 고른 효과음 파일만 있는 소리라 합성할 층이 없습니다`), { code: "bad_input" });
  const params = paramValues(sound, given);
  const N = Math.round(soundSeconds(sound) * SR), loop = sound.loop === true;
  const total = loop ? 3 * N : N;
  const L = new Float32Array(total), R = new Float32Array(total);
  const master = sound.gain ?? 1, grid = [];
  sound.layers.forEach((raw, i) => {
    const l = layerOf(raw, params, sound);
    if (l.whole) {
      const fit = (f, what) => { const q = loopHz(f, sound.seconds); grid.push({ layer: i, what, asked: +f.toFixed(4), hz: +q.toFixed(4), cents: +(1200 * Math.log2(q / f)).toFixed(2) }); return q; };
      if (OSC.includes(l.src)) l.freq = fit(l.freq, "freq");
      if (l.lfo) l.lfo.rate = fit(l.lfo.rate, "lfo");
    }
    const s = Math.round(l.at * SR), n = l.whole ? total : Math.min(Math.round(l.dur * SR), loop ? N : N - s);
    if (n <= 0) return;
    const x = renderLayer(l, n, noiseSeed(bank.seed, name, i), l.whole ? N : 0);
    const gl = l.pan ? Math.cos(((l.pan + 1) * Math.PI) / 4) : 1, gr = l.pan ? Math.sin(((l.pan + 1) * Math.PI) / 4) : 1;
    for (let pass = 0; pass < (loop && !l.whole ? 3 : 1); pass++) {
      const o = s + pass * N;
      for (let k = 0; k < n && o + k < total; k++) { L[o + k] += x[k] * gl * master; R[o + k] += x[k] * gr * master; }
    }
  });
  if (!loop) return { L, R, sr: SR, loop: null, params, grid };
  let settle = 0;
  for (let k = 0; k < N; k++) settle = Math.max(settle, Math.abs(L[2 * N + k] - L[N + k]), Math.abs(R[2 * N + k] - R[N + k]));
  return { L: L.slice(N, 2 * N), R: R.slice(N, 2 * N), sr: SR, loop: { start: 0, end: N }, params, grid, settle };
}
