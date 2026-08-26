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

### 스펙 ② 자금 구조 — 초안·개정·결정 한 파일로 정착 (2026-08-26 · **코드 변경 없음**)

`bd74876` — 스펙 [`WORK-2026-08-26-strategy-engine-02-capital-structure.md`](WORK-2026-08-26-strategy-engine-02-capital-structure.md).
전략 엔진 트랙 5단계 스펙 중 **②(자금 구조)** — 코어/새틀라이트 분리 + 국면 단위 노출 상한(B-3).

**한 세션에 세 라운드가 돌았다.** 1회차 초안 → `code-reviewer` 가 **차단 10건 · 권고 3건 ·
승인 불가** 판정. 최상위 지적은 순환 의존이었다 — *"②는 ③④⑤ 의 공통 기반인데 다전략
활성화 조항(§6.3·§6.4·§3.4)들이 ④에 의존."* 개정에서 **옵션 A** 채택으로 뒤집었다:
**②는 스키마·필드·초기값·인터페이스만 잠그고, 다전략 로직은 전부 ④와 함께 활성.**
컬럼 신설 5건이 ④로 이관됐고 스펙 경계가 얇아졌다. 사용자 결정 대기로 남긴 §11-B(원금 vs
시가) 는 같은 세션에 **안-2 시가 기준으로 확정** — 국면 배율 취지(*"현재 노출 통제"*)에
정합인 안전 방향. 결정 반영으로 §11-B-1(`currentPrice` 조회 규약 3단: `positions.json` →
KIS → 원금 fallback)과 §11-B-2(요동 완화가 ③ 월경계 트리거 인터페이스 조건)가 신설됐다.

**② 마감 후 ~ ④ 전 기간이 안전한가**는 옵션 A 결정의 시금석이다. 현행 단수 전략 동작이
그대로 유지되고 신규 컬럼은 **`settings.core_pct`·`satellite_pct` 둘 + `positions.capital_bucket`
하나**뿐이다. 자동으로 매매 정책이 바뀌지 않도록 기본값은 0(§6.1 미설정 = 전 자금
새틀라이트). ③(월간 트랙)이 인터페이스 두 값(`capitalPlan.coreExposureCapKRW` +
`positions.capital_bucket='core'`) 을 소비한다.

**리뷰 2회차 판정 = 승인 불가 · 차단 6건 · 권고 2건 (2026-08-26 후속).** 오케스트레이터가
§11-B 결정을 직접 편집한 게 문제 셋을 냈다 — **필드명 `currentPrice` 를 지어냈다**(실제
`positions.json` 스키마는 `lastPrice`), *"fail-closed"* 라 표기한 원금 fallback 이 실제로는
fail-open (평가익 코어에서 원금이 시가보다 낮게 나와 `coreReservedByHoldings` 과소평가 →
D-10 안전 방향과 정면 충돌), **`warnings[]` 필드가 §4.3 계획 스키마에 없다**. 나머지 3건은
설계 결함: 종목별 stale 판정이 파일 mtime 으로는 안 되고(개별 종목 실패 시 다른 종목 갱신이
mtime 을 새로 찍는다), *"③에 넘긴 인터페이스"* 라 했지만 §11-D 는 `holdingDays>5` 만
다루고 월경계 트리거 조항을 실제로 잠그지 않았으며, 사용자 강제 리밸런싱 경로가 미정.
권고 2건도 안전 축(**빌드플랜과 데몬이 다른 프로세스 → limiter 경합 → 데몬 tick 손절 감시
유실 · pid lock 판독 필요** · `scripts/get-price.mjs` CLI spawn 대신 `engine/kis/quote.mjs::getPrice`
직접 호출로 타임아웃·limiter 규약 자동 통과).

**다음 세션 진입점은 개정 3회차.** CLAUDE.md 최상단 포인터도 이 방향으로 옮겼다.
**`trading-planner` 에게 맡긴다** — 직접 편집이 리뷰 2회차 차단 6건 중 셋을 낸 걸 반복하지
않는다. 개정 후 3회차 리뷰 → 통과 시 **스펙 ③ 월간 트랙** 착수. ③ 는 task 의존성에서
개정 3회차 완료를 기다린다.


### tick 시간 예산 — 관심 루프에 상한을 준다 (2026-08-26)

`76dd031` — 스펙 [`archive/WORK-2026-08-26-tick-budget.md`](archive/WORK-2026-08-26-tick-budget.md).
백로그의 "tick 워치독" 을 착수해 **설계를 바꿔** 닫았다.

**착수 전 실측이 전제의 절반을 반박했다.** 백로그는 *"tick 전체는 여전히 무계다"* 라고
적었지만 아웃바운드 fetch **13곳 전부** 타임아웃이 있어 **무한 hang 은 구조적으로 불가능**
하다. 맞는 절반은 **합계 예산의 부재**였다 — `maybeHoldingPass` 가 관심 루프 안에서 후보마다
호출되고 시각을 매번 다시 읽으므로, 보유 패스가 길어지면 다음 후보 앞에서 또 만기가 지나
**매 후보마다 보유 패스가 발동한다.** 전면 지연 시 tick 1회 약 370초 — GUI 카톡(180초)·
클라우드 v7(300초) 임계를 **정상 동작 중에** 넘긴다. 오경보가 반복되면 진짜 경보가 무시된다.

**`process.exit` 형 워치독을 만들지 않았다.** 데몬이 죽으면 손절 감시가 0 이 되고 재기동
경로가 없다(GUI 자동 START 는 08:50 1회뿐). 지연은 회복 가능한데 죽이면 그날 감시가 끝난다.
**자르는 대상을 매도가 아니라 진입 탐색으로 바꾸면** 백로그가 걱정한 "in-flight 매도 절단"
문제가 애초에 생기지 않는다 — 그것이 이 스펙의 답이다.

- **관심 루프에만 예산** (기본 120초 · `TICK_BUDGET_MS` · **30~600초 clamp**). 보유 감시·
  체결 조회·일일손실 청산은 예산 대상이 아니다. 120 + 꼬리 37 ≈ 157초 < 180초(GUI 카톡)
- **라운드로빈 커서** — 잘린 지점부터 이어간다. 항상 0번부터 돌면 뒤쪽 후보가 굶는다
- **`lastWatchTick` 은 완주했을 때만 찍는다** — 미완주면 다음 tick 이 60초를 기다리지 않고
  즉시 이어간다. **예산 초과만 미완주**이고 진입 게이트 break 는 완주로 친다

**검증: test-gate 169건**(신규 6건 — clamp 2 · 정적 검사 4). 네 정적 검사가 **실제로 잡는
것을 변형 주입으로 확인**했고 **no-op 대조군에서는 아무것도 실패하지 않는 것**까지 봤다.
격리 드라이런(`STOCK_ROOT` 임시 · 미러·카톡 off)으로 **완주 · 예산 초과 · 라운드로빈 이월
3틱**을 전부 실동작으로 확인했다.


## 면책

본 문서는 시스템 상태 기록이며 투자 자문이 아니다. 모의투자 성과는 실거래를 보장하지 않는다.
