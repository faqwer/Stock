# 스펙: Z-3·Z-4·Z-5 — 시딩 백필 규약의 잔여 4건 · 테스트 강도 2건 · 계획 스키마 문서

> **상태: 종결 (2026-09-09 · `b615bb0` · 2세션 · 매매 판정 0줄) · `test-gate` 432건 = 기준선 429 + `G-Z4`·`G-Z5`·`G-Z6`**
> **리뷰 3회를 거쳤다** — 1세션 차단 0 · 2세션 차단 **4건**(지표 귀속 `guess:` · `trade-strategist` 소유권 서술 `bug:` · `G-Z6` 합격 기준 미충족 `bug:` · **조기 아카이브 이관**) · 재리뷰 차단 **1건**(LW `requiredIndicators` 는 2개가 아니라 9개). **전부 반영 후 커밋했고 그 뒤에 이관했다** — 워크플로우 D 5번의 "작업이 끝나면" 은 구현·리뷰 통과·커밋까지다. 잔여 권고는 백로그 `Z-7`.
> 담당 배정·세션 분할은 §7. 결과 요약은 [`STATUS.md`](../STATUS.md) 최근 작업 이력.
> **남긴 것 둘:** W3 → `Z-1` 이관(§3.2) · `G-N34` 재판정 조건(렌더러 테스트 러너 도입 시 · §3.6).
> ⚠️ **본문 정정 2건이 반영돼 있다** — §4.2 규칙 2 의 동적 import 근거 · §8.2 역주입 칸의 `G-Z2` 오기.

## 0. 범위

**범위(이 스펙이 닫는 것)**

| 항목 | 원문 |
|---|---|
| Z-3 W2 | `multiShapeDefaults` 의 배열 승계가 `loadSettings` 의 fail-closed 와 갈린다 |
| Z-3 W3 | 배열만 있고 단수 키가 없는 파일에 단수 키를 출하 기본으로 채운다 (표시 축) |
| Z-3 W4 | `ensureFile` 의 `catch` 가 권한·EISDIR 오류를 "파싱 실패" 로 삼킨다 |
| Z-3 W5 | `seed-strategies.mjs` **CLI 진입점**에 pid 가드 부재 |
| Z-4 ⓐ | `G-N28` 이 falsy 유효값 보존을 직접 잠그지 않는다 |
| Z-4 ⓑ | `G-N34` 가 소스 grep 이라 네 번째 배열 순회 지점을 못 잡는다 |
| Z-5 | `ARCHITECTURE.md` §4.2 에 `capitalPlan`·`warnings`·`capitalBucket`·`strategyKey`·`indicators` 블록이 없다 |

**비범위 (건드리지 마라)**

- **`Z-1`** (웹이 옛 단수 키를 "현재 전략" 으로 표시) — W3 와 **같은 표시 축**이고, 이 스펙은 W3 를 Z-1 로 넘긴다(§3.2). 미러 push 확장·DB 갱신·프런트 소비 지점 세 곳을 함께 여는 작업은 여기서 하지 않는다.
- **`Z-6`** (착수 조건 = 장전 브리핑 트랙 재개) · **`Y-2`**(월중 배율 축소 매도) · **`Y-6`**(`forcedRebalance` 팩터 대조).
- **매매 판정 로직 0줄.** 이 스펙은 진입·손절·익절·수량·주문 경로를 한 줄도 바꾸지 않는다.
- **`frontend/`·`gui/renderer` 0줄.** 화면 변경 없음 → `dashboard-designer` 미배정.

## 1. 목적

④ 최종 재리뷰가 남긴 미판정 6건과 ⑤ 가 얹은 문서 부채 1건을, **동작을 바꾸는 것이 아니라 판정을 계약으로 못박아** 닫는다.

---

## 2. 전제 갱신 — 등록 문면 중 죽은 것 (⑤ `S6` 이후)

Z-3 등록일은 2026-09-04 이고 ⑤ `S6`(2026-09-08 · `ca338ca`)이 그 뒤에 왔다. **W2·W3 원문의 "시딩이 `default-*` 로 채운다" 는 문면은 죽었다.**

- `seed-strategies.mjs::DEFAULT_STRATEGY_KEYS`(191행)는 이제 ⑤ §10.2 기본 배열이다 — `uptrend: ['turtle-20d-breakout','volatility-breakout-lw','golden-cross-align']` · `sideways: ['rsi2-pullback','bollinger-lower-reversion']` · `correction: ['rsi2-pullback']`. `DEFAULT_STRATEGY_KEY`(202행)는 **각 배열의 첫 원소**다.
- 살아 있는 축은 하나다: **"채우는 행위 자체가 §4.2 가 fail-closed 로 적어 둔 자리인가."** 아래 §3.1 이 그것을 판정한다.

**현재 코드 구조 (실측 · 재확인 불필요)**

| 지점 | 동작 |
|---|---|
| `ensureFile` ⓐ (403~411행) | `readJSON` throw → 경고 1줄 + `value:null` 반환 (fail-closed 를 로더에 위임 · 파일을 덮지 않는다) |
| `ensureFile` ⓑ (413~422행) | `data === null`(파일 부재 = 신규 설치) → `defaultsFor({})` 로 통째 시딩 |
| `ensureFile` ⓒ (424~446행) | 파일 존재 → `fillMissing`(**물리적으로 없는 키만**) → 이행 규칙 10·11·12 → 변경이 있을 때만 **1회** 재기록 |
| `fillMissing`(264행) | `target[k] !== undefined` 인 키는 값이 무엇이든 건드리지 않는다 |
| `multiShapeDefaults`(235행) | 옛 단수 키가 비어 있지 않은 문자열이면 `[legacy]` 승계 · 아니면 ⑤ 기본 배열 |
| `pruneInvalidStrategyKeys`(304행 · 규칙 10) | **제거만.** 빈 배열이 되어도 채우지 않는다 |
| `writeMapping`(`gui/main/strategyFile.ts:386`) | 기존 settings 에 **병합**한다 — 단수 키·`core_pct` 는 보존된다 |
| `validateMapping`(`strategyFile.ts:292`) | **빈 배열을 거부한다** — GUI 는 `[]` 를 만들 수 없다 |

---

## 3. 판정

### 3.1 W2 — 배열 승계 규칙의 분기 → **② 고치지 않는다 · 구분선을 계약으로 못박는다**

**판정: 부재(`undefined`)는 백필한다. 빈 배열(`[]`)은 절대 채우지 않는다.** 지금 동작이 그렇고, 이 스펙은 코드를 바꾸지 않고 그 구분선을 게이트(`G-Z4`)와 주석으로 고정한다.

구분선이 방어 가능한 근거 5:

1. **정보량이 다르다.** `[]` 는 *"이 국면에서 돌릴 전략이 하나도 없다"* 는 **기록된 상태**다. `undefined` 는 상태가 아니라 필드의 부재이고, 그 파일은 아직 ④ shape 에 도달하지 않았다.
2. **출처가 다르다.** `[]` 를 만드는 주체는 **규칙 10**(사용자가 고른 것을 *우리가* 지웠다)과 손편집뿐이다 — **GUI 는 만들 수 없다**(`validateMapping` 이 빈 배열을 거부한다 · `strategyFile.ts:292`). 즉 `[]` 는 언제나 "선택이 있었거나 명시적으로 비웠다" 를 뜻한다. `undefined` 는 **선택이 기록된 적이 없다.**
3. **되돌릴 수 있는가가 다르다.** 부재를 채운 값은 파일에 물질화되고(원자적 쓰기 + 로그 1줄) GUI 전략 탭에 그대로 보여 사용자가 고칠 수 있다. 반대로 `[]` 를 채우면 **사용자가 명시적으로 비운 상태가 소리 없이 되살아난다** — 그것이 2026-09-04 사용자 판정이 금지한 바로 그 동작이다.
4. **채우는 값이 신규 설치와 같다.** ⑤ §10.2 기본 배열은 마이그레이션 `0018` 2절과 `G-D43` 이 잠근, 신규 설치가 첫날 돌리는 값이다. *"사용자가 고르지 않은 전략"* 이라는 서술은 신규 설치 전체에 똑같이 걸리고, 그것은 이미 수용된 기준선이다.
5. **fail-closed 층을 우회하지 않는다.** 백필은 shape 만 만든다. 그 배열이 가리키는 키가 로컬 맵에 없으면 규칙 10 이 지우고 → `resolveActiveStrategies` 가 warning → 카톡 1건 + 신규 진입 정지로 접힌다(`G-D44`).

**W2 원문("§4.2 가 그 경로를 명시적으로 fail-closed 로 적어 둔 자리다")에 대한 답:** `loadSettings` 의 fail-closed 는 **읽는 자리**의 규칙이고 지금도 그대로다(`engine/state.mjs:136`). 시딩이 바꾼 것은 *"부재"* 하나이며, 그것은 ④ 가 새 필드를 도입하면서 **모든 기존 설치가 통과해야 하는 이행 상태**다. 여기서 fail-closed 를 택하면 스키마를 얹은 날 아침에 전 사용자의 매매가 멈춘다 — `Z-2` 와 같은 실패 유형이고, 그때 판정은 **"시딩으로 물질화한다"** 였다.

**고치는 방향을 택하지 않는 추가 이유:** "부재도 fail-closed" 를 구현하려면 신규 설치 경로(`SETTINGS = {...multiShapeDefaults({})}`)와 기존 파일 경로를 가르는 분기를 새로 만들어야 하는데, 두 경로는 **같은 함수를 공유하도록 설계된 것**이고 `G-D43`·`G-N33`·`0018` 이 그 동일성을 잠그고 있다. 얻는 것은 손편집 파일 하나에서의 매매 정지이고 잃는 것은 세 계약이다.

### 3.2 W3 — 단수 키를 출하 기본으로 채운다 → **③ `Z-1` 로 넘긴다 (코드 변경 없음)**

- 도달 경로는 둘이다: 손편집 · `writeMapping` 이 `readSettings` 가 null 인 상태에서 저장(`{...undefined, ...mapping}`).
- **소유자가 이미 둘 있고 둘 다 "배열 첫 원소로 치환/동기화 금지" 를 명문화했다** — `fixRetiredSingularKeys` 규칙 12 docblock(370행) · `settingsRow` 미러 가드(`engine/mirror/map.mjs:328`). W3 의 대안("그 파일 자신의 배열 첫 원소에서 파생")을 시딩에 넣으면 **같은 값에 대한 세 번째 소유자**가 생긴다. `⛔` 두 개를 스펙 하나로 뒤집는 것은 이 항목의 크기에 맞지 않는다.
- 실제 증상은 **`Z-1` 자체**다: 웹은 구조적으로 배열을 볼 수 없고 단수 키 하나만 읽는다(`frontend/src/lib/operatingRules.ts::MAPPING_COLUMN`). 배열이 2~3전략이면 단수 키가 무엇이든 표시는 이미 틀리다. W3 를 고쳐도 오독은 남는다.
- **매매 무관:** `loadSettings` 는 배열이 있으면 단수 키를 읽지 않는다(`state.mjs:134`).
- 조치: 백로그 `Z-1` 에 *"부재 시 출하 기본으로 채워지는 경로도 함께 닫는다"* 한 줄을 더하고 Z-3 에서는 닫는다. **현재 동작은 `G-Z4` ⓒ 가 계약으로 잠근다** — 누가 몰래 배열 파생으로 바꾸면 빨개진다.

### 3.3 W4 — `catch` 가 원인을 가린다 → **① 고친다 (로그 문구 1줄 · 분기·반환값 불변)**

- 실측: `readJSON` 은 부재·빈 파일에 `null` 을 내고 그 외에는 던진다. 던지는 원인은 **파싱만이 아니다** — 권한(EACCES)·디렉터리(EISDIR)·I/O 오류가 같은 `catch` 로 들어온다. 현재 문구는 `⚠️ <path> 파싱 실패 — 시딩·보강을 건너뛴다 (<message>)` 다.
- `e.message` 에 OS 오류 코드가 이미 실려 있으므로 **원인이 완전히 가려지진 않는다.** 가려지는 것은 **라벨**이고, 그 라벨이 사용자를 JSON 본문 쪽으로 잘못 보낸다. 이 줄은 **데몬 부팅 경로의 진단 1줄**이고 그 뒤는 fail-closed 다 — 사람이 어디를 볼지 결정하는 유일한 문장이다.
- 비용이 1줄이고 동작이 0 이므로 고친다. **분기·반환값(`value:null`)·파일 보존은 한 글자도 바꾸지 않는다.**

### 3.4 W5 — CLI 진입점 pid 가드 → **① 고친다 (CLI 블록에만 · 읽기 전용 판독)**

- 잔여는 CLI 하나다. `build-plan`·`core-monthly` 는 `acquireBuildPlanLock` 안쪽에서 `ensureLocalSeed` 를 부른다(`Z-2` 종결분).
- 파일 쓰기는 원자적(tmp→rename)이라 **찢어진 파일은 안 생긴다.** 남는 위험은 **lost update** 다: CLI 가 읽고-고치고-쓰는 사이에 GUI(`writeMapping`)나 데몬 부팅이 쓰면 그 편집이 조용히 사라진다. **조용한 소실**은 이 프로젝트가 반복해서 문제 삼은 유형이고, CLI 는 사람이 손으로 치는 명령이라 **거부 메시지가 즉시 사람에게 도달한다**(시끄러운 실패).
- 건강한 설치에서 CLI 는 아무것도 쓰지 않는다(`G-N31`). 그래서 가드가 막는 실행은 대부분 **불필요한 실행**이고, 진짜로 치유가 필요하면 데몬 재기동이 같은 일을 한다.
- ⚠️ **가드는 `ensureLocalSeed` 안에 넣지 마라.** 그 함수는 이미 락을 쥔 `build-plan`·`core-monthly` 가 부른다 — 안쪽에 넣으면 **자기 락에 자기가 막혀 08:30 계획이 통째로 죽는다.** CLI 블록(516행) 안에서만 판정한다.
- ⚠️ **pid 판독의 소유자는 `engine/daemonPid.mjs` 하나다 — 사본 금지.** stale 자동 무시 규칙도 그 모듈이 소유한다.
- **락을 획득하지는 않는다**(읽기 전용 판정). 획득하면 릴리스 경로·역방향(데몬이 CLI 를 보고 미루는 경로)까지 생겨 표면이 넓어진다. TOCTOU(판정 직후 데몬 기동)는 남지만, 그 경우의 결과는 **수렴하는 동일 내용의 재기록**이라 손실이 없다.

### 3.5 Z-4 ⓐ — `G-N28` 에 falsy 유효값 → **① 고친다 (테스트만)**

- 현재 `G-N28` 픽스처는 전부 truthy 라 보존 판정식을 `!target[k]` 로 뒤집어도 통과한다. 실제로 그 변형을 잡는 것은 `G-N31`(`SEED_SETTINGS.core_pct: 0`)이고 — **계약은 잠기지만 우연에 기댄다.**
- ⚠️ 백로그 문면은 *"`uptrend_max_positions: 0` 한 줄"* 이지만 그 키는 이미 `2`(완화 축)로 쓰이고 있다. **다른 키에 falsy 를 준다** — §4.3 참조.

### 3.6 Z-4 ⓑ — `G-N34` 의 grep 한계 → **② 고치지 않는다 · 근거를 남기고 항목을 닫는다**

- 렌더러 테스트 러너가 없어 대안 비용이 큰 것은 **리뷰어 본인이 인정한 사실**이다.
- 부정 grep(*"`keysOf` 를 안 거친 배열 접근이 없다"*)을 더하는 것은 **대리 지표를 하나 더 재는 것**이라 ⑤ 게이트 규약(*"성질을 재라 — 대리 지표를 재지 마라"*)에 역행한다. 주석·타입 정의에서 오탐도 난다.
- 현재의 방어는 **스펙 ④ §4B.2 의 헬퍼 이름·경유 지점 계약 표**이고 그것으로 둔다.
- **재판정 조건:** 렌더러 테스트 러너가 도입되면 그때 실측 테스트로 대체한다. 이 한 줄만 백로그에 조건부로 남기고 Z-4 는 닫는다.

### 3.7 Z-5 — §4.2 계획 스키마 블록 → **① 고친다 (문서 + 드리프트 게이트)**

- 실측 확인: `docs/ARCHITECTURE.md` 전문에 `capitalPlan`·`capitalBucket`·`strategyKey`·`warnings`·`indicators` 가 **단 한 번도 나오지 않는다.**
- ② 가 남긴 누락 위에 ④·⑤ 가 필드를 더 얹었다. **같은 드리프트가 세 스펙 연속으로 났으므로 문서만 고치고 끝내지 않는다** — `G-Z6` 이 코드↔문서 동기화를 잰다.
- ⚠️ **`plan.candidates[].indicators` 를 닫힌 필드 목록으로 적지 마라.** `build-plan.mjs:1285` 가 `c.indicators` 를 **통째로** 싣고 `apply-plan` 은 이 블록을 **검증하지 않는다**(표시·감사용 · `G-D12`). 4필드로 적으면 문서가 거짓이 된다.

---

## 4. 규칙 (개발자가 그대로 코드로 옮긴다)

### 4.1 W4 — 로그 라벨 (`scripts/seed-strategies.mjs:408`)

1. 문구의 `파싱 실패` 를 **`읽기 실패`** 로 바꾸고, 원인이 파싱만이 아님을 드러낸다. 예: `⚠️ <path> 읽기 실패 — 시딩·보강을 건너뛴다 (<e.message>) · 파싱·권한·경로 중 하나 · 로더가 fail-closed 한다`.
2. **`e.message` 를 계속 그대로 싣는다** — OS 오류 코드가 거기 있다. 가공·요약 금지.
3. `catch` 블록의 반환값(`{ wrote:0, kept:1, filled:[], removed:[], value:null }`)·파일 보존·호출 순서를 바꾸지 않는다.
4. 착수 시 `파싱 실패` 문자열을 단언하는 테스트가 없는지 **리포 전역 grep 으로 재확인한다**(2026-09-09 실측: `seed-strategies.mjs` 자신 외 없음 · CLAUDE.md *"본문을 고치면 그 조항을 검증하는 테스트를 함께 본다"*).

### 4.2 W5 — CLI pid 가드 (`scripts/seed-strategies.mjs:516` 블록 안)

1. CLI 진입 조건(`process.argv[1] === fileURLToPath(import.meta.url)`)이 참일 때**만** 판정한다.
2. `engine/daemonPid.mjs` 에서 **`runningDaemonPid()` 와 `runningBuildPlanPid()` 를 읽는다.** 판독 로직을 이 파일에 복제하지 않는다. **CLI 블록 안에서 동적 `import()`** 로 가져온다.
   - ⚠️ **근거 정정 (2026-09-09 · 2세션).** 초안의 *"모듈 최상위 부작용을 늘리지 않으려고"* 는 **사실이 아니다** — `daemonPid.mjs` 는 최상위 부작용이 0 이고 `paths.mjs` 는 이미 정적 import 중이다. 실제 근거는 둘이다: ⓐ **`G-D65` ⓔ**(*"import 만으로 파일을 쓰지 않는다"*) — 가드가 정적 경로에 있으면 이 파일을 라이브러리로 import 하는 쪽까지 판독에 끌려든다. ⓑ **TLA(top-level await) 전파를 CLI 경로에 가둔다** — 최상위에서 `await import` 하면 이 모듈을 import 하는 모든 소비자가 비동기 모듈이 된다.
3. 둘 중 하나라도 0 이 아니면 **아무것도 쓰지 않고** stderr 에 사유 1줄을 내고 **종료 코드 1**. ⚠️ 구현은 `process.exit(1)` 이 아니라 **`process.exitCode = 1` + `else`** 다(1세션 리뷰 권고 — Windows 는 TTY stderr 가 비동기라 메시지가 잘린다). 문구는 ⓐ 어느 프로세스인지와 pid ⓑ *"데몬 부팅·계획 편성 경로가 이미 같은 시딩을 돌린다"* ⓒ 복귀 경로(*"필요하면 GUI 에서 STOP 후 다시 실행"*)를 포함한다.
4. 둘 다 0 이면 기존 동작 그대로(`ensureLocalSeed` 1회 + 요약 출력).
5. ⛔ `ensureLocalSeed` 본문·`ensureFile`·`fillMissing` 에 가드를 넣지 마라 (§3.4 재진입).
6. ⛔ 락을 **획득하지** 마라 — 읽기 전용 판정이다. pid 파일을 새로 만들지 않는다.
7. ⛔ stale 판정을 자체 구현하지 마라 — `daemonPid.mjs` 가 이미 pid 생존·나이 상한을 본다.

### 4.3 Z-4 ⓐ — `G-N28` 픽스처 보강 (`scripts/test-gate.mjs:5942`)

1. 픽스처에 **`correction_max_positions: 0`** 을 더한다. 기존 `uptrend_max_positions: 2`·`sideways_exposure_pct: 30`·`core_pct: 40`·`satellite_pct: 60` 은 **그대로 둔다**.
2. 단언 2줄을 더한다: `assert.equal(s.correction_max_positions, 0, ...)` · `assert.ok(!r.filled.includes('correction_max_positions'), ...)`.
3. 값 선택 근거를 주석 1줄로 남긴다 — **`0` 은 유효값이면서 falsy 다**(`loadSettings::intOrKeep` 의 허용 범위가 `0~100` · `engine/state.mjs:152`). `0` = 그 국면 진입 금지이므로 기본값 `2` 로 "고치면" **위험 축에서 완화**다.
4. `G-N31` 픽스처의 `core_pct: 0` 에 *"약화 금지 — falsy 보존의 이중 방어"* 주석을 단다. **값·픽스처를 바꾸지 않는다.**

### 4.4 Z-5 — `ARCHITECTURE.md` §4.2 확장

기존 JSON 예시와 서술을 유지하고 아래를 더한다. **값은 반드시 코드에서 확인하고 적는다 — 기억으로 쓰지 마라.**

| 블록 | 필수 | 소유자(SSOT) | 문서에 반드시 적을 것 |
|---|---|---|---|
| `capitalPlan` | **필수** | `apply-plan.mjs::validateCapitalPlan` | 13필드: `baseEquityKRW`(>0) · `corePct`·`satellitePct`(0~100 정수 · 합 ≤ 100) · `unsetFallback`(boolean) · `coreCycleSkipped`(boolean) · `coreBudgetKRW`·`satelliteBudgetKRW`·`coreExposureCapKRW`·`regimeSatelliteCapKRW`·`coreNewEntryCapKRW`(0 이상) · `regimeMultiplier`(0~1) · `regimeMaxPositions`(0~100 정수) · `regimeExposurePct`(0~100 정수). 선택 `forcedRebalance`(**이 행만 `validateMonthlyTrigger` 소유** · `apply-plan.mjs:527~542` · boolean · `CORE_FORCED_REBALANCE` 경고와 **양방향 정합** · `Y-6` 미해소 사실을 한 줄로 남긴다) |
| `warnings` | **필수 배열 (없으면 `[]`)** | 같은 파일 `validateWarnings`·`VALID_WARNING_CODES` | 원소 shape `{code, severity, message, at, tickers?}` · `severity` 는 `block|warn|info` · `at` 은 **ISO 8601 UTC** · `tickers` 는 `CORE_CYCLE_SKIPPED`·`CORE_QUOTE_STALE` 에서 **조건부 필수** · **code 는 화이트리스트이고 새 code 는 스펙 개정 대상**이며 목록의 소유자가 `apply-plan` 임을 명시 |
| `candidates[].capitalBucket` | **필수** | 같은 파일 후보 루프 | `core|satellite` · 빈 `takeProfit` 은 **`core` 만 허용**(③ §4.5) · 같은 티커가 두 몫에 걸치면 계획 거부 |
| `candidates[].strategyKey` | **필수** | 같은 파일 §8.2 | 비어 있지 않은 문자열 + `state/strategies.json` **FK** · 누락·미존재는 **계획 전체 exit 1**(새틀라이트까지 함께 사라진다) |
| `candidates[].indicators` | **선택 · 미검증** | `build-plan.mjs:1285` | 선발 지표 스냅샷을 **통째로** 싣는다(닫힌 목록이 아니다) · `apply-plan` 은 검증하지 않는다(`G-D12`) · 소비자 둘: 전략 배정 `matchesCandidate` · **장중 트리거 `resolveIntradayTrigger`** 가 `prevHigh`·`prevLow` 를 읽어 **장중 KIS 조회 0건**으로 LW 목표가를 재계산(`engine/intradayTrigger.mjs:53~55`) · ⑤ §9.4.1 4필드(`prevVolume`·`volAvg20`·`sma5Prev`·`sma20Prev`)는 배정 조건이 읽는다 |

추가로 §4.2 말미에 한 줄: **이 계약은 세 곳이 함께 갖는다** — 코드(`apply-plan.mjs`) · `.claude/agents/trade-strategist.md` 프롬프트 · 이 문서. 한 곳만 고치면 LLM 경로의 계획이 통째로 거부된다.

---

## 5. 불변식 (이 스펙이 지키는 것)

1. **빈 배열은 채우지 않는다.** 어떤 경로도 `<regime>_strategy_keys: []` 를 기본값으로 메우지 않는다 (2026-09-04 사용자 판정 · `G-D45b`).
2. **부재는 백필한다.** 물리적으로 없는 키만 채우고, 있는 키는 값이 무엇이든(0·`[]`·손상값 포함) 건드리지 않는다.
3. **손상 파일은 덮지 않는다.** 읽기 실패는 경고 1줄 + `value:null` 이고 파일은 원문 그대로 남는다.
4. **단수 키의 값을 배열에서 파생하지 않는다.** 소유자는 규칙 12 와 미러 가드 둘뿐이고 시딩은 출하 기본만 심는다.
5. **pid 판독의 소유자는 `engine/daemonPid.mjs` 하나.** 사본·자체 stale 판정 금지.
6. **시딩 가드는 CLI 블록 밖으로 나가지 않는다.** `ensureLocalSeed` 는 락 안쪽에서 호출되는 함수다.
7. 매매 판정·주문·손절 경로 0줄.

---

## 6. 토큰 영향

**LLM 호출 증감: +0회/일.** 전부 결정론적 코드·테스트·문서다. 장중 호출 0 유지. 개발 세션 비용은 §7.2 분할로 억제한다.

---

## 7. 배정

### 7.1 배정표

| 작업 | 담당 | 산출물 |
|---|---|---|
| W4 로그 라벨 · W5 CLI pid 가드 | `trading-engineer` | `scripts/seed-strategies.mjs` (2지점 · 예상 +10줄 이내) |
| §3.1·§3.2 판정 주석 고정 | `trading-engineer` | `multiShapeDefaults`·`fillMissing` docblock 에 **부재 vs 빈 배열 구분선** 3~5줄 (주석만) |
| 게이트 `G-Z4`·`G-Z5` 신설 · `G-N28` 보강 · `G-N31` 주석 | `trading-engineer` | `scripts/test-gate.mjs` |
| 1세션 구현 리뷰 | `code-reviewer` | 차단 0 확인 |
| Z-5 §4.2 블록 집필 | `trading-engineer` (문서 · 코드에서 값 확인 필요) | `docs/ARCHITECTURE.md` |
| 게이트 `G-Z6` 신설 | `trading-engineer` | `scripts/test-gate.mjs` |
| 2세션 리뷰 (사실 대조 중심) | `code-reviewer` | 문서 표 ↔ 코드 대조 |
| 백로그·STATUS 갱신 · 아카이브 이관 | `trading-engineer` (문서) | `docs/WORK-NEXT-backlog.md`·`docs/STATUS.md`·`docs/archive/` |
| 커밋·푸시 | `git-release-manager` | 사용자 요청 시에만 |
| — | ~~`dashboard-designer`~~ | **미배정** — 화면 변경 0 |

### 7.2 세션 분할 — **2세션. 한 세션에 넣지 마라.**

| 세션 | 내용 | 근거 |
|---|---|---|
| **1세션 (코드)** | W4 · W5 · 판정 주석 · `G-Z4`·`G-Z5` · `G-N28`·`G-N31` → 리뷰 → (요청 시) 커밋 | 컨텍스트가 `seed-strategies.mjs`·`daemonPid.mjs`·`test-gate.mjs` 하네스로 닫힌다 |
| **2세션 (문서)** | Z-5 §4.2 집필 · `G-Z6` · 백로그·STATUS·아카이브 → 리뷰 → 커밋 | §4.4 표를 채우려면 `apply-plan.mjs`(검증기 전체)·`build-plan.mjs`·`intradayTrigger.mjs` 를 읽어야 한다. 1세션에 합치면 컨텍스트가 두 배가 되고, `test-gate.mjs` Edit 이 한 세션에 4회를 넘긴다(제1원칙 개발 세션 예산: *"같은 파일 5회 넘게 Edit 하면 멈춘다"*) |

---

## 8. 게이트 (`scripts/test-gate.mjs`)

### 8.0 게이트 규약 (전건 공통)

- **소스 grep 과 값 단언을 함께 둔다** — 값 단언은 순수 함수만 보고 호출부 배선을 못 잡고, grep 은 최상위 부작용을 놓친다.
- **역주입으로 실제로 잡히는지 확인한다.** 각 게이트의 "역주입" 칸대로 코드를 일부러 되돌려 **빨개지는 것을 눈으로 본 뒤** 원복한다. 초록인 채로 결함이 산 전례가 있다(`G-D62`).
- 기존 하네스 `runSeed(files)`(5868행)를 쓴다 — 임시 `STOCK_ROOT` 에서 자식 프로세스로 돈다. ⛔ in-process 호출 금지(실제 `state/` 를 건드린다).
- `check(...)` 가 async 면 **`await check(...)`** 로 부른다.

### 8.1 `G-Z4 ★★ 시딩의 3분기 구분선 — 부재는 물질화 · 빈 배열은 유지 · 읽기 실패는 무접촉`

본문 대조: §3.1 판정 · §4.1 · 불변식 1·2·3·4.

| 레그 | 픽스처 | 성공조건 |
|---|---|---|
| ⓐ 부재 | `settings.json = { settings: { id:1, core_pct:40, satellite_pct:60 } }` (단수·복수 키 **둘 다 없음**) + 정상 `strategies.json` | 세 국면 `<p>_strategy_keys` 가 `SEED_SETTINGS[`<p>_strategy_keys`]` 와 `deepEqual` · `r.filled` 가 그 3키를 포함 · `core_pct === 40`(보존) · `r.logs` 에 보강 1줄 |
| ⓑ 빈 배열 | 위 픽스처에 `uptrend_strategy_keys: []` 추가 | `s.uptrend_strategy_keys` 가 `deepEqual []` · `r.filled` 에 그 키가 **없다** · 나머지 두 국면은 ⓐ 와 동일하게 채워진다(빈 배열 하나가 다른 국면의 백필을 막지 않는다) |
| ⓒ 단수 키 유래 (W3 판정 고정) | 세 배열이 **사용자 선택**(예: `uptrend_strategy_keys: ['golden-cross-align']`)이고 단수 키는 **없음** | `s.uptrend_strategy_key === SEED_SETTINGS.uptrend_strategy_key`(출하 기본) · 배열은 손대지 않는다. 주석에 *"배열 첫 원소로 파생하지 않는다 — 소유자는 규칙 12 와 미러 가드 · 표시 축의 잔여는 `Z-1`"* 를 남긴다 |
| ⓓ 읽기 실패 (W4) | `state/settings.json` 을 **디렉터리로 생성** → `readJSON` 이 던진다 | 종료코드 0(부팅 경로 생존) · `settings.json` 이 여전히 디렉터리(덮지 않음) · `strategies.json` 은 계속 보강돼 `core-monthly-factor` 가 있다 · `r.logs` 중 한 줄이 `/읽기 실패/` 에 매치하고 **OS 오류 문자열을 포함**(`/EISDIR|EPERM|EACCES|EBUSY/`) |
| ⓔ 소스 | `seed-strategies.mjs` 원문 | `fillMissing` 본문에 `target[k] !== undefined` 가 있다 · 파일에 배열 길이 기반 채움 분기(`length === 0` 뒤의 대입)가 **없다** |

**역주입 (5건 전부 확인)** — ① `fillMissing` 의 조건을 `!target[k]` 로 → ⓔ·`G-N28` 빨강 ② `pruneInvalidStrategyKeys` 뒤에 빈 배열 백필 1줄 추가 → ⓑ 빨강 ③ `multiShapeDefaults` 의 단수 키 시딩을 `out[`${p}_strategy_keys`][0]` 파생으로 → ⓒ 빨강 ④ 로그 문구를 옛 `파싱 실패` 로 원복 → ⓓ 빨강 ⑤ `ensureFile` 의 `catch` 가 파일을 덮게 하면 → ⓓ 빨강.

> ⚠️ **확인 필요 (착수 시 실측):** Windows 에서 디렉터리를 `readFileSync` 할 때의 errno 가 `EISDIR` 이 아닐 수 있다. 정규식은 위처럼 **여러 코드를 허용**하고, 그래도 안 맞으면 *"로그가 `e.message` 전문을 그대로 담는다"* 로 성공조건을 바꾼다(라벨 `읽기 실패` 단언은 유지). ⛔ 이 한 건 때문에 ⓐ~ⓒ 를 미루지 마라.

### 8.2 `G-Z5 ★★ seed CLI 는 데몬·계획 편성과 겹쳐 돌지 않는다`

본문 대조: §3.4 판정 · §4.2 규칙 1~7 · 불변식 5·6.

| 레그 | 성공조건 |
|---|---|
| ⓐ 차단 | 임시 `STOCK_ROOT` 에 `state/daemon.pid` 로 **자기 프로세스 pid**(확실히 살아 있다)를 심고 CLI 를 자식으로 실행 → 종료코드 **1** · stderr 에 pid 와 복귀 안내 · **`settings.json`·`strategies.json` 이 생기지 않는다**(파일 0건) |
| ⓑ 통과 | pid 파일 없음 → 종료코드 0 · 두 파일이 시딩된다 |
| ⓒ stale 무시 | `daemon.pid` 에 **죽은 pid**(예: 이미 종료된 자식의 pid) → 종료코드 0 · 시딩된다. ⛔ fail-closed 로 만들지 마라 |
| ⓓ 계획 편성 락 | `state/build-plan.pid` 에 살아 있는 pid → 종료코드 1 |
| ⓔ 소스 | 가드가 **CLI 블록 안**에 있다 — `ensureLocalSeed` 함수 본문과 `ensureFile` 에 `runningDaemonPid`·`runningBuildPlanPid` 호출이 **없다** · `daemonPid.mjs` 밖에 pid 판독 사본이 없다(`process.kill(` 를 이 파일에서 grep → 0건) |

**역주입** — ① 가드를 `ensureLocalSeed` 첫 줄로 옮긴다 → ⓔ 빨강 **그리고 `G-Z1`(+`G-20c`·`G-M22`)가 함께 빨개지는 것을 확인한다**(이 배치가 왜 금지인지의 증거다 — 락을 쥔 build-plan 이 자기 락에 막힌다) ② 살아 있는 pid 판정을 `existsSync` 로 바꾼다 → ⓒ 빨강.

> ⚠️ **문면 정정 (2026-09-09 · 1세션 실측).** 초안은 역주입 ① 에서 *"`G-Z1`·`G-Z2` 가 함께 빨개진다"* 고 적었으나 **사실 오류다.** `G-Z2` 는 `core-monthly.mjs`·`build-plan.mjs`·`apply-plan.mjs` **세 파일의 호출 순서 인덱스**를 비교하는 소스 게이트라, `seed-strategies.mjs` **안쪽**의 가드 배치에는 구조적으로 반응하지 못한다. 실물로 잡는 것은 **`G-Z1`**(+ 데몬 pid 하네스를 공유하는 `G-20c`·`G-M22`)이고, 1세션에서 그렇게 실측됐다.

> ⚠️ ⓐ 는 **G-D65 ⓔ**(*"import 만으로 파일을 쓰지 않는다"*)와 축이 다르다. 그 게이트가 계속 초록인지 함께 확인한다 — 동적 import 를 CLI 블록 안에 둔 이유가 그것이다.

### 8.3 `G-N28` 보강 (기존 게이트 수정 · 번호 유지)

성공조건 ↔ 본문 대조: §4.3 규칙 1~3 · **`fillMissing` 의 "있는 키는 값이 무엇이든 안 건드린다"** 와 정확히 같은 방향이다(④ `G-N23` 이 본문과 정반대로 남았던 전례를 피하기 위해 명시한다).

- 추가 단언: `s.correction_max_positions === 0` · `!r.filled.includes('correction_max_positions')`.
- 기존 단언 4건은 유지한다(완화 축).
- **역주입:** `fillMissing` 조건을 `!target[k]` 로 바꾸면 **`G-N28` 이 직접 빨개져야 한다**(현재는 `G-N31` 이 우연히 잡는다). 확인 뒤 원복.

### 8.4 `G-Z6 ★★ 계획 스키마 문서가 코드와 동기화돼 있다` (2세션)

본문 대조: §4.4 표 전체.

1. `docs/ARCHITECTURE.md` 에서 `### 4.2` ~ `### 4.3` 구간 텍스트를 잘라내고, **그 안의 펜스 코드블록(```` ``` ````)을 제외한다.**
   - ⚠️ **정정 (2026-09-09 · 2세션 리뷰 차단).** 초판은 구간을 통째로 썼고, 그래서 **JSON 예시가 포함**됐다 — 표·서술에서 필드를
     통째로 지워도 같은 토큰이 예시에 남아 **초록**이었다(리뷰어 실측: `capitalPlan` 표 16줄 전부 삭제에도 `forcedRebalance`
     하나만 걸렸다). 재는 대상은 **사람과 `trade-strategist` 가 읽는 서술·표**이지 예시가 아니다.
   - 제외가 조용히 무력해지는 것을 막으려고 **구간에 ```` ```json ```` 펜스가 실제로 있는지도 단언**한다(예시가 사라지면 빨강).
2. **경고 코드 (코드 → 문서):** `apply-plan.mjs` 소스에서 `VALID_WARNING_CODES = new Set([...])` 블록을 정규식으로 뽑아 각 코드 문자열이 §4.2 구간에 있는지 단언한다. 추출 결과가 **비어 있으면 실패**로 한다(리팩터로 추출이 깨지면 조용히 초록이 되는 것을 막는다).
3. **`capitalPlan` 필드 (코드 → 문서):** `validateCapitalPlan` 함수 본문에서 `intIn('X'` · `finiteGte0('X')` · `at('X')` 의 `X` 를 수집하고(**추출 정규식에는 단어 경계 `\b` 를 건다** — 없으면 `format('…')`·`stat('…')` 같은 이름의 꼬리가 `at(` 로 잡힌다)(이름에 `+` 가 든 합계 라벨은 제외) 각각이 §4.2 구간에 있는지 단언한다. **추출 집합이 §4.4 표의 13필드를 포함하는지도 함께 단언**한다(추출이 깨지면 빨강).
4. **고정 문자열:** `capitalBucket` · `strategyKey` · `indicators` · `prevHigh` · `prevLow` · `forcedRebalance` 가 §4.2 구간에 있다.
5. **한계를 주석에 적는다:** 3번의 추출은 `validateCapitalPlan` 의 호출 형태에 의존한다 — 검증기를 다른 형태로 다시 쓰면 추출이 깨지고, 그때는 2·3번의 "비어 있으면 실패" 가드가 빨강으로 알린다.
6. **역주입 (합격 기준):** 문서 → 코드 방향으로 **표 1줄 삭제가 빨개져야 한다** — `coreNewEntryCapKRW` 행 1줄 · `regimeMaxPositions`
   행 1줄 · 화이트리스트 불릿의 `CORE_QUOTE_STALE` 토큰 1개. 코드 → 문서 방향도 함께 본다 — `finiteGte0('driftProbeKRW')` 주입 ·
   `intIn` → `intRange` 리팩터. **다섯 전부 빨개진 뒤 원복**하고 `md5sum` 으로 원문 복귀를 확인한다.

### 8.5 건수

착수 시 `node scripts/test-gate.mjs` 마지막 줄의 기준선을 적어 두고, 종료 시 **기준선 +3**(`G-Z4`·`G-Z5`·`G-Z6`)이어야 한다. `G-N28` 은 수정이라 건수 불변.

---

## 9. 검증 방법

1. `node scripts/test-gate.mjs` — 전건 통과 + 기준선 +3 (세션별로 그 세션의 신규 게이트까지).
2. **역주입 5+2+1+2건**을 §8 각 표대로 실제 수행하고 빨개지는 것을 확인한 뒤 원복한다. 리뷰어에게 **어떤 역주입이 어떤 게이트를 빨갛게 했는지**를 보고한다.
3. `node scripts/seed-strategies.mjs` 를 **데몬이 떠 있는 상태**로 1회 → 종료코드 1 + 파일 무변경(`state/settings.json` 의 `updatedAt` 이 그대로) 확인. 데몬 종료 후 1회 → 종료코드 0 + `(건너뜀 ...)` 요약.
4. `npm --prefix gui run build:renderer` · `build:main` 통과(매 세션 필수 · 이 스펙은 GUI 코드를 바꾸지 않지만 데몬 기동 경로다).
5. 2세션: `docs/ARCHITECTURE.md` §4.2 의 각 필드를 `apply-plan.mjs` 에서 **눈으로 대조**한다. 기억으로 적은 값이 하나라도 있으면 `guess:` 차단 대상이다.

---

## 10. 종결 절차 (2세션 마지막)

1. `docs/WORK-NEXT-backlog.md` — `Z-3`·`Z-4`·`Z-5` 를 종결로 바꾸고, 남기는 것은 둘뿐이다: **`Z-1` 에 W3 한 줄 추가**(§3.2) · **`Z-4` 재판정 조건 한 줄**(렌더러 테스트 러너 도입 시 · §3.6).
2. `docs/STATUS.md` "최근 작업 이력" 에 커밋 해시와 함께 남기고 **직전 2건만** 유지.
3. 이 문서를 `docs/archive/` 로 옮긴다. **구현·리뷰 통과·커밋이 전부 끝난 뒤에만** 옮긴다.
4. `CLAUDE.md` 최상단 헤더의 *"`Z-3`~`Z-6` 4건 미판정"* 을 **`Z-6` 1건**으로 고친다.

---

## 11. 면책

이 문서는 자동매매(모의) 시스템의 내부 설계 산출물이며 투자 자문이 아니다. 모의투자 성과는 실거래를 보장하지 않는다.
