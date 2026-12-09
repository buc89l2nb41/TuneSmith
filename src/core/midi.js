// score → 표준 MIDI 파일(형식 1, 4분음표 = 480틱). 흔들림을 넣은 실제 연주 시각을 씁니다.
import { BEND_RANGE, glideSteps } from "./glide.js";

const PPQ = 480;

function vlq(n) {
  const out = [n & 0x7f];
  while ((n >>= 7)) out.unshift((n & 0x7f) | 0x80);
  return out;
}
const text = (s) => [...new TextEncoder().encode(s)];

function chunk(id, bytes) {
  const len = bytes.length;
  return [...text(id), (len >>> 24) & 255, (len >>> 16) & 255, (len >>> 8) & 255, len & 255, ...bytes];
}

function trackBytes(events) {
  events.sort((a, b) => a.tick - b.tick || a.order - b.order);
  const out = [];
  let last = 0;
  for (const e of events) {
    out.push(...vlq(e.tick - last), ...e.data);
    last = e.tick;
  }
  out.push(0, 0xff, 0x2f, 0);
  return out;
}

export function scoreToMidi(score) {
  const song = score.song;
  const spb = 60 / song.bpm;
  const tick = (sec) => Math.max(0, Math.round((sec / spb) * PPQ));
  const usPerBeat = Math.round(spb * 1e6);
  const tracks = [];
  const meta = [
    { tick: 0, order: 0, data: [0xff, 0x03, ...vlq(text(song.title).length), ...text(song.title)] },
    { tick: 0, order: 0, data: [0xff, 0x51, 3, (usPerBeat >> 16) & 255, (usPerBeat >> 8) & 255, usPerBeat & 255] },
    { tick: 0, order: 0, data: [0xff, 0x58, 4, song.meter, 2, 24, 8] },
  ];
  for (const s of score.sections) {
    const name = text(s.name);
    meta.push({ tick: s.start * PPQ, order: 1, data: [0xff, 0x06, ...vlq(name.length), ...name] });
  }
  meta.push({ tick: Math.round(score.beats * PPQ), order: 9, data: [0xff, 0x01, 0] }); // 끝 표시
  tracks.push(trackBytes(meta));
  score.tracks.forEach((t, ti) => {
    const c = t.channel;
    const name = text(`${t.id} (${t.instrument})`);
    const ev = [
      { tick: 0, order: 0, data: [0xff, 0x03, ...vlq(name.length), ...name] },
      ...(t.drums ? [{ tick: 0, order: 1, data: [0xb0 | c, 0, 0] }] : []),
      ...(!t.drums && t.bankMSB ? [{ tick: 0, order: 1, data: [0xb0 | c, 0, t.bankMSB & 127] }] : []),
      { tick: 0, order: 1, data: [0xc0 | c, t.program & 127] },
      { tick: 0, order: 1, data: [0xb0 | c, 7, Math.round(t.volume * 127)] },
      { tick: 0, order: 1, data: [0xb0 | c, 10, Math.max(0, Math.min(127, Math.round(64 + t.pan * 63)))] },
      { tick: 0, order: 1, data: [0xb0 | c, 91, Math.round(t.reverb * 127)] },
    ];
    const glides = !t.drums && score.notes.some((n) => n.track === ti && n.glide);
    if (glides) for (const [cc, v] of [[101, 0], [100, 0], [6, BEND_RANGE], [38, 0], [101, 127], [100, 127]]) ev.push({ tick: 0, order: 1, data: [0xb0 | c, cc, v] });
    const bend = (tk, v) => ev.push({ tick: tk, order: 2.5, data: [0xe0 | c, v & 127, (v >> 7) & 127] });
    for (const n of score.notes) {
      if (n.track !== ti) continue;
      const on = tick(n.t), off = Math.max(on + 1, tick(n.t + n.dur));
      ev.push({ tick: on, order: 3, data: [0x90 | c, n.pitch, n.vel] });
      ev.push({ tick: off, order: 2, data: [0x80 | c, n.pitch, 0] });
      if (glides && n.glide) { for (const st of glideSteps(n.glide, 12)) bend(on + Math.round((off - on) * st.at), st.value); bend(off, 8192); }
    }
    tracks.push(trackBytes(ev));
  });
  const header = chunk("MThd", [0, 1, 0, tracks.length, (PPQ >> 8) & 255, PPQ & 255]);
  return new Uint8Array([...header, ...tracks.flatMap((t) => chunk("MTrk", t))]);
}
