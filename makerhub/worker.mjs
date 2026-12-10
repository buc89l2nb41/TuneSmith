// 무거운 연주(렌더)를 따로 도는 스레드. 취소되면 본 스레드가 이 워커를 끝냅니다.
import { parentPort, workerData } from "node:worker_threads";
import { makeSong } from "../src/node/make.js";
import { checkDir } from "../src/node/checkdir.js";
import { installPack } from "../src/node/packs.js";
import { makeSfx, checkSfxDir } from "../src/node/sfxmake.js";

try {
  let out;
  if (workerData.kind === "make") {
    out = makeSong(workerData.song, workerData.dir, { ...workerData.opts, onProgress: (f, m) => parentPort.postMessage({ progress: f, message: m }) });
  } else if (workerData.kind === "check") {
    out = checkDir(workerData.dir, { repro: workerData.repro, onProgress: (f, m) => parentPort.postMessage({ progress: f, message: m }) });
  } else if (workerData.kind === "sfx") {
    out = makeSfx(workerData.bank, workerData.dir, { ...workerData.opts, onProgress: (f, m) => parentPort.postMessage({ progress: f, message: m }) });
  } else if (workerData.kind === "sfxcheck") {
    out = await checkSfxDir(workerData.dir, { web: workerData.web, onProgress: (f, m) => parentPort.postMessage({ progress: f, message: m }) });
  } else if (workerData.kind === "pack") {
    out = await installPack(workerData.spec, { onProgress: (f, m) => parentPort.postMessage({ progress: f, message: m }) });
  }
  parentPort.postMessage({ done: out });
} catch (e) {
  // 받은 파일 목록을 같이 돌려줘서, 에이전트가 파일 이름을 고쳐 다시 부를 수 있게 합니다
  const files = e.files ? `\n받은 소리 파일(앞 ${Math.min(e.files.length, 300)}개):\n${e.files.slice(0, 300).join("\n")}` : "";
  parentPort.postMessage({ error: e.message + files, code: e.code || "internal" });
}
