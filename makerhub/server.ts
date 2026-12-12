// TuneSmith MakerHub 플러그인: stdio MCP 서버 (포트 없음). sfx_generate(fal.ai)만 돈이 들고, 나머지는 무료입니다(로컬 계산).
// Claude Code에 직접 붙여도 됩니다: claude mcp add tunesmith -- node makerhub/server.ts
// 규칙: 스키마에 .default()를 쓰지 않습니다. 표준 출력에 글을 쓰지 않습니다(log()만).
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { writeFileSync, readFileSync, existsSync } from "node:fs";
import { Worker } from "node:worker_threads";
import path from "node:path";
import { runJob, log, PluginError, HUB_MODE, OUTPUT_DIR } from "./hub.ts";
import type { Extra, Job } from "./hub.ts";
import { catalog, kitList } from "../src/core/instruments.js";
import { ROLES } from "../src/core/schema.js";
import { arrange } from "../src/core/arrange.js";
import { checkScore, summarize } from "../src/check/check.js";
import { sketchSong, variant, jingle, MOOD_NAMES } from "../src/core/sketch.js";
import { BANK_FILES, bankAvailable, refreshPacks } from "../src/node/banks.js";
import { listSongs, resolveSong, saveSong, songPath } from "../src/node/songs.js";
import { resolveBank, saveBank, sfxBrief, filesDirOf, SFX_DIR } from "../src/node/sfxmake.js";
import { pickCandidate, setClip, loadClip } from "../src/node/sfxfiles.js";
import { sfxPicture } from "../src/node/sfxpicture.js";
import { measure } from "../src/sfx/measure.js";
import { writeChips } from "../src/node/sfxexport.js";
import { CHIP_KINDS, CHIP_KNOBS } from "../src/sfx/chip.js";
import { generateSfx, checkRequest, readFalKey, listJobs, spent, modelOf, copyCandidates } from "../src/node/falsfx.js";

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
  refreshPacks();
  const data = {
    instruments: catalog().map((i: any) => ({ name: i.name, ko: i.ko, family: i.family, range: i.range, banks: i.banks, ...(i.variantOf ? { variantOf: i.variantOf } : {}), ...(i.pack ? { pack: i.pack.id, license: i.pack.license } : {}), kits: i.kits })),
    roles: ROLES, kits: kitList().map((k) => ({ name: k.name, ko: k.ko, banks: k.banks, ...(k.keys ? { keys: k.keys } : {}) })), moods: MOOD_NAMES,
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
  mood: z.string().min(1).max(200).describe("분위기 말 (예: '밝은 정원 산책', 'battle', '슬픈 이별') 또는 분위기 키 (bright, cozy, sad, mysterious, heroic, battle, playful, menu, lofi, boombap, trap, rock, funk, temple, bazaar). temple·bazaar는 인도풍(TuneSmith India 사운드폰트 필요)"),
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
    refreshPacks();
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
    refreshPacks();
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

// ---------------------------------------------------------------- 없는 악기 소리 받기
const sampleShape = z.object({
  file: z.string().describe("받은 파일(또는 zip 안) 경로나 파일 이름"),
  note: z.union([z.string(), z.number()]).optional().describe("선율 악기: 이 샘플의 음 (\"C4\" 또는 MIDI 번호). 없으면 파일 이름에서 읽고, 실제 음높이는 재서 씁니다"),
  key: z.number().int().min(0).max(127).optional().describe("드럼 세트(kit): 이 소리를 둘 건반 (없으면 36부터 차례로)"),
  label: z.string().optional().describe("드럼 세트(kit): 건반 이름 (예: \"큰북\")"),
});
const packShape = {
  id: z.string().describe("묶음 이름 (영문 소문자·숫자·_, 예: erhu_vcsl)"),
  title: z.string().describe("묶음 이름 (사람이 읽는 이름, 예: \"얼후 (Freesound 사용자 ○○)\")"),
  source: z.string().describe("소리를 찾은 페이지 주소"),
  license: z.object({
    code: z.enum(["CC0-1.0", "PD", "CC-BY-4.0", "CC-BY-3.0"]).describe("라이선스. 비상업(NC)·변경 금지(ND)·동일 조건(SA)은 받지 않습니다"),
    url: z.string().describe("라이선스가 적힌 글의 주소 (저장소 LICENSE 파일, 소리 페이지 등). 도구가 직접 읽어 확인합니다"),
    credit: z.string().describe("만든 사람·출처 문구 (CC BY면 게임 크레딧에 들어갈 글)"),
  }),
  files: z.array(z.object({ url: z.string().describe("소리 파일(wav·flac·mp3·ogg·aiff) 또는 zip의 https 주소") })).describe("받을 파일 (300개, 합쳐 600MB까지)"),
  instruments: z.array(z.object({
    name: z.string().describe("곡 설계에 쓸 악기(또는 드럼 세트) 이름 (영문 소문자, 이미 있는 이름과 겹치면 안 됨)"),
    ko: z.string().describe("한국어 이름"),
    kind: z.enum(["melodic", "kit"]).describe("melodic: 음마다 샘플이 있는 선율 악기, kit: 건반 하나에 소리 하나인 타악기"),
    family: z.string().optional().describe("선율 악기 갈래: keys, mallet, organ, guitar, bass, strings, ensemble, brass, reed, pipe, synth, ethnic, perc, sfx, other"),
    sustain: z.boolean().optional().describe("길게 끄는 소리(관악·현악 지속음)면 true: 반복 구간을 만들어 길게 끌 수 있게 함"),
    samples: z.array(sampleShape).optional().describe("쓸 샘플 목록"),
    match: z.string().optional().describe("samples 대신: 받은 파일 경로에 맞는 정규식 (예: \"Sustain/.*\\.wav$\")"),
    range: z.array(z.number().int()).length(2).optional().describe("선율 악기 음역 [낮은, 높은] MIDI (없으면 샘플 음높이에서)"),
  })).describe("이 묶음으로 만들 악기 (8개까지)"),
};
server.registerTool("sound_add", {
  title: "없는 악기 소리 받아 넣기",
  description: "instrument_list에 없는 악기 소리를 인터넷의 녹음 샘플로 받아 사운드폰트로 묶고 악기 목록에 넣습니다. 라이선스는 CC0·퍼블릭 도메인·CC BY만 됩니다: license.url의 글을 직접 읽어 그 라이선스가 적혀 있는지 확인하고, 아니면 받지 않습니다. 선율 악기는 샘플마다 음높이를 재서 건반에 놓습니다(음마다 따로 녹음한 샘플이 좋습니다. 곡 한 개 녹음은 안 됩니다). 실패하면 받은 파일 목록을 돌려주니 파일 이름을 고쳐 다시 부르면 됩니다(받은 파일은 다시 받지 않음). 무료.",
  inputSchema: packShape,
}, async (args, extra) => {
  let rep: any;
  const r = await runJob({ tool: "sound_add", args, extra: extra as unknown as Extra, paid: false, schema: z.object(packShape) }, async (job) => {
    await job.progress(0, 100, "소리를 찾아 받을 준비를 합니다");
    rep = await inWorker(job, { kind: "pack", spec: args });
    writeFileSync(path.join(job.dir, "pack.json"), JSON.stringify(rep, null, 2));
    return { files: ["pack.json"] };
  });
  if (rep) {
    refreshPacks();
    const odd = rep.report.filter((x: any) => x.nameOff).map((x: any) => `${x.file}: 이름보다 ${x.nameOff > 0 ? "+" : ""}${x.nameOff}반음 (잰 값을 씀)`);
    return withText(r, { added: rep.instruments.map((i: any) => ({ name: i.name, ko: i.ko, kind: i.kind, range: i.range, keys: i.keys, samples: i.samples })), license: rep.license, sizeMB: rep.sizeMB,
      note: `악기 이름을 곡 설계에 그대로 쓰면 됩니다(드럼 세트는 kit). ${rep.license.code.startsWith("CC-BY") ? "CC BY라 내보내기에 CREDITS.txt가 생기고, 게임 크레딧에 출처를 적어야 합니다. " : ""}사람에게 어떤 소리를 어디서 받았는지(라이선스·만든 사람) 꼭 말합니다.`,
      ...(odd.length ? { pitchNotes: odd } : {}) });
  }
  return r;
});

// ---------------------------------------------------------------- 합성 효과음
const SFX_GUIDE = [
  "레시피(sfx 형식 1): { title, seed, sounds: { 이름: { gain?, layers: [층...] } } }.",
  "층: { src, at?(초), dur(초), freq(Hz, 오실레이터만), detune?(센트), gain?, filters?: [{ type, freq, q? }], pan?(-1~1) }.",
  "src: sine·triangle·square·sawtooth(오실레이터), white·pink·brown(시드 노이즈). 필터 type: lowpass·highpass·bandpass·notch (q는 Web Audio와 같음: 저역·고역통과는 dB, 대역통과·노치는 Q).",
  "freq·detune·gain·필터의 freq·q는 숫자이거나 점 목록 [[시각, 값, 종류]]입니다. 시각은 층이 시작한 뒤의 초, 종류는 step(기본)·lin·exp·target(네 번째 값 = 시정수 초). exp는 0을 지나지 못하니 0 대신 0.0001을 씁니다.",
  "예: 떨어지는 음 { src: \"sine\", dur: 0.3, freq: [[0, 90], [0.3, 40, \"exp\"]], gain: [[0, 0.0001], [0.012, 0.5, \"exp\"], [0.3, 0.0001, \"exp\"]] }, 노이즈 한 번 { src: \"white\", dur: 0.35, gain: [[0, 0.6], [0.35, 0.0001, \"exp\"]], filters: [{ type: \"lowpass\", freq: 900, q: 0.7 }] }.",
  "소리 크기는 자동으로 맞추지 않습니다(웹 재생과 파일이 같아야 하므로). 끝은 gain을 0.0001까지 내려 닫습니다.",
  "이어지는 소리(엔진·경적·배경음): 소리에 loop: true와 seconds(루프 길이)를 주면 이음매 없는 루프로 굽습니다. dur가 없는 층은 루프 내내 이어지고(값은 숫자나 매개변수 식만), dur가 있는 층은 루프마다 한 번씩 납니다. 이어지는 층의 주파수는 루프 길이에 맞는 격자로 조금 옮겨집니다(report의 grid).",
  "매개변수: 소리에 params: { speed: { min, max, value } }를 선언하고, 값 자리에 { base, plus: { speed: 5.2 }, min?, max? }를 쓰면 base + 5.2 × speed가 됩니다. bake: [{ name, params }]를 주면 그 값마다 파일을 굽습니다(<소리>_<name>.wav, loops.json에 정리).",
  "흔들림: 층에 lfo: { to: gain·freq·detune, rate(Hz), depth }. 웹에서는 sfx.voice(이름)으로 켜 두고 .set({ speed })로 움직입니다.",
].join(" ");
const sfxShape = {
  file: z.string().optional().describe("레시피 파일(*.sfx.json) 또는 sfx_make가 만든 폴더 경로 (TuneSmith 폴더 기준 또는 절대 경로)"),
  name: z.string().optional().describe("sfx/ 또는 examples/ 의 레시피 이름 (확장자 없이, 예: street)"),
  bank: z.record(z.any()).optional().describe("레시피 JSON을 직접 넘길 때"),
  only: z.array(z.string()).optional().describe("이 소리들만 굽기 (없으면 전부)"),
  params: z.record(z.number()).optional().describe("매개변수 값 { 이름: 값 }: 이 값으로 굽습니다 (없으면 소리의 기본값, bake가 있는 소리는 bake의 값이 우선)"),
  save: z.string().optional().describe("이 이름으로 sfx/<이름>.sfx.json에 저장"),
  ogg: z.boolean().optional().describe("OGG도 만들기 (없으면 만듦, ffmpeg 필요)"),
  from_job: z.string().optional().describe("앞 회차 작업 번호. 소리마다 잰 값이 어떻게 바뀌었는지(changed)를 돌려줍니다"),
};
server.registerTool("sfx_make", {
  title: "합성 효과음 굽기",
  description: `효과음 레시피(오실레이터·노이즈·필터·이득 곡선)를 소리마다 WAV·OGG로 굽고, 잰 값과 검사(무음·클리핑·끝 잘림·늦은 시작)를 돌려줍니다. 같은 레시피면 같은 WAV 해시가 나옵니다. 엔진·경적·배경음처럼 이어지는 소리는 이음매 없는 루프로 굽고, 속도 같은 매개변수에 따라 음높이·필터·크기가 바뀌게 할 수 있습니다. 결과 폴더: 소리별 파일, 레시피, 웹 재생 모듈(tunesmith-sfx.js: 같은 레시피를 Web Audio로 바로 합성), 듣기 페이지(listen.html), 한 장 그림(overview.png: 소리마다 파형·스펙트로그램), report.json, 루프가 있으면 loops.json. 소리를 들을 수 없으니 overview.png와 잰 값(길이, 피크·RMS, 주파수 중심 centroidHz, 대역 비율 bands, tonal: 1 = 음·0 = 잡음, 처음·끝 음높이 pitchHz, attackMs·decayMs, envelopeDb 10칸)으로 판단하고, 고쳐서 from_job으로 다시 굽습니다. 소리가 좋은지는 사람이 listen.html로 듣고 판정합니다. ${SFX_GUIDE} 무료(로컬 계산).`,
  inputSchema: sfxShape,
}, async (args, extra) => {
  let rep: any;
  const r = await runJob({ tool: "sfx_make", args, extra: extra as unknown as Extra, paid: false, schema: z.object(sfxShape) }, async (job) => {
    await job.progress(0, 100, "레시피를 읽는 중입니다");
    if (ONLY_SONG && args.save) fail(Object.assign(new Error("이번 부탁에서는 효과음 레시피를 저장할 수 없습니다"), { code: "bad_input" }));
    let json: any, previous: any, filesDir: string | undefined;
    try { const got = resolveBank(args); json = got.json; filesDir = got.source ? filesDirOf(got.source) : undefined; } catch (e) { fail(e); }
    if (args.from_job) {
      const p = path.join(OUTPUT_DIR, args.from_job, "report.json");
      if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(args.from_job) || !existsSync(p)) fail(Object.assign(new Error(`from_job "${args.from_job}" 작업의 report.json이 없습니다`), { code: "bad_input" }));
      previous = JSON.parse(readFileSync(p, "utf8"));
    }
    if (args.save) { try { saveBank(args.save, json); } catch (e) { fail(e); } }
    rep = await inWorker(job, { kind: "sfx", bank: json, dir: job.dir, opts: { ogg: args.ogg !== false, only: args.only, params: args.params, previous, filesDir } });
    return { files: rep.files };
  });
  if (rep) {
    const dir = path.join(OUTPUT_DIR, String(r.structuredContent.job));
    return withText(r, { ...sfxBrief(rep), picture: path.join(dir, "overview.png"), listen: path.join(dir, "listen.html"), job: r.structuredContent.job });
  }
  return r;
});

const sfxCheckShape = { dir: z.string().describe("sfx_make가 만든 폴더 (TuneSmith 폴더 기준 또는 절대 경로)"), web: z.boolean().optional().describe("머리 없는 Chrome·Edge에서 웹 재생 모듈로 합성한 소리와 구운 파일의 잰 값도 비교 (브라우저 필요)") };
server.registerTool("sfx_check", {
  title: "구운 효과음 검사",
  description: "sfx_make가 만든 폴더의 WAV를 다시 검사합니다: 소리 검사(무음·클리핑·끝 잘림·늦은 시작, 루프는 이음매), 같은 레시피로 다시 구워 WAV 해시가 같은지, (web) 웹 재생 모듈이 브라우저에서 내는 소리와 구운 파일의 길이·피크·RMS·주파수 중심·포락선이 범위 안인지. 무료.",
  inputSchema: sfxCheckShape,
}, async (args, extra) => {
  let rep: any;
  const r = await runJob({ tool: "sfx_check", args, extra: extra as unknown as Extra, paid: false, schema: z.object(sfxCheckShape) }, async (job) => {
    await job.progress(0, 100, "검사를 시작합니다");
    const dir = path.isAbsolute(args.dir) ? args.dir : path.join(process.cwd(), args.dir);
    rep = await inWorker(job, { kind: "sfxcheck", dir, web: !!args.web });
    writeFileSync(path.join(job.dir, "check.json"), JSON.stringify(rep, null, 2));
    return { files: ["check.json"] };
  });
  if (rep) return withText(r, { ok: rep.ok, summary: rep.summary, problems: rep.items.filter((i: any) => i.level !== "pass"), sounds: Object.fromEntries(Object.entries(rep.sounds).map(([n, s]: [string, any]) => [n, { ok: s.ok, ...(s.web ? { web: s.web } : {}), ...(s.problems.length ? { problems: s.problems.map((p: any) => p.msg) } : {}) }])) });
  return r;
});

// ---------------------------------------------------------------- fal.ai로 효과음 후보 받기 (돈이 듦)
const genShape = {
  sound: z.string().describe("효과음 이름 (영문자로 시작, 영문·숫자·_, 예: punch). 후보가 이 이름으로 모입니다"),
  prompt: z.string().describe("만들 소리 설명. 영어가 잘 됩니다. 무엇이 어떤 재질에 어떻게 부딪히는지, 공간(실내·실외), 길이감을 적습니다. 예: \"a single heavy punch hitting a leather bag, dry, close\""),
  seconds: z.number().optional().describe("길이(초). 없으면 2. 모델마다 범위가 다릅니다 (ElevenLabs 0.5~30)"),
  model: z.string().optional().describe("fal 모델 이름. 없으면 elevenlabs/sound-effects/v3. 표에 있는 것: elevenlabs/sound-effects/v3, sonilo/v1.1/text-to-sound-effects, mirelo-ai/sfx2.0/text-to-audio, fal-ai/stable-audio-3/small/sfx/text-to-audio. 다른 이름도 됩니다(입력은 prompt·duration)"),
  count: z.number().int().optional().describe("후보 개수 1~4. 없으면 1. 한 번에 여러 개를 받는 모델(Mirelo)이 아니면 그 수만큼 따로 요청합니다"),
  bank: z.string().optional().describe("이 후보를 넣을 효과음 묶음 이름 (sfx/<이름>.sfx.json). 기록과 비용 합계에 씁니다"),
  negative: z.string().optional().describe("빼고 싶은 소리 (Mirelo, Stable Audio만)"),
  loop: z.boolean().optional().describe("이어지는 소리로 만들기 (ElevenLabs만)"),
};
// ---------------------------------------------------------------- 8비트 기본 효과음 (무료)
const chipShape = {
  name: z.string().describe("파일 이름 (영문 소문자·숫자·_, 예: coin_pickup). 여러 개면 <이름>_1, <이름>_2 …"),
  kind: z.enum(Object.keys(CHIP_KINDS) as [string, ...string[]]).optional().describe(`종류: ${Object.entries(CHIP_KINDS).map(([k, v]) => `${k}(${v.label})`).join(", ")}. 없으면 prompt·name에서 짐작`),
  prompt: z.string().optional().describe("어떤 소리인지 짧게 (종류 짐작에만 씀, 예: \"동전 먹는 소리\", \"laser shot\")"),
  count: z.number().int().min(1).max(8).optional().describe("몇 개 만들지 (1~8, 기본 3). 시드가 하나씩 달라 조금씩 다른 소리"),
  seed: z.number().int().min(0).optional().describe("첫 시드 (기본 1). 같은 kind·seed면 늘 같은 소리"),
  knobs: z.object({ length: z.number().optional(), pitch: z.number().optional(), bright: z.number().optional(), slide: z.number().optional(), wave: z.enum(["auto", "square", "triangle", "sawtooth"]).optional() }).optional()
    .describe(`손잡이: ${Object.entries(CHIP_KNOBS).map(([k, d]: [string, any]) => `${k}(${d.label}, ${d.values ? d.values.join("·") : `${d.min}~${d.max}`}, 기본 ${d.value})`).join(", ")}`),
  ogg: z.boolean().optional().describe("OGG도 만들기 (없으면 만듦, ffmpeg 필요)"),
};
server.registerTool("sfx_chip", {
  title: "8비트 효과음 만들기",
  description: "8비트(칩튠) 효과음을 WAV·OGG 파일로 만들어 경로를 돌려줍니다. 사각파·삼각파·톱니파와 노이즈를 미끄러지는 음높이·짧은 엔벨로프로 엮습니다. 종류는 동전·점프·파워업·레이저·때림·아픔·폭발·선택·성공·실패. knobs(길이·음높이·밝기·미끄러짐·파형)로 고칩니다. 같은 kind·seed·knobs면 늘 같은 소리입니다. 후보는 fal 후보와 같은 기록(.gen/sfx)으로 남아 sfx_candidates에 보이고 sfx_pick으로 묶음에 넣을 수도 있습니다. 돌려받은 파일을 게임의 효과음 폴더에 복사해 씁니다. 소리가 좋은지는 사람이 듣고 판정합니다. 무료(로컬 계산).",
  inputSchema: chipShape,
}, async (args, extra) => {
  let got: any;
  const r = await runJob({ tool: "sfx_chip", args, extra: extra as unknown as Extra, paid: false, schema: z.object(chipShape) }, async (job) => {
    await job.progress(0, 100, "8비트 소리를 만드는 중입니다");
    try { got = writeChips({ ...args, out: job.dir }); } catch (e) { fail(e); }
    return { files: got.files.flatMap((f: any) => [f.wav, f.ogg].filter(Boolean).map((p: string) => path.basename(p))) };
  });
  if (got) return withText(r, { kind: got.kind, label: got.label, files: got.files, note: got.note, job: r.structuredContent.job });
  return r;
});

server.registerTool("sfx_generate", {
  title: "fal.ai로 효과음 후보 받기",
  description: "fal.ai 효과음 모델로 실제 같은 효과음 후보를 받습니다. 돈이 듭니다(ElevenLabs V3 1초 $0.002, Mirelo 1초·1개 $0.015, Sonilo 1초·1개 $0.0018, Stable Audio 1개 $0.0206; 결과의 cost.estimate). " +
    "결과 폴더에 후보 WAV(cand_N.wav), 원본, 한 장 그림(overview.png: 후보마다 파형·스펙트로그램), job.json(모델, 설명 글, requestId)이 생기고, .gen/sfx/<번호>/에도 남습니다. " +
    "소리를 들을 수 없으니 그림과 잰 값으로 고르고, 사람이 에디터 효과음 화면에서 들어 고르게 합니다. 고른 후보는 sfx_pick으로 묶음에 넣습니다. 실패해도 돈이 나갔을 수 있으니 같은 요청을 바로 다시 보내지 않습니다.",
  inputSchema: genShape,
}, async (args, extra) => {
  let job: any;
  const r = await runJob({ tool: "sfx_generate", args, extra: extra as unknown as Extra, paid: true, schema: z.object(genShape) }, async (wk) => {
    // 여기까지 왔으면 승인된 호출입니다. 돈이 나가기 전에 확인할 것을 먼저 봅니다.
    if (ONLY_SONG) throw new PluginError("bad_input", "부탁하기에서는 효과음 후보를 받지 않습니다 (돈이 들어서 사람이 누릅니다)");
    let req: any;
    try { req = checkRequest(args); } catch (e) { fail(e); }
    if (!readFalKey()) throw new PluginError("missing_key", "FAL_KEY가 없습니다. 허브 설정이나 TuneSmith/.env에 FAL_KEY=... 를 넣어 주세요.");
    await wk.progress(0, 100, "fal 대기열에 넣는 중입니다");
    try {
      job = await generateSfx({ ...args, onProgress: (f: number, m: string) => { void wk.progress(Math.round(f * 90), 100, m); } });
    } catch (e: any) {
      if (e.code === "bad_input" || e.code === "missing_key" || e.code === "missing_program") throw new PluginError(e.code, e.message);
      throw new PluginError("upstream_failed", e.message, false);
    }
    const files = copyCandidates(job, wk.dir);
    return { files, cost: { estimate: job.estimate, currency: "USD", actual: null, note: `예상 금액입니다(${modelOf(req.model.id).price?.note ?? "값 모름"}). 실제 금액은 fal 사용량 화면에서 확인합니다. 원본: .gen/sfx/${job.id}` } } as any;
  });
  if (job) return withText(r, { job: job.id, sound: job.sound, model: job.model, prompt: job.prompt, estimate: job.estimate, candidates: job.candidates.map((c: any) => ({ id: `${job.id}/${c.n}`, seconds: c.seconds, peakDb: c.peakDb, lufs: c.lufs, centroidHz: c.centroidHz })), picture: path.join(OUTPUT_DIR, String(r.structuredContent.job), "overview.png") });
  return r;
});

const candShape = {
  sound: z.string().optional().describe("이 효과음의 후보만"),
  bank: z.string().optional().describe("이 묶음으로 받은 후보만"),
};
server.registerTool("sfx_candidates", {
  title: "받은 효과음 후보 목록",
  description: "sfx_generate(또는 에디터)로 받은 후보를 새 것부터 돌려줍니다: 후보 번호(<작업>/<N>), 모델, 설명 글, 길이, 잰 값, 버렸는지. 무료.",
  inputSchema: candShape,
}, async (args, extra) => {
  let list: any[] = [];
  const r = await runJob({ tool: "sfx_candidates", args, extra: extra as unknown as Extra, paid: false, schema: z.object(candShape) }, async (wk) => {
    await wk.progress(0, 1, "받은 후보를 읽는 중입니다");
    list = listJobs({ sound: args.sound, ...(args.bank ? { bank: args.bank } : {}) }).map((j: any) => ({ job: j.id, sound: j.sound, bank: j.bank, model: j.model, prompt: j.prompt, seconds: j.seconds, created: j.created, status: j.status, ...(j.fake ? { fake: true } : {}), estimate: j.estimate,
      candidates: j.candidates.map((c: any) => ({ id: `${j.id}/${c.n}`, seconds: c.seconds, peakDb: c.peakDb, lufs: c.lufs, centroidHz: c.centroidHz, ...(c.chip ? { chip: c.chip } : {}), ...(c.discarded ? { discarded: true } : {}) })) }));
    writeFileSync(path.join(wk.dir, "candidates.json"), JSON.stringify(list, null, 2));
    await wk.progress(1, 1, "끝났습니다");
    return { files: ["candidates.json"] };
  });
  return withText(r, { jobs: list.length, spent: spent(), list: list.slice(0, 30) });
});

const pickShape = {
  bank: z.string().describe("효과음 묶음 이름: sfx/<이름>.sfx.json (없으면 새로 만듭니다). examples/의 예시는 고치지 않으니 먼저 다른 이름으로 저장(sfx_make의 save)합니다"),
  sound: z.string().describe("효과음 이름 (예: punch)"),
  candidate: z.string().optional().describe("넣을 후보 번호 \"<작업>/<N>\" (sfx_generate·sfx_candidates의 id). 없으면 이미 고른 파일(index)의 다듬기만 바꿉니다"),
  index: z.number().int().optional().describe("이미 고른 파일의 번호(1부터). candidate 없이 줄 때 그 파일의 다듬기를 바꾸거나 remove로 뺍니다"),
  remove: z.boolean().optional().describe("index 파일을 묶음에서 뺍니다"),
  trim: z.array(z.number()).optional().describe("[시작초, 끝초]: 앞뒤 자르기 (없으면 처음부터 끝까지)"),
  fadeIn: z.number().optional().describe("처음 페이드(초). 없으면 0.002"),
  fadeOut: z.number().optional().describe("끝 페이드(초). 없으면 0.03"),
  lufs: z.number().optional().describe("크기 맞추기 목표(LUFS, -40~-6). 없으면 -18. 피크는 -1 dBFS 아래로 묶입니다"),
  vary: z.object({ pitch: z.number().optional(), gain: z.number().optional() }).optional().describe("번갈아 낼 때 흔들기: pitch(센트, 0~1200), gain(dB, 0~12). 없으면 { pitch: 60, gain: 1.5 }"),
  group: z.string().optional().describe("효과음 갈래 (예: 사람, 차, UI) — 에디터 목록을 나눕니다"),
};
server.registerTool("sfx_pick", {
  title: "효과음 후보를 묶음에 넣기·다듬기",
  description: "받은 후보(sfx_generate)를 효과음 묶음(sfx/<bank>.sfx.json)의 소리에 넣습니다. 후보 WAV는 묶음 옆 <bank>.files/에 복사되고, 묶음에 다듬기(앞뒤 자르기, 페이드, LUFS 크기 맞추기)와 출처(모델, 설명 글, requestId, 날짜)가 적힙니다. " +
    "같은 소리에 여러 개를 넣으면 게임에서 번갈아 나고, vary만큼 음높이·크기가 흔들립니다. 결과로 다듬은 소리의 잰 값과 그림(overview.png)을 돌려줍니다. 게임용 파일은 sfx_make {name: bank}로 굽습니다. 무료.",
  inputSchema: pickShape,
}, async (args, extra) => {
  let out: any;
  const r = await runJob({ tool: "sfx_pick", args, extra: extra as unknown as Extra, paid: false, schema: z.object(pickShape) }, async (wk) => {
    await wk.progress(0, 2, "묶음에 넣는 중입니다");
    if (ONLY_SONG) fail(Object.assign(new Error("이번 부탁에서는 효과음 묶음을 고칠 수 없습니다"), { code: "bad_input" }));
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(args.bank)) fail(Object.assign(new Error("묶음 이름은 영문·숫자·_·-만 씁니다"), { code: "bad_input" }));
    const bankFile = path.join(SFX_DIR, `${args.bank}.sfx.json`);
    const settings = { trim: args.trim, fadeIn: args.fadeIn, fadeOut: args.fadeOut, lufs: args.lufs };
    let k = 0;
    try {
      if (args.candidate) k = pickCandidate({ bankFile, sound: args.sound, cand: args.candidate, ...settings, vary: args.vary, group: args.group }).k;
      else {
        if (!args.index) fail(Object.assign(new Error("candidate(넣을 후보)나 index(고칠 파일 번호)가 필요합니다"), { code: "bad_input" }));
        k = args.index! - 1;
        setClip(bankFile, args.sound, k, { ...settings, remove: args.remove });
        if (args.vary || args.group) { const b = JSON.parse(readFileSync(bankFile, "utf8")); if (args.vary) b.sounds[args.sound].vary = args.vary; if (args.group) b.sounds[args.sound].group = args.group; writeFileSync(bankFile, JSON.stringify(b, null, 2) + "\n"); }
      }
    } catch (e) { fail(e); }
    await wk.progress(1, 2, "다듬은 소리를 재는 중입니다");
    const bank = JSON.parse(readFileSync(bankFile, "utf8")), s = bank.sounds[args.sound];
    const files: string[] = [];
    const clips = (s?.files || []).map((f: any, i: number) => {
      const pcm = loadClip(filesDirOf(bankFile), f), m = measure(pcm);
      return { index: i + 1, src: f.src, trim: f.trim ?? null, lufsTarget: f.lufs, lufs: pcm.lufs, gainDb: pcm.gainDb, limited: pcm.limited, seconds: m.seconds, peakDb: m.peakDb, centroidHz: m.centroidHz, from: f.from, pcm, m };
    });
    if (clips.length) { writeFileSync(path.join(wk.dir, "overview.png"), sfxPicture(clips.map((c: any) => ({ name: `${args.sound}_${c.index}`, pcm: c.pcm, measures: c.m, ok: !c.from.fake })))); files.push("overview.png"); }
    out = { bank: args.bank, file: bankFile, sound: args.sound, changed: args.remove ? `${k + 1}번을 뺐습니다` : `${k + 1}번`, vary: s?.vary ?? null, group: s?.group ?? null, files: clips.map(({ pcm, m, ...c }: any) => c) };
    writeFileSync(path.join(wk.dir, "pick.json"), JSON.stringify(out, null, 2)); files.push("pick.json");
    await wk.progress(2, 2, "끝났습니다");
    return { files };
  });
  if (out) return withText(r, { ...out, picture: path.join(OUTPUT_DIR, String(r.structuredContent.job), "overview.png") });
  return r;
});

const transport = new StdioServerTransport();
await server.connect(transport);
process.stdin.on("close", () => process.exit(0));
log(`tunesmith ready (hub mode: ${HUB_MODE}, outputs: ${OUTPUT_DIR})`);
