# TuneSmith 작업 안내

브리프는 `PROMPT.md`, 구조와 곡 설계 형식은 `docs/DESIGN.md`, 진행 기록은 `docs/PROGRESS.md`에 있습니다.

## 실행
- 사운드폰트 받기(처음 한 번, 약 240MB): `node tools/get-banks.mjs` → `banks/` (저장소에 올리지 않음)
  - 인도 악기만: `node tools/get-banks.mjs --only india` (CC0 원본을 받아 `tools/build-india.mjs`로 묶음, `--rebuild`로 다시 묶기)
- 에디터: `npm start` → http://localhost:5191 (`PORT=5192 npm start`로 다른 포트). 미리보기 설정은 `.claude/launch.json`.
- MakerHub 플러그인 / 에이전트용 MCP: `node makerhub/server.ts` (stdio, 포트 없음). 설명 파일 `makerhub-plugin.json`.
  `makerhub/hub.ts`는 MakerHub 시작 틀 그대로라 고치지 않습니다.
  약속 검사: `node D:/Claude/MakerHub/scripts/check-plugin.mjs . --skip-paid-refusal`
- 받은 소리 묶음: `banks/packs/<id>/`(pack.json에 출처·라이선스). 부탁하기·MCP `sound_add`가 CC0·퍼블릭 도메인·CC BY만 받습니다. 지우기는 에디터 소리 단추.
- 내보내기 CLI: `node tools/make.mjs <곡.song.json> [출력폴더] [--stems] [--no-ogg]`
- 효과음 굽기 CLI: `node tools/sfx.mjs <레시피.sfx.json 또는 이름> [출력폴더] [--no-ogg] [--web] [--only=a,b] [--params=이름=값,...]` (`--web`은 Chrome·Edge에서 웹 합성과 비교, 예시 `street`·`street_loops`). 레시피는 `sfx/`·`examples/`, 형식은 DESIGN.md "합성 효과음"
- 사운드폰트 안 음색 목록 다시 읽기(사운드폰트를 바꿨을 때): `node tools/scan-banks.mjs` → `src/core/presets.js`
- 모든 음색이 소리 나는지: `node --max-old-space-size=12000 tools/check-sounds.mjs` (약 80초, 메모리 많이 씀)
- 자체 시험: `npm test` (이론·표기, 결정성, 루프 이음매, 검사기가 망가진 입력을 잡는지, MIDI, 분위기 초안·변주·징글, 합성 효과음)
- 분위기 초안·변주·징글 한꺼번에: `node tools/try-moods.mjs <출력폴더>`
- README용 소리·그림·숫자: `node tools/media.mjs` → `media/`
- 에디터 "✦ 부탁하기": `server/ask.mjs`가 로그인된 Claude Code를 곡 도구만 쓰게 실행합니다(MCP 환경 변수 `TUNESMITH_ASK_SONG`로 그 곡만 저장). 규칙 글(rules)을 고치면 서버를 다시 켭니다.
- 에디터 스크린샷(서버가 켜져 있어야 함): `node tools/shot.mjs <곡 이름> <out.png> [key|mix|ab]`
- 게임 폴더 연결 목록은 `games.json`(이 PC 전용, gitignore). 게임 곡은 `<게임>/tunesmith/<이름>.song.json`, 에디터 내보내기는 그 게임의 음악 폴더로.
- fal.ai 효과음: 에디터 위쪽 "효과음" 화면의 fal 키 단추로 키를 넣습니다(TuneSmith/.env의 FAL_KEY, 저장소에 올리지 않음). 8비트(무료)·fal(유료)로 후보 뽑기·다듬기·WAV/OGG 내려받기. MCP sfx_generate는 유료. 화면 시험은 TUNESMITH_FAKE_FAL=1과 TUNESMITH_ENV=<가짜 .env>.
- OGG는 ffmpeg를 씁니다. `FFMPEG` 환경 변수가 없으면 `D:/Cursor/SpriteGen/node_modules/ffmpeg-static/ffmpeg.exe`, 그다음 PATH를 봅니다.

## 규칙
- 문구는 쉬운 존댓말로 씁니다.
- README와 화면의 수치는 실제로 잰 것만 씁니다. 잰 날짜와 PC를 함께 적습니다.
- mock 소리를 쓰지 않습니다. 소리는 사운드폰트 샘플로만 냅니다. 효과음은 레시피 합성과 fal.ai로 만든 효과음 파일도 씁니다(출처 기록 필수: 모델·설명 글·requestId·날짜, 2026-12-11 사용자 허락).
- 기존 곡·게임 음악의 멜로디·화성 진행을 따라 쓰거나 샘플링하지 않습니다. 저작권이 있는 음원을 넣지 않습니다.
  (I–V–vi–IV 같은 흔한 화성 진행과 장르 관습은 괜찮습니다. 특정 곡의 멜로디를 옮기지 않습니다.)
- 사운드폰트: `banks: "safe"`는 MuseScore_General(MIT)만, `"all"`은 GeneralUser GS도 씁니다. 사용자가 곡마다 고릅니다(2026-12-08 결정).
- 회사 이름, 지원 사실, 참고한 다른 사람 프로젝트 이름·URL은 공개 파일에 넣지 않습니다.
- 커밋과 push는 사용자가 diff를 본 뒤 하자고 할 때만 합니다.
  커밋 끝: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`
- MakerHub와 포트폴리오 사이트 파일은 고치지 않습니다. 바꿀 것이 생기면 그 세션에 부탁합니다.

## 코드 규칙
- `src/core/`, `src/check/`, `src/render/`는 파일 입출력 없는 순수 JS입니다. `Math.random()`과 `Date.now()`를 쓰지 않습니다(난수는 `src/core/rng.js`의 시드 흐름).
- `src/node/`는 Node 전용(사운드폰트 읽기, 파일 쓰기, ffmpeg).
- `src/sfx/`는 합성 효과음(순수 JS)입니다. 곡 쪽(`src/core`, `src/render`)에서 가져다 쓰지 않습니다(`npm test`가 확인). `src/sfx/player.js`는 게임에 그대로 들어가는 웹 모듈이라 import를 넣지 않고, 굽는 쪽(`synth.js`)과 같은 소리가 나는지 `node tools/sfx.mjs street --web`과 `street_loops --web`으로 봅니다.
- 효과음 레시피 형식을 바꾸면 `src/sfx/player.js`의 `SFX_FORMAT`을 올리고 DESIGN.md를 고칩니다.
- 에디터(`src/editor/`)를 고치면 서버를 다시 켤 필요는 없지만, `src/core`·`src/check`·`server/`를 고치면 다시 켭니다(연주 워커가 예전 코드를 씀).
- 곡 설계 형식을 바꾸면 `src/core/schema.js`의 `FORMAT_VERSION`을 올리고 DESIGN.md를 고칩니다.
- 렌더 결과(WAV 해시)가 바뀌는 수정을 하면 README의 해시·숫자를 다시 잽니다(`node tools/media.mjs`).
- 루프 렌더 방식(두 바퀴 + 세 번째 바퀴 앞 0.1초 섞기, 바퀴 경계에서 블록 끊기)을 바꾸면 `npm test`의 "루프 이음매" 시험이 통과하는지 봅니다.

## 에이전트로 곡을 만들 때
1. `instrument_list`로 악기·역할·스타일을 봅니다.
2. 처음이면 `song_sketch {mood, seed, save}`로 초안을 받습니다(조성·템포·화성·편성). 분위기를 사람에게 먼저 묻고, 짐작해서 채우지 않습니다.
3. 멜로디를 직접 씁니다. `song_save`가 돌려주는 `generatedMelody`(생성기 멜로디)를 출발점으로 고쳐도 됩니다.
   - 강박(1·3박)에는 화음 구성음을 두고, 악구는 4마디로, 같은 리듬을 되풀이하다 4마디째에 마칩니다.
   - 반주·드럼도 구간마다 직접 쓸 수 있습니다: `notes[구간]`에 음표 목록 `[[박, 길이, 음(MIDI 번호), 세기], ...]`. 연주 결과의 `parts`가 같은 형식입니다.
   - `song_save`의 악보 검사(마디·음역·조성·충돌)가 통과할 때까지 고칩니다.
4. `song_make`로 연주·내보내기를 하고 `overview.png`(피아노롤·파형·스펙트로그램)를 직접 봅니다. 숫자만 보고 끝내지 않습니다.
5. 사람에게 에디터(http://localhost:5191/?song=<이름>)에서 들어 보라고 하고, 들은 의견으로 고칩니다. 소리가 좋은지는 사람이 판정합니다.
6. 상황별 변주와 징글은 `song_variant`로 만들고 같은 방법으로 검사합니다.
