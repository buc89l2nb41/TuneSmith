// 분위기 말 → 곡 설계 초안 (확정적). 에이전트는 이 초안을 받아 멜로디·화성을 고쳐 씁니다.
// 상황별 변주(variant)도 여기 있습니다.
import { parseKey } from "./theory.js";
import { FORMAT_VERSION } from "./schema.js";
import { stream, pick } from "./rng.js";

const NOTE = ["C", "Db", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const ROMAN = { i: 0, ii: 1, iii: 2, iv: 3, v: 4, vi: 5, vii: 6 };

/** 로마 숫자 화음 → 화음 이름. 대문자 = 장, 소문자 = 단, ° = 감, b/# = 반음 내림/올림 (장음계 기준) */
export function roman(keyStr, token) {
  const key = parseKey(keyStr);
  return token.split(/\s+/).map((tk) => {
    if (tk === "|" || tk === "-" || tk === "%") return tk;
    const m = /^([b#]?)(vii|vi|v|iv|iii|ii|i|VII|VI|V|IV|III|II|I)(°|\+)?([a-z0-9]*)(?:\/([b#]?)(vii|vi|v|iv|iii|ii|i|VII|VI|V|IV|III|II|I))?$/.exec(tk);
    if (!m) return tk;
    const deg = (acc, r) => ((key.tonic + MAJOR[ROMAN[r.toLowerCase()]] + (acc === "b" ? -1 : acc === "#" ? 1 : 0)) % 12 + 12) % 12;
    const root = deg(m[1], m[2]);
    const lower = m[2] === m[2].toLowerCase();
    let q = m[3] === "°" ? "dim" : m[3] === "+" ? "aug" : lower ? "m" : "";
    if (m[4]) q = q === "m" && m[4] === "7" ? "m7" : q === "dim" && m[4] === "7" ? "m7b5" : q + m[4];
    const bass = m[6] ? "/" + NOTE[deg(m[5], m[6])] : "";
    return NOTE[root] + q + bass;
  }).join(" ");
}

const MOODS = {
  bright: { ko: "밝은 들판", mode: "major", bpm: [100, 118], keys: ["D", "G", "C", "F", "A"],
    progs: [["I | V | vi | IV", "IV | V | iii | vi"], ["I | vi | IV | V", "vi | IV | I | V"], ["I | IV | vi | V", "IV | I | ii | V"]],
    melody: ["flute", "violin", "clarinet", "recorder"], harmony: [["strum", "nylon_guitar", "folk"], ["arpeggio", "piano", "broken8"]], pad: "slow_strings", bass: ["finger_bass", "root5"], drums: "light", energy: [0.5, 0.72] },
  cozy: { ko: "아늑한 마을", mode: "major", bpm: [76, 92], keys: ["F", "Bb", "G", "Eb"],
    progs: [["Imaj7 | vi7 | ii7 | V7", "IVmaj7 | iii7 | ii7 | V"], ["I | iii | IV | I", "IV | V | I | I"]],
    melody: ["oboe", "music_box", "clarinet", "vibraphone"], harmony: [["arpeggio", "harp", "up8"], ["chords", "epiano", "ballad"]], pad: "warm_pad", bass: ["acoustic_bass", "root"], drums: "brush", energy: [0.35, 0.55] },
  sad: { ko: "슬픈 장면", mode: "minor", bpm: [62, 76], keys: ["A", "D", "E", "C"],
    progs: [["i | bVI | bIII | bVII", "iv | i | bVI | V"], ["i | iv | bVII | bIII", "bVI | iv | V | i"]],
    melody: ["cello", "violin", "oboe"], harmony: [["chords", "piano", "ballad"]], pad: "strings", bass: null, drums: null, energy: [0.3, 0.5] },
  mysterious: { ko: "신비로운 던전", mode: "minor", bpm: [78, 96], keys: ["D", "E", "C#", "F"],
    progs: [["i | bII | i | bVII", "bVI | bII | iv | V"], ["i | iv | i | bVI", "bII | bVI | iv | V"]],
    melody: ["celesta", "flute", "english_horn"], harmony: [["ostinato", "pizzicato", "8th"]], pad: "tremolo_strings", bass: ["contrabass", "root"], drums: "tribal", energy: [0.3, 0.55] },
  heroic: { ko: "영웅적인 모험", mode: "major", bpm: [112, 128], keys: ["C", "D", "Bb", "Eb"],
    progs: [["I | bVII | IV | I", "vi | IV | ii | V"], ["I | V/vii | vi | IV", "bVI | bVII | I | I"]],
    melody: ["french_horn", "trumpet", "brass"], harmony: [["ostinato", "strings", "16th"]], pad: "choir", bass: ["contrabass", "root8"], drums: "orchestral", energy: [0.6, 0.85] },
  battle: { ko: "전투", mode: "minor", bpm: [140, 160], keys: ["E", "D", "A", "C"],
    progs: [["i | bVI | bVII | i", "i | bVI | bIII | bVII"], ["i | bVII | bVI | V", "iv | bVI | bVII | V"]],
    melody: ["violin", "brass", "overdrive_guitar"], harmony: [["strum", "distortion_guitar", "power8"], ["ostinato", "strings", "16th"]], pad: null, bass: ["pick_bass", "root8"], drums: "rock", energy: [0.75, 0.95] },
  playful: { ko: "장난스러운 퍼즐", mode: "major", bpm: [112, 128], keys: ["C", "F", "G", "Bb"],
    progs: [["I | vi | ii | V", "I | IV | V | I"], ["I | IV | I | V", "ii | V | I | vi"]],
    melody: ["clarinet", "marimba", "pizzicato", "xylophone"], harmony: [["chords", "piano", "offbeat"]], pad: null, bass: ["acoustic_bass", "walking"], drums: "shuffle", swing: 0.45, energy: [0.5, 0.7] },
  menu: { ko: "메뉴 화면", mode: "lydian", bpm: [80, 92], keys: ["F", "C", "G"],
    progs: [["I | II | I | II", "vi | IV | ii | V"], ["Imaj7 | II | iii7 | IVmaj7", "Imaj7 | II | IV | V"]],
    melody: ["vibraphone", "epiano", "music_box"], harmony: [["arpeggio", "epiano", "updown8"]], pad: "warm_pad", bass: ["fretless_bass", "root"], drums: null, energy: [0.3, 0.45] },
  // 힙합·밴드
  lofi: { ko: "로파이 힙합", mode: "major", bpm: [72, 86], keys: ["F", "Eb", "Bb", "D"],
    progs: [["ii7 | V7 | Imaj7 | vi7", "IVmaj7 | iii7 | ii7 | V7"], ["Imaj7 | vi7 | ii7 | V7", "IVmaj7 | iv7 | iii7 | vi7"]],
    melody: ["vibraphone", "flute", "fm_epiano"], harmony: [["chords", "epiano", "ballad"]], pad: "warm_pad", bass: ["finger_bass", "root5"], drums: "lofi", kit: "room", swing: 0.4, energy: [0.4, 0.5] },
  boombap: { ko: "붐뱁 힙합", mode: "minor", bpm: [86, 96], keys: ["A", "D", "G", "C"],
    progs: [["i7 | iv7 | bVImaj7 | V7", "i7 | bVII | bVImaj7 | V7"], ["i7 | bIII | iv7 | V", "bVI | bVII | i7 | i7"]],
    melody: ["alto_sax", "vibraphone", "epiano", "flute"], harmony: [["chords", "piano", "stab"]], pad: "strings", bass: ["finger_bass", "syncop"], drums: "boombap", kit: "room", swing: 0.5, energy: [0.55, 0.7] },
  trap: { ko: "트랩 비트", mode: "minor", bpm: [136, 150], keys: ["C#", "F", "G", "A"],
    progs: [["i | bVI | bIII | bVII", "i | bVI | iv | V"], ["i | iv | bVI | V", "bVI | bVII | i | i"]],
    melody: ["music_box", "celesta", "flute", "square_lead"], harmony: [["arpeggio", "piano", "up8"]], pad: "choir_pad", bass: ["synth_bass2", "sub"], drums: "trap", kit: "tr808", energy: [0.6, 0.8] },
  rock: { ko: "록 밴드", mode: "major", bpm: [118, 138], keys: ["E", "A", "D", "G"],
    progs: [["I | V | vi | IV", "IV | I | V | V"], ["I | bVII | IV | I", "vi | IV | I | V"]],
    melody: ["overdrive_guitar", "clean_guitar", "saw_lead"], harmony: [["strum", "distortion_guitar", "power8"], ["chords", "rock_organ", "pulse"]], pad: null, bass: ["pick_bass", "root8"], drums: "rock", kit: "power", energy: [0.65, 0.85] },
  funk: { ko: "펑크 그루브", mode: "dorian", bpm: [98, 112], keys: ["E", "A", "D", "G"],
    progs: [["i7 | IV7 | i7 | IV7", "bIIImaj7 | IV7 | v7 | i7"], ["i7 | i7 | IV7 | IV7", "bVII | IV7 | i7 | v7"]],
    melody: ["alto_sax", "trumpet", "synth_brass"], harmony: [["strum", "muted_guitar", "funk16"], ["chords", "clavinet", "stab"]], pad: null, bass: ["slap_bass", "funk"], drums: "funk", kit: "standard", energy: [0.6, 0.8] },
  // 인도풍 (TuneSmith India 사운드폰트: node tools/get-banks.mjs --only india). 화음 대신 으뜸음·5음 지속(드론) 위주
  temple: { ko: "새벽 사원 (인도풍)", mode: "bhairav", bpm: [64, 78], keys: ["C", "C#", "D"],
    progs: [["I5 | I5 | bII | I5", "I5 | iv | bII | I5"], ["I5 | bII | I5 | I5", "iv | bII | I5 | I5"]],
    melody: ["shehnai", "sitar_india"], harmony: [["ostinato", "sitar_india", "8th"]], pad: "harmonium", bass: null, drums: "teentaal", kit: "tabla", energy: [0.35, 0.55] },
  bazaar: { ko: "북적이는 시장 (인도풍)", mode: "khamaj", bpm: [104, 120], keys: ["D", "E", "G"],
    progs: [["I | bVII | I | I", "IV | bVII | I | V"], ["I | I | bVII | I", "IV | IV | bVII | I"]],
    melody: ["sitar_india", "shehnai"], harmony: [["ostinato", "harmonium", "8th"]], pad: null, bass: null, drums: "keherwa", kit: "tabla", energy: [0.55, 0.75] },
};

export const MOOD_NAMES = Object.fromEntries(Object.entries(MOODS).map(([k, v]) => [k, v.ko]));

/** 말 → 분위기 키 (한국어·영어 낱말) */
export function guessMood(text) {
  const s = String(text || "").toLowerCase();
  const table = [
    ["bazaar", /시장|바자|bazaar|market|축제|festival/], ["temple", /사원|새벽|명상|temple|dawn|meditat/],
    ["bazaar", /인도|india|indian|라가|raga|타블라|tabla|시타르|sitar|발리우드|bollywood/],
    ["lofi", /로파이|lo-?fi|공부|chill|칠/], ["trap", /트랩|trap|808/], ["boombap", /붐뱁|boom ?bap|힙합|hip ?-?hop|랩|rap/],
    ["funk", /펑크|펑키|funk|groove|그루브|디스코|disco/], ["rock", /록|락|밴드|rock|band|기타 ?리프|guitar/],
    ["battle", /전투|싸움|보스|battle|fight|boss|combat/], ["heroic", /영웅|모험|웅장|heroic|epic|adventure/],
    ["sad", /슬|이별|비극|sad|melanchol|tragic/], ["mysterious", /신비|던전|동굴|긴장|mysterious|dungeon|cave|tense|dark/],
    ["cozy", /아늑|마을|평화|휴식|cozy|village|peace|calm|rest/], ["playful", /장난|퍼즐|귀여|코믹|playful|puzzle|cute|comic/],
    ["menu", /메뉴|타이틀|menu|title/], ["bright", /밝|들판|정원|산책|bright|field|garden|happy|sunny/],
  ];
  for (const [k, re] of table) if (re.test(s)) return k;
  return "bright";
}

/**
 * @param opts { mood (말 또는 키), seed, title, bars(섹션 마디, 기본 8), loop }
 */
export function sketchSong(opts = {}) {
  const moodKey = MOODS[opts.mood] ? opts.mood : guessMood(opts.mood);
  const M = MOODS[moodKey];
  const seed = Number(opts.seed ?? 1) >>> 0;
  const r = stream(seed, `sketch/${moodKey}`);
  const tonic = pick(r, M.keys);
  const key = `${tonic} ${M.mode}`;
  const bpm = Math.round(M.bpm[0] + r() * (M.bpm[1] - M.bpm[0]));
  const [pa, pb] = pick(r, M.progs);
  const bars = Number(opts.bars) || 8;
  const reps = (p) => Array(Math.max(1, Math.round(bars / 4))).fill(p).join(" | ");
  const tracks = [];
  const mel = pick(r, M.melody);
  tracks.push({ id: "melody", instrument: mel, role: "melody", volume: 0.8, pan: 0.05 });
  M.harmony.forEach(([role, inst, style], i) => tracks.push({ id: role === "ostinato" ? "ostinato" : role, instrument: inst, role, style, volume: 0.6, pan: i % 2 ? 0.3 : -0.3, ...(i > 0 ? { in: ["B"] } : {}) }));
  if (M.pad) tracks.push({ id: "pad", instrument: M.pad, role: "pad", volume: 0.5 });
  if (M.bass) tracks.push({ id: "bass", instrument: M.bass[0], role: "bass", style: M.bass[1], volume: 0.72 });
  if (M.drums) tracks.push({ id: "drums", instrument: "drums", role: "drums", style: M.drums, kit: M.kit || (M.drums === "brush" ? "brush" : M.drums === "orchestral" ? "orchestra" : M.drums === "rock" ? "power" : "standard"), volume: 0.62 });
  return {
    format: FORMAT_VERSION, title: opts.title || `${M.ko} ${seed}`, mood: opts.mood || moodKey, seed, key, bpm, meter: 4, swing: M.swing || 0,
    banks: opts.banks === "all" ? "all" : "safe", loudness: -16, loop: opts.loop !== false,
    sections: { A: { bars, chords: roman(key, reps(pa)), energy: M.energy[0] }, B: { bars, chords: roman(key, reps(pb)), energy: M.energy[1] } },
    form: ["A", "B"], tracks,
  };
}

/** 상황별 변주: 같은 곡의 화성·멜로디를 두고 템포·기운·편성을 바꿉니다. */
export function variant(song, kind) {
  const s = JSON.parse(JSON.stringify(song));
  s.title = `${song.title} (${kind})`;
  const sec = (f) => { for (const v of Object.values(s.sections)) v.energy = Math.max(0, Math.min(1, f(v.energy ?? 0.6))); };
  const has = (role) => s.tracks.some((t) => t.role === role);
  if (kind === "battle") {
    s.bpm = Math.min(170, Math.round(s.bpm * 1.3));
    s.swing = 0;
    sec((e) => e + 0.3);
    for (const t of s.tracks) {
      if (t.role === "drums") { t.style = "rock"; t.kit = "power"; t.in = null; }
      if (t.role === "bass") t.style = "root8";
      if (t.role === "strum") t.style = "power8";
      if (t.role === "pad") t.style = "pulse8";
    }
    if (!has("drums")) s.tracks.push({ id: "drums", instrument: "drums", role: "drums", style: "rock", kit: "power", volume: 0.66 });
    if (!has("ostinato")) s.tracks.push({ id: "ostinato", instrument: "strings", role: "ostinato", style: "16th", volume: 0.55, pan: -0.2 });
    if (!has("bass")) s.tracks.push({ id: "bass", instrument: "pick_bass", role: "bass", style: "root8", volume: 0.7 });
  } else if (kind === "menu") {
    s.bpm = Math.max(60, Math.round(s.bpm * 0.8));
    sec((e) => e * 0.6);
    s.tracks = s.tracks.filter((t) => t.role !== "drums" && t.role !== "ostinato");
    for (const t of s.tracks) {
      if (t.role === "strum") t.style = "fingerpick";
      if (t.role === "bass") t.style = "root";
      if (t.role === "chords") t.style = "block";
    }
  } else if (kind === "calm") {
    s.bpm = Math.max(60, Math.round(s.bpm * 0.9));
    sec((e) => e * 0.75);
    for (const t of s.tracks) if (t.role === "drums") { t.style = "light"; t.kit = "brush"; }
  } else if (kind === "intense") {
    s.bpm = Math.round(s.bpm * 1.1);
    sec((e) => e + 0.2);
    if (!has("ostinato")) s.tracks.push({ id: "ostinato", instrument: "pizzicato", role: "ostinato", style: "8th", volume: 0.55 });
  } else throw new Error(`변주 "${kind}"은 없습니다 (battle, menu, calm, intense)`);
  return s;
}

/** 짧은 징글 (루프 아님): 곡의 조성·악기로 2마디 마침 */
export function jingle(song, kind = "victory") {
  const key = parseKey(song.key);
  const k = `${NOTE[key.tonic]} ${kind === "defeat" ? "minor" : "major"}`;
  const chords = kind === "defeat" ? roman(k, "iv | i") : roman(k, "IV V | I");
  const mel = song.tracks.find((t) => t.role === "melody");
  const tonic = NOTE[key.tonic];
  const top = kind === "defeat" ? "r:1 Ab4:1 G4:1 F4:1 | Eb4:2 C4:2" : "r:.5 C4:.5 E4:.5 G4:.5 A4:1 B4:1 | C5:4";
  // 멜로디는 C 기준으로 적고 조성 으뜸음까지 옮김
  const shift = ((key.tonic - 0 + 6) % 12) - 6;
  const transposed = top.replace(/([A-G]b?)(\d)/g, (m0, n, o) => {
    const idx = NOTE.indexOf(n === "Eb" ? "Eb" : n);
    let v = idx + shift, oct = Number(o);
    while (v < 0) { v += 12; oct--; }
    while (v > 11) { v -= 12; oct++; }
    return NOTE[v] + oct;
  });
  void tonic;
  return {
    format: FORMAT_VERSION, title: `${song.title} (${kind} jingle)`, seed: song.seed, key: k, bpm: Math.round(song.bpm * (kind === "defeat" ? 0.8 : 1)), meter: 4,
    banks: song.banks, loudness: -15, loop: false, tail: 2.5,
    sections: { J: { bars: 2, chords, energy: kind === "defeat" ? 0.35 : 0.8 } }, form: ["J"],
    tracks: [
      { id: "lead", instrument: kind === "defeat" ? "oboe" : mel?.instrument === "flute" ? "trumpet" : "brass", role: "melody", notes: { J: transposed }, volume: 0.85 },
      { id: "pad", instrument: "strings", role: "pad", volume: 0.6 },
      { id: "harp", instrument: "harp", role: "arpeggio", style: "harp", volume: 0.5 },
      ...(kind === "defeat" ? [] : [{ id: "drums", instrument: "drums", role: "drums", style: "orchestral", kit: "orchestra", volume: 0.7 }]),
    ],
  };
}
