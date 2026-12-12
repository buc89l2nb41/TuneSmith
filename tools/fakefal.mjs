// 시험용 fal 대역: 실제 fal.ai를 부르지 않고 대기열 → 상태 → 결과 → 소리 받기를 흉내 냅니다(돈이 들지 않음).
// 돌려주는 소리는 예시 레시피(examples/street.sfx.json)를 구운 WAV입니다. 시험과 화면 확인에만 씁니다.
// 이 소리로 만든 후보는 job.json에 fake: true가 남고, 묶음에 넣거나 게임용으로 구울 수 없습니다.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readBank } from "../src/sfx/schema.js";
import { renderSound } from "../src/sfx/synth.js";
import { encodeWav } from "../src/render/wav.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const street = readBank(JSON.parse(readFileSync(path.join(ROOT, "examples/street.sfx.json"), "utf8"))).bank;
const SOUNDS = Object.keys(street.sounds);

/**
 * @param o { fail: "submit"|"status"|"result", steps(IN_PROGRESS 몇 번), sound(돌려줄 예시 소리 이름) }
 * @returns { fetch, calls: [{ url, method, auth, body }] }
 */
export function fakeFal(o = {}) {
  const calls = [];
  let n = 0;
  const reply = (status, json) => ({ ok: status < 400, status, statusText: String(status), headers: { get: () => "application/json" }, text: async () => JSON.stringify(json), arrayBuffer: async () => new ArrayBuffer(0) });
  async function fetch(url, init = {}) {
    calls.push({ url, method: init.method || "GET", auth: init.headers?.Authorization ?? null, body: init.body ? JSON.parse(init.body) : null });
    const u = String(url);
    if (u.startsWith("https://files.fake/")) {
      const name = u.slice("https://files.fake/".length).split("_")[0];
      const pcm = renderSound(street, SOUNDS.includes(name) ? name : "punch");
      const wav = encodeWav(pcm.L, pcm.R, pcm.sr);
      return { ok: true, status: 200, headers: { get: () => "audio/wav" }, arrayBuffer: async () => wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength) };
    }
    const m = /^https:\/\/queue\.fal\.run\/(.+?)(\/requests\/([^/]+)(\/status)?)?$/.exec(u);
    if (!m) return reply(404, { detail: "없는 주소" });
    const [, model, , id, status] = m;
    if (!id) {
      if (o.fail === "submit") return reply(401, { detail: "Invalid key" });
      const rid = `fake-${++n}`, base = `https://queue.fal.run/${model}/requests/${rid}`;
      return reply(200, { request_id: rid, status_url: `${base}/status`, response_url: base });
    }
    if (status) {
      const seen = calls.filter((c) => c.url === u).length;
      if (o.fail === "status") return reply(200, { status: "COMPLETED", error: "content policy" });
      return reply(200, { status: seen <= (o.steps ?? 1) ? "IN_PROGRESS" : "COMPLETED" });
    }
    if (o.fail === "result") return reply(500, { detail: "server error" });
    const body = calls.find((c) => c.method === "POST" && c.url === `https://queue.fal.run/${model}`)?.body ?? {};
    const k = Math.max(1, body.num_samples ?? 1), snd = o.sound ?? "punch";
    const files = Array.from({ length: k }, (_, i) => ({ url: `https://files.fake/${snd}_${id}_${i}.wav`, content_type: "audio/wav" }));
    return reply(200, Array.isArray(body.num_samples) || body.num_samples ? { audio: files, seeds: files.map((_, i) => i) } : { audio: files[0] });
  }
  return { fetch, calls };
}
