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

### 스펙 ⑤ 일간 전략 — **`S1` 지표 계층 완료 · 리뷰 차단 0** (2026-09-05)

스펙 [`WORK-2026-09-04-strategy-engine-05-daily-strategies.md`](WORK-2026-09-04-strategy-engine-05-daily-strategies.md)
(5회차 · 확정 2026-09-04 `4902e8f`) 의 **7세션 중 1세션 종결**. 나머지 `S2`~`S7` 은 구현 0줄 —
**아카이브로 옮기지 않았다.**

**S1 산출물 (매매 동작 변경 0줄):**
- `engine/indicators.mjs` 신설 (470라인 · 순수 함수 · KIS·fetch·fs import 0건 · 소비자 0).
  export 17개 — `sma`·`ema`·`rsi`·`bollinger`·`bbWidthRank126`·`macd`·`atr`·`high20`·`low10`·
  `high50w`·`ma200Slope`·`periodReturn`·`adLine`·`chaikinOsc`·`chaikinOscFromCandles` 등.
- `scripts/test-gate.mjs` 게이트 14개 추가 (`G-D1`~`G-D8` + `G-D48`~`G-D50` · G-D5 는 ⓐⓑⓒⓓ 4파트).
  통과 **346건** (기준선 332 · +14). 회귀 0건. 기존 실패 15건은 다른 세션(④·T-1 등) 사전 부채.

**계약 3건 — S2 이후 세션이 밟기 쉬운 자리다** (CLAUDE.md 함정 등록):
- **「t-1 까지 계약」** — 함수가 마지막 봉을 자르지 않는다. 저장 캔들(`state/candles/*.json`)은
  오름차순이라 자연 정합이지만 **`screen-candidates.mjs::enrich` 는 KIS 원시 응답(최신이 앞)을 쓴다**
  → S2 배선 시 시점을 뒤집어 넘긴다. 함수가 알아서 자르면 `rollover-lines.mjs` 저녁 호출에서 t-2 를 본다.
- **EMA seed = 첫 n 값의 SMA** (`ema([1..n], n) === sma([1..n], n)`) — 0 seed 사본은 AD 스케일
  (10⁸~10¹⁰)에서 `chaikinOsc` 부호를 뒤집는다(스펙 4회차 차단 8 지점). `2 / (n + 1)` 리터럴은
  `indicators.mjs:74` 한 자리에만. `G-D5` ⓒⓓ 가 리포 전체 grep + 참조 정합으로 잠갔다.
- **`|| 0` · `Number(v) || 0` 세탁 금지** — `H===L` 봉은 명시 분기(`h === l ? 0 : ...`) · flatBars
  카운터 + 판정 창 30봉 `adWindowFlat` boolean 으로 두 층을 소비자가 구분해 쓸 수 있게 반환.
  `G-D49` 가 소스 grep 으로 잡는다.

**리뷰 (`code-reviewer`) — 차단 0 · 권고 4건** (guess 1 · yagni 1 · shrink 1 · bug 의문 1 · 전부 커밋 게이트 아님).
확인된 축: `ema` seed 정합 · 리터럴 소유자 유일 · flat 두 층 분기 · 소스 세탁 grep · 입력 배열 불변 ·
저장 캔들 오름차순 실측으로 「t-1 계약」이 소비자 시점에 지켜짐.

> **정합성 원칙 유지.** `S1`~`S5` 는 각 세션 끝에서 매매 동작 0줄 · `S6` 에서 처음 바뀐다.
> `screen-candidates.mjs::sma`·`market-indicators.mjs::sma` 를 지우지 않았다 (S2 에서 교체).
> `ensureLocalSeed`·`seed-strategies.mjs::STRATEGIES`·`settings.json` 어느 것도 손대지 않았다.

### 스펙 ⑤ 확정 — **5회차 리뷰 통과** (2026-09-04 · `4902e8f`)

전략 **8행**(7항목 · 볼린저만 2변형) · 게이트 **63건** · 드라이런 시나리오 **7건** · 배정
**`S1`~`S7` 7세션** · 사용자 확정 대기 0건. **사용자 판정 4건 (재추론 금지):** ⛔ ORB 적용 제외
· LW 원전 = 익일 시가 청산(`eodExit: NEXT_OPEN` 재사용) · ➕ 마크 차이킨 A/D Line (Chaikin Oscillator
로 판정) · 전량 250봉 승인(+120회/일 · 제0원칙). **리뷰 2바퀴 — 차단 8 → 1 → 해소.** 1회차가 잡은 것:
코어 가드 위치 반전(그대로면 코어가 6일·수익<2% 에 강제 청산) · `maxHoldingDays` off-by-one(D+2 청산)
· tp1 을 `|stop|×1.5` 로 잡아 호가 반올림만으로 44~47% 탈락 · `min()` 익절 사영이 CORRECTION 유일
전략을 배정 0건으로 · 파생 손절선이 `isValidStopPrice` 미경유 · `screen-candidates` 만 pid 락 무방비 ·
`ema()` seed 미고정으로 `chaikinOsc` 부호 반전 가능.

> **⚠️ 이 스펙이 두 번 밟은 함정 — "대조표만 채우고 본문이 빈다".** 4회차에서 판정 17건 중
> 9건이 대조표에만 있고 본문이 비어 있었고, 5회차에서는 본문은 고쳤는데 배정표·시나리오가
> 옛 값을 갖고 있었다. **개정 시 §11 배정표·§18 시나리오·§19 점검표를 본문과 전수 대조한다.**

> **그 앞 (`Z-2` 종결 `80321e9` · ④ 최종 재리뷰 등) 은** [`archive/`](archive/) 와 `git log` 가 소유한다.

---
