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

### 스펙 ② 자금 구조 — **구현 완료 · 리뷰 승인** (2026-08-31 · 커밋 안 됨)

스펙 [`WORK-2026-08-26-strategy-engine-02-capital-structure.md`](WORK-2026-08-26-strategy-engine-02-capital-structure.md) §16. **승인만 되고 2026-08-31 까지 구현이 0줄이던 것을 이날 코드로 내렸다.** 10파일 · 마이그레이션 `0015_capital_structure.sql` 신설 (`settings.core_pct`·`satellite_pct` · `positions.capital_bucket` · `schema_version=15` · **`replica identity full` 미부여**). 검증(오케스트레이터 독립 실행): `test-gate` **206건** · `test-supabase-mirror` **419건** 통과 · 변이 테스트 3종으로 신규 테스트 비동어반복 확인.

**리뷰 차단 1건 → 수정 완료.** `engine/mirror/map.mjs` 신규 컬럼 3개에 `schemaVersion` 가드가 없어 0015 미적용 DB 에서 `drainOnce` settings upsert 가 PGRST204 로 던지면 **`state.slots.settings = null` 에 도달 못 해 슬롯이 영원히 안 비워지고** 그 아래 positions·orders·fills·daemon_logs 가 세션 내내 멈춘다. **하트비트는 이미 나간 뒤라 감시자 v7·v8 이 안 울고 웹은 "데몬 정상" 을 띄운다.** 매매는 무사하고 잃는 것은 원격 감시의 진실성 — v9(`watchlist.last_price`)에서 밟았던 축을 자금 데이터 쪽이 다시 밟은 것이라 **같은 형태의 가드**(`CAPITAL_SCHEMA_VERSION = 15` · 기본값 0 = 필드 제외)로 닫았다.

**③ 이 이어받을 리뷰 권고 4건 + 사후 승인 1건은 §16.3 에 잠갔다** (③-1 상한 비대칭 이중 계상 · ③-2 fallback fail-open · ③-3 pid lock read-only · ③-4 문서 정합). 개발자 신고 스펙 이탈 8건은 전부 수용 — 단 `.claude/agents/trade-strategist.md` 수정은 §13 상 월권이라 **③ 착수 시 `trading-planner` 가 함께 사후 승인한다** (2026-08-31 사용자 결정).

---

### 스펙 ④ 다전략 구조 — 4회차 리뷰 **반환** · 트랙 순서 전환 (2026-08-31 · **코드 변경 없음**)

스펙 [`WORK-2026-08-30-strategy-engine-04-multi-strategy.md`](WORK-2026-08-30-strategy-engine-04-multi-strategy.md) (약 1450줄). 전략 엔진 5단계 중 **④ 다전략 구조** — `settings` 복수화 · 후보당 전략 배정 (`plan.candidates[].strategyKey`) · 진입 당시 전략 유지 실현 (SystemDesign §5.2.1) · GUI 새틀라이트 배열 편집. **네 라운드 · 아직 승인 전** — 1회차(차단 6·권고 5) → 2회차 개정(차단 7·권고 2 · 1회차 4건 해결·3건 새 결함) → 3회차 개정(차단 6·권고 4 · 파생 결함 유입) → **4회차 개정 완료 · 리뷰 대기**. 4회차 규율: **"인용 함수·라인번호·상수값은 grep 매치 후 심는다"** — 3회차가 `sendKakao` (실제 `sendText`) · `take_profit_1_pct=0` (0006 CHECK `>0`) 재발한 축을 헤더에 잠갔다. 반영 지점: D1 §3.3 시딩값 `0.01` · D2 §12 불변식 5 필드명 `plan.capitalPlan.baseEquityKRW` 통일 · D3 §6.1 wrapper 대상 `sendText` · D4 §7.2 배정 절차 (종목 순회 · 첫 통과 전략의 파라미터로 embedded 계산) · D5 §5.2 절차 6 `core-monthly-factor` 필터 (이중 방어) · D6 §8.3 ② §647·§684 부등식 실구현 (④ 가 `baseEquityKRW` 이행 · ② 재개정 아님). ③④ 계약 정합: `settings.<regime>_strategy_keys` 는 **새틀라이트 우선순위 목록** · 코어 후보 `strategyKey` 는 ③ 소유 상수 `'core-monthly-factor'` 로 고정 · ④ 마이그레이션 `0015` 에 상수 시딩 (0006 이 안 시딩). **다음 세션 진입점은 `code-reviewer` 4회차 리뷰**. commit pending.


**이번 리뷰가 바꾼 것은 ④ 가 아니라 트랙 순서다.** `code-reviewer` 4회차 = **차단 14건 · 권고 6건 · 반환**. 차단 추이 **6 → 7 → 6 → 14** 로 수렴하지 않은 원인이 실측으로 확정됐다 — **② 자금 구조와 ③ 월간 트랙은 승인만 됐고 코드가 0줄이다** (`capitalPlan|capitalBucket|coreBudgetKRW|forcedRebalance` → 0건 · `core-monthly-factor|isMonthlyTriggerDay` → 0건). ④ 차단 중 최소 4건이 여기서 직접 파생한다 (`plan.capitalPlan.baseEquityKRW =` 는 객체 부재로 TypeError · ② §647 부등식은 `?? 0` 이라 항상 참 · §7.2 코어 분기는 `capitalBucket` 부재로 항상 빈 배열).

**사용자 결정 (2026-08-31): ② → ③ → ④ 순서.** ②·③ 스펙을 `docs/archive/` 에서 `docs/` 로 되돌리고 상태를 `구현 대기` 로 바꿨다. **승인된 스펙을 구현 전에 아카이브로 옮긴 것이 이 사고의 원인** — 워크플로우 D 5번의 "작업이 끝나면" 은 승인이 아니라 구현·리뷰·커밋까지를 뜻한다 (CLAUDE.md 헤더에 잠갔다).

**함께 결정: `rollover-lines.mjs` 전략별 재배치 확장을 ④ 범위에 편입.** 리뷰 `stoploss:` 등급 1건 — `grep -c strategy scripts/rollover-lines.mjs` → **0** 이라 익일 재배치가 서로 다른 전략의 embedded 손절·익절을 **국면 파라미터로 전부 덮어쓴다.** ④ 가 §5.2.1 "진입 당시 전략 유지" 의 실현 메커니즘이라 선언한 축이 하루 만에 깨지는 자리다.

리뷰 원문 14+6건은 스펙 **§18** 에 전문 보존 (D4 실행 불가 6건 · 실측 전제 파손 3건 · fail-open 방향 5건 · 4회차 반영 검증표 D1~D6·P1~P4).

## 면책

본 문서는 시스템 상태 기록이며 투자 자문이 아니다. 모의투자 성과는 실거래를 보장하지 않는다.
