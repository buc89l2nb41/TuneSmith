// score → PCM. spessasynth_core로 사운드폰트 샘플을 연주합니다. 파일 입출력 없음(사운드폰트는 받아서 씀).
//
// 루프 곡은 곡을 두 번 이어서 연주하고 두 번째 바퀴만 잘라 냅니다.
// 그러면 첫 바퀴 끝에서 이어진 잔향·꼬리가 두 번째 바퀴 앞에 들어가서, 반복할 때 이음매가 이어집니다.
import { SpessaSynthProcessor } from "spessasynth_core";
import { BEND_RANGE, glideSteps } from "../core/glide.js";

export const SAMPLE_RATE = 44100;
const BLOCK = 128;

/** 같은 채널·같은 음이 겹치면 앞 음을 뒤 음 시작 직전에 끝냄 (noteOff가 새 음을 끊지 않게) */
function toEvents(notes, tracks, sr) {
  const ev = [];
  const last = new Map();
  for (const n of notes) {
    const tr = tracks[n.track];
    if (tr.mute) continue;
    // 바퀴마다 정확히 N샘플씩 밀어서(소수 반올림 차이 없이) 바퀴끼리 같은 샘플 위치에 놓습니다
    const on = Math.max(0, Math.round(n.t * sr) + (n.shift || 0));
    let off = Math.max(on + 1, Math.round((n.t + n.dur) * sr) + (n.shift || 0));
    const k = `${tr.bank}/${tr.channel}/${n.pitch}`;
    const prev = last.get(k);
    if (prev && prev.off >= on) prev.off = Math.max(prev.on + 1, on - 1);
    const e = { on, off, bank: tr.bank, ch: tr.channel, pitch: n.pitch, vel: n.vel, glide: tr.drums ? null : n.glide };
    last.set(k, e);
    ev.push(e);
  }
  const flat = [];
  for (const e of ev) {
    flat.push({ s: e.on, type: 1, bank: e.bank, ch: e.ch, pitch: e.pitch, vel: e.vel });
    flat.push({ s: e.off, type: 0, bank: e.bank, ch: e.ch, pitch: e.pitch });
    // 미끄러지는 음: 음 길이의 from~until 사이에 벤드를 조금씩, 끝나면 가운데로 (type 0.5 = 같은 샘플에서 끄기 뒤·켜기 앞)
    if (e.glide) {
      const len = e.off - e.on;
      for (const st of glideSteps(e.glide)) flat.push({ s: e.on + Math.round(len * st.at), type: 0.5, bank: e.bank, ch: e.ch, bend: st.value });
      flat.push({ s: e.off, type: 0.5, bank: e.bank, ch: e.ch, bend: 8192 });
    }
  }
  flat.sort((a, b) => a.s - b.s || a.type - b.type);
  return flat;
}

function setupSynth(bank, tracks, bankName, sr, effects, glideChannels = new Set()) {
  const synth = new SpessaSynthProcessor(sr, { effectsEnabled: effects, eventsEnabled: false });
  synth.soundBankManager.addSoundBank(bank, bankName);
  for (const t of tracks) {
    if (t.bank !== bankName) continue;
    if (!t.drums && t.bankMSB) synth.controllerChange(t.channel, 0, t.bankMSB); // 변형 음색: 뱅크 고르기
    synth.programChange(t.channel, t.program);
    synth.controllerChange(t.channel, 7, Math.round(t.volume * 127));
    synth.controllerChange(t.channel, 10, Math.max(0, Math.min(127, Math.round(64 + t.pan * 63))));
    synth.controllerChange(t.channel, 91, Math.round(t.reverb * 127));
    synth.controllerChange(t.channel, 93, 0);
    // 미끄러지는 음이 있는 트랙만 벤드 범위를 넓힙니다(다른 곡의 소리는 그대로)
    if (glideChannels.has(t.channel)) for (const [cc, v] of [[101, 0], [100, 0], [6, BEND_RANGE], [38, 0], [101, 127], [100, 127]]) synth.controllerChange(t.channel, cc, v);
  }
  return synth;
}

/**
 * @param score  arrange() 결과
 * @param banks  { musescore: BasicSoundBank, generaluser?: BasicSoundBank }
 * @param opts   { only?: trackIndex[] (스템), signal?: { aborted } , onProgress?(0..1) }
 * @returns { L, R, sr, frames(내보낼 길이), loop: {start, end} | null }
 */
export function renderScore(score, banks, opts = {}) {
  const sr = SAMPLE_RATE;
  const song = score.song;
  const N = Math.round(score.seconds * sr);
  const loop = song.loop;
  // 루프: 두 바퀴 + 세 번째 바퀴 앞 XF샘플. 결과는 두 번째 바퀴이고, 처음 XF샘플은 세 번째 바퀴 앞에서 두 번째 바퀴로 넘어가게 섞습니다.
  // 그러면 끝(두 번째 바퀴 끝) → 처음(= 세 번째 바퀴 앞)이 실제로 이어 연주한 소리와 같아집니다(코러스처럼 시간에 따라 변하는 효과도).
  const XF = Math.min(Math.round(0.1 * sr), N);
  const passes = loop ? opts.passes || 3 : 1;
  const total = loop ? (opts.passes ? passes * N : 2 * N + XF) : N + Math.round(song.tail * sr);
  const tracks = score.tracks.map((t, i) => ({ ...t, mute: t.mute || (opts.only ? !opts.only.includes(i) : false) }));
  const notes = loop
    ? Array.from({ length: passes }, (_, p) => score.notes.map((n) => ({ ...n, shift: p * N }))).flat()
    : score.notes;
  const events = toEvents(notes, tracks, sr);
  const glideChannels = new Set(score.notes.filter((n) => n.glide && !tracks[n.track].drums).map((n) => tracks[n.track].channel));
  const usedBanks = [...new Set(tracks.filter((t) => !t.mute).map((t) => t.bank))];
  const synths = {};
  for (const b of usedBanks) {
    if (!banks[b]) throw new Error(`사운드폰트 "${b}"이 없습니다`);
    synths[b] = setupSynth(banks[b], tracks, b, sr, opts.effects !== false, glideChannels);
  }
  const L = new Float32Array(total), R = new Float32Array(total);
  const tmpL = new Float32Array(BLOCK), tmpR = new Float32Array(BLOCK);
  // 미터: 채널별 마른 소리(잔향 전)를 따로 받아 HOP 샘플마다 RMS를 잽니다. 섞은 소리는 바뀌지 않습니다.
  const HOP = Math.round(sr / 30);
  const meter = opts.meters ? {} : null;
  if (meter) for (const b of usedBanks) {
    meter[b] = {
      outs: Array.from({ length: 16 }, () => [new Float32Array(BLOCK), new Float32Array(BLOCK)]),
      sum: Array.from({ length: 16 }, () => new Float64Array(Math.ceil(total / HOP) + 1)),
    };
  }
  let pos = 0, ei = 0, lastReport = 0;
  while (pos < total) {
    while (ei < events.length && events[ei].s <= pos) {
      const e = events[ei++];
      const s = synths[e.bank];
      if (!s) continue;
      if (e.type === 1) s.noteOn(e.ch, e.pitch, e.vel);
      else if (e.type === 0.5) s.pitchWheel(e.ch, e.bend);
      else s.noteOff(e.ch, e.pitch);
    }
    // 바퀴 경계에서도 블록을 끊어, 바퀴마다 블록 나눔이 같게 합니다(엔벨로프·LFO가 블록 처음에 계산되므로)
    const passEnd = loop ? (Math.floor(pos / N) + 1) * N : total;
    const next = Math.min(ei < events.length ? events[ei].s : total, passEnd);
    const n = Math.min(BLOCK, total - pos, Math.max(1, next - pos));
    for (const b of usedBanks) {
      tmpL.fill(0, 0, n); tmpR.fill(0, 0, n);
      if (meter) {
        const M = meter[b];
        for (const o of M.outs) { o[0].fill(0, 0, n); o[1].fill(0, 0, n); }
        synths[b].process(tmpL, tmpR, 0, n, M.outs);
        for (let c = 0; c < 16; c++) {
          const [oL, oR] = M.outs[c], acc = M.sum[c];
          for (let i = 0; i < n; i++) acc[((pos + i) / HOP) | 0] += oL[i] * oL[i] + oR[i] * oR[i];
        }
      } else synths[b].process(tmpL, tmpR, 0, n);
      for (let i = 0; i < n; i++) { L[pos + i] += tmpL[i]; R[pos + i] += tmpR[i]; }
    }
    pos += n;
    if (pos - lastReport > sr * 2) {
      lastReport = pos;
      if (opts.signal?.aborted) throw Object.assign(new Error("취소했습니다"), { code: "cancelled" });
      opts.onProgress?.(pos / total);
    }
  }
  const meters = meter ? trackMeters(meter, score.tracks, HOP, loop ? N : 0, loop ? N : total, sr) : null;
  if (loop && opts.raw) return { L, R, sr, frames: total, loop: { start: 0, end: N } };
  if (loop) {
    const oL = L.slice(N, 2 * N), oR = R.slice(N, 2 * N);
    for (let i = 0; i < XF; i++) {
      const w = i / XF;
      oL[i] = (1 - w) * L[2 * N + i] + w * oL[i];
      oR[i] = (1 - w) * R[2 * N + i] + w * oR[i];
    }
    return { L: oL, R: oR, sr, frames: N, loop: { start: 0, end: N }, meters };
  }
  // 끝 0.3초를 부드럽게 줄임
  const fade = Math.min(total, Math.round(0.3 * sr));
  for (let i = 0; i < fade; i++) { const g = 1 - i / fade; L[total - fade + i] *= g; R[total - fade + i] *= g; }
  return { L, R, sr, frames: total, loop: null, meters };
}

/** 트랙별 RMS(선형, 두 채널 평균) 목록. 루프면 두 번째 바퀴 구간만. */
function trackMeters(meter, tracks, hop, from, len, sr) {
  const a = Math.floor(from / hop), count = Math.ceil(len / hop);
  return {
    hop: hop / sr,
    tracks: tracks.map((t) => {
      const acc = meter[t.bank]?.sum[t.channel];
      const out = new Float32Array(count);
      if (acc && !t.mute) for (let i = 0; i < count; i++) out[i] = Math.sqrt((acc[a + i] || 0) / (2 * hop));
      return out;
    }),
  };
}
