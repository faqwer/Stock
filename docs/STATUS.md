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

### 스펙 ⑤ 일간 전략 — **`S3` 전략 규칙 계층 + 배정 배선 완료 · 리뷰 차단 0** (2026-09-07)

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

### 스펙 ⑤ 일간 전략 — **`S2` 지표 배선 완료 · 리뷰 차단 0** (2026-09-06 · `bfdccd7`)

스펙 [`WORK-2026-09-04-strategy-engine-05-daily-strategies.md`](WORK-2026-09-04-strategy-engine-05-daily-strategies.md)
의 **7세션 중 2세션 종결** (`S1`·`S2`). 나머지 `S3`~`S7` 은 구현 0줄 — **아카이브로 옮기지 않았다.**

**S2 산출물 (매매 동작 변경 0줄 · `filterByRegime`·`scoreForRegime` 본체 불변):**
- `scripts/screen-candidates.mjs` — `enrich` 를 `engine/indicators.mjs` 기반으로 재작성.
  창을 100봉 1회 → **250봉 3회** 로 확대 (`fetch-candles.mjs::PERIOD_PLAN.D` + `fetchSeries` 재사용 ·
  새 상수 0). 종목당 KIS 호출 3회 (풀 60종목 → 180회). 후보에 §9.4 `indicators` 블록 탑재
  (`bars`·`sma5/20/50/60/200`·`rsi2`·`bollinger`·`bbWidthRank126`·`macd`·`macdPrev`·`macdSignalPrev`·
  `atr`·`high20`·`low10`·`high50w`·`ma200Slope`·기간수익률 3종·`chaikinOsc`·`chaikinOscPrev`·`adFlatBars`).
  **부분 실패 내성** — 3회 중 일부 실패해도 종목 유지, 받은 만큼 계산, 미달 지표만 `null`.
- `scripts/build-plan.mjs` — 후보의 `indicators` 를 `plan.candidates[].indicators` 로 통과 (2줄).
- **데몬 상호배제** — `screen-candidates.mjs` 초입에 `acquireBuildPlanLock()` 배선 (`daemonPid` 판독
  사본 0 · `engine/daemonPid.mjs` 하나만 import). GUI 자동 START 는 `AUTO_START_DEFER_REASON` 으로
  09:00 까지 20초 간격 재시도. stale 은 자동 무시 (이 축 fail-closed = 오답).
- `scripts/test-gate.mjs` — S2 게이트 5개 (`G-D9`~`G-D12` + `G-D59`). 통과 **366건** (기준선 361 · +5).
  회귀 0.

**리뷰 (`code-reviewer`) — 2바퀴:** 1차 차단 0 · 권고 5 (CONDITIONAL PASS) → 정리 2건
(DOWNTREND 분기를 `main()` 안으로 이동 · `chaikinOscPrev` 탑재) → 2차 **PASS** (권고 0 · 차단 0).
남은 nit 3건 (`fetchCandlesResilient` 네이밍·예산 문구 하드코딩·build-plan 주석) 은 S3 로 이월.

**⚠️ 실측 미검증 — §14 M-10 소유:** 선발 225초 + `build-plan`·`apply-plan` 이 08:30 → 09:00 안에
끝나는지 실측은 아직. `acquireBuildPlanLock` 이 겹침을 막고, M-10 이 총 여유를 본다 (다른 축).

> **그 앞 (`S1` 지표 계층 `6224062` · 스펙 ⑤ 확정 `4902e8f` · `Z-2` 종결 `80321e9` 등) 은**
> [`archive/`](archive/) 와 `git log` 가 소유한다.


---
