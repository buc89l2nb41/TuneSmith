// 재생 모듈(src/sfx/player.js)을 머리 없는 Chrome·Edge의 OfflineAudioContext에서 돌려 PCM을 받습니다.
// 웹에서 나는 소리가 구운 파일과 같은지 숫자로 비교하는 데 씁니다. Node 전용.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { soundSeconds, SR } from "../sfx/player.js";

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
 * @param jobs [{ name, frames, opts }] opts는 play()에 그대로 넘김
 * @returns { 이름: { L, R, sr } }
 */
export async function renderInBrowser(bank, names, playOpts = {}) {
  const jobs = names.map((n) => ({ name: n, frames: Math.round(soundSeconds(bank.sounds[n]) * SR) }));
  const out = await withPage((page) => page.evaluate(async ({ src, bank, jobs, sr, playOpts }) => {
    const mod = await import(URL.createObjectURL(new Blob([src], { type: "text/javascript" })));
    const b64 = (f) => { const u = new Uint8Array(f.buffer, f.byteOffset, f.byteLength); let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
    const res = {};
    for (const j of jobs) {
      const ctx = new OfflineAudioContext(2, j.frames, sr);
      mod.createSfx(ctx, bank).play(j.name, { when: 0, ...playOpts });
      const buf = await ctx.startRendering();
      res[j.name] = { L: b64(buf.getChannelData(0)), R: b64(buf.getChannelData(1)) };
    }
    return res;
  }, { src: readFileSync(PLAYER, "utf8"), bank, jobs, sr: SR, playOpts }));
  return Object.fromEntries(Object.entries(out).map(([n, v]) => [n, { L: decodeF32(v.L), R: decodeF32(v.R), sr: SR, loop: null }]));
}
