// TuneSmith 효과음 재생 모듈: 레시피(*.sfx.json)를 Web Audio로 그대로 합성해 냅니다. 합성 소리에는 소리 파일이 필요 없습니다.
// 고른 효과음 파일(files)이 있는 소리는 그 파일들(<소리>_1.ogg, <소리>_2.ogg …)을 번갈아 내고, 음높이·크기를 조금씩 흔듭니다(vary).
// 의존하는 것이 없는 ES 모듈 하나입니다. sfx_make가 결과 폴더에 tunesmith-sfx.js로 같이 냅니다.
//
//   import { createSfx } from "./tunesmith-sfx.js";
//   const sfx = createSfx(audioContext, bank);          // bank = *.sfx.json 내용
//   sfx.play("coin");                                    // 한 번짜리
//   sfx.play("scrape", { to: someGainNode, delay: 0.1, gain: 0.5, params: { bright: Math.random() } });
//   const engine = sfx.voice("engine", { params: { speed: 0 } });   // 이어지는 소리(loop: true)를 켜 둠
//   engine.set({ speed: 12, throttle: 1 });              // 매개변수를 따라 음높이·필터·크기가 부드럽게 바뀜
//   engine.stop();
//
//   const sfx = createSfx(ctx, bank, { base: "/sfx/street/" });  // 파일 소리: base + <소리>_<번호> + ext(기본 .ogg)
//   await sfx.ready;                                     // 파일을 다 받으면 끝남(받기 전에는 합성 층이 있으면 그것으로, 없으면 소리 없음)
//   sfx.play("punch");                                   // 고른 파일을 차례로 번갈아, vary만큼 흔들어 냄
//
// 굽는 쪽(src/sfx/synth.js)이 이 파일의 난수·노이즈·기본값·매개변수 계산을 가져다 써서, 구운 파일과 같은 레시피 해석을 합니다.
// 노이즈는 시드로 만들어 구운 파일과 같은 샘플입니다. 오실레이터 파형표와 필터는 브라우저 구현을 따르므로
// 구운 파일과 비트 단위로 같지는 않습니다(잰 값이 같은지는 sfx_check {web: true}로 봅니다).

export const SFX_FORMAT = 3;
export const SR = 44100;
export const OSC = ["sine", "triangle", "square", "sawtooth"];
export const NOISE = ["white", "pink", "brown"];
export const FILTERS = ["lowpass", "highpass", "bandpass", "notch"];
export const LFO_TO = ["gain", "freq", "detune"];

export function hashString(s) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h >>> 0;
}
export function mulberry32(a) {
  a >>>= 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** 층마다 따로 도는 노이즈 시드: 묶음 시드 + 소리 이름 + 층 번호 */
export const noiseSeed = (bankSeed, sound, layer) => ((Number(bankSeed) || 0) >>> 0) ^ hashString(`${sound}/${layer}`);

/** 시드 노이즈 n샘플. white: 고른 분포, pink: -3 dB/옥타브, brown: -6 dB/옥타브(낮게 웅웅) */
export function makeNoise(kind, n, seed) {
  const r = mulberry32(seed), d = new Float32Array(n);
  if (kind === "brown") {
    let last = 0;
    for (let i = 0; i < n; i++) { last = (last + 0.02 * (r() * 2 - 1)) / 1.02; d[i] = last * 3.5; }
  } else if (kind === "pink") {
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < n; i++) {
      const w = r() * 2 - 1;
      b0 = 0.99765 * b0 + w * 0.099046; b1 = 0.963 * b1 + w * 0.2965164; b2 = 0.57 * b2 + w * 1.0526913;
      d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.25;
    }
  } else for (let i = 0; i < n; i++) d[i] = r() * 2 - 1;
  return d;
}

/** 값(숫자 또는 점 목록)을 점 목록 [[시각, 값, 종류, 시정수]]로 */
export function points(v) {
  if (typeof v === "number") return [[0, v, "step", 0]];
  return v.map((p) => [p[0], p[1], p[2] || "step", p[3] || 0]);
}

// ---- 매개변수: 값 자리에 { base, plus: { 이름: 계수 }, min?, max? } 를 쓰면 base + Σ 계수 × 매개변수 값
export const isBinding = (v) => !!v && typeof v === "object" && !Array.isArray(v);
export function bind(v, params) {
  if (!isBinding(v)) return v;
  let x = v.base ?? 0;
  for (const k in v.plus || {}) x += v.plus[k] * (params[k] ?? 0);
  if (v.min !== undefined) x = Math.max(v.min, x);
  if (v.max !== undefined) x = Math.min(v.max, x);
  return x;
}
/** 소리가 선언한 매개변수의 값(준 값이 없으면 기본값, 범위 안으로) */
export function paramValues(sound, given = {}) {
  const out = {};
  for (const k in sound.params || {}) { const p = sound.params[k]; out[k] = Math.min(p.max, Math.max(p.min, given?.[k] ?? p.value)); }
  return out;
}
/** 루프 길이에 딱 맞는 주파수(1/길이 격자): 루프 끝과 처음의 위상이 이어집니다 */
export const loopHz = (f, seconds) => Math.max(1, Math.round(f * seconds)) / seconds;

/** 층의 빈 칸을 채우고 매개변수를 값으로 바꾼 사본. whole: 루프 소리에서 dur가 없는 층(루프 내내 이어짐) */
export function layerOf(l, params = {}, sound = null) {
  const whole = !!sound?.loop && l.dur === undefined;
  return {
    src: l.src, at: whole ? 0 : l.at ?? 0, dur: whole ? sound.seconds : l.dur, whole,
    freq: bind(l.freq ?? 440, params), detune: bind(l.detune ?? 0, params), gain: bind(l.gain ?? 1, params),
    filters: (l.filters ?? []).map((f) => ({ type: f.type, freq: bind(f.freq, params), q: bind(f.q ?? 1, params) })),
    pan: l.pan ?? 0,
    lfo: l.lfo ? { to: l.lfo.to, rate: bind(l.lfo.rate, params), depth: bind(l.lfo.depth, params) } : null,
  };
}
export const soundSeconds = (s) => s.seconds ?? (s.layers ? Math.max(...s.layers.map((l) => (l.at ?? 0) + l.dur)) : 0);
/** 파일 소리의 구운 파일 이름(확장자 없이): <소리>_1, <소리>_2 … */
export const fileNames = (name, sound) => (sound.files || []).map((_, k) => `${name}_${k + 1}`);

function automate(param, v, T, scale = 1) {
  const p = points(v);
  // 처음 값은 param.value에도 넣습니다. setValueAtTime(T)만 쓰면, 렌더 블록(128샘플) 가운데에서 시작하는 소리는
  // 첫 블록을 기본값(주파수 440 Hz 등)으로 계산하는 브라우저가 있습니다(Chrome에서 잼, 2026-12-10).
  param.value = p[0][1] * scale;
  param.setValueAtTime(p[0][1] * scale, T);
  for (let i = p[0][0] > 0 ? 0 : 1; i < p.length; i++) {
    const [t, val, kind, tc] = p[i];
    if (i === 0 || kind === "step") param.setValueAtTime(val * scale, T + t);
    else if (kind === "lin") param.linearRampToValueAtTime(val * scale, T + t);
    else if (kind === "exp") param.exponentialRampToValueAtTime(val * scale, T + t);
    else param.setTargetAtTime(val * scale, T + t, tc);
  }
}

/**
 * @param ctx AudioContext 또는 OfflineAudioContext
 * @param bank *.sfx.json 내용
 * @param o { base(파일 소리 주소 앞부분), ext(기본 ".ogg"), fetch, buffers({ 소리: [AudioBuffer] }: 이미 가진 것) }
 */
export function createSfx(ctx, bank, o = {}) {
  const noise = new Map();
  // 파일 소리: 받아서 풀어 둔 AudioBuffer, 번갈아 낼 차례, 흔들기 난수(묶음 시드 + 소리 이름으로 정해진 흐름)
  const buffers = { ...(o.buffers || {}) }, turn = {}, rng = {};
  const fetchFn = o.fetch || (typeof fetch === "function" ? fetch.bind(globalThis) : null);
  const failed = [];
  const loads = [];
  for (const [name, s] of Object.entries(bank.sounds)) {
    if (!s.files || buffers[name] || !fetchFn) continue;
    loads.push(Promise.all(fileNames(name, s).map((f) => fetchFn(`${o.base ?? ""}${f}${o.ext ?? ".ogg"}`)
      .then((r) => { if (!r.ok) throw new Error(`${f}: ${r.status}`); return r.arrayBuffer(); })
      .then((d) => ctx.decodeAudioData(d))))
      .then((list) => { buffers[name] = list; })
      .catch((e) => { failed.push(`${name}: ${e.message}`); }));
  }
  const ready = Promise.all(loads).then(() => ({ failed }));
  /** -1~1 난수 (소리마다 따로 도는 시드 흐름: 같은 순서로 부르면 같은 흔들림) */
  const wobble = (name) => (rng[name] ??= mulberry32(((Number(bank.seed) || 0) >>> 0) ^ hashString(`vary/${name}`)))() * 2 - 1;

  /** 파일 소리 한 번: 차례대로 번갈아, vary만큼 음높이(재생 속도)·크기를 흔듭니다 */
  function playFile(name, sound, T0, out, opt) {
    const list = buffers[name], k = (turn[name] ?? 0) % list.length;
    turn[name] = k + 1;
    const src = ctx.createBufferSource();
    src.buffer = list[k];
    const pitch = opt.vary === false ? 0 : (sound.vary?.pitch ?? 0) * wobble(name);
    const gainDb = opt.vary === false ? 0 : (sound.vary?.gain ?? 0) * wobble(name);
    src.playbackRate.value = 2 ** (pitch / 1200);
    out.gain.value *= 10 ** (gainDb / 20);
    src.connect(out);
    src.start(T0);
    return { sources: [src], file: k + 1, pitch, gainDb };
  }
  function noiseBuffer(name, i, kind, dur) {
    const key = `${name}/${i}`;
    if (!noise.has(key)) {
      const n = Math.max(1, Math.round(dur * SR));
      const b = ctx.createBuffer(1, n, SR);
      b.getChannelData(0).set(makeNoise(kind, n, noiseSeed(bank.seed, name, i)));
      noise.set(key, b);
    }
    return noise.get(key);
  }

  /**
   * 층 하나의 노드들을 만들어 T에 시작합니다.
   * @param live 켜 둔 소리(voice)의 이어지는 층이면 { raw, bound, hz }: 매개변수에 묶인 AudioParam을 bound에 모으고, 끝 시각 없이 돕니다
   * @returns 소스 노드들
   */
  function startLayer(name, i, l, T, out, live = null) {
    const srcs = [];
    const put = (param, v, raw, map = (x) => x) => {
      if (!live) { automate(param, v, T); return; }
      param.value = map(v);
      if (isBinding(raw)) live.bound.push([param, raw, map]);
    };
    let node, osc = null;
    if (OSC.includes(l.src)) {
      node = osc = ctx.createOscillator(); node.type = l.src;
      put(node.frequency, l.freq, live?.raw.freq, live?.hz); put(node.detune, l.detune, live?.raw.detune);
    } else {
      node = ctx.createBufferSource(); node.buffer = noiseBuffer(name, i, l.src, l.dur);
      if (live) node.loop = true;
    }
    srcs.push(node);
    let tail = node;
    l.filters.forEach((f, k) => {
      const b = ctx.createBiquadFilter(); b.type = f.type;
      put(b.frequency, f.freq, live?.raw.filters?.[k]?.freq); put(b.Q, f.q, live?.raw.filters?.[k]?.q);
      tail.connect(b); tail = b;
    });
    const g = ctx.createGain();
    put(g.gain, l.gain, live?.raw.gain);
    tail.connect(g); tail = g;
    if (l.lfo && (l.lfo.to === "gain" || osc)) {
      const lo = ctx.createOscillator(), depth = ctx.createGain();
      lo.type = "sine";
      put(lo.frequency, l.lfo.rate, live?.raw.lfo.rate, live?.hz); put(depth.gain, l.lfo.depth, live?.raw.lfo.depth);
      lo.connect(depth); depth.connect(l.lfo.to === "gain" ? g.gain : l.lfo.to === "freq" ? osc.frequency : osc.detune);
      srcs.push(lo);
    }
    if (l.pan) { const p = ctx.createStereoPanner(); p.pan.value = l.pan; tail.connect(p); tail = p; }
    tail.connect(out);
    for (const s of srcs) { s.start(T); if (!live) s.stop(T + l.dur); }
    return srcs;
  }

  /** 한 번짜리. @param o { to, delay(초), when(ctx 시각), gain, params, vary(false면 흔들지 않음) } @returns { stop(), file?(낸 파일 번호) } */
  function play(name, o = {}) {
    const sound = bank.sounds[name];
    if (!sound || (!sound.layers && !buffers[name]?.length)) return null;
    const T0 = o.when ?? ctx.currentTime + (o.delay ?? 0), params = paramValues(sound, o.params);
    const out = ctx.createGain();
    out.gain.value = (sound.gain ?? 1) * (o.gain ?? 1);
    out.connect(o.to || ctx.destination);
    const sources = [];
    let info = null;
    if (buffers[name]?.length) { info = playFile(name, sound, T0, out, o); sources.push(...info.sources); }
    else sound.layers.forEach((raw, i) => { const l = layerOf(raw, params, sound); sources.push(...startLayer(name, i, l, T0 + l.at, out)); });
    return { ...(info ? { file: info.file, pitch: info.pitch, gainDb: info.gainDb } : {}), stop() { for (const s of sources) { try { s.stop(); } catch { /* 이미 끝남 */ } } out.disconnect(); } };
  }

  /**
   * 이어지는 소리(loop: true)를 켜 둡니다. dur가 없는 층은 계속 돌고, dur가 있는 층은 루프 길이마다 다시 납니다.
   * @param o { to, when, gain, params, exact(구운 루프와 같은 주파수 격자를 씀), until(이 ctx 시각까지 미리 예약: OfflineAudioContext용) }
   * @returns { set(params, 시정수초 = 0.05), stop(줄어드는 초 = 0.05), params }
   */
  function voice(name, o = {}) {
    const sound = bank.sounds[name];
    if (!sound || !sound.layers) return null;
    const T0 = o.when ?? ctx.currentTime, sec = sound.seconds;
    let params = paramValues(sound, o.params);
    const out = ctx.createGain();
    out.gain.value = (sound.gain ?? 1) * (o.gain ?? 1);
    out.connect(o.to || ctx.destination);
    const bound = [], sources = [];
    const hz = o.exact ? (f) => loopHz(f, sec) : (f) => f;
    sound.layers.forEach((raw, i) => { if (raw.dur === undefined) sources.push(...startLayer(name, i, layerOf(raw, params, sound), T0, out, { raw, bound, hz })); });
    // 루프 안에서 한 번씩 나는 층: 조금 앞서 예약합니다
    const events = sound.layers.map((raw, i) => [raw, i]).filter(([raw]) => raw.dur !== undefined);
    let next = 0, timer = null;
    const schedule = (horizon) => {
      for (; T0 + next * sec < horizon; next++) for (const [raw, i] of events) { const l = layerOf(raw, params, sound); startLayer(name, i, l, T0 + next * sec + l.at, out); }
    };
    if (events.length) {
      if (o.until !== undefined) schedule(o.until);
      else { schedule(ctx.currentTime + 0.4); timer = setInterval(() => schedule(ctx.currentTime + 0.4), 100); }
    }
    return {
      get params() { return { ...params }; },
      set(p, tc = 0.05) {
        params = paramValues(sound, { ...params, ...p });
        for (const [param, raw, map] of bound) param.setTargetAtTime(map(bind(raw, params)), ctx.currentTime, tc);
      },
      stop(fade = 0.05) {
        if (timer) clearInterval(timer);
        const t = ctx.currentTime;
        out.gain.setTargetAtTime(0, t, fade / 4);
        for (const s of sources) { try { s.stop(t + fade * 2); } catch { /* 이미 끝남 */ } }
      },
    };
  }

  return { play, voice, ready, names: Object.keys(bank.sounds), seconds: (name) => (buffers[name]?.length ? Math.max(...buffers[name].map((b) => b.duration)) : soundSeconds(bank.sounds[name])) };
}
