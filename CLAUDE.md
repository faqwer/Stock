# CLAUDE.md

> **다음 작업: 스펙 ③ 월간 트랙 구현.** 담당 `trading-engineer` — 착수 전 **② 스펙 §16.3 (리뷰 권고 4건 + 사후 승인 1건) 을 먼저 읽는다.** **② 자금 구조는 구현 완료 · 리뷰 승인이다** (2026-08-31 · 10파일 · 마이그레이션 `0015_capital_structure.sql` 신설 · `test-gate` 206건 + `test-supabase-mirror` 419건 통과 · **커밋 안 됨**). 리뷰 차단 1건(미러 `schemaVersion` 가드 — 0015 미적용 DB 에서 settings upsert 가 던지면 슬롯이 안 비워져 그 아래 drain 이 통째로 멈추고 **하트비트는 이미 나간 뒤라 감시자가 안 운다**)은 v9 선례와 같은 형태로 수정 완료. **③ 이 닫아야 하는 잠재 구멍 4건:** ③-1 apply-plan(`coreExposureCapKRW`) 과 build-plan(`coreNewEntryCapKRW`) 의 상한 비대칭 — ② 시점엔 코어 보유 0 이라 무해하나 ③ 이 코어 후보를 담으면 **LLM 경로가 이중 계상 계획을 통과시킨다** · ③-2 `trade-strategist` fallback 의 `coreReservedByHoldings: 0` fail-open · ③-3 build-plan pid lock read-only 비대칭 (08:30 build-plan ↔ 08:50 데몬 자동 START) · ③-4 스펙 §4.3-D·§9-B 문서 정합. **`.claude/agents/trade-strategist.md` 를 개발자가 고친 건 §13 상 월권이나 되돌리지 않는다 — ③ 착수 시 `trading-planner` 가 함께 검토·사후 승인한다** (2026-08-31 사용자 결정 · ②§16.3 ③-5 · ③-2 가 같은 파일을 고치므로 한 번에 본다). 스펙: [`docs/WORK-2026-08-30-strategy-engine-03-monthly-track.md`](docs/WORK-2026-08-30-strategy-engine-03-monthly-track.md).
>
> **트랙 순서: ② → ③ → ④** (2026-08-31 사용자 결정). ④ 4회차 리뷰가 **반환 (차단 14건 · 권고 6건)** 되면서 드러난 것 — **②·③ 은 승인만 됐고 코드가 0줄이다.** 실측: `grep -rn "capitalPlan|capitalBucket|coreBudgetKRW|forcedRebalance" engine/ scripts/ gui/` → **0건**, `grep -rn "core-monthly-factor|isMonthlyTriggerDay"` → **0건**. ④ 차단 14건 중 최소 4건이 여기서 직접 파생한다 (`plan.capitalPlan.baseEquityKRW =` 는 객체 부재로 TypeError · ② §647 부등식은 `?? 0` 이라 항상 참 · §7.2 코어 분기는 `capitalBucket` 부재로 항상 빈 배열). 차단 추이 **6 → 7 → 6 → 14 로 수렴하지 않은 원인이 이것이다** — 실체 없는 토대 위에 문서만 정교해졌다. 스펙: [`docs/WORK-2026-08-26-strategy-engine-02-capital-structure.md`](docs/WORK-2026-08-26-strategy-engine-02-capital-structure.md) (승인 완료 · 구현 대기).
>
> **스펙 ④ 다전략 구조는 5회차 개정 대기 — ②·③ 구현 후에 재개한다.** 4회차 리뷰 결과: D1·D2·D3·D5·P1·P2·P4 반영 ✅ · **D4 (§7.2 배정 절차) 실행 불가** (`evaluateEntry` 가 요구하는 `entry.splits[0]`·`minPrice`·`maxPrice`·`budgetKRW` 를 §7.2 가 "배정된 전략으로 계산" 하는 순환 · `risk.mjs:318~348` 검사가 전부 전략 무관이라 모든 후보가 우선순위 1번으로 배정 = 다전략 no-op) · **D6 fail-open**. 추가로 **`stoploss:` 등급 1건 — `rollover-lines.mjs` 가 익일 손절·익절을 국면 파라미터로 덮어써 "진입 당시 전략 유지" 가 하루 만에 깨진다** (`grep -c strategy scripts/rollover-lines.mjs` → **0**). 사용자 결정 (2026-08-31): **rollover 확장은 ④ 범위에 포함**한다. 스펙: [`docs/WORK-2026-08-30-strategy-engine-04-multi-strategy.md`](docs/WORK-2026-08-30-strategy-engine-04-multi-strategy.md) §16 에 리뷰 원문. 다른 후보는 [`docs/WORK-NEXT-backlog.md`](docs/WORK-NEXT-backlog.md).
>
> **승인된 스펙을 구현 전에 아카이브로 옮기지 마라 (2026-08-31 실패 사례).** ②·③ 이 "3회차 승인" 시점에 `docs/archive/` 로 갔고, 그래서 **구현이 0줄인 채로 다음 스펙 두 개가 그 위에 얹혔다.** 워크플로우 D 5번의 "작업이 끝나면" 은 **승인이 아니라 구현·리뷰·커밋까지**를 뜻한다. 둘 다 `docs/` 로 되돌렸다.
>
> **재설계 요지 (2026-08-10 사용자 결정):** 1인용 self-hosted 도구를 여러 명이 각자 복제해 쓴다. 각자 PC 데몬 + 자기 Supabase + 자기 KIS 계좌, **데이터 완전 격리.** 데몬이 상태를 Supabase로 **단방향 push**하고 Vercel 웹 껍데기로 조회한다. **KIS 앱키는 로컬 `.env`를 벗어나지 않는다.** 회원·권한·키 위탁 없음.
>
> **인간 관문 — 부분 개봉.** **데몬 자동 START 는 열렸다**(GUI 가 떠 있으면 08:50 · `checkStartBlocked` 게이트 통과 필수 · 성공/실패 카톡). 브리핑 자동화는 실측 대기. **웹 START 는 그대로 불가**(RLS 로 DB 강제) · `live` 도 자동 대상이나 **모드 전환 자체는 수동**.
> **`live`(실거래) 전환은 아직 승인 없음.** 승인 시 별도 스펙 필요 — F·H-2·UNTRACKED 소액 실측을 묶는다.
>
> **장전 브리핑 트랙 전체가 보류다 (2026-08-13 사용자 결정) — 자발적으로 재개하지 마라.** 사용자가 다시 열 때 방향부터 정한다. 산출된 엔진 룰은 이미 돌아간다. **국면 파일이 2026-08-07에 멈춘 것은 결함이 아니라 의도된 상태다** — 화면·로그가 경고해도 **브리핑을 돌려 고치려 하지 마라.** 상세: [룰화](docs/WORK-2026-08-06-rule-based-premarket.md) · [2단계 트리거](docs/WORK-2026-08-12-premarket-two-stage-trigger.md)

## 확정된 설계 결정 — 재추론 금지

- START는 로컬 GUI만 · STOP은 웹도 허용(RLS로 DB 강제) · **전략 선택·편집도 GUI 전용**(2026-08-18 재확인)
- **GUI 는 웹 화면의 상위집합이다 (2026-08-25 사용자 결정)** — 웹은 **밖에서 읽는 자리**, GUI 는 **데몬 조작 + 웹에 있는 화면 전부**. 웹에 새 화면을 만들면 GUI 에도 같은 화면이 있어야 한다. T-2 의 "GUI 변경 없음" 비범위 결정을 뒤집는다. 이행 완료(2026-08-25): [`docs/archive/WORK-2026-08-25-gui-web-parity.md`](docs/archive/WORK-2026-08-25-gui-web-parity.md)
- **두 화면 다 고정 헤더 + 탭이다 (2026-08-25 · 후보 V)** — **새 화면은 카드가 아니라 탭으로 더한다**(`TabShell`의 `tabs` 배열). 스펙: [`docs/archive/WORK-2026-08-25-responsive-tabs.md`](docs/archive/WORK-2026-08-25-responsive-tabs.md)
- 데이터 루트는 설치 폴더 **밖**(NSIS가 `$INSTDIR`을 지운다) · 코드 루트는 설치본에서 `resources/`이고 **쓰기 대상이 아니다**
- `TRADING_MODE` 기본 `paper`, `KIS_BASE_URL`은 여기서 파생(§7.1.3)
- 전략 전환 시 **진입 당시 전략 유지**(§5.2.1) · 수동 추가 종목도 **게이트 우회 없음**(§7.3)
- **`positions`·`watchlist`는 웹에서 60초 폴링으로만 읽는다 — `postgres_changes` 구독 금지.** Realtime의 DELETE가 RLS를 우회하는데 데몬은 이 두 테이블의 행을 실제로 지운다 → 청산·탈락 시점이 anon으로 샌다. 구독 3종은 `daemon_heartbeat`·`orders`·`fills`. **`replica identity full`을 걸면 유출이 되살아난다**(`supabase-selftest.mjs`가 매 실행 감지)
- `VITE_APP_MIN_SCHEMA_VERSION`은 **`6`** — 미달이면 배너 + STOP 버튼 잠금. **v7~v11은 올리지 않았다**(올리면 배포 안 한 사용자에게 헛배너가 뜨고 STOP 이 잠긴다. 전부 표시용이라 없으면 화면 일부만 빈다)
- **매직링크는 앱 루트로 돌아온다 — `/callback` 라우트를 만들지 마라.** 토큰이 경로가 아니라 fragment에 실린다. 등록할 Redirect URL도 `<웹앱주소>/`(끝 슬래시 포함)
- **`shouldCreateUser: false` + 사용자 Supabase의 Sign Ups 비활성화는 안전장치다 — 빼지 마라.** 기본값이면 QR을 본 제3자가 자기 이메일로 가입해 포지션·주문·손절선을 전부 연다. **프로젝트 설정 차단이 본체**이고 클라이언트 플래그는 우리 화면만 막는다
- **클라우드 감시자는 알림만 보낸다 — 두 축.** v7=하트비트 5분 단절 · v8=평일 09:15 이후 미기동. **v7 이 먼저 평가되고 v7 이 안 잡은 경로만 v8 이 본다**(같은 `stale_alerted_at` 공유 · 사이클당 1건). `pg_net` 비동기라 **발송 실패 재시도 없음**. `WATCHDOG_INVOKE_KEY` 가 비면 전부 no-op. 임시공휴일에는 v8 가 카톡 1회 오경보(수용 · 자금 손실 없음)
- **`daemon_heartbeat.last_seen_at` 은 tick 의 생존을 말한다 (2026-08-25).** 데몬이 tick 을 **정상 완료**할 때 심는 시각이다 — 예전처럼 미러 드레인 시각을 쓰면 tick 이 hang 이어도 독립 타이머가 계속 갱신해 **웹과 감시자가 "살아 있음" 으로 본다.** 예외로 끝난 바퀴는 심지 않는다(fail-closed)
- **계획의 `entry.minPrice`·`maxPrice` 는 둘 다 필수다 (2026-08-26).** 진입 가격의 창이고 `apply-plan` 이 누락을 거부한다 — 하한 아래는 갭하락(진입 즉시 손절), 상한 위는 갭상승(익절폭이 깎인 자리에서 시작). **`BREAKOUT` 의 기준가는 `triggerPrice` 다** — 손절·익절·상한·R:R 중 하나라도 현재가 기준으로 남으면 R:R 이 거짓이 되거나 계획이 통째로 거부된다. 규칙은 코드·`trade-strategist` 프롬프트·`ARCHITECTURE.md` **세 곳이 함께** 갖는다
- **재배치와 데몬은 동시에 뜨지 않는다 — 양방향 pid 락 (2026-08-26).** 각자 **자기 락을 먼저 쓰고 상대를 확인한다**(write-then-check). **stale 은 자동 무시**(pid 생존 + 재배치 락은 나이 10분 상한) — 이 축에서 fail-closed 는 오답이다. 막는 대상이 수초짜리 작업인데 대가가 하루치 손절 감시다. **pid 락 판독의 소유자는 `engine/daemonPid.mjs` 하나다 — 사본을 만들지 마라**(전에 세 벌이었다)
- **재배치(`rollover-lines`)는 하루 1회다.** 멱등이 아니라 실행할 때마다 `holdingDays`가 +1이고 그것이 익일 청산을 앞당긴다(ARCHITECTURE §6.4)
- **캔들 수집은 데몬이 살아 있으면 스스로 건너뛴다** — KIS rate limiter 가 프로세스 단위라 겹치면 손절 감시 시세가 `EGW00201` 로 밀린다. 워크플로우 C 대로 데몬 종료 뒤 정산하면 걸리지 않는다
- **tick 은 유계다 — 무한 hang 이 아니라 `합계 예산`이 문제였다 (2026-08-26).** 아웃바운드 fetch 13곳 전부 타임아웃이 있다. 대신 `maybeHoldingPass` 가 관심 루프 안에서 후보마다 발동하는 **곱 효과**로 전면 지연 시 tick 이 ~370초까지 갔다(감시 임계 180·300초 초과 → 오경보). **관심 루프에만 예산을 건다**(`TICK_BUDGET_MS` 기본 120초 · 30~600초 clamp) — **보유 감시·체결 조회·일일손실 청산은 예산 대상이 아니다**(자르면 손절을 잃는다). 잘린 지점은 라운드로빈 커서가 기억하고, `lastWatchTick` 은 **완주했을 때만** 찍는다. **`process.exit` 형 워치독을 만들지 마라** — 데몬이 죽으면 감시가 0 이고 재기동 경로가 없다. 근거: [`docs/archive/WORK-2026-08-26-tick-budget.md`](docs/archive/WORK-2026-08-26-tick-budget.md)
- **`gui/main` 은 KIS 에 직접 닿지 않는다 — `test-gate` 가 지킨다 (2026-08-26 · 후보 P 종결).** limiter 가 모듈 in-memory 라 데몬과 **공유가 불가능**하고, 별도 limiter 는 예산(0.8건/초)을 넘겨 `EGW00201` → `daemon.mjs` 의 `if (!q) continue` 로 **그 tick 의 손절 판정을 조용히 유실시킨다.** **GUI 상세의 현재가는 이미 장중 실시간이다** — 데몬 → 미러 → Supabase 경로이고 지연은 보유 ~72초·관심 ~122초(화면 STALE 임계 5분 안쪽). **`snapshot.json` 기준값이라고 다시 적지 마라**(2026-08-25 S4 가 바꿨다). 근거: [`docs/archive/WORK-2026-08-26-p-gui-quote-ipc.md`](docs/archive/WORK-2026-08-26-p-gui-quote-ipc.md)

## 밟기 쉬운 함정 — 전부 실제로 밟았던 것들

- **매 세션 `npm --prefix gui run build:renderer`·`build:main`이 통과해야 한다.** GUI는 매매 코드가 아니지만 **데몬을 기동하는 유일한 경로**다. `renderer/dist/`는 gitignore라 구버전이 남는다 — `electron .`이 뜬다고 빌드가 된 게 아니다
- **GUI 재실행 전 기존 Electron을 죽여라.** 단일 인스턴스라 새 프로세스가 조용히 죽고 옛 창이 앞으로 나온다
- **설치본과 리포가 같은 KIS 계좌를 쓴다 — 계좌 잠금 때문에 데몬은 둘 중 하나만 뜬다.** 개발 중 기동이 거부되면 이걸 먼저 의심하라
- **`apply-plan.mjs` 를 검증 목적으로 돌릴 때는 `STOCK_ROOT` 를 임시 디렉터리로 돌린다** — 정상 케이스가 **실제 `state/plan-<오늘>.json` 을 저장한다**(2026-08-26에 밟았다). `--no-price-check --no-cash-check` 는 KIS 만 건너뛸 뿐 저장은 막지 않는다
- **빈 데이터 루트는 진짜로 비운다.** 테스트가 `mkdir -p state`를 곁들이면 "첫 실행에만 나는" 결함을 덮는다
- **`extraResources`에서 `supabase/`를 빼지 마라.** 빠져도 미러는 조용히 돌아서(`loadMigrations`가 `[]`) 다음 스키마 변경 때까지 아무도 모른다
- **새 아웃바운드 `fetch` 에는 반드시 타임아웃을 단다** — `engine/httpTimeout.mjs` 의 `httpTimeoutMs()`. 메인 루프가 직렬이라 응답 없는 호출 하나가 **손절 감시·하트비트·원격 STOP 을 한꺼번에 멈춘다**(예외가 아니라 대기라 로그도 안 남는다). 주문(POST)만 예외 — 멱등성과 얽혀 별도 판단이 필요하다
- **`test-gate.mjs` 의 async 테스트는 `await check(...)` 로 부른다** — 안 붙이면 **실행 전에 ✅ 로 찍히고** 본문이 나중에 돌아 해제된 mock·지워진 임시 디렉토리를 만난다(실제 카톡 spawn 까지 관측됐다)
- **`gui/renderer`에는 `--space-*` 토큰이 없다** — 웹 습관으로 쓰면 padding·gap이 0으로 접힌다. GUI CSS는 rem 직접 값이 컨벤션
- **웹 화면의 가장자리에 고정 요소를 두면 `env(safe-area-inset-*)`를 함께 넣는다.** `frontend/index.html`이 `viewport-fit=cover`라 콘텐츠가 아이폰 홈 인디케이터·노치 **아래까지 간다.** 후보 V 이전에는 고정 요소가 없어 무해했던 부채이고, 하단 탭 레일이 처음으로 밟았다. 폴백값을 반드시 준다(`env(..., 0px)`) — 미지원 브라우저에서 `calc()`가 통째로 무효가 된다
- **모바일 브라우저 문법은 폴백을 앞에 깐다** — `dvh`는 iOS Safari 15.4+이고, **모르는 브라우저는 선언을 통째로 무시한다**(`height: 100vh; height: 100dvh;` 순서로 쓴다). `justify-content: safe center`처럼 Safari 지원이 늦은 키워드는 아예 피한다 — 가운데 정렬은 양 끝 자식의 `margin-inline: auto`가 전 브라우저에서 같게 동작한다
- **안전 표시(`StatusBar`·`SafetyBanners`)는 `TabShell`의 고정 헤더가 소유한다 — 새 탭에는 달지 않는다.** 셸 **밖에** 화면을 만들 때만 직접 단다. `live` 배지와 단절 경고는 어느 화면에서도 사라지면 안 된다
- **용어 사전은 리포 루트 `shared/glossary.json` 한 벌뿐이다 — 트리 안으로 복사하지 마라.** `aka`는 모든 항목에 필수다(선택 필드면 TS 추론이 갈라져 소비자가 컴파일되지 않는다)
- **Vercel 환경변수를 빈 값으로 등록하면 배너가 침묵한다**(`Number('')`이 0). 배포 주소를 바꾸면 **사본 세 곳을 함께 고친다**: `gui/main/qrOnboarding.ts`의 `DEFAULT_WEB_APP_URL` · `.env`의 `WEB_APP_URL` · Edge Function 시크릿 `WEB_APP_URL`
- **`SUPABASE_SERVICE_ROLE_KEY`는 활성 상태다** — 미러가 켜져 있어 데몬을 돌리면 웹에 반영된다. 이 키가 비면 미러가 조용히 꺼지고 웹은 옛 값에서 멈춘다
- **웹에서 자식이 드래그를 쓰면 `data-no-drag-scroll` 을 단다.** `useDragScroll` 은 네이티브 리스너라 React 의 `stopPropagation()` 으로 못 막는다 — 합성 이벤트는 root 에 위임돼 조상의 네이티브 리스너가 **먼저** 실행된다
- **화면 확인용 더미를 Supabase 에 넣었으면 드라이런 테스트 전에 지운다.** 현재 드라이런 파티션은 **비어 있다**(2026-08-26 정리 완료 · 44건). 정리 SQL 과 티커로 지우면 안 되는 이유는 [`docs/STATUS.md`](docs/STATUS.md)
- **`.gitignore`의 `frontend/public/state/` 예외를 되살리지 마라** · **`docs/legacy-frontend-assets/` 백업을 다시 만들지 마라**(3테마 원문은 두 `index.css`가 소유한다)

---

## 프로젝트

국내(KOSPI/KOSDAQ) 주식 **자동매매(모의) 시스템**. 시장 국면을 판정하고 종목을 선발해 KIS 모의투자 계좌로 실주문을 내며, 손절·익절선을 관리하고 매매마다 카카오톡으로 전략 근거를 알린다.

**상세 설계는 두 문서로 갈린다** — 배포·데이터·화면은 [`docs/SystemDesign.md`](docs/SystemDesign.md), 엔진 내부(상태 스키마·KIS·리스크·카톡)는 [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md). **겹치면 SystemDesign이 이긴다**(재설계 이후 문서). 이 파일은 오케스트레이션 규칙만 담는다 — 매 세션 로드되므로 얇게 유지한다. 스펙이 필요하면 **해당 §절만** 읽는다(전체를 읽지 않는다).

---

## 제0원칙 — 비용은 사용자 승인 사항 (최우선)

**현재 서비스에 비용이 들어가는 변경을 임의로 하지 않는다.** 꼭 필요하다고 판단되면 **먼저 사용자에게 알리고 승인을 받는다.** 다른 모든 원칙보다 우선한다.

승인 없이 하지 않는 것:

- **유료 인프라 추가** — Vercel Blob·KV·Edge Config, Redis, DB, 외부 큐·모니터링 등. 무료 티어라도 초과 과금이 가능하면 승인 대상이다.
- **유료 플랜 전환** — Vercel Hobby → Pro, API 요금제 상향 등.
- **과금·한도에 걸리는 호출량 증가** — 폴링 주기 단축, 배치 확대, 크론 신설. KIS 호출 한도(§9.3)와 LLM 예산(제1원칙)도 여기 포함된다.
- **유료 의존성 도입** — 상용 라이선스 패키지·SaaS 연동.

설계 단계에서 비용이 드는 선택지가 유일한 답으로 보이면, **구현하지 말고 비용·대안을 정리해 사용자에게 묻는다.** 무료로 가능한 방식이 있으면 그쪽을 기본으로 제안한다.

---

## 제1원칙 — 토큰 예산

**LLM은 판단에만 쓴다. 반복·계산·감시는 Node 코드가 한다.**

- 장중(09:00~15:30) 감시 루프는 **LLM 0토큰**. 하루 약 2,000틱을 결정론적 엔진이 처리한다.
- 정상 운영일 LLM 호출 상한 **8회** (장전 4~7 + 장후 1~2). 상세: §2.2
- 새 기능을 만들 때 먼저 자문한다: **"이걸 결정론적 룰로 표현할 수 있나?"** 대부분 가능하다.
- 장중 LLM 호출은 원칙적으로 금지. 예외는 에스컬레이션(§2.3)뿐이며, **엔진이 스스로 에이전트를 부르지 않는다** — 사용자에게 카톡으로 알리고 사용자가 판단해 호출한다.

### 개발 세션 예산 (워크플로우 D)

위 예산은 장전·장중만 통제한다. **실제 토큰의 대부분은 개발 세션이 쓴다** — 실측 1건이 406턴·캐시읽기 8,071만 토큰(그 세션 비용의 69%)이었다. 컨텍스트가 커진 상태로 턴을 이어가면 비용은 초선형으로 늘어난다.

- **작업 단위 = 세션 단위.** 스펙 하나를 구현·리뷰·커밋했으면 세션을 끝낸다.
- **파일을 확인 목적으로 다시 읽지 않는다.** Edit·Write는 실패 시 에러를 낸다.
- **같은 파일을 5회 넘게 Edit하고 있으면 멈춘다.** 접근이 틀렸다는 신호다 — 설계를 다시 보고 Write 한 번으로 끝낸다.
- **넓은 탐색은 `Explore` 서브에이전트에 맡기고 결론만 받는다.**

---

## 에이전트 (9개)

### 조직 5역할

| 에이전트 | 역할 | 모델 | 담당 |
|----------|------|------|------|
| `trading-planner` | 기획자 | Opus | 요구사항→스펙, 전략 규칙 정의, 작업 분해·배정, 토큰 예산 관리 |
| `trading-engineer` | 개발자 | Opus | `engine/`·`scripts/` Node 구현, KIS 연동, 리스크 로직, 카톡 |
| `code-reviewer` | 리뷰어 | Opus | 정확성·리스크 결함 차단 + 과잉 설계 지적. **수정하지 않고 보고만** |
| `dashboard-designer` | 디자이너 | Sonnet | `frontend/` React·CSS, 포지션·손절선 시각화, 3테마 |
| `git-release-manager` | git 담당자 | Haiku | 커밋·푸시·Vercel 배포, 시크릿 유출 차단 |

**개발 방식: ponytail(게으른 시니어).** 개발자는 코드를 쓰기 전에 결정 사다리를 오른다 — 필요한가 → 이미 있나 → 표준 라이브러리인가 → 플랫폼 기능인가 → 기존 의존성인가 → 한 줄인가 → 그래도 필요하면 최소 코드. 요청되지 않은 추상화·보일러플레이트를 만들지 않고, 동작하는 가장 짧은 diff를 택한다.

**단, 안전장치는 간결성의 대상이 아니다.** 멱등성 가드·rate limiter·원자적 쓰기·입력 검증·보안은 짧아서 가치 있는 게 아니라 있어서 가치 있다. 리뷰어도 이들을 `yagni:`/`shrink:`로 지적하지 않는다.

### 도메인 4역할 (장전 판단 — LLM 예산 대상)

| 에이전트 | 역할 | 모델 | 호출 빈도 |
|----------|------|------|-----------|
| `market-regime-analyst` | 시장 국면 판정 | Sonnet | 하루 1회 (장전) |
| `stock-screener` | 종목 선발 | Sonnet | 하루 1회 (장전) |
| `fundamental-analyst` | 재무 등급 판정 | Sonnet | **캐시 미스 종목만** (0~3회) |
| `trade-strategist` | 진입가·손절·익절·수량 확정 | Opus | 하루 1회 + 장후 조건부 |

**알림·정산·라인 재배치는 에이전트가 아니다.** 전부 스크립트가 하는 일이며 토큰이 들지 않는다.

---

## 워크플로우

**명령줄은 [`docs/COMMANDS.md`](docs/COMMANDS.md)에 있다 — 실행 직전에 연다**(회귀 테스트에는 선행 빌드가 붙은 것들이 있다).

### A. 장전 브리핑 (08:30, 순차 — 앞 단계 출력이 뒤 단계 입력)

1. `market-regime-analyst` → `state/regime.json` (국면 + 리스크 파라미터)
2. `stock-screener` → 후보 5~8종목. **`DOWNTREND`면 빈 리스트로 끝내고 3~4단계를 건너뛴다**
3. `fundamental-analyst` → 캐시 미스 종목만 등급 판정. D등급 제외
4. `trade-strategist` → `state/plan-YYYY-MM-DD.json` (실시간 시세 기준 가격 확정)
5. `apply-plan.mjs` — 스키마·정합성 검증

병렬 실행하지 않는다. 국면이 종목 선발을, 재무가 계획을 제약하므로 순서가 의미를 갖는다.

### B. 장중 집행 (08:50~15:40, LLM 0토큰)

데몬이 보유 10초·관심 60초 주기로 폴링하며 손절·익절을 판정하고 KIS 모의주문을 내고 카톡을 보낸다. **Claude는 개입하지 않는다.**

### C. 장후 정산 (15:40)

1. `settle-day.mjs` — 정산 + 프론트 스냅샷 + **캔들 수집**(KIS 약 2분 · 급하면 `--no-candles`)
2. `rollover-lines.mjs` — 익일 손절·익절선 룰 재배치 (§6.4)
3. **국면 변경 또는 룰 처리 불가 포지션이 있을 때만** `trade-strategist` 호출
4. 사용자가 요청하면 `git-release-manager`로 스냅샷 커밋·배포

**드라이런으로 엔진을 돌린 날은 1~3 전부를 드라이런 대상으로 한다.** 1·2는 `--dry-run`을 붙이고, 3의 에이전트에게는 `state/positions.dryrun.json`을 고치라고 명시한다. 빠뜨리면 테스트가 실보유 종목의 손절선을 바꾼다(§4.3).

### D. 개발·변경 요청

1. `trading-planner` — 스펙 확정 (사다리 1번 YAGNI 판단은 기획자 권한)
2. `trading-engineer`(엔진) 또는 `dashboard-designer`(UI) — 구현 + 드라이런 검증
3. `code-reviewer` — 리뷰. **차단 항목이 있으면 2번으로 돌아간다**
4. 사용자 요청 시 `git-release-manager` — 커밋·배포
5. **작업이 끝나면 스펙을 [`docs/archive/`](docs/archive/)로 옮긴다.**

**스펙 없이 구현에 들어가지 않는다.** 리스크 로직 변경은 특히 기획자를 먼저 거친다.

**백로그·리뷰가 적어 둔 전제는 착수할 때 실측으로 확인한다 (2026-08-26에 두 번 걸렸다).**
O-3 은 *"Windows에서 손자 프로세스가 살아남는다"* 를 전제로 등록됐는데 **세 조건 모두에서
재현되지 않아** 코드 없이 닫혔다. 같은 날 리뷰어의 *"maxPrice는 build-plan이 100% 채운다"* 는
룰 경로에서만 참이었고 — **LLM 경로를 놓쳐** 하마터면 브리핑 재개일에 계획이 통째로 거부될
뻔했다. **전제가 틀리면 스펙 전체가 틀린다.** 확인이 실측 몇 분이면 그것부터 한다.

**종결된 스펙을 `docs/`에 두지 않는다.** 상태 헤더만 `완료`로 고치고 남겨두면 다음 세션이 진행 중인 작업으로 읽는다 — 실제로 그렇게 17건이 쌓여 2026-08-11에 한꺼번에 치웠다. 옮길 때 함께 하는 것:

- 살아 있는 문서가 그 스펙을 참조하면 링크에 `archive/` 경로를 붙인다
- [`docs/STATUS.md`](docs/STATUS.md)의 "최근 작업 이력"에 커밋 해시와 함께 남기고 **직전 2건만 남긴다.** 그 앞은 `git log`와 archive가 소유한다
- `docs/`에는 **살아 있는 스펙만** 둔다 — 진행 중이거나, 재판단 대기이거나, 백로그인 것

**리뷰 없이 커밋하지 않는다.** `engine/`의 주문·리스크 코드는 예외 없이 3번을 거친다. 리뷰어의 차단 항목(`idem:` `ratelimit:` `atomic:` `money:` `order:` `stoploss:` `guess:` `secret:` `race:` `live:` `bug:`)은 권고가 아니라 커밋 게이트다.

### 단일 영역 요청

사용자가 특정 작업만 명시하면 파이프라인 없이 해당 에이전트만 단독 실행한다.
예: "삼성전자 재무만 봐줘" → `fundamental-analyst` 단독 / "대시보드 정리해줘" → `dashboard-designer` 단독

---

## 운영 규칙

1. **가격 추측 금지.** 모든 가격은 `scripts/get-price.mjs` 또는 KIS API에서 온 값만 쓴다. 조회 실패 시 추측으로 메우지 말고 해당 종목을 제외하거나 사용자에게 알린다. (과거 LLM 추측가가 실제와 10~25% 어긋난 사례 있음 — 손절선이 현재가 위에 놓이면 진입 즉시 청산된다.)
2. **손절 우선.** 손절 판정이 항상 익절보다 먼저 검사된다(§6.1). 손절선은 **상향만 허용, 하향 금지**(§6.4).
3. **`DOWNTREND`에서 신규 진입 금지.** 어떤 에이전트도 이 규칙을 우회하지 않는다.
4. **현금 현물만 거래한다.** **미수·신용융자·선물·옵션·ELW·CFD·공매도(대주)·레버리지/인버스 상품은 전면 금지**다. 매수 금액은 **주문가능현금(`ord_psbl_cash`)을 절대 넘지 않고**, 매도 수량은 보유 수량을 넘지 않는다. 상세와 4층 방어는 [`docs/SystemDesign.md`](docs/SystemDesign.md) §4.4. **이 제한을 완화하는 변경은 사용자 승인 사항이다.**
5. **`TRADING_MODE=live`는 기본 비활성.** 실전 전환은 사용자의 명시적 지시가 있을 때만. **전환 전 [`docs/WORK-NEXT-backlog.md`](docs/WORK-NEXT-backlog.md)의 "실운영 전 선결 과제"가 비어 있어야 한다** — 남아 있으면 사용자에게 그 목록을 먼저 알린다.
6. **배포는 사용자 요청 시에만.** 분석·구현이 끝났다고 자동 커밋·배포하지 않는다.
7. **로컬 `npm run build` 금지.** Vercel이 빌드한다. 타입 확인은 `npx tsc --noEmit`.
8. **시크릿 보호.** `.env`·`state/`·`cache/`는 커밋하지 않는다. 앱키를 프론트 번들에 넣지 않는다.
9. **투자 자문 아님.** 모든 산출물에 면책 문구를 포함한다. 모의투자 성과는 실거래를 보장하지 않는다.
10. **한국어.** 모든 산출물·주석·커뮤니케이션은 한국어로 작성한다.

---

## 문서 지도

| 문서 | 담당 범위 · 언제 여는가 |
|------|------------------------|
| `CLAUDE.md` (이 파일) | 오케스트레이션 규칙. **매 세션 로드되므로 얇게 유지한다** |
| [`docs/COMMANDS.md`](docs/COMMANDS.md) | 자주 쓰는 명령 전부. **명령을 실행하기 직전에 연다** — 회귀 테스트에는 선행 빌드가 붙은 것들이 있다 |
| [`docs/STATUS.md`](docs/STATUS.md) | 현재 상태·트리별 역할·최근 작업 이력. **무엇이 이미 돌아가는지 확인할 때, 드라이런 테스트 전(더미 정리 SQL), 직전 세션이 뭘 했는지 알아야 할 때** |
| [`docs/SystemDesign.md`](docs/SystemDesign.md) | **재설계 이후 SSOT** — 배포·데이터 모델·신뢰 경계·화면·이행 경로 |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | 엔진 내부 — 상태 스키마·KIS API·리스크 로직·카톡·안전장치 |
| [`docs/WORK-NEXT-backlog.md`](docs/WORK-NEXT-backlog.md) | **다음 작업 후보·보류 항목·재판단 대상이 전부 여기 있다.** 무엇을 할지 정할 때 연다 |
| `docs/WORK-*.md` | 살아 있는 스펙 — 진행 중이거나 재판단 대기인 것만 |
| [`docs/archive/`](docs/archive/) | 종결 스펙. **재설계 이전 전제가 섞여 있다 — README를 먼저 읽는다**(단계 1·2·2.5 스펙은 예외로 현행과 어긋나지 않는다). 문서 안 "상태:" 헤더가 `진행`으로 남아 있어도 전부 끝난 것이다 |

**두 설계 문서가 겹치면 `SystemDesign.md`가 이긴다.** 2026-08-10 재설계 이후 문서이기 때문이다. `ARCHITECTURE.md`의 배포·디렉토리 서술에는 재설계 이전 상태가 남아 있을 수 있다.
