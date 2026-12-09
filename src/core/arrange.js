// 곡 설계 → 음표. 확정적: 같은 곡 설계(시드 포함)면 언제나 같은 음표가 나옵니다.
//
// 결과 score:
//   { song, key, beats, sections:[{name, start, bars, energy}], chords:[{beat, beats, chord}],
//     tracks:[{id, role, instrument, channel, program, bankProgram, kit, ...}],
//     notes:[{track, beat, beats, pitch, vel, t, dur}],   // t·dur = 초 (흔들림·스윙 적용)
//     errors }
import { normalizeSong, totalBeats } from "./schema.js";
import { parseProgression, voiceChord, nearest, midiToName, noteToMidi } from "./theory.js";
import { parseMelody, formatMelody } from "./notation.js";
import { readGlide } from "./glide.js";
import { instrument, KITS, DRUM, resolveBank } from "./instruments.js";
import { stream, pick } from "./rng.js";

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function centerOf(inst, role) {
  const [lo, hi] = inst.range;
  const mid = (lo + hi) / 2;
  if (role === "bass") return clamp(40, lo + 5, hi - 12);
  if (role === "melody") return clamp(Math.round(mid + 4), lo + 7, hi - 7);
  if (role === "counter") return clamp(Math.round(mid - 3), lo + 5, hi - 9);
  return clamp(Math.round(mid), lo + 7, hi - 7);
}

export function arrange(input) {
  const { song, key, errors } = normalizeSong(input);
  const score = { song, key, errors: [...errors], beats: 0, sections: [], chords: [], tracks: [], notes: [], generated: {}, parts: {} };
  if (errors.length || !key) return score;
  const meter = song.meter;
  const spb = 60 / song.bpm;

  // 섹션과 화음을 절대 박 위치로 펼침
  let pos = 0;
  const secChords = {};
  for (const name of Object.keys(song.sections)) {
    const sec = song.sections[name];
    const prog = parseProgression(sec.chords, meter);
    const list = [];
    for (let rep = 0; rep < sec.bars / prog.bars; rep++)
      for (const c of prog.chords) list.push({ beat: (rep * prog.bars + c.bar) * meter + c.beat, beats: c.beats, chord: c.chord });
    secChords[name] = list;
  }
  song.form.forEach((name, fi) => {
    const sec = song.sections[name];
    score.sections.push({ name, index: fi, start: pos, bars: sec.bars, energy: sec.energy });
    for (const c of secChords[name]) score.chords.push({ beat: pos + c.beat, beats: c.beats, chord: c.chord, section: fi });
    pos += sec.bars * meter;
  });
  score.beats = pos;

  // 채널 배정
  let ch = 0;
  for (const t of song.tracks) {
    const inst = instrument(t.instrument);
    let channel;
    if (t.role === "drums") channel = 9;
    else { if (ch === 9) ch++; channel = ch++; }
    const { bank } = resolveBank(t, song);
    score.tracks.push({
      id: t.id, role: t.role, style: t.style, instrument: t.instrument, ko: inst.ko, family: inst.family,
      channel, program: t.role === "drums" ? KITS[t.kit].program : inst.program, bankMSB: t.role === "drums" ? 0 : inst.bankMSB || 0, drums: t.role === "drums",
      bank, volume: t.volume, pan: t.pan, reverb: t.reverb ?? song.reverb * (t.role === "drums" ? 0.5 : t.role === "bass" ? 0.3 : 1),
      range: inst.range, mute: t.mute,
    });
  }

  // 트랙별 음표 만들기 (섹션 이름마다 한 번 만들고, form에서 같은 섹션은 같은 음표를 재사용)
  song.tracks.forEach((t, ti) => {
    const info = score.tracks[ti];
    const inst = instrument(t.instrument);
    const cache = {};
    score.generated[t.id] = {};
    score.parts[t.id] = {};
    score.sections.forEach((S, si) => {
      if (t.in && !t.in.includes(S.name)) return;
      const nextName = song.form[si + 1] ?? (song.loop ? song.form[0] : null);
      const cacheKey = S.name + (nextName === S.name ? "" : ":" + nextName); // 필인은 다음 섹션에 따라 달라짐
      if (!cache[cacheKey]) {
        const ctx = {
          song, key, meter, sec: song.sections[S.name], name: S.name, energy: S.energy, chords: secChords[S.name],
          bars: S.bars, inst, center: centerOf(inst, t.role) + 12 * t.octave, r: stream(song.seed, `${t.id}/${S.name}`),
          track: t, isLast: si === score.sections.length - 1, nextDiffers: nextName !== S.name, nextName,
          firstOfLoop: si === 0,
        };
        const notes = generate(t, ctx, score.errors);
        cache[cacheKey] = notes;
        // 피아노롤에서 고칠 수 있게 섹션마다 음표 목록을 내보냄. 길이는 실제로 울리는 길이(레가토·줄 긁기 어긋남을 녹여 넣음)라서
        // 이 목록을 그대로 notes에 넣으면(레가토 1로 연주) 같은 음 길이가 나옵니다.
        if (!score.parts[t.id][S.name]) score.parts[t.id][S.name] = notes.map((n) => {
          const off = (n.strum || 0) / spb;
          const len = Math.max(1 / 64, n.beats * (n.legato ?? 0.92) - off);
          return [round4(n.beat + off), round4(len), n.pitch, n.vel];
        });
        if ((t.role === "melody" || t.role === "counter") && !score.generated[t.id][S.name]) {
          score.generated[t.id][S.name] = t.notes[S.name] ? null : formatMelody(
            notes.map((n) => ({ beat: n.beat, beats: n.beats, pitches: [n.pitch], vel: null })),
            S.bars * meter, meter, (p) => midiToName(p, key.flats));
        }
      }
      for (const n of cache[cacheKey]) score.notes.push({ ...n, track: ti, beat: n.beat + S.start, section: si });
    });
  });

  // 시간(초)으로 바꾸며 스윙·흔들림 적용
  for (const n of score.notes) {
    const tr = song.tracks[n.track];
    const r = stream(song.seed, `h/${tr.id}/${n.beat.toFixed(4)}/${n.pitch}`);
    let beat = n.beat;
    let beats = n.beats;
    if (song.swing > 0) {
      const frac = beat - Math.floor(beat);
      if (Math.abs(frac - 0.5) < 1e-6) { beat += song.swing / 6; beats -= song.swing / 6; }
      const endFrac = (n.beat + n.beats) % 1;
      if (Math.abs(endFrac - 0.5) < 1e-6) beats += song.swing / 6;
    }
    const h = song.humanize;
    const jitter = tr.role === "drums" ? 0.004 : 0.009;
    const tOff = n.noJitter ? 0 : (r() - 0.5) * 2 * jitter * h;
    n.t = beat * spb + tOff + (n.strum || 0);
    n.dur = Math.max(0.03, beats * spb * (n.legato ?? 0.92) - (n.strum || 0));
    const vj = Math.round((r() - 0.5) * 2 * 7 * h);
    n.vel = clamp(Math.round(n.vel + vj), 1, 127);
    delete n.strum; delete n.legato; delete n.noJitter;
  }
  score.notes.sort((a, b) => a.t - b.t || a.track - b.track || a.pitch - b.pitch);
  score.seconds = score.beats * spb;
  return score;
}

// ---------------------------------------------------------------- 역할별 생성기

function baseVel(ctx, lo = 55, span = 45) {
  const v = ctx.track.velocity ?? lo + span * ctx.energy;
  return clamp(Math.round(v), 1, 127);
}

const round4 = (v) => Math.round(v * 10000) / 10000;

/** 사람이 적은 음표: 글 표기(문자열) 또는 [[박, 길이, 음, 세기], ...]. 드럼이 아니면 트랙 octave만큼 옮김 */
function explicitNotes(t, ctx, errors, vel) {
  const v = t.notes[ctx.name];
  const shift = t.role === "drums" ? 0 : 12 * t.octave;
  const out = [];
  if (Array.isArray(v)) {
    for (const e of v) {
      const p = typeof e[2] === "number" ? e[2] : noteToMidi(String(e[2]));
      if (p === null || !(+e[1] > 0)) continue;
      const pitch = typeof e[2] === "number" ? p : p + shift; // 숫자 음은 그대로(피아노롤이 쓰는 형식), 이름은 octave 적용
      const glide = t.role === "drums" ? null : readGlide(e[4]);
      out.push({ beat: +e[0], beats: +e[1], pitch, vel: clamp(Math.round(e[3] ?? vel), 1, 127), legato: 1, ...(glide ? { glide } : {}) });
    }
    return out;
  }
  const m = parseMelody(v);
  for (const e of m.errors) errors.push(`${t.id}/${ctx.name}: ${e}`);
  for (const n of m.notes) for (const p of n.pitches) {
    const glide = t.role === "drums" ? null : readGlide(n.glide);
    out.push({ beat: n.beat, beats: n.beats, pitch: p + shift, vel: n.vel ?? vel, ...(glide ? { glide, legato: 1 } : {}) });
  }
  return out;
}

function generate(t, ctx, errors) {
  if (t.notes[ctx.name] && t.role !== "melody") return explicitNotes(t, ctx, errors, baseVel(ctx, 60, 40));
  switch (t.role) {
    case "melody": return melody(t, ctx, errors);
    case "counter": return counter(ctx);
    case "pad": return pad(ctx);
    case "chords": return chords(ctx);
    case "arpeggio": return arpeggio(ctx);
    case "strum": return strum(ctx);
    case "bass": return bass(ctx);
    case "drums": return drums(ctx);
    case "ostinato": return ostinato(ctx);
  }
  return [];
}

const chordAt = (ctx, beat) => {
  let c = ctx.chords[0];
  for (const x of ctx.chords) if (x.beat <= beat + 1e-9) c = x;
  return c;
};

function pad(ctx) {
  const out = [];
  const [lo, hi] = ctx.inst.range;
  let prev = null;
  const vel = baseVel(ctx, 45, 40);
  const n = ctx.energy > 0.7 ? 4 : 3;
  for (const c of ctx.chords) {
    const v = voiceChord(c.chord, ctx.center, n, Math.max(lo, ctx.center - 12), Math.min(hi, ctx.center + 12), prev);
    prev = v;
    if (ctx.track.style === "pulse8") {
      for (let b = 0; b < c.beats; b += 0.5) for (const p of v) out.push({ beat: c.beat + b, beats: 0.5, pitch: p, vel: vel - (b % 1 ? 10 : 0), legato: 0.7 });
    } else {
      for (const p of v) out.push({ beat: c.beat, beats: c.beats, pitch: p, vel, legato: 1.0, noJitter: true });
    }
  }
  return out;
}

function chords(ctx) {
  const out = [];
  const [lo, hi] = ctx.inst.range;
  const style = ctx.track.style;
  const vel = baseVel(ctx, 50, 40);
  let prev = null;
  for (const c of ctx.chords) {
    const v = voiceChord(c.chord, ctx.center, 3 + (ctx.energy > 0.6 ? 1 : 0), Math.max(lo, ctx.center - 10), Math.min(hi, ctx.center + 12), prev);
    prev = v;
    const bassNote = nearest(c.chord.bass, ctx.center - 19, Math.max(lo, 28), ctx.center - 8);
    const hit = (b, len, vv = vel, withBass = false, notes = v) => {
      for (const p of notes) out.push({ beat: c.beat + b, beats: len, pitch: p, vel: vv });
      if (withBass && bassNote !== null) out.push({ beat: c.beat + b, beats: len, pitch: bassNote, vel: vv + 4 });
    };
    if (style === "block") {
      hit(0, c.beats, vel, true);
    } else if (style === "pulse") {
      for (let b = 0; b < c.beats; b += 1) hit(b, 1, b === 0 ? vel + 6 : vel - 6, b === 0);
    } else if (style === "ballad") {
      if (bassNote !== null) out.push({ beat: c.beat, beats: c.beats, pitch: bassNote, vel: vel + 4 });
      if (bassNote !== null && c.beats >= 2) out.push({ beat: c.beat + 1, beats: c.beats - 1, pitch: bassNote + 7, vel: vel - 10 });
      hit(Math.min(1, c.beats / 2), c.beats - Math.min(1, c.beats / 2), vel - 4, false);
    } else if (style === "waltz") {
      if (bassNote !== null) out.push({ beat: c.beat, beats: 1, pitch: bassNote, vel: vel + 4 });
      for (let b = 1; b < c.beats; b++) hit(b, 0.9, vel - 8);
    } else if (style === "offbeat") {
      for (let b = 0.5; b < c.beats; b += 1) hit(b, 0.35, vel);
    } else if (style === "stab") {
      hit(0, 0.4, vel + 8, true);
      if (c.beats >= 3) hit(c.beats - 1.5, 0.4, vel);
    }
  }
  return out;
}

function arpeggio(ctx) {
  const out = [];
  const [lo, hi] = ctx.inst.range;
  const style = ctx.track.style;
  const vel = baseVel(ctx, 50, 35);
  const step = style === "up16" || style === "harp" ? 0.25 : 0.5;
  for (const c of ctx.chords) {
    const base = voiceChord(c.chord, ctx.center - 5, 3, Math.max(lo, ctx.center - 14), Math.min(hi, ctx.center + 10), null);
    let seq;
    if (style === "broken8") {
      const root = nearest(c.chord.bass, ctx.center - 12, lo, hi);
      const fifth = nearest((c.chord.root + 7) % 12, root + 7, lo, hi);
      const third = c.chord.tones[1] !== undefined ? nearest(c.chord.tones[1], root + 16, lo, hi) : root + 12;
      seq = [root, fifth, root + 12, third, root + 12, fifth];
      if (seq.some((p) => p === null || p > hi)) seq = [...base, base[0] + 12];
    } else if (style === "harp") {
      seq = [...base, ...base.map((p) => p + 12)].filter((p) => p <= hi);
      seq = [...seq, ...seq.slice(1, -1).reverse()];
    } else {
      seq = [...base, base[0] + 12].filter((p) => p <= hi);
      if (style === "updown8") seq = [...seq, ...seq.slice(1, -1).reverse()];
    }
    let i = 0;
    for (let b = 0; b < c.beats - 1e-9; b += step) {
      const p = seq[i++ % seq.length];
      const accent = Math.abs(b % 1) < 1e-9 ? 6 : 0;
      out.push({ beat: c.beat + b, beats: step * (style === "harp" ? 3 : 1.6), pitch: p, vel: vel + accent, legato: 1 });
    }
  }
  return out;
}

/** 기타 보이싱: 낮은 근음부터 화음 음을 5~6줄처럼 넓게 쌓기 */
function guitarVoicing(chord, lo, hi) {
  const root = nearest(chord.bass, 45, Math.max(lo, 40), 52);
  const voices = [root];
  const order = [7, 12, 4 + 12, 7 + 12, 24].map((iv) => iv);
  const tones = chord.tones;
  // 근음 위로 화음 구성음을 차례로(간격 3~7반음) 쌓음
  let cur = root;
  while (voices.length < 6) {
    let next = null;
    for (let n = cur + 3; n <= cur + 7; n++) if (tones.includes(n % 12)) { next = n; break; }
    if (next === null || next > Math.min(hi, 76)) break;
    voices.push(next);
    cur = next;
  }
  void order;
  return voices;
}

function strum(ctx) {
  const out = [];
  const [lo, hi] = ctx.inst.range;
  const style = ctx.track.style;
  const vel = baseVel(ctx, 55, 35);
  const spb = 60 / ctx.song.bpm;
  // 줄 사이 시간(초): 다운은 낮은 줄 → 높은 줄
  const gap = 0.012 + 0.008 * (1 - ctx.energy);
  const stroke = (c, b, len, dir, vv, strings) => {
    const v = guitarVoicing(c.chord, lo, hi);
    const use = strings === "top" ? v.slice(-4) : strings === "low" ? v.slice(0, 3) : v;
    const ord = dir === "D" ? use : [...use].reverse();
    ord.forEach((p, k) => out.push({ beat: c.beat + b, beats: len, pitch: p, vel: vv - (dir === "U" ? 10 : 0) - k, strum: k * gap * (dir === "U" ? 0.7 : 1), legato: 0.98 }));
  };
  const patterns = {
    folk: [[0, "D"], [1, "D"], [1.5, "U"], [2.5, "U"], [3, "D"], [3.5, "U"]],
    pop8: [[0, "D"], [0.5, "U"], [1, "D"], [1.5, "U"], [2, "D"], [2.5, "U"], [3, "D"], [3.5, "U"]],
    ballad: [[0, "D"], [2, "D"]],
    waltz: [[0, "D"], [1, "D"], [1.5, "U"], [2, "D"], [2.5, "U"]],
    power8: [[0, "D"], [0.5, "D"], [1, "D"], [1.5, "D"], [2, "D"], [2.5, "D"], [3, "D"], [3.5, "D"]],
    funk16: [[0, "D"], [0.75, "U"], [1.25, "U"], [1.5, "D"], [2.5, "D"], [2.75, "U"], [3.25, "U"], [3.5, "D"]],
  };
  for (const c of ctx.chords) {
    if (style === "fingerpick") {
      const v = guitarVoicing(c.chord, lo, hi);
      const root = v[0], alt = v[1] ?? root + 7;
      for (let b = 0; b < c.beats - 1e-9; b += 0.5) {
        const onBeat = Math.abs(b % 1) < 1e-9;
        const p = onBeat ? (Math.floor(b) % 2 === 0 ? root : alt) : v[2 + (Math.floor(b * 2) % Math.max(1, v.length - 2))] ?? v[v.length - 1];
        out.push({ beat: c.beat + b, beats: 1.5, pitch: p, vel: vel - (onBeat ? 0 : 8), legato: 1 });
      }
      continue;
    }
    const pat = (patterns[style] || patterns.folk).filter(([b]) => b < c.beats - 1e-9);
    pat.forEach(([b, dir], i) => {
      const nextB = pat[i + 1] ? pat[i + 1][0] : c.beats;
      const len = style === "power8" ? 0.45 : style === "funk16" ? 0.15 : nextB - b;
      stroke(c, b, len, dir, vel + (Math.abs(b % 1) < 1e-9 ? 4 : 0), style === "power8" ? "low" : dir === "U" || style === "funk16" ? "top" : "all");
    });
  }
  void spb;
  return out;
}

function bass(ctx) {
  const out = [];
  const [lo, hi] = ctx.inst.range;
  const style = ctx.track.style;
  const vel = baseVel(ctx, 70, 30);
  const tgt = ctx.center;
  const scale = ctx.key.scale;
  ctx.chords.forEach((c, i) => {
    const root = nearest(c.chord.bass, tgt, lo, Math.min(hi, tgt + 9));
    const fifth = nearest((c.chord.root + 7) % 12, root + (root + 7 <= Math.min(hi, tgt + 12) ? 7 : -5), lo, hi);
    const note = (b, len, p, vv = vel) => out.push({ beat: c.beat + b, beats: len, pitch: p, vel: vv });
    if (style === "root") note(0, c.beats, root);
    else if (style === "root8") for (let b = 0; b < c.beats - 1e-9; b += 0.5) note(b, 0.45, root, vel - (b % 1 ? 8 : 0));
    else if (style === "octave") for (let b = 0; b < c.beats - 1e-9; b += 0.5) note(b, 0.45, b % 1 ? (root + 12 <= hi ? root + 12 : root) : root);
    else if (style === "root5") {
      note(0, Math.min(2, c.beats), root);
      if (c.beats >= 3) note(2, c.beats - 2, fifth, vel - 6);
    } else if (style === "syncop") {
      note(0, 1.5, root);
      if (c.beats >= 3) note(1.5, 1.5, root, vel - 8);
      if (c.beats >= 4) note(3, 1, fifth, vel - 4);
    } else if (style === "sub") {
      // 808식 긴 저음: 킥 자리(0, 1.5, 2.5박)에 근음을 길게, 마디 끝에 옥타브 위로 한 번
      const low = nearest(c.chord.bass, lo + 7, lo, hi);
      const hits = [[0, 1.4], [1.5, 0.9], [2.5, 1.0], [3.5, 0.45]].filter(([b]) => b < c.beats - 1e-9);
      hits.forEach(([b, len], k) => note(b, Math.min(len, c.beats - b), k === 3 && low + 12 <= hi ? low + 12 : low, vel - (k ? 6 : 0)));
    } else if (style === "funk") {
      // 16분 당김음 베이스: 근음·옥타브·5도를 짧게 튕김
      const oct = root + 12 <= hi ? root + 12 : root;
      const hits = [[0, 0.4, root, 0], [0.75, 0.2, oct, -10], [1.5, 0.4, root, -4], [2.25, 0.2, root, -12], [2.5, 0.4, fifth, -4], [3.25, 0.2, oct, -10], [3.5, 0.4, root, -6]];
      for (const [b, len, p, dv] of hits) if (b < c.beats - 1e-9) note(b, len, p, vel + dv);
    } else if (style === "walking") {
      const next = ctx.chords[i + 1] || ctx.chords[0];
      const nextRoot = nearest(next.chord.bass, root, lo, hi);
      const steps = Math.round(c.beats);
      for (let b = 0; b < steps; b++) {
        let p;
        if (b === 0) p = root;
        else if (b === steps - 1) p = nextRoot + (nextRoot > root ? -1 : 1); // 반음 접근
        else {
          const tone = c.chord.tones[b % c.chord.tones.length];
          p = nearest(tone, root + (b * 3), lo, hi);
          if (!scale.includes(p % 12) && !c.chord.tones.includes(p % 12)) p = root + 7;
        }
        note(b, 1, clamp(p, lo, hi), vel - (b ? 6 : 0));
      }
    }
  });
  return out;
}

// 드럼 패턴: 16분 칸(한 마디 meter*4칸). 글자: x=셈 o=약 r=32분 두 번(롤) . =없음
const DRUMS = {
  pop: { kick: "x.......x.x.....", snare: "....x.......x...", hihat: "x.o.x.o.x.o.x.o." },
  rock: { kick: "x.....x.x.......", snare: "....x.......x...", hihat: "x.x.x.x.x.x.x.x." },
  halftime: { kick: "x.........x.....", snare: "........x.......", hihat: "x.o.x.o.x.o.x.o." },
  four: { kick: "x...x...x...x...", clap: "....x.......x...", open_hat: "..x...x...x...x.", hihat: "o.....o.....o..." },
  shuffle: { kick: "x.......x.......", snare: "....x.......x...", hihat: "x..ox..ox..ox..o" },
  brush: { kick: "x...........x...", ride: "x...x.ox....x.ox", pedal_hat: "....x.......x..." },
  march: { kick: "x.......x.......", snare: "x.ooxooox.ooxoxo" },
  tribal: { floor_tom: "x..x..x.x..x..x.", low_tom: "....x.......x.o.", kick: "x.......x.x....." },
  light: { kick: "x.........x.....", shaker: "x.o.x.o.x.o.x.o.", tambourine: "....x.......x..." },
  orchestral: { kick: "x...............", snare: "................" },
  boombap: { kick: "x......x..x.....", snare: "....x.......x..o", hihat: "x.o.x.o.x.o.x.oo" },
  trap: { kick: "x.....x...x.x...", clap: "........x.......", hihat: "x.x.x.x.xrx.x.rr", open_hat: "..............x." },
  lofi: { kick: "x.....x...x.....", rim: "....x.......x...", hihat: "x.o.x.o.x.o.xoo." },
  funk: { kick: "x.....x...x..x..", snare: "....x..o.o..x..o", hihat: "xoxoxoxoxoxoxoxo" },
};
// 인도 장단(탈): 볼(bol, 입으로 외는 북 소리) → 타블라 건반. 다 = 게(바얀) + 나(다얀), 딘 = 게 + 툰, 틴 = 툰만, 타 = 나.
// 대문자 볼은 세게, 소문자는 약하게. 한 장단이 여러 마디에 걸치면 마디를 이어서 셉니다(SPAN).
const BOL = { dha: ["ghe", "na"], dhin: ["ghe", "tun"], dhi: ["ghe", "tun"], tin: ["tun"], ta: ["na"], na: ["na"], ge: ["ghe"], ke: ["ke"], ka: ["ke"], ti: ["te"], te: ["te"], re: ["re"], tun: ["tun"] };
function taal(bols, cellsPerMatra) {
  const list = bols.split(/\s+/).filter((b) => b !== "|");
  const lines = {};
  list.forEach((b, m) => {
    if (b === "-") return;
    for (const drum of BOL[b.toLowerCase()] || []) {
      lines[drum] ||= Array(list.length * cellsPerMatra).fill(".");
      lines[drum][m * cellsPerMatra] = b[0] === b[0].toUpperCase() ? "x" : "o";
    }
  });
  return Object.fromEntries(Object.entries(lines).map(([k, v]) => [k, v.join("")]));
}
Object.assign(DRUMS, {
  // 케흐르와 8박: 한 마디(4/4)에 8분음표 8개
  keherwa: taal("Dha ge na ti | Na ka Dhi na", 2),
  // 다드라 6박: 3/4 한 마디에 8분음표 6개
  dadra: taal("Dha Dhi na | Dha ti na", 2),
  // 틴탈 16박: 4분음표 하나가 한 박, 네 마디에 걸쳐 한 바퀴. 셋째 묶음(칼리)은 바얀 없이
  teentaal: taal("Dha Dhin dhin Dha | Dha Dhin dhin Dha | Dha Tin tin Ta | Ta Dhin dhin Dha", 4),
  // 돌락풍 차알(8분 흔들림): 큰 북·작은 북
  chaal: { dholak_big: "x.....x.x.....o.", dholak_small: "..x.o...o.x.o.x.", dholak_small_hand: "...o.......o...." },
});
DRUMS.teentaal.manjira = "x" + ".".repeat(63);
const SPAN = new Set(["teentaal"]);
const INDIAN = new Set(["keherwa", "dadra", "teentaal", "chaal"]);
// 필인을 넣지 않는 스타일, 첫 박 크래시를 넣지 않는 스타일, 하이햇을 16분으로 더 채우지 않는 스타일
const NO_FILL = new Set(["light", "orchestral", "lofi", ...INDIAN]);
const NO_CRASH = new Set(["light", "brush", "orchestral", "lofi", "trap", ...INDIAN]);
const NO_DOUBLE = new Set(["shuffle", "trap", "funk", "boombap", ...INDIAN]);

function drums(ctx) {
  const out = [];
  const style = ctx.track.style;
  const pat = DRUMS[style] || DRUMS.pop;
  const cells = ctx.meter * 4;
  const vel = baseVel(ctx, 70, 35);
  const e = ctx.energy;
  for (let bar = 0; bar < ctx.bars; bar++) {
    const lastBar = bar === ctx.bars - 1;
    const fill = lastBar && (ctx.nextDiffers || ctx.isLast) && e >= 0.45 && !NO_FILL.has(style);
    for (const [drum, line] of Object.entries(pat)) {
      for (let i = 0; i < cells; i++) {
        if (fill && i >= cells - 4) continue;
        const ch = line[(SPAN.has(style) ? bar * cells + i : i) % line.length];
        if (ch === ".") continue;
        // 기운이 낮으면 약한 타를 빼고, 높으면 16분 하이햇을 더함
        if (ch === "o" && e < 0.35) continue;
        let v = ch === "x" ? vel : vel - 22;
        if (drum === "hihat" || drum === "shaker" || drum === "manjira") v -= 12;
        if (ch === "r") {
          // 롤: 32분 두 번 (기운이 낮으면 한 번만)
          v = vel - 26;
          out.push({ beat: bar * ctx.meter + i / 4, beats: 0.125, pitch: DRUM[drum], vel: v, legato: 1 });
          if (e >= 0.35) out.push({ beat: bar * ctx.meter + i / 4 + 0.125, beats: 0.125, pitch: DRUM[drum], vel: v - 6, legato: 1 });
          continue;
        }
        out.push({ beat: bar * ctx.meter + i / 4, beats: 0.25, pitch: DRUM[drum], vel: v, legato: 1 });
      }
      if (drum === "hihat" && e > 0.8 && !NO_DOUBLE.has(style))
        for (let i = 1; i < cells; i += 2) if (!(fill && i >= cells - 4)) out.push({ beat: bar * ctx.meter + i / 4, beats: 0.25, pitch: DRUM.hihat, vel: vel - 34, legato: 1 });
    }
    if (fill) {
      const toms = [DRUM.high_tom, DRUM.high_tom, DRUM.mid_tom, DRUM.mid_tom, DRUM.low_tom, DRUM.floor_tom];
      const n = e > 0.75 ? 4 : 2;
      for (let k = 0; k < 4; k++) {
        if (n === 2 && k % 2) continue;
        out.push({ beat: bar * ctx.meter + ctx.meter - 1 + k * 0.25, beats: 0.25, pitch: style === "march" ? DRUM.snare : toms[Math.min(toms.length - 1, k + 1)], vel: vel - 6 + k * 3, legato: 1 });
      }
    }
    if (style === "orchestral") {
      if (bar === 0) out.push({ beat: 0, beats: 2, pitch: DRUM.crash, vel: vel - 10, legato: 1 });
      if (lastBar && e > 0.5) for (let k = 0; k < 8; k++) out.push({ beat: bar * ctx.meter + ctx.meter - 2 + k * 0.25, beats: 0.25, pitch: DRUM.snare, vel: vel - 30 + k * 4, legato: 1 });
    }
  }
  // 섹션 첫 박 크래시 (기운이 있을 때)
  if (e >= 0.55 && !NO_CRASH.has(style)) out.push({ beat: 0, beats: 1, pitch: DRUM.crash, vel: vel - 8, legato: 1 });
  return out;
}

function ostinato(ctx) {
  const out = [];
  const [lo, hi] = ctx.inst.range;
  const step = ctx.track.style === "16th" ? 0.25 : 0.5;
  const vel = baseVel(ctx, 55, 35);
  for (const c of ctx.chords) {
    const root = nearest(c.chord.root, ctx.center, lo, hi);
    const fifth = nearest((c.chord.root + 7) % 12, root + 7, lo, hi);
    const seq = [root, root, fifth, root, root + 12 <= hi ? root + 12 : root, root, fifth, root];
    let i = 0;
    for (let b = 0; b < c.beats - 1e-9; b += step) out.push({ beat: c.beat + b, beats: step, pitch: seq[i++ % seq.length], vel: vel + (Math.abs(b % 1) < 1e-9 ? 8 : 0), legato: 0.6 });
  }
  return out;
}

// ---------------------------------------------------------------- 멜로디

const CELLS = {
  4: [[1, 1, 1, 1], [1.5, 0.5, 1, 1], [0.5, 0.5, 1, 2], [1, 0.5, 0.5, 2], [2, 1, 1], [0.5, 0.5, 0.5, 0.5, 1, 1], [1, 1, 2], [1.5, 0.5, 2], [0.5, 1, 0.5, 2]],
  3: [[1, 1, 1], [2, 1], [1.5, 0.5, 1], [0.5, 0.5, 1, 1], [1, 0.5, 0.5, 1]],
};
const ENDS = { 4: [[2, 2], [3, 1], [4], [1, 3]], 3: [[3], [2, 1], [1, 2]] };

function cellsFor(meter) {
  if (CELLS[meter]) return { cells: CELLS[meter], ends: ENDS[meter] };
  // 그 밖의 박자: 1박씩
  return { cells: [Array(meter).fill(1)], ends: [[meter]] };
}

function melody(t, ctx, errors) {
  const vel = baseVel(ctx, 70, 30);
  if (t.notes[ctx.name]) return explicitNotes(t, ctx, errors, vel);
  return genMelody(ctx, vel);
}

/** 모티프 기반 멜로디: 4마디 악구, 1·2마디 같은 리듬, 3마디 변화, 4마디 마침. 강박은 화음 음, 약박은 음계 경과음. */
function genMelody(ctx, vel) {
  const { r, meter, key } = ctx;
  const [lo, hi] = ctx.inst.range;
  const { cells, ends } = cellsFor(meter);
  const busy = ctx.energy;
  const pickCell = () => {
    const pool = cells.filter((c) => (busy < 0.4 ? c.length <= 3 : busy > 0.7 ? c.length >= 3 : true));
    return pick(r, pool.length ? pool : cells);
  };
  const phraseBars = ctx.bars >= 4 ? 4 : ctx.bars;
  const cellA = pickCell(), cellB = pickCell(), end = pick(r, ends);
  const scaleNotes = [];
  for (let n = lo; n <= hi; n++) if (key.scale.includes(n % 12)) scaleNotes.push(n);
  const center = ctx.center;
  const out = [];
  let prev = center;
  let dir = r() < 0.5 ? 1 : -1;
  const phrases = Math.ceil(ctx.bars / phraseBars);
  let phrase1 = null; // 첫 악구 [ {bar, b, len, degreeShift} ] 를 두 번째 악구가 반복(시퀀스)
  for (let ph = 0; ph < phrases; ph++) {
    const startBar = ph * phraseBars;
    const rhythm = [];
    for (let k = 0; k < phraseBars && startBar + k < ctx.bars; k++) {
      const isEnd = k === phraseBars - 1 || startBar + k === ctx.bars - 1;
      const cell = isEnd ? end : k === 2 ? cellB : cellA;
      let b = 0;
      for (const len of cell) { rhythm.push({ beat: (startBar + k) * meter + b, len, strong: b === 0 || (meter === 4 && b === 2), end: isEnd && b + len >= meter - 1e-9 }); b += len; }
    }
    // 마지막 악구 끝 음의 한 박을 쉼으로(숨 쉬기)
    const repeatFrom = ph % 2 === 1 && phrase1 && r() < 0.7;
    rhythm.forEach((nt, idx) => {
      const c = chordAt(ctx, nt.beat).chord;
      let p;
      if (repeatFrom && phrase1[idx] !== undefined) {
        // 앞 악구 윤곽을 따라가되 지금 화음에 맞춤
        const target = phrase1[idx] + (prev - phrase1[Math.max(0, idx - 1)]) * 0;
        p = nt.strong ? nearestChordTone(c, target, lo, hi) : nearestScale(scaleNotes, target);
      } else if (nt.end) {
        const fin = ph === phrases - 1 ? key.tonic : c.tones[r() < 0.6 ? 0 : 1];
        p = nearest(fin, prev, Math.max(lo, center - 9), Math.min(hi, center + 9));
      } else if (nt.strong) {
        const target = prev + dir * (1 + Math.floor(r() * 4));
        p = nearestChordTone(c, target, Math.max(lo, center - 10), Math.min(hi, center + 10));
      } else {
        const i = scaleNotes.indexOf(nearestScale(scaleNotes, prev));
        const st = dir * (r() < 0.75 ? 1 : 2);
        p = scaleNotes[clamp(i + st, 0, scaleNotes.length - 1)];
      }
      if (p === null || p === undefined) p = prev;
      // 9반음보다 크게 뛰면 옥타브를 옮겨 앞 음 가까이로 (음역 안에서)
      while (p - prev > 9 && p - 12 >= lo) p -= 12;
      while (prev - p > 9 && p + 12 <= hi) p += 12;
      if (p > center + 8) dir = -1;
      else if (p < center - 8) dir = 1;
      else if (r() < 0.25) dir = -dir;
      prev = p;
      nt.pitch = p;
    });
    if (ph === 0) phrase1 = rhythm.map((n) => n.pitch);
    rhythm.forEach((nt) => {
      const len = nt.end ? Math.max(0.5, nt.len - (nt.len >= 2 ? 0.5 : 0)) : nt.len;
      out.push({ beat: nt.beat, beats: len, pitch: nt.pitch, vel: vel + (nt.strong ? 6 : 0) });
    });
  }
  return out;
}

function nearestChordTone(chord, target, lo, hi) {
  let best = null;
  for (const tone of chord.tones) {
    const n = nearest(tone, target, lo, hi);
    if (n !== null && (best === null || Math.abs(n - target) < Math.abs(best - target))) best = n;
  }
  return best;
}
function nearestScale(scaleNotes, target) {
  return scaleNotes.reduce((a, b) => (Math.abs(b - target) < Math.abs(a - target) ? b : a), scaleNotes[0]);
}

/** 대선율: 화음의 3음·7음 위주로 한 화음에 한두 음, 부드럽게 이어짐 */
function counter(ctx) {
  const out = [];
  const [lo, hi] = ctx.inst.range;
  const vel = baseVel(ctx, 50, 30);
  let prev = ctx.center;
  for (const c of ctx.chords) {
    const tones = c.chord.tones.length > 3 ? [c.chord.tones[1], c.chord.tones[3]] : [c.chord.tones[1], c.chord.tones[2]];
    const split = c.beats >= 4 && ctx.energy > 0.5;
    const parts = split ? [[0, c.beats / 2], [c.beats / 2, c.beats / 2]] : [[0, c.beats]];
    parts.forEach(([b, len], k) => {
      const p = nearest(tones[k % tones.length], prev, Math.max(lo, ctx.center - 8), Math.min(hi, ctx.center + 8));
      if (p === null) return;
      out.push({ beat: c.beat + b, beats: len, pitch: p, vel, legato: 0.98 });
      prev = p;
    });
  }
  return out;
}

export { totalBeats };
