// 받은 소리 묶음 설치·지우기 (Node 전용).
// "부탁하기"의 Claude가 인터넷에서 찾은 악기 녹음을 받아 사운드폰트로 묶고 악기 목록에 넣습니다(MCP sound_add).
//   - 라이선스는 CC0·퍼블릭 도메인·CC BY만 받습니다. 라이선스 글 주소를 직접 읽어 그 라이선스가 적혀 있는지 확인합니다.
//   - 받은 파일은 소리로만 읽습니다(ffmpeg로 풀기). 실행하지 않습니다. 압축(zip)은 tar로 풉니다.
//   - 설치 결과: banks/packs/<id>/ { src/(받은 원본), <id>.sf2, pack.json(출처·라이선스·파일 해시·악기), LICENSE.txt }
import { existsSync, mkdirSync, writeFileSync, readFileSync, readdirSync, statSync, rmSync, renameSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import path from "node:path";
import { PACKS_DIR, refreshPacks, BANK_FILES } from "./banks.js";
import { INSTRUMENTS, KITS, PACK_LICENSES, packBank } from "../core/instruments.js";
import { SfWriter, addMelodic, addKit, noteName } from "./sfbuild.js";
import { renderSong } from "./make.js";

export const ID_RE = /^[a-z][a-z0-9_]{1,30}$/;
const AUDIO_RE = /\.(wav|flac|mp3|ogg|oga|aif|aiff|m4a|opus)$/i;
const LIMIT = { files: 300, fileMB: 150, totalMB: 600, unzippedMB: 1500, instruments: 8 };
const FAMILIES = ["keys", "mallet", "organ", "guitar", "bass", "strings", "ensemble", "brass", "reed", "pipe", "synth", "ethnic", "perc", "sfx", "other"];

// 라이선스 글에서 찾는 말
const LICENSE_TEXT = {
  "CC0-1.0": /publicdomain\/zero|\bCC0\b|CC-?0|Creative Commons Zero|No Rights Reserved/i,
  PD: /public[ -]domain|publicdomain|\bCC0\b|unlicense/i,
  "CC-BY-4.0": /creativecommons\.org\/licenses\/by\/4\.0|CC[- ]BY[- ]4\.0|Attribution 4\.0/i,
  "CC-BY-3.0": /creativecommons\.org\/licenses\/by\/3\.0|CC[- ]BY[- ]3\.0|Attribution 3\.0/i,
};
// 이런 말이 있으면 받지 않습니다 (비상업·변경 금지·동일 조건)
const LICENSE_BAD = /\b(NonCommercial|by-nc|CC[- ]BY[- ]NC|NoDerivatives|by-nd|CC[- ]BY[- ]ND)\b/i;

function fail(msg, extra = {}) { const e = new Error(msg); e.code = "bad_input"; Object.assign(e, extra); return e; }
const rawUrl = (u) => u.replace(/^https:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\//, "https://raw.githubusercontent.com/$1/$2/");
async function get(url, { maxMB, signal } = {}) {
  const r = await fetch(rawUrl(url), { redirect: "follow", headers: { "user-agent": "TuneSmith sound pack installer" }, signal: signal ?? AbortSignal.timeout(120000) });
  if (!r.ok) throw fail(`받지 못했습니다 (${r.status}): ${url}`);
  const len = Number(r.headers.get("content-length") || 0);
  if (maxMB && len > maxMB * 1048576) throw fail(`파일이 너무 큽니다 (${(len / 1048576).toFixed(0)}MB, 한 파일 ${maxMB}MB까지): ${url}`);
  const buf = Buffer.from(await r.arrayBuffer());
  if (maxMB && buf.length > maxMB * 1048576) throw fail(`파일이 너무 큽니다: ${url}`);
  return { buf, type: r.headers.get("content-type") || "" };
}
const walk = (dir, base = dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const p = path.join(dir, e.name);
  return e.isDirectory() ? walk(p, base) : [path.relative(base, p).replace(/\\/g, "/")];
});

/** 라이선스 글 주소를 읽어 그 라이선스인지 봅니다 → 확인한 문구 조각 */
export async function checkLicense(code, url) {
  if (!PACK_LICENSES[code]) throw fail(`라이선스 "${code}"은 받을 수 없습니다. CC0-1.0, PD, CC-BY-4.0, CC-BY-3.0만 됩니다 (비상업·변경 금지·동일 조건은 게임에 쓰기 어려워 받지 않습니다)`);
  if (!/^https:\/\//.test(url || "")) throw fail("라이선스가 적힌 글의 주소(https)가 필요합니다 (저장소의 LICENSE 파일, 소리 페이지 등)");
  const { buf } = await get(url, { maxMB: 20 });
  const text = buf.toString("utf8");
  const m = LICENSE_TEXT[code].exec(text);
  if (!m) throw fail(`라이선스 글(${url})에서 ${PACK_LICENSES[code].ko}을(를) 찾지 못했습니다. 라이선스가 실제로 적힌 주소를 주세요`);
  const bad = LICENSE_BAD.exec(text);
  if (bad && !/CC0|publicdomain\/zero/i.test(text)) throw fail(`라이선스 글에 "${bad[0]}"(비상업·변경 금지 등)가 있어 받지 않습니다`);
  const i = Math.max(0, m.index - 60);
  return text.slice(i, m.index + m[0].length + 60).replace(/\s+/g, " ").trim();
}

function checkSpec(spec) {
  if (!ID_RE.test(spec.id || "")) throw fail("id는 영문 소문자로 시작하는 2~31자(영문 소문자·숫자·_)입니다");
  if (spec.id === "india") throw fail("india는 이미 있는 묶음 이름입니다");
  if (!spec.title) throw fail("title(묶음 이름)이 필요합니다");
  if (!/^https?:\/\//.test(spec.source || "")) throw fail("source(소리를 찾은 페이지 주소)가 필요합니다");
  if (!spec.license?.credit) throw fail("license.credit(만든 사람·출처 문구)이 필요합니다. CC0이어도 적어 둡니다");
  const files = spec.files || [];
  if (!files.length || files.length > LIMIT.files) throw fail(`files는 1~${LIMIT.files}개입니다`);
  for (const f of files) if (!/^https:\/\//.test(f.url || "")) throw fail(`https 주소만 받습니다: ${f.url}`);
  const ins = spec.instruments || [];
  if (!ins.length || ins.length > LIMIT.instruments) throw fail(`instruments는 1~${LIMIT.instruments}개입니다`);
  for (const it of ins) {
    if (!/^[a-z][a-z0-9_]{1,40}$/.test(it.name || "")) throw fail(`악기 이름 "${it.name}": 영문 소문자로 시작하는 2~41자`);
    const have = it.kind === "kit" ? KITS[it.name] : INSTRUMENTS[it.name];
    if (have && have.pack?.id !== spec.id) throw fail(`"${it.name}"은 이미 있는 ${it.kind === "kit" ? "드럼 세트" : "악기"} 이름입니다. 다른 이름을 주세요 (예: ${it.name}_${spec.id})`);
    if (!it.ko) throw fail(`"${it.name}"의 한국어 이름(ko)이 필요합니다`);
    if (!it.samples?.length && !it.match) throw fail(`"${it.name}": samples(파일 목록) 또는 match(파일 경로 정규식)가 필요합니다`);
    if (it.kind !== "kit" && it.family && !FAMILIES.includes(it.family)) throw fail(`"${it.name}"의 family는 ${FAMILIES.join(", ")} 중 하나입니다`);
  }
}

/**
 * 묶음 설치. spec: {
 *   id, title, source(찾은 페이지), license: { code, url(라이선스 글), credit },
 *   files: [{ url }]  — 소리 파일 또는 zip,
 *   instruments: [{ name, ko, family, kind: "melodic"|"kit", sustain(길게 끄는 소리면 true),
 *     samples: [{ file(받은 파일 안 경로), note?("C4"·60, 없으면 파일 이름에서 읽고, 그것도 없으면 잰 값), key?(kit 건반), label?(kit 이름) }]
 *     또는 match: "정규식"(받은 파일 경로에 맞는 것 모두), range?: [낮은, 높은], maxSec? }]
 * }
 * @returns pack.json 내용 + report
 */
export async function installPack(spec, { onProgress = () => {}, signal } = {}) {
  checkSpec(spec);
  onProgress(0.02, "라이선스 글을 확인하는 중입니다");
  const licenseQuote = await checkLicense(spec.license.code, spec.license.url);
  const dir = path.join(PACKS_DIR, spec.id), src = path.join(dir, "src");
  mkdirSync(src, { recursive: true });
  // 1) 받기 (같은 주소는 다시 받지 않음: 실패 뒤 다시 부를 때 빠르게)
  const got = [];
  let total = 0;
  for (const [i, f] of spec.files.entries()) {
    if (signal?.aborted) throw fail("멈췄습니다");
    onProgress(0.05 + (0.45 * i) / spec.files.length, `받는 중 (${i + 1}/${spec.files.length})`);
    const name = decodeURIComponent(new URL(rawUrl(f.url)).pathname.split("/").pop() || `file${i}`).replace(/[^\w.\- #]+/g, "_");
    const isZip = /\.zip$/i.test(name);
    const dest = path.join(src, isZip ? `.zip_${name}` : name);
    let buf;
    if (existsSync(dest)) buf = null; else { buf = (await get(f.url, { maxMB: LIMIT.fileMB })).buf; writeFileSync(dest, buf); }
    const size = statSync(dest).size;
    total += size;
    if (total > LIMIT.totalMB * 1048576) throw fail(`모두 합쳐 ${LIMIT.totalMB}MB를 넘습니다. 필요한 파일만 골라 주세요`);
    const sha256 = createHash("sha256").update(buf ?? readFileSync(dest)).digest("hex");
    if (isZip) {
      const out = path.join(src, name.replace(/\.zip$/i, ""));
      if (!existsSync(out)) {
        mkdirSync(out, { recursive: true });
        const r = spawnSync("tar", ["-xf", dest, "-C", out], { windowsHide: true });
        if (r.status !== 0) throw fail(`압축을 풀지 못했습니다: ${name}: ${String(r.stderr).slice(0, 200)}`);
      }
    }
    got.push({ url: f.url, path: isZip ? name.replace(/\.zip$/i, "") + "/" : name, size, sha256 });
  }
  const all = walk(src).filter((p) => AUDIO_RE.test(p) && !p.startsWith(".zip_"));
  const unz = all.reduce((s, p) => s + statSync(path.join(src, p)).size, 0);
  if (unz > LIMIT.unzippedMB * 1048576) throw fail(`푼 소리 파일이 ${LIMIT.unzippedMB}MB를 넘습니다`);
  if (!all.length) throw fail("받은 것 중 소리 파일(wav·flac·mp3·ogg·aiff)이 없습니다", { files: walk(src).slice(0, 200) });
  // 2) 악기마다 샘플 고르기
  const pick = (it) => {
    let list;
    if (it.match) { const re = new RegExp(it.match, "i"); list = all.filter((p) => re.test(p)).map((p) => ({ file: p })); }
    else list = it.samples.map((s) => {
      const hit = all.find((p) => p === s.file) ?? all.find((p) => p.endsWith("/" + s.file)) ?? all.find((p) => path.basename(p) === s.file);
      if (!hit) throw fail(`"${it.name}": 받은 파일 중 "${s.file}"이 없습니다`, { files: all.slice(0, 300) });
      return { ...s, file: hit };
    });
    if (!list.length) throw fail(`"${it.name}": match "${it.match}"에 맞는 소리 파일이 없습니다`, { files: all.slice(0, 300) });
    if (list.length > 128) throw fail(`"${it.name}": 샘플이 ${list.length}개로 너무 많습니다(128개까지). match를 좁혀 주세요 (예: 세기 하나만)`);
    return list;
  };
  onProgress(0.55, "음 높이를 재서 사운드폰트로 묶는 중입니다");
  const W = new SfWriter(spec.title.slice(0, 60), { copyright: `${spec.license.code}. ${spec.license.credit}`.slice(0, 250), comment: `TuneSmith sound pack "${spec.id}" from ${spec.source}` });
  const read = (rel) => path.join(src, rel);
  const insts = [], report = [];
  let prog = 0, drumProg = 0;
  for (const it of spec.instruments) {
    const list = pick(it);
    if (it.kind === "kit") {
      let k = 36;
      const hits = list.map((s) => ({ file: read(s.file), key: Number.isInteger(s.key) ? s.key : k++, label: s.label || path.basename(s.file).replace(/\.\w+$/, "") }));
      const r = addKit(W, it.name, drumProg, hits);
      report.push(...r.report);
      insts.push({ name: it.name, ko: it.ko, kind: "kit", program: drumProg++, keys: Object.fromEntries(hits.map((h) => [h.key, h.label])), samples: hits.length });
    } else {
      const files = list.map((s) => {
        const hint = typeof s.note === "number" ? s.note : s.note ? noteName(s.note) : noteName(path.basename(s.file).replace(/\.\w+$/, ""));
        return { file: read(s.file), hint, label: s.file };
      });
      const r = addMelodic(W, it.name, prog, files.map((f) => ({ ...f, file: f.file })), { trustMeasured: true, loop: !!it.sustain, maxSec: it.maxSec || (it.sustain ? 0 : 6), from: it.sustain ? 0.3 : 0.15,
        gens: it.sustain ? { attackVolEnv: -2400, releaseVolEnv: -2400 } : { releaseVolEnv: 600 } });
      report.push(...r.report);
      const unmeasured = r.report.filter((x) => x.measured === null && x.hint === null).length;
      if (unmeasured > r.report.length / 2) throw fail(`"${it.name}": 샘플 ${r.report.length}개 중 ${unmeasured}개의 음 높이를 재지 못했습니다. 음이 있는 악기가 아니면 kind: "kit"으로, 아니면 samples에 note를 적어 주세요`);
      const lo = Math.max(12, Math.min(...r.keys) - 5), hi = Math.min(115, Math.max(...r.keys) + 5);
      insts.push({ name: it.name, ko: it.ko, family: it.family || "other", kind: "melodic", program: prog++, range: it.range || [lo, hi], samples: r.keys.length, sustain: !!it.sustain });
    }
  }
  const bytes = W.write();
  const tmp = path.join(dir, `${spec.id}.sf2.new`);
  writeFileSync(tmp, Buffer.from(bytes));
  renameSync(tmp, path.join(dir, `${spec.id}.sf2`));
  const pack = {
    format: 1, id: spec.id, title: spec.title, source: spec.source, addedOn: new Date().toISOString().slice(0, 10),
    license: { code: spec.license.code, ko: PACK_LICENSES[spec.license.code].ko, url: spec.license.url, credit: spec.license.credit, quote: licenseQuote },
    files: got, instruments: insts, sizeMB: +(bytes.byteLength / 1048576).toFixed(1),
  };
  writeFileSync(path.join(dir, "LICENSE.txt"), `${spec.title}\n\n라이선스: ${pack.license.ko} (${spec.license.code})\n라이선스 글: ${spec.license.url}\n확인한 문구: "${licenseQuote}"\n출처: ${spec.source}\n만든 사람: ${spec.license.credit}\n받은 날: ${pack.addedOn}\n\n받은 파일:\n${got.map((g) => `- ${g.url} (${g.size} bytes, sha256 ${g.sha256})`).join("\n")}\n`);
  writeFileSync(path.join(dir, "report.json"), JSON.stringify(report, null, 2));
  writeFileSync(path.join(dir, "pack.json"), JSON.stringify(pack, null, 2));
  // 3) 소리 나는지 확인 (악기마다 한 음 연주)
  onProgress(0.9, "소리가 나는지 확인하는 중입니다");
  refreshPacks();
  const silent = [];
  for (const it of insts) {
    const p = it.kind === "kit" ? Number(Object.keys(it.keys)[0]) : Math.round((it.range[0] + it.range[1]) / 2);
    const song = { title: "t", key: "C major", bpm: 120, meter: 4, banks: "safe", loop: false, humanize: 0, tail: 0.5, sections: { A: { bars: 1, chords: "C" } }, form: ["A"],
      tracks: [{ id: "t", role: it.kind === "kit" ? "drums" : "melody", ...(it.kind === "kit" ? { instrument: "drums", kit: it.name } : { instrument: it.name }), notes: { A: [[0, 2, p, 100]] } }] };
    const r = renderSong(song);
    let e = 0; if (r.pcm) for (const v of r.pcm.L) e += v * v;
    if (!r.pcm || !(e > 1e-6)) silent.push(it.name);
  }
  if (silent.length) {
    rmSync(path.join(dir, "pack.json"), { force: true }); refreshPacks();
    throw fail(`소리가 나지 않는 악기가 있어 넣지 않았습니다: ${silent.join(", ")}`);
  }
  onProgress(1, "끝났습니다");
  return { ...pack, bank: packBank(spec.id), report };
}

/** 묶음 지우기 (폴더째). 이 묶음을 쓰던 곡은 악기를 찾지 못한다는 오류가 납니다 */
export function removePack(id) {
  if (!ID_RE.test(id) || id === "india") throw fail("지울 수 없는 묶음입니다");
  const dir = path.join(PACKS_DIR, id);
  if (!existsSync(dir)) throw fail("없는 묶음입니다");
  rmSync(dir, { recursive: true, force: true });
  delete BANK_FILES[packBank(id)];
  return refreshPacks();
}

/** 화면·MCP용 목록: 받은 묶음 + 인도 악기 */
export function packList() {
  const india = { id: "india", title: "인도 악기", builtin: true, installed: existsSync(path.join(PACKS_DIR, "..", "india", "TuneSmith_India.sf2")),
    license: { code: "CC0-1.0", ko: PACK_LICENSES["CC0-1.0"].ko, credit: INSTRUMENTS.sitar_india.pack.credit, url: "https://creativecommons.org/publicdomain/zero/1.0/" },
    source: "tools/packs/india.sources.json", sizeMB: 32.4,
    instruments: [...["sitar_india", "shehnai", "harmonium"].map((n) => ({ name: n, ko: INSTRUMENTS[n].ko, kind: "melodic" })), ...["tabla", "dholak"].map((n) => ({ name: n, ko: KITS[n].ko, kind: "kit" }))] };
  return [india, ...refreshPacks().map((p) => ({ ...p, installed: !p.broken }))];
}
