// 곡 설계(song.json) 형식과 기본값. 형식을 바꾸면 FORMAT_VERSION을 올리고 docs/DESIGN.md를 고칩니다.
import { parseKey, parseProgression, noteToMidi } from "./theory.js";
import { instrument, KITS, resolveBank } from "./instruments.js";

export const FORMAT_VERSION = 4; // 2: notes[섹션]에 음표 목록([박, 길이, 음, 세기])도 쓸 수 있음. 3: 트랙별 bank를 없애고 곡의 banks로만 고름. 4: 미끄러지는 음(A4:1>C5, 음표 5번째 값), 라가 음계
const OLD_FORMATS = [1, 2, 3];

export const ROLES = {
  melody: ["auto"],
  counter: ["auto"],
  pad: ["sustain", "pulse8"],
  chords: ["block", "pulse", "ballad", "waltz", "offbeat", "stab"],
  arpeggio: ["up8", "updown8", "up16", "broken8", "harp"],
  strum: ["folk", "pop8", "ballad", "waltz", "fingerpick", "power8", "funk16"],
  bass: ["root", "root8", "root5", "walking", "octave", "syncop", "sub", "funk"],
  drums: ["pop", "rock", "halftime", "four", "shuffle", "brush", "march", "tribal", "light", "orchestral", "boombap", "trap", "lofi", "funk", "keherwa", "dadra", "teentaal", "chaal"],
  ostinato: ["8th", "16th"],
};

const DEFAULT_STYLE = { melody: "auto", counter: "auto", pad: "sustain", chords: "block", arpeggio: "up8", strum: "folk", bass: "root5", drums: "pop", ostinato: "8th" };

/** 빈칸을 기본값으로 채운 새 객체. 오류는 errors에 모읍니다(던지지 않음). */
export function normalizeSong(input) {
  const errors = [];
  const s = JSON.parse(JSON.stringify(input || {}));
  if (s.format && ![...OLD_FORMATS, FORMAT_VERSION].includes(s.format)) errors.push(`format ${s.format}은 모르는 형식입니다 (지금은 ${FORMAT_VERSION})`);
  s.format = FORMAT_VERSION;
  s.title = String(s.title || "Untitled");
  s.seed = Number.isFinite(Number(s.seed)) ? Number(s.seed) >>> 0 : 1;
  s.key = s.key || "C major";
  const key = parseKey(s.key);
  if (!key) errors.push(`조성 "${s.key}"을 읽지 못했습니다 (예: "D major", "A minor")`);
  s.bpm = Number(s.bpm) || 100;
  if (s.bpm < 30 || s.bpm > 260) errors.push(`템포 ${s.bpm}은 30~260 밖입니다`);
  s.meter = Number(s.meter) || 4;
  if (![2, 3, 4, 5, 6, 7].includes(s.meter)) errors.push(`박자 ${s.meter}는 2~7박만 됩니다`);
  s.swing = Math.max(0, Math.min(1, Number(s.swing) || 0));
  s.humanize = s.humanize === undefined ? 0.5 : Math.max(0, Math.min(1, Number(s.humanize)));
  s.banks = s.banks === "all" ? "all" : "safe";
  if (s.cc0Only !== true) delete s.cc0Only; // 켜면: 받은 소리 묶음 중 CC0·퍼블릭 도메인만 (CC BY 소리는 오류)
  s.loudness = Number.isFinite(Number(s.loudness)) ? Number(s.loudness) : -16;
  s.loop = s.loop !== false;
  s.tail = Number.isFinite(Number(s.tail)) ? Math.max(0, Number(s.tail)) : 2.5;
  s.reverb = Number.isFinite(Number(s.reverb)) ? Math.max(0, Math.min(1, Number(s.reverb))) : 0.35;
  s.sections = s.sections || {};
  const names = Object.keys(s.sections);
  if (!names.length) errors.push("섹션이 하나도 없습니다");
  s.form = Array.isArray(s.form) && s.form.length ? s.form : names;
  for (const f of s.form) if (!s.sections[f]) errors.push(`form의 "${f}" 섹션이 sections에 없습니다`);
  for (const [name, sec] of Object.entries(s.sections)) {
    sec.energy = sec.energy === undefined ? 0.6 : Math.max(0, Math.min(1, Number(sec.energy)));
    const prog = parseProgression(sec.chords || "", s.meter);
    for (const e of prog.errors) errors.push(`${name}: ${e}`);
    sec.bars = Number(sec.bars) || prog.bars || 4;
    if (prog.bars && prog.bars !== sec.bars) {
      // 마디 수보다 진행이 짧으면 반복합니다(4마디 진행 × 2 = 8마디). 나누어떨어지지 않으면 오류.
      if (sec.bars % prog.bars !== 0) errors.push(`${name}: 화성 진행 ${prog.bars}마디가 섹션 ${sec.bars}마디에 맞지 않습니다`);
    }
    if (!prog.bars) errors.push(`${name}: 화성 진행(chords)이 비어 있습니다`);
  }
  s.tracks = Array.isArray(s.tracks) ? s.tracks : [];
  if (!s.tracks.length) errors.push("트랙이 하나도 없습니다");
  const ids = new Set();
  s.tracks.forEach((t, i) => {
    t.id = String(t.id || `${t.role || "track"}${i + 1}`);
    if (ids.has(t.id)) errors.push(`트랙 id "${t.id}"가 겹칩니다`);
    ids.add(t.id);
    t.role = t.role || "melody";
    if (!ROLES[t.role]) errors.push(`${t.id}: 역할 "${t.role}"은 없습니다 (${Object.keys(ROLES).join(", ")})`);
    t.instrument = t.instrument || (t.role === "drums" ? "drums" : "piano");
    if (!instrument(t.instrument)) errors.push(`${t.id}: 악기 "${t.instrument}"은 목록에 없습니다 (instrument_list 참고)`);
    if (t.role === "drums" && t.instrument !== "drums") errors.push(`${t.id}: 드럼 역할은 instrument "drums"만 씁니다`);
    if (t.instrument === "drums" && t.role !== "drums") errors.push(`${t.id}: 드럼 악기는 drums 역할만 씁니다`);
    t.style = t.style || DEFAULT_STYLE[t.role];
    if (ROLES[t.role] && !ROLES[t.role].includes(t.style)) errors.push(`${t.id}: ${t.role}의 스타일 "${t.style}"은 없습니다 (${ROLES[t.role].join(", ")})`);
    t.kit = t.kit || "standard";
    if (t.role === "drums" && KITS[t.kit] === undefined) errors.push(`${t.id}: 드럼 세트 "${t.kit}"은 없습니다 (${Object.keys(KITS).join(", ")})`);
    t.volume = t.volume === undefined ? 0.8 : Math.max(0, Math.min(1, Number(t.volume)));
    t.pan = t.pan === undefined ? 0 : Math.max(-1, Math.min(1, Number(t.pan)));
    t.reverb = t.reverb === undefined ? null : Math.max(0, Math.min(1, Number(t.reverb)));
    t.octave = Number(t.octave) || 0;
    t.velocity = t.velocity === undefined ? null : Number(t.velocity);
    delete t.bank; // 형식 3부터 사운드폰트는 곡 전체(banks)로만 고릅니다. 예전 곡의 트랙별 bank는 읽지 않습니다.
    // 한쪽 사운드폰트에만 있는 악기·드럼 세트
    if (t.role === "drums" ? KITS[t.kit] : instrument(t.instrument)) { const rb = resolveBank(t, s); if (rb.error) errors.push(rb.error); }
    t.in = Array.isArray(t.in) ? t.in : null; // 연주할 섹션 이름들 (없으면 전부)
    t.notes = t.notes || {}; // 섹션 이름 → 멜로디 글 표기(문자열) 또는 음표 목록 [[박, 길이, 음, 세기?], ...]
    for (const [sec, v] of Object.entries(t.notes)) {
      if (v === null || v === undefined) { delete t.notes[sec]; continue; }
      if (typeof v === "string") continue;
      if (!Array.isArray(v)) { errors.push(`${t.id}/${sec}: notes는 글 표기나 [[박, 길이, 음, 세기], ...] 목록이어야 합니다`); continue; }
      v.forEach((e, i) => {
        const ok = Array.isArray(e) && e.length >= 3 && Number.isFinite(+e[0]) && +e[0] >= 0 && Number.isFinite(+e[1]) && +e[1] > 0
          && (typeof e[2] === "number" ? e[2] >= 0 && e[2] <= 127 : noteToMidi(String(e[2])) !== null);
        if (!ok) errors.push(`${t.id}/${sec}: ${i + 1}번째 음표 ${JSON.stringify(e)}을 읽지 못했습니다 ([박, 길이, "D4", 세기])`);
      });
    }
    t.mute = !!t.mute;
  });
  const melodic = s.tracks.filter((t) => t.role !== "drums").length;
  if (melodic > 15) errors.push(`드럼이 아닌 트랙은 15개까지입니다 (${melodic}개)`);
  return { song: s, key, errors };
}

/** 곡 전체 길이(박) */
export function totalBeats(song) {
  return song.form.reduce((a, f) => a + (song.sections[f]?.bars || 0) * song.meter, 0);
}
