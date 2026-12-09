// 미끄러지는 음(미인드·글리산도): 음 하나가 연주되는 동안 음높이를 다른 음까지 부드럽게 옮깁니다.
// 곡 설계: 글 표기 "A4:1>C5" (A4에서 C5로), 음표 목록 5번째 값 = 반음 수(+3) 또는 { to: 반음, from: 0.25, until: 0.75 }.
// 연주: 그 트랙 채널의 피치 벤드 범위를 ±12반음으로 두고 벤드 값을 조금씩 보냅니다(채널 전체가 같이 움직이므로 한 줄 멜로디에 씁니다).
export const BEND_RANGE = 12;
export const GLIDE_FROM = 0.25, GLIDE_UNTIL = 0.75;

/** 곡 설계 값 → { to, from, until } | null */
export function readGlide(v) {
  if (v === undefined || v === null || v === 0) return null;
  const g = typeof v === "number" ? { to: v } : typeof v === "object" ? v : null;
  if (!g || !Number.isFinite(+g.to) || +g.to === 0) return null;
  const to = Math.max(-BEND_RANGE, Math.min(BEND_RANGE, +g.to));
  const from = Math.max(0, Math.min(0.95, Number.isFinite(+g.from) ? +g.from : GLIDE_FROM));
  const until = Math.max(from + 0.05, Math.min(1, Number.isFinite(+g.until) ? +g.until : GLIDE_UNTIL));
  return { to, from, until };
}
/** 반음 → 14비트 피치 벤드 값 (가운데 8192) */
export const bendValue = (semis) => Math.max(0, Math.min(16383, Math.round(8192 + (semis / BEND_RANGE) * 8191)));
/** 음 하나의 벤드 단계: [{ at: 0~1(음 길이 비율), value }] — 처음 값은 가운데, 마지막은 목표. 부드럽게(코사인) */
export function glideSteps(g, steps = 24) {
  const out = [];
  for (let i = 0; i <= steps; i++) {
    const k = i / steps, e = (1 - Math.cos(Math.PI * k)) / 2;
    out.push({ at: g.from + (g.until - g.from) * k, value: bendValue(g.to * e) });
  }
  return out;
}
