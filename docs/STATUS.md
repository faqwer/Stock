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

### 스펙 ⑤ 일간 전략 — **`S3` 전략 규칙 계층 + 배정 배선 완료 · 리뷰 차단 0** (2026-09-07 · `b88b101`)

스펙 [`WORK-2026-09-04-strategy-engine-05-daily-strategies.md`](WORK-2026-09-04-strategy-engine-05-daily-strategies.md)
의 **7세션 중 3세션 종결** (`S1`·`S2`·`S3`). `S4`~`S7` 은 구현 0줄 — **아카이브로 옮기지 않았다.**
**⑤ 의 본체**이지만 **매매 동작은 여전히 0줄 변경**이다 — `settings` 배열이 `default-*` 뿐이라
`resolveActiveStrategies` 의 `list` 에 새 8행이 들어가지 않고, 따라서 `matchesCandidate` 가
실운영에서 호출되지 않는다(리뷰어가 `seed-strategies.mjs:223·256` 실측으로 확인).

**S3 산출물:**
- **`engine/strategyRules.mjs` 신설** (219줄 · 순수 · import 0건) — §7 표 8전략을
  `{ requiredIndicators, matchesCandidate, entryMode, triggerFrom, deriveLines, maxHoldingDays }` 로.
  §7.9 공통 모멘텀 6조건은 **추세추종 6종에만** (평균회귀 2종은 자기 조건만 · `G-D18`).
  fail-closed 는 `typeof number && isFinite` 하나로 통일 — `|| 0` 세탁 0건.
  `triggerFrom`·`deriveLines`·`maxHoldingDays` 는 **정의만 · 호출부 0건**(S4·S5 소유).
- `scripts/build-plan.mjs` — `assignByPriority` 에 `matchesCandidate(c, x.key)` **1줄**
  (정원 → `strategyEligible` → 후보 조건 순서). 조건 불충족은 **앞 전략 정원을 소진하지 않는다.**
  `strategyEligible` 0줄 변경 (④ 7회차 Z1 · 2인자 유지).
- `scripts/seed-strategies.mjs` — `STRATEGIES` 에 §10.1 8행 **추가**. `default-*`·`core-monthly-factor`·
  `SETTINGS_BASE`·`DEFAULT_STRATEGY_KEY` 는 손대지 않았다 (**삭제·전환은 S6**).
- **`supabase/migrations/0018_daily_strategies.sql` 신설** — INSERT 1절 + `schema_version(18)` +
  `notify pgrst`. **2·3절(settings UPDATE · `default-*` DELETE)은 없다** (S6 소유).
- `scripts/test-gate.mjs` — 게이트 14건 (`G-D13`~`G-D22` · `G-D51`~`G-D53` · `G-D57`).
  통과 **381건** (기준선 366 · +15). 회귀 0. 미러 421건·운영규칙 14건도 통과.

**리뷰 (`code-reviewer`) — 차단 0 · 권고 6.** §7/§10.1 표 ↔ 코드/시딩/SQL 3곳 수동 대조 전건 일치.
`G-D57` 방향을 3회차 값으로 **직접 재현**(`-4/6` 탈락 62.4% · `-4/7` 탈락 0% · 최소 R:R 1.655).
권고 3건 반영(`x.key` 축 통일 · 배정 실패 사유 분리 · `maxHoldingDaysFor` 삭제),
1건은 S2 소유(`chaikinOscPrev`), 2건은 S6 선결로 문서화.

**⚠️ S6 선결 2건 (스펙 §11 S6 배정표 맨 앞에 못박았다):**
1. **§9.4 지표 4필드 미공급** — `prevVolume`·`volAvg20`(§7.4) · **`sma5Prev`·`sma20Prev`(§7.8)** 가
   `computeIndicators` 에 없다. S3 은 조건을 빼지 않고 fail-closed 로 뒀으므로
   `bollinger-squeeze-breakout`·`golden-cross-align` 은 **현재 배정 0건**이다.
   **`golden-cross-align` 은 §10.2 UPTREND 기본 배열 3번째**라 해소 없이 S6 을 출하하면
   UPTREND 가 조용히 2전략으로 돈다. 해소 비용은 4필드 추가(KIS 호출 0 · 발명값 0).
2. **`G-D13` 마지막 단언 재판정** — *"규칙 없는 전략 키 → `matchesCandidate` true"* fail-open 계약을
   `default-uptrend` 픽스처로 잠갔다. S6 이 그 키를 지우면 **설계상 옳게 실패한다.**

**⚠️ 사용자 확인 1건 (결함 아님 · 스펙 §7.1 에 남겼다):** 터틀 `prevClose >= high20` 의 `high20` 이
t-1 봉을 포함해 사실상 `종가 == 당일 고가 == 20일 최고가` 를 요구한다(실측 충족률 **2.75%**).
코드는 §7.1 문구 그대로다 — 좁히려는 의도가 맞는지만 확인이 필요하다.

> **그 앞 (`S2` 지표 배선 `bfdccd7` · `S1` 지표 계층 `6224062` · 스펙 ⑤ 확정 `4902e8f` 등) 은**
> [`archive/`](archive/) 와 `git log` 가 소유한다.


---
