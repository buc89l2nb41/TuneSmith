// 검사기: 악보 검사(음역·조성·마디·충돌)와 소리 검사(길이·피크·라우드니스·루프 이음매·무음). 순수 JS.
import { parseMelody } from "../core/notation.js";
import { integratedLufs, truePeak, db } from "./loudness.js";

const r2 = (v) => Math.round(v * 100) / 100;

function item(list, id, ok, level, msg, value = null, limit = null) {
  list.push({ id, ok, level: ok ? "pass" : level, msg, value, limit });
}

export function checkScore(score) {
  const items = [];
  const song = score.song;
  item(items, "format", score.errors.length === 0, "error", score.errors.length ? `곡 설계 오류 ${score.errors.length}개: ${score.errors.slice(0, 4).join(" / ")}` : "곡 설계를 읽었습니다", score.errors.length, 0);
  if (score.errors.length) return items;

  // 마디: 적어 넣은 멜로디의 길이와 마디 줄
  const barProblems = [];
  for (const t of song.tracks) {
    for (const [sec, txt] of Object.entries(t.notes || {})) {
      const S = song.sections[sec];
      if (!S) { barProblems.push(`${t.id}: 없는 섹션 "${sec}"`); continue; }
      const want = S.bars * song.meter;
      if (Array.isArray(txt)) { // 음표 목록(키 에디터): 구간 안에서 시작하는지만 봄 (끝은 다음 구간으로 이어 울려도 됨)
        const over = txt.filter((e) => +e[0] >= want - 1e-6);
        if (over.length) barProblems.push(`${t.id}/${sec}: 구간(${want}박) 밖에서 시작하는 음 ${over.length}개`);
        continue;
      }
      const m = parseMelody(txt);
      if (Math.abs(m.length - want) > 1e-6) barProblems.push(`${t.id}/${sec}: ${r2(m.length)}박 (필요 ${want}박)`);
      m.barMarks.forEach((b, i) => { if (Math.abs(b / song.meter - Math.round(b / song.meter)) > 1e-6) barProblems.push(`${t.id}/${sec}: ${i + 1}번째 "|"가 마디 경계가 아닙니다 (${r2(b)}박)`); });
    }
  }
  item(items, "bars", barProblems.length === 0, "error", barProblems.length ? `마디 길이가 맞지 않습니다: ${barProblems.slice(0, 4).join(" / ")}` : "모든 멜로디가 마디 길이에 맞습니다", barProblems.length, 0);

  // 음역
  const out = {};
  for (const n of score.notes) {
    const t = score.tracks[n.track];
    if (t.drums) continue;
    if (n.pitch < t.range[0] || n.pitch > t.range[1]) out[t.id] = (out[t.id] || 0) + 1;
  }
  const outN = Object.values(out).reduce((a, b) => a + b, 0);
  item(items, "range", outN === 0, "error", outN ? `악기 음역 밖 음 ${outN}개: ${Object.entries(out).map(([k, v]) => `${k} ${v}개`).join(", ")}` : "모든 음이 악기 음역 안에 있습니다", outN, 0);

  // 조성 밖 음 (멜로디·대선율): 음계에도 지금 화음에도 없는 음
  const chordAt = (beat) => { let c = score.chords[0]; for (const x of score.chords) if (x.beat <= beat + 1e-9) c = x; return c; };
  let lead = 0, outKey = 0, strong = 0, clash = 0, bigLeaps = 0;
  const lastPitch = {};
  for (const n of score.notes) {
    const t = score.tracks[n.track];
    if (t.role !== "melody" && t.role !== "counter") continue;
    lead++;
    const c = chordAt(n.beat).chord;
    const pc = n.pitch % 12;
    if (!score.key.scale.includes(pc) && !c.tones.includes(pc)) outKey++;
    const inBar = n.beat % song.meter;
    if (Math.abs(inBar - Math.round(inBar)) < 1e-6 && (Math.round(inBar) === 0 || (song.meter === 4 && Math.round(inBar) === 2))) {
      strong++;
      if (!c.tones.includes(pc) && c.tones.some((ct) => { const d = (pc - ct + 12) % 12; return d === 1 || d === 11; })) clash++;
    }
    if (t.role === "melody") {
      if (lastPitch[t.id] !== undefined && Math.abs(n.pitch - lastPitch[t.id]) > 12) bigLeaps++;
      lastPitch[t.id] = n.pitch;
    }
  }
  const okRatio = lead ? outKey / lead : 0;
  item(items, "key", okRatio <= 0.1, okRatio <= 0.2 ? "warn" : "error", `조성·화음 밖 음 ${outKey}/${lead}개 (${r2(okRatio * 100)}%, 기준 10% 이하)`, r2(okRatio), 0.1);
  const clashR = strong ? clash / strong : 0;
  item(items, "clash", clashR <= 0.2, "warn", `강박에서 화음과 반음으로 부딪히는 음 ${clash}/${strong}개 (${r2(clashR * 100)}%, 기준 20% 이하)`, r2(clashR), 0.2);
  item(items, "leaps", bigLeaps === 0, "warn", bigLeaps ? `한 옥타브보다 크게 뛰는 멜로디 음정 ${bigLeaps}번` : "멜로디에 옥타브를 넘는 도약이 없습니다", bigLeaps, 0);

  // 동시 발음 수, 빈 트랙
  const edges = [];
  for (const n of score.notes) { edges.push([n.t, 1], [n.t + n.dur, -1]); }
  edges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let cur = 0, maxPoly = 0;
  for (const [, d] of edges) { cur += d; if (cur > maxPoly) maxPoly = cur; }
  item(items, "polyphony", maxPoly <= 64, "warn", `동시에 울리는 음 최대 ${maxPoly}개 (기준 64개 이하)`, maxPoly, 64);
  const silent = score.tracks.filter((t, i) => !t.mute && !score.notes.some((n) => n.track === i)).map((t) => t.id);
  item(items, "tracks", silent.length === 0, "warn", silent.length ? `음표가 하나도 없는 트랙: ${silent.join(", ")}` : `트랙 ${score.tracks.length}개 모두 연주합니다`, silent.length, 0);
  return items;
}

/**
 * @param pcm { L, R, sr, loop }
 * @param score
 */
export function checkAudio(pcm, score) {
  const items = [];
  const { L, R, sr } = pcm;
  const song = score.song;
  const loop = !!pcm.loop;
  const n = L.length;
  const expect = loop ? Math.round(score.seconds * sr) : Math.round(score.seconds * sr) + Math.round(song.tail * sr);
  item(items, "length", n === expect, "error", `길이 ${n}샘플 (${r2(n / sr)}초), 계산값 ${expect}샘플 = ${score.beats}박 × ${r2(60 / song.bpm)}초${loop ? "" : " + 꼬리"}`, n, expect);

  const lufs = integratedLufs(L, R, sr);
  item(items, "loudness", Math.abs(lufs - song.loudness) <= 1, "warn", `라우드니스 ${r2(lufs)} LUFS (목표 ${song.loudness} ±1)`, r2(lufs), song.loudness);
  const tp = Math.max(truePeak(L, loop), truePeak(R, loop));
  item(items, "peak", db(tp) <= -1.0, "error", `트루 피크 ${r2(db(tp))} dBTP (기준 -1.0 이하)`, r2(db(tp)), -1);
  let clip = 0;
  for (let i = 0; i < n; i++) if (Math.abs(L[i]) >= 0.999 || Math.abs(R[i]) >= 0.999) clip++;
  item(items, "clip", clip === 0, "error", `꽉 찬(클리핑) 샘플 ${clip}개`, clip, 0);
  let dc = 0;
  for (let i = 0; i < n; i++) dc += L[i] + R[i];
  dc /= 2 * n;
  item(items, "dc", Math.abs(dc) < 0.005, "warn", `DC 치우침 ${dc.toExponential(2)}`, dc, 0.005);

  // 무음 구간 (50ms RMS < -60 dBFS)
  const win = Math.round(0.05 * sr);
  let run = 0, longest = 0, lead = -1;
  for (let s = 0; s + win <= n; s += win) {
    let e = 0;
    for (let i = s; i < s + win; i++) e += L[i] * L[i] + R[i] * R[i];
    const quiet = db(Math.sqrt(e / (2 * win))) < -60;
    run = quiet ? run + win : 0;
    if (run > longest) longest = run;
    if (lead < 0 && !quiet) lead = s;
  }
  item(items, "silence", longest / sr <= 1.0, "warn", `가장 긴 무음 ${r2(longest / sr)}초 (기준 1초 이하)`, r2(longest / sr), 1);
  item(items, "lead_in", lead >= 0 && lead / sr <= 0.2, "warn", `소리가 시작되기까지 ${r2(Math.max(0, lead) / sr)}초 (기준 0.2초 이하)`, r2(Math.max(0, lead) / sr), 0.2);

  const measures = { lufs: r2(lufs), truePeakDb: r2(db(tp)), seconds: r2(n / sr), frames: n };
  if (loop) {
    // 루프 이음매: 끝 → 처음으로 넘어가는 한 샘플 차이를 곡 전체의 샘플 차이 분포와 비교
    // 2차 차분(직선 예측에서 벗어난 정도): 이음매에서 갑자기 꺾이면 "딱" 소리가 납니다
    // 기준: 곡 안 99.9% 값과, 다른 마디 첫머리 ±5ms 안의 가장 큰 값(첫 박에 음이 시작되는 것은 정상) 중 큰 쪽
    const barF = (song.meter * 60 / song.bpm) * sr;
    const near = Math.round(0.005 * sr);
    let seam = 0, p999 = 0, barMax = 0;
    for (const x of [L, R]) {
      const d2 = new Float32Array(n);
      for (let i = 0; i < n; i++) d2[i] = Math.abs(x[i] - 2 * x[(i - 1 + n) % n] + x[(i - 2 + n) % n]);
      seam = Math.max(seam, d2[0], d2[1]);
      const sorted = d2.subarray(2).slice().sort();
      p999 = Math.max(p999, sorted[Math.floor(sorted.length * 0.999)]);
      for (let b = 1; b * barF < n - near; b++) { const c = Math.round(b * barF); for (let i = c - near; i <= c + near; i++) barMax = Math.max(barMax, d2[i]); }
    }
    const lim = Math.max(p999, barMax);
    item(items, "seam_step", seam <= lim, "error", `루프 이음매 꺾임(2차 차분) ${seam.toFixed(4)} (기준 ${lim.toFixed(4)} 이하: 곡 안 99.9% 값과 다른 마디 첫머리 최댓값 중 큰 쪽)`, seam, lim);
    // 고역 에너지(1차 차분) 512샘플 창: 이음매 창을 다른 마디 첫머리 창들과 비교합니다(마디 첫 박에는 원래 음이 시작됨)
    const W = 512;
    const hf = (start) => { let e = 0; for (let k = 0; k < W; k++) { const i = ((start + k) % n + n) % n, j = (i - 1 + n) % n; const a = L[i] - L[j], b = R[i] - R[j]; e += a * a + b * b; } return e; };
    const barFrames = (song.meter * 60 / song.bpm) * sr;
    const vals = [];
    for (let b = 1; b * barFrames < n - W; b++) vals.push(hf(Math.round(b * barFrames) - W / 2));
    vals.sort((a, b) => a - b);
    // 섹션 첫머리(크래시 심벌 등이 원래 들어가는 곳)도 비교 대상에 넣습니다
    let secMax = 0;
    for (const s of score.sections.slice(1)) secMax = Math.max(secMax, hf(Math.round(s.start * (60 / song.bpm) * sr) - W / 2));
    const ref = Math.max(vals[Math.floor(vals.length * 0.9)] || 1e-12, secMax);
    const seamE = hf(n - W / 2);
    const ratio = seamE / Math.max(ref, 1e-12);
    item(items, "seam_click", ratio <= 2, "error", `루프 이음매 고역 에너지 = 다른 마디 첫머리(상위 10%)·섹션 첫머리 최댓값의 ${r2(ratio)}배 (기준 2배 이하)`, r2(ratio), 2);
    measures.seamRatio = r2(ratio);
  }
  return { items, measures };
}

export function summarize(items) {
  const errors = items.filter((i) => i.level === "error").length;
  const warns = items.filter((i) => i.level === "warn").length;
  return { ok: errors === 0, errors, warns, passed: items.filter((i) => i.ok).length, total: items.length };
}
