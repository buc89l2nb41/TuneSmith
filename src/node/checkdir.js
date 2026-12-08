// 내보낸 폴더 다시 검사: WAV를 읽어 소리 검사, 곡 설계로 악보 검사, (선택) 새로 연주해 해시가 같은지.
import { readFileSync, readdirSync, existsSync } from "node:fs";
import path from "node:path";
import { arrange } from "../core/arrange.js";
import { checkScore, checkAudio, summarize } from "../check/check.js";
import { decodeWav, encodeWav } from "../render/wav.js";
import { renderSong, sha } from "./make.js";

export function checkDir(dir, opts = {}) {
  if (!existsSync(dir)) throw Object.assign(new Error(`폴더가 없습니다: ${dir}`), { code: "bad_input" });
  const files = readdirSync(dir);
  const songFile = files.find((f) => f.endsWith(".song.json"));
  const wavFile = files.find((f) => f.endsWith(".wav"));
  if (!songFile || !wavFile) throw Object.assign(new Error("폴더에 .song.json과 .wav가 모두 있어야 합니다"), { code: "bad_input" });
  const prog = opts.onProgress || (() => {});
  prog(0.1, "파일을 읽는 중입니다");
  const song = JSON.parse(readFileSync(path.join(dir, songFile), "utf8"));
  const bytes = readFileSync(path.join(dir, wavFile));
  const pcm = decodeWav(bytes);
  const score = arrange(song);
  const items = checkScore(score);
  let measures = {};
  if (!score.errors.length) {
    prog(0.3, "소리를 검사하는 중입니다");
    const a = checkAudio(pcm, score);
    items.push(...a.items);
    measures = a.measures;
    const loopFile = files.find((f) => f.endsWith(".loop.json"));
    if (loopFile) {
      const meta = JSON.parse(readFileSync(path.join(dir, loopFile), "utf8"));
      const fileSha = sha(bytes);
      items.push({ id: "meta_hash", ok: meta.wavSha256 === fileSha, level: meta.wavSha256 === fileSha ? "pass" : "error", msg: meta.wavSha256 === fileSha ? "루프 메타의 해시가 WAV와 같습니다" : "루프 메타의 해시가 WAV와 다릅니다 (WAV를 따로 고쳤나요?)" });
      const loopOk = !!pcm.loop === !!meta.loop && (!meta.loop || (pcm.loop.start === meta.loop.start && pcm.loop.end === meta.loop.end));
      items.push({ id: "meta_loop", ok: loopOk, level: loopOk ? "pass" : "error", msg: loopOk ? "WAV smpl 루프와 루프 메타가 같습니다" : "WAV smpl 루프와 루프 메타가 다릅니다" });
    }
    if (opts.repro) {
      prog(0.5, "같은 시드로 다시 연주하는 중입니다");
      const r = renderSong(song);
      const again = sha(encodeWav(r.pcm.L, r.pcm.R, r.pcm.sr, r.pcm.loop));
      const same = again === sha(bytes);
      items.push({ id: "repro", ok: same, level: same ? "pass" : "error", msg: same ? "같은 곡 설계를 다시 연주하니 WAV 해시가 같습니다" : "다시 연주한 WAV 해시가 다릅니다", value: again.slice(0, 16), limit: sha(bytes).slice(0, 16) });
    }
  }
  prog(1, "끝났습니다");
  return { ok: summarize(items).ok, summary: summarize(items), items, measures, dir };
}
