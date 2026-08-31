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

### 스펙 ③ 월간 트랙 — **구현 완료 · 리뷰 반환 (차단 7 · 권고 7)** (2026-08-31)

스펙 [`WORK-2026-08-30-strategy-engine-03-monthly-track.md`](WORK-2026-08-30-strategy-engine-03-monthly-track.md) §16 에 리뷰 원문. **한 세션에서 4회차 스펙 개정 → 구현 → 리뷰까지 돌았다.**

**4회차 표적 개정 (`trading-planner`)** — ② §16.3 이 넘긴 4건을 봉합했다. **③-1** 코어 상한 비대칭(§7.3.1 신설 · ⚠️ money): `apply-plan.mjs` 는 넓은 `coreExposureCapKRW`, `build-plan.mjs::allocateCandidates` 는 좁은 `coreNewEntryCapKRW` 로 배정해 **LLM 경로가 이중 계상 계획을 통과시킨다.** 규칙 4개로 확정하고 **`caps` 배열 확장(규칙 3)** 을 못박았다 — 기준값만 바꾸고 유한성 가드를 안 늘리면 `coreSum > NaN` 이 항상 false 라 더 나쁜 fail-open 이 된다. **③-2** `trade-strategist` fallback: ②의 권고("초안 없으면 계획 금지")를 **기각**하고(브리핑 재개일에 계획이 통째로 막힌다) fallback 이 참인 전제 2개를 명시 조건으로 승격 · 개정 중 **`warnings` 재구성 결함 1건을 추가 발견**해 함께 닫았다. **③-5** 사후 승인: fallback 13필드가 `unsetFallback` 분기·산식을 전부 통과함을 대조해 **승인(조건부)** · 파일 소유는 계속 `trading-planner`. **③-4** ② 문서 정합 2건 — `build-plan.mjs:327` 실측값이 ③ §9.1 표와 **전부 일치해 코드 변경 없음.**

**구현 (`trading-engineer`)** — 신설 2(`scripts/core-monthly.mjs` · `supabase/migrations/0016_monthly_track.sql`) · 수정 11 · **+1,221줄.** 검증(오케스트레이터 독립 재실행): `test-gate` **244건**(기준선 206 · +38) · `test-supabase-mirror` **419건 / 0 실패** · GUI 빌드 2종 · 원격 스키마 v16. **`VITE_APP_MIN_SCHEMA_VERSION` 은 6 유지**(CLAUDE.md 확정). **G-M24 변이 관측 성공** — 구현 전 red 를 실제로 봤다: `coreNewEntryCapKRW=1,000,000` 인데 코어 예산 2,000,000 이 담긴 계획을 **현행 코드가 exit 0 으로 저장했다.** ③-1 이 가상의 구멍이 아니었음이 실증됐다.

**실측 미제 4건 해소.** U-1 마스터 파일 **일 단위 갱신**(15일 임계 넉넉) · U-2 섹터코드 201건 · U-5 다운로드 실패 0건 · **U-4 가 스펙을 깼다** — 재무 수집 종목당 21.0초 · 99종목 **34.6분**으로 이론 12.5분의 **2.8배**라 08:30 시작 시 09:05 종료 = 개장 이후. 추가 발견: KOSPI100 에 **영숫자 단축코드**(`0126Z0`)가 실재해 `/^\d{6}$/` 계약상 매매 불가 → 유니버스 99종목.

**리뷰 반환 (`code-reviewer`) — 차단 7 · 권고 7.** 가장 위험한 셋: **B3 `stoploss:`** `rollover-lines.mjs:209` 의 `pnl ≥ 0` 분기가 코어 손절폭 **-8% 를 익일 -4% 로 좁힌다**(78,500 진입 → 다음날 75,400 = 평단 대비 -3.95% · `stopLoss.pct` 도 -4 로 덮여 복원 근거 소멸). ③ 이전엔 코어 포지션이 없어 무해했으므로 **"④ 범위" 라는 개발자 판단은 오답 — ③ 이 만든 새 결함.** **B1·B2 `guess:`** 모멘텀 원천 `state/candles/` 에 **3건뿐**(실측)이라 99종목 유니버스가 실제로는 3종목이고 percentile 이 0/0.5/1 이 되어 **그 3건이 전부 상위 N 으로 실매수된다** — 개발자 보고("코어 0건")를 리뷰어가 정정했다. **B4·B5** U-4 34.6분이 08:50 데몬 자동 START 와 겹쳐 KIS 예산을 갈라 쓰고(`EGW00201` → 개장 직후 손절 판정 유실), `BUILD_PLAN_LOCK_MAX_AGE_MS=30분` 이 34.6분보다 짧아 **정상 실행이 스스로를 stale 로 만든다.**

**사용자 결정 (2026-08-31): 차단 미해결 상태로 커밋한다.** 브리핑 트랙이 보류라 `build-plan`·`core-monthly` 의 실행 경로가 없고, 코어 포지션이 생기지 않으면 B3 도 발동하지 않는다 — **실질 위험 없음.** 차단 7건 수정이 다음 세션의 진입점이다.

**남은 미완 1건: §9 월중 배율 축소 매도 미배선.** §9 가 판정 시점·매도 수량·**멱등 기록**·손절과의 순서를 정하지 않아 개발자가 멈췄고 **리뷰어가 "멈춘 판단이 옳다" 로 판정했다**(멱등 규약 없이 배선하면 배율 0.5 가 켜진 매 tick 마다 축소 매도가 반복 = `idem:` 차단감). 기획자 확정 대상.

---

### 스펙 ② 자금 구조 — **구현 완료 · 리뷰 승인 · 커밋** (2026-08-31 · `2b95af9`)

스펙 [`WORK-2026-08-26-strategy-engine-02-capital-structure.md`](WORK-2026-08-26-strategy-engine-02-capital-structure.md) §16. **승인만 되고 2026-08-31 까지 구현이 0줄이던 것을 이날 코드로 내렸다.** 10파일 · 마이그레이션 `0015_capital_structure.sql` 신설 (`settings.core_pct`·`satellite_pct` · `positions.capital_bucket` · `schema_version=15` · **`replica identity full` 미부여**). 검증: `test-gate` **206건** · `test-supabase-mirror` **419건** 통과 · 변이 테스트 3종으로 신규 테스트 비동어반복 확인.

**리뷰 차단 1건 → 수정 완료.** `engine/mirror/map.mjs` 신규 컬럼 3개에 `schemaVersion` 가드가 없어 0015 미적용 DB 에서 `drainOnce` settings upsert 가 PGRST204 로 던지면 **`state.slots.settings = null` 에 도달 못 해 슬롯이 영원히 안 비워지고** 그 아래 positions·orders·fills·daemon_logs 가 세션 내내 멈춘다. **하트비트는 이미 나간 뒤라 감시자 v7·v8 이 안 울고 웹은 "데몬 정상" 을 띄운다.** 매매는 무사하고 잃는 것은 원격 감시의 진실성 — v9(`watchlist.last_price`)에서 밟았던 축을 자금 데이터 쪽이 다시 밟은 것이라 **같은 형태의 가드**(`CAPITAL_SCHEMA_VERSION = 15` · 기본값 0 = 필드 제외)로 닫았다.

**③ 이 이어받은 리뷰 권고 4건 + 사후 승인 1건은 §16.3 에 잠갔고, ③ 4회차 개정이 전부 처리했다** (③-1 상한 비대칭 · ③-2 fallback fail-open · ③-3 pid lock read-only · ③-4 문서 정합 · ③-5 사후 승인).

## 면책

본 문서는 시스템 상태 기록이며 투자 자문이 아니다. 모의투자 성과는 실거래를 보장하지 않는다.
