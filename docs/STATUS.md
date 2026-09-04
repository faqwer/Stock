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

### 스펙 ⑤ 일간 전략 — **스펙 확정 · 구현 0줄** (2026-09-04)

스펙 [`WORK-2026-09-04-strategy-engine-05-daily-strategies.md`](WORK-2026-09-04-strategy-engine-05-daily-strategies.md)
(5회차) + 카탈로그 [`TradingStrategy.md`](TradingStrategy.md) 개정. **아카이브로 옮기지 않았다 — 구현이 0줄이다.**

**확정 내용:** 전략 **8행**(7항목 · 볼린저만 2변형) · 게이트 **63건** · 드라이런 시나리오 **7건** ·
배정 **`S1`~`S7` 7세션**(`S1`~`S5` 는 각 세션 끝에서 매매 동작 0줄 변경 · **`S6` 에서 처음 바뀐다**) ·
**사용자 확정 대기 0건.**

**사용자 판정 4건 (재추론 금지):** ⛔ **ORB 적용 제외**(성공률 우려) · **LW 원전 = 익일 시가 청산**
(`eodExit: NEXT_OPEN` 재사용 · 새 매도 경로 금지 · 카탈로그의 "장 마감 청산" 은 오기였다) ·
➕ **마크 차이킨 A/D Line**(래리 윌리엄스 WAD 아님 · `Chaikin Oscillator` 로 판정 · 발명값 0) ·
**전량 250봉 승인**(+120회/일 · 제0원칙).

**리뷰 2바퀴 — 차단 8 → 1 → 해소.** 1회차가 실측으로 잡은 것들: 코어 가드 위치가 사실과 반대
(그대로 구현하면 **코어가 6일·수익<2% 에 강제 청산**) · `maxHoldingDays` off-by-one(D+2 청산) ·
tp1 을 `|stop|×1.5` 정확히 잡아 **호가 반올림만으로 44~47% 탈락**(개정 후 재검산 **0.00%**) ·
`min()` 익절 사영이 **CORRECTION 유일 전략을 배정 0건**으로 · 파생 손절선이 `isValidStopPrice`
미경유 · **`screen-candidates` 만 pid 락 무방비**(선발 225초 × 자동 START 09:00 마감) ·
`ema()` seed 미고정으로 `chaikinOsc` **부호 반전** 가능.

> **⚠️ 이 스펙이 두 번 밟은 함정 — "대조표만 채우고 본문이 빈다".** 4회차에서 판정 17건 중
> **9건이 대조표에만 있고 본문이 비어 있었고**, 5회차에서는 반대로 **본문은 고쳤는데 배정표·
> 드라이런 시나리오·다른 절이 옛 값을 갖고** 있었다(`08:50` 3곳 포함). 둘 다 실측 대조로 잡았다.
> **개정 시 §11 배정표·§18 시나리오·§19 점검표를 본문과 전수 대조한다** — 배정표는 개발자가
> 열어 놓고 작업하는 표라 본문보다 위험하다.

### `Z-2` 브리핑 경로 로컬 SSOT 시딩 — **종결 · 리뷰 차단 0** (2026-09-04 · `80321e9`)

스펙 [`archive/WORK-2026-09-04-z2-premarket-seeding.md`](archive/WORK-2026-09-04-z2-premarket-seeding.md).
④ 최종 재리뷰 권고 W1 이 원천이다.

**결함:** `ensureLocalSeed` 의 런타임 호출자가 `engine/daemon.mjs` 하나인데 워크플로우 A 브리핑은
**08:30**, 데몬 자동 START 는 **08:50** 이라 순서가 뒤집혀 있었다. ④ 배포 후 데몬이 한 번도 안 뜬
상태의 첫 코어 트리거일 아침에 `core-monthly-factor` 가 없어 `apply-plan` §8.2 FK 가 **그날 계획을
통째로 exit 1** 시켰다(새틀라이트 편성까지).

**수정 (코드 +14줄):** `build-plan.mjs`·`core-monthly.mjs` 두 진입점의 **pid 락 획득 직후**에 시딩.
`core-monthly` 는 `maybeMonthlyCoreRefresh` **앞**이라 트리거일이 아닌 저녁의 no-op 경로에서도 돈다.

- ⚠️ **`apply-plan.mjs` 는 0줄이다 — 다시 넣으려 하지 마라.** `G-N8b`(strategies 로드 실패 =
  fail-closed)가 정반대 계약을 잠근다. `G-Z2` 가 "apply-plan 에 `ensureLocalSeed` 없음" 을 명시적으로 단언한다.
- 테스트 3건(`G-Z1`·`G-Z2`·`G-Z3`) → `test-gate` **347건**(기준선 344). `G-Z2` 는 spawn 대신 소스 순서
  단언이다 — 빈 임시 루트는 `due=true` 가 되어 **KIS 594회**를 실소비한다.
- 리뷰 권고 1건(부재 가드 비대칭) 반영 후 **락 호출을 변조해 가드가 실제로 잡는 것까지 확인**했다.
- **리포 `state/` 도 치유했다** — `node scripts/seed-strategies.mjs` 1회로 **12키**(코어 상수 1 +
  복수 shape 11) 백필. 기존 값·단수 키 보존 · 재실행 0건(멱등).
- **미해소로 남긴 것:** LLM 브리핑 경로(`trade-strategist` → `apply-plan`, `build-plan` 미경유)에는
  시딩이 없다. 오늘은 코어 후보 생성 주체가 `build-plan` 하나라 창이 닫혀 있고, **브리핑 재개 시
  재확인 대상**이다(`Z-6` 축).

---
