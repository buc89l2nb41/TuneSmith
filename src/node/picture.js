// 곡 한 장 그림(PNG): 위는 트랙별 피아노롤, 가운데 파형, 아래 스펙트로그램. 에이전트가 소리를 "보는" 데 씁니다.
import { deflateSync } from "node:zlib";

const W = 1200;
const PALETTE = ["#4fc3f7", "#ffb74d", "#81c784", "#e57373", "#ba68c8", "#fff176", "#4db6ac", "#f06292", "#a1887f", "#90a4ae", "#aed581", "#7986cb"];
const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
export function encodePng(rgb, w, h) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 3 + 1)] = 0; rgb.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3); }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    for (let i = 0; i < n; i += len)
      for (let k = 0; k < len / 2; k++) {
        const wr = Math.cos(ang * k), wi = Math.sin(ang * k);
        const ur = re[i + k], ui = im[i + k];
        const vr = re[i + k + len / 2] * wr - im[i + k + len / 2] * wi;
        const vi = re[i + k + len / 2] * wi + im[i + k + len / 2] * wr;
        re[i + k] = ur + vr; im[i + k] = ui + vi; re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
      }
  }
}

function heat(v) {
  // 0..1 → 어두운 남색 → 자주 → 주황 → 노랑
  const stops = [[8, 8, 20], [60, 15, 90], [180, 40, 90], [250, 140, 40], [255, 240, 160]];
  const x = Math.max(0, Math.min(0.9999, v)) * (stops.length - 1);
  const i = Math.floor(x), f = x - i;
  return stops[i].map((c, k) => Math.round(c + (stops[i + 1][k] - c) * f));
}

/** @returns PNG Buffer */
export function songPicture(score, pcm) {
  const rollH = 300, waveH = 120, specH = 220, gap = 6;
  const H = rollH + waveH + specH + gap * 2;
  const img = Buffer.alloc(W * H * 3, 0);
  const px = (x, y, c) => { if (x < 0 || y < 0 || x >= W || y >= H) return; const o = (y * W + x) * 3; img[o] = c[0]; img[o + 1] = c[1]; img[o + 2] = c[2]; };
  const rect = (x0, y0, x1, y1, c) => { for (let y = Math.max(0, y0); y < Math.min(H, y1); y++) for (let x = Math.max(0, x0); x < Math.min(W, x1); x++) px(x, y, c); };
  rect(0, 0, W, H, [16, 18, 24]);
  const seconds = pcm.L.length / pcm.sr;
  const xOf = (t) => Math.round((t / seconds) * (W - 1));
  // 피아노롤
  const pitched = score.notes.filter((n) => !score.tracks[n.track].drums);
  const lo = Math.min(...pitched.map((n) => n.pitch), 48) - 1, hi = Math.max(...pitched.map((n) => n.pitch), 72) + 1;
  const drumRows = 24;
  const rowH = (rollH - drumRows) / (hi - lo + 1);
  const spb = 60 / score.song.bpm;
  for (let b = 0; b <= score.beats; b++) {
    const x = xOf(b * spb);
    const c = b % score.song.meter === 0 ? [48, 52, 64] : [28, 31, 40];
    for (let y = 0; y < rollH; y++) px(x, y, c);
  }
  for (const s of score.sections) { const x = xOf(s.start * spb); for (let y = 0; y < H; y++) px(x, y, [120, 120, 140]); }
  score.notes.forEach((n) => {
    const t = score.tracks[n.track];
    const col = hex(PALETTE[n.track % PALETTE.length]);
    const dim = col.map((v) => Math.round(v * (0.45 + 0.55 * (n.vel / 127))));
    if (t.drums) { rect(xOf(n.t), rollH - drumRows + (n.pitch % 12) * 2, xOf(n.t) + 2, rollH - drumRows + (n.pitch % 12) * 2 + 2, dim); return; }
    const y = Math.round((hi - n.pitch) * rowH);
    rect(xOf(n.t), y, Math.max(xOf(n.t) + 2, xOf(n.t + n.dur)), y + Math.max(2, Math.round(rowH)), dim);
  });
  // 파형 (열마다 최소·최대)
  const y0 = rollH + gap, mid = y0 + waveH / 2;
  const per = pcm.L.length / W;
  for (let x = 0; x < W; x++) {
    let mn = 0, mx = 0;
    for (let i = Math.floor(x * per); i < Math.floor((x + 1) * per); i++) { const v = (pcm.L[i] + pcm.R[i]) / 2; if (v < mn) mn = v; if (v > mx) mx = v; }
    for (let y = Math.round(mid - mx * waveH / 2); y <= Math.round(mid - mn * waveH / 2); y++) px(x, y, [120, 200, 255]);
  }
  // 스펙트로그램 (로그 주파수 40Hz~16kHz)
  const sy = y0 + waveH + gap, N = 2048;
  const re = new Float64Array(N), im = new Float64Array(N);
  const fLo = Math.log(40), fHi = Math.log(16000);
  for (let x = 0; x < W; x++) {
    const c = Math.floor((x + 0.5) * per) - N / 2;
    for (let i = 0; i < N; i++) { const j = Math.min(pcm.L.length - 1, Math.max(0, c + i)); re[i] = ((pcm.L[j] + pcm.R[j]) / 2) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N)); im[i] = 0; }
    fft(re, im);
    for (let y = 0; y < specH; y++) {
      const f = Math.exp(fHi - ((fHi - fLo) * y) / (specH - 1));
      const bin = Math.min(N / 2 - 1, Math.round((f / pcm.sr) * N));
      const mag = Math.hypot(re[bin], im[bin]);
      const dbv = 20 * Math.log10(mag / (N / 4) + 1e-12); // 풀스케일 사인 = 0 dB
      px(x, sy + y, heat((dbv + 100) / 80));
    }
  }
  return encodePng(img, W, H);
}
