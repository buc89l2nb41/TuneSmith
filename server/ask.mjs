// 에디터의 "부탁하기" 칸: 이 PC에 설치되어 로그인된 Claude Code를 부탁 한 번마다 실행합니다.
// 화면은 글만 보냅니다. Claude는 열려 있는 곡 하나(name)만 고치고, 저장하면 화면이 바로 따라갑니다(SSE).
//   쓸 수 있음 : 이 폴더 읽기(Read·Glob·Grep, 폴더 밖은 막힘), TuneSmith 곡 도구(아래 TOOLS). 저장은 이 곡 이름으로만(TUNESMITH_ASK_SONG).
//                없는 악기 소리 찾기(WebSearch·WebFetch)와 받아 넣기(sound_add: CC0·퍼블릭 도메인·CC BY만, 라이선스 글을 도구가 직접 확인).
//   못 씀      : 셸 명령, 파일 쓰기·고치기, 다른 곡 저장
import fs from "node:fs";
import path from "node:path";
import { spawn, execFile } from "node:child_process";

const WIN = process.platform === "win32";
const TOOLS = [...["instrument_list", "song_list", "song_get", "song_save", "song_sketch", "song_make", "sound_add"].map((t) => `mcp__tunesmith__${t}`), "WebSearch", "WebFetch"];
// 일하는 동안 사람에게 보이는 말
const DOING = {
  Read: "만드는 법을 살펴보는 중", Glob: "만드는 법을 살펴보는 중", Grep: "만드는 법을 살펴보는 중",
  instrument_list: "쓸 수 있는 악기를 보는 중", song_list: "곡 목록을 보는 중", song_get: "지금 곡을 읽는 중",
  song_sketch: "분위기에 맞는 초안을 쓰는 중", song_save: "악보를 쓰고 검사하는 중", song_make: "연주해서 그림으로 확인하는 중",
  WebSearch: "없는 악기 소리를 찾는 중", WebFetch: "소리의 라이선스를 확인하는 중", sound_add: "악기 소리를 받아 넣는 중",
};

const rules = (name) => `당신은 TuneSmith 에디터의 "부탁하기" 칸에서 사람의 부탁을 받아 게임 음악을 만들거나 고칩니다. 사람은 음악 용어를 모를 수 있고, 당신이 저장하면 에디터가 곧바로 다시 연주해 들려줍니다.
- 부탁이 무엇인지 알 수 있으면 묻지 말고 바로 만드세요. 정말 알 수 없을 때만 쉬운 말로 한두 가지만 묻고 끝내세요.
- 곡 이름은 "${name}" 하나입니다. 저장(song_save, song_sketch의 save)은 이 이름으로만 할 수 있습니다. 파일을 직접 쓰거나 고치지 않습니다.
- 고치는 부탁이면 먼저 song_get {name: "${name}"}으로 지금 곡을 봅니다. 사람이 에디터에서 고쳤을 수 있으니 매번 새로 읽습니다. 부탁과 상관없는 트랙·구간·값은 건드리지 않습니다. notes에 음표 목록([[박, 길이, 음, 세기], ...])으로 적힌 것은 사람이 손으로 고친 것이니 부탁이 없으면 그대로 둡니다.
- 악기는 instrument_list의 이름만 씁니다. 실제 악기 녹음 샘플로 연주되니, 부탁한 악기 소리에 가까운 것을 고릅니다.
- 부탁한 악기가 목록에 없고 비슷한 것으로 대신하기 어려우면, 인터넷에서 그 악기의 녹음 샘플을 찾아 sound_add로 넣고 씁니다(사람에게 묻지 않고 알아서).
  - 찾는 것: 음마다 따로 녹음한 샘플(멀티샘플, 예: erhu_C4.wav, erhu_D4.wav …)이나 타악기 한 번씩 친 소리. 곡 전체 녹음·루프·연주 영상은 안 됩니다.
  - 라이선스는 CC0·퍼블릭 도메인을 먼저 찾고, 없으면 CC BY(출처 표시)를 씁니다. 비상업(NC)·변경 금지(ND)·동일 조건(SA)·라이선스 모름은 쓰지 않습니다. WebFetch로 라이선스가 실제로 적힌 글을 확인하고 그 주소를 license.url에 넣습니다.
  - 받기 쉬운 곳: GitHub 저장소(raw.githubusercontent.com 주소, LICENSE 파일), archive.org, 대학·박물관 샘플 모음. 로그인해야 받는 곳(Freesound 원본 등)은 안 됩니다.
  - 한 번에 너무 많이 받지 않습니다(악기 하나에 샘플 10~40개, 세기 하나). 실패하면 돌아온 파일 목록을 보고 samples·match를 고쳐 다시 부릅니다.
  - 곡 설계의 cc0Only가 true면 CC0·퍼블릭 도메인 소리만 넣습니다.
  - 마지막 답에 어떤 소리를 어디서 받았는지(악기, 만든 사람, 라이선스)를 한 문장으로 꼭 말하고, CC BY면 "게임 크레딧에 출처를 적어야 한다"고 말합니다.
- 멜로디는 직접 씁니다. song_save가 돌려주는 generatedMelody를 출발점으로 고쳐도 됩니다. 강박(1·3박)에는 화음 구성음을 두고, 악구는 4마디로, 같은 리듬을 되풀이하다 4마디째에 마칩니다. 반주·드럼도 notes[구간]에 음표 목록으로 직접 쓸 수 있습니다.
- song_save의 악보 검사(problems)가 깨끗해질 때까지 고칩니다. 소리를 눈으로 확인해야 할 큰 변화면 song_make {name: "${name}", ogg: false}로 한 번 연주하고 overview.png를 Read로 봅니다. 작은 고침이면 연주하지 않아도 됩니다(사람이 에디터에서 바로 듣습니다).
- 기존 곡·게임 음악의 멜로디나 화성 진행을 그대로 옮기지 않습니다. "○○처럼" 부탁이면 장르와 느낌만 살린 새 곡으로 만듭니다.
- 마지막 답은 쉬운 존댓말 두세 문장입니다. 무엇을 어떻게 바꿨는지(악기, 템포, 분위기, 구간)를 말하고, 파일 이름·도구 이름·코드는 말하지 않습니다. 소리가 좋은지는 사람이 듣고 정한다는 것을 기억합니다.`;
// 효과음 화면의 부탁하기: 말로 고치면 fal.ai에 보낼 설명 글을 고쳐 줍니다. 도구는 쓰지 않고(파일·돈 모두 안 건드림), 다시 뽑는 것은 사람이 누릅니다.
export const sfxRules = (sound, info = {}) => `당신은 TuneSmith 에디터 효과음 화면의 "부탁하기" 칸입니다. 사람이 게임 효과음 "${sound}"을(를) 말로 설명하거나 고쳐 달라고 하면, fal.ai 효과음 모델(${info.model || "ElevenLabs Sound Effects"})에 보낼 설명 글을 새로 씁니다.
- 지금 설명 글: ${info.prompt ? JSON.stringify(info.prompt) : "(아직 없음)"} · 길이 ${info.seconds ?? "?"}초${info.note ? ` · 소리 메모: ${info.note}` : ""}
- 설명 글은 영어 한두 문장으로 씁니다(모델이 영어를 잘 알아듣습니다). 무엇이 무엇에 어떻게 부딪히거나 나는지, 재질, 세기, 공간(가까이·실내·실외·울림), 길이감(짧고 건조하게 등)을 구체적으로 적고, 음악·말소리·배경 소음이 섞이지 않게 "no music"처럼 적습니다. ${info.promptMax ? `${info.promptMax}자를 넘지 않습니다.` : ""}
- 부탁이 지금 글을 조금 고치는 것이면 나머지는 살립니다. 다른 게임이나 영화의 소리를 그대로 따라 하라는 부탁이면 그 느낌만 말로 풀어 씁니다.
- 길이를 바꾸는 게 좋겠으면 초를 숫자로 제안합니다.
- 대답 모양: 첫 줄에 <prompt>새 설명 글</prompt>, 길이를 바꾸자면 다음 줄에 <seconds>숫자</seconds>, 그다음 쉬운 존댓말 한두 문장으로 무엇을 바꿨는지. 후보를 뽑는 것은 돈이 들어서 사람이 "후보 뽑기"를 누른다는 것을 기억합니다.`;
const NEW_SONG = (name) => `(새 곡입니다. 아직 "${name}"은 없습니다. 부탁에서 분위기 말을 뽑아 song_sketch {mood, seed: 1, save: "${name}"}로 초안을 만들고, 부탁에 맞게 제목·템포·악기·구간을 고친 뒤 멜로디를 써서 song_save로 저장합니다. 사운드폰트는 사람이 따로 말하지 않으면 초안 그대로 둡니다.)`;

export function findClaude() {
  const home = process.env.USERPROFILE || process.env.HOME || "", exe = WIN ? "claude.exe" : "claude";
  if (process.env.TUNESMITH_CLAUDE) return fs.existsSync(process.env.TUNESMITH_CLAUDE) ? process.env.TUNESMITH_CLAUDE : null;
  const list = [path.join(home, ".local", "bin", exe)];
  const app = path.join(process.env.APPDATA || "", "Claude", "claude-code"); // Claude 데스크톱 앱과 함께 오는 것
  if (process.env.APPDATA && fs.existsSync(app)) {
    const v = fs.readdirSync(app).filter((n) => /^\d+\.\d+\.\d+$/.test(n)).sort((a, b) => b.localeCompare(a, "en", { numeric: true }))[0];
    if (v) { list.push(path.join(app, v, exe)); for (const sub of fs.readdirSync(path.join(app, v))) list.push(path.join(app, v, sub, exe)); }
  }
  for (const d of (process.env.PATH || "").split(path.delimiter)) if (d) list.push(path.join(d, exe));
  return list.find((p) => fs.existsSync(p)) ?? null;
}

// 다른 웹 페이지가 방문자의 브라우저를 통해 여기서 일을 시키지 못하게 합니다.
//   Host: 이 PC 이름만(DNS 리바인딩 막기). Origin이 있으면 바로 이 서버 주소여야 하고("null"도 거절),
//   브라우저가 "다른 사이트에서 온 요청"(Sec-Fetch-Site: cross-site)이라고 알리면 거절합니다.
//   Origin이 없는 요청(curl, 에이전트)은 받습니다. 브라우저는 다른 사이트의 POST에 늘 Origin을 붙입니다.
export const badHost = (req) => !/^(localhost|127\.0\.0\.1|\[::1\]):\d+$/.test(req.headers.host || "");
export function fromElsewhere(req) {
  const host = req.headers.host || "", origin = req.headers.origin;
  if (badHost(req)) return true;
  if (req.headers["sec-fetch-site"] === "cross-site") return true;
  return origin !== undefined && origin !== `http://${host}`;
}

// job: { running, doing, song, messages: [{ who: "me" | "claude", text }], error }
export class Ask {
  constructor(root, { onChange = () => {}, mode = "song" } = {}) { Object.assign(this, { root, onChange, mode }); this.clear(); }
  clear() { this.job = { running: false, doing: "", song: null, messages: [], error: null }; this.session = null; }
  state() { return { available: !!findClaude(), ...this.job, seconds: this.job.running ? Math.round((Date.now() - this.startedAt) / 1000) : 0 }; }

  // name: 고칠(또는 새로 만들) 곡 이름(효과음이면 "묶음/소리"). 지난번과 다른 곡이면 새 대화를 시작합니다.
  // sfx: 효과음 화면이면 { sound, prompt, seconds, model, promptMax, note }
  start(text, name, isNew = false, game = "", sfx = null) {
    if (this.child) throw new Error("앞의 부탁을 아직 만드는 중입니다");
    const exe = findClaude();
    if (!exe) throw new Error("이 PC에서 Claude를 찾지 못했습니다");
    if (name !== this.job.song) this.clear();
    this.startedAt = Date.now();
    const job = this.job;
    job.song = name;
    job.messages.push({ who: "me", text });
    Object.assign(job, { running: true, doing: "부탁을 읽는 중", error: null, stopped: false });
    const mcp = { mcpServers: { tunesmith: { command: process.execPath, args: [path.join(this.root, "makerhub", "server.ts")], env: { TUNESMITH_ASK_SONG: name, ...(game ? { TUNESMITH_ASK_GAME: game } : {}) } } } };
    const args = this.mode === "sfx"
      ? ["-p", "--output-format", "stream-json", "--verbose", "--permission-mode", "default", "--setting-sources", "project", "--tools", "", "--strict-mcp-config", "--append-system-prompt", sfxRules(sfx?.sound || name, sfx || {})]
      : ["-p", "--output-format", "stream-json", "--verbose", "--permission-mode", "default", "--setting-sources", "project",
      "--tools", "Read,Glob,Grep,WebSearch,WebFetch", "--allowedTools", TOOLS.join(","),
      "--strict-mcp-config", "--mcp-config", JSON.stringify(mcp), "--append-system-prompt", rules(name)];
    if (this.session) args.push("--resume", this.session);
    // API 키는 넘기지 않습니다. 로그인된 Claude 요금제로만 돌고, 유료 API 계정은 쓰지 않습니다.
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|ANTHROPIC)/i.test(k)));
    const child = this.child = spawn(exe, args, { cwd: this.root, env, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    child.stdin.on("error", () => {});
    child.stdin.end(this.mode === "sfx" ? `(지금 설명 글: ${JSON.stringify(sfx?.prompt || "")}, 길이 ${sfx?.seconds ?? "?"}초)\n\n${text}` : isNew ? `${NEW_SONG(name)}\n\n${text}` : text);
    let buf = "", err = "", reply = "", failed = false;
    child.stderr.setEncoding("utf8").on("data", (d) => { err = (err + d).slice(-1500); });
    child.stdout.setEncoding("utf8").on("data", (d) => {
      buf += d;
      const lines = buf.split("\n"); buf = lines.pop();
      for (const l of lines) {
        let m; try { m = JSON.parse(l); } catch { continue; }
        if (m.session_id) this.session = m.session_id;
        if (m.type === "assistant") for (const c of m.message?.content ?? []) if (c.type === "tool_use") { job.doing = DOING[c.name.replace("mcp__tunesmith__", "")] ?? job.doing; this.onChange(); }
        if (m.type === "result") { reply = String(m.result ?? "").trim(); failed = !!m.is_error; }
      }
    });
    const end = (error) => {
      if (this.child !== child) return;
      this.child = null;
      if (reply && !error) {
        // 효과음: <prompt>…</prompt>와 <seconds>…</seconds>를 뽑아 화면이 설명 글 칸에 넣게 합니다
        const p = /<prompt>([\s\S]*?)<\/prompt>/.exec(reply), s = /<seconds>\s*([\d.]+)\s*<\/seconds>/.exec(reply);
        const said = reply.replace(/<prompt>[\s\S]*?<\/prompt>/, "").replace(/<seconds>[\s\S]*?<\/seconds>/, "").trim();
        job.messages.push({ who: "claude", text: said || reply, ...(p ? { prompt: p[1].trim() } : {}), ...(s ? { seconds: Number(s[1]) } : {}) });
      }
      Object.assign(job, { running: false, doing: "", error });
      this.onChange();
    };
    child.on("error", (e) => end(`Claude를 실행하지 못했습니다: ${e.message}`));
    child.on("close", (code) => {
      if (job.stopped) return end("멈췄습니다. 그때까지 저장한 것은 곡에 남아 있습니다(되돌리기로 돌아갈 수 있습니다).");
      if (!code && !failed && reply) return end(null);
      const why = reply || err.trim().split("\n").pop() || `끝난 코드 ${code}`;
      end(`만들지 못했습니다. ${/log ?in|auth/i.test(why) ? "Claude 앱에서 로그인을 확인해 주세요." : why}`);
    });
    this.onChange();
  }

  stop() {
    if (!this.child) return;
    this.job.stopped = true;
    if (WIN) execFile("taskkill", ["/PID", String(this.child.pid), "/T", "/F"], () => {}); else this.child.kill();
  }
}
