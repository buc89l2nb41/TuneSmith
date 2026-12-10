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

// 미끄러지는 음·라가 음계·장단 (사운드폰트 없이 되는 것)
{
  const m = parseMelody("A4:1>C5 B4:1>A4@90 r:1 C5+E5:1");
  t("미끄러지기: A4:1>C5를 읽고 되돌려 씀", m.errors.length === 0 && m.notes[0].glide === 3 && m.notes[1].glide === -2 && m.notes[1].vel === 90
    && formatMelody(m.notes, 4, 4, (p) => ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"][p % 12] + (Math.floor(p / 12) - 1)).startsWith("A4:1>C5 B4:1>A4@90"));
  t("미끄러지기: 화음·한 옥타브 넘게는 오류", parseMelody("C5+E5:1>G5").errors.length === 1 && parseMelody("C4:1>D5").errors.length === 1);
  const g = arrange({ title: "g", seed: 1, key: "A minor", bpm: 100, loop: false, humanize: 0, sections: { A: { bars: 1, chords: "Am" } }, tracks: [{ id: "a", instrument: "flute", role: "melody", notes: { A: [[0, 2, 69, 90, 2], [2, 2, 72, 90]] } }] });
  const mid = scoreToMidi(g);
  let bends = 0; for (let i = 0; i < mid.length - 2; i++) if (mid[i] === 0xe0 && mid[i + 2] <= 127 && mid[i + 1] <= 127) bends++;
  t("미끄러지기: 음표 목록 5번째 값, MIDI에 피치 벤드", g.notes[0].glide?.to === 2 && !g.notes[1].glide && bends >= 10);
  const k = parseKey("D bhairav");
  t("라가 음계: D bhairav = D Eb F# G A Bb C#", k && k.scale.join() === [2, 3, 6, 7, 9, 10, 1].join() && parseKey("C harmonic_minor").mode === "harmonic_minor" && parseKey("E yaman").scale.includes(10));
  const tab = arrange({ title: "t", seed: 1, key: "C bhairav", bpm: 70, loop: false, humanize: 0, sections: { A: { bars: 4, chords: "C5", energy: 0.6 } }, tracks: [{ id: "d", instrument: "drums", role: "drums", kit: "tabla", style: "teentaal" }] });
  const sam = tab.notes.filter((n) => n.pitch === 62).map((n) => n.beat);
  t("장단: 틴탈은 네 마디에 한 바퀴, 첫 박(삼)에 만지라, 칼리(10~13박)엔 바얀 없음", tab.errors.length === 0 && sam.length === 1 && sam[0] === 0
    && !tab.notes.some((n) => n.pitch === 36 && n.beat > 8 && n.beat < 13) && tab.notes.some((n) => n.pitch === 36 && n.beat === 13));
}

// 받은 소리 묶음: 라이선스 규칙 (인터넷 없이, 목록 등록만)
{
  const I = await import("../src/core/instruments.js");
  const pack = (id, code) => ({ id, title: id, source: "https://example.org", license: { code, credit: "someone" }, instruments: [{ name: `${id}_lead`, ko: "시험", kind: "melodic", program: 0, range: [48, 84], family: "other" }, { name: `${id}_kit`, ko: "시험 북", kind: "kit", program: 0, keys: { 36: "북" } }] });
  const c1 = I.registerPack(pack("selftest_by", "CC-BY-4.0")), c2 = I.registerPack(pack("selftest_zero", "CC0-1.0"));
  const clash = I.registerPack({ ...pack("selftest_x", "CC0-1.0"), instruments: [{ name: "piano", ko: "x", kind: "melodic", program: 0, range: [0, 127] }] });
  const tr = (inst) => ({ id: "a", role: "melody", instrument: inst });
  const errBy = I.resolveBank(tr("selftest_by_lead"), { cc0Only: true }).error, okZero = I.resolveBank(tr("selftest_zero_lead"), { cc0Only: true }).error;
  const kitErr = I.resolveBank({ id: "d", role: "drums", kit: "selftest_by_kit" }, { cc0Only: true }).error;
  t("받은 소리: cc0Only면 CC BY 소리는 오류, CC0은 됨, 기존 이름은 덮지 않음", c1.length === 0 && c2.length === 0 && clash.join() === "piano" && I.INSTRUMENTS.piano.program === 0 && !I.INSTRUMENTS.piano.pack
    && /CC BY/.test(errBy || "") && !okZero && /CC BY/.test(kitErr || "") && !I.resolveBank(tr("selftest_by_lead"), {}).error);
  const used = I.usedPacks({ tracks: [{ instrument: "selftest_by_lead", role: "melody" }, { instrument: "piano", role: "melody" }, { role: "drums", kit: "selftest_zero_kit" }] });
  const { creditsText } = await import("../src/node/make.js");
  const txt = creditsText("곡", used.map((p) => ({ ...p, licenseKo: I.PACK_LICENSES[p.license].ko, attribution: !I.PACK_LICENSES[p.license].free })));
  I.unregisterPacks();
  t("받은 소리: 곡에 쓴 묶음만 CREDITS.txt에, CC BY는 출처 표시 필요로", used.map((p) => p.id).sort().join() === "selftest_by,selftest_zero" && /출처 표시 필요/.test(txt) && !I.INSTRUMENTS.selftest_by_lead && !!I.INSTRUMENTS.sitar_india);
  const P = await import("../src/node/packs.js");
  let refused = 0;
  for (const code of ["CC-BY-NC-4.0", "CC-BY-SA-4.0"]) try { await P.checkLicense(code, "https://example.org"); } catch (e) { if (e.code === "bad_input") refused++; }
  const { noteName } = await import("../src/node/sfbuild.js");
  t("받은 소리: 비상업·동일 조건 라이선스는 받지 않음, 파일 이름의 음 읽기", refused === 2 && noteName("ocarina_A#4_sustain0") === 70 && noteName("Erhu_Db5_ff") === 73 && noteName("cs3") === 49 && noteName("kick") === null);
  (await import("../src/node/banks.js")).refreshPacks(); // 시험 뒤 실제 설치된 묶음을 다시 등록
}

// 합성 효과음: 형식 검사, 곡선, 파형, 결정성, 검사기가 망가진 소리를 잡는지, 내보내기, 웹 재생과 같은지
{
  const fs = await import("node:fs"), os = await import("node:os"), path = await import("node:path");
  const { readBank } = await import("../src/sfx/schema.js");
  const { renderSound, sampleCurve, oscillator } = await import("../src/sfx/synth.js");
  const { measure, checkSound } = await import("../src/sfx/measure.js");
  const { makeSfx, checkSfxDir } = await import("../src/node/sfxmake.js");
  const street = JSON.parse(fs.readFileSync("examples/street.sfx.json", "utf8"));
  const { bank, errors } = readBank(street);
  t("효과음: 예시 레시피 읽기", errors.length === 0 && Object.keys(bank.sounds).length === 8);
  const env = [[0, 0.0001], [0.012, 0.3, "exp"], [0.2, 0.0001, "exp"]];
  const one = (layer, extra = {}) => readBank({ seed: 1, sounds: { s: { layers: [layer], ...extra } } });
  const errOf = (layer, extra) => one(layer, extra).errors.join(" ");
  t("효과음 형식: 모르는 src·모르는 칸·0을 지나는 exp·시정수 없는 target·노이즈에 freq → 오류",
    /src/.test(errOf({ src: "sinus", dur: 0.2, freq: 440 })) && /모르는 칸/.test(errOf({ src: "sine", dur: 0.2, freq: 440, volume: 1 }))
    && /exp/.test(errOf({ src: "sine", dur: 0.2, freq: 440, gain: [[0, 0.3], [0.2, 0, "exp"]] })) && /시정수/.test(errOf({ src: "sine", dur: 0.2, freq: 440, gain: [[0, 0.3], [0.1, 0, "target"]] }))
    && /노이즈/.test(errOf({ src: "white", dur: 0.2, freq: 440 })) && /길이/.test(errOf({ src: "sine", dur: 11, freq: 440 })) && !errOf({ src: "sine", dur: 0.2, freq: 440, gain: env }));
  // 곡선: Web Audio 자동화와 같은 값
  const lin = sampleCurve([[0, 0], [1, 10, "lin"]], 11, 10), ex = sampleCurve([[0, 1], [1, 100, "exp"]], 11, 10), tg = sampleCurve([[0, 1], [0.5, 0, "target", 0.1]], 11, 10), st = sampleCurve([[0.2, 5], [0.5, 7]], 11, 10);
  t("효과음 곡선: lin·exp·target·step", Math.abs(lin[5] - 5) < 1e-9 && Math.abs(ex[5] - 10) < 1e-9 && tg[4] === 1 && Math.abs(tg[7] - Math.exp(-2)) < 1e-9 && st[0] === 5 && st[4] === 5 && st[5] === 7);
  // 파형: 브라우저 파형표와 같은 정규화(사각파 평평한 곳 ≈ 0.85, 봉우리 1), 사인은 그대로
  const sq = oscillator("square", 100, 0, 441), sn = oscillator("sine", 1000, 0, 4410);
  const sqMax = sq.reduce((m, v) => Math.max(m, v), 0);
  t("효과음 파형: 사각파 평평한 곳 0.85·봉우리 1, 사인 = sin", Math.abs(sq[110] - 0.848) < 0.01 && sqMax > 0.9 && sqMax <= 1.0001 && sn.every((v, k) => Math.abs(v - Math.sin((2 * Math.PI * 1000 * k) / 44100)) < 1e-3), `평평한 곳 ${sq[110].toFixed(3)}, 봉우리 ${sqMax.toFixed(3)}`);
  // 결정성
  const hash = (b, n) => { const p = renderSound(b, n); return sha(encodeWav(p.L, p.R, p.sr, null)); };
  const all = (b) => Object.keys(b.sounds).map((n) => hash(b, n)).join();
  const h1 = all(bank);
  const kid = spawnSync(process.execPath, ["-e", `
    Promise.all([import("./src/sfx/schema.js"), import("./src/sfx/synth.js"), import("./src/render/wav.js"), import("./src/node/make.js"), import("node:fs")]).then(([S, Y, W, M, fs]) => {
      const { bank } = S.readBank(JSON.parse(fs.readFileSync("examples/street.sfx.json", "utf8")));
      process.stdout.write(Object.keys(bank.sounds).map((n) => { const p = Y.renderSound(bank, n); return M.sha(W.encodeWav(p.L, p.R, p.sr, null)); }).join());
    });`], { encoding: "utf8" });
  t("효과음: 두 번 굽기·새 프로세스에서 굽기 → 같은 해시", h1 === all(bank) && kid.stdout.trim() === h1, h1.slice(0, 16));
  t("효과음: 시드를 바꾸면 노이즈 소리만 달라짐", hash(readBank({ ...street, seed: 2 }).bank, "crash") !== hash(bank, "crash") && hash(readBank({ ...street, seed: 2 }).bank, "coin") === hash(bank, "coin"));
  // 잰 값
  const coin = measure(renderSound(bank, "coin")), crash = measure(renderSound(bank, "crash")), splash = measure(renderSound(bank, "splash"));
  t("효과음 잰 값: 동전은 988 → 1319 Hz 음, 충돌은 낮고, 물보라는 잡음", Math.abs(coin.pitchStartHz - 988) < 5 && Math.abs(coin.pitchEndHz - 1319) < 5 && coin.tonal > 0.9 && coin.seconds === 0.44 && crash.centroidHz < 300 && crash.bands.low > 80 && splash.tonal < 0.8,
    `동전 ${coin.pitchStartHz} → ${coin.pitchEndHz} Hz, 충돌 중심 ${crash.centroidHz} Hz, 물보라 tonal ${splash.tonal}`);
  // 검사기가 망가진 소리를 잡는지
  const levels = (layer, extra) => { const r = one(layer, extra); const p = renderSound(r.bank, "s"); return Object.fromEntries(checkSound(p).map((i) => [i.id, i.level])); };
  const good = levels({ src: "sine", dur: 0.2, freq: 440, gain: env });
  t("효과음 검사: 멀쩡한 소리는 모두 통과", Object.values(good).every((l) => l === "pass"));
  t("효과음 검사: 끝을 안 닫음 → cut_end, 너무 큼 → clip, 너무 작음 → silent, 늦게 시작 → lead_in, 한쪽으로 치우침 → dc",
    levels({ src: "sine", dur: 0.2, freq: 440, gain: 0.3 }).cut_end === "error" && levels({ src: "sine", dur: 0.2, freq: 440, gain: env }, { gain: 6 }).clip === "error"
    && levels({ src: "sine", dur: 0.2, freq: 440, gain: env }, { gain: 0.01 }).silent === "error" && levels({ src: "sine", at: 0.1, dur: 0.2, freq: 440, gain: env }).lead_in === "warn"
    && levels({ src: "square", dur: 0.05, freq: 4, gain: [[0, 0.3], [0.04, 0.3], [0.05, 0.0001, "exp"]] }).dc === "warn");
  // 내보내기 폴더
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "tunesmith-sfx-"));
  const rep = makeSfx(street, tmp, { ogg: false });
  const want = ["street.sfx.json", "coin.wav", "overview.png", "tunesmith-sfx.js", "listen.html", "report.json"];
  t("효과음 내보내기: 파일·보고·해시", rep.ok && want.every((f) => fs.existsSync(path.join(tmp, f))) && rep.sounds.coin.wavSha256 === hash(bank, "coin") && rep.sounds.moo.problems.some((p) => p.id === "lead_in"), `${rep.files.length}개 파일, 검사 ${rep.summary.passed}/${rep.summary.total}`);
  const louder = structuredClone(street); louder.sounds.coin.gain = 2;
  const rep2 = makeSfx(louder, fs.mkdtempSync(path.join(os.tmpdir(), "tunesmith-sfx-")), { ogg: false, picture: false, previous: rep });
  t("효과음 회차 비교: 바뀐 소리는 잰 값 차이, 안 바뀐 소리는 같다고", Math.abs(rep2.sounds.coin.changed.peakDb.to - rep2.sounds.coin.changed.peakDb.from - 6.02) < 0.02 && typeof rep2.sounds.crash.changed === "string");
  const badRep = makeSfx({ sounds: { s: { layers: [{ src: "sinus", dur: 1 }] } } }, fs.mkdtempSync(path.join(os.tmpdir(), "tunesmith-sfx-")), { ogg: false });
  t("효과음 내보내기: 레시피 오류면 실패 보고만", !badRep.ok && badRep.errors.length > 0 && badRep.files.join() === "report.json");
  const chk = await checkSfxDir(tmp);
  const wavPath = path.join(tmp, "coin.wav"), bytes = fs.readFileSync(wavPath); bytes[2000] ^= 0x10; fs.writeFileSync(wavPath, bytes);
  const chk2 = await checkSfxDir(tmp);
  t("효과음 다시 검사: 같은 해시 통과, WAV를 고치면 실패", chk.ok && chk.sounds.coin.items.find((i) => i.id === "repro").ok && !chk2.ok && !chk2.sounds.coin.items.find((i) => i.id === "repro").ok);
  fs.writeFileSync(wavPath, (bytes[2000] ^= 0x10, bytes));
  // 웹 재생 모듈: 의존 없는 파일 하나, 브라우저에서 낸 소리가 구운 파일과 같은지
  const playerSrc = fs.readFileSync("src/sfx/player.js", "utf8");
  t("효과음 재생 모듈: import 없는 파일 하나, 결과 폴더의 것과 같음", !/^\s*import\s/m.test(playerSrc) && fs.readFileSync(path.join(tmp, "tunesmith-sfx.js"), "utf8") === playerSrc);
  const { browserPath } = await import("../src/node/sfxweb.js");
  if (browserPath()) {
    const w = await checkSfxDir(tmp, { web: true });
    const worst = Object.values(w.sounds).reduce((m, s) => Math.max(m, Math.abs(s.web.rmsDbDiff)), 0);
    t("효과음 웹 재생: 브라우저에서 합성한 소리 = 구운 파일 (8개)", w.ok && Object.values(w.sounds).every((s) => s.web && s.items.find((i) => i.id === "web").ok), `RMS 차이 최대 ${worst} dB`);
  } else console.log("건너뜀  효과음 웹 재생 비교 — Chrome·Edge를 찾지 못했습니다");
  fs.rmSync(tmp, { recursive: true, force: true });
  // 이어지는 소리: 루프·매개변수·LFO
  {
    const { decodeWav } = await import("../src/render/wav.js");
    const { seamOf } = await import("../src/sfx/measure.js");
    const loopsJson = JSON.parse(fs.readFileSync("examples/street_loops.sfx.json", "utf8"));
    const LB = readBank(loopsJson);
    t("루프 예시 레시피 읽기, 형식 1 파일도 그대로 읽음", LB.errors.length === 0 && readBank({ ...street, format: 1 }).errors.length === 0 && readBank({ ...street, format: 3 }).errors.length === 1);
    const lerr = (sound) => readBank({ sounds: { s: sound } }).errors.join(" ");
    const sp = { speed: { min: 0, max: 10, value: 0 } };
    t("루프 형식: 길이 없는 루프·이어지는 층의 곡선·선언 안 한 매개변수·범위를 벗어나는 식·없는 매개변수로 굽기 → 오류",
      /루프 길이/.test(lerr({ loop: true, layers: [{ src: "sine", freq: 100 }] })) && /숫자나 매개변수 식만/.test(lerr({ loop: true, seconds: 1, layers: [{ src: "sine", freq: [[0, 100], [1, 200, "lin"]] }] }))
      && /선언하지 않았습니다/.test(lerr({ loop: true, seconds: 1, layers: [{ src: "sine", freq: { base: 100, plus: { rpm: 1 } } }] }))
      && /범위/.test(lerr({ loop: true, seconds: 1, params: sp, layers: [{ src: "sine", freq: { base: 100, plus: { speed: 5000 } } }] }))
      && !lerr({ loop: true, seconds: 1, params: sp, layers: [{ src: "sine", freq: { base: 100, plus: { speed: 5000 }, max: 15000 } }] })
      && /선언하지 않은/.test(lerr({ loop: true, seconds: 1, params: sp, bake: [{ name: "a", params: { rpm: 1 } }], layers: [{ src: "sine", freq: 100 }] }))
      && /dur/.test(lerr({ layers: [{ src: "sine", freq: 100 }] })) && /gain에만/.test(lerr({ layers: [{ src: "white", dur: 1, lfo: { to: "freq", rate: 2, depth: 1 } }] })));
    // 이음매: 두 번째 바퀴 = 세 번째 바퀴, 끝 → 처음 꺾임이 루프 안보다 크지 않음
    const kinds = [["engine", { speed: 0, throttle: 0 }], ["engine", { speed: 14, throttle: 1 }], ["horn", {}], ["crowd", {}], ["train", {}]];
    const rs = kinds.map(([n, p]) => renderSound(LB.bank, n, p));
    const worst = Math.max(...rs.map((r) => r.settle)), cents = Math.max(...rs.flatMap((r) => r.grid.filter((g) => g.what === "freq").map((g) => Math.abs(g.cents))));
    t("루프 이음매: 한 바퀴 더 돌려도 같은 소리, 검사 통과, 주파수는 격자로 조금만 옮김", worst < 1e-6 && rs.every((r) => r.loop.end === r.L.length && checkSound(r).every((i) => i.level !== "error")) && cents < 10,
      `차이 최대 ${worst.toExponential(1)}, 옮긴 양 최대 ${cents}센트`);
    const tone = readBank({ sounds: { s: { loop: true, seconds: 0.5, layers: [{ src: "sine", freq: 101, gain: 0.5 }] } } }).bank;
    const good = renderSound(tone, "s"), cutN = good.L.length - 37;
    const cutLoop = { L: good.L.slice(0, cutN), R: good.R.slice(0, cutN), sr: 44100, loop: { start: 0, end: cutN } };
    const ring = renderSound(readBank({ sounds: { s: { loop: true, seconds: 0.25, layers: [{ src: "white", gain: 4, filters: [{ type: "bandpass", freq: 30, q: 40 }] }] } } }).bank, "s");
    t("루프 검사: 끝을 37샘플 자름 → seam_step, 필터 울림이 한 바퀴보다 긺 → seam", checkSound(good).every((i) => i.ok || i.id === "quiet") && checkSound(cutLoop).find((i) => i.id === "seam_step").level === "error" && checkSound(ring).find((i) => i.id === "seam").level === "error",
      `자른 루프 꺾임 ${seamOf(cutLoop).seam.toFixed(4)} (기준 ${seamOf(cutLoop).limit.toFixed(4)}), 울림 차이 ${ring.settle.toExponential(1)}`);
    // 매개변수: 엔진은 속도를 따라 음이 올라가고, 긁힘은 bright를 따라 밝아짐
    const eng = [0, 8, 14].map((sp2, i) => measure(renderSound(LB.bank, "engine", { speed: sp2, throttle: [0, 0.3, 1][i] })));
    const sc = [0, 1].map((b) => measure(renderSound(LB.bank, "scrape", { bright: b })));
    t("매개변수: 엔진 음높이·크기가 속도·스로틀을 따라감, 긁힘이 밝아짐", Math.abs(eng[1].pitchEndHz - 77.5) < 2 && Math.abs(eng[2].pitchEndHz - 113.5) < 2 && eng[0].centroidHz < eng[1].centroidHz && eng[1].centroidHz < eng[2].centroidHz && eng[0].rmsDb < eng[2].rmsDb && sc[0].centroidHz < sc[1].centroidHz,
      `엔진 중심 ${eng.map((m) => m.centroidHz).join(" → ")} Hz, 긁힘 중심 ${sc.map((m) => m.centroidHz).join(" → ")} Hz`);
    // LFO: 이득이 4 Hz로 흔들리면 1/8초 창의 크기가 번갈아 달라짐
    const wob = renderSound(readBank({ sounds: { s: { loop: true, seconds: 1, layers: [{ src: "sine", freq: 440, gain: 0.4, lfo: { to: "gain", rate: 4, depth: 0.35 } }] } } }).bank, "s");
    const wr = [0, 1, 2, 3].map((q) => { let e = 0; const n = 44100 / 16; for (let i = 0; i < n; i++) e += wob.L[Math.round(q * n) + i] ** 2; return Math.sqrt(e / n); });
    t("LFO: 이득 흔들림이 소리 크기에 나타남", wr[0] > wr[2] * 2 && wr[1] > wr[3] * 2 && wob.settle < 1e-6, wr.map((v) => v.toFixed(3)).join(" "));
    // 내보내기: bake마다 파일, loops.json, WAV에 루프 지점, 매개변수를 줘서 굽기
    const ld = fs.mkdtempSync(path.join(os.tmpdir(), "tunesmith-sfx-"));
    const lrep = makeSfx(loopsJson, ld, { ogg: false });
    const lj = JSON.parse(fs.readFileSync(path.join(ld, "loops.json"), "utf8"));
    const wavLoop = decodeWav(fs.readFileSync(path.join(ld, "engine_full.wav"))).loop;
    t("루프 내보내기: bake마다 파일, loops.json, WAV smpl 루프 지점", lrep.ok && ["engine_idle.wav", "engine_cruise.wav", "engine_full.wav", "horn.wav", "crowd.wav", "train.wav", "scrape.wav", "loops.json"].every((f) => fs.existsSync(path.join(ld, f)))
      && lj.loops.length === 6 && lj.loops.find((x) => x.name === "engine_full").params.speed === 14 && Math.abs(lj.loops.find((x) => x.name === "engine_full").oscillators[0].hz - 113) < 0.01 && wavLoop.start === 0 && wavLoop.end === 88200 && !lrep.sounds.scrape.loop,
      `${lrep.files.length}개 파일, 검사 ${lrep.summary.passed}/${lrep.summary.total}`);
    const bike = makeSfx(loopsJson, fs.mkdtempSync(path.join(os.tmpdir(), "tunesmith-sfx-")), { ogg: false, picture: false, only: ["horn"], params: { pitch: 620 } });
    const badP = makeSfx(loopsJson, fs.mkdtempSync(path.join(os.tmpdir(), "tunesmith-sfx-")), { ogg: false, only: ["horn"], params: { rpm: 3 } });
    t("매개변수를 줘서 굽기: 경적 620 Hz, 없는 매개변수는 오류", bike.ok && bike.sounds.horn.params.pitch === 620 && Math.abs(bike.sounds.horn.measures.pitchEndHz - 738) < 3 && !badP.ok);
    const lchk = await checkSfxDir(ld);
    t("루프 다시 검사: 매개변수까지 같은 해시", lchk.ok && Object.keys(lchk.sounds).length === 7 && lchk.sounds.engine_cruise.items.find((i) => i.id === "repro").ok);
    if (browserPath()) {
      const w = await checkSfxDir(ld, { web: true });
      const diff = Object.values(w.sounds).reduce((m, s) => Math.max(m, s.web.maxSampleDiff), 0);
      t("루프 웹 재생: 브라우저의 voice({ exact }) = 구운 루프 (7개)", w.ok && Object.values(w.sounds).every((s) => s.items.find((i) => i.id === "web").ok), `샘플 차이 최대 ${diff}`);
      const { renderVoiceInBrowser } = await import("../src/node/sfxweb.js");
      const live = await renderVoiceInBrowser(LB.bank, "engine", [{ t: 0, params: { speed: 0, throttle: 0 } }, { t: 1, params: { speed: 14, throttle: 1 } }], 3.5);
      const seg = (a, b) => measure({ L: live.L.subarray(a * 44100, b * 44100), R: live.R.subarray(a * 44100, b * 44100), sr: 44100 });
      const before = seg(0, 1), after = seg(1.5, 3.5);
      t("켜 둔 엔진: set()으로 속도를 올리면 음높이·크기가 따라감", Math.abs(after.pitchEndHz - 113.5) < 3 && before.centroidHz < 120 && after.centroidHz > 200 && Math.abs(after.rmsDb - eng[2].rmsDb) < 1, `중심 ${before.centroidHz} → ${after.centroidHz} Hz, 뒤 구간 ${after.pitchEndHz} Hz · ${after.rmsDb} dB (구운 루프 ${eng[2].rmsDb} dB)`);
    } else console.log("건너뜀  루프 웹 재생 비교 — Chrome·Edge를 찾지 못했습니다");
    fs.rmSync(ld, { recursive: true, force: true });
  }
  // 곡은 계속 사운드폰트 샘플만: 곡 쪽 코드가 합성 엔진을 가져다 쓰지 않습니다
  const songSide = ["src/core", "src/render"].flatMap((d) => fs.readdirSync(d).map((f) => path.join(d, f))).concat(["src/check/check.js", "src/node/make.js", "server/render-worker.mjs"]);
  t("곡 렌더는 효과음 합성 엔진을 쓰지 않음", songSide.every((f) => !/sfx\//.test(fs.readFileSync(f, "utf8"))), `${songSide.length}개 파일`);
}

console.log(`\n${fail ? "실패 있음" : "모두 통과"}: 통과 ${pass}, 실패 ${fail}`);
process.exit(fail ? 1 : 0);
