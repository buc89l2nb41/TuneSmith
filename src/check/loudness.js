// 라우드니스(ITU-R BS.1770-4 / EBU R128 integrated LUFS)와 트루 피크. 순수 JS.

function biquad(x, b0, b1, b2, a1, a2) {
  const y = new Float64Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
  }
  return y;
}

function kWeight(x, fs) {
  // 1단: 고역 셸빙
  let f0 = 1681.974450955533, G = 3.999843853973347, Q = 0.7071752369554196;
  let K = Math.tan((Math.PI * f0) / fs);
  const Vh = 10 ** (G / 20), Vb = Vh ** 0.4996667741545416;
  let a0 = 1 + K / Q + K * K;
  const s1 = biquad(x, (Vh + (Vb * K) / Q + K * K) / a0, (2 * (K * K - Vh)) / a0, (Vh - (Vb * K) / Q + K * K) / a0, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0);
  // 2단: 저역 차단(RLB)
  f0 = 38.13547087602444; Q = 0.5003270373238773;
  K = Math.tan((Math.PI * f0) / fs);
  a0 = 1 + K / Q + K * K;
  return biquad(s1, 1, -2, 1, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0);
}

/** 통합 라우드니스(LUFS). 너무 조용하면 -Infinity */
export function integratedLufs(L, R, fs) {
  const kl = kWeight(L, fs), kr = kWeight(R, fs);
  const block = Math.round(0.4 * fs), hop = Math.round(0.1 * fs);
  const z = [];
  for (let s = 0; s + block <= kl.length; s += hop) {
    let sum = 0;
    for (let i = s; i < s + block; i++) sum += kl[i] * kl[i] + kr[i] * kr[i];
    z.push(sum / block);
  }
  const lk = (v) => -0.691 + 10 * Math.log10(v);
  const abs = z.filter((v) => lk(v) > -70);
  if (!abs.length) return -Infinity;
  const relGate = lk(abs.reduce((a, b) => a + b, 0) / abs.length) - 10;
  const rel = abs.filter((v) => lk(v) > relGate);
  if (!rel.length) return -Infinity;
  return lk(rel.reduce((a, b) => a + b, 0) / rel.length);
}

// 4배 오버샘플링 보간 필터 (윈도 싱크, 탭 48개)
const OS = 4, TAPS = 12;
const PHASES = (() => {
  const out = [];
  for (let p = 0; p < OS; p++) {
    const h = [];
    for (let k = -TAPS; k < TAPS; k++) {
      const x = k + p / OS; // 시각 i + p/OS 에서 x[i-k] 의 거리
      const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
      const w = 0.5 + 0.5 * Math.cos((Math.PI * x) / (TAPS + 1));
      h.push(sinc * w);
    }
    out.push(h);
  }
  return out;
})();

/** 트루 피크(선형). 루프 곡이면 wrap=true로 끝과 처음을 이어서 봅니다. */
export function truePeak(x, wrap = false) {
  const n = x.length;
  let peak = 0;
  for (let i = 0; i < n; i++) {
    const a = Math.abs(x[i]);
    if (a > peak) peak = a;
  }
  // 샘플 피크 근처만 오버샘플링해 확인 (전체를 다 하면 느림)
  const thr = peak * 0.7;
  for (let i = 0; i < n; i++) {
    if (Math.abs(x[i]) < thr && Math.abs(x[(i + 1) % n]) < thr) continue;
    for (let p = 1; p < OS; p++) {
      let v = 0;
      const h = PHASES[p];
      for (let k = -TAPS; k < TAPS; k++) {
        let j = i - k;
        if (j < 0 || j >= n) { if (!wrap) continue; j = ((j % n) + n) % n; }
        v += x[j] * h[k + TAPS];
      }
      if (Math.abs(v) > peak) peak = Math.abs(v);
    }
  }
  return peak;
}

export const db = (v) => (v > 0 ? 20 * Math.log10(v) : -Infinity);

/**
 * 짧은 소리도 재는 라우드니스(LUFS): 0.4초 이상이면 통합 라우드니스(게이트 있음),
 * 더 짧으면 게이트 없이 K-가중 평균 에너지로 잽니다(효과음 크기 맞추기용).
 */
export function clipLoudness(L, R, fs) {
  if (L.length >= 0.4 * fs) return integratedLufs(L, R, fs);
  const kl = kWeight(L, fs), kr = kWeight(R, fs);
  let s = 0;
  for (let i = 0; i < kl.length; i++) s += kl[i] * kl[i] + kr[i] * kr[i];
  const ms = s / Math.max(1, kl.length);
  return ms > 0 ? -0.691 + 10 * Math.log10(ms) : -Infinity;
}
