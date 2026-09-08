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
- `scripts/` — 에이전트용 CLI + 장전 룰(`premarket.mjs`) + 회귀 테스트 8종([`COMMANDS.md`](COMMANDS.md))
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

### 스펙 ⑤ 일간 전략 — **`S5` 청산선 파생 + 보유기간 상한 완료 · 리뷰 4바퀴(차단 1→1→1→0)** (2026-09-08)

스펙 [`WORK-2026-09-04-strategy-engine-05-daily-strategies.md`](WORK-2026-09-04-strategy-engine-05-daily-strategies.md)
의 **8세션 중 6세션 종결** (`S1`·`S2`·`S3`·`S3.1`·`S4`·`S5`). `S6`~`S7` 은 구현 0줄.
**매매 동작 0줄 변경** — `default-*` 에는 `deriveLines` 도 `maxHoldingDays` 도 없다. **KIS 호출 증감 0.**

**⚠️ 이 세션의 핵심은 구현이 아니라 리뷰 1·2·3바퀴가 *전부 같은 유형*으로 차단된 것이다.**
`applyDerivedLines` 의 L4(파생 적용 후 검사)에서 축이 하나씩 빠졌다 —
② `stop < minPrice` → ③ `tp > maxPrice` → ④ `stop < 현재가 < tp`.
**어느 축이든 위반하면 `apply-plan` 이 계획 *전체*를 `exit 1` 로 거부한다** = 후보 하나의 파생 때문에
그날 신규 진입이 0 이 된다. **2바퀴 누락은 개발 세션의 오판이었다** — 1바퀴에 리뷰어가 `maxPrice`
축을 함께 닫으라 했는데 `apply-plan` 의 `minPrice` 절만 보고 *"그 검사는 없다"* 로 반려했다.
3바퀴 리뷰어 진단: *"`ok()` 가 '스펙 L4 = `planCandidate` 검사' 에서 출발해 **축을 사후에 하나씩
붙여 온 것**이다. 정의를 고정하지 않으면 재발한다 — **스펙 개정 대상**이다."*

**⭐ 해결은 목록을 늘리는 게 아니라 노화를 게이트가 감지하게 만든 것이다** (10회차 기획자 판정).
- **§6.3.1.1 신설** — L4 완전집합 **5축**(거부 지점 · 도달 조건 · **비대상 목록**)이 정본이다.
  리뷰어 제안 문구(*"`apply-plan` 이 `push` 하는 조건 중 두 필드를 읽는 것 전부"*)는 **반려**됐다 —
  *"어디를 보고 만들어라"* 라서 **다음 세션이 또 재열거**하고, 재열거가 정확히 3번 실패한 작업이다.
- **`G-D58` ⓖ** — 파생이 **최대로 채택된** 계획을 **실제 `apply-plan` 에 spawn** 해 `exit 0`.
  **반증 확인: `apply-plan` 에 새 검사를 심자 *"L4 목록이 낡았다"* 로 정확히 실패했다.**
  → **사람이 목록을 다시 세지 않는다.**
- **`G-D58` ⓕ** — 5축을 축마다 한 케이스씩. **④ 는 `BREAKOUT` 픽스처로 재야 한다** —
  `quote = ref` 로 재면 **④ 가 ① 에 흡수돼 케이스가 공허해진다.**

**산출물 (파일 5개):**
- `scripts/build-plan.mjs` — **`applyDerivedLines` 신설**(순수 · export). 손절 `max`·익절 `min` 사영에
  4층 게이트. ⛔ **어느 층이 실패해도 파생만 버리고 후보는 살린다**(3회차 잔재를 되살리면
  `rsi2-pullback` 이 죽어 **S6 이후 CORRECTION 매매가 조용히 0**). **호가 정렬이 층 검사 앞**이다 —
  파생값은 지표라 비틱이고(`sma20`·`bbMiddle` 은 평균) 그대로 심으면 지정가 매도가 거부된다.
  `pct`·`rationale`·`activateAtPct` 도 파생 후 값으로 맞춘다 — 안 하면 매수 체결 카톡이 한 메시지에
  `손절 97,000원 (-4.0%)`(실제 −3.0%)와 `R:R 1.75` / `2.33` 을 동시에 출력한다.
- `scripts/rollover-lines.mjs` — rollover 축은 **계획 축과 다르다**(§6.3.2). **L1·L2 만** ⛔ L3·L4 금지 —
  L3 로 기각하면 **어제의 더 느슨한 손절선이 남는다**(운영규칙 2 와 반대). 신선도는 **마지막 D봉
  `date`** 다 ⛔ `asOfDate` 는 **없는 필드**(그대로 쓰면 파생 **영구 0건**) · ⛔ `updatedAt` 금지
  (D 만 실패한 부분 수집도 파일을 쓴다). ⛔ `slice(0,-1)` 금지. `maxHoldingDays` OR 조건은
  **신설 항만 증가 후 값**(`+1`)이고 **OR 전체가 `capitalBucket !== 'core'` 안쪽**이다.
- `engine/strategyRules.mjs` — `deriveLines` 기본값 `() => ({})` → **`null`**. 그 전에는 소비자 가드가
  never-true 라 **파생 축이 없는 전략(LW·macd·chaikin)도 캔들을 읽고 경고를 찍었다** — 로그가 거짓말을 했다.
- `engine/daemon.mjs` — `eodExitLabel` 에 `MAX_HOLDING_DAYS` 1줄(표시 축 · 매매 경로 0줄).
- `scripts/test-gate.mjs` — S5 게이트 **16건** · 통과 **409건**(기준선 393 · 회귀 0).

**검증:** 회귀 10종 실패 0 · GUI `build:main`·`build:renderer` 통과 ·
rollover 실측 **9경로**(파생 상향·하향 유지·stale·파일 부재·LW 진입일 예약·`pendingOrder` 예외·
코어 미도달·경계 `holdingDays=5`·거짓 경고 제거) · **차단 3건 전부 반증 재현 확인.**

**⚠️ 별건으로 분리 2건 (⑤ 가 만든 결함이 아니다):**
1. **백로그 `후보 AA`** — `qty=1` 에서 **1차 익절·트레일링이 영구 무력**이다(`risk.mjs:207`·`:210`).
   파생이 없어도 기존 rollover 의 손절 상향만으로 같은 상태가 만들어진다. **자금 영향 0**(증상은
   이익 청산이 `손절` 로 라벨링되는 것). ⛔ **rollover 에 층을 더해 막지 마라** — 어제의 더 느슨한
   손절선이 남는다.
2. `planCandidate` 가 **`tp1 > maxPrice` 를 검사하지 않는다**(4바퀴 리뷰 발견). `take_profit_1_pct`
   가 ~1% 이하인 전략 행이면 파생과 무관하게 `apply-plan` 이 계획 전체를 거부한다 — 백로그 후보.

### 스펙 ⑤ 일간 전략 — **`S4` 진입 모드 · 장중 트리거 완료 · 리뷰 2바퀴(차단 2 → 0)** (2026-09-07)

스펙 [`WORK-2026-09-04-strategy-engine-05-daily-strategies.md`](WORK-2026-09-04-strategy-engine-05-daily-strategies.md)
의 **8세션 중 5세션 종결** (`S1`·`S2`·`S3`·`S3.1`·`S4`). `S5`~`S7` 은 구현 0줄.
**매매 동작 0줄 변경** — 배정되는 전략이 아직 `default-*` 뿐이라 `entryMode` 가 항상 기본값이고
`resolveIntradayTrigger` 는 no-op 경로만 탄다. **KIS 호출 증감 0**(해석기는 관심 루프가 이미 받은
응답을 쓴다 · `daemon.mjs` 의 `fetchPriceSafe` 결과).

**⚠️ 리뷰 1바퀴가 잡은 것 — 비틱 주문가가 그 종목을 그날 영구 미진입으로 만든다.**
`triggerFrom` 산출값이 전부 호가에 맞는 것은 아니다: `bbUpper` 는 `middle + k·σ` 라 **정수가 아니고**
(실측 `61,234.71827`), LW 추정치 `prevClose + range×0.5` 는 **반틱**이 나온다(`30,475` · 3만원대 50원 호가).
이 값이 그대로 `entry.splits[0].price` → `executor` → KIS `ORD_UNPR` 로 나간다 —
**트리거가 성립할 때마다 주문이 거부되고 로그에는 `진입 주문 실패` 만 남는다.**
`pricing.mjs` 헤더가 이미 경고하던 함정이고, **첫 구현의 게이트(`G-D23`)는 이미 정렬된 `ref=100,000`
만 봐서 못 잡았다.** → `ceilToTick` 으로 **올림** 정렬(⛔ 내리면 돌파가 확인되지 않은 자리에 지정가가 선다).

**산출물 (파일 4개 + 신설 1개):**
- **`engine/intradayTrigger.mjs` 신설** (§8.3 · 순수 함수 · KIS 0 · **상태·시각 인자 0**) —
  `resolveIntradayTrigger(candidate, quote, strategyKey)`. **LW 전용**이고 나머지 7전략은 no-op
  (`quote` 를 읽지도 않는다). `T_real = q.open + (prevHigh − prevLow) × 0.5` 를 **올리기만** 하고
  (내리면 돌파가 성립하지 않은 자리에서 신호가 난다), `maxPrice` 초과·시가 결측은 fail-closed 로 제외한다.
  ⛔ **ORB 축을 되살리지 마라** — 상태가 필요해 `G-D31b` 가 막는다(§2 비범위 1b).
- `scripts/build-plan.mjs` — **`resolveEntryRef` 신설**(순수 함수 · export) + `planCandidate` 에
  `entryMode` 인자 1개(기본 `'LIMIT_ON_DIP'`). **`planCandidate` 본문 산식은 0줄**이고,
  `BREAKOUT` 이면 `entry.triggerPrice = ref` 를 함께 심는다(`LIMIT_ON_DIP` 은 **키 자체가 없다**).
- `engine/daemon.mjs` — 관심 루프의 `evaluateEntry` 직전 배선. **얕은 사본 `cc` 하나만** 만들고
  계획 객체·계획 파일은 고치지 않는다. 로그는 `logTriggerOnce(ticker|reason)` 로 **종목·사유당 1회**이고
  **트리거 상향도 로그한다**(미러는 계획값을 밀어 화면과 데몬이 갈리기 때문).
- `engine/strategyRules.mjs` — `LW_K` 를 `export` 로만. 계획 추정치와 장중 실제치가 **같은 상수**를 쓴다.
- `scripts/test-gate.mjs` — S4 게이트 **9건**(`G-D23`·**`G-D23b`**·`G-D24`~`G-D28`·**`G-D25b`**·`G-D31b`).
  통과 **393건**(기준선 384 · +9). 회귀 0.

**⭐ `G-D23b`·`G-D25b` — 리뷰가 만든 두 게이트.** 첫 구현은 `G-D23` 이 소스 grep 으로 호출부를 봤는데
리뷰어가 *"값 단언은 순수 함수만 보고, grep 은 우회 가능하다"* 를 실측으로 보였다 →
`resolveEntryRef` 를 **직접 부르는 값 단언** + **호출부 grep** + **데몬 배선 순서 단언**으로 나눴다.
반증 확인: 결함 2종(호출부를 `ref: q.price` 로 되돌리기 · `const cc = c` 로 축소)을 되살리면
`G-D23`·`G-D25b` 가 **정확히 실패**한다.

**드라이런(임시 `STOCK_ROOT`):** 비틱 지표로 8전략 × KOSPI/KOSDAQ →
계획 가격 7종(`splits[0]`·`triggerPrice`·`min/maxPrice`·`stop`·`tp1`·`tp2`) **비틱 0건** · `apply-plan` 전건 통과.
결합 드라이런 6케이스(상향·유지·`maxPrice` 초과·시가 결측·`LIMIT_ON_DIP` no-op)에서 계획 객체 불변.

**⚠️ 기획자 판정 대기 2건 (코드 변경 없음 · 차단 아님):**
1. **`BREAKOUT` 진입창이 `[ref, ref×1.01]` 로 좁다.** 터틀 배정 조건이 `prevClose >= high20 = ref` 인데,
   전일 종가가 `high20` 대비 +1% 를 넘은 **강한 돌파는 그날 구조적으로 진입 불가**다. 게다가 컷 지점
   (`risk.mjs` 의 `price > maxPrice → return null`)에 **로그가 없어** §14 M-11 의 체결 관측에 잡히지 않는다.
   ⑤ 이전에는 `ref` 가 현재가라 없던 상태다.
2. **LW 는 시가 갭이 약 +1% 를 넘으면 그날 전량 제외**된다(§8.3 규칙 4 · `T_real > maxPrice ⟺
   open > 1.01·prevClose + 0.005·R`). **LW 가 가장 잘 작동하는 갭상승일이 곧 제외일**이다 —
   §14 M-11 에 체결률과 함께 **skip 빈도**를 넣을지 판단이 필요하다.

**⚠️ 범위 밖 수정 1건 — 직전 커밋(`29e5054`)이 회귀 실패를 안은 채 커밋됐다.**
`test-supabase-mirror.mjs` 의 봉 수 단언이 리터럴 `250` 인데 `S3.1` 이 `PERIOD_PLAN.D.want` 를 251 로
올렸다 → **그 시점부터 1건 실패 중**이었다. `want` 참조로 교체(421건 통과). 호출 수 `3` 은 제0원칙 축이라
리터럴로 남겼다. **남는 교훈은 회귀 실적을 실행 로그로 확인하는 것뿐이다.**

> **그 앞 (`S3.1` 지표 공급 정정 `29e5054` · `S3` 전략 규칙 계층 `b88b101` · `S2` 지표 배선 `bfdccd7` · `S1` 지표 계층 `6224062` 등) 은**
> [`archive/`](archive/) 와 `git log` 가 소유한다.


---
