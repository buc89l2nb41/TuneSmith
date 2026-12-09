// 음악 이론 기초: 음 이름, 조성, 화음. 순수 JS(브라우저·Node 공용), 난수·시계 없음.

const PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const SHARP_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const FLAT_NAMES = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];

export const MODES = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  harmonic_minor: [0, 2, 3, 5, 7, 8, 11],
  // 북인도 음계(타트). 라가의 오르내림 규칙·중심음까지는 다루지 않고 쓰는 음만 정합니다. 으뜸음(사)은 조성 이름의 음.
  bilawal: [0, 2, 4, 5, 7, 9, 11], // 장조와 같음
  yaman: [0, 2, 4, 6, 7, 9, 11], // 칼리안 타트, 올린 마
  khamaj: [0, 2, 4, 5, 7, 9, 10],
  kafi: [0, 2, 3, 5, 7, 9, 10],
  asavari: [0, 2, 3, 5, 7, 8, 10],
  bhairavi: [0, 1, 3, 5, 7, 8, 10],
  bhairav: [0, 1, 4, 5, 7, 8, 11], // 새벽 라가. 내린 레·다
  todi: [0, 1, 3, 6, 7, 8, 11],
  purvi: [0, 1, 4, 6, 7, 8, 11], // 해 질 녘
  marwa: [0, 1, 4, 6, 7, 9, 11],
};
export const RAGA_MODES = ["bilawal", "yaman", "khamaj", "kafi", "asavari", "bhairavi", "bhairav", "todi", "purvi", "marwa"];
// 긴 이름을 먼저 (harmonic_minor가 minor보다 먼저 맞게)
const KEY_RE = new RegExp(`^\\s*([A-Ga-g][#b]?)\\s*(${Object.keys(MODES).sort((a, b) => b.length - a.length).join("|")})?\\s*$`, "i");

/** "C#", "Eb", "F" → 0..11. 실패하면 null */
export function pitchClass(name) {
  const m = /^([A-Ga-g])([#b]*)$/.exec(name.trim());
  if (!m) return null;
  let v = PC[m[1].toUpperCase()];
  for (const c of m[2]) v += c === "#" ? 1 : -1;
  return ((v % 12) + 12) % 12;
}

/** "F#5" → MIDI 78 (C4 = 60). 실패하면 null */
export function noteToMidi(s) {
  const m = /^([A-Ga-g][#b]*)(-?\d)$/.exec(s.trim());
  if (!m) return null;
  const pc = pitchClass(m[1]);
  if (pc === null) return null;
  // 음 이름의 옥타브는 글자 기준(B#3 = C4)이므로 올림·내림 전 글자로 옥타브를 계산합니다.
  const letter = PC[m[1][0].toUpperCase()];
  const acc = [...m[1].slice(1)].reduce((a, c) => a + (c === "#" ? 1 : -1), 0);
  return (Number(m[2]) + 1) * 12 + letter + acc;
}

export function midiToName(n, flats = false) {
  const names = flats ? FLAT_NAMES : SHARP_NAMES;
  return names[((n % 12) + 12) % 12] + (Math.floor(n / 12) - 1);
}

/** "D major", "A minor", "E dorian" → { tonic, mode, scale(pitch classes), flats } */
export function parseKey(s) {
  const m = KEY_RE.exec(s || "");
  if (!m) return null;
  const tonic = pitchClass(m[1]);
  const mode = (m[2] || "major").toLowerCase();
  const scale = MODES[mode].map((iv) => (tonic + iv) % 12);
  const flats = /b/.test(m[1]) || (["F"].includes(m[1].toUpperCase()) && mode === "major") || (mode !== "major" && ["D", "G", "C", "F"].includes(m[1].toUpperCase()));
  return { tonic, mode, scale, flats, name: `${m[1]} ${mode}` };
}

// 화음 품질 → 근음 기준 음정
const QUALITY = {
  "": [0, 4, 7],
  m: [0, 3, 7],
  dim: [0, 3, 6],
  aug: [0, 4, 8],
  sus2: [0, 2, 7],
  sus4: [0, 5, 7],
  sus: [0, 5, 7],
  "5": [0, 7],
  "6": [0, 4, 7, 9],
  m6: [0, 3, 7, 9],
  "7": [0, 4, 7, 10],
  maj7: [0, 4, 7, 11],
  m7: [0, 3, 7, 10],
  mmaj7: [0, 3, 7, 11],
  m7b5: [0, 3, 6, 10],
  dim7: [0, 3, 6, 9],
  "9": [0, 4, 7, 10, 14],
  maj9: [0, 4, 7, 11, 14],
  m9: [0, 3, 7, 10, 14],
  add9: [0, 4, 7, 14],
  madd9: [0, 3, 7, 14],
  "7sus4": [0, 5, 7, 10],
};

/**
 * "Am7", "F/C", "Bbmaj7", "G7sus4" → { root, bass, tones(pitch classes, 근음 먼저), intervals, name }
 * 실패하면 null
 */
export function parseChord(s) {
  const m = /^\s*([A-G][#b]?)([a-z0-9]*)(?:\/([A-G][#b]?))?\s*$/.exec(s);
  if (!m) return null;
  const root = pitchClass(m[1]);
  const q = m[2] === "maj" ? "" : m[2] === "min" ? "m" : m[2];
  const iv = QUALITY[q];
  if (!iv) return null;
  const bass = m[3] ? pitchClass(m[3]) : root;
  return { root, bass, intervals: iv, tones: iv.map((i) => (root + i) % 12), name: s.trim() };
}

/**
 * 화성 진행 글: 마디는 "|"로 나누고, 한 마디에 화음이 여럿이면 빈칸으로 나눕니다(박을 똑같이 나눔).
 * "D | Bm | G A | D" → [{bar, beat, beats, chord}]
 * "-" 또는 "%"는 앞 화음 이어가기.
 */
export function parseProgression(text, meter) {
  const bars = String(text).split("|").map((b) => b.trim()).filter((b) => b.length);
  const out = [];
  const errors = [];
  let prev = null;
  bars.forEach((bar, bi) => {
    const toks = bar.split(/\s+/);
    const each = meter / toks.length;
    toks.forEach((tok, ti) => {
      let ch;
      if (tok === "-" || tok === "%") ch = prev;
      else ch = parseChord(tok);
      if (!ch) errors.push(`${bi + 1}마디 화음 "${tok}"을 읽지 못했습니다`);
      else {
        out.push({ bar: bi, beat: ti * each, beats: each, chord: ch });
        prev = ch;
      }
    });
  });
  return { chords: out, bars: bars.length, errors };
}

/** pitch class pc 를 [lo, hi] 안에서 target에 가장 가까운 MIDI 음으로 */
export function nearest(pc, target, lo = 0, hi = 127) {
  let best = null;
  for (let n = lo; n <= hi; n++) {
    if (((n % 12) + 12) % 12 !== pc) continue;
    if (best === null || Math.abs(n - target) < Math.abs(best - target)) best = n;
  }
  return best;
}

/** 화음 구성음을 [lo, hi]에서 target 주변으로 쌓기(근음 위치 무관 close voicing) */
export function voiceChord(chord, center, count, lo, hi, prev) {
  const tones = chord.tones.slice(0, Math.max(3, Math.min(count, chord.tones.length)));
  // 가능한 모든 음 후보
  const cands = [];
  for (let n = lo; n <= hi; n++) if (tones.includes(n % 12)) cands.push(n);
  // 앞 보이싱이 있으면 각 음을 가장 가까운 화음 음으로 옮김(성부 진행), 없으면 center 주변으로
  let voices;
  if (prev && prev.length === count) {
    voices = prev.map((p) => cands.reduce((a, b) => (Math.abs(b - p) < Math.abs(a - p) ? b : a), cands[0]));
  } else {
    const start = cands.reduce((a, b) => (Math.abs(b - center) < Math.abs(a - center) ? b : a), cands[0]);
    const i0 = cands.indexOf(start);
    voices = [];
    for (let k = 0; k < count; k++) voices.push(cands[Math.min(cands.length - 1, i0 + k - Math.floor(count / 2))]);
  }
  // 같은 음이 겹치면 빠진 구성음으로 바꿈
  const uniq = [...new Set(voices)].sort((a, b) => a - b);
  const have = new Set(uniq.map((n) => n % 12));
  for (const t of tones) {
    if (uniq.length >= count) break;
    if (have.has(t)) continue;
    const n = nearest(t, center, lo, hi);
    if (n !== null && !uniq.includes(n)) { uniq.push(n); have.add(t); }
  }
  while (uniq.length < count) {
    const top = uniq[uniq.length - 1] ?? center;
    const n = cands.find((c) => c > top);
    if (n === undefined) break;
    uniq.push(n);
  }
  return uniq.sort((a, b) => a - b);
}
