// 효과음 잰 값과 검사. 순수 JS. 에이전트는 소리를 들을 수 없으므로, 이 숫자와 그림(overview.png)으로 판단합니다.
import { integratedLufs, truePeak, db } from "../check/loudness.js";
import { fft } from "./fft.js";
export { fft };

const r1 = (v) => (Number.isFinite(v) ? Math.round(v * 10) / 10 : null);
const r2 = (v) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : null);

const N = 2048;
/** 한 창의 파워 스펙트럼 (Hann, 가운데 c) */
function powerAt(x, c, out) {
  const re = new Float64Array(N), im = new Float64Array(N);
  for (let i = 0; i < N; i++) { const j = c - N / 2 + i; re[i] = j >= 0 && j < x.length ? x[j] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N)) : 0; }
  fft(re, im);
  for (let b = 0; b < N / 2; b++) out[b] += re[b] * re[b] + im[b] * im[b];
  return out;
}
/** 가장 센 주파수(Hz): 창 하나에서 봉우리를 찾아 포물선으로 다듬음 */
function peakHz(x, c, sr) {
  const p = powerAt(x, c, new Float64Array(N / 2));
  let m = 1;
  for (let b = 2; b < N / 2 - 1; b++) if (p[b] > p[m]) m = b;
  if (!(p[m] > 1e-9)) return null;
  const a = Math.log(p[m - 1] + 1e-30), b = Math.log(p[m] + 1e-30), c2 = Math.log(p[m + 1] + 1e-30);
  const off = (0.5 * (a - c2)) / (a - 2 * b + c2 || 1);
  return ((m + off) * sr) / N;
}

/**
 * @param pcm { L, R, sr }
 * @returns 잰 값. 길이·크기·음색·시간 모양.
 */
export function measure(pcm) {
  const { L, R, sr } = pcm, n = L.length;
  const x = new Float64Array(n);
  let peak = 0, sum = 0, dc = 0, peakAt = 0;
  for (let i = 0; i < n; i++) {
    x[i] = (L[i] + R[i]) / 2;
    const a = Math.max(Math.abs(L[i]), Math.abs(R[i]));
    if (a > peak) { peak = a; peakAt = i; }
    sum += (L[i] * L[i] + R[i] * R[i]) / 2; dc += x[i];
  }
  const tp = Math.max(truePeak(L), truePeak(R));
  const lufs = n >= 0.4 * sr ? integratedLufs(L, R, sr) : NaN;
  // 평균 파워 스펙트럼
  const P = new Float64Array(N / 2);
  let tonalNum = 0, tonalDen = 0; // 창마다 가장 센 봉우리(±3칸)에 모인 에너지 비율: 1 = 음 하나, 0에 가까우면 잡음
  for (let c = N / 4; c < n + N / 4; c += N / 4) {
    const p = powerAt(x, c, new Float64Array(N / 2));
    let e = 0, m = 1;
    for (let b = 1; b < N / 2; b++) { P[b] += p[b]; e += p[b]; if (p[b] > p[m]) m = b; }
    let top = 0;
    for (let b = Math.max(1, m - 3); b <= Math.min(N / 2 - 1, m + 3); b++) top += p[b];
    tonalNum += top; tonalDen += e;
  }
  let tot = 0, cen = 0;
  const bands = { low: 0, mid: 0, high: 0, air: 0 };
  for (let b = 1; b < N / 2; b++) {
    const f = (b * sr) / N;
    tot += P[b]; cen += P[b] * f;
    bands[f < 250 ? "low" : f < 2000 ? "mid" : f < 8000 ? "high" : "air"] += P[b];
  }
  let acc = 0, roll = 0;
  for (let b = 1; b < N / 2; b++) { acc += P[b]; if (acc >= tot * 0.85) { roll = (b * sr) / N; break; } }
  // 시간 모양
  const thr = peak * 0.1;
  let first = -1, last = -1, a90 = -1;
  for (let i = 0; i < n; i++) {
    const a = Math.max(Math.abs(L[i]), Math.abs(R[i]));
    if (a >= thr && peak > 0) { if (first < 0) first = i; last = i; }
    if (a90 < 0 && a >= peak * 0.9 && peak > 0) a90 = i;
  }
  const env = [];
  for (let s = 0; s < 10; s++) {
    const i0 = Math.floor((s * n) / 10), i1 = Math.floor(((s + 1) * n) / 10);
    let e = 0;
    for (let i = i0; i < i1; i++) e += x[i] * x[i];
    env.push(Math.max(-99, Math.round(db(Math.sqrt(e / Math.max(1, i1 - i0))))));
  }
  let endPeak = 0;
  for (let i = Math.max(0, n - Math.round(0.002 * sr)); i < n; i++) endPeak = Math.max(endPeak, Math.abs(L[i]), Math.abs(R[i]));
  const span = Math.max(1, last - first);
  const ms = (frames) => r1((frames / sr) * 1000);
  return {
    seconds: +(n / sr).toFixed(4), frames: n,
    peakDb: r2(db(peak)), truePeakDb: r2(db(tp)), rmsDb: r2(db(Math.sqrt(sum / Math.max(1, n)))), lufs: r2(lufs),
    centroidHz: tot > 0 ? Math.round(cen / tot) : null, rolloffHz: tot > 0 ? Math.round(roll) : null,
    bands: Object.fromEntries(Object.entries(bands).map(([k, v]) => [k, tot > 0 ? Math.round((v / tot) * 100) : 0])),
    tonal: tonalDen > 0 ? r2(tonalNum / tonalDen) : null,
    pitchStartHz: first < 0 ? null : r1(peakHz(x, first + Math.min(N / 2, Math.round(span * 0.15)), sr)),
    pitchEndHz: first < 0 ? null : r1(peakHz(x, first + Math.round(span * 0.85), sr)),
    onsetMs: first < 0 ? null : ms(first), attackMs: first < 0 ? null : ms(a90 - first), decayMs: first < 0 ? null : ms(last - peakAt),
    envelopeDb: env, endPeakDb: r2(db(endPeak)), dc: +(dc / Math.max(1, n)).toExponential(2),
  };
}

function item(list, id, ok, level, msg, value = null, limit = null) { list.push({ id, ok, level: ok ? "pass" : level, msg, value, limit }); }

/** 루프 이음매: 끝 → 처음으로 넘어가는 곳의 꺾임(2차 차분)을 루프 안에서 가장 크게 꺾이는 곳과 비교 (사각파처럼 원래 꺾이는 소리는 통과) */
export function seamOf(pcm) {
  const n = pcm.L.length;
  let seam = 0, p999 = 0;
  for (const x of [pcm.L, pcm.R]) {
    const d2 = new Float32Array(n);
    for (let i = 0; i < n; i++) d2[i] = Math.abs(x[i] - 2 * x[(i - 1 + n) % n] + x[(i - 2 + n) % n]);
    seam = Math.max(seam, d2[0], d2[1]);
    for (let i = 2; i < n; i++) if (d2[i] > p999) p999 = d2[i];
  }
  return { seam, limit: p999 * 2 + 1e-4 };
}

/** 효과음 검사. 루프(pcm.loop)면 시작·끝 검사 대신 이음매를 봅니다 */
export function checkSound(pcm, m = measure(pcm)) {
  const items = [];
  const { L, R } = pcm;
  item(items, "silent", m.peakDb !== null && m.peakDb >= -40, "error", m.peakDb === null ? "소리가 전혀 없습니다" : `샘플 피크 ${m.peakDb} dBFS (기준 -40 이상, 아니면 무음으로 봄)`, m.peakDb, -40);
  let clip = 0;
  for (let i = 0; i < L.length; i++) if (Math.abs(L[i]) >= 0.999 || Math.abs(R[i]) >= 0.999) clip++;
  item(items, "clip", clip === 0, "error", clip ? `꽉 찬(클리핑) 샘플 ${clip}개: 소리의 gain을 ${r2(0.89 / 10 ** (m.peakDb / 20))}배쯤으로 줄입니다` : "꽉 찬(클리핑) 샘플이 없습니다", clip, 0);
  if (m.peakDb !== null && m.peakDb >= -40) {
    item(items, "peak", m.truePeakDb <= -1, "warn", `트루 피크 ${m.truePeakDb} dBTP (기준 -1.0 이하)`, m.truePeakDb, -1);
    item(items, "quiet", m.peakDb >= -20, "warn", `샘플 피크 ${m.peakDb} dBFS (기준 -20 이상, 아니면 다른 소리에 묻힘)`, m.peakDb, -20);
    if (pcm.loop) {
      const s = seamOf(pcm);
      item(items, "seam_step", s.seam <= s.limit, "error", `루프 이음매 꺾임(2차 차분) ${s.seam.toFixed(4)} (기준 ${s.limit.toFixed(4)} 이하: 루프 안에서 가장 크게 꺾이는 곳의 2배)`, +s.seam.toFixed(5), +s.limit.toFixed(5));
      if (pcm.settle !== undefined) item(items, "seam", pcm.settle <= 1e-4, "error", `루프를 한 바퀴 더 돌린 소리와의 차이 ${pcm.settle.toExponential(2)} (기준 1e-4 이하: 넘으면 필터 울림이나 층의 꼬리가 한 바퀴보다 길어 끝 → 처음이 이어지지 않습니다. 루프를 길게 하거나 꼬리를 줄입니다)`, +pcm.settle.toExponential(2), 1e-4);
      item(items, "dc", Math.abs(m.dc) <= 0.01, "warn", `DC 치우침 ${m.dc} (기준 ±0.01)`, m.dc, 0.01);
      return items;
    }
    item(items, "lead_in", m.onsetMs <= 20, "warn", `소리가 시작되기까지 ${m.onsetMs}ms (기준 20ms 이하: 효과음은 누르자마자 나야 합니다)`, m.onsetMs, 20);
    item(items, "cut_end", m.endPeakDb === null || m.endPeakDb <= -50, "error", `끝 2ms 피크 ${m.endPeakDb ?? "-∞"} dBFS (기준 -50 이하, 아니면 끝이 잘려 "딱" 소리가 남: gain을 끝에서 0.0001까지 내립니다)`, m.endPeakDb, -50);
    item(items, "dc", Math.abs(m.dc) <= 0.01, "warn", `DC 치우침 ${m.dc} (기준 ±0.01)`, m.dc, 0.01);
  }
  return items;
}

/** 두 회차의 잰 값 차이(뒤 − 앞). 에이전트가 고친 것이 숫자로 어떻게 바뀌었는지 봅니다. */
export function diffMeasures(before, after) {
  const out = {};
  for (const k of ["seconds", "peakDb", "rmsDb", "lufs", "centroidHz", "rolloffHz", "tonal", "pitchStartHz", "pitchEndHz", "attackMs", "decayMs"]) {
    if (typeof before?.[k] === "number" && typeof after?.[k] === "number" && before[k] !== after[k]) out[k] = { from: before[k], to: after[k] };
  }
  return out;
}

/**
 * 두 소리(A 기준, B 비교)가 얼마나 같은지: 웹 재생 ↔ 구운 파일, 원래 합성 ↔ 레시피 비교에 씁니다.
 * @returns { secondsDiff, peakDbDiff, rmsDbDiff, centroidRatio, envelopeCorr(10ms RMS 포락선 상관), maxSampleDiff }
 */
export function compareSounds(a, b) {
  const ma = measure(a), mb = measure(b);
  const win = Math.round(0.01 * a.sr);
  const envOf = (p) => { const e = []; for (let s = 0; s + win <= p.L.length; s += win) { let v = 0; for (let i = s; i < s + win; i++) v += p.L[i] * p.L[i] + p.R[i] * p.R[i]; e.push(Math.sqrt(v / (2 * win))); } return e; };
  const ea = envOf(a), eb = envOf(b), k = Math.min(ea.length, eb.length);
  let sa = 0, sb = 0; for (let i = 0; i < k; i++) { sa += ea[i]; sb += eb[i]; }
  sa /= k || 1; sb /= k || 1;
  let num = 0, da = 0, dbb = 0;
  for (let i = 0; i < k; i++) { num += (ea[i] - sa) * (eb[i] - sb); da += (ea[i] - sa) ** 2; dbb += (eb[i] - sb) ** 2; }
  let maxDiff = 0;
  for (let i = 0; i < Math.min(a.L.length, b.L.length); i++) maxDiff = Math.max(maxDiff, Math.abs(a.L[i] - b.L[i]), Math.abs(a.R[i] - b.R[i]));
  return {
    secondsDiff: +(mb.seconds - ma.seconds).toFixed(4), peakDbDiff: r2(mb.peakDb - ma.peakDb), rmsDbDiff: r2(mb.rmsDb - ma.rmsDb),
    centroidRatio: ma.centroidHz ? r2(mb.centroidHz / ma.centroidHz) : null,
    envelopeCorr: da > 0 && dbb > 0 ? +(num / Math.sqrt(da * dbb)).toFixed(4) : null, maxSampleDiff: +maxDiff.toFixed(5),
  };
}
