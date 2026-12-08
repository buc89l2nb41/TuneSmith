// 자체 시험: npm test
// 이론·표기, 결정성(같은 프로세스·새 프로세스), 루프 이음매(실제 이어 연주와 비교), 검사기가 망가진 입력을 잡는지,
// MIDI, 분위기 초안·변주·징글 전부 통과.
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { parseChord, parseProgression, noteToMidi, parseKey } from "../src/core/theory.js";
import { parseMelody, formatMelody } from "../src/core/notation.js";
import { arrange } from "../src/core/arrange.js";
import { scoreToMidi } from "../src/core/midi.js";
import { renderScore } from "../src/render/render.js";
import { encodeWav } from "../src/render/wav.js";
import { checkScore, checkAudio, summarize } from "../src/check/check.js";
import { sketchSong, variant, jingle, MOOD_NAMES } from "../src/core/sketch.js";
import { renderSong, sha } from "../src/node/make.js";
import { banksFor } from "../src/node/banks.js";

let pass = 0, fail = 0;
const t = (name, ok, info = "") => { ok ? pass++ : fail++; console.log(`${ok ? "통과" : "실패"}  ${name}${info ? "  — " + info : ""}`); };
const example = JSON.parse(readFileSync("examples/garden_stroll.song.json", "utf8"));

// 이론·표기
t("음 이름", noteToMidi("C4") === 60 && noteToMidi("F#5") === 78 && noteToMidi("Bb3") === 58 && noteToMidi("B#3") === 60);
t("화음", JSON.stringify(parseChord("F#m7").tones) === JSON.stringify([6, 9, 1, 4]) && parseChord("A/C#").bass === 1 && parseChord("Xq") === null);
t("화성 진행", parseProgression("D | Bm | G A | D", 4).chords.length === 5 && parseProgression("G A", 4).chords[1].beat === 2);
t("조성", parseKey("E dorian").scale.join() === "4,6,7,9,11,1,2");
const mel = "F#5:1 A5:.5 B5:.5 A5:2 | D6:h. r:q";
const pm = parseMelody(mel);
t("멜로디 표기 읽기", pm.length === 8 && pm.notes.length === 5 && pm.barMarks[0] === 4 && !pm.errors.length);
const back = parseMelody(formatMelody(pm.notes, 8, 4, (p) => ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"][p % 12] + (Math.floor(p / 12) - 1)));
t("멜로디 표기 되돌려 쓰기", JSON.stringify(back.notes) === JSON.stringify(pm.notes));

// 결정성
const t0 = performance.now();
const a = renderSong(example);
const ms = performance.now() - t0;
const shaA = sha(encodeWav(a.pcm.L, a.pcm.R, a.pcm.sr, a.pcm.loop));
const b = renderSong(example);
const shaB = sha(encodeWav(b.pcm.L, b.pcm.R, b.pcm.sr, b.pcm.loop));
t("같은 프로세스에서 두 번 연주 → 같은 해시", shaA === shaB, shaA.slice(0, 16));
const child = spawnSync(process.execPath, ["-e", `
  import("./src/node/make.js").then(async (m) => {
    const fs = await import("node:fs"); const w = await import("./src/render/wav.js");
    const r = m.renderSong(JSON.parse(fs.readFileSync("examples/garden_stroll.song.json", "utf8")));
    process.stdout.write(m.sha(w.encodeWav(r.pcm.L, r.pcm.R, r.pcm.sr, r.pcm.loop)));
  });`], { encoding: "utf8" });
t("새 프로세스에서 연주 → 같은 해시", child.stdout.trim() === shaA, child.stdout.trim().slice(0, 16));
const seedChanged = renderSong({ ...example, seed: example.seed + 1 });
t("시드를 바꾸면 다른 해시", sha(encodeWav(seedChanged.pcm.L, seedChanged.pcm.R, 44100, seedChanged.pcm.loop)) !== shaA);
t(`연주 시간 (${a.score.seconds.toFixed(1)}초 곡)`, ms < 30000, `${Math.round(ms)}ms, 실시간의 ${(a.score.seconds / (ms / 1000)).toFixed(1)}배`);

// 루프 이음매: 세 바퀴를 실제로 이어 연주한 소리(raw)와, 내보낸 루프(끝 → 처음)를 샘플 단위로 비교
const score = a.score;
const raw = renderScore(score, banksFor(score), { passes: 3, raw: true });
const N = a.pcm.L.length;
// 내보낸 루프는 마스터 이득이 곱해져 있으므로 같은 이득으로 맞춰 비교
const g = a.master.gain;
let maxDiff = 0, ref = 0;
for (let i = -256; i < 256; i++) {
  const looped = i < 0 ? a.pcm.L[N + i] : a.pcm.L[i];
  const cont = raw.L[2 * N + i] * g;
  maxDiff = Math.max(maxDiff, Math.abs(looped - cont));
  ref = Math.max(ref, Math.abs(cont));
}
t("루프 이음매 = 실제로 이어 연주한 소리 (±256샘플)", maxDiff < 1e-3, `최대 차이 ${maxDiff.toExponential(2)} (신호 최대 ${ref.toFixed(3)})`);

// 검사기가 망가진 입력을 잡는지
const bad1 = structuredClone(example);
bad1.tracks[0].notes = { A: "D5:1 E5:1 | F#5:3" };
t("검사기: 마디 길이 틀림 → 실패", checkScore(arrange(bad1)).find((i) => i.id === "bars").level === "error");
const bad2 = structuredClone(example);
bad2.tracks[0].notes = { A: "C8:4 | D5:4 | D5:4 | D5:4 | D5:4 | D5:4 | D5:4 | D5:4" };
t("검사기: 음역 밖 음 → 실패", checkScore(arrange(bad2)).find((i) => i.id === "range").level === "error");
// 한쪽 사운드폰트에만 있는 음색: GeneralUser 전용은 안전 모드에서 막고, MuseScore 전용은 "all"이어도 MuseScore로 연주
const guOnly = structuredClone(example); guOnly.tracks[1].instrument = "acid_bass";
const msOnly = arrange({ ...structuredClone(example), banks: "all", tracks: example.tracks.map((x, i) => (i === 1 ? { ...x, instrument: "mellow_grand_piano" } : x)) });
t("GeneralUser 전용 음색: 안전 모드 → 실패, all → 통과, MuseScore 전용은 MuseScore로",
  checkScore(arrange(guOnly)).find((i) => i.id === "format").level === "error" && !arrange({ ...guOnly, banks: "all" }).errors.length
  && msOnly.tracks[1].bank === "musescore" && msOnly.tracks[1].bankMSB === 8);
{
  // 변형 음색은 뱅크를 골라 기본 음색과 다른 소리가 납니다 (뱅크 고르기가 먹히는지)
  const one = (inst) => { const s = arrange({ title: "v", seed: 1, key: "C major", bpm: 120, loop: false, tail: 0.3, humanize: 0, banks: "all", sections: { A: { bars: 1, chords: "C" } }, tracks: [{ id: "a", instrument: inst, role: "melody", notes: { A: [[0, 2, 48, 100]] } }] }); const p = renderScore(s, banksFor(s)); return sha(Buffer.from(p.L.buffer)); };
  t("변형 음색(acid_bass)은 기본 신스 베이스와 다른 소리", one("acid_bass") !== one("synth_bass"));
}
const bad4 = structuredClone(example);
bad4.tracks[0].notes = { A: "D#5:2 G#5:2 | D#5:2 G#5:2 | D#5:2 G#5:2 | D#5:2 G#5:2 | D#5:2 G#5:2 | D#5:2 G#5:2 | D#5:2 G#5:2 | D#5:2 G#5:2" };
const k4 = checkScore(arrange(bad4));
t("검사기: 조성 밖 음 → 실패", k4.find((i) => i.id === "key").level !== "pass" && k4.find((i) => i.id === "clash").level !== "pass");
const click = { L: a.pcm.L.slice(), R: a.pcm.R.slice(), sr: 44100, loop: a.pcm.loop };
for (let i = 0; i < 40; i++) { click.L[N - 1 - i] = 0.4 * (1 - i / 40); click.R[N - 1 - i] = 0.4 * (1 - i / 40); } // 끝에 계단
const ck = checkAudio(click, score).items;
t("검사기: 루프 끝에 계단(딱 소리) → 실패", ck.find((i) => i.id === "seam_step").level === "error" || ck.find((i) => i.id === "seam_click").level === "error", ck.filter((i) => i.id.startsWith("seam")).map((i) => i.msg).join(" / "));
const hot = { L: a.pcm.L.map((v) => v * 4), R: a.pcm.R.map((v) => v * 4), sr: 44100, loop: a.pcm.loop };
const hk = checkAudio(hot, score).items;
t("검사기: 너무 큰 소리 → 피크·라우드니스 실패", hk.find((i) => i.id === "peak").level === "error" && hk.find((i) => i.id === "loudness").level !== "pass");
const short = { L: a.pcm.L.subarray(0, N - 100), R: a.pcm.R.subarray(0, N - 100), sr: 44100, loop: a.pcm.loop };
t("검사기: 길이 100샘플 모자람 → 실패", checkAudio(short, score).items.find((i) => i.id === "length").level === "error");

// MIDI
// 키 에디터 형식(음표 목록): 생성된 음표를 모든 트랙에 그대로 고정해도 곡이 같은 음 수·음 높이로 나오고 검사를 통과
const frozen = structuredClone(example);
for (const tr of frozen.tracks) { tr.notes = { ...(tr.notes || {}) }; for (const [sec, ev] of Object.entries(score.parts[tr.id])) if (tr.notes[sec] == null) tr.notes[sec] = ev; }
const fz = arrange(frozen);
const pitchList = (sc) => sc.notes.map((n) => `${n.track}/${n.pitch}`).sort().join(",");
t("음표 목록으로 고정 → 같은 음들", !fz.errors.length && fz.notes.length === score.notes.length && pitchList(fz) === pitchList(score), `${fz.notes.length}개`);
t("음표 목록 고정 곡 검사 통과", summarize(checkScore(fz)).ok);
const badList = structuredClone(example);
badList.tracks[1].notes = { [Object.keys(example.sections)[0]]: [[0, 1, "Q9", 90]] };
t("검사기: 읽을 수 없는 음표 목록 → 실패", arrange(badList).errors.length > 0);
// 미터(트랙별 소리 크기)를 재도 섞은 소리는 같음
const withMeters = renderSong(example, { meters: true });
t("미터를 재도 같은 해시", sha(encodeWav(withMeters.pcm.L, withMeters.pcm.R, 44100, withMeters.pcm.loop)) === shaA && withMeters.pcm.meters.tracks.length === score.tracks.length);

const mid = scoreToMidi(score);
const txt = String.fromCharCode(...mid.slice(0, 4));
const noteOns = [...mid].reduce((acc, v, i) => acc + ((v & 0xf0) === 0x90 && i > 14 ? 1 : 0), 0);
t("MIDI 파일", txt === "MThd" && mid[11] === 1 + score.tracks.length, `트랙 ${mid[11]}개, 음 ${score.notes.length}개`);
void noteOns;

// 분위기 초안·변주·징글: 모두 검사 통과
for (const m of Object.keys(MOOD_NAMES)) {
  const s = sketchSong({ mood: m, seed: 5 });
  const r = renderSong(s);
  const items = [...r.scoreItems, ...checkAudio(r.pcm, r.score).items];
  const sum = summarize(items);
  t(`초안 ${m} (${s.key}, ${s.bpm}bpm)`, sum.ok, items.filter((i) => i.level !== "pass").map((i) => i.id).join(",") || "모두 통과");
}
for (const k of ["battle", "menu", "calm", "intense"]) {
  const r = renderSong(variant(example, k));
  const sum = summarize([...r.scoreItems, ...checkAudio(r.pcm, r.score).items]);
  t(`변주 ${k}`, sum.ok);
}
for (const k of ["victory", "defeat"]) {
  const r = renderSong(jingle(example, k));
  const sum = summarize([...r.scoreItems, ...checkAudio(r.pcm, r.score).items]);
  t(`징글 ${k} (${r.pcm.L.length / 44100}초)`, sum.ok);
}

// 부탁하기: 다른 페이지에서 온 요청은 막고, Claude가 쓰는 MCP는 정해진 곡 이름으로만 저장합니다
{
  const { fromElsewhere } = await import("../server/ask.mjs");
  const rq = (host, origin) => ({ headers: { host, origin } });
  t("부탁하기: 다른 사이트 요청 막기", !fromElsewhere(rq("localhost:5191")) && !fromElsewhere(rq("localhost:5191", "http://localhost:5191")) && fromElsewhere(rq("localhost:5191", "http://evil.example")) && fromElsewhere(rq("evil.example:80")));
  const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
  const { StdioClientTransport } = await import("@modelcontextprotocol/sdk/client/stdio.js");
  const client = new Client({ name: "selftest", version: "1" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: ["makerhub/server.ts"], env: { ...process.env, TUNESMITH_ASK_SONG: "only_this_song" }, stderr: "ignore" }));
  const r = await client.callTool({ name: "song_save", arguments: { name: "selftest_other", song: example } }).catch((e) => ({ isError: true, content: [{ text: e.message }] }));
  const txt = JSON.stringify(r.content ?? r);
  await client.close();
  const { existsSync } = await import("node:fs");
  t("부탁하기: 정해진 곡만 저장", txt.includes("only_this_song") && !existsSync("songs/selftest_other.song.json"));
}

// 게임 폴더 연결·저장 위치: 게임 곡은 <게임>/tunesmith/에, 내보내기는 게임의 음악 폴더로. 남의 폴더는 덮어쓰지 않음
{
  const fs = await import("node:fs"), os = await import("node:os"), path = await import("node:path");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "tunesmith-games-"));
  process.env.TUNESMITH_GAMES = path.join(tmp, "games.json");
  const S = await import("../src/node/songs.js?games");
  const game = path.join(tmp, "MyGame"); fs.mkdirSync(path.join(game, "Assets"), { recursive: true }); fs.mkdirSync(path.join(game, "ProjectSettings"));
  const g = S.connectGame(game, {});
  t("게임 폴더: 엔진 보고 음악 폴더 정하기", g.key === "mygame" && g.music === "Assets/Audio/Music" && S.connectGame(game, { name: "내 게임" }).key === "mygame" && S.listGames().length === 1);
  const name = "selftest_game_song";
  const saved = S.saveSong(name, example, { game: g.key });
  const listed = S.listSongs().find((x) => x.name === name);
  t("게임 폴더: 새 곡은 게임 폴더에, 목록에 게임으로", saved === path.join(game, "tunesmith", name + ".song.json") && listed?.kind === "game" && listed.game === "mygame" && S.resolveSong({ name }).source === saved);
  const p1 = S.exportPlace(name, { to: tmp });
  t("내보내기: 게임 곡은 저장 위치와 상관없이 게임 음악 폴더로", p1.where === "game" && p1.dir === path.join(game, "Assets", "Audio", "Music", name));
  const moved = S.moveSong(name, null);
  const p2 = S.exportPlace(name, { to: tmp }), p3 = S.exportPlace(name, {});
  t("내보내기: 고른 폴더는 <폴더>/tunesmith/<이름>/, 비우면 exports/", moved.endsWith(path.join("songs", name + ".song.json")) && p2.where === "folder" && p2.dir === path.join(tmp, "tunesmith", name) && p3.where === "exports");
  fs.mkdirSync(p2.dir, { recursive: true }); fs.writeFileSync(path.join(p2.dir, "notes.txt"), "사람이 둔 파일");
  let taken = false; try { S.exportPlace(name, { to: tmp }); } catch (e) { taken = e.code === "bad_input"; }
  fs.writeFileSync(path.join(p2.dir, "report.json"), JSON.stringify({ files: ["old.wav", "stems/gone.wav", "../../outside.txt", "report.json"] }));
  fs.mkdirSync(path.join(p2.dir, "stems")); for (const x of ["old.wav", "stems/gone.wav"]) fs.writeFileSync(path.join(p2.dir, x), "x");
  fs.writeFileSync(path.join(tmp, "outside.txt"), "x");
  S.clearLastExport(p2.dir);
  t("내보내기: 남의 폴더는 멈추고, 지난번 파일만 지움", taken && !fs.existsSync(path.join(p2.dir, "old.wav")) && !fs.existsSync(path.join(p2.dir, "stems/gone.wav")) && fs.existsSync(path.join(p2.dir, "notes.txt")) && fs.existsSync(path.join(tmp, "outside.txt")));
  let outsideMusic = false; try { S.connectGame(game, { music: "../elsewhere" }); } catch { outsideMusic = true; }
  S.disconnectGame(g.key);
  t("게임 폴더: 음악 폴더는 게임 안만, 연결 끊어도 파일은 남음", outsideMusic && S.listGames().length === 0 && fs.existsSync(path.join(game, "tunesmith")));
  fs.rmSync(S.songPath(name), { force: true });
  fs.rmSync(tmp, { recursive: true, force: true });
  delete process.env.TUNESMITH_GAMES;
}

console.log(`\n${fail ? "실패 있음" : "모두 통과"}: 통과 ${pass}, 실패 ${fail}`);
process.exit(fail ? 1 : 0);
