// 받은 효과음 파일 다듬기: 앞뒤 자르기 → 페이드 → 크기 맞추기(LUFS, 피크 -1 dBFS 아래로). 순수 JS.
// 같은 원본과 같은 설정이면 같은 샘플이 나옵니다(굽기·미리 듣기·게임 묶음이 같은 소리).
import { clipLoudness } from "../check/loudness.js";

export const CLIP_LIMITS = { lufs: [-40, -6], fade: [0, 2], peakDb: -1 };

/** 다듬기 설정의 빈 칸을 채운 사본. f = { trim: [시작초, 끝초], fadeIn, fadeOut, lufs } */
export function clipSettings(f = {}, seconds = Infinity) {
  const a = Math.max(0, Math.min(f.trim?.[0] ?? 0, seconds)), b = Math.max(a, Math.min(f.trim?.[1] ?? seconds, seconds));
  return { trim: [a, b], fadeIn: f.fadeIn ?? 0.002, fadeOut: f.fadeOut ?? 0.03, lufs: f.lufs ?? null };
}

/**
 * @param pcm { L, R, sr }  @param f 다듬기 설정
 * @returns { L, R, sr, gainDb(크기 맞추기로 더한 dB), lufs(맞춘 뒤), limited(피크 때문에 목표보다 작게 했는지) }
 */
export function processClip(pcm, f = {}) {
  const { sr } = pcm, sec = pcm.L.length / sr, s = clipSettings(f, sec);
  const i0 = Math.round(s.trim[0] * sr), i1 = Math.max(i0 + 1, Math.round(s.trim[1] * sr));
  const L = pcm.L.slice(i0, i1), R = pcm.R.slice(i0, i1), n = L.length;
  // 반 코사인 페이드: 끝을 0으로 닫아 "딱" 소리가 나지 않게
  const fin = Math.min(n, Math.round(s.fadeIn * sr)), fout = Math.min(n, Math.round(s.fadeOut * sr));
  for (let i = 0; i < fin; i++) { const g = 0.5 - 0.5 * Math.cos((Math.PI * i) / fin); L[i] *= g; R[i] *= g; }
  for (let i = 0; i < fout; i++) { const g = 0.5 - 0.5 * Math.cos((Math.PI * i) / fout), j = n - 1 - i; L[j] *= g; R[j] *= g; }
  let gainDb = 0, limited = false;
  if (s.lufs !== null) {
    const now = clipLoudness(L, R, sr);
    if (Number.isFinite(now)) {
      gainDb = s.lufs - now;
      let peak = 0;
      for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
      const room = CLIP_LIMITS.peakDb - 20 * Math.log10(peak || 1e-9);
      if (gainDb > room) { gainDb = room; limited = true; }
      const g = 10 ** (gainDb / 20);
      for (let i = 0; i < n; i++) { L[i] *= g; R[i] *= g; }
    }
  }
  const out = clipLoudness(L, R, sr);
  return { L, R, sr, gainDb: Math.round(gainDb * 100) / 100, lufs: Number.isFinite(out) ? Math.round(out * 100) / 100 : null, limited };
}
