// 곡 설계 → 내보내기 폴더 (WAV, 루프 메타, OGG, 스템, MIDI, 박자 정보, 검사 보고). Node 전용.
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import path from "node:path";
import { arrange } from "../core/arrange.js";
import { usedPacks, PACK_LICENSES } from "../core/instruments.js";
import { scoreToMidi } from "../core/midi.js";
import { renderScore } from "../render/render.js";
import { master } from "../render/master.js";
import { encodeWav } from "../render/wav.js";
import { checkScore, checkAudio, summarize } from "../check/check.js";
import { banksFor, BANK_FILES, refreshPacks } from "./banks.js";
import { songPicture } from "./picture.js";

export const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

export function ffmpegPath() {
  const cands = [process.env.FFMPEG, "D:/Cursor/SpriteGen/node_modules/ffmpeg-static/ffmpeg.exe"].filter(Boolean);
  for (const c of cands) if (existsSync(c)) return c;
  const r = spawnSync("ffmpeg", ["-version"], { stdio: "ignore" });
  return r.status === 0 ? "ffmpeg" : null;
}

/** 내보내기 폴더의 CREDITS.txt: 곡에 쓴 받은 소리의 출처·라이선스 */
export function creditsText(title, credits) {
  const need = credits.filter((c) => c.attribution);
  return [
    `"${title}"에 쓴 악기 소리 출처`,
    need.length ? "아래 중 \"출처 표시 필요\"인 소리는 게임 크레딧(또는 설명)에 출처를 적어야 합니다." : "모두 조건 없이 쓸 수 있는 소리(CC0·퍼블릭 도메인)입니다. 출처는 참고로 적어 둡니다.",
    "",
    ...credits.map((c) => `- ${c.title}: ${c.credit}\n  라이선스: ${c.licenseKo}${c.attribution ? " ← 출처 표시 필요" : ""}\n  출처: ${c.source}`),
    "",
  ].join("\n");
}

/** 곡 설계 하나를 연주하고 마스터링한 결과(파일 쓰기 없음) */
export function renderSong(songJson, opts = {}) {
  refreshPacks();
  const score = arrange(songJson);
  const scoreItems = checkScore(score);
  if (score.errors.length) return { score, scoreItems, pcm: null };
  const t0 = performance.now();
  const pcm = renderScore(score, banksFor(score), opts);
  const renderMs = performance.now() - t0;
  const m = master(pcm, score.song.loudness);
  return { score, scoreItems, pcm, master: m, renderMs };
}

export function beatInfo(score, sr) {
  const spb = 60 / score.song.bpm;
  const beats = [];
  for (let b = 0; b < score.beats; b++) beats.push({ t: +(b * spb).toFixed(4), downbeat: b % score.song.meter === 0 });
  const onsets = {};
  score.tracks.forEach((t, i) => {
    if (t.role === "melody" || t.drums || t.role === "bass") {
      const seen = new Set();
      onsets[t.id] = score.notes.filter((n) => n.track === i).map((n) => +n.t.toFixed(4)).filter((v) => (seen.has(v) ? false : seen.add(v)));
    }
  });
  return { sampleRate: sr, bpm: score.song.bpm, meter: score.song.meter, beats, sections: score.sections.map((s) => ({ name: s.name, t: +(s.start * spb).toFixed(4), bars: s.bars })), onsets };
}

/**
 * @param opts { name, stems, ogg, midi, signal, onProgress(fraction, message) }
 * @returns report
 */
export function makeSong(songJson, outDir, opts = {}) {
  mkdirSync(outDir, { recursive: true });
  const name = (opts.name || songJson.title || "song").replace(/[^A-Za-z0-9_-]+/g, "_").toLowerCase();
  const files = [];
  const write = (f, data) => { writeFileSync(path.join(outDir, f), data); files.push(f); };
  const prog = opts.onProgress || (() => {});
  prog(0.02, "곡을 펼치는 중입니다");
  const { score, scoreItems, pcm, master: m, renderMs } = renderSong(songJson, { signal: opts.signal, onProgress: (f) => prog(0.05 + f * 0.45, "악기로 연주하는 중입니다") });
  write(`${name}.song.json`, JSON.stringify(score.song, null, 2));
  if (!pcm) {
    const report = { ok: false, name, summary: summarize(scoreItems), items: scoreItems, files };
    write("report.json", JSON.stringify(report, null, 2));
    return report;
  }
  prog(0.55, "검사하는 중입니다");
  const audio = checkAudio(pcm, score);
  const wav = encodeWav(pcm.L, pcm.R, pcm.sr, pcm.loop);
  write(`${name}.wav`, wav);
  const loopMeta = {
    format: 1, title: score.song.title, sampleRate: pcm.sr, frames: pcm.L.length, seconds: +(pcm.L.length / pcm.sr).toFixed(4),
    loop: pcm.loop ? { start: pcm.loop.start, end: pcm.loop.end, note: "end는 포함하지 않는 샘플 번호입니다 (start ≤ i < end)" } : null,
    bpm: score.song.bpm, meter: score.song.meter, beats: score.beats, bars: score.beats / score.song.meter,
    key: score.key.name, seed: score.song.seed, banks: score.song.banks,
    sections: score.sections.map((s) => ({ name: s.name, startBeat: s.start, startFrame: Math.round(s.start * (60 / score.song.bpm) * pcm.sr), bars: s.bars, energy: s.energy })),
    wavSha256: sha(wav),
  };
  write(`${name}.loop.json`, JSON.stringify(loopMeta, null, 2));
  write(`${name}.beats.json`, JSON.stringify(beatInfo(score, pcm.sr)));
  if (opts.midi !== false) write(`${name}.mid`, scoreToMidi(score));
  if (opts.picture !== false) write("overview.png", songPicture(score, pcm));
  const extra = [];
  if (opts.ogg !== false) {
    prog(0.6, "OGG로 바꾸는 중입니다");
    const ff = ffmpegPath();
    if (!ff) extra.push({ id: "ogg", ok: false, level: "warn", msg: "ffmpeg를 찾지 못해 OGG를 만들지 않았습니다 (FFMPEG 환경 변수로 경로를 알려 주세요)" });
    else {
      const meta = pcm.loop ? ["-metadata", `LOOPSTART=${pcm.loop.start}`, "-metadata", `LOOPLENGTH=${pcm.loop.end - pcm.loop.start}`] : [];
      const r = spawnSync(ff, ["-y", "-loglevel", "error", "-i", path.join(outDir, `${name}.wav`), "-c:a", "libvorbis", "-q:a", "6", ...meta, path.join(outDir, `${name}.ogg`)]);
      if (r.status === 0) files.push(`${name}.ogg`);
      else extra.push({ id: "ogg", ok: false, level: "warn", msg: `OGG 변환 실패: ${String(r.stderr).slice(0, 200)}` });
    }
  }
  if (opts.stems) {
    mkdirSync(path.join(outDir, "stems"), { recursive: true });
    score.tracks.forEach((t, i) => {
      if (t.mute) return;
      prog(0.65 + (0.3 * i) / score.tracks.length, `스템 ${t.id}을 만드는 중입니다`);
      const s = renderScore(score, banksFor(score), { only: [i], signal: opts.signal });
      for (let k = 0; k < s.L.length; k++) { s.L[k] *= m.gain; s.R[k] *= m.gain; }
      write(`stems/${t.id}.wav`, encodeWav(s.L, s.R, s.sr, s.loop));
    });
  }
  // 받은 소리 묶음을 썼으면 출처를 적어 둡니다. CC BY는 게임 크레딧에 이 글을 넣어야 합니다.
  const credits = usedPacks(score.song).map((p) => ({ ...p, licenseKo: PACK_LICENSES[p.license]?.ko || p.license, attribution: !PACK_LICENSES[p.license]?.free }));
  if (credits.length) write("CREDITS.txt", creditsText(score.song.title, credits));
  const items = [...scoreItems, ...audio.items, ...extra];
  const report = {
    ...(credits.length ? { credits } : {}),
    ok: summarize(items).ok, name, title: score.song.title, summary: summarize(items), items, measures: { ...audio.measures, renderMs: Math.round(renderMs), masterGainDb: +(20 * Math.log10(m.gain)).toFixed(2), limiterMinGainDb: +(20 * Math.log10(m.limiterMinGain)).toFixed(2) },
    wavSha256: loopMeta.wavSha256, banks: [...new Set(score.tracks.map((t) => t.bank))].map((b) => ({ name: b, ...BANK_FILES[b] })),
    generated: score.generated, files: [...files, "report.json"],
  };
  write("report.json", JSON.stringify(report, null, 2));
  prog(1, "끝났습니다");
  return report;
}
