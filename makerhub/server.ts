// TuneSmith MakerHub 플러그인: stdio MCP 서버 (포트 없음). 모든 도구는 무료입니다(로컬 계산).
// Claude Code에 직접 붙여도 됩니다: claude mcp add tunesmith -- node makerhub/server.ts
// 규칙: 스키마에 .default()를 쓰지 않습니다. 표준 출력에 글을 쓰지 않습니다(log()만).
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { writeFileSync } from "node:fs";
import { Worker } from "node:worker_threads";
import path from "node:path";
import { runJob, log, PluginError, HUB_MODE, OUTPUT_DIR } from "./hub.ts";
import type { Extra, Job } from "./hub.ts";
import { catalog, kitList } from "../src/core/instruments.js";
import { ROLES } from "../src/core/schema.js";
import { arrange } from "../src/core/arrange.js";
import { checkScore, summarize } from "../src/check/check.js";
import { sketchSong, variant, jingle, MOOD_NAMES } from "../src/core/sketch.js";
import { BANK_FILES, bankAvailable } from "../src/node/banks.js";
import { listSongs, resolveSong, saveSong, songPath } from "../src/node/songs.js";

const server = new McpServer({ name: "tunesmith", version: "0.1.0" });

type Res = Awaited<ReturnType<typeof runJob>>;
/** 결과 요약을 글로도 붙여 에이전트가 바로 읽게 합니다 */
function withText(res: Res, extra: unknown): Res {
  if (extra === undefined) return res; // 실패한 작업은 오류 결과 그대로
  res.content.push({ type: "text" as const, text: typeof extra === "string" ? extra : JSON.stringify(extra, null, 1) });
  return res;
}

function fail(e: unknown): never {
  const err = e as { code?: string; message?: string };
  throw new PluginError(err.code && ["bad_input", "missing_program", "cancelled"].includes(err.code) ? err.code : "internal", err.message || String(e));
}

// 에디터 "부탁하기"로 실행되면 그 곡 이름으로만 저장할 수 있습니다(server/ask.mjs가 정함).
const ONLY_SONG = process.env.TUNESMITH_ASK_SONG || "";
// 게임 곡을 열어 둔 채 새 곡을 부탁하면, 새 곡은 그 게임 폴더에 저장합니다(있던 곡은 있던 곳에).
const ASK_GAME = process.env.TUNESMITH_ASK_GAME || undefined;
function guardSave(name: string | undefined) {
  if (ONLY_SONG && name && name !== ONLY_SONG) fail(Object.assign(new Error(`이번 부탁에서는 "${ONLY_SONG}" 곡만 저장할 수 있습니다`), { code: "bad_input" }));
}

function songInput(args: { file?: string; name?: string; song?: Record<string, unknown> }) {
  try { return resolveSong(args); } catch (e) { fail(e); }
}

/** 워커 스레드에서 무거운 일을 하고, 취소되면 워커를 끝냅니다 */
function inWorker(job: Job, data: Record<string, unknown>): Promise<any> {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL("./worker.mjs", import.meta.url), { workerData: data });
    let last = 0;
    const onAbort = () => { w.terminate(); reject(new PluginError("cancelled", "취소했습니다.")); };
    job.signal.addEventListener("abort", onAbort, { once: true });
    w.on("message", (m) => {
      if (m.progress !== undefined) {
        const now = Date.now();
        if (now - last > 150 || m.progress >= 1) { last = now; void job.progress(Math.round(m.progress * 100), 100, m.message); }
      } else if (m.done !== undefined) { job.signal.removeEventListener("abort", onAbort); resolve(m.done); }
      else if (m.error) { job.signal.removeEventListener("abort", onAbort); reject(new PluginError(m.code === "missing_program" || m.code === "bad_input" ? m.code : "internal", m.error)); }
    });
    w.on("error", (e) => { job.signal.removeEventListener("abort", onAbort); reject(new PluginError("internal", e.message)); });
  });
}

const songRef = {
  file: z.string().optional().describe("곡 설계 파일 또는 내보낸 폴더 경로 (TuneSmith 폴더 기준 또는 절대 경로)"),
  name: z.string().optional().describe("songs/ 또는 examples/ 의 곡 이름 (확장자 없이)"),
  song: z.record(z.any()).optional().describe("곡 설계 JSON을 직접 넘길 때"),
};

// ---------------------------------------------------------------- 목록·안내
server.registerTool("instrument_list", {
  title: "악기·역할·분위기 목록",
  description: "쓸 수 있는 악기(실제 녹음 샘플, 음역 포함), 트랙 역할과 스타일, 드럼 세트, 분위기 이름, 사운드폰트 상태를 돌려줍니다. 곡 설계를 쓰기 전에 봅니다. 무료.",
  inputSchema: {},
}, (args, extra) => runJob({ tool: "instrument_list", args, extra: extra as unknown as Extra, paid: false, schema: z.object({}) }, async (job) => {
  await job.progress(0, 1, "목록을 모으는 중입니다");
  const data = {
    instruments: catalog().map((i: any) => ({ name: i.name, ko: i.ko, family: i.family, range: i.range, banks: i.banks, ...(i.variantOf ? { variantOf: i.variantOf } : {}), kits: i.kits })),
    roles: ROLES, kits: kitList().map((k) => ({ name: k.name, ko: k.ko, banks: k.banks })), moods: MOOD_NAMES,
    banks: Object.fromEntries(Object.entries(BANK_FILES).map(([k, v]: [string, any]) => [k, { ...v, available: bankAvailable(k) }])),
    notation: "멜로디: \"F#5:1 A5:.5 B5:.5 | D6:2 r:2\" (음:박 길이, r=쉼표, |=마디 줄, @세기, D5+F#5=동시). 화성: \"D | Bm | G A | D\" (마디는 |, 한 마디에 여럿이면 빈칸)",
  };
  writeFileSync(path.join(job.dir, "instruments.json"), JSON.stringify(data, null, 2));
  await job.progress(1, 1, "끝났습니다");
  return { files: ["instruments.json"] };
}).then((r) => withText(r, "instruments.json에 목록이 있습니다. 악기 이름은 instruments[].name을 그대로 씁니다.")));

server.registerTool("song_list", {
  title: "곡 목록",
  description: "songs/(내 곡), 연결한 게임 폴더(kind: game), examples/(예시)에 있는 곡 설계 목록을 돌려줍니다. 무료.",
  inputSchema: {},
}, async (args, extra) => {
  let list: unknown[] = [];
  const r = await runJob({ tool: "song_list", args, extra: extra as unknown as Extra, paid: false, schema: z.object({}) }, async (job) => {
    await job.progress(0, 1, "곡을 찾는 중입니다");
    list = listSongs();
    writeFileSync(path.join(job.dir, "songs.json"), JSON.stringify(list, null, 2));
    await job.progress(1, 1, "끝났습니다");
    return { files: ["songs.json"] };
  });
  return withText(r, list);
});

// ---------------------------------------------------------------- 곡 설계 쓰기
const sketchShape = {
  mood: z.string().min(1).max(200).describe("분위기 말 (예: '밝은 정원 산책', 'battle', '슬픈 이별') 또는 분위기 키 (bright, cozy, sad, mysterious, heroic, battle, playful, menu, lofi, boombap, trap, rock, funk)"),
  seed: z.number().int().min(0).max(4294967295).optional().describe("시드 (같은 시드 = 같은 초안). 없으면 1"),
  title: z.string().max(80).optional(),
  bars: z.number().int().min(2).max(32).optional().describe("섹션당 마디 수 (없으면 8)"),
  banks: z.enum(["safe", "all"]).optional().describe("safe = MuseScore_General만(MIT), all = GeneralUser GS도 씀"),
  save: z.string().optional().describe("이 이름으로 songs/에 저장 (에디터에 바로 보임)"),
};
server.registerTool("song_sketch", {
  title: "분위기로 곡 초안 만들기",
  description: "분위기 말로 곡 설계 초안(조성·템포·화성 진행·섹션·악기 편성)을 확정적으로 만듭니다. 멜로디는 비워 두면 생성기가 채웁니다. 초안을 받아 song_save로 고쳐 쓰고 song_make로 소리를 냅니다. 무료.",
  inputSchema: sketchShape,
}, async (args, extra) => {
  let song: any;
  const r = await runJob({ tool: "song_sketch", args, extra: extra as unknown as Extra, paid: false, schema: z.object(sketchShape) }, async (job) => {
    await job.progress(0, 1, "초안을 쓰는 중입니다");
    guardSave(args.save);
    song = sketchSong(args);
    writeFileSync(path.join(job.dir, "sketch.song.json"), JSON.stringify(song, null, 2));
    if (args.save) { try { saveSong(args.save, song, { game: ASK_GAME }); } catch (e) { fail(e); } }
    await job.progress(1, 1, "끝났습니다");
    return { files: ["sketch.song.json"] };
  });
  return withText(r, { song, saved: args.save ? songPath(args.save) : null });
});

const saveShape = { name: z.string().describe("곡 이름 (영문·숫자·_·-)"), song: z.record(z.any()).describe("곡 설계 JSON 전체") };
server.registerTool("song_save", {
  title: "곡 설계 저장·악보 검사",
  description: "곡 설계를 songs/<name>.song.json에 저장하고(에디터 화면이 바로 바뀜) 악보 검사(형식·마디·음역·조성·충돌)를 돌려줍니다. 비워 둔 멜로디를 생성기가 어떻게 채웠는지도 글 표기로 돌려주니, 그것을 고쳐 다시 저장하면 됩니다. 소리는 내지 않습니다(빠름). 무료.",
  inputSchema: saveShape,
}, async (args, extra) => {
  let out: any;
  const r = await runJob({ tool: "song_save", args, extra: extra as unknown as Extra, paid: false, schema: z.object(saveShape) }, async (job) => {
    await job.progress(0, 1, "저장하는 중입니다");
    guardSave(args.name);
    let p = "";
    try { p = saveSong(args.name, args.song, { game: ASK_GAME }); } catch (e) { fail(e); }
    const score = arrange(args.song);
    const items = checkScore(score);
    out = { saved: p, summary: summarize(items), problems: items.filter((i: any) => i.level !== "pass"), generatedMelody: score.generated, seconds: score.seconds ? +score.seconds.toFixed(2) : null };
    writeFileSync(path.join(job.dir, "score-check.json"), JSON.stringify(out, null, 2));
    await job.progress(1, 1, "끝났습니다");
    return { files: ["score-check.json"] };
  });
  return withText(r, out);
});

const getShape = { name: z.string().describe("곡 이름") };
server.registerTool("song_get", {
  title: "곡 설계 읽기",
  description: "저장된 곡 설계와, 생성기가 채운 멜로디의 글 표기를 돌려줍니다. 사람이 에디터에서 고친 내용을 읽을 때 씁니다. 무료.",
  inputSchema: getShape,
}, async (args, extra) => {
  let out: any;
  const r = await runJob({ tool: "song_get", args, extra: extra as unknown as Extra, paid: false, schema: z.object(getShape) }, async (job) => {
    await job.progress(0, 1, "읽는 중입니다");
    const { song, source } = songInput({ name: args.name });
    const score = arrange(song);
    out = { source, song, generatedMelody: score.generated, errors: score.errors };
    writeFileSync(path.join(job.dir, "song.json"), JSON.stringify(out, null, 2));
    await job.progress(1, 1, "끝났습니다");
    return { files: ["song.json"] };
  });
  return withText(r, out);
});

const variantShape = { ...songRef, kind: z.enum(["battle", "menu", "calm", "intense", "victory", "defeat"]).describe("battle/menu/calm/intense = 같은 곡의 상황별 변주(루프), victory/defeat = 2마디 징글(루프 아님)"), save: z.string().optional().describe("이 이름으로 songs/에 저장") };
server.registerTool("song_variant", {
  title: "상황별 변주·징글 만들기",
  description: "곡 하나에서 전투·메뉴·휴식·긴장 변주(화성·멜로디는 같고 템포·기운·편성이 다름) 또는 승리·패배 징글의 곡 설계를 만듭니다. 소리는 song_make로 냅니다. 무료.",
  inputSchema: variantShape,
}, async (args, extra) => {
  let song: any;
  const r = await runJob({ tool: "song_variant", args, extra: extra as unknown as Extra, paid: false, schema: z.object(variantShape) }, async (job) => {
    await job.progress(0, 1, "변주를 만드는 중입니다");
    guardSave(args.save);
    const base = songInput(args).song;
    try { song = args.kind === "victory" || args.kind === "defeat" ? jingle(base, args.kind) : variant(base, args.kind); } catch (e) { fail(Object.assign(e as object, { code: "bad_input" })); }
    writeFileSync(path.join(job.dir, `${args.kind}.song.json`), JSON.stringify(song, null, 2));
    if (args.save) { try { saveSong(args.save, song, { game: ASK_GAME }); } catch (e) { fail(e); } }
    await job.progress(1, 1, "끝났습니다");
    return { files: [`${args.kind}.song.json`] };
  });
  return withText(r, { song });
});

// ---------------------------------------------------------------- 소리 내기·검사
const makeShape = {
  ...songRef,
  stems: z.boolean().optional().describe("트랙별 WAV(스템)도 만들기 (시간이 트랙 수만큼 더 걸림)"),
  ogg: z.boolean().optional().describe("OGG도 만들기 (없으면 만듦, ffmpeg 필요)"),
  out: z.string().optional().describe("내보낼 파일 이름 (없으면 곡 제목)"),
};
server.registerTool("song_make", {
  title: "연주하고 내보내기",
  description: "곡 설계를 실제 악기 샘플(사운드폰트)로 연주해 WAV(루프 지점 smpl 포함)·루프 메타 JSON·OGG·MIDI·박자 JSON·한 장 그림(overview.png: 피아노롤·파형·스펙트로그램)·검사 보고(report.json)를 만듭니다. 같은 곡 설계면 같은 WAV 해시가 나옵니다. overview.png를 직접 보고 판단합니다. 무료(로컬 계산).",
  inputSchema: makeShape,
}, async (args, extra) => {
  let rep: any;
  const r = await runJob({ tool: "song_make", args, extra: extra as unknown as Extra, paid: false, schema: z.object(makeShape) }, async (job) => {
    await job.progress(0, 100, "곡을 읽는 중입니다");
    const { song } = songInput(args);
    rep = await inWorker(job, { kind: "make", song, dir: job.dir, opts: { stems: !!args.stems, ogg: args.ogg !== false, name: args.out } });
    return { files: rep.files };
  });
  if (rep) return withText(r, { ok: rep.ok, summary: rep.summary, problems: rep.items.filter((i: any) => i.level !== "pass"), measures: rep.measures, wavSha256: rep.wavSha256, files: rep.files, picture: path.join(r.structuredContent.job ? path.join(OUTPUT_DIR, String(r.structuredContent.job)) : "", "overview.png") });
  return r;
});

const checkShape = { dir: z.string().describe("song_make가 만든 폴더 (TuneSmith 폴더 기준 또는 절대 경로)"), repro: z.boolean().optional().describe("같은 곡 설계로 다시 연주해 WAV 해시가 같은지도 봄") };
server.registerTool("song_check", {
  title: "내보낸 곡 검사",
  description: "내보낸 폴더의 WAV와 곡 설계를 다시 검사합니다: 악보(마디·음역·조성), 소리(길이·라우드니스·트루 피크·클리핑·루프 이음매·무음), 루프 메타 일치, (repro) 같은 시드 → 같은 해시. 판정은 report의 ok에 담습니다. 무료.",
  inputSchema: checkShape,
}, async (args, extra) => {
  let rep: any;
  const r = await runJob({ tool: "song_check", args, extra: extra as unknown as Extra, paid: false, schema: z.object(checkShape) }, async (job) => {
    await job.progress(0, 100, "검사를 시작합니다");
    const dir = path.isAbsolute(args.dir) ? args.dir : path.join(process.cwd(), args.dir);
    rep = await inWorker(job, { kind: "check", dir, repro: !!args.repro });
    writeFileSync(path.join(job.dir, "check.json"), JSON.stringify(rep, null, 2));
    return { files: ["check.json"] };
  });
  if (rep) return withText(r, { ok: rep.ok, summary: rep.summary, problems: rep.items.filter((i: any) => i.level !== "pass"), measures: rep.measures });
  return r;
});

const transport = new StdioServerTransport();
await server.connect(transport);
process.stdin.on("close", () => process.exit(0));
log(`tunesmith ready (hub mode: ${HUB_MODE}, outputs: ${OUTPUT_DIR})`);
