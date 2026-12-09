// 멜로디 글 표기 → 음표 목록.
//
// 음표 하나: <음>:<길이>[@세기]   쉼표: r:<길이>
//   음: F#5, Bb4, 여러 음을 동시에 치려면 D5+F#5
//   길이(박): 1, 0.5, 1.5, 1/3 또는 글자 w=4 h=2 q=1 e=0.5 s=0.25, 점은 뒤에 "." (q. = 1.5)
//   세기: 1~127 (없으면 트랙 기본)
//   미끄러지기: A4:1>C5 (음이 울리는 동안 A4에서 C5로 부드럽게 옮김, 인도 음악의 미인드). 한 음일 때만
//   "|"는 마디 줄입니다. 넣으면 검사기가 마디 길이를 확인합니다.
// 예: "F#5:1 A5:.5 B5:.5 A5:2 | D6:h. r:q"

import { noteToMidi } from "./theory.js";

const LETTER = { w: 4, h: 2, q: 1, e: 0.5, s: 0.25, t: 0.125 };

export function parseDuration(s) {
  s = s.trim();
  let m = /^([whqest])(\.*)$/.exec(s);
  if (m) {
    let v = LETTER[m[1]], add = v;
    for (let i = 0; i < m[2].length; i++) { add /= 2; v += add; }
    return v;
  }
  m = /^(\d+)\/(\d+)$/.exec(s);
  if (m) return Number(m[1]) / Number(m[2]);
  const v = Number(s);
  return Number.isFinite(v) && v > 0 ? v : null;
}

/**
 * @returns {{ notes: {beat, beats, pitches:number[], vel:number|null}[], length:number, barMarks:number[], errors:string[] }}
 */
export function parseMelody(text) {
  const notes = [];
  const errors = [];
  const barMarks = [];
  let pos = 0;
  const toks = String(text || "").replace(/\|/g, " | ").split(/\s+/).filter(Boolean);
  for (const tok of toks) {
    if (tok === "|") { barMarks.push(pos); continue; }
    const m = /^([^:@]+):([^@>]+)(?:>([^@]+))?(?:@(\d+))?$/.exec(tok);
    if (!m) { errors.push(`"${tok}"을 읽지 못했습니다 (예: A5:1, r:.5, A4:1>C5)`); continue; }
    const beats = parseDuration(m[2]);
    if (beats === null) { errors.push(`"${tok}"의 길이를 읽지 못했습니다`); continue; }
    if (m[1].toLowerCase() !== "r") {
      const pitches = m[1].split("+").map(noteToMidi);
      const to = m[3] ? noteToMidi(m[3]) : null;
      if (pitches.some((p) => p === null) || (m[3] && to === null)) { errors.push(`"${tok}"의 음 이름을 읽지 못했습니다`); }
      else if (m[3] && (pitches.length > 1 || Math.abs(to - pitches[0]) > 12)) errors.push(`"${tok}": 미끄러지기는 한 음에서 12반음 안으로만 씁니다`);
      else notes.push({ beat: pos, beats, pitches, vel: m[4] ? Math.min(127, Math.max(1, Number(m[4]))) : null, ...(m[3] && to !== pitches[0] ? { glide: to - pitches[0] } : {}) });
    }
    pos += beats;
  }
  return { notes, length: pos, barMarks, errors };
}

/** 음표 목록 → 글 표기 (생성한 멜로디를 사람이 고칠 수 있게 되돌려 씀) */
export function formatMelody(notes, totalBeats, meter, nameOf) {
  const out = [];
  let pos = 0;
  const fmt = (b) => String(Math.round(b * 1000) / 1000).replace(/^0\./, ".");
  const sorted = [...notes].sort((a, b) => a.beat - b.beat);
  let nextBar = meter;
  const pushRest = (to) => {
    while (pos < to - 1e-9) {
      const end = Math.min(to, nextBar);
      out.push(`r:${fmt(end - pos)}`);
      pos = end;
      if (Math.abs(pos - nextBar) < 1e-9 && pos < totalBeats - 1e-9) { out.push("|"); nextBar += meter; }
    }
  };
  for (const n of sorted) {
    pushRest(n.beat);
    out.push(`${n.pitches.map(nameOf).join("+")}:${fmt(n.beats)}${n.glide ? ">" + nameOf(n.pitches[0] + n.glide) : ""}${n.vel ? "@" + n.vel : ""}`);
    pos = n.beat + n.beats;
    while (pos >= nextBar - 1e-9 && nextBar < totalBeats - 1e-9) { if (Math.abs(pos - nextBar) < 1e-9) out.push("|"); nextBar += meter; }
  }
  pushRest(totalBeats);
  return out.join(" ").replace(/\s+\|\s*$/, "");
}
