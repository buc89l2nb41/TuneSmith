// 에디터에서 fal.ai 키 넣기·지우기와 남은 금액 읽기. Node 전용.
//   키는 TuneSmith/.env의 FAL_KEY 한 줄에만 둡니다(다른 줄·주석·줄바꿈 모양은 그대로).
//   읽는 순서는 readFalKey와 같습니다: .env → 환경 변수 FAL_KEY(MakerHub 설정이 넘겨 줌).
//   응답·오류 문구에는 키를 넣지 않고 끝 4자리(12자 이상일 때)만 돌려줍니다.
import { existsSync, readFileSync, writeFileSync, renameSync, rmSync } from "node:fs";
import { ENV_FILE } from "./falsfx.js";

const NAME = "FAL_KEY";
const LINE = /^FAL_KEY=(.*)$/; // readFalKey와 같은 모양

function fileValue(envPath) {
  if (!existsSync(envPath)) return "";
  for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const m = LINE.exec(line);
    if (m) return m[1].trim().replace(/^["']|["']$/g, "");
  }
  return "";
}

const last4 = (v) => (v.length >= 12 ? v.slice(-4) : "");

/** {source: "file"|"hub"|"", last4, hub} — hub: MakerHub 설정(환경 변수)에 값이 있는지 */
export function keyState(envPath = ENV_FILE) {
  const file = fileValue(envPath), hub = process.env.FAL_KEY?.trim() ?? "";
  const v = file || hub;
  return { source: file ? "file" : hub ? "hub" : "", last4: last4(v), hub: !!hub };
}

/** 받을 수 없는 값이면 이유를, 괜찮으면 null. fal 키 모양은 따지지 않습니다. */
export function checkKey(value) {
  if (typeof value !== "string" || !value) return "키를 넣어 주세요";
  if (value.length > 200) return "키가 너무 깁니다 (200자까지)";
  if (/[\s"'`\\]/.test(value)) return "키에 빈칸·줄바꿈·따옴표·역슬래시는 들어갈 수 없습니다";
  return null;
}

/** value를 저장합니다. null이면 그 줄을 지웁니다. 같은 폴더의 임시 파일에 쓴 뒤 바꿔치기합니다. */
export function writeKey(envPath = ENV_FILE, value) {
  if (value !== null) { const why = checkKey(value); if (why) throw Object.assign(new Error(why), { code: "bad_input" }); }
  const text = existsSync(envPath) ? readFileSync(envPath, "utf8") : "";
  const eol = /\r\n/.test(text) ? "\r\n" : "\n";
  const lines = text ? text.split(/\r?\n/) : [];
  const endsWithEol = lines.length > 0 && lines[lines.length - 1] === "";
  if (endsWithEol) lines.pop();
  let done = false;
  const out = [];
  for (const line of lines) {
    if (LINE.test(line)) { if (value !== null && !done) out.push(`${NAME}=${value}`); done = true; }
    else out.push(line);
  }
  if (value !== null && !done) out.push(`${NAME}=${value}`);
  if (!out.length && !existsSync(envPath)) return keyState(envPath);
  const tmp = `${envPath}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, out.length ? out.join(eol) + eol : "", { mode: 0o600 });
    renameSync(tmp, envPath);
  } finally { if (existsSync(tmp)) rmSync(tmp, { force: true }); }
  return keyState(envPath);
}

let cache = null;
/** fal 남은 금액. 읽는 데 돈은 들지 않지만 키에 청구 정보 읽기 권한이 있어야 합니다. */
export async function falBalance(key, { fresh = false, fetchFn = fetch } = {}) {
  if (!key) return { error: "fal 키가 없습니다" };
  if (!fresh && cache?.key === key && Date.now() - cache.at < 30_000) return cache.body;
  let body;
  try {
    const r = await fetchFn("https://api.fal.ai/v1/account/billing?expand=credits", { headers: { Authorization: `Key ${key}` }, signal: AbortSignal.timeout(10_000) });
    const j = await r.json().catch(() => ({}));
    const bal = j?.credits?.current_balance;
    if (r.status === 401 || r.status === 403) body = { error: "이 키로는 잔액을 볼 수 없습니다 (fal 키에 청구 정보 읽기 권한이 없음)" };
    else if (!r.ok || typeof bal !== "number") body = { error: "잔액을 받지 못했습니다" };
    else body = { balance: bal, currency: typeof j.credits.currency === "string" ? j.credits.currency : "USD" };
  } catch { body = { error: "fal.ai에 닿지 못했습니다" }; }
  cache = { key, at: Date.now(), body };
  return body;
}
