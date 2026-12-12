// 재생 모듈(src/sfx/player.js)을 머리 없는 Chrome·Edge의 OfflineAudioContext에서 돌려 PCM을 받습니다.
// 웹에서 나는 소리가 구운 파일과 같은지 숫자로 비교하는 데 씁니다. Node 전용.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { soundSeconds, SR } from "../sfx/player.js";
import { outputsOf } from "./sfxmake.js";

const PLAYER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../sfx/player.js");

export function browserPath() {
  const c = [process.env.CHROME, "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/google-chrome", "/usr/bin/chromium", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].filter(Boolean);
  return c.find((p) => existsSync(p)) || null;
}

/** 브라우저 페이지 하나를 열어 fn(page)을 돌립니다 */
export async function withPage(fn) {
  const exe = browserPath();
  if (!exe) throw Object.assign(new Error("Chrome이나 Edge를 찾지 못했습니다 (CHROME 환경 변수로 경로를 알려 주세요)"), { code: "missing_program" });
  const { chromium } = await import("playwright-core");
  const browser = await chromium.launch({ executablePath: exe, headless: true });
  try { return await fn(await browser.newPage()); } finally { await browser.close(); }
}

export const decodeF32 = (b64) => { const b = Buffer.from(b64, "base64"); return new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4).slice(); };

/**
 * @param outs 소리 이름 목록, 또는 [{ key, sound, params }] (outputsOf가 돌려준 것)
 * @returns { key: { L, R, sr, loop } }  루프 소리는 voice({ exact })로 두 바퀴 돌려 두 번째 바퀴를 돌려줍니다(구운 루프와 같은 방식)
 */
export async function renderInBrowser(bank, outs, playOpts = {}) {
  if (typeof outs[0] === "string") outs = outputsOf(bank, outs);
  const jobs = outs.map((o) => ({ key: o.key, name: o.sound, params: o.params, loop: bank.sounds[o.sound].loop === true, sec: soundSeconds(bank.sounds[o.sound]), frames: Math.round(soundSeconds(bank.sounds[o.sound]) * SR) }));
  const out = await withPage((page) => page.evaluate(async ({ src, bank, jobs, sr, playOpts }) => {
    const mod = await import(URL.createObjectURL(new Blob([src], { type: "text/javascript" })));
    const b64 = (f) => { const u = new Uint8Array(f.buffer, f.byteOffset, f.byteLength); let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
    const res = {};
    for (const j of jobs) {
      const ctx = new OfflineAudioContext(2, j.loop ? j.frames * 2 : j.frames, sr);
      if (j.loop) mod.createSfx(ctx, bank).voice(j.name, { when: 0, params: j.params, exact: true, until: j.sec * 2, ...playOpts });
      else mod.createSfx(ctx, bank).play(j.name, { when: 0, params: j.params, ...playOpts });
      const buf = await ctx.startRendering();
      const part = (c) => (j.loop ? buf.getChannelData(c).subarray(j.frames) : buf.getChannelData(c));
      res[j.key] = { L: b64(part(0)), R: b64(part(1)), loop: j.loop ? j.frames : 0 };
    }
    return res;
  }, { src: readFileSync(PLAYER, "utf8"), bank, jobs, sr: SR, playOpts }));
  return Object.fromEntries(Object.entries(out).map(([n, v]) => [n, { L: decodeF32(v.L), R: decodeF32(v.R), sr: SR, loop: v.loop ? { start: 0, end: v.loop } : null }]));
}

/**
 * 켜 두는 소리(voice)를 브라우저에서 돌리며 정한 시각에 매개변수를 바꿉니다(게임에서 쓰는 길과 같음: 격자에 맞추지 않은 주파수, set()으로 따라가기).
 * @param steps [{ t(초), params }]  첫 항목은 t = 0
 * @returns { L, R, sr }
 */
export async function renderVoiceInBrowser(bank, name, steps, seconds) {
  const out = await withPage((page) => page.evaluate(async ({ src, bank, name, steps, seconds, sr }) => {
    const mod = await import(URL.createObjectURL(new Blob([src], { type: "text/javascript" })));
    const b64 = (f) => { const u = new Uint8Array(f.buffer, f.byteOffset, f.byteLength); let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
    const ctx = new OfflineAudioContext(2, Math.round(seconds * sr), sr);
    const v = mod.createSfx(ctx, bank).voice(name, { when: 0, params: steps[0].params, until: seconds });
    for (const s of steps.slice(1)) ctx.suspend(Math.round((s.t * sr) / 128) * 128 / sr).then(() => { v.set(s.params); ctx.resume(); });
    const buf = await ctx.startRendering();
    return { L: b64(buf.getChannelData(0)), R: b64(buf.getChannelData(1)) };
  }, { src: readFileSync(PLAYER, "utf8"), bank, name, steps, seconds, sr: SR }));
  return { L: decodeF32(out.L), R: decodeF32(out.R), sr: SR, loop: null };
}

/**
 * 파일 소리(files)를 브라우저의 재생 모듈로 냅니다(게임과 같은 길: 받아서 풀고, 번갈아, vary만큼 흔듦).
 * @param wavs { "<소리>_<번호>": WAV 바이트 } 재생 모듈이 받아 갈 파일
 * @param plays [{ name, when(초), vary }] 이 시각들에 play
 * @returns { L, R, sr, plays: [{ file, pitch, gainDb }], failed }
 */
export async function renderFilesInBrowser(bank, wavs, plays, seconds) {
  const files = Object.fromEntries(Object.entries(wavs).map(([k, b]) => [k, Buffer.from(b).toString("base64")]));
  const out = await withPage((page) => page.evaluate(async ({ src, bank, files, plays, seconds, sr }) => {
    const mod = await import(URL.createObjectURL(new Blob([src], { type: "text/javascript" })));
    const b64 = (f) => { const u = new Uint8Array(f.buffer, f.byteOffset, f.byteLength); let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
    const fetchFn = async (url) => {
      const key = url.replace(/^files\//, "").replace(/\.wav$/, "");
      if (!files[key]) return new Response("", { status: 404 });
      return new Response(Uint8Array.from(atob(files[key]), (c) => c.charCodeAt(0)));
    };
    const ctx = new OfflineAudioContext(2, Math.round(seconds * sr), sr);
    const sfx = mod.createSfx(ctx, bank, { base: "files/", ext: ".wav", fetch: fetchFn });
    const { failed } = await sfx.ready;
    const info = plays.map((p) => { const h = sfx.play(p.name, { when: p.when, vary: p.vary }); return h ? { file: h.file ?? null, pitch: h.pitch ?? null, gainDb: h.gainDb ?? null } : null; });
    const buf = await ctx.startRendering();
    return { L: b64(buf.getChannelData(0)), R: b64(buf.getChannelData(1)), plays: info, failed };
  }, { src: readFileSync(PLAYER, "utf8"), bank, files, plays, seconds, sr: SR }));
  return { L: decodeF32(out.L), R: decodeF32(out.R), sr: SR, plays: out.plays, failed: out.failed };
}
