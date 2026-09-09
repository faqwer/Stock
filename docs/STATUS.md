# 현재 상태 · 최근 작업 이력

> `CLAUDE.md` 에서 분리했다(2026-08-24 · 감량 스펙 B안).
> **언제 여는가** — ① 무엇이 이미 돌아가는지 확인할 때 ② 트리 구조·역할을 알아야 할 때
> ③ **드라이런 테스트를 시작하기 전**(더미 데이터 정리 SQL이 여기 있다) ④ 직전 세션이
> 무엇을 했는지 알아야 할 때.

## 지금 무엇이 돌아가는가

데몬(`paper`) + Supabase 미러 + [배포된 웹 뷰어](https://stock-faqwer.vercel.app/) +
**NSIS 설치본**(리포 없이 혼자 돈다). 웹과 설치본 모두 **실기기 실측을 마쳤다 — 재검증 대상이 아니다.**

모드는 `paper`(KIS 모의)이고 `live` 는 미승인이다.

**이행 단계는 전부 닫혔다**(SystemDesign §12) — `0` → `0.5` → `1` Supabase 미러 → `2` 모바일 웹 조회
→ `2.5` 설치본 전환 → `3` 명령 큐·STOP → `4` 전략 테이블화 → `5` 장애 방어. 남은 것은 `live` 승인
스펙과 백로그다. **각 단계 끝에서 시스템이 정합적이었다** — 이 원칙은 앞으로의 작업에도 그대로 적용한다.

## 트리별 역할

- `engine/` — 데몬·리스크 판정·KIS 연동·카톡 + `mirror/`(Supabase 단방향 push). 장중 LLM 0토큰
- `gui/` — Electron 데스크톱 앱. 데몬 제어 + 장전 브리핑·**익일 라인 재배치** 실행 + 로컬 설정(`.env` 편집)
  + 스냅샷 뷰 + 모바일 온보딩 QR + 용어 가이드. **웹 화면의 상위집합이다**(2026-08-25 —
  웹에 있는 화면은 GUI 에도 있다. 새 화면을 웹에 만들면 **같은 세션에서 GUI 에도 만든다**). **`renderer/src/shared/` 가 뷰 컴포넌트를 소유한다**
  (`frontend/src` 를 alias 로 빌려 쓰지 마라 — 두 트리는 목적이 다르다). 런타임 의존성 0 · 번들 의존성은
  `qrcode-generator` 하나. **`npm run electron:build` 로 NSIS 설치본을 만든다**
  (`engine/`·`scripts/`·`supabase/` 가 `extraResources` 로 동봉된다)
- `shared/` — **두 프런트가 함께 읽는 데이터.** 지금은 `glossary.json`(용어 사전) 하나뿐이다. 리포 루트에
  두는 이유는 트리 결합 없이 공유하기 위해서다 — **코드를 넣지 마라**(넣는 순간 `gui/` 와 `frontend/` 의
  빌드 설정이 얽힌다)
- `scripts/` — 에이전트용 CLI + 장전 룰(`premarket.mjs`) + 회귀 테스트 **14종**([`COMMANDS.md`](COMMANDS.md)) + 분석 스크립트(`analysis/` · ⛔ `test-gate` 미등록)
- `supabase/` — 부트스트랩 1회분 + 마이그레이션 v1~v14(데몬이 자동 적용 · 정산의 캔들·Market Pulse push 도 적용한다)
  + `functions/notify-daemon-stale/`(감시자 경보를 카톡 form-encoded 로 옮기는 Edge Function —
  **배포는 사용자 CLI**, `--no-verify-jwt`)
- `frontend/` — Supabase 읽기 전용 웹 뷰어(Vite + React). 온보딩 · 메인(헤더·국면·일일리스크·보유/포착
  통합 보드·상세·**전략 성과**) · 로그. **URL 라우팅을 쓰지 않는다**(fragment 를 QR payload 와 매직링크
  토큰이 이미 쓴다) — 화면 전환은 상태로 가른다. 빌드는 Vercel 이 한다(푸시가 곧 배포다) — 타입 확인은
  `npx tsc --noEmit`

## 드라이런 파티션 — **비어 있다 (2026-08-26 정리 완료)**

**더미를 전부 지웠다.** `fills` 17 · `orders` 17 · `signals` 10 = **44건 삭제**(사용자 요청).
삭제 직후 `positions`·`watchlist`·`signals`·`fills`·`orders` **다섯 테이블 모두 드라이런 0건 ·
실거래 0건**이다. `positions`·`watchlist` 더미는 이 시점에 이미 없었다 — 종전 기재
("positions 3종목 · watchlist 3종목")가 낡아 있었다.

**드라이런 테스트 전 정리 단계는 지금 필요 없다.** 다시 화면 확인용 더미를 넣는 날 아래를 쓴다:

```sql
-- ★ fills·orders 에도 dry_run 조건을 넣는다. 종전 SQL 은 client_key 만 봐서 실거래
--   파티션을 구조적으로 배제하지 못했다(실측상 걸리는 행은 없었지만 조건을 좁히는 비용이 0이다).
delete from public.fills     where dry_run and client_key like 'DUMMY-%';
delete from public.orders    where dry_run and client_key like 'DUMMY-%';
delete from public.signals   where dry_run and source = 'DUMMY';
delete from public.watchlist where dry_run and source = 'DUMMY';
-- 보유·포착 더미는 **티커가 실보유와 겹칠 수 있다**(실제 체결가를 재활용해 만들기 때문).
-- 그래서 티커가 아니라 rationale 접두사로 지운다 — 티커로 지우면 진짜 보유까지 날아간다.
delete from public.positions where dry_run and rationale like '[화면 확인용 더미]%';
```

**신호 더미는 특히 위험하다** — 신호 레이더가 답하는 질문이 "사지 않은 후보가 어땠나" 인데,
가짜 채점이 섞이면 그 통계가 그대로 거짓이 된다.

## 최근 작업 이력

**직전 2건만 둔다.** 그 앞은 `git log` 와 [`archive/`](archive/) 가 소유한다.

### 스펙 `Z-3`·`Z-4`·`Z-5` — ④ 잔여 백로그 정리 **종결 (2세션 · `b615bb0` · 매매 판정 0줄)** (2026-09-09)

스펙은 [`archive/WORK-2026-09-09-z345-backlog-cleanup.md`](archive/WORK-2026-09-09-z345-backlog-cleanup.md) 로
**이관했다**(커밋 `b615bb0` 뒤). 2세션 독립 리뷰가 **차단 4건**(지표 귀속 `guess:` · `trade-strategist` 소유권
서술 `bug:` · `G-Z6` 합격 기준 미충족 `bug:` · **조기 아카이브 이관**)을 냈고, 그 반영으로 이관을
되돌렸다. 워크플로우 D 5번의 "작업이 끝나면" 은 **구현·리뷰 통과·커밋까지**다(2026-08-31 실패 사례).
커밋 `b615bb0` (11파일 · +939/−99). **푸시·배포는 하지 않았다**(운영규칙 6 — 사용자 요청 시에만).
`test-gate` **432건**(기준선 429 + `G-Z4`·`G-Z5`·`G-Z6`) · 1세션 리뷰 **차단 0건** · 2세션 리뷰 **차단 4건 → 반영** · 재리뷰 **차단 1건**(LW `requiredIndicators` 는 2개가 아니라 9개) **→ 반영**. 잔여 권고는 백로그 `Z-7`.

> **커밋 뒤 `archive/` 로 옮기고 그때 이 절의 링크도 함께 고친다.** `후보 Z` 에 남는 것은
> **`Z-1`**(웹 단수 키 표시 · W3 이관분 포함)과 **`Z-6`**(브리핑 재개 선결) 둘뿐이다.

**1세션 (코드 · `scripts/seed-strategies.mjs`·`scripts/test-gate.mjs`):**
- **W2 — 고치지 않았다. 구분선을 계약으로 못박았다.** **부재(`undefined`)는 물질화 · 빈 배열(`[]`)은
  절대 채우지 않는다.** `[]` 는 *"이 국면에서 돌릴 전략이 없다"* 는 **기록된 상태**이고(GUI 는 만들 수
  없다 — `validateMapping` 이 거부한다), 부재는 ④ shape 에 도달하지 않은 **이행 상태**다. 부재까지
  fail-closed 로 만들면 스키마를 얹은 날 아침 **전 사용자의 매매가 멈춘다**(`Z-2` 와 같은 실패 유형).
- **W3 — `Z-1` 로 이관.** 같은 표시 축이고 소유자가 이미 둘이다(규칙 12 docblock · `mirror/map.mjs::
  settingsRow` 가드). ⛔ **시딩이 단수 키를 배열 첫 원소에서 파생하게 만들지 마라** — 세 번째 소유자가 된다.
- **W4 — 로그 라벨 1줄.** `파싱 실패` → **`읽기 실패`**. 권한(EACCES)·디렉터리(EISDIR)·I/O 가 같은
  `catch` 로 들어오는데 옛 라벨이 사람을 JSON 본문 쪽으로 보냈다. **분기·반환값·파일 보존 0줄** ·
  `e.message` 는 그대로 싣는다.
- **W5 — CLI 진입점에만 pid 가드.** 데몬·계획 편성이 돌면 **아무것도 쓰지 않고 exit 1**. 막는 것은
  **lost update** 다(CLI 의 read-modify-write 사이에 GUI·데몬이 쓰면 그 편집이 조용히 사라진다).
  **읽기 전용 판정이고 락을 획득하지 않는다** · 판독은 `engine/daemonPid.mjs` 가 소유한다(stale 자동 무시).
  ⛔ **`ensureLocalSeed` 안으로 옮기지 마라** — `build-plan`·`core-monthly` 가 **자기 락에 자기가 막혀**
  08:30 계획이 통째로 죽는다(`G-Z5` ⓔ). 동적 `import()` 를 CLI 블록 안에 둔 근거는 **`G-D65` ⓔ**
  (*"import 만으로 파일을 쓰지 않는다"*)와 **TLA 전파 차단**이다(⛔ *"최상위 부작용"* 이 아니다 —
  `daemonPid.mjs` 는 부작용 0 · 스펙 §4.2 규칙 2 를 2세션에 정정했다).
- **`G-N28` 보강** — `correction_max_positions: 0`. `0` 은 **유효값이면서 falsy** 다(허용 0~100 ·
  `0` = 그 국면 진입 금지). 기본값 `2` 로 "고치면" **위험 축에서 완화**다. 이제 `fillMissing` 을
  `!target[k]` 로 뒤집으면 `G-N28` 이 **직접** 빨개진다(전에는 `G-N31` 이 우연히 잡았다).
  ⛔ 백로그 원문의 `uptrend_max_positions: 0` 은 쓰지 않았다 — 그 키는 이미 완화 축으로 쓰인다.

**2세션 (문서 · `docs/ARCHITECTURE.md`·`scripts/test-gate.mjs`):**
- **§4.2 계획 스키마 확장** — `capitalPlan`(14필드 + `unsetFallback`·`coreCycleSkipped` 두 분기의
  값 검증) · `warnings`(원소 shape + code 화이트리스트 7종 + `tickers` 조건부 필수) ·
  `candidates[].capitalBucket`·`strategyKey`·`indicators`. **값은 전부 `apply-plan.mjs` 에서
  대조했다**(추측 0 · 운영규칙 1).
  - ⭐ **`indicators` 는 열린 집합으로 적었다** — `build-plan.mjs:1285` 가 지표 블록을 **통째로**
    싣고 `apply-plan` 은 검증하지 않는다(`G-D12`). 4필드 닫힌 목록으로 적으면 **문서가 거짓**이다.
    대신 소비가 보장된 지점을 명시했다(`intradayTrigger` 의 `prevHigh`·`prevLow` ·
    `matchesCandidate` 의 `prevVolume`·`volAvg20`·`sma5Prev`·`sma20Prev`).
    **"미검증" 이 "안 쓰임" 이 아니다** — 블록을 얇게 만들면 조용히 매매가 준다.
- **`G-Z6` 신설** — 같은 드리프트가 ②·④·⑤ **세 스펙 연속**으로 났으므로 문서만 고치지 않았다.
  `VALID_WARNING_CODES` 와 `validateCapitalPlan` 의 필드명을 **소스에서 추출**해 §4.2 구간과 대조한다.
  ⭐ **추출이 비면 실패로 접는다** — 검증기를 다른 형태로 다시 쓰면 단언 0건 = **영구 초록**이 되는데
  그것이 이 게이트가 막으려는 상태다(`G-D62` 전례).
- **문서 드리프트 2건 동시 수정** — `COMMANDS.md` 에 seed CLI 의 pid 거부를 적고 회귀 건수를
  429 → **432** 로. 스펙 §8.2 의 *"`G-Z2` 가 함께 빨개진다"* 는 **사실 오류**라 정정했다
  (`G-Z2` 는 세 파일의 **호출 순서 인덱스** 비교라 `seed-strategies.mjs` 안쪽 배치에 반응하지 못한다 ·
  실물로 잡은 것은 `G-Z1`+`G-20c`·`G-M22`).

**⭐ 역주입으로 게이트가 실제로 잡는지 확인했다 (2세션분 4건 + 리뷰 반영 후 재측정 4건).**
⚠️ **초판의 `G-Z6` 은 §8.4.6 합격 기준을 못 채웠다.** 검색 구간(`### 4.2`~`### 4.3`)에 **JSON 예시
블록이 포함**돼, 표를 통째로 지워도 같은 토큰이 예시에 남아 초록이었다(리뷰어 실측: `capitalPlan`
표 16줄 전부 삭제에도 `forcedRebalance` 하나만 걸렸다). **구간에서 펜스 블록을 제외하도록 고쳤고**,
이제 **`coreNewEntryCapKRW` 표 1줄 삭제 → ❌** · **`regimeMaxPositions` 표 1줄 삭제 → ❌** ·
**화이트리스트 불릿에서 `CORE_QUOTE_STALE` 1개 토큰 제거 → ❌** 다. 코드→문서 방향도 여전히 빨갛다 —
`finiteGte0('driftProbeKRW')` 주입 → ❌(*"§4.2 에 없다"*) · `intIn`→`intRange` 리팩터 → ❌
(*"추출 집합에 없다"*). **뒤의 둘이 "추출이 비면 실패" 가드가 실제로 동작함을 증명한다.**
예시 블록이 사라지면 제외 로직이 무력해지므로, 게이트는 **```json 펜스의 존재 자체도 단언**한다.

### 스펙 ⑤ 일간 전략 — **종결 (`S1`~`S7` 8세션 전부) · ⚠️ `S6` 에서 매매 동작이 바뀌었다** (2026-09-08)

스펙은 [`archive/WORK-2026-09-04-strategy-engine-05-daily-strategies.md`](archive/WORK-2026-09-04-strategy-engine-05-daily-strategies.md)
로 이관했다(11회차). **전략 엔진 5단계 트랙 ①~⑤ 가 전부 닫혔다** — ① 지표 계층은 ⑤ `S1` 이
흡수했다. 구현은 `ca338ca`(`S6`) · 문서 정리는 `S7`.

> **다음 작업은 백로그에서 고른다** — 진행 중인 스펙이 없다.
> 전진 관측 2건(`M-11` 터틀 컷 로그 · `M-12` 파생 채택률)은 아카이브 스펙 §14 가 소유한다.

**⚠️ `S1`~`S5` 는 각 세션 끝에서 매매 동작이 0줄 바뀌었다. `S6` 이 그 봉인을 연다** —
`settings` 가 ⑤ 신규 8행을 가리키게 되고, 그때부터 `entryMode`·장중 트리거·청산선 파생·
`maxHoldingDays` 가 **실제로 발동한다.** 앞 5세션이 만든 코드가 전부 여기서 처음 돈다.

**착수 전 실측 (§11 S6 요구):**
- `positions_strategy_key_fk` 참조 **0건** — 로컬 `positions.json` 부재 · Supabase
  `positions`·`watchlist`·`orders`·`signals` 0행 · `daemon_heartbeat.active_strategy_key` `null`.
- ⚠️ **Supabase `schema_version` = 16 — `0017`·`0018` 이 미적용이었다.** `schema.mjs:128` 이
  `pending = version > current` 로 거르므로 **`0018` 을 in-place 로 고쳐도 온전히 적용된다.**
  스펙은 *"0018 은 `S3` 에서 적용됨"* 을 가정했지만 실제는 더 안전한 쪽이었다.

**산출물:**
- `supabase/migrations/0018_daily_strategies.sql` — **2절(settings UPDATE)·3절(옛 3행 DELETE) 추가.**
  ⚠️ **2절이 3절보다 앞이어야 한다** — `settings.<regime>_strategy_key` 가 `not null references
  strategies`(`0006:83~85`)이고 `<regime>_strategy_keys` 원소는 `0017:105~106` 트리거가 검증한다.
  뒤집으면 FK 위반으로 **통째로 롤백**된다(`G-D42`).
- `scripts/seed-strategies.mjs` — **`STRATEGIES` 에서 옛 3행 삭제**(이게 본체다 · 남기면
  `ensureLocalSeed` 가 **매 부팅에 부활시킨다**) · `SETTINGS_BASE`·기본 배열 교체.
  ⭐ **`multiShapeDefaults` 를 승계/신규 두 갈래로 갈랐다** — 옛 단수 키가 있으면 지금처럼
  **`[legacy]` 단일 원소**(④ `G-N29`·⑤ `G-D46b` 가 잠근 승계 계약), 없으면 **§10.2 기본 배열**
  (국면당 3/2/1). 한 갈래로 두면 신규 설치가 1전략으로 접히거나 사용자 편집이 사라진다.
- ⭐ **`ensureLocalSeed` 규칙 10 신설** — `<regime>_strategy_keys` 에서 **로컬 전략 맵**에 없는 키를
  **제거만 한다.** ⛔ 추가·치환 금지 · **빈 배열을 채우지 않는다**(사용자가 고르지 않은 전략으로
  매매를 시작하는 것이 더 나쁘다 · 2026-09-04 사용자 판정). **`fillMissing` 뒤에 돈다** — 앞에 두면
  배열이 아직 없어 아무것도 못 하고 승계가 심은 무효 원소가 그대로 남는다(`G-D45f` 가 역주입 확인).
  반환에 **`removed: string[]`** 추가 — ⛔ `filled` 와 합치면 ④ `G-N31` 판정식이 흐려진다.
- ⭐ **규칙 11·12 신설 (11회차 · 아래 차단 1건이 만들었다)** — 규칙 11 은 `strategies` 맵에서
  **리터럴 3키**를 지우고(부활 경로 차단), 규칙 12 는 단수 3키의 삭제된 값을 정정한다(미러 push
  영구 스킵 방지). 둘 다 **반환 shape 을 바꾸지 않는다** — 변경은 로그와 파일 내용으로만 관측한다.
- `engine/mirror/map.mjs`·`index.mjs`·`daemon.mjs` — **단수 키가 `strategies` 에 없으면 settings
  push 만 건너뛴다**(§9.3.2 · 표시 축 · 매매 무관). 그대로 보내면 FK 위반으로 던지고, settings 는
  drain 순서상 맨 앞이라 **그 아래 positions·orders·fills 가 세션 내내 멈춘다.** ⛔ 배열 첫 원소로
  치환하지 않는다 — 규칙 10 의 "치환 금지" 를 미러가 스스로 깨는 것이다.
- `engine/daemon.mjs` — 카톡 fallback 문구에 **복귀 경로**를 넣었다(*"GUI 전략 탭에서 선택 · 선택
  전까지 신규 진입이 멈춥니다"*). ⭐ **터틀 `maxPrice` 컷 관측 로그**(`noteAboveMax` · §14 M-11 잔여).
  ⛔ **`BREAKOUT` 한정**(`LIMIT_ON_DIP` 은 상한 위가 정상이라 빼면 후보 전원이 매일 찍어 로그 마비) ·
  ⛔ **로그만이다 — `continue`·`return` 없음**(컷은 `risk.mjs:338` 소유 · **`risk.mjs` 0줄**).
  목적은 체결률이 아니라 **침묵 감지**다: 진입 0 일 때 *배정 0건*인지 *매일 컷*인지 구분한다.
- `gui/renderer/src/components/StrategiesView.tsx` — **빈 배열 국면 배너 신설.** 기존
  `brokenRegimes`(형식 깨짐)와 문구를 갈랐다 — 그쪽은 *"데몬을 기동하면 채워집니다"* 인데
  규칙 10 경로에서는 **거짓**이다(제거만 한다). 신설 배너는 *"데몬을 다시 기동해도 채워지지
  않습니다 — 직접 고르세요"*. 전략 카드 8종은 **보정 불필요**였다(`Object.values(state.strategies)` ·
  코어는 `CORE_STRATEGY_KEY` 상수로 식별해 "③ 소유 · 편집 불가" 배지가 이미 붙는다).
- `scripts/analysis/entry-fill-study.mjs` — §8.4 실측 스크립트 이관. **엔진 함수 import**(재구현 금지) ·
  **`test-gate` 미등록**(`state/candles/` 는 픽스처가 아니라 환경 데이터다) · 출력 첫 줄에 한계 4가지 ·
  ⭐ **`exitMode` 두 모델을 항상 함께 출력**한다(8회차가 한쪽만 봐서 `+0.375%p` 를 인용했다 철회했다).
- **픽스처 정리** — `test-gate` 46 · `test-supabase-mirror` 44 · `test-operating-rules` 16 ·
  `seed-board-dummy` 6 · `supabase-selftest` 2 · `test-track-record` 2 + 주석 3곳.
  ④ **`G-N29` 개정**(픽스처를 실재 키로 · **승계 계약은 그대로 잠근다**).

**⭐ 리뷰 1바퀴 차단 1건 — DB 삭제가 다음 부팅에 되돌려지고 있었다 (11회차 · 사용자 확정으로 해소).**
`0018` 3절이 지운 3행이 **미러 push 로 부활**했다: `ensureLocalSeed` 가 §9.2 대로 로컬 맵의
`default-*` 를 보존 → `strategyRows` 가 로컬 맵을 **무필터로** 옮김 → `upsert` 가
`merge-duplicates` POST 라 **없는 행을 INSERT** → `schema_version=18` 이라 `0018` 재적용도 없어
**영구 잔존**. 같은 커밋의 `supabase-selftest` `stale` 단언이 상시 실패하고 진단은 *"0018 미적용"*
이라는 **틀린 원인**을 가리켰다. 뿌리는 코드가 아니라 **§9.2·§9.3.2·§10 세 절의 상호 모순**이다.
- ⭐ **사용자 확정 (2026-09-08):** *"로컬에서도 3키를 지워도되 지금은 아직 다른 사용자가 없거든"*
  → **규칙 11**(`strategies` 맵에서 리터럴 3키 삭제) 신설. ⛔ **술어(`STRATEGIES` 에 없으면 제거)로
  일반화하지 마라** — `strategyFile.ts:172` 가 임의 키를 허용해 **사용자 정의 전략이 사라진다**
  (그것이 §9.2 의 원 근거였고, 지금도 유효하다). `G-D41b`·`G-D41c` 가 `my-custom` 생존으로 잰다.
- ⛔ **`map.mjs::strategyRows` 에 키 필터를 넣지 마라** — 부활 차단의 소유자는 **규칙 11 하나**다.
  `ensureLocalSeed`(`daemon.mjs:1520`)가 미러 push(`:1621`)보다 앞서 돌아 창이 없다.
- **규칙 12 신설** — 단수 3키의 삭제된 값을 정정한다. 없으면 §9.3.2 가드가 레거시 설치의 settings
  push 를 **영구 스킵**한다(GUI 는 배열만 저장해 단수 키를 되살릴 경로가 **없다**) → `core_pct`·
  `satellite_pct` 가 웹에서 옛 값으로 굳는다. 치환 금지를 깨지 않는 근거 4가지는 스펙 §9.2.1.
- **§9.3.2 가드는 죽어 있었다** — 조건이 *"단수 키 ∉ 로컬 맵"* 인데 §9.2 가 보존을 못박아 항상
  거짓이었다. 규칙 11 이 로컬 맵을 비우면서 **비로소 살아난다.** 역할도 갈랐다: **이행은 규칙 12,
  방어는 가드.** `G-D45e` 를 **양방향**으로 재작성했다 — ⛔ 픽스처 맵을 손으로 만들지 마라
  (키를 일부러 뺀 맵으로 재면 게이트는 초록인데 실제 경로는 never-true 다).
- **보유 포지션 영향 0 (실측).** 장중 손절·익절·트레일링의 원천은 **포지션 안의 선**이고
  `strategies[position.strategy_key]` 조회는 금지돼 있다(`daemon.mjs:747`). rollover 는 층 2 국면
  fallback 으로 내려가고 손절은 **상향만** 한다. ⛔ *"전략 객체를 지우면 포지션이 깨진다"* 로
  다시 겁먹지 마라. 위험은 **DB FK** 로 옮겨졌을 뿐이라 **참조 0건 실측은 착수 조건으로 유지**한다.

**⭐ 리뷰 2바퀴 차단 1건 — 같은 술어 함정이 규칙 10 에 그대로 있었다.**
규칙 11 에 *"⛔ 술어로 일반화하지 마라"* 를 못박으면서 **규칙 10 자신이 술어 필터**인 것을 놓쳤다
(`Object.hasOwn(STRATEGIES, k)`). **실측 재현:** 사용자가 GUI 전략 탭에서 `my-custom` 을 배정하면
picker 옵션도 `validateMapping` 도 **파일 맵**을 보므로 저장은 성공하는데, **다음 데몬 부팅에
규칙 10 이 제거해 `[]`** → 그 국면 **신규 진입 0** → 다시 골라도 또 지워진다(**영구 루프** ·
사용자 편집이 파일에서 소실). ⭐ **유효성의 원천은 파일 맵 하나여야 한다** —
`resolveActiveStrategies`(`state.mjs:251`)·`validateMapping`·GUI picker 가 전부 그것을 쓰고
규칙 10 만 달랐다. 판정 기준을 **규칙 11 을 태운 뒤의 로컬 맵**으로 바꿨고, 맵을 못 읽으면
(파일 손상) **아무것도 제거하지 않는다**. **`G-D45h` 가 잠근다** — ⛔ **픽스처에서 커스텀 키를
빼지 마라**(빼면 결함이 한 케이스도 드러나지 않는다 · `c46191f` 의 계약).
⚠️ **`G-N29`·`G-D46b` 의 주석이 이 결함을 정확히 서술한 채 픽스처만 옮겨 놓고 있었다** —
*"`my-custom` 은 규칙 10 이 제거하므로 유효 키로 바꿨다."* 둘 다 11회차에 정정했다.

**⭐ 사용자 요청으로 들어간 축 — 기본 제공 / 사용자 정의 분류 (2026-09-08 · 리뷰 3바퀴 중).**
사용자 질문: *"새로 추가된 전략은 my-custom으로 분류 되고있나?"* — **아니다.** `my-custom` 은
`test-gate` 픽스처 키일 뿐 시딩되지 않는다. **그러나 분류 축 자체가 없다는 지적은 맞았다** —
GUI 가 `core-monthly-factor` 에만 배지를 달고 나머지 9종을 구분 없이 보여줬다.
- `gui/main/strategies.ts` 가 `seed-strategies.mjs::STRATEGIES` 를 **동적 import** 해
  `builtinKeys` 로 넘긴다(`loadSummarize` 와 같은 규약 · CJS→ESM · `pathToFileURL` · `repoRoot`).
  **등록 시 1회만 읽는다** — `guard` 가 동기라 async 핸들러의 거부를 못 잡는다.
- ⛔ **렌더러에 키를 하드코딩하지 마라 · 사본을 만들지 마라** — 원천은 시딩 상수 하나다
  (`shared/glossary.json` 선례). **`builtinKeys === null` 이면 배지를 아예 숨긴다** — 모르는 것을
  "사용자 정의" 로 단정하면 거짓 표시가 된다.
- ℹ️ **GUI 는 신규 전략을 만들 수 없다**(`strategies.ts:149` 가 기존 키만 허용) — 정상 설치의
  전략은 **전부 기본 제공**이고, 사용자 정의는 `state/strategies.json` 손편집으로만 생긴다.

**게이트:** S6 신설 **20건**(`G-D41`·**`G-D41b`**·**`G-D41c`**·`G-D42`~`G-D44`·`G-D45`~`G-D45f`·
**`G-D45g`**·**`G-D45h`**·`G-D46`·`G-D46b`·`G-D47`·`G-D63`·**`G-D65`**) · `test-gate` **429건 통과**(기준선 409 · 회귀 0).
- `G-D46` 은 **`git ls-files` 기반**이다 — `gui/release/`·`gui/dist/` 는 gitignore 산출물이라
  포함하면 게이트가 **빌드 캐시 유무에 따라 흔들린다.** 예외는 **파일 면제가 아니라 "정확히 N건"**
  이다 ⛔ `<=` 로 바꾸지 마라 — 추가도 삭제도 사람이 한 번 보게 하는 것이 목적이다.
- `G-D63` ⓕ 는 **`git diff` 를 쓰지 않는다** — 커밋 직후부터 영구 초록이라 아무것도 재지 못한다.
  `risk.mjs` 에 관측 토큰(`above-max`·`logTriggerOnce`·`noteAboveMax`)이 새지 않았는지 **소스로** 잰다.
- `G-D65` ⓔ 는 **소스 grep 이 아니라 실측**이다 — 빈 임시 `STOCK_ROOT` 에서 import 하고
  **생성 파일 0건**을 단언한다. grep 판은 CLI 진입점 가드만 봐서, 가드를 남긴 채 모듈 최상위나
  전이 의존(`paths.mjs`·`state.mjs`)에 쓰기가 붙으면 **초록으로 통과했다**(리뷰 3바퀴 권고 ·
  역주입으로 실증). GUI 읽기 경로가 상태 파일을 쓰면 데몬 가동 중 잠금 규약(409)이 무의미해진다.
- **리터럴 3키의 소유자는 `seed-strategies.mjs::S6_REMOVED_STRATEGY_KEYS` 하나다** —
  `test-gate`·`supabase-selftest` 가 import 한다. 사본을 두면 갈라진 채 초록일 수 있다.

**검증:** 회귀 10종 실패 0(`test-gate` 429 · `test-supabase-mirror` 418 · `test-operating-rules` 14 ·
`test-env-config` · `test-glossary` · `test-account-lock` · `test-candles-ipc` 42 · `test-track-record` 74 ·
`test-candle-geometry` 64 · `test-signal-radar` 22) · GUI `build:main`·`build:renderer` 통과.
⭐ **역주입 9건으로 게이트가 실제로 잡는지 확인했다** — 규칙 10 을 `fillMissing` 앞으로(`G-D45f` ❌) ·
`noteAboveMax` 의 `BREAKOUT` 한정 제거(`G-D63` ❌) · 마이그레이션 UPDATE/DELETE 순서 뒤바꿈
(`G-D42` ❌) · 규칙 11 을 술어로(`G-D41b`·`G-D41c` ❌) · 규칙 11 배선 제거(`G-D41b`·`G-D41c`·`G-D47` ❌) ·
규칙 12 배선 제거(`G-D45g` ❌) · **규칙 10 을 `STRATEGIES` 상수 기준으로**(`G-D45h` ❌) ·
렌더러에 전략 키 하드코딩(`G-D65` ❌) · **CLI 가드를 남긴 채 모듈 최상위 쓰기만 추가**(`G-D65` ❌).
**초록인 채로 결함이 산 전례가 있어(6회차 `G-D62`) 이 확인을 규약으로 둔다.**
⭐ **이행 드라이런 (실제 `state/` 사본 · 임시 `STOCK_ROOT`):** 전략 맵 4키 → **9키**(옛 3종 삭제 ·
8행 추가 · 코어 생존) · 배열 3개 전부 **`[]`**(= 카톡 + 신규 진입 정지 · **의도된 동작**) · 단수 3키
정정 · **2회차는 no-op**(멱등) · 미러 payload 에 옛 3키 **0건** · settings push **정상 진행**.

**⚠️ 미러 테스트가 421 → 418 로 3건 줄었다 — 정당한 삭제다.** 사라진 것은 `0006` 이 시딩한
옛 3종의 **값 단언**이고, 그 3행은 `0018` 3절이 지우므로 값이 소비되지 않는다. 살아 있는 시딩
계약(⑤ 8행 값·전환 순서·기본 배열)은 `G-D22`·`G-D42`·`G-D43` 이 소유한다.

**ℹ️ `entry-fill-study` 재현 관측 — §8.4 를 다시 열지 않는다.** 이관 스크립트로 3종목을 돌리자
**skip 경계값이 스펙과 정확히 일치**했고(skip 최소 갭 `+1.111%` / 미skip 최대 `+1.250%`),
도달일 체결 **100%** · 터틀 최종 체결 **50.0%**(스펙 50.7%)도 재현됐다. 다만 워밍업이 달라
표본이 570일(스펙은 LW 687·터틀 440)이고, 그 표본에서 **`B − A`(exitMode=`next-open`)가
`-0.073%p`** 로 **부호가 뒤집힌다**(스펙은 `+0.013%p`). ⛔ **이것으로 §8.2.1·§8.3 규칙 4 를 다시
열지 마라** — 두 값 다 표본 노이즈 수준이고, 이 관측은 스펙의 결론(**성과 중립**)을 **강화**한다.
약해지는 것은 *"방향(B > A)만 살아남는다"* 는 부수 문장 하나뿐이고, **규칙 4 의 유지 근거는
실측이 아니라 `maxPrice` 자신**(익절폭 보호)이다.
