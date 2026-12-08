// 무거운 연주(렌더)를 따로 도는 스레드. 취소되면 본 스레드가 이 워커를 끝냅니다.
import { parentPort, workerData } from "node:worker_threads";
import { makeSong } from "../src/node/make.js";
import { checkDir } from "../src/node/checkdir.js";

try {
  let out;
  if (workerData.kind === "make") {
    out = makeSong(workerData.song, workerData.dir, { ...workerData.opts, onProgress: (f, m) => parentPort.postMessage({ progress: f, message: m }) });
  } else if (workerData.kind === "check") {
    out = checkDir(workerData.dir, { repro: workerData.repro, onProgress: (f, m) => parentPort.postMessage({ progress: f, message: m }) });
  }
  parentPort.postMessage({ done: out });
} catch (e) {
  parentPort.postMessage({ error: e.message, code: e.code || "internal" });
}
