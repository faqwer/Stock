# 스펙: 후보 BY — 단기 매매/월간 보유 이름 교체 · 비중 다이얼 · 월간 보유 상한 분리

> **상태:** ✅ **종결 2026-10-12** — `BY-A` `542f385` · `BY-B` `5d2c952` · 리뷰 각 차단 0 · mini_pc 배포·원격 v27 · 실물 ⓐ·ⓑ 통과(§11) · 🚨 리스크 로직 · 크기 M (`BY-A` S~M + `BY-B` M)
> **근거:** [백로그 후보 BY 절](../WORK-NEXT-backlog.md) — 2026-10-08 판정 5건 · 2026-10-11 판정 4건(아래 §0)은 **재추론 금지**.
> **분리된 후보:** `CA`(월간 보유 리밸런싱 탈락 매도) — 이 스펙이 다이얼 잠금을 걸고 `CA` 커밋이 푼다(§5).
> ⛔ `BY-2`(국면 전략 다이얼)와 이름이 겹치지 않게 커밋 단위는 **`BY-A`·`BY-B`** 로 부른다.

---

## 0. 확정된 사용자 판정 (재추론 금지)

| # | 날짜 | 판정 |
|---|------|------|
| 1 | 10-08 | 이름: 새틀라이트 → **`단기 매매`** · 코어 → **`월간 보유`** (표시층만 · 내부 식별자 불변) |
| 2 | 10-08 | 다이얼 = 시계 시침. 12시 고정 경계 + 시침 1개 · **빨강 = 월간 보유 · 회색 = 단기 매매** · 드래그 + 옆 입력칸 양방향 · 키보드 접근 |
| 3 | 10-08 | 합 **100 고정**. 파일 합 ≠ 100(손편집)이면 그대로 표시 + 입력칸 빨강 + 저장 거부(*"합이 100 이 아닙니다 (현재 N)"*) · ⛔ 조용히 맞추지 않는다 · 엔진 판독(`capitalPcts` 의 `≤ 100`)은 그대로 |
| 4 | 10-08 | 월간 보유 종목당 예산 = 월간 보유 예산 ÷ **월간 보유 상한** |
| 5 | 10-08 | 월간 보유 상한에는 상한이 있다(`TOP_N` 원천 · 입력 단계 차단 · 파일 초과값은 빨강 + 저장 거부 · ⛔ clamp) |
| 6 | 10-11 | 기존 **0/0 은 다이얼 0%(월간 0 · 단기 100)로 표시 · 빨강 아님** · 저장하면 `0/100`. 빨강·저장 거부는 0/0 이 **아닌** 합 ≠ 100 값에만 |
| 7 | 10-11 | 월간 보유 상한: **기본 10 · 하한 1 · 상한 10(=`TOP_N`)**. 종목당 20%(`AC`) 초과 조합은 **거부만**(규칙 §3-R4) |
| 8 | 10-11 | 리밸런싱 탈락 매도 → 새 후보 **`CA`** 로 분리 · **`CA` 종결까지 다이얼 0% 초과 저장 금지** |
| 9 | 10-11 | 수익 보호는 탈락 매도로 충분 — 넓은 트레일링·부분 익절은 열지 않는다(③ 설계 유지) |
| 10 | 10-11 | **`Y-2` 는 다이얼 해제 조건이 아니다.** 하락장에서 월간 보유가 배율 축소 없이 −8% 손절까지 버티는 공백은 **수용된 잔여**다(§4.2) |
| 11 | 10-11 | **빈 슬롯 원천 통일을 `BY-A` 에 포함한다** — `build-plan` 빈 슬롯이 `regime.json` 상수(5/3/2) 대신 `settings.<regime>_max_positions` 를 읽는다(R3b · 옛 §8 발견 1) |

---

## 1. 목적

코어/새틀라이트를 사용자가 알아보는 이름으로 바꾸고, GUI 다이얼 하나로 비중을 정하게 하며, 월간 보유가 국면 최대 종목 수를 단기 매매와 함께 쓰지 않게 **보유 수 판정을 몫별로 가른다** — 다이얼이 0% 로 잠긴 동안 매매 동작은 지금과 같다.

---

## 2. 범위 · 비범위

**범위**
1. **보유 수 분리(`BY-A` · 리스크).** 국면 최대 종목 수는 **단기 매매 보유만** 센다 · 월간 보유는 새 설정 `core_max_positions`(월간 보유 상한)로 센다 · 판정 위치 **전부를 한 커밋**에서.
2. **새 설정 키(`BY-A`).** `settings.core_max_positions` — 로컬 SSOT · 시딩 백필 · 미러 컬럼 · 마이그레이션.
3. **종목당 예산(`BY-A`).** `floor(coreBudgetKRW / core_max_positions)` (현행 `÷ TOP_N` 대체).
4. **다이얼 + 저장 경로(`BY-B`).** GUI 전략 탭 안 *자금 배분* 섹션 · 공용 `Dial` 부품(BY-2 재사용) · main 검증·저장 · `CA` 잠금.
5. **이름 교체(`BY-B`).** GUI·웹 화면 문자열 · 텔레그램 발송 문자열 · `shared/glossary.json`.
6. **빈 슬롯 원천 통일(`BY-A` · 리스크 · 판정 11).** 국면 동시보유 상한의 원천을 네 판정 위치 전부 `settings.<regime>_max_positions` 하나로(R3b).

**비범위 (스펙에 넣지 않는다)**
- ⛔ 내부 식별자 변경(`core_pct`·`satellite_pct`·`capitalBucket`·`core-monthly-factor`·DB 컬럼·`trades.jsonl`·계획 `warnings[].message`·stderr 로그·코드 주석의 용어 일괄 치환). 주석은 **이 스펙이 의미를 바꾼 줄만** 고친다.
- ⛔ 전략 표시명 데이터(`strategies.json` 의 `core-monthly-factor.display_name` = *"월간 팩터 코어 …"*) 교체 — 사용자 데이터라 시딩 이행 규칙이 필요하고, 월간 보유가 실제로 매매하는 첫날(= `CA` 해제)까지 화면·알림에 나타나지 않는다. **`CA` 절로 넘긴다.**
- ⛔ 웹 화면의 다이얼·월간 보유 상한 표시(읽기 전용 포함). 웹은 *"GUI 의 부분집합"* 이고 요청되지 않았다. 웹이 바뀌는 것은 운용 원칙 카드의 **의미가 바뀐 문구**뿐이다(§3-R6).
- ⛔ `Y-2`(월중 배율 축소 매도) · 넓은 트레일링·부분 익절(판정 9).
- ⛔ `REGIME_MULTIPLIER`·일일 손실 한도의 축 변경 — **둘 다 유지한다**: 배율은 월간 보유 노출 상한(`coreExposureCapKRW`)에 계속 걸리고, 일일 손실 한도는 계좌 전체(월간 보유 포함)로 판정·청산한다(③ §4.5 ㈐ 그대로). DOWNTREND 신규 진입 금지는 월간 보유에도 그대로(운영규칙 3 · `build-plan` emptyPlan 이 코어 루프보다 앞).
- ⛔ `regime.json` 의 `params.maxPositions` 필드 삭제·`decide-regime` 상수 변경 — 원천에서 빼기만 하고 필드는 남긴다(R3b-4).

---

## 3. 규칙 (결정론)

### R1. 새 설정 키 `core_max_positions` — 상수와 원천

1. 원천 상한은 `scripts/core-monthly.mjs::TOP_N`(10) **하나**다.
2. 사본 2벌 — 순환 import 때문에 불가피하다(`core-monthly` → `seed-strategies` → `engine/state` 방향이라 역방향 import 가 순환한다 · `G-M33` 선례):
   - `engine/state.mjs::CORE_MAX_POSITIONS_DEFAULT = 10` — `loadSettings` 부재 승계값 · `seed-strategies` 가 import 해 파일에 심는 값 · 기본값 = 상한(판정 7).
   - `gui/main/strategyFile.ts::CORE_MAX_POSITIONS_LIMIT = 10` — GUI 저장 검증 상한.
   - `build-plan`·`apply-plan` 은 이미 `core-monthly` 를 import 하므로 **`TOP_N` 을 직접** 쓴다(사본 아님).
   - `G-BY1` 이 세 값의 동치를 잰다.
3. `loadSettings`: `core_max_positions = intOrKeep('core_max_positions', v, CORE_MAX_POSITIONS_DEFAULT, 1, CORE_MAX_POSITIONS_DEFAULT)` — **부재(undefined·null) → 10 · 손상 → 원본 유지 + stderr**(기존 `_max_positions` 와 같은 3지점 연쇄 · ⛔ clamp · ⛔ 기본값 복귀).
4. `seed-strategies.mjs::SETTINGS_BASE` 에 `core_max_positions: CORE_MAX_POSITIONS_DEFAULT` 추가 → `fillMissing` 이 기존 설치에 **부재일 때만** 물질화(3분기: 부재 물질화 · 값 있음 무접촉 · 읽기 실패 무접촉). ⛔ 손상값을 고치지 않는다.

### R2. 미러 · 마이그레이션 (`BY-A` 필수 — 선택 아님)

**왜 필수인가:** `AU` 동기화의 `planConfig` 가 로컬 settings 와 `settingsRow` 투영을 **필드 합집합**으로 비교한다(`engine/sync/decide.mjs::roundTripLoss`). 로컬에 키를 심고 투영이 그 키를 안 실으면 **매 동기화가 settings 묶음 `unsyncable`** 이 되고, R2-7 부팅 push 게이트가 settings push 를 막아 웹이 옛 값에서 굳는다. 시딩 백필(R1-4)이 모든 설치에 키를 심으므로 **미러를 빼면 BY-A 배포 당일 전 설치의 동기화가 멈춘다.**

1. 마이그레이션 `supabase/migrations/<커밋 시점 최대+1>_settings_core_max_positions.sql`(오늘 기준 `0027` · ⛔ 번호 건너뛰기 · 예약 금지 — `BB` R1-3):
   - `alter table public.settings add column if not exists core_max_positions int not null default 10;`
   - CHECK `core_max_positions >= 1` — `0015` 의 `do $$ … if not exists … $$` 멱등 패턴. **상한 CHECK 는 두지 않는다**(정책 상한은 코드 `TOP_N` 이 소유 · DB 는 매매 판정 원천이 아니다 · `TOP_N` 이 바뀔 때 마이그레이션이 따라오는 결합을 만들지 않는다).
   - default 를 주는 이유: 정수 단일 컬럼이고 push 가 **PATCH**(`Z-8`)라 BEFORE INSERT 트리거 경로가 없다 — 0017 이 배열에 default 를 거부한 이유(FK 트리거 22004)가 성립하지 않는다. 기존 행은 10 으로 채워져 CHECK 를 통과한다.
2. `engine/mirror/map.mjs`: `CORE_MAX_SCHEMA_VERSION = <위 번호>` · `settingsRow` 가 `schemaVersion >= CORE_MAX_SCHEMA_VERSION` 일 때만 `core_max_positions` 를 싣는다.
   - **컬럼 단위 생략**(행 스킵 금지): `!Number.isInteger(v)` · `v < 1` · `v > 2147483647` 이면 그 컬럼만 빼고 `log` 1줄(*"표시 축 · 매매 무관 · GUI 전략 탭에서 고치면 해소"*). ⛔ clamp·기본값 대체.
   - 판정 기준은 *"DB 가 받아들이는가"* 하나 — 1~2147483647 의 손편집값(예: 15)은 **싣는다**(정책 거부는 `apply-plan` 의 몫 · 그래야 동기화가 손실 없이 왕복한다).
3. ⛔ `pushSettings` 를 upsert 로 바꾸지 마라(`Z-8`). ⛔ `VITE_APP_MIN_SCHEMA_VERSION` 올리지 마라. `engine/sync/*` 는 **코드 변경 0** 이 기대값이다(투영이 자동으로 무손실이 된다 — `G-BY9` 가 잰다).
4. **배포 첫날 거동(수용):** 원격이 아직 v26 인 상태의 08:00 1단계 `sync-state` 는 settings 묶음을 `unsyncable` 로 보고한다(1단계를 멈추지 않는다 · `AU-4`). 08:55 새 빌드 데몬이 부팅하며 마이그레이션을 적용하면 다음 동기화부터 해소. `0022`·`0023` 때와 같은 유형이다. 착수 실측 ③ 에서 부팅 순서(스키마 적용 → R2-7 게이트)를 확인한다.

### R3. 보유 수 판정 — 몫별 분리 (모든 위치 · `BY-A` 한 커밋)

**몫의 정의는 하나다:** `positionBucket(p) = p?.capitalBucket === 'core' ? 'core' : 'satellite'`. 지금 `scripts/build-plan.mjs` 에 있다 → **`engine/state.mjs` 로 옮기고** `build-plan` 은 import + 재export(테스트 호환 1줄). 데몬·`risk.mjs` 가 같은 함수를 쓴다. ⛔ 사본 금지 · ⛔ `capitalBucket` 없는(옛·null) 포지션을 월간 보유로 재분류하지 마라.

| 위치 | 현행 | 변경 |
|------|------|------|
| `build-plan.mjs` 빈 슬롯(6) | `slots = params.maxPositions − holdings.length` | `satSlots = (isValidRegimeMax ? capitalPlan.regimeMaxPositions : 0) − satHeld` (원천은 R3b) · `coreSlots = isValidCoreMax ? coreMax − coreHeld : 0` (`satHeld`·`coreHeld` = `positionBucket` 별 보유 수 · `isValidCoreMax` = `Number.isInteger(coreMax) && 1 ≤ coreMax ≤ TOP_N`) |
| 같은 곳 조기 종료 | `!(slots > 0)` → emptyPlan | `!(satSlots > 0) && !(capitalPlan.coreBudgetKRW > 0 && coreSlots > 0)` → emptyPlan. 문구 `빈 슬롯 없음 (단기 매매 상한 P / 보유 S · 월간 보유 상한 M / 보유 C)` (P = `capitalPlan.regimeMaxPositions` 원값) |
| 코어 루프(7-C) 중단 | `priced.length >= slots` | 이 루프가 담은 코어 수 `>= coreSlots` |
| 코어 루프 진입 | `monthly.top.length > 0 && coreBudgetKRW > 0` | 위 조건 `&& coreSlots > 0` (BX 결 · `coreSlots` 가 0 이면 KIS 0건) |
| 새틀라이트 루프(7-E) 중단 | `priced.length >= slots` | 이 루프가 담은 단기 매매 수 `>= satSlots` |
| `allocateCandidates` | `accepted.length >= regimeMaxPositions` (전체) | 인자에 `coreMaxPositions` 추가 · **단기 매매 채택 수 `>= regimeMaxPositions`** → `REGIME_MAX_POSITIONS` · **월간 보유 채택 수 `>= coreMaxPositions`** → 신규 `CORE_MAX_POSITIONS` · 비수치는 0(= 그 몫 전부 제외 · fail-closed) |
| `PLAN_SKIP_REASON` | — | `CORE_MAX_POSITIONS: '월간 보유 상한'` 추가(선언 위치는 `REGIME_MAX_POSITIONS` 바로 뒤) |
| `computeCapitalPlan` | — | 입력 `coreMaxPositions`(= `settings.core_max_positions` 원값) · 출력 스냅샷 `coreMaxPositions: Number.isFinite(v) ? v : 0` (⛔ `Number(v)` 세탁 · `regimeMaxPositions` 와 같은 규약) |
| `apply-plan.mjs` 후보 수 | `candidates.length > regimeMaxPositions` → 거부 | **단기 매매 후보 수** `> regimeMaxPositions` → 거부 · **월간 보유 후보 수** `> coreMaxPositions` → 거부 |
| `apply-plan.mjs` 스냅샷 검증 | — | `coreMaxPositions`: **필드가 있으면** `intIn(1, TOP_N)` · **없으면** 월간 보유 후보가 1건 이상일 때만 거부(*"월간 보유 후보가 있는데 coreMaxPositions 가 없다"*). 이유: 휴면 LLM 경로의 미설정 템플릿(코어 0건)을 깨지 않는다. 룰 경로는 항상 싣는다 |
| `risk.mjs::evaluateEntry` | `portfolio.positionsCount >= regimeParams.maxPositions` | `bucket = positionBucket(candidate)` · `cap = bucket === 'core' ? regimeParams.coreMaxPositions : regimeParams.maxPositions` · `held = portfolio.holdings.filter(h => positionBucket(h) === bucket).length` · **`if (!Number.isInteger(cap) \|\| held >= cap) return null`** (fail-closed — 비정수 상한은 진입 0) · `positionsCount` 인자는 제거(소비자 0) |
| `daemon.mjs::currentRegimeParams` | `{ maxPositions, allowNewEntry }` · 폴백 `maxPositions: 0` | 정상 경로에 `coreMaxPositions: settings.core_max_positions` · **폴백에도 `coreMaxPositions: 0` 을 명시**(`...base` 상속 금지 — ④ 7회차 Z6 와 같은 이유) |
| `daemon.mjs` portfolio 조립(~931) | `{ positionsCount, holdings }` | `{ holdings }` (센 수는 `evaluateEntry` 가 holdings 에서 낸다) |
| GUI·웹 `operatingRules.ts` 주석 · `daemon.d.ts`·`frontend/src/lib/types.ts`·`gui/main/operatingRules.ts` 주석 | *"피제수는 계좌 전체 보유 수(코어 포함)"* | *"피제수는 단기 매매 보유 수(월간 보유 제외)"* |
| 카드 2벌(`OperatingRulesCard.tsx` GUI·웹) | 각주·title(아래 R6) | R6 문구로 **두 트리 바이트 동일** |
| `.claude/agents/trade-strategist.md:95` | *"후보 수 ≤ regimeMaxPositions"* | *"단기 매매(`capitalBucket: satellite`) 후보 수 ≤ regimeMaxPositions"* (세 곳 규약 · LLM 경로 휴면이지만 문구가 거짓이 된다) · 56행은 **그대로**(0/100 저장 시 *"초안 먼저"* 로 거부하는 보수 방향) |

### R3b. 빈 슬롯 원천 통일 (판정 11 · `BY-A` 같은 커밋)

1. **원천:** 국면 동시보유 상한은 네 위치 모두 `settings.<regime>_max_positions` 다 — `build-plan` 빈 슬롯(신규) · `allocateCandidates`(기존) · `apply-plan` 단기 매매 후보 수(기존 · 스냅샷 `capitalPlan.regimeMaxPositions`) · 데몬 `currentRegimeParams.maxPositions`(기존). `build-plan` 은 **`resolveActiveStrategies(...).regimeMaxPositions` 를 한 번 읽어 `computeCapitalPlan` 에 넘긴 그 스냅샷**(`capitalPlan.regimeMaxPositions`)으로 빈 슬롯을 계산한다 — ⛔ 판독 사본을 새로 만들지 마라(같은 값이 `allocateCandidates`·`apply-plan` 으로 간다).
2. **부재·손상 (3지점 연쇄 그대로 · ⛔ 고치지 않는다):**
   - 부재 → `loadSettings::intOrKeep` 가 `MAX_POSITIONS_DEFAULT`(5/3/2 · 옛 상수와 같은 값)로 승계 → 현행과 같은 숫자.
   - 손상 → 원값이 스냅샷에 실린다. 빈 슬롯 계산은 `isValidRegimeMax = Number.isInteger(v) && 0 ≤ v ≤ 100` 일 때만 그 값을 쓰고 **아니면 0**(= 단기 매매 신규 0 · 안전 방향 · 시세 조회 0). ⛔ 상수(5/3/2)로 대체하지 마라 — 그게 *"안전하게 고치면 완화"* 함정이다. 유한한 손상(150)은 `apply-plan intIn(0,100)` 이 계획 전체를 거부한다(기존 동작).
   - 활성 전략 0(설정 판독 실패·빈 배열) → 지금처럼 빈 슬롯 계산 **전에** emptyPlan(5단계)으로 끝난다. ⚠️ **단, 설정 판독 실패(`loadSettings`→null)인 날은 그 빈 계획도 `apply-plan` 이 `coreMaxPositions: 0` 으로 거부해 2단계 실패(exit 1 + 알림 1건)로 끝난다** — 2026-10-11 리뷰 권고 판정 (a) 수용: 매매 결과(신규 진입 0)는 같고, `plan-<오늘>.json` 이 없어 `TODAY_PLAN` 이 걸리지 않으므로 설정을 고친 뒤 수동 2단계 재실행이 가능하다(데몬은 재기동 전까지 진입 0). 2단계 재시도 경로가 없어 알림 반복 없음.
3. **`regimeMaxPositions` 와 `allocateCandidates` 의 관계:** 빈 슬롯이 이미 *"상한 − 단기 매매 보유"* 로 잘라 주므로 `allocateCandidates` 의 *"채택 수 ≥ 상한"* 검사는 **방어선으로 그대로 둔다**(LLM 경로·순서 변경 대비 · 지우지 마라).
4. **`regime.json params.maxPositions` 의 남는 역할:** `build-plan` 에서 **소비자 0**. 필드는 `decide-regime` 이 계속 쓴다 — ARCHITECTURE §4.1 스키마 · 데몬 `paramsFor` 폴백 베이스(거기서도 `maxPositions: 0` 으로 덮인다) · 에스컬레이션 에이전트의 참고 정보. ⛔ 필드를 지우거나 상수를 바꾸지 마라(스키마 변경 · 범위 밖). ARCHITECTURE §4.1 표 아래에 *"`params.maxPositions` 는 판정 원천이 아니다 — 원천은 `settings.<regime>_max_positions`"* 1줄을 더한다.
5. **일치 확인:** 데몬은 부팅 시 settings 를 1회 읽고, `build-plan` 은 2단계 실행 시 읽는다. GUI 매핑·자금 저장은 데몬·브리핑 가동 중 409 라(`blockedNow`) 같은 날 두 값이 갈라지는 경로는 *데몬 정지 → 저장 → 재기동 전 2단계* 뿐이고, 그때도 데몬이 부팅하며 새 값을 읽는다.

**불변식:** 위 표의 어느 한 줄이라도 빠지면 *"계획은 담는데 데몬이 거부"*(또는 반대)가 된다 → **같은 커밋**이고 `G-BY2`·`G-BY4`·`G-BY6`·`G-BY7` 이 각 위치를 값으로 잰다.

### R4. 월간 보유 종목당 예산과 20% 상한(`AC`)

1. `build-plan` 순수 함수 `corePerNameBudgetKRW(coreBudgetKRW, coreMaxPositions)` = `Math.floor(coreBudgetKRW / coreMaxPositions)` · `coreMaxPositions` 가 `1~TOP_N` 정수가 아니면 `null` → 코어 루프에 들어가지 않는다(0 나누기·NaN 차단 · 계획은 `apply-plan` 이 어차피 거부). 7-C 의 `perName` 이 이것을 쓴다 · `/ TOP_N` 은 소스에서 사라진다.
2. **20% 조합 규칙:** 종목당 비중 = `core_pct / core_max_positions` %. 허용 조건 **`core_pct ≤ MAX_POSITION_SIZE_PCT × core_max_positions`** (= `core_pct ≤ 20 × 상한`). 예: 상한 1 → 20% 까지 · 2 → 40% · 3 → 60% · 4 → 80% · 5 이상 → 100% 까지.
3. 층별 방어(⛔ 어느 층도 값을 고치지 않는다 · ⛔ clamp):
   - **GUI 저장**(`validateCapital` · `BY-B`): 위 조건 위반 → 거부(`PER_NAME_CAP`).
   - **`apply-plan`**: 기존 `AC` 종목당 상한 검사가 그대로 잡는다(`floor(floor(base·c/100)/m) ≤ floor(base·20/100)` ⇔ `c ≤ 20m` 일 때 성립) → 손편집 위반은 **계획 전체 exit 1**(`AC` 와 같은 결 · *"잘못된 설정으로 매매하느니 그날 안 한다"*). 코드 변경은 **주석만**(518~519행 *"floor(coreBudgetKRW / TOP_N)"* → *"floor(coreBudgetKRW / coreMaxPositions)"* · 버킷으로 가리지 않는 이유는 그대로).
   - `build-plan` 에는 사전 거부를 **넣지 않는다**(마지막 게이트를 사본으로 만들지 않는다).
   - ⛔ `MAX_POSITION_SIZE_PCT` 의 새 선언 금지 — `validateCapital` 은 같은 파일의 기존 상수를 쓴다(`G-AC2` 의 *"정확히 2벌"* 유지).

### R5. 다이얼 저장 — 검증·잠금 (`BY-B` · `gui/main`)

1. **저장 주체:** 새 IPC `strategies:capital`(채널 이름은 기존 `CHANNELS` 규약) → `saveCapital(roots, payload)`:
   1. `blockedNow(roots)` — 데몬·브리핑 가동 중이면 409(매핑 저장과 **같은 잠금** · 판정 ⓒ 의 답: *가동 중 편집 불가* · 데몬은 부팅 시 settings 를 캐시한다).
   2. `validateCapital(input, { locked = MONTHLY_DIAL_LOCKED } = {})` — 아래 순서로 첫 실패를 `{ ok:false, code, error }` 로 낸다:

      | 순서 | code | 조건 | 에러 문구(그대로) |
      |---|------|------|------|
      | 1 | `SHAPE` | `core_pct`·`satellite_pct` 가 0~100 정수가 아님 | `비중은 0~100 정수여야 합니다.` |
      | 2 | `SUM` | `core_pct + satellite_pct !== 100` | `합이 100 이 아닙니다 (현재 ${합})` |
      | 3 | `MAX_RANGE` | `core_max_positions` 가 `1~CORE_MAX_POSITIONS_LIMIT` 정수가 아님 | `월간 보유 상한은 1~${LIMIT} 정수여야 합니다.` |
      | 4 | `PER_NAME_CAP` | `core_pct > MAX_POSITION_SIZE_PCT × core_max_positions` | `월간 보유 ${c}% ÷ ${m}종목 = 종목당 ${c/m}% — 종목당 상한 ${20}% 를 넘습니다. 상한을 늘리거나 비중을 줄이세요.` (`c/m` 은 소수 1자리 내림 표기) |
      | 5 | `LOCKED` | `locked && core_pct > 0` | `월간 보유 비중은 리밸런싱 탈락 매도(후보 CA)가 구현될 때까지 0% 만 저장할 수 있습니다.` |

   3. 통과 → `writeCapital(dataRoot, { core_pct, satellite_pct, core_max_positions })` — `writeMapping` 과 같은 **병합 쓰기**(그 3키만 갱신 · 나머지 보존 · 원자적 rename · 파일 부재면 실패 — 시딩 선행).
2. `writeMapping` 은 지금처럼 `{ ...current, ...mapping }` 병합이라 `core_max_positions` 를 보존한다 — `G-BY14` 가 잠근다.
3. **잠금 플래그:** `gui/main/strategyFile.ts::MONTHLY_DIAL_LOCKED = true` **한 곳**. 렌더러는 IPC 읽기 결과(`capital.locked`)로 받는다(⛔ 렌더러 사본). **해제는 `CA` 커밋에서만** — 그 커밋이 `false` 로 바꾸고 `G-BY13` 의 단언을 함께 고친다. ⛔ 엔진 쪽 차단은 두지 않는다 — 판정 8 의 문면은 *저장 금지*이고, 손편집 경로(② 이후 공식 경로였다)를 지금 막으면 기존 동작이 바뀐다. 손편집으로 0 초과가 들어 있으면 화면이 경고한다(R7-5).
4. **읽기 IPC 확장:** `StrategiesState` 에 `capital: { raw: { core_pct, satellite_pct, core_max_positions } (파일 원값 · 타입 unknown 그대로), display: { corePct, satellitePct } | null, verdict: { ok, code, error }, unset: boolean, locked: boolean, limit: CORE_MAX_POSITIONS_LIMIT, perNameCapPct: MAX_POSITION_SIZE_PCT }`.
   - `unset` = 두 값이 모두 `0` 이거나 모두 부재 → `display = { 0, 100 }` · `verdict = { ok:true }` (판정 6 · 빨강 아님).
   - 그 밖 → `display` = 두 값이 정수면 원값, 아니면 `null` · `verdict = validateCapital(raw-with-core_max-default)` (부재 `core_max_positions` 는 10 으로 본다 — `loadSettings` 와 같은 승계).
5. **검증 IPC:** `strategies:capital-validate`(payload → `validateCapital` 결과). 렌더러는 입력 변경마다 이것으로 빨강을 정한다 — **규칙 구현은 main 한 벌**(렌더러에 산식 사본 금지).

### R6. 운용 원칙 카드 문구 (`BY-A` · 두 트리 바이트 동일 · `G-Z11` 갱신)

- **title(신):** `이 국면일 때 단기 매매 보유 종목 수가 이 값에 도달하면 단기 매매 신규 진입이 멈춥니다 (월간 보유 제외)`
- **각주(신):** `전략 정원은 그 전략 하나에 배정되는 종목 수이고, 국면 동시보유 상한은 그 국면일 때 단기 매매 보유 종목 수의 상한입니다(월간 보유는 따로 셉니다) — 정원의 합이 상한보다 커도 상한에 도달하면 신규 진입이 멈춥니다.`
- `G-Z11` 의 `CAP_TITLE`·`FOOTNOTE` 상수를 위 문장으로 바꾼다. 나머지 단언(`최대 보유` 0건 · `전략 정원` 1건 · `국면 동시보유 상한` 1건)은 **그대로** — ⚠️ 카드 문구에 *"월간 보유 최대 보유"* 같은 표현을 넣으면 `최대 보유` 0-카운트가 빨개진다.

### R7. 다이얼 UI (`BY-B` · `dashboard-designer`)

1. **자리:** GUI **전략 탭(`StrategiesView`) 맨 위 섹션 `자금 배분`** — 새 탭·카드를 만들지 않는다(탭 규약 · 기존 탭 안 섹션). 웹 변경 없음.
2. **부품:** `gui/renderer/src/shared/components/Dial.tsx` 1개(⛔ 사본 · BY-2 가 그대로 쓴다). API 는 **구간 배열**:
   `segments: { value: number; color: string; label: string }[]` (합 100 · 12시에서 시계 방향 순서) · `onChange(values: number[])`. 시침 = 인접 구간의 경계 → 구간 N 개면 시침 N−1 개. BY 는 `[월간 보유(빨강), 단기 매매(회색)]` → 시침 1개. 이 이상의 일반화(색 자동 배정·라벨 배치 옵션 등)는 만들지 않는다.
3. **조작:** 정수 1% 단위(각도 3.6°). 드래그는 pointer 이벤트(`setPointerCapture`) · 시침은 **이웃 시침을 넘지 못한다**(입력 제약 · 저장값 clamp 아님). **입력칸**: 월간 보유 % 1칸(정수 0~100 · 범위 밖 키 입력은 받지 않는다) + 단기 매매 % 는 `100 − x` 읽기 표시. 다이얼 ↔ 입력칸 양방향.
4. **접근성:** 시침마다 `role="slider"` · `tabIndex=0` · `aria-label`(`월간 보유 비중`) · `aria-valuemin/max/now` · `aria-valuetext`(`월간 보유 30% · 단기 매매 70%`) · 키: `←/↓` −1 · `→/↑` +1 · `PageDown/PageUp` ∓10 · `Home/End` 최소/최대. 포커스 링 표시.
5. **표시 규칙(판독값 → 화면):**
   - `unset` → 0/100 · 빨강 없음.
   - `verdict.ok` → 정상 표시.
   - `verdict.code` ∈ {`SHAPE`,`SUM`,`MAX_RANGE`,`PER_NAME_CAP`} → **원값 그대로**(정수가 아니면 입력칸에 원문 문자열) · 해당 입력칸 **빨강** · 에러 문구 1줄. 합 ≠ 100 이면 다이얼은 빨강 = `core_pct`, 회색 = `satellite_pct`, 나머지는 빈 배경으로 그린다(정수가 아니면 다이얼은 빈 원).
   - `verdict.code === 'LOCKED'`(파일에 손편집 0 초과) → 빨강이 아니라 **경고 줄**: `월간 보유 ${c}% 가 파일에 설정돼 있습니다 — 리밸런싱 탈락 매도(후보 CA)가 아직 없어 한 번 산 종목이 손절(−8%)·일일 손실 청산 전까지 팔리지 않습니다. 0% 로 저장하면 꺼집니다.`
   - 잠금 중에는 섹션에 상시 안내: `월간 보유는 리밸런싱 탈락 매도(후보 CA)가 구현될 때까지 0% 로만 저장됩니다.` 다이얼·입력칸은 **조작 가능**(미리보기) — 저장 시 main 이 `LOCKED` 로 거부한다.
   - **사용자가 다이얼·입력칸을 조작하는 순간** 값은 `(x, 100 − x)` 쌍이 된다(사용자 행위이므로 *"조용한 보정"* 이 아니다). 열기만 해서는 값이 바뀌지 않는다.
6. **월간 보유 상한 입력칸:** 라벨 **`월간 보유 상한(종목 수)`** · 정수 · `1~limit` 밖 키 입력은 받지 않는다(판정 5 입력 단계 차단 · `limit` 은 IPC 값). 파일 원값이 범위 밖이면 원값 + 빨강. 힌트: `종목당 예산 = 월간 보유 예산 ÷ 이 값 · 기본 ${limit} · 종목당 ${perNameCapPct}% 를 넘는 조합은 저장되지 않습니다.`
   - ⚠️ 라벨에 `최대 종목 수` 를 쓰지 마라(`G-Z11 ⓓ` 0-카운트) · `국면 상한` 부분문자열 금지(같은 게이트).
7. **저장 버튼:** 매핑 저장과 같은 잠금 표시(데몬·브리핑 가동 중 비활성 + 사유). 성공 문구: `저장했습니다 — 다음 장전 편성(2단계)과 다음 데몬 기동부터 쓰입니다.` (⛔ 시각 리터럴 금지 — `AG` 조항)
8. **색:** 빨강·회색은 기존 테마 변수에서 고른다(3테마 원문은 두 `index.css` 소유) · GUI 는 `--space-*` 없음(rem 직접값).

### R8. 이름 교체 (`BY-B`)

1. **바꾸는 곳 = 사용자에게 보이는 문자열만:** `gui/renderer/src/**` 의 JSX 텍스트·title·문구 상수 · `frontend/src/**` 같은 범주(현재 해당은 R6 뿐) · 텔레그램 발송 문자열 2곳(`scripts/core-monthly.mjs` 실패 알림 *"월간 코어 편성 실패"* → *"월간 보유 종목 선정 실패"* · `gui/main/postmarket.ts:255` *"코어 편성"* → *"월간 보유 편성"*) · `DaemonControl.tsx` 의 *"코어 편성"* 3곳 → *"월간 보유 편성"*.
2. `StrategiesView.tsx`: *"코어 전략"* 섹션 → *"월간 보유 전략"* · 배지 *"코어"* → *"월간 보유"* · *"③ 월간 팩터 코어 · GUI 편집 대상 아님"* → *"월간 보유(③ 월간 팩터) · GUI 편집 대상 아님"* · *"새틀라이트"* → *"단기 매매"* 전부(섹션 제목 *"국면별 단기 매매 매핑"* 등). ⚠️ `G-Z11 ⓓ` 의 `summaryLabel}>정원<` **2건 유지**(월간 보유 카드 + 전략 목록).
3. `gui/main/strategyFile.ts` 의 **사용자에게 나가는 에러 문구**(`take_profit_2_pct: 새틀라이트 전략은…` · `…코어 전략입니다 — 새틀라이트 목록에…`)도 새 이름으로. ⛔ 같은 파일의 `최대 종목 수`(`position_size_pct` 에러)는 **건드리지 않는다**(`G-Z11 ⓓ` 비범위 · AE 결정).
4. `shared/glossary.json` — 새 그룹 `{ id: "capital", title: "자금 배분" }` + 항목 2개:
   - `short-term-trading` · term `단기 매매` · aka `["새틀라이트", "satellite", "capitalBucket: satellite"]`
   - `monthly-holding` · term `월간 보유` · aka `["코어", "core", "capitalBucket: core", "core-monthly-factor"]`
   - `short`/`body` 는 **무엇을 하는 기능인가**까지만(운영규칙 9 · `test-glossary` 자문 표현 검사) · 월간 보유 body 에 *"월초 팩터 상위 종목을 월간 보유 상한까지 · 손절 −8% · 익절선·트레일링 없음 · 리밸런싱 탈락 매도는 후보 CA 전까지 미구현"* 사실을 적는다 · `source`: `③ 아카이브 스펙 §4.5 · BY 스펙`.
5. **완료 판정:** `gui/renderer/src`·`frontend/src` 의 `.tsx` 에서 **주석을 걷어낸 본문**의 `새틀라이트`·`코어` 0건(`G-BY16`).

---

## 4. 불변식

- 손절 우선(§6.1) · 손절선 하향 금지 — 이 스펙은 청산 경로를 건드리지 않는다.
- **다이얼 잠금 중 매매 동작 = 현행.** 근거: `core_pct` 가 0(또는 0/0)이면 `coreBudgetKRW = 0` → 코어 루프 미진입(BX) → 월간 보유 포지션이 생기지 않는다 → `satHeld = holdings.length` 라 단기 매매 판정이 현행과 같다. `0/100` 저장은 `unsetFallback` 과 **같은 숫자**를 낸다(`coreBudget 0 · satelliteBudget = base · coreExposureCap 0 · regimeSatelliteCap = min(base, 노출상한)` — `apply-plan` 정상 분기 산식도 통과).
- 어떤 층도 설정값을 고치지 않는다(⛔ clamp · ⛔ 기본값 복귀 · ⛔ `Number(v) || 0`). 부재만 승계한다.
- 몫의 정의는 `positionBucket` 한 벌 · `TOP_N` 원천 한 벌(사본 2벌은 게이트로 동치).
- 미러 settings push 는 PATCH 그대로 · 새 컬럼 가드는 컬럼 단위 생략.
- DOWNTREND 신규 진입 금지는 몫과 무관하게 유지.

### 4.1 잠금 중에도 현행과 달라지는 지점 (명시)

| # | 지점 | 언제 드러나나 | 판단 |
|---|------|---------------|------|
| D1 | `capitalBucket: 'core'` 포지션이 **이미 있으면** 국면 최대 종목 수에서 빠진다 | 과거 손편집으로 코어를 켰던 설치뿐 — 착수 실측 ① 로 0건 확인 | 의도된 변화(요청 3축 그 자체) |
| D2 | 손편집 `core_max_positions` 손상(0·11·"5"·2.5)이면 **계획 전체 거부** | 손편집뿐(시딩은 10) · GUI 가 빨강으로 보인다 | 수용 — `regimeMaxPositions`·`regimeExposurePct` 와 같은 규약(*손상은 마지막 게이트가 거부*). **settings 판독 실패(파일 null)도 같은 결과 — 2단계 exit 1**(R3b-2 셋째 항목 · 2026-10-11 리뷰 판정 (a)) |
| D3 | `evaluateEntry` 가 비정수 상한에서 진입 거부(현행은 `"abc"` 면 비교가 false 라 통과) | 계획이 이미 `apply-plan` 을 지났으므로 사실상 미도달 | 조임 방향만 |
| D4 | 0/0 사용자가 GUI 에서 한 번 저장하면 파일이 `0/100` 이 되고 `SETTINGS_UNSET`(info) 경고가 더 이상 안 뜬다 | 첫 저장 이후 | 매매 숫자 동일 · 표시만 |
| D5 | 배포 첫날 08:00 동기화가 settings 묶음 `unsyncable` 1회(R2-4) | 원격 v26 인 첫 아침 | 수용 · 데몬 부팅 뒤 해소 |
| D6 | `CA` 해제 뒤 코어 루프의 KIS 시세 조회 상한이 `slots`(≤5) → `coreSlots`(≤10) | 잠금 중 0 | §6 토큰·비용 |
| D7 | 🚨 **GUI 에서 국면 상한을 상수보다 올려 둔 설치는 배포 다음 거래일부터 2단계가 더 많이 담는다.** 지금은 빈 슬롯이 상수(5/3/2)로 잘려 데몬 상한(settings)까지 못 갔다 — 실효 상한이 상수였다. **이 PC(LHJ2-PC) 리포 데이터 루트 실측(2026-10-11):** `uptrend 9`·`sideways 6`·`correction 2`(상수 5/3/2) → 상승장 최대 5 → **9종목**, 횡보장 3 → **6종목**. 돈의 상한은 그대로다(`regimeSatelliteCapKRW` = min(단기 매매 몫, 노출 상한) · 종목당 20% · 주문가능현금) — 늘어나는 것은 **종목 수와 그만큼의 2단계 KIS 시세 조회(최대 +4건/일)** | 배포 다음 2단계 | 판정 11 로 수용 · ⚠️ 배포 전 §9 Q1 확인 |
| D8 | GUI 에서 상수보다 **내려 둔** 설치는 계획 후보가 줄어든다(지금은 `allocateCandidates` 가 *신규 수*만 세어 보유를 더하면 상한을 넘는 계획이 나왔고 데몬이 진입 시점에 막았다). 데몬의 실효 진입 수는 같고, **어느 후보가 들어갈 수 있는지가 우선순위 상위로 좁아진다** | 배포 다음 2단계 | 조임 방향 |

### 4.2 수용된 잔여 (판정 10)

- **하락장 월간 보유 축소 경로 없음.** `Y-2`(§9 월중 배율 축소 매도)가 미배선이라 국면이 DOWNTREND 로 바뀌어도 보유 중인 월간 보유 종목은 배율 0.5 로 줄지 않고 **진입가 −8% 손절 또는 일일 손실 청산까지 버틴다**(신규 진입은 막힌다). 다이얼 해제 조건이 아니다 — `CA` 이후에도 남으며 `Y-2` 후보가 소유한다.

---

## 5. 후보 `CA` 와의 연결 (해제 규약)

- 잠금 원천: `gui/main/strategyFile.ts::MONTHLY_DIAL_LOCKED = true` (R5-3).
- **해제 = `CA` 구현 커밋 안에서** `false` 로 바꾸고 `G-BY13` 의 기대값을 함께 뒤집는다. ⛔ 별도 커밋으로 먼저 풀지 마라 · ⛔ `CA` 스펙 승인만으로 풀지 마라(구현·리뷰·커밋이 끝이다 — 워크플로우 D 5번).
- 잠금 중 화면 문구 3종(R5-1 `LOCKED` 에러 · R7-5 경고 줄 · 상시 안내)은 해제 커밋에서 함께 지운다(`G-BY13` 이 문구 존재를 플래그와 묶어 잰다 — 플래그 `false` 인데 안내가 남으면 빨강).
- `Y-2` 는 해제 조건이 **아니다**(판정 10 · 잔여는 §4.2).

---

## 6. 토큰 · 비용 영향

- **LLM 호출 증감: +0회/일** (룰·UI·설정만).
- **KIS:** 잠금 중 월간 보유 축 **+0**. 단 R3b(D7)로 국면 상한을 상수보다 올려 둔 설치는 2단계 단기 매매 시세 조회가 늘어난 빈 슬롯만큼 늘 수 있다(이 PC 실측값 기준 최대 +4건/일 · guest 칸 안 · 사용자가 GUI 로 이미 고른 값의 귀결이라 제0원칙 신규 승인 대상 아님 — 판정 11). `CA` 해제 후 월간 보유 미소비 날에만 코어 루프 시세 조회 상한이 최대 +5건(≤ `TOP_N − 기존 slots`) · BG-2 guest 칸 안 · 한도 내라 제0원칙 승인 대상 아님(예상) — `CA` 기획 때 재확인.
- Supabase: 컬럼 1개 · 행 1개(`settings`) — 비용 0.

---

## 7. 배정 · 커밋 분할

| 커밋 | 작업 | 담당 |
|------|------|------|
| **`BY-A`** (리스크 · 먼저) | R1 상수·`loadSettings`·시딩 백필 · R2 마이그레이션·`settingsRow`·스키마 상수 · R3 표 전부(`positionBucket` 이동 포함) · R3b 빈 슬롯 원천 통일 + ARCHITECTURE §4.1 1줄 · R4-1 `corePerNameBudgetKRW` · `apply-plan` 주석 · R6 카드 문구 2벌 + `G-Z11` 상수 · `trade-strategist.md:95` · 기존 게이트 픽스처 갱신 · `G-BY1~11` · 문서(ARCHITECTURE §4.1 표 아래 1문단 *"국면 최대 종목 = 단기 매매 보유만 · 월간 보유 상한 별도"* · SystemDesign 의 settings 키 서술 위치(grep `core_pct`) 1줄) · `CLAUDE.md` 재발 방지 1줄(아래) | `trading-engineer` |
| | 리뷰(차단 등급 전부 · 특히 `order:` `money:` `guess:` `race:`) | `code-reviewer` |
| **`BY-B`** (UI · `BY-A` 뒤) | R5 `validateCapital`·`writeCapital`·`MONTHLY_DIAL_LOCKED`·`CORE_MAX_POSITIONS_LIMIT`·IPC 3종(read 확장·save·validate)·preload·타입 | `trading-engineer` |
| | R7 `Dial` 부품 · `StrategiesView` 자금 배분 섹션 · R8 이름 교체(GUI·텔레그램 2곳·glossary) | `dashboard-designer` |
| | `G-BY12~16` · `npm --prefix gui run build:renderer`·`build:main` 통과 · `frontend` `npx tsc --noEmit` | 각 담당 |
| | 리뷰 | `code-reviewer` |
| 사용자 요청 시 | 커밋·배포(두 PC 같은 날 설치본 갱신 — `BB`·`BT` 조항) | `git-release-manager` |

**`CLAUDE.md` 재발 방지 1줄(BY-A 커밋에 포함):**
`⛔ 국면 최대 종목 수에 월간 보유(capitalBucket core)를 다시 세지 마라 · 빈 슬롯 원천을 regime.json 상수로 되돌리지 마라(원천은 settings.<regime>_max_positions · 손상은 0 이지 상수가 아니다) (BY) — 판정 위치는 build-plan 빈 슬롯·allocateCandidates·apply-plan 후보 수·risk.mjs evaluateEntry·카드 문구 다섯 곳이고 한 곳만 되돌리면 계획은 담는데 데몬이 거부한다 · 몫의 정의는 engine/state.mjs::positionBucket 하나.`

**착수 실측 (구현 전 · 각 몇 분):**
1. 두 PC 의 `state/positions.json`·`positions.dryrun.json` 에 `capitalBucket: "core"` **0건**(D1 전제).
2. `supabase/migrations/` 최대 번호(오늘 `0026`) — 커밋 시점에 다시 본다.
3. 데몬 부팅 순서: `ensureSchema`(마이그레이션 적용) → 스키마 버전 갱신 → R2-7 push 게이트 순인지(R2-4 첫날 거동 확인).
5. **국면 상한이 상수와 다른 설치 (D7 · ⛔ 판독만 · 수정 금지).** 각 데이터 루트의 `state/settings.json` 에서 `<regime>_max_positions` 3값을 읽어 5/3/2 와 대조한다 — 리포 루트(✅ 2026-10-11 LHJ2-PC: **9/6/2**) · 이 PC 설치본 데이터 루트 · mini_pc(리포·설치본). 결과는 배포 전에 사용자에게 보고한다(§9 Q1).
4. `test-gate` 에서 `positionsCount` 로 상한을 잰 픽스처 목록(약 286·916행 부근) — holdings 배열로 갈아 끼운다. ⛔ 단언을 약화하지 마라(빈 holdings + 큰 `positionsCount` 로 `null` 을 기대하던 단언은 **실제 holdings N건**으로 같은 `null` 을 재현).

---

## 8. 발견

(옛 발견 1 — 빈 슬롯 두 원천 — 은 판정 11 로 `BY-A` 범위 R3b 에 들어갔다.)

---

## 9. 남은 사용자 판정

1. **D7 의 숫자 확인 (판정이 아니라 확인).** 이 PC 리포 데이터 루트의 국면 상한은 **상승장 9 · 횡보장 6**이다. 배포 다음 거래일부터 이 값이 그대로 실효 상한이 된다(지금 실효는 5·3). 의도한 값이면 그대로 두고, 아니면 배포 **전에** GUI 전략 탭에서 내린다 — 코드는 어느 쪽이든 같다. 설치본·mini_pc 값은 착수 실측 5 에서 확인해 함께 보고한다.
   ✅ **사용자 확인 (2026-10-11): 9 · 6 · 2 는 의도한 값 — 그대로 둔다.** 설치본·mini_pc 값이 이와 다르면 착수 실측 5 결과로 다시 보고한다.
   ✅ **착수 실측 5 결과 (2026-10-11):** 회사 PC 리포·설치본 데이터 루트 모두 9·6·2 · mini_pc 리포 9·6·2(mini_pc 는 NSIS 설치본 없이 리포 GUI 로만 운영 — `%LOCALAPPDATA%\StockDaemon` 없음) · 세 파일 모두 `core_max_positions` 부재 → 시딩이 10 으로 채운다. 차이 0.
   📝 **BY-B 리뷰(2026-10-12 · 차단 0) 미반영 권고 2건 — 기록만:** ① R5-4 는 `unset`(0/0) 이면 무조건 `verdict ok` 라, `core_max_positions` 만 손상(50·`"5"`)된 파일은 화면에 빨강이 안 뜬다(R7-6 *"원값 + 빨강"* 과 문면 충돌) — 저장은 main 이 400 으로 거부하고 비중 0 이라 엔진 영향 0 · `CA` 해제 때 재판정. ② 장후 자동 패스의 `sync-state --sync` 가 `settings.json` 을 쓰는데 GUI 저장 잠금(`lockReason`)은 데몬·장전 브리핑만 본다 → 그 사이 자금 배분·매핑 저장과 lost-update 가능(BY-B 이전부터 있던 매핑 저장 공통 결함 · 별도 후보 판단 대상).

그 밖에는 없다(옛 Q1 `Y-2` 는 판정 10 으로 종결).

---

## 10. 게이트 초안 (`G-BY*` · ⛔ 판정은 exit code 로만 · 역주입으로 실제로 잡는지 확인)

**BY-A**
- **G-BY1** 상수 동치 — `TOP_N`(import) === `CORE_MAX_POSITIONS_DEFAULT`(import) === `strategyFile.ts` 소스의 `CORE_MAX_POSITIONS_LIMIT` 리터럴(정규식). 역주입: GUI 리터럴 9 → 빨강.
- **G-BY2** `evaluateEntry` 값 단언 — ⓐ 보유 core 2 + sat 1 · `maxPositions 2` · `coreMaxPositions 3` → 단기 후보 진입 · 월간 후보 진입 ⓑ sat 2 · `maxPositions 2` → 단기 후보 `null` · 월간 후보(`coreMax 1`, core 0) 진입 ⓒ `capitalBucket` 부재 후보 = 단기 ⓓ 상한 `"3"`·`NaN`·`undefined` → `null`. 역주입: `positionsCount` 판정 복원 → ⓐ 빨강.
- **G-BY3** 데몬 소스 grep — `currentRegimeParams` 의 **두 return** 모두 `coreMaxPositions` 포함 · 폴백 값 `0` · portfolio 조립에 `positionsCount` 0건. 함수 경계 구분자는 진짜 줄바꿈(Z-1 규약).
- **G-BY4** `allocateCandidates` — `[core×3, sat×3]` · `regimeMax 2` · `coreMax 2` → core 2·sat 2 채택 · 사유 `CORE_MAX_POSITIONS` 1 · `REGIME_MAX_POSITIONS` 1 · `coreMaxPositions` 누락 → core 전부 제외. 역주입: 합산 카운트 복원 → 빨강.
- **G-BY5** `corePerNameBudgetKRW` — `(1_000_000, 4)` → 250_000 · `(1_000_001, 3)` → 333_333 · `(x, 0)`·`(x, 11)`·`(x, "5")` → `null` + `build-plan` 소스에 `/ TOP_N` 0건 · 7-C 가 이 함수를 호출. 역주입: `TOP_N` 복원 → 빨강.
- **G-BY6** 빈 슬롯 순수 함수(빈 슬롯 계산을 `freeSlots({ regimeMaxPositions, coreMaxPositions, holdings })` 로 추출) — core 1 + sat 1 · max 2 · coreMax 3 → `{ satSlots 1, coreSlots 2 }`(현행식이면 0) · coreMax 손상 → `coreSlots 0`. 역주입: `holdings.length` 복원 → 빨강.
- **G-BY17** 빈 슬롯 원천(R3b) — ⓐ 값: `regimeMaxPositions 7` · sat 보유 5 → `satSlots 2` ⓑ 손상 `150`·`"5"`·`2.5`·`NaN`·`-1` → `satSlots 0`(⛔ 5/3/2 대체 없음) ⓒ `0` → `satSlots 0`(유효값) ⓓ 소스 grep: `build-plan.mjs` `main` 본문에 `params.maxPositions` **0건** · `freeSlots` 호출 인자가 `capitalPlan.regimeMaxPositions` ⓔ 통합: `STOCK_ROOT` 임시 루트에 `regime.json params.maxPositions 5` + `settings.uptrend_max_positions 7` + 단기 보유 5 + 후보 3건(시세 스텁) → 초안 후보 2건(현행 0건). 역주입: 빈 슬롯을 `params.maxPositions` 로 되돌림 → ⓐ·ⓓ·ⓔ 빨강 · 손상 시 상수 대체 주입 → ⓑ 빨강.
- **G-BY7** `apply-plan`(⚠️ `STOCK_ROOT` 임시 디렉터리 — CLAUDE.md 함정) — ⓐ sat 2 + core 2 · `regimeMax 2` · `coreMax 2` → 통과 ⓑ sat 3 → exit 1 ⓒ core 3 > `coreMax 2` → exit 1 ⓓ `coreMaxPositions` 0·11·`"5"`·2.5 → exit 1 ⓔ 필드 부재 + core 0건 → 통과 · 부재 + core 1건 → exit 1 ⓕ `corePct 30` · `coreMax 1` → 종목당 상한으로 exit 1. 역주입: 후보 수 합산 복원 → ⓐ 빨강.
- **G-BY8** 시딩·판독 — 부재 → 10 물질화 · 3 유지 · `"x"` 유지(고치지 않음) · `loadSettings` 부재 → 10 · 손상 → 원값 + stderr.
- **G-BY9** 미러·동기화 — `settingsRow` v(N−1) 키 없음 · vN 값 그대로 · 0·`"5"`·2.5 → 그 컬럼만 생략(다른 컬럼·`core_pct` 생존) · 15 → 싣는다 · ★ 시드 settings + vN 원격 행으로 `planConfig` → **status `ok`**(unsyncable 아님). 역주입: `settingsRow` 에서 키 제거 → ★ 빨강. `test-supabase-mirror` 스텁에 새 컬럼 반영.
- **G-BY10** 마이그레이션 파일 — 번호 = `CORE_MAX_SCHEMA_VERSION` · `add column if not exists core_max_positions int not null default <CORE_MAX_POSITIONS_DEFAULT>` · CHECK `>= 1` 존재 · 상한 CHECK 0건.
- **G-BY11** = `G-Z11` 갱신(R6 문장) + 카드 2벌 `코어 포함` 0건 · `(월간 보유 제외)` 1건.

**BY-B** (`gui/dist/main` 산출물 — `build:main` 선행 · COMMANDS 참조)
- **G-BY12** `validateCapital` — 잠금 해제 주입으로 ⓐ (20,80,1) ok ⓑ (30,70,1) `PER_NAME_CAP` ⓒ (30,50,10) `SUM` + 문구 `현재 80` ⓓ (0,0,10) `SUM`(저장은 0/0 을 쓰지 않는다) ⓔ (40.5,59.5,10) `SHAPE` ⓕ max 0·11·`"5"` `MAX_RANGE` · 기본(잠금)으로 (30,70,10) `LOCKED` · (0,100,10) ok · 거부 시 파일 무변경(쓰기 0회).
- **G-BY13** 잠금 — `MONTHLY_DIAL_LOCKED = true` 소스 grep + 안내 문구 3종이 존재(플래그와 문구의 정합을 함께 잰다). 주석: *"CA 커밋에서만 뒤집는다 — 이 단언도 그 커밋에서 함께 고친다."*
- **G-BY14** 병합 쓰기 — `writeCapital` 이 매핑 9필드·배열·단수 키 보존 · `writeMapping` 이 `core_max_positions`·`core_pct` 보존.
- **G-BY15** 다이얼 — `Dial.tsx` 에 `role="slider"`·`aria-valuenow`·키 6종 처리 · `gui/renderer/src` 전역에서 `role="slider"` 가 `Dial.tsx` 에만 · `StrategiesView` 가 `Dial` 을 import.
- **G-BY16** 이름 — `gui/renderer/src`·`frontend/src` 추적 `.tsx` 의 주석 제거 본문에 `새틀라이트`·`코어` 0건 · `core-monthly.mjs` 실패 알림·`postmarket.ts` 요약 줄에 `월간 보유` 포함·`코어 편성` 0건 · glossary 두 id 존재 + aka 에 옛 이름. 역주입: JSX 에 `코어` 1건 → 빨강.

---

## 11. 검증 방법

1. `node scripts/test-gate.mjs`(신규 `G-BY*` + 갱신 `G-Z11` 전부 ✅ · 역주입 각 1회 exit code 확인) · `node scripts/test-supabase-mirror.mjs` · `node scripts/test-operating-rules.mjs` · `node scripts/test-glossary.mjs` — 명령줄은 [`COMMANDS.md`](../COMMANDS.md).
2. `STOCK_ROOT=<임시> node --env-file=.env scripts/build-plan.mjs --candidates <픽스처> --dry-run` — 0/0 · 0/100 두 settings 로 **같은 `capitalPlan` 숫자**(unsetFallback 플래그·경고만 다름) · `coreMaxPositions: 10` 스냅샷.
3. `node engine/daemon.mjs --dry-run` 장외 부팅 — 기동 로그 정상 · 미러 push 에 `core_max_positions` 1건 · `[mirror]` 생략 로그 0건.
4. GUI(빌드 2종 통과 후 기존 Electron 종료 → 재실행): 0/0 파일 → 0%/100% 빨강 없음 · 30/50 손편집 → 원값 + 빨강 + 저장 시 *"합이 100 이 아닙니다 (현재 80)"* · 30/70 → 경고 줄 + 저장 `LOCKED` · 키보드만으로 시침 이동 · 상한 입력칸에 11 입력 불가.

**실측 대장 행 초안(커밋 시 🔬 ② 에 추가):**
| `BY-A` | 새 빌드 데몬 첫 부팅 뒤 원격 스키마 = 새 번호 · `settings.core_max_positions` = 10 · **다음 1단계 동기화 로그에 settings 묶음 `unsyncable` 없음**(첫날 08:00 1회는 R2-4 로 수용) | 이 스펙 R2-4 |

> ✅ **ⓐ 통과 (2026-10-12 · mini_pc 장후 자동 패스 `sync-state --sync` 15:52)** — `■ settings (id=1) 같음 · 결정 agree` · strategies 9종 전부 같음 · `{settings + strategies}` 기준 있음 · 상태 ok · `unsyncable`·`conflict`·push 건너뜀 0건. 원격 스키마 v27 · `core_max_positions` 10(10/12 오전 확인분). ⓑ ✅ **통과 (2026-10-12 · 사용자 스크린샷)** — 다이얼을 10% 로 조작 → 월간 보유 10 · 단기 매매 90 연동 · *"월간 보유 비중은 리밸런싱 탈락 매도(후보 CA)가 구현될 때까지 0% 만 저장할 수 있습니다"* 빨강 경고(저장 잠금 · 저장 안 함). → **종결·아카이브**(🔒 다이얼 잠금 해제는 `CA` 커밋 안에서 · §5).

> 투자 자문 아님. 모의투자 성과는 실거래를 보장하지 않는다.
