// 녹음 샘플 → 사운드폰트(.sf2) 만들기 (Node 전용). 인도 악기(tools/build-india.mjs)와 받은 소리 묶음(packs.js)이 같이 씁니다.
// - 샘플마다 실제 음높이를 재서(YIN) 건반 위치·미세 조율을 정합니다(파일 이름·설명의 음은 참고만).
// - 길게 끄는 소리는 반복 구간을 찾아 이음매를 섞어 둡니다.
// - 같은 입력이면 같은 파일이 나옵니다(난수 없음).
import { spawnSync } from "node:child_process";
import { BasicSoundBank, BasicPreset, BasicInstrument, BasicSample, GeneratorTypes as G, SampleTypes } from "spessasynth_core";
import { ffmpegPath } from "./make.js";

export const SR = 44100;

// 20Hz 아래(직류 치우침 포함)는 걸러 냄: 타블라 바얀 샘플에 직류가 있어 곡의 DC 검사에 걸렸음 (2026-12-09)
export function decode(file) {
  const ff = ffmpegPath();
  if (!ff) throw new Error("ffmpeg가 필요합니다 (FFMPEG 환경 변수)");
  const r = spawnSync(ff, ["-v", "error", "-i", file, "-af", "highpass=f=20", "-ac", "1", "-ar", String(SR), "-f", "f32le", "-"], { maxBuffer: 1 << 28 });
  if (r.status !== 0) throw new Error(`소리 파일을 읽지 못했습니다: ${file}: ${String(r.stderr).slice(0, 300)}`);
  const b = r.stdout;
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
}
// 앞의 무음 자르기(-60dB), 뒤 무음 자르기, 끝 10ms 페이드
export function trim(x, keepTail = true) {
  const th = 0.001;
  let a = 0; while (a < x.length && Math.abs(x[a]) < th) a++;
  a = Math.max(0, a - 32);
  let b = x.length; if (keepTail) { while (b > a && Math.abs(x[b - 1]) < th * 0.3) b--; }
  const y = x.slice(a, b);
  const f = Math.min(441, y.length >> 2);
  for (let i = 0; i < f; i++) y[y.length - 1 - i] *= i / f;
  return y;
}
export const peak = (x) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
export const normalize = (x, to = 0.9) => { const pk = peak(x); return pk > 0 ? x.map((v) => (v / pk) * to) : x; };
// 너무 긴 샘플은 maxSec에서 0.4초 페이드로 끝냄
export function cap(x, maxSec) {
  const n = Math.floor(maxSec * SR);
  if (x.length <= n) return x;
  const y = x.slice(0, n), f = Math.floor(0.4 * SR);
  for (let i = 0; i < f; i++) y[n - 1 - i] *= i / f;
  return y;
}

// ---------------------------------------------------------------- 음높이 (YIN)
function yin(x, start, len = 4096, fmin = 50, fmax = 1500) {
  const W = Math.min(len, x.length - start - Math.ceil(SR / fmin) - 1);
  if (W < 512) return null;
  const tmin = Math.floor(SR / fmax), tmax = Math.ceil(SR / fmin);
  const d = new Float64Array(tmax + 1);
  for (let t = 1; t <= tmax; t++) { let s = 0; for (let i = 0; i < W; i++) { const v = x[start + i] - x[start + i + t]; s += v * v; } d[t] = s; }
  let run = 0; const dn = new Float64Array(tmax + 1); dn[0] = 1;
  for (let t = 1; t <= tmax; t++) { run += d[t]; dn[t] = run ? (d[t] * t) / run : 1; }
  let tau = -1;
  for (let t = tmin; t <= tmax; t++) if (dn[t] < 0.15) { while (t + 1 <= tmax && dn[t + 1] < dn[t]) t++; tau = t; break; }
  if (tau < 0) { let best = tmin; for (let t = tmin; t <= tmax; t++) if (dn[t] < dn[best]) best = t; if (dn[best] > 0.4) return null; tau = best; }
  const a = dn[tau - 1] ?? dn[tau], b = dn[tau], c = dn[tau + 1] ?? dn[tau];
  const shift = (a - c) / (2 * (a - 2 * b + c) || 1);
  return SR / (tau + (Number.isFinite(shift) ? shift : 0));
}
/** 여러 곳에서 재서 가운데 값. 세게 뜯는 소리는 첫머리를 피해서 잼 */
export function pitchOf(x, from = 0.15) {
  const fs = [];
  for (const p of [from, from + 0.1, from + 0.2, from + 0.3]) { const f = yin(x, Math.floor(x.length * p)); if (f) fs.push(f); }
  if (!fs.length) return null;
  fs.sort((a, b) => a - b);
  return fs[fs.length >> 1];
}
const midiOf = (f) => 69 + 12 * Math.log2(f / 440);
/** 참고 건반(hint) 근처에서 잰 값을 고르고(옥타브 착오 바로잡기) → { key, cents, measured }. hint가 없으면 잰 값 그대로 */
export function rootOf(x, hint, from) {
  const f = pitchOf(x, from);
  if (!f) return { key: hint ?? 60, cents: 0, measured: null };
  let m = midiOf(f);
  if (hint !== null && hint !== undefined) { while (m - hint > 6) m -= 12; while (hint - m > 6) m += 12; }
  const key = Math.round(m);
  return { key, cents: Math.round((key - m) * 100), measured: +midiOf(f).toFixed(2) };
}

// ---------------------------------------------------------------- 반복 구간 (길게 끄는 소리)
export function makeLoop(x, f0) {
  const P = SR / f0, L = x.length;
  const zc = (i) => { while (i < L - 1 && !(x[i] <= 0 && x[i + 1] > 0)) i++; return i; };
  const end = zc(Math.floor(L * 0.78));
  const N = 256; // 비교 창
  let best = -1, bestErr = Infinity;
  const lo = Math.floor(L * 0.3), hi = Math.floor(L * 0.55);
  for (let s = zc(lo); s < hi; s = zc(s + Math.max(1, Math.floor(P * 0.9)))) {
    if (end - s < SR * 0.25) break;
    let e = 0;
    for (let i = 1; i <= N; i++) { const v = x[end - i] - x[s - i]; e += v * v; }
    if (e < bestErr) { bestErr = e; best = s; }
  }
  if (best < 0) return null;
  // 이음매 섞기: 끝 앞 X개를 시작 앞 X개 쪽으로 점점 바꿈
  const X = Math.min(Math.floor(SR * 0.08), best - 1);
  const y = x.slice(0, end + 64);
  for (let i = 0; i < X; i++) {
    const w = (i + 1) / X, a = Math.sqrt(1 - w), b = Math.sqrt(w);
    y[end - X + i] = x[end - X + i] * a + x[best - X + i] * b;
  }
  for (let i = 0; i < 64; i++) y[end + i] = x[best + i]; // 끝 뒤도 시작과 같게 (보간용)
  return { data: y, loopStart: best, loopEnd: end };
}
export const hzOf = (root) => 440 * 2 ** ((root.key - root.cents / 100 - 69) / 12);

// ---------------------------------------------------------------- 음 이름 (파일 이름에서)
const LETTER = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
/** "C4", "c#3", "Cs4", "Db4", "a2", "A#-1" → MIDI(C4 = 60). 못 읽으면 null */
export function noteName(s) {
  const m = /(?:^|[^a-z])([a-g])(#|s|b)?(-?\d)(?![0-9])/i.exec(String(s));
  if (!m) return null;
  const acc = m[2] === "#" || m[2]?.toLowerCase() === "s" ? 1 : m[2] === "b" ? -1 : 0;
  return LETTER[m[1].toLowerCase()] + acc + (Number(m[3]) + 1) * 12;
}

// ---------------------------------------------------------------- 사운드폰트 짜기
export class SfWriter {
  constructor(name, { copyright = "", comment = "" } = {}) {
    this.bank = new BasicSoundBank();
    // 만든 날을 고정해 같은 입력이면 같은 바이트가 나오게 합니다
    Object.assign(this.bank.soundBankInfo, { name, copyright, comment, creationDate: new Date(Date.UTC(2026, 11, 9)) });
  }
  sample(name, data, key, cents, loop) {
    const s = new BasicSample(name.slice(0, 20), SR, key, cents, SampleTypes.monoSample, loop?.loopStart ?? 0, loop?.loopEnd ?? data.length - 1);
    s.setAudioData(data, SR);
    this.bank.addSamples(s);
    return s;
  }
  instrument(name) { const i = new BasicInstrument(); i.name = name; return i; }
  zone(inst, s, lo, hi, gens = {}) {
    const z = inst.createZone(s);
    z.keyRange = { min: lo, max: hi };
    for (const [g, v] of Object.entries(gens)) z.setGenerator(G[g], v);
    return z;
  }
  preset(name, program, inst, { drums = false } = {}) {
    this.bank.addInstruments(inst);
    const p = new BasicPreset(this.bank);
    p.name = name; p.program = program; p.bankMSB = 0; p.bankLSB = 0; p.isGMGSDrum = drums;
    const z = p.createZone(inst);
    z.keyRange = { min: 0, max: 127 };
    this.bank.addPresets(p);
    return p;
  }
  write() { return this.bank.writeSF2({ writeDefaultModulators: false }); }
}

/**
 * 선율 악기 하나: 음마다 다른 샘플 [{ file, hint(MIDI|null) }] → 건반을 나눠 맡김.
 * opts: { loop: 길게 끄는 소리(반복 구간), from: 음높이 잴 곳(0~1), maxSec, gens, name }
 */
// trustMeasured: 잰 음높이를 그대로 씀(파일 이름의 음은 재지 못했을 때만). 받은 소리는 이름이 옥타브 틀린 경우가 있었음(VCSL 오카리나, 2026-12-09)
export function addMelodic(W, name, program, files, { loop = false, from = 0.15, maxSec = 0, gens = {}, read = decode, trustMeasured = false } = {}) {
  const inst = W.instrument(name), report = [];
  const notes = files.map((f) => {
    let x = trim(read(f.file));
    if (maxSec) x = cap(x, maxSec);
    x = normalize(x);
    let root = rootOf(x, trustMeasured ? null : f.hint, from);
    if (trustMeasured && root.measured === null && f.hint != null) root = { key: f.hint, cents: 0, measured: null };
    return { ...f, x, root };
  }).sort((a, b) => a.root.key - b.root.key || a.root.cents - b.root.cents);
  // 같은 건반이 둘이면 앞의 것만
  const uniq = notes.filter((n, i) => i === 0 || n.root.key !== notes[i - 1].root.key);
  uniq.forEach((n, i) => {
    let x = n.x, lp = null;
    if (loop && x.length > SR * 0.6) { lp = makeLoop(x, hzOf(n.root)); if (lp) x = lp.data; }
    const s = W.sample(`${name.replace(/\W/g, "").slice(0, 10)}${String(i + 1).padStart(2, "0")}`, x, n.root.key, n.root.cents, lp);
    const lo = i === 0 ? 0 : Math.floor((uniq[i - 1].root.key + n.root.key) / 2) + 1;
    const hi = i === uniq.length - 1 ? 127 : Math.floor((n.root.key + uniq[i + 1].root.key) / 2);
    W.zone(inst, s, lo, hi, { ...gens, ...(lp ? { sampleModes: 1 } : {}) });
    const off = n.hint != null && n.root.measured != null ? Math.round(n.root.measured - n.hint) : 0;
    report.push({ inst: name, file: n.label ?? n.file, hint: n.hint ?? null, measured: n.root.measured, key: n.root.key, cents: n.root.cents, sec: +(x.length / SR).toFixed(2), loop: !!lp, ...(off ? { nameOff: off } : {}) });
  });
  W.preset(name, program, inst);
  return { report, keys: uniq.map((n) => n.root.key), dropped: notes.length - uniq.length };
}

/** 타악기 세트: [{ file, key }] 건반 하나에 소리 하나 (다시 조율하지 않음). 짧게 끊어 적어도 울림이 남게 release를 길게 */
export function addKit(W, name, program, hits, { gens = {}, read = decode } = {}) {
  const inst = W.instrument(name), report = [];
  for (const h of hits) {
    const x = normalize(trim(read(h.file)));
    const s = W.sample((h.label ?? String(h.key)).replace(/\W/g, "").slice(0, 20) || `k${h.key}`, x, h.key, 0, null);
    W.zone(inst, s, h.key, h.key, { releaseVolEnv: 2400, ...gens });
    report.push({ inst: name, file: h.label ?? h.file, key: h.key, sec: +(x.length / SR).toFixed(2) });
  }
  W.preset(name, program, inst, { drums: true });
  return { report };
}
