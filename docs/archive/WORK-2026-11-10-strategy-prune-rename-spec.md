# 스펙: 단기 전략 정리 — 저승률 2종 매핑 제외 · 표시 이름 한글화 · 국면 매핑 순서 승률순 (후보 `DR`)

- **상태:** ✅ **종결 2026-12-10(마지막 확인 통과 — mini_pc 11-12~12-10 계획 20개에서 `rsi2-pullback`·`golden-cross-align` 후보 0건 · `sync-state --check` settings 일치 · 전략 12개 같음(원격 `core-monthly-factor` 1행은 `EU` 설계 잔존) · 아카이브)** · 이전: 구현·리뷰(차단 0)·커밋 `ecfbb46`(스펙)·`8f43364`(구현) · main 반영 = 배포(PR #8 병합 `94c1a6a` · 2026-11-10) · ✅ 운영 PC 갱신(전략 탭 한글 이름 확인) · ✅ §10 GUI 매핑 저장(2026-11-10 · 사용자 확인 — 상승 차이킨→MACD→터틀→LW · 횡보·조정 볼린저 하단 · 하락장 무변경) · ⏳ **종결 대기 1건: 다음 2단계 계획에 `rsi2-pullback`·`golden-cross-align` 후보 0건(§10 마지막 항목 · 백로그 대장 ② `DR` 행)** → archive 이동 + `STATUS.md`
- **§10 체크리스트 이탈 기록(2026-11-10 · 사용자 선택 · 결함 아님):** 매핑 저장 때 상승 국면 동시보유 상한을 5 → 6 으로 올렸다(최대 노출 약 58% → 약 68%). 이 스펙의 범위 밖 설정 변경이며 기록만 한다.
- **후보 ID:** `DR` — 백로그·`docs/archive/`·`.git/logs` 에서 충돌 없음(⚠️ 착수 때 `git log --grep '\bDR\b'` 로 한 번 더 확인 · 1회차 세션에는 셸이 없어 reflog 범위만 봤다)
- **근거:** [단기 전략 백테스트](../WORK-2026-11-09-short-strategy-backtest-2025.md) §3.2(비모호 승률) · §4(매핑 후보) · §5(분봉)
- **면책:** 분석·설계 문서이며 투자 자문이 아니다. 과거 재현은 미래 성과를 보장하지 않고, 모의 결과는 실거래를 보장하지 않는다.

## 0. 목적 · 사용자 판정 기록

**목적:** 출하 기본 매핑에서 저승률 2종을 빼고, 남는 전략을 승률순으로 놓고, 표시 이름을 한글로 바꾼다. 기존 설치의 사용자 매핑은 건드리지 않는다.

사용자 판정(2026-11-10):

| # | 판정 |
|---|---|
| U1 | **매핑에서 빼기만 한다(삭제 아님).** 대상은 `rsi2-pullback`(33.3%) · `golden-cross-align`(31.8%) **2종**. 전략 정의·키·이력은 남긴다(§5.2.1 진입 당시 전략 유지 · 기존 보유의 손절·익절은 계속 돈다). 운영 PC 의 실제 매핑은 사용자가 GUI 로 바꾼다. 이 스펙이 바꾸는 것은 **출하 기본값**이다 |
| U2 | 조정장에 `bollinger-lower-reversion` 을 넣는다(조정장 단독 53%). rsi2 를 빼면 조정장 진입이 0 이 되기 때문이다 |
| U3 | **키는 그대로 두고 `display_name` 만 바꾼다**(표 §3 R5 · `LW` 포함 8키) |
| U4 | 국면 매핑 안의 순서를 승률순으로 놓는다(배열 순서가 실제로 의미 있는지는 §1 에서 실측했다) |
| Q1 ⓑ | 상승 매핑에 `chaikin`·`macd` 를 넣고 승률순으로 놓는다 |
| Q2 ⓐ | 횡보 매핑은 `bollinger-lower` 하나만 둔다 |
| **Q3 ⓑ** | **`volatility-breakout-lw` 는 빼지 않고 상승 매핑 맨 끝에 남긴다** → 상승 최종 = `chaikin-ad-line` → `macd-cross` → `turtle-20d-breakout` → `volatility-breakout-lw` |
| Q4 ⓑ | 운영 PC 매핑은 **이 스펙을 배포하는 날** GUI 에서 바꾼다(§10) |

⚠️ **백테스트 문서 §0·§4 의 결론은 *"매핑 변경 보류"* 였다.** 사용자가 이 판정으로 그 결론을 넘었다. 표본이 작다는 점, 승률이 곧 수익은 아니라는 점, 분봉 결과와 어긋나는 점은 §11 위험 절에 남긴다.

**운영 PC 의 매매를 바꾸는 데에는 코드가 필요 없다.** GUI 전략 탭에서 한 번 저장하면 되고, 지금 빌드로도 된다. 이 스펙의 코드가 바꾸는 것은 **새로 설치하는 사람의 출하 기본값과 표시 이름**뿐이다. 운영 PC 매핑은 판정 Q4 ⓑ 에 따라 배포 날 같이 바꾼다.

## 1. 실측 — 착수 전 확인한 전제

| # | 질문 | 실측 결과 | 근거 |
|---|---|---|---|
| 1-1 | **배열 순서가 코드에서 의미가 있나** | **있다. 단, 2단계에서만.** `assignByPriority` 는 후보를 바깥 루프로 돈다. 후보마다 매핑 순서대로 보면서 첫 번째로 정원이 남고 · 적격이고 · `matchesCandidate` 를 통과하는 전략에 붙인다 → 두 전략 조건에 다 맞는 후보는 **앞 전략의 손절·익절·비중**을 받는다. 앞 전략 정원이 차면 뒤 전략으로 넘어간다. 후보를 보는 순서는 바뀌지 않는다(후보 순서가 바깥 루프다). 다만 정원이 걸리면 담기는 개수가 달라질 수 있다. 예: c1 이 A·B 둘 다에 맞고 c2 가 A 에만 맞으며 A 정원이 1 이면, `A→B` 순서는 c1 만 담고 `B→A` 순서는 둘 다 담는다. **1단계는 순서를 쓰지 않는다**(`rankCandidates` 가 `activeKeys.some(...)` 으로 판정한다). 그 밖에 순서가 닿는 곳: L1 흐름을 먼저 도는지(`list[0] === leader` · 기본값 밖) · 하트비트 표시 키(`list[0]`) · 실효 부등식 | `build-plan.mjs::assignByPriority`·`fillSatelliteFlows`·`effectiveQuotaWarning` · `screen-candidates.mjs::rankCandidates` · `daemon.mjs:666` |
| 1-2 | 순서 변경을 표시 정렬로 줄여야 하나 | **아니다.** 순서에 의미가 있으니 출하 기본값을 승률순으로 놓는다. 효과는 원소가 2개 이상인 국면(상승)에서만 생긴다. GUI 는 이미 ▲▼ 로 순서를 바꿀 수 있고 *"목록 순서가 후보 배정 우선순위입니다"* 라고 안내한다 | `StrategiesView.tsx::reorderSatellite` |
| 1-3 | 표시 이름 사본은 어디 있나 | **UI 리터럴은 0건**이다(`gui/main`·`gui/renderer/src`·`frontend/src`·`shared/`). 화면·텔레그램은 키로 `display_name` 을 찾아 그린다(`daemon.mjs::strategyDisplayName` · 미러 `strategyRows` · 웹·GUI 성과 표·신호 레이더). 리터럴 사본은 `seed-strategies.mjs` · `0018` 1절 · `test-gate` 의 `G-D22`(0018↔seed 이름 대조)·`G-L1-13`(L1 행 deepEqual)뿐이다. `G-D20` 이름, `G-DJ2`·`25907` 픽스처는 독립 문자열이라 손대지 않는다 | grep |
| 1-4 | 이름 변경을 기존 설치에 어떻게 반영하나 | `fillMissing` 은 이미 있는 키를 건드리지 않으므로 **상수만 바꾸면 기존 설치에 반영되지 않는다.** 선례는 후보 `CC` 다(규칙 13 = 옛 문자열과 엄격 일치하는 리터럴 키만 교체 + `0028` 조건부 UPDATE). DB 쪽 마이그레이션이 없으면 새 설치에서 로컬 = 새 이름 · DB = 옛 이름 · 기준 없음 → `decide3` 가 `conflict` 를 내고 push 가 막힌다(`0028` 머리말과 같은 이유) | `seed-strategies.mjs::renameRetiredCoreDisplayName` · `0028` |
| 1-5 | **DB 쪽 출하 기본 매핑은 어떻게 바꾸나** | `0018` 2절은 **조건 없는 UPDATE** 이고 새 설치만 탄다(기존 DB 는 버전 18 이 기록돼 있어 다시 돌지 않는다 · 마이그레이션 해시 검사도 없다 — `schema.mjs::loadMigrations` 는 버전만 본다). **새 조건부 마이그레이션(*"배열이 옛 기본과 같으면 교체"*)은 금지다.** 기존 설치에서 원격만 바뀌면 `AU` 동기화가 `L = B ∧ R ≠ B` 로 판정해 **`pull` 로 로컬 매핑을 덮는다**(U1 위반). 그래서 새 설치에만 닿는 길은 **`0018` 2절 수정** 하나뿐이다 | `engine/sync/decide.mjs::decide3` · `planConfig` |
| 1-6 | 장중에 매핑을 바꾸면 그날 계획 후보가 막히나 | **비-하락장에서는 막히지 않는다.** `entryStrategyKeys` 는 DOWNTREND 에서만 실린다. 09:03 에 이미 담긴 후보는 그날 진입할 수 있으므로, GUI 변경은 **다음 2단계부터** 반영된다 | `daemon.mjs:704-713` · `risk.mjs:363` |
| 1-7 | 출하 기본 배열 길이에 기대는 게이트가 있나 | `G-D45e` ⓒ 가 `SEED_SETTINGS.uptrend_strategy_keys[1]` 을 치환 프로브로 쓴다. 새 상승 배열은 원소가 4개이고 `[1]` = `macd-cross` ≠ 단수 키 `chaikin-ad-line` 이므로 **전제가 그대로 성립한다**(수정 불필요) | `test-gate.mjs:10759` |
| 1-8 | 매핑에서 빠진 전략의 기존 보유는 어떻게 되나 | 손절·익절은 계획 시점에 포지션에 들어간 값이다(§6.5). 재배치(`rollover-lines`)와 데몬은 매핑을 보지 않고 포지션의 `strategyKey` → 전략 맵을 본다. 전략 행이 남아 있으므로 **그대로 돈다** | `resolveActiveStrategies` 호출부 grep — `rollover-lines` 0건 |

## 2. 변경 대상

- `scripts/seed-strategies.mjs` — `DEFAULT_STRATEGY_KEYS` 값·순서·주석 · 이름 변경 표 `DISPLAY_NAME_RENAMES`(신규 export) · `STRATEGIES` 의 8개 `display_name` · 규칙 14 `renameRetiredDisplayNames` + `ensureLocalSeed` 배선
- `supabase/migrations/0018_daily_strategies.sql` — **2절만** 고친다: 배열 3개 + 단수 키 3개 값 교체 + 머리말 1단락(1·3·4절은 손대지 않는다)
- `supabase/migrations/0036_strategy_display_names_ko.sql` — 신규 · 조건부 `display_name` UPDATE 8건(스키마 변경 없음)
- `scripts/test-gate.mjs` — 신규 `G-DR1~G-DR6` · 기존 `G-D22`(이름 대조 대상) · `G-L1-13`(L1 이름) 수정
- `docs/WORK-2026-11-09-short-strategy-backtest-2025.md` — §0 "매핑 변경" 행에 *"출하 기본은 `DR` 이 바꿨다(2026-11-10 사용자 판정 · 보류 결론을 넘음 · LW 는 상승 맨 끝 유지)"* 1줄 + 이 스펙 링크
- `state/settings.json`·`state/strategies.json` — **스키마(키 집합) 변경 없음.** 이름은 규칙 14 가 바꾸고, 매핑은 **이행하지 않는다**(R4)

## 3. 규칙

### A. 출하 기본 매핑

**R1. 출하 기본 매핑(`DEFAULT_STRATEGY_KEYS`)을 아래로 바꾼다.** 배열 순서가 2단계 배정 우선순위다(R10).

| 국면 | 지금 | 새 값 |
|---|---|---|
| uptrend | `turtle`·`LW`·`golden` | `['chaikin-ad-line', 'macd-cross', 'turtle-20d-breakout', 'volatility-breakout-lw']` |
| sideways | `rsi2`·`bollinger-lower` | `['bollinger-lower-reversion']` |
| correction | `rsi2` | `['bollinger-lower-reversion']` |
| downtrend | `[]` | **그대로 `[]`**(`CN` · 시딩 행 `active:false` 와 짝) |

- 제외 2종(`rsi2-pullback`·`golden-cross-align`)의 키는 네 배열 어디에도 없다. `leader-52w-weekly` 도 계속 없다(DN-8 Q2).
- 실효 부등식(`G-D43` ⓓ): 상승 = 1+1+2 = 4 < 5 · 횡보·조정은 원소가 1개라 해당 없다. `effectiveQuotaWarning` 은 누적합 1·2·4 로 발화하지 않는다.
- 국면 상한(5/3/2)과 노출 %는 바꾸지 않는다. 상승 정원 합은 1+1+2+2 = 6 이지만 국면 상한 5 가 위에서 자른다(§5).

**R2. 단수 키(`<regime>_strategy_key`) 시딩값을 만드는 코드는 고치지 않는다.** `DEFAULT_STRATEGY_KEY` 가 각 배열의 첫 원소에서 파생되므로 값만 따라 바뀐다(상승 = `chaikin-ad-line` · 횡보·조정 = `bollinger-lower-reversion`). 부수 효과로 규칙 12(`fixRetiredSingularKeys`)가 `default-*` 를 바로잡을 때 쓰는 값이 바뀐다. 표시 축이라 매매와 무관하다(Z-1).

**R3. `0018` 2절의 배열 3개·단수 키 3개를 R1·R2 값과 바이트 단위로 같게 고친다.** 1절(8행 INSERT · 옛 이름)·3절·4절은 건드리지 않는다. 머리말에 아래 문단을 더한다.
> `DR`(2026-11-10)이 2절 값을 바꿨다. 이미 적용된 DB 에는 버전 18 이 기록돼 있어 다시 돌지 않으므로 **새 설치에만** 닿는다. 기존 설치의 사용자 매핑을 바꾸지 않는 유일한 경로다(조건부 새 마이그레이션은 `AU` 동기화의 pull 로 로컬 매핑을 덮는다). 1절의 옛 이름은 `0036` 이 바꾼다.

**R4. 기존 설치의 매핑은 어떤 경로로도 바꾸지 않는다.**
- 배열을 고치는 이행 규칙을 만들지 않는다. ⛔ *"옛 기본과 같으면 새 기본으로"* 금지 — 사용자가 고른 값인지 출하 기본이 남은 값인지 구분할 수 없고, 사용자가 고르지 않은 전략으로 매매가 시작된다.
- `multiShapeDefaults` 의 승계 분기(단수 키 → `[legacy]`)는 그대로 둔다.
- 3분기 규칙(Z-3)도 그대로다: 값이 없으면 채우고 · `[]` 는 채우지 않고 · 읽기에 실패하면 손대지 않는다.
- `settings` 를 바꾸는 새 DB 마이그레이션을 만들지 않는다.

### B. 표시 이름

**R5. 이름 변경 표 `DISPLAY_NAME_RENAMES`(`seed-strategies.mjs` 에서 export · `Object.freeze`)** — 키 8개. 옛 이름은 **바이트 그대로** 적는다.

| 키 | 옛 이름(from) | 새 이름(to) |
|---|---|---|
| `bollinger-lower-reversion` | `볼린저 하단 이탈 후 복귀` | `밴드 하단 반등` |
| `chaikin-ad-line` | `차이킨 A/D Line 매집` | `거래량 매집 포착` |
| `macd-cross` | `MACD 시그널 교차 · 0선 위` | `상승 모멘텀 교차` |
| `turtle-20d-breakout` | `터틀 20일 신고가 돌파` | `20일 신고가 돌파` |
| `volatility-breakout-lw` | `변동성 돌파 (래리 윌리엄스 · k=0.5)` | `변동성 돌파` |
| `bollinger-squeeze-breakout` | `볼린저 스퀴즈 돌파` | `밴드 수축 후 돌파` |
| `downtrend-rs-breakout` | `하락장 상대강도 돌파 (하락장 전용 · k=0.5)` | `하락장 강세주 돌파` |
| `leader-52w-weekly` | `주도주 52주 고가 근접 (주간 교체 · L1)` | `주도주 주간 교체` |

- `core-monthly-factor` 는 이 표에 넣지 않는다. `CC` 규칙 13 이 따로 소유한다. ⛔ 두 규칙을 합치지 마라 — `G-CC4` 가 규칙 13 의 형태를 잠근다.
- **제외 2종(`rsi2`·`golden`)은 이름을 바꾸지 않는다.** 근거: ① 사용자 표에 없다 ② 기존 보유의 알림·보유 목록에 지금 이름이 계속 찍히므로, 바꾸면 이미 받은 텔레그램과 화면 이름이 갈라진다 ③ 다시 매핑에 넣는 날 이름을 정해도 늦지 않다(YAGNI).

**R6. `STRATEGIES` 의 위 8개 `display_name` 은 표의 `to` 를 참조한다.** 문자열을 두 번 적지 마라 — 사본은 갈라진다.

**R7. 규칙 14 `renameRetiredDisplayNames(strategies)` — `CC` 규칙 13 과 같은 방식이다.**
1. **`DISPLAY_NAME_RENAMES` 의 리터럴 키만 순회한다.** ⛔ 전략 맵(`strategies`)을 순회하지 마라. 사용자 정의 전략의 이름이 우연히 옛 문자열과 같아도 손대지 않아야 한다(술어로 넓히면 사용자 데이터가 바뀐다 · S6 규칙 11 의 교훈).
2. 키마다 `s = strategies[k]` 가 객체이고 `s.display_name === from` 일 때만 `s.display_name = to` 로 바꾼다. **엄격 일치**다 — ⛔ trim·정규화·`includes` 금지. 다른 필드는 건드리지 않는다.
3. `s` 가 없거나 `null` 이거나 객체가 아니면 건너뛴다. 데몬 부팅 경로이므로 던지지 않는다.
4. 반환값은 바꾼 키의 배열이다. `ensureLocalSeed` 의 strategies `migrate` 콜백 안에서 **규칙 13 바로 뒤**에 부른다. 1건 이상 바꿨으면 note 1줄 `전략 표시명 한글화 N건: <키들> (DR · 0036 과 짝)` 을 더한다. ⛔ `removed`(규칙 10 전용)·`filled` 에 섞지 마라.
5. 두 번째 실행은 아무것도 쓰지 않는다(이미 `to` 라 일치하지 않음 → note 0건 → `ensureFile` 이 다시 쓰지 않는다).

**R8. `0036_strategy_display_names_ko.sql`** — R5 표 행마다 1건, 총 8건.
```
update public.strategies set display_name = '<to>' where strategy_key = '<key>' and display_name = '<from>';
```
- `SET` 은 `display_name` 하나뿐이다. `WHERE` 에 키와 옛 문자열을 **둘 다** 둔다(DB 에서 손으로 바꾼 값은 건드리지 않고, 다시 돌려도 no-op 이다).
- `downtrend-rs-breakout`·`leader-52w-weekly` 는 마이그레이션 시딩이 없고 미러가 올린 행이다. 행이 없으면 0행 UPDATE 로 끝난다(조건부라 안전하다).
- 끝에 `insert into public.schema_version (version) values (36) on conflict do nothing;` 과 `notify pgrst, 'reload schema';` 를 둔다. DDL·default·CHECK 는 없다. `VITE_APP_MIN_SCHEMA_VERSION` 은 그대로 `6` 이다.
- **번호 = 커밋 시점 최대 + 1**이다(`BB` · 현재 최대 `0035`). 다른 마이그레이션이 먼저 커밋되면 번호를 다시 매긴다. ⛔ 번호를 건너뛰지 마라.
- 머리말에 적을 것: 왜 필요한지(1-4 · 새 설치 첫 대면 `conflict` 방지) · 조건부라는 점 · `0018` 1절의 옛 이름은 고치지 않는다는 점(`0028` 선례).

**R9. 이름 변경과 동기화(`AU`)가 맞물리는 순서 — 코드 변경 없이 확인만 한다.** 데몬 부팅 순서는 `ensureLocalSeed`(규칙 14 = 로컬 이름 변경) → 미러 `ensureSchema`(`0036` = DB 이름 변경) → `configPushGate` 다. 그래서 새 빌드로 처음 부팅하는 PC 에서 L = R(새 이름) → `agree` 가 된다. 다른 PC 가 옛 빌드면 그 PC 의 다음 `sync-state` 에서 `L = B ∧ R ≠ B` → `pull` 로 새 이름을 받는다(표시 축이라 무해하다). 그래도 두 PC 는 같은 날 갱신한다(§9).

### C. 제외 2종 · 순서

**R10. 원소가 2개 이상인 출하 기본 배열은 비모호 승률(백테스트 §3.2) 내림차순으로 놓는다.** `bollinger-lower` 58.3 > `chaikin` 45.2 > `macd` 43.8 > (`downtrend-rs` 42.4 · 하락장 전용) > `turtle` 40.7 > `LW` 35.6. 상승 배열(chaikin → macd → turtle → LW)이 이 순서와 일치하고, LW 를 맨 끝에 두라는 사용자 판정(Q3 ⓑ)과도 같다. `squeeze` 는 표본이 부족해(3건) 매핑 밖에 그대로 둔다. `DEFAULT_STRATEGY_KEYS` 주석은 다음 내용으로 바꾼다: *순서 = 2단계 배정 우선순위(두 전략 조건에 다 맞으면 앞 전략의 청산선·비중) · 근거는 백테스트 §3.2 · LW 맨 끝은 2026-11-10 사용자 판정 · 실효 부등식 1+1+2 = 4 < 5 · `0018` 2절과 일치(`G-D43`)*.

**R11. 제외 2종의 전략 행은 그대로 둔다** — `display_name`·`active`·수치·`allowed_regimes` 전부. ⛔ `S6_REMOVED_STRATEGY_KEYS` 에 넣지 마라. 넣으면 규칙 11 이 맵에서 **지우고** 규칙 10 이 사용자 매핑에서 **제거해** 이력·보유 귀속이 깨진다(U1 위반). ⛔ `active:false` 로 바꾸지 마라. GUI 에서 다시 고르려는 사용자의 길을 막고, 기존 설치에는 `fillMissing` 이 닿지 않아 반영되지도 않는다.

**R12. 출하 기본값에 기대던 게이트 픽스처를 고친다.**
- `G-D22`: `0018` 1절 이름을 `SEED_STRATEGIES[key].display_name` 이 아니라 **`DISPLAY_NAME_RENAMES[key]?.from ?? SEED_STRATEGIES[key].display_name`** 과 대조한다. 이름이 바뀐 6키는 옛 이름 = `0018` 이고, 나머지 2키(`rsi2`·`golden`)는 그대로다.
- `G-L1-13`: `display_name` 리터럴을 `DISPLAY_NAME_RENAMES['leader-52w-weekly'].to` 로 바꾼다.
- `G-D45e` 는 고치지 않는다(1-7).
- 그 밖에 `test-gate` 실행에서 출하 기본 배열에 기대다 빨개지는 게이트가 나오면 **픽스처를 출하 기본에서 떼어 낸다**(⛔ 단언을 지우지 마라). 고친 내용은 이 스펙 검증 절에 기록한다.

## 4. 불변식

- 손절 우선(§6.1)과 손절선 하향 금지는 건드리지 않는다.
- 기존 설치의 `<regime>_strategy_keys`·`downtrend_strategy_keys` 는 이 빌드를 배포해도 **바이트 하나 바뀌지 않는다**(R4 · `G-DR4`).
- 빈 배열을 기본값으로 채우지 않는다(S6 규칙 10 · Z-3 ⓑ).
- 전략 키는 하나도 바뀌지 않는다. 포지션·`trades.jsonl`·`orders.strategy_key`·`signals.strategy_key`·FK 는 그대로다.
- 하락장 허용 목록·매핑·상수(`CN`)는 그대로다. `downtrend-rs-breakout` 은 이름만 바뀐다.
- 전략 정원(`CL`)·국면 상한(`BY`)의 판정 위치는 그대로다. 출하 기본값만 바뀐다.
- `G-D13` fail-open(규칙 없는 키 → `matchesCandidate` true)은 그대로다.
- 표시층은 옛 단수 키를 읽지 않는다(Z-1). R2 는 시딩값만 바꾼다.

## 5. 토큰 · KIS · 노출 영향

- **LLM 호출: +0회/일**(시딩·마이그레이션·게이트뿐이다).
- **KIS: 증가 0.** 2단계 시세 조회 상한(≤22건)은 그대로다.
- **노출(새 설치 출하 기본):** 횡보·조정이 `rsi2`(정원 2)에서 `bollinger-lower`(정원 1)로 바뀌어 최대 동시 진입이 **줄어든다**(보수적인 방향). 상승은 정원 합이 6 이지만 국면 상한 5 가 자르므로, 최대 동시 보유는 지금(정원 합 5 = 상한 5)과 같다.
- `bollinger-lower` 는 신호가 드물다(445거래일에 26건). 횡보·조정 날에 신규 진입이 0 인 날이 늘어난다. 결함이 아니다.

## 6. 게이트 (`test-gate.mjs` · `G-DR*`)

값 단언과 배선 grep 을 **함께** 둔다. 함수 경계 구분자는 진짜 줄바꿈(`'\n}\n'`)을 쓴다.

| ID | 무엇을 잰다 | 종류 |
|---|---|---|
| `G-DR1` ★ | `SEED_SETTINGS` 3국면 배열 = R1 값(상승은 4원소 순서까지) · 제외 2종이 네 배열 어디에도 없다 · `volatility-breakout-lw` 는 상승 배열의 **마지막** 원소 · `downtrend_strategy_keys` = `[]` · 상승 배열 순서가 R10 승률표 순서와 같다(승률표를 게이트에 리터럴로 둔다) | 값 |
| `G-DR2` | `DISPLAY_NAME_RENAMES` = R5 표 8행(키 집합이 정확히 일치) · `STRATEGIES[k].display_name === to` · `0018` 1절에서 파싱한 이름 `=== from`(6키) · 제외 2종과 `core` 의 `display_name` 은 각각 `0018`·`CORE_DISPLAY_NAME` 그대로 · `STRATEGIES` 안에 `display_name` 중복 0건 | 값 |
| `G-DR3` ★★ | **규칙 14 의 동작**(`G-CC2` 의 `runSeedTwice` 형식 · 빈 루트 · spawn · `r.status === 0` 판정): ⓐ 옛 이름을 가진 8키 → 새 이름 · 다른 필드는 deepEqual 로 불변 ⓑ **사용자 정의 키 `user-x` 의 이름이 옛 문자열과 같아도 손대지 않는다** ⓒ 같은 키에서 사용자가 바꾼 이름(`'내 이름'`)과 앞뒤에 공백이 붙은 옛 이름은 손대지 않는다 ⓓ 값이 `null` 인 키에서 던지지 않는다 ⓔ note 1건 · 2회째 실행은 로그 0줄 · 파일 바이트 동일 | 값 |
| `G-DR4` ★★ | **기존 설치 매핑은 그대로(R4)**: settings 에 **옛 출하 기본 배열**(`turtle·LW·golden` / `rsi2·bollinger-lower` / `rsi2`)과 `downtrend_strategy_keys: []` 를 미리 쓰고 `ensureLocalSeed` 실행 → 네 배열이 deepEqual 로 불변 · `uptrend_strategy_keys: []` 픽스처도 `[]` 그대로 · 단수 키만 있는 옛 파일은 `[legacy]` 로 승계(기존 `G-N29`·`G-D46b` 계약 그대로) | 값 |
| `G-DR5` | **배선 grep**: `renameRetiredDisplayNames` 본문에 `Object.keys(strategies`·`Object.entries(strategies`·`in strategies` 0건 · `DISPLAY_NAME_RENAMES` 참조 ≥1건 · `===`/`!==` 엄격 비교 · `trim(` 0건 · `ensureLocalSeed` 본문에서 `renameRetiredCoreDisplayName(` 다음 위치에 `renameRetiredDisplayNames(` · `seed-strategies.mjs` 에서 `rsi2-pullback`·`golden-cross-align` 리터럴이 `STRATEGIES` 블록 밖에 0건(매핑 이행 규칙이 없다는 것 · R4) · `S6_REMOVED_STRATEGY_KEYS` 는 여전히 리터럴 3키(`default-*`) | 소스 |
| `G-DR6` | **`0036`**(CRLF 정규화 · BOM 없음 · 주석 제거 뒤): `update public.strategies` 정확히 8건 · `\bupdate\b` 8건 · 각 SET = `display_name = '<to>'` 하나 · 각 WHERE 에 `strategy_key = '<key>'` 와 `display_name = '<from>'` · 8행 집합 = `DISPLAY_NAME_RENAMES` · `alter`/`create`/`drop`/`default`/`check` 0건 · `values (36)` · 번호 연속성(기존 `G-CC5` 루프가 이미 잰다) | 소스+값 |
| 수정 | `G-D22`·`G-L1-13`(R12). `G-D43` 은 **고치지 않고도** 새 `0018` 2절과 새 시딩을 대조한다 | — |

**역주입(판정은 exit code 로만).** Linux 에서는 O-3 기준선 때문에 `test-gate` 전체 실행의 exit code 가 늘 1 이다. 그래서 각 역주입은 **해당 `check` 블록만 떼어 낸 임시 스크립트**(스크래치 디렉터리 · 커밋하지 않음)를 돌려 exit code 를 잰다. Windows 운영 PC 에서는 전체 실행의 exit code 로 판정해도 된다. 결과는 이 스펙 검증 절에 표로 남긴다.

| # | 변이 | 빨개져야 할 것 |
|---|---|---|
| ⓘ1 | 규칙 14 를 `for (const [k, s] of Object.entries(strategies))` + 옛 이름 일치 술어로 바꾼다 | `G-DR3` ⓑ · `G-DR5` |
| ⓘ2 | 엄격 비교를 `s.display_name.trim() === from` 으로 바꾼다 | `G-DR3` ⓒ · `G-DR5` |
| ⓘ3 | `ensureLocalSeed` 에서 규칙 14 호출을 지운다 | `G-DR3` ⓐ · `G-DR5` |
| ⓘ4 | `0036` 한 행의 WHERE 에서 `display_name = '<from>'` 을 지운다 | `G-DR6` |
| ⓘ5 | `DEFAULT_STRATEGY_KEYS.correction` 에 `rsi2-pullback` 을 되살린다 | `G-DR1` · `G-D43` |
| ⓘ6 | 상승 배열에서 LW 를 맨 앞으로 옮긴다(시딩과 `0018` 2절을 둘 다 고쳐서) | `G-DR1` |
| ⓘ7 | 시딩 배열만 바꾸고 `0018` 2절은 옛 값으로 둔다 | `G-D43` |
| ⓘ8 | settings `migrate` 에 *"배열이 옛 출하 기본과 같으면 새 기본으로"* 를 넣는다 | `G-DR4` · `G-DR5` |
| ⓘ9 | `S6_REMOVED_STRATEGY_KEYS` 에 `rsi2-pullback` 을 더한다 | `G-DR5`(+ 기존 `G-D41b`·`G-D45h`) |

## 7. 배정

| 작업 | 담당 에이전트 |
|---|---|
| R1~R12 구현(seed · `0018` 2절 · `0036` · 게이트 · 백테스트 문서 1줄) + 역주입 기록 | `trading-engineer` |
| UI 변경 — **없음**(1-3 실측: 리터럴 사본 0건 · 화면은 `display_name` 을 조회한다). 배포 뒤 육안 확인은 §10 사용자 체크리스트가 맡는다 | (`dashboard-designer` 배정 없음) |
| 구현 리뷰 — 특히 R4(기존 매핑 그대로) · R7-1(술어 일반화 금지) · `0018` 수정 범위(2절만) · 마이그레이션 번호 | `code-reviewer` |
| 커밋 + 백로그 `DR` 절·실측 대장 ② 행 추가(§9 확인 항목) — 사용자가 요청할 때 | `git-release-manager` |

검증 명령(실행 직전에 `docs/COMMANDS.md` 를 확인한다): `npm --prefix gui run build:main` → `node scripts/test-gate.mjs`(기준선 = Linux 에서 O-3 1건만 ❌) · `node scripts/test-supabase-mirror.mjs` · 빈 데이터 루트(`STOCK_ROOT=<임시>`)로 `node scripts/seed-strategies.mjs` 1회 → `state/settings.json` 배열 = R1 · `state/strategies.json` 이름 = R5 `to` · 2회째 실행에서 *"채운 누락 키 0건"*.

## 8. 비범위

- **운영 PC 의 실제 매핑 변경** — 사용자가 배포 날 GUI 로 한다(§10). 코드가 대신하지 않는다.
- 전략 정의 삭제 · `active` 변경 · `S6_REMOVED_STRATEGY_KEYS` 확장(R11).
- 제외 2종의 이름 변경(R5 근거).
- GUI 전략 카드의 표시 정렬(승률순 정렬 UI). 순서의 의미는 매핑 배열이 갖고, GUI 는 이미 ▲▼ 를 제공한다. 요청되지 않은 화면 변경이다.
- 전략 수치(정원·비중·손절·익절) 변경 · 국면 상한·노출 변경(노출 증가는 승인 사항이다).
- `squeeze` 의 매핑 편입(표본 3건).
- 하락장 매핑·허용 목록(`CN`).
- 문서 속 카탈로그 이름(`TradingStrategy.md`·`ARCHITECTURE.md` §4 근처·`strategyRules.mjs` 주석 `§7.4 볼린저 스퀴즈 돌파` 등). 방법론의 이름이지 표시 이름의 사본이 아니다. `DN-8` 스펙 212행의 L1 이름 인용은 구현 기록이라 그대로 둔다(아카이브 대상).
- `CLAUDE.md` 의 `rsi2-pullback` 언급(§6.3 파생 실패 조항). 그 전략을 매핑한 설치에서는 여전히 참인 코드 계약이다.
- 이미 보낸 텔레그램의 이름. 웹·GUI 성과 표·신호 레이더의 **과거 행은 키로 이름을 찾으므로 새 이름으로 보인다.** `trades.jsonl`·`orders` 에는 전략 이름이 저장되지 않고 키만 있어서 소급해 고칠 데이터가 없다.

## 9. 배포 순서 (두 PC)

1. 구현 → 리뷰 → 커밋(사용자가 요청할 때). main 반영 = Vercel 배포다(웹 코드 변경 0 · 최소 스키마 버전 그대로).
2. **두 PC 를 같은 날 갱신한다.** 때: 장후 자동 패스가 끝난 뒤(≥15:50)부터 다음 거래일 08:00 전까지. 데몬이 꺼져 있을 때 설치본을 교체한다.
3. **같은 날 운영 PC 매핑을 GUI 로 바꾼다**(§10 · Q4 ⓑ). 갱신한 PC 한 대에서만 한다.
4. 먼저 갱신한 PC 에서 데몬을 띄우거나(드라이런 가능) 다음 08:55 자동 START 에서 확인한다: 데몬 로그 `로컬 SSOT 보강 — … 전략 표시명 한글화 8건`(그 설치에 있는 행만 센다 · DN-8 미배포면 L1 행이 없어 7건일 수 있다) · `[mirror] 활성화 — 스키마 v36`.
5. `node --env-file=.env scripts/sync-state.mjs --check` → settings·strategies 가 `agree` 이고 충돌이 0 이다. 다른 PC 는 그 PC 의 다음 동기화에서 매핑·이름을 `pull` 하거나, 스스로 이름을 바꿔 `agree` 가 된다.
6. ⚠️ 옛 빌드 PC 가 남아 있으면 부팅 push 로 옛 이름이 되살아나 이름이 왔다 갔다 할 수 있다(표시 축 · 매매 무관). 그래서 같은 날 갱신한다.
7. 실측 대장 ② 에 행을 추가한다: *"`DR` — 갱신 뒤 첫 부팅: 전략 탭·웹 전략 성과 표 이름 한글 · `sync-state --check` agree · `schema_version` 36 · 다음 2단계 계획에 `rsi2`·`golden` 후보 0"*.

## 10. 운영 PC 에서 사용자가 GUI 로 할 조작 (체크리스트 · 배포 날)

**언제:** 배포 날 장후(15:50 자동 패스 뒤)부터 다음 거래일 09:03 2단계 전까지 — 두 PC 갱신(§9-2) 직후. 09:03 에 이미 담긴 후보는 그날 진입할 수 있다(1-6). **한 PC 에서만** 편집한다. 새 빌드라면 이름이 한글로 보인다(괄호 안은 옛 이름).

- [ ] GUI → 전략 탭 → **상승** 칸: `골든크로스 · 정배열` 을 뺀다 · `거래량 매집 포착`(차이킨)과 `상승 모멘텀 교차`(MACD)를 추가한다 · ▲▼ 로 순서를 **거래량 매집 포착 → 상승 모멘텀 교차 → 20일 신고가 돌파 → 변동성 돌파** 로 맞춘다
- [ ] **횡보** 칸: `RSI(2) 눌림목` 을 빼고 `밴드 하단 반등`(볼린저 하단) 하나만 남긴다
- [ ] **조정** 칸: `밴드 하단 반등` 을 **먼저 추가한 뒤** `RSI(2) 눌림목` 을 뺀다(GUI 는 빈 칸을 저장하지 않는다)
- [ ] **하락장** 칸: 손대지 않는다
- [ ] 국면 상한·노출 숫자를 바꾸지 않았는지 확인하고 저장한다
- [ ] 다른 PC 에서는 **같은 편집을 손으로 하지 않는다.** 그 PC 의 다음 동기화(08:00 1단계 첫 스텝 · 장후 패스 끝 · GUI "지금 동기화")가 `pull` 로 받는다. 받은 뒤 그 PC 의 전략 탭 매핑이 같은지 확인한다
- [ ] 다음 2단계 뒤: `state/plan-<날짜>.json` 후보의 `strategyKey` 에 `rsi2-pullback`·`golden-cross-align` 이 0건이고 텔레그램 2단계 알림이 정상인지 확인한다
- [ ] 2종으로 산 기존 보유가 있으면: 보유 목록에서 손절·익절선이 그대로인지 확인한다(진입 당시 전략 유지 · 이름은 옛 이름 그대로)

## 11. 위험

- **표본이 작다.** 비모호 승률의 근거 거래 수는 일봉 기준(2025-01~2026-11) `bollinger-lower` 26 · `golden` 26 · `macd` 51 · `rsi2` 62 · `chaikin` 93 · `LW` 119 · `turtle` 141 건이다. 분봉은 1년치 9~85건이고, **백테스트 문서 스스로 *"유의하지 않다"* 고 적었다.**
- **승률이 곧 수익은 아니다.** `turtle` 은 승률 40.7% 인데 분봉에서는 −6.7%(최악)였다. 손절폭·익절폭·보유일이 전략마다 다르다.
- **`LW` 판정의 근거가 서로 엇갈린다 — 사용자가 맨 끝 순위로 남겼다(Q3 ⓑ).** 빼자는 쪽: 일봉 비모호 승률 35.6%(모호 비율 39%) · 검증 구간(2020~24) 상승장 단독 총 −49% · 2025~26 상승장 단독 총 −22%. 남기자는 쪽: **분봉 재판정 44.4% · +2.2%(거래당 +0.5% · 구성 중 2위 · 45건)**. 맨 끝에 두면 앞 세 전략 조건에 맞지 않거나 앞 전략 정원이 찬 후보만 LW 로 간다. 다만 LW 는 정원이 2 이고 비중이 12% 여서, 붙은 후보는 앞 전략(10%)보다 큰 금액으로 진입한다.
- **`bollinger-lower` 의 국면별 근거가 엇갈린다.** 횡보 62.5%(8건) vs 2020~24 30%(10건) · 조정 53% vs 2020~24 42~47%.
- **`chaikin`·`macd` 를 앞에 둔 근거도 약하다.** 모호 비율이 33~37% 이고, `chaikin` 은 2020~24 상승장 단독이 총 −26~−4.5% 였다. 근거는 백테스트 A안(상승 turtle·macd·chaikin·golden)이 분봉(−2.2%)과 일봉 2025~26 에서 현행보다 나았다는 것이다. 이번 구성은 A안에서 golden 을 빼고 LW 를 넣은 것이라 **그대로 백테스트된 구성이 아니다.**
- **결과를 보고 고른 구성이다(과적합).** 백테스트 문서 §4 가 이 이유로 보류했고, 사용자 판정으로 그 보류를 넘었다(§0).
- **순서가 청산선을 바꾼다.** 두 전략 조건에 다 맞는 후보는 앞 전략의 비중(`turtle`·`LW` 12% vs `chaikin`·`macd` 10%)과 정원을 쓴다(1-1).
- **배포 날까지 운영 PC 는 지금 매핑 그대로 돈다(Q4 ⓑ)** — `rsi2`·`golden` 이 계속 진입할 수 있다.
- **`0018` 2절 수정은 *"적용된 마이그레이션은 고치지 않는다"* 는 관례(`0028` 머리말)를 깬다.** 기존 DB 에는 닿지 않는다(해시 검사 없음 · 버전 기록). 버전 18 미만 DB(⑤ 이전 빌드를 한 번도 띄우지 않은 설치)는 새 기본값을 받는다. 원래 `0018` 도 그 매핑을 무조건 덮었으므로 위험이 늘지 않는다.
- **과거 행이 새 이름으로 보인다**(§8). 이미 받은 텔레그램의 이름과 화면의 이름이 다르다.
- **미푸시 로컬 편집 + 동기화 없이 데몬 선기동이면 strategies push 가 conflict 로 바뀐다(리뷰 권고).** 8키 중 하나에 아직 올라가지 않은 GUI 편집이 있는데 `sync-state` 없이 데몬이 먼저 뜨면(예: GUI 꺼진 날 수동 START · 두 PC 중 옛 빌드 쪽 미푸시 편집) 규칙 14 가 로컬을 *편집+새 이름*, `0036` 이 DB 를 *옛 값+새 이름* 으로 만들어 `decide3` 가 conflict 를 낸다. 매매 영향 0(로컬이 SSOT · `configPushGate` 는 push 만 건너뜀). 해소는 `node --env-file=.env scripts/sync-state.mjs --sync --adopt local` — `0028`(CC) 선례와 같은 구조다.

## 12. 확정 판정 (2026-11-10)

| Q | 확정 내용 |
|---|---|
| Q1 ⓑ | 상승장 출하 기본에 `chaikin`·`macd` 를 승률순으로 넣는다 → R1 · R10 |
| Q2 ⓐ | 횡보장은 `bollinger-lower` 하나 — `chaikin` 은 넣지 않는다 → R1 |
| Q3 ⓑ | `LW` 는 제외하지 않고 상승장 맨 끝에 둔다 · 표시 이름 `변동성 돌파` → R1 · R5 · §11 |
| Q4 ⓑ | 운영 PC 매핑은 이 스펙을 배포하는 날 GUI 에서 바꾼다 → §9-3 · §10 |

## 13. 검증 기록 (구현 2026-11-10 · 리뷰 전)

- 후보 ID 충돌: `git log --all -E --grep='(\b|`)DR(\b|-|`)'` = 이 스펙 커밋(`ecfbb46`) 1건뿐 · 마이그레이션 최대 `0035` → `0036`.
- `npm --prefix gui run build:main` ✅ · `node scripts/test-gate.mjs` 1161건 통과 · ❌ = O-3 1건(Linux 기준선) · `node scripts/test-supabase-mirror.mjs` 653건 ✅ · `npm --prefix gui run build:renderer` ✅.
- 빈 데이터 루트 `seed-strategies.mjs` 1회 → 배열 = R1 · 단수 키 = `chaikin-ad-line`/`bollinger-lower-reversion`×2 · 이름 = R5 `to`(rsi2·golden·core 불변) · 2회째 *"채운 누락 키 0건"*.

**R12 — 출하 기본에서 떼어 낸 픽스처(단언은 그대로).**

| 게이트 | 왜 빨개졌나 | 고친 것 |
|---|---|---|
| `G-Z4` ⓒ | 사용자 선택 픽스처 `sideways = ['bollinger-lower-reversion']` 가 새 출하 단수 기본과 같아졌다(전제 *"첫 원소 ≠ 출하 기본"* 붕괴) | 픽스처를 `['rsi2-pullback']` 로 |
| `G-AU2` pull·ⓖ·ⓘ·--check · `G-AU4` ⓕ·ⓙ-2 | `Lrev` = 출하 횡보 배열 뒤집기 — 원소 1개라 뒤집어도 같아 pull 이 걸리지 않았다 | `L0.sideways_strategy_keys` 를 2원소 리터럴로 고정 + 전제 단언(`notDeepEqual`) |
| `G-AU3`(18252~) | 같은 `Lrev` 구조 — **빨개지지 않고 헛초록**이 됐다(뒤집어도 같아 *"pull 됐다"* 단언이 자명하게 참) | 같은 고정 + 전제 단언 |
| `G-DI12` | *"sector_map 이 최대 번호"* — 커밋 시점 성질이라 0036 이 오자 영구 빨강 | `G-CC5`·`G-CN11` 선례대로 하한(`≥`)만 · 연속성은 그대로 |
| `G-D46`(정확 건수) | 수정 불요 — `G-DR5` 의 S6 3키를 조립 문자열로 써서 옛 키 리터럴 건수(40)를 바꾸지 않았다 | — |

**역주입(§6 · 스크래치 러너 · 변이 사본에서 해당 `check` 블록만 실행 · exit code 판정 · 앵커 1건 아니면 실패).** 대조군 7종(G-DR1~6·G-D43) 전부 exit 0.

| # | 빨강(exit ≠ 0) | 기대 |
|---|---|---|
| ⓘ1 맵 순회 + 옛 이름 술어 | G-DR3 · G-DR5 | ✅ |
| ⓘ2 `trim()` 비교 | G-DR3 · G-DR5 | ✅ |
| ⓘ3 규칙 14 호출 삭제 | G-DR3 · G-DR5 | ✅ |
| ⓘ4 0036 한 행 WHERE 옛 이름 삭제 | G-DR6 | ✅ |
| ⓘ5 조정에 rsi2 부활 | G-DR1 · G-DR5 · G-D43 | ✅ |
| ⓘ6 LW 맨 앞(시딩 + 0018) | G-DR1 | ✅ |
| ⓘ7 0018 2절만 옛 값 | G-D43 | ✅ |
| ⓘ8 옛 기본이면 새 기본으로 이행 | G-DR4 · G-DR5 | ✅ |
| ⓘ9 S6 목록에 rsi2 | G-DR3 · G-DR4 · G-DR5 | ✅ (`G-D41b`·`G-D45h` 는 러너 범위 밖 — 미측정) |

