// 16비트 스테레오 WAV 인코더. 루프 곡이면 smpl 청크에 루프 지점을 넣습니다(Godot·여러 엔진이 읽음).

export function encodeWav(L, R, sr, loop = null) {
  const n = L.length;
  const dataBytes = n * 4;
  const smplBytes = loop ? 8 + 36 + 24 : 0;
  const buf = new ArrayBuffer(44 + dataBytes + smplBytes);
  const v = new DataView(buf);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, "RIFF"); v.setUint32(4, 36 + dataBytes + smplBytes, true); str(8, "WAVE");
  str(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * 4, true); v.setUint16(32, 4, true); v.setUint16(34, 16, true);
  str(36, "data"); v.setUint32(40, dataBytes, true);
  const q = (x) => Math.max(-32768, Math.min(32767, Math.round(x * 32767)));
  for (let i = 0; i < n; i++) { v.setInt16(44 + i * 4, q(L[i]), true); v.setInt16(46 + i * 4, q(R[i]), true); }
  if (loop) {
    let o = 44 + dataBytes;
    str(o, "smpl"); v.setUint32(o + 4, 36 + 24, true); o += 8;
    v.setUint32(o, 0, true); v.setUint32(o + 4, 0, true); v.setUint32(o + 8, Math.round(1e9 / sr), true);
    v.setUint32(o + 12, 60, true); v.setUint32(o + 16, 0, true); v.setUint32(o + 20, 0, true); v.setUint32(o + 24, 0, true);
    v.setUint32(o + 28, 1, true); v.setUint32(o + 32, 0, true); o += 36;
    v.setUint32(o, 0, true); v.setUint32(o + 4, 0, true); v.setUint32(o + 8, loop.start, true);
    v.setUint32(o + 12, loop.end - 1, true); v.setUint32(o + 16, 0, true); v.setUint32(o + 20, 0, true);
  }
  return new Uint8Array(buf);
}

/** WAV(16비트 PCM) → { L, R, sr, loop } */
export function decodeWav(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (o) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
  if (tag(0) !== "RIFF" || tag(8) !== "WAVE") throw new Error("WAV 파일이 아닙니다");
  let o = 12, sr = 44100, chans = 2, bits = 16, data = null, loop = null;
  while (o + 8 <= bytes.byteLength) {
    const id = tag(o), size = v.getUint32(o + 4, true);
    if (id === "fmt ") { chans = v.getUint16(o + 10, true); sr = v.getUint32(o + 12, true); bits = v.getUint16(o + 22, true); }
    else if (id === "data") data = [o + 8, size];
    else if (id === "smpl" && v.getUint32(o + 8 + 28, true) > 0) loop = { start: v.getUint32(o + 8 + 36 + 8, true), end: v.getUint32(o + 8 + 36 + 12, true) + 1 };
    o += 8 + size + (size & 1);
  }
  if (!data || bits !== 16) throw new Error("16비트 PCM WAV만 읽습니다");
  const n = Math.floor(data[1] / (2 * chans));
  const L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    L[i] = v.getInt16(data[0] + i * 2 * chans, true) / 32767;
    R[i] = chans > 1 ? v.getInt16(data[0] + i * 2 * chans + 2, true) / 32767 : L[i];
  }
  return { L, R, sr, loop };
}
