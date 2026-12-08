// 시드 난수 (Math.random 대신). 같은 시드·같은 이름이면 언제나 같은 수열입니다.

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

/** 시드 + 이름(트랙·섹션 등)으로 독립된 난수 흐름 */
export function stream(seed, name) {
  return mulberry32((Number(seed) >>> 0) ^ hashString(String(name)));
}

export const pick = (r, arr) => arr[Math.floor(r() * arr.length) % arr.length];
