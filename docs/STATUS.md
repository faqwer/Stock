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

### 스펙 ⑤ 일간 전략 — **`S3.1` 지표 공급 정정 완료 · 리뷰 2바퀴(차단 1 → 해소)** (2026-09-07)

스펙 [`WORK-2026-09-04-strategy-engine-05-daily-strategies.md`](WORK-2026-09-04-strategy-engine-05-daily-strategies.md)
의 **8세션 중 4세션 종결** (`S1`·`S2`·`S3`·`S3.1`). `S4`~`S7` 은 구현 0줄.
**매매 동작 0줄 변경** · **KIS 호출 증감 0회/일**(7회차 실측 확정 · 제0원칙 대상 아님).

**⚠️ 이 세션이 잡은 것 — 추세추종 6전략이 실운영에서 영구 배정 0건이었다.**
`periodReturn(closes, 250)` 이 **251봉**을 요구하는데(`indicators.mjs:343` `period + 1`)
공급은 **250봉 하드 상한**이었다(`fetch-candles.mjs` `want: 250` → `.slice(-250)`).
→ `ret250` 이 **항상 `null`** → §7.9 공통 모멘텀이 fail-closed →
`turtle`·`lw`·`squeeze`·`macd`·`golden-cross`·`chaikin` **6전략 전부 0건**.
**§10.2 UPTREND 기본 배열 3개가 전부 추세추종**이라 그대로 S6 을 냈으면 **UPTREND 신규 진입이 0** 이었다.
**리뷰 6바퀴가 못 잡은 직접 원인은 §5.1 필요 봉 수 표에 `ret250` 행이 아예 없었던 것**이다
(기획자가 표기 오류 3건·누락 4행을 함께 정정했다).

**산출물 (파일 4개):**
- `scripts/screen-candidates.mjs::computeIndicators` — `high20(candles.slice(0, -1))`(창 `t-2 … t-21` ·
  §7.1 원전 정합) + **4필드 신설** `prevVolume`·`volAvg20`·`sma5Prev`·`sma20Prev`.
  ⚠️ **두 종류 slice** — `high20` 은 `candles`, `sma*Prev` 는 `closes` 를 자른다. `low10`·`sma5/20/60/200` 은 **자르지 않는다**.
- `scripts/fetch-candles.mjs` — `PERIOD_PLAN.D.want` **250 → 251** (한 글자 · 축 C).
  ⛔ `windowDays: 150`·`maxCalls: 3` 은 **호출 수 불변 논증의 전제**다.
- `engine/strategyRules.mjs` — 스퀴즈 `test` 에 **`volAvg20 > 0`** 한 항(축 D). 나머지는 주석뿐.
  **공허참 차단** — 20봉 전부 거래정지면 `0 >= 0` 이 참이라 **거래량 확인 없이 통과**했다.
- `scripts/test-gate.mjs` — `G-D17` 재작성 · `G-D6` 보강 · **`G-D60`·`G-D61`·`G-D62` 신설/개정**.
  통과 **384건**(기준선 381 · +3). 회귀 0.

**⭐ `G-D62` — 이 세션의 핵심.** *"실운영 봉 수에서 `computeIndicators → matchesCandidate` 가
끝까지 통과하는가"* 를 잰다. 이전에는 **그 축을 재는 게이트가 하나도 없어서** 하드코딩 픽스처가
초록을 찍는 동안 실운영은 0건이었다.
- 픽스처 봉 수 > `PERIOD_PLAN.D.want` 면 빌더가 **런타임 throw**(grep 아님) + 본문 수치 리터럴 전수 검사
- `N*`(요구 최소 봉 수)를 **상수가 아니라 탐색**으로 구한다 → **여유 0(`N* = want = 251`)이
  실운영 침묵이 아니라 게이트 실패로 드러난다**
- **`want <= maxCalls × 100`**(KIS 창당 상한) — 2차 리뷰 권고 반영. 없으면 `want = 400` 에서도
  전건 통과했다(요청값과 도달 가능값의 혼동 · 같은 종류의 조용한 0건)

**리뷰 (`code-reviewer`) 2바퀴:** 1차 **차단 1**(위) → 기획자 판정(7회차) → 재작업 → 2차 **차단 0 · 권고 2**
(1건 반영 · 1건은 의도적 회피에만 열려 기록). 뮤테이션 **13건**(개발자 8 · 리뷰어 5 재현) 전부 게이트가 잡았고,
`want` 되돌리기·`want = 400`·260봉 픽스처 재현 3종이 포함된다.
⚠️ **리뷰어 1차 판단이 뒤집힌 건 1건** — `volAvg20 === 0` 공허참을 *"도달 불가"* 로 봤으나,
거래정지 봉은 **종가가 유지**되어 §7.9 를 통과하고 **20봉 평평은 `bbWidthRank126 === 1` 을 오히려 만든다**.
리뷰어가 실측으로 재확인하고 기획자 판정을 수용했다.

> **그 앞 (`S3` 전략 규칙 계층 `b88b101` · `S2` 지표 배선 `bfdccd7` · `S1` 지표 계층 `6224062` 등) 은**
> [`archive/`](archive/) 와 `git log` 가 소유한다.


---
