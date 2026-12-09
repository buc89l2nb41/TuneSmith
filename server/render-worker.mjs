// 에디터 서버용 연주 워커: 사운드폰트를 한 번 읽어 두고 요청마다 연주합니다.
import { parentPort } from "node:worker_threads";
import { renderSong, beatInfo } from "../src/node/make.js";
import { arrange } from "../src/core/arrange.js";
import { renderScore } from "../src/render/render.js";
import { banksFor, refreshPacks } from "../src/node/banks.js";
import { checkAudio, summarize } from "../src/check/check.js";
import { encodeWav } from "../src/render/wav.js";
import { createHash } from "node:crypto";

// 미터: 1/30초마다 dB(−60~0, 정수). 트랙은 마스터 이득을 곱한 마른 소리, master는 최종 소리의 RMS·피크.
function meterInfo(pcm, gain) {
  const toDb = (v) => Math.max(-60, Math.round(20 * Math.log10(v + 1e-9)));
  const hop = pcm.meters.hop;
  const tracks = pcm.meters.tracks.map((a) => Array.from(a, (v) => toDb(v * gain)));
  const H = Math.round(hop * pcm.sr), count = Math.ceil(pcm.L.length / H);
  const rms = [], peak = [];
  for (let k = 0; k < count; k++) {
    let s = 0, p = 0;
    const end = Math.min(pcm.L.length, (k + 1) * H);
    for (let i = k * H; i < end; i++) { const l = pcm.L[i], r = pcm.R[i]; s += l * l + r * r; p = Math.max(p, Math.abs(l), Math.abs(r)); }
    rms.push(toDb(Math.sqrt(s / (2 * (end - k * H))))); peak.push(toDb(p));
  }
  return { hop, tracks, master: { rms, peak } };
}

/** 트랙별 소리(스템): 트랙 하나씩 따로 연주하고 전체 곡과 같은 마스터 이득을 곱합니다. 에디터의 M/S를 다시 연주 없이 바로 듣는 데 씁니다. */
function stems(id, song, gain) {
  refreshPacks();
  const score = arrange(song);
  if (score.errors.length) { parentPort.postMessage({ id, error: score.errors.join("; ") }); return; }
  const banks = banksFor(score);
  const out = [], wavs = [];
  score.tracks.forEach((t, i) => {
    if (t.mute) return;
    const pcm = renderScore(score, banks, { only: [i] });
    for (let k = 0; k < pcm.L.length; k++) { pcm.L[k] *= gain; pcm.R[k] *= gain; }
    const wav = encodeWav(pcm.L, pcm.R, pcm.sr, pcm.loop);
    out.push({ id: t.id, sha: createHash("sha256").update(wav).digest("hex") });
    wavs.push(wav);
  });
  parentPort.postMessage({ id, result: { stems: out }, wavs }, wavs.map((w) => w.buffer));
}

parentPort.on("message", ({ id, song, stemsGain }) => {
  try {
    if (stemsGain !== undefined) return stems(id, song, stemsGain);
    const t0 = performance.now();
    const { score, scoreItems, pcm, master: m, renderMs } = renderSong(song, { meters: true });
    if (!pcm) { parentPort.postMessage({ id, result: { ok: false, items: scoreItems, summary: summarize(scoreItems), errors: score.errors } }); return; }
    const audio = checkAudio(pcm, score);
    const wav = encodeWav(pcm.L, pcm.R, pcm.sr, pcm.loop);
    const items = [...scoreItems, ...audio.items];
    const spb = 60 / score.song.bpm;
    const result = {
      ok: summarize(items).ok, summary: summarize(items), items, measures: { ...audio.measures, renderMs: Math.round(renderMs), totalMs: Math.round(performance.now() - t0) },
      sha: createHash("sha256").update(wav).digest("hex"),
      seconds: pcm.L.length / pcm.sr, loop: !!pcm.loop, spb, meter: score.song.meter,
      tracks: score.tracks.map((t) => ({ id: t.id, role: t.role, instrument: t.instrument, ko: t.ko, drums: t.drums, bank: t.bank, range: t.range })),
      notes: score.notes.map((n) => [n.track, +n.t.toFixed(4), +n.dur.toFixed(4), n.pitch, n.vel]),
      sections: score.sections.map((s) => ({ name: s.name, t: s.start * spb, bars: s.bars, energy: s.energy })),
      chords: score.chords.map((c) => ({ t: c.beat * spb, name: c.chord.name })),
      generated: score.generated, parts: score.parts, beats: beatInfo(score, pcm.sr).beats.length,
      meters: meterInfo(pcm, m.gain), masterGain: m.gain,
    };
    parentPort.postMessage({ id, result, wav }, [wav.buffer]);
  } catch (e) {
    parentPort.postMessage({ id, error: e.message });
  }
});
