// 마스터링: 목표 라우드니스로 이득을 맞추고, 피크 리미터로 천장(-1 dBTP 근처)을 지킵니다. 확정적.
import { integratedLufs, truePeak } from "../check/loudness.js";

/**
 * 룩어헤드 피크 리미터. 루프 곡이면 버퍼를 두 번 이어 처리하고 두 번째를 써서 이음매에서도 이득이 이어집니다.
 * @returns 적용한 최소 이득(선형)
 */
function limit(L, R, sr, ceiling, loop) {
  const n = L.length;
  const look = Math.round(0.005 * sr);
  const rel = Math.exp(-1 / (0.08 * sr));
  const passes = loop ? 2 : 1;
  const total = n * passes;
  const need = new Float32Array(total + look);
  for (let i = 0; i < total; i++) {
    const a = Math.max(Math.abs(L[i % n]), Math.abs(R[i % n]));
    need[i] = a > ceiling ? ceiling / a : 1;
  }
  for (let i = total; i < total + look; i++) need[i] = loop ? need[i - n] : 1;
  // 앞으로 look 칸 안의 최소 이득 (단조 덱)
  const minAhead = new Float32Array(total);
  const dq = [];
  for (let i = total + look - 1; i >= 0; i--) {
    while (dq.length && need[dq[dq.length - 1]] >= need[i]) dq.pop();
    dq.push(i);
    while (dq[0] > i + look) dq.shift();
    if (i < total) minAhead[i] = need[dq[0]];
  }
  const gains = new Float32Array(n);
  let g = 1, minG = 1;
  for (let i = 0; i < total; i++) {
    const target = minAhead[i];
    g = target < g ? target : target + (g - target) * rel;
    if (i >= total - n) {
      gains[i - (total - n)] = g;
      if (g < minG) minG = g;
    }
  }
  for (let i = 0; i < n; i++) { L[i] *= gains[i]; R[i] *= gains[i]; }
  return minG;
}

/**
 * @param mix { L, R, sr, loop }
 * @param target 목표 LUFS
 * @returns { gain(선형, 리미터 전), lufsBefore, limiterMinGain }
 */
export function master(mix, target, ceilingDb = -1.2) {
  const { L, R, sr } = mix;
  const before = integratedLufs(L, R, sr);
  const gain = Number.isFinite(before) ? 10 ** ((target - before) / 20) : 1;
  for (let i = 0; i < L.length; i++) { L[i] *= gain; R[i] *= gain; }
  const minG = limit(L, R, sr, 10 ** (ceilingDb / 20), !!mix.loop);
  // 샘플 사이 피크(트루 피크)가 -1.1 dBTP를 넘으면 전체를 같은 비율로 줄입니다(루프 이음매에 영향 없음)
  const tp = Math.max(truePeak(L, !!mix.loop), truePeak(R, !!mix.loop));
  const limitTp = 10 ** (-1.1 / 20);
  let trim = 1;
  if (tp > limitTp) { trim = limitTp / tp; for (let i = 0; i < L.length; i++) { L[i] *= trim; R[i] *= trim; } }
  return { gain: gain * trim, lufsBefore: before, limiterMinGain: minG, trim };
}
