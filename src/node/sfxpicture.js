// 효과음 한 장 그림(PNG): 소리마다 한 칸 — 이름·잰 값(글자), 파형, 스펙트로그램(40 Hz~16 kHz, 로그 눈금).
// 에이전트가 소리를 "보는" 데 씁니다. 눈금: 가로줄 100 Hz·1 kHz·10 kHz, 세로줄 0.1초(2초 넘으면 1초).
import { encodePng } from "./picture.js";
import { fft } from "../sfx/measure.js";

// 3×5 글자 (대문자로 그림)
const FONT = {
  A: "010101111101101", B: "110101110101110", C: "011100100100011", D: "110101101101110", E: "111100110100111", F: "111100110100100", G: "011100101101011",
  H: "101101111101101", I: "111010010010111", J: "001001001101010", K: "101101110101101", L: "100100100100111", M: "101111111101101", N: "110101101101101",
  O: "010101101101010", P: "110101110100100", Q: "010101101111011", R: "110101110101101", S: "011100010001110", T: "111010010010010", U: "101101101101111",
  V: "101101101101010", W: "101101111111101", X: "101101010101101", Y: "101101010010010", Z: "111001010100111",
  0: "111101101101111", 1: "010110010010111", 2: "110001010100111", 3: "110001010001110", 4: "101101111001001", 5: "111100110001110", 6: "011100111101111",
  7: "111001010010010", 8: "111101111101111", 9: "111101111001110",
  ".": "000000000000010", "-": "000000111000000", _: "000000000000111", ":": "000010000010000", "/": "001001010100100", "%": "101001010100101",
  "+": "000010111010000", "=": "000111000111000", ">": "100010001010100", "(": "010100100100010", ")": "010001001001010", "!": "010010010000010",
};
const heat = (v) => {
  const stops = [[8, 8, 20], [60, 15, 90], [180, 40, 90], [250, 140, 40], [255, 240, 160]];
  const x = Math.max(0, Math.min(0.9999, v)) * (stops.length - 1), i = Math.floor(x), f = x - i;
  return stops[i].map((c, k) => Math.round(c + (stops[i + 1][k] - c) * f));
};

const TW = 600, TH = 250, PAD = 6;

/**
 * @param tiles [{ name, pcm: { L, R, sr, loop? }, measures, ok }]
 * @returns PNG Buffer
 */
export function sfxPicture(tiles) {
  const cols = tiles.length > 1 ? 2 : 1, rows = Math.ceil(tiles.length / cols);
  const W = TW * cols, H = TH * rows;
  const img = Buffer.alloc(W * H * 3, 0);
  const px = (x, y, c) => { if (x < 0 || y < 0 || x >= W || y >= H) return; const o = (y * W + x) * 3; img[o] = c[0]; img[o + 1] = c[1]; img[o + 2] = c[2]; };
  const rect = (x0, y0, x1, y1, c) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) px(x, y, c); };
  const text = (s, x, y, c, scale = 2) => {
    for (const ch of String(s).toUpperCase()) {
      const g = FONT[ch];
      if (g) for (let r = 0; r < 5; r++) for (let q = 0; q < 3; q++) if (g[r * 3 + q] === "1") rect(x + q * scale, y + r * scale, x + (q + 1) * scale, y + (r + 1) * scale, c);
      x += 4 * scale;
    }
  };
  rect(0, 0, W, H, [16, 18, 24]);
  tiles.forEach((t, idx) => {
    const ox = (idx % cols) * TW, oy = Math.floor(idx / cols) * TH;
    const { L, R, sr } = t.pcm, n = L.length, m = t.measures;
    const x0 = ox + PAD + 28, x1 = ox + TW - PAD, w = x1 - x0; // 왼쪽 28칸은 주파수 글자
    rect(ox, oy, ox + TW, oy + 1, [48, 52, 64]); rect(ox, oy, ox + 1, oy + TH, [48, 52, 64]);
    text(t.name + (t.pcm.loop ? " (LOOP)" : ""), ox + PAD, oy + 5, t.ok ? [150, 230, 150] : [255, 120, 120]);
    text(`${m.seconds}S  PK ${m.peakDb}  RMS ${m.rmsDb}  CTR ${m.centroidHz}HZ  TONAL ${m.tonal}`, ox + PAD, oy + 19, [170, 175, 190]);
    // 시간 눈금
    const sec = n / sr, step = sec > 2 ? 1 : 0.1;
    const xOf = (s) => x0 + Math.round((s / sec) * (w - 1));
    for (let s = 0; s <= sec + 1e-9; s += step) rect(xOf(s), oy + 34, xOf(s) + 1, oy + TH - PAD, [40, 44, 56]);
    // 파형
    const wy = oy + 34, wh = 66, mid = wy + wh / 2, per = n / w;
    rect(x0, Math.round(mid), x1, Math.round(mid) + 1, [40, 44, 56]);
    for (let x = 0; x < w; x++) {
      let mn = 0, mx = 0;
      for (let i = Math.floor(x * per); i < Math.max(Math.floor(x * per) + 1, Math.floor((x + 1) * per)); i++) { const v = ((L[i] || 0) + (R[i] || 0)) / 2; if (v < mn) mn = v; if (v > mx) mx = v; }
      for (let y = Math.round(mid - Math.min(1, mx) * wh / 2); y <= Math.round(mid - Math.max(-1, mn) * wh / 2); y++) px(x0 + x, y, [120, 200, 255]);
    }
    text("+1", ox + PAD, wy, [110, 115, 130], 1); text("-1", ox + PAD, wy + wh - 6, [110, 115, 130], 1);
    // 스펙트로그램: 1024샘플 창을 4096으로 늘려 계산
    const sy = wy + wh + 6, sh = TH - PAD - (sy - oy), WIN = 1024, NF = 4096;
    const re = new Float64Array(NF), im = new Float64Array(NF);
    const fLo = Math.log(40), fHi = Math.log(16000);
    const yOfF = (f) => sy + Math.round(((fHi - Math.log(f)) / (fHi - fLo)) * (sh - 1));
    for (let x = 0; x < w; x++) {
      const c = Math.floor((x + 0.5) * per) - WIN / 2;
      re.fill(0); im.fill(0);
      for (let i = 0; i < WIN; i++) { const j = c + i; if (j >= 0 && j < n) re[i] = ((L[j] + R[j]) / 2) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / WIN)); }
      fft(re, im);
      for (let y = 0; y < sh; y++) {
        const f = Math.exp(fHi - ((fHi - fLo) * y) / (sh - 1));
        const bin = Math.min(NF / 2 - 1, Math.round((f / sr) * NF));
        const dbv = 20 * Math.log10(Math.hypot(re[bin], im[bin]) / (WIN / 4) + 1e-12);
        px(x0 + x, sy + y, heat((dbv + 100) / 80));
      }
    }
    for (const [f, label] of [[100, "100"], [1000, "1K"], [10000, "10K"]]) {
      const y = yOfF(f);
      for (let x = x0; x < x1; x += 4) px(x, y, [200, 200, 210]);
      text(label, ox + PAD, y - 2, [150, 155, 170], 1);
    }
    text(`${+sec.toFixed(2)}S`, x1 - 30, oy + TH - PAD - 8, [220, 220, 230], 1);
  });
  return encodePng(img, W, H);
}
