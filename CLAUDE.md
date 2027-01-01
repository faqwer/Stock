# CLAUDE.md

국내(KOSPI/KOSDAQ) 주식 **자동매매 시스템**. 룰로 시장 국면을 판정하고 종목을 골라 KIS 계좌로 주문을 내고, 손절·익절선을 관리하고, 매매마다 텔레그램으로 근거를 알린다. 1인용 self-hosted — 각자 PC 데몬 + 자기 Supabase + 자기 KIS 계좌이고 데이터는 완전 격리다.

> **이 파일에는 살아 있는 지시만 둔다**(매 세션 로드된다). 종결 이력은 [`docs/STATUS.md`](docs/STATUS.md)·[`docs/archive/`](docs/archive/)·`git log`, 다음 작업의 순서는 [백로그](docs/WORK-NEXT-backlog.md) 🗓 가 소유한다(⛔ 여기 사본 금지).

## 지금 상태

- **`live`(실거래)는 L0(소액 실측)만 승인됐다** — mini_pc 1대 · 실계좌 100만 원 · 첫날 2026-12-24 · [스펙](docs/WORK-2026-12-22-live-transition-spec.md). 자금·PC·한도를 넓히는 것은 새 승인이다. ⛔ 전환 버튼·실전 키·원격 SQL 은 사람만 한다. 모드 원천은 `.env` 1곳이고 전환은 GUI 설정의 버튼이다(버튼이 있는 것은 `live` 승인이 아니다).
- **아침·장후 자동화가 운영 중이다 — GUI 가 떠 있을 때만 돈다**(타이머의 주인이 GUI 다 · GUI 를 켜 두는 것이 무장이다 · 늦게 켠 날은 소급하지 않는다). ⛔ 자동 실행을 끄거나 줄이는 것도 별도 커밋이다. 시각·순서는 아래 워크플로우, 조항은 `morning.md`.
- **장전 브리핑 LLM 트랙은 배제다**(2026-10-20 사용자 판정 · 정례 재개 없음). 룰 파이프라인(`premarket.mjs`)은 배제 대상이 아니고 매 거래일 돈다.
- KIS 앱키는 로컬 `.env` 를 벗어나지 않는다. 미러는 push 전용이고, 장전·장후에 `sync-state` 가 로컬과 Supabase 를 양방향으로 맞춘다(`AU`).

## 재발 방지 조항 — 고치기 전에 읽는다

⛔ **매매 코드(`engine/`·`scripts/`·`gui/main`·`supabase/`)를 고치기 전에 해당 파일을 읽지 않은 채 수정하지 마라.** 영역별 `CLAUDE.md` 가 자동으로 불러오지만 셸로 읽으면 로드되지 않는다 — 그때는 직접 연다. 조항은 그 파일 1곳만 고친다(⛔ 여기 사본 금지).

| 파일 ([`docs/guardrails/`](docs/guardrails/)) | 영역 |
|---|---|
| [`morning.md`](docs/guardrails/morning.md) | 장전 1·2단계 · 자동 START · 브리핑 게이트 · 데몬 생존 판정 |
| [`mirror-sync.md`](docs/guardrails/mirror-sync.md) | Supabase 미러 · 상태 동기화 · 다른 PC 가드 · 명령 큐 · 클라우드 감시자 |
| [`external-io.md`](docs/guardrails/external-io.md) | 텔레그램 · 뉴스 점검(`M`) · DART 공시 · 아웃바운드 호출 |
| [`risk-orders.md`](docs/guardrails/risk-orders.md) | 손절·매도 수량 · 현금 · 일일 손실 · 주문 확정 · 비중 상한 · tick 예산 |
| [`strategies.md`](docs/guardrails/strategies.md) | 전략 · DOWNTREND · 정원 · 시딩 · 진입 가격 계약 |
| [`postclose.md`](docs/guardrails/postclose.md) | 장후 정산 · 재배치(rollover) |
| [`gates.md`](docs/guardrails/gates.md) | `test-gate` 규약 · 테스트 함정 |
| [`ui.md`](docs/guardrails/ui.md) | GUI·웹 화면 · 로그인 |

## 확정된 설계 결정 — 재추론 금지

상세와 이유는 위 표의 파일이 소유한다. 여기에는 어느 작업에서나 지켜야 하는 것만 둔다.

- START 는 로컬 GUI 만 · STOP 은 웹도 허용(RLS 로 DB 강제) · 전략 선택·편집은 GUI 전용
- GUI 는 웹 화면의 상위집합이다 — 웹에 화면을 만들면 GUI 에도 만든다. 새 화면은 카드가 아니라 탭이다
- 데이터 루트는 설치 폴더 **밖**(NSIS 가 `$INSTDIR` 을 지운다) · 설치본의 코드 루트 `resources/` 는 **쓰기 대상이 아니다**
- `TRADING_MODE` 기본 `paper`, `KIS_BASE_URL` 은 여기서 파생(SystemDesign §7.1.3)
- 전략 전환 시 **진입 당시 전략 유지**(SystemDesign §5.2.1) · 수동 추가 종목도 **게이트 우회 없음**(SystemDesign §7.3)
- 웹은 `positions`·`watchlist` 를 60초 폴링으로만 읽는다 — ⛔ `postgres_changes` 구독·`replica identity full` 금지(청산 시점이 샌다)
- ⛔ `shouldCreateUser: false` 와 Supabase Sign Ups 비활성화를 빼지 마라(제3자가 가입해 계좌를 본다)
- ⛔ `gui/main` 은 KIS 에 직접 닿지 않는다 · 임대 없이 데몬 가동 중 KIS 를 부르지 않는다(손절 시세가 조용히 유실된다)
- ⛔ 데몬을 스스로 끝내는 워치독(`process.exit`)을 만들지 마라 — 재기동 경로가 없어 손절 감시가 0 이 된다
- 새 아웃바운드 `fetch` 에는 반드시 타임아웃(`engine/httpTimeout.mjs`) · 주문(POST)만 예외
- **설정값이 없으면 승계하되, 손상된 값은 고치지 말고 마지막 게이트가 거부하게 둔다** — 기본값이 대개 가장 느슨해서 "고치면" 상한이 풀린다

## 밟기 쉬운 함정 — 실행할 때

- **매 세션 `npm --prefix gui run build:renderer`·`build:main` 이 통과해야 한다.** GUI 는 데몬을 기동하는 유일한 경로이고 `renderer/dist/` 는 gitignore 라 구버전이 남는다 — `electron .` 이 뜬다고 빌드된 게 아니다
- **설치본과 리포가 같은 KIS 계좌를 쓴다 — 데몬은 둘 중 하나만 뜬다.** 기동이 거부되면 이걸 먼저 의심하라
- **`apply-plan.mjs` 를 검증할 때는 `STOCK_ROOT` 를 임시 디렉터리로 돌린다** — 정상 케이스가 실제 `state/plan-<오늘>.json` 을 저장한다(`--no-price-check --no-cash-check` 도 저장은 막지 않는다)
- **재배치(`rollover-lines`)는 하루 1회다** — 실행할 때마다 `holdingDays` 가 +1 이라 익일 청산이 앞당겨진다
- **`SUPABASE_SERVICE_ROLE_KEY` 는 활성 상태다** — 데몬을 돌리면 웹에 반영된다
- **화면 확인용 더미를 Supabase 에 넣었으면 드라이런 전에 지운다.** ⛔ `dry_run` 조건만으로 지우지 마라 — 모의투자 이력 52건이 함께 있다(정리 SQL 은 [`docs/STATUS.md`](docs/STATUS.md))
- Linux 에서 `test-gate` 의 O-3 "손자도 남지 않는다" 1건은 항상 ❌ 다(환경 차이) — 다른 ❌ 가 하나라도 있으면 진짜 실패다

---

## 제0원칙 — 비용은 사용자 승인 사항 (최우선)

**비용이 들어가는 변경을 임의로 하지 않는다.** 꼭 필요하면 **먼저 알리고 승인을 받는다.** 다른 모든 원칙보다 우선한다. 승인 없이 하지 않는 것:

- **유료 인프라 추가** — Vercel Blob·KV·Edge Config, Redis, DB, 외부 큐·모니터링 등. 무료 티어라도 초과 과금이 가능하면 승인 대상이다
- **유료 플랜 전환** — Vercel Hobby → Pro, API 요금제 상향 등
- **과금·한도에 걸리는 호출량 증가** — 폴링 주기 단축, 배치 확대, 크론 신설. KIS 호출 한도(ARCHITECTURE §5.3)와 LLM 예산(제1원칙)도 포함된다
- **유료 의존성 도입** — 상용 라이선스 패키지·SaaS 연동

비용이 드는 선택지가 유일한 답으로 보이면 **구현하지 말고 비용·대안을 정리해 묻는다.** 무료로 가능하면 그쪽을 기본으로 제안한다.

## 제1원칙 — 토큰 예산

**LLM 은 판단에만 쓴다. 반복·계산·감시는 Node 코드가 한다.**

- 장중(09:00~15:30) 감시 루프는 **LLM 0토큰**. 정상 운영일 호출 상한 **2회**(장전 0~1 · 장후 0~2 · ARCHITECTURE §2.2)
- 새 기능은 먼저 **"결정론적 룰로 표현할 수 있나?"** 를 묻는다
- 장중 LLM 호출의 예외는 에스컬레이션(ARCHITECTURE §2.3)뿐이고 **엔진이 스스로 에이전트를 부르지 않는다** — 텔레그램으로 알리고 사용자가 호출한다
- **개발 세션:** 작업 단위 = 세션 단위 · 확인 목적으로 파일을 다시 읽지 않는다 · 같은 파일을 5회 넘게 Edit 하면 멈추고 설계를 다시 본다 · 넓은 탐색은 `Explore` 에 맡기고 결론만 받는다

---

## 에이전트 (9개)

정의는 `.claude/agents/*.md` 가 소유한다. 여기에는 거기 없는 판단만 남긴다.

- **개발 방식은 ponytail(게으른 시니어)** — 필요한가 → 이미 있나 → 표준 라이브러리 → 플랫폼 기능 → 기존 의존성 → 한 줄 → 그래도 필요하면 최소 코드. 요청되지 않은 추상화를 만들지 않는다
- **안전장치는 간결성의 대상이 아니다** — 멱등성 가드·rate limiter·원자적 쓰기·입력 검증·보안을 `yagni:`/`shrink:` 로 지적하지 않는다
- **장전 4종(`market-regime-analyst`·`stock-screener`·`fundamental-analyst`·`trade-strategist`)은 정례 호출이 없다** — 사용자가 부르는 비상용이고 산출물은 `apply-plan` 게이트를 지난다
- 알림·정산·라인 재배치는 에이전트가 아니라 스크립트가 한다

## 워크플로우

하루 흐름의 상세는 [`docs/OVERVIEW.md`](docs/OVERVIEW.md) §2, 명령줄은 [`docs/COMMANDS.md`](docs/COMMANDS.md) 에 있다(**실행 직전에 연다**).

### A. 장전 (룰 · LLM 0토큰 · 자동)

1. **08:00 1단계** — `sync-state --sync` → `market-indicators` → `decide-regime` → `screen-candidates` → 재무 캐시
2. **08:55 데몬 자동 START** — 1단계가 돌고 있으면 차단이 아니라 지연이다(상한 09:20)
3. **09:03 2단계** — `build-plan` → `apply-plan` → `state/plan-<날짜>.json`. 가격선은 정규장 체결가로만 잡는다

수동 전체 실행은 `node --env-file=.env scripts/premarket.mjs` — **09:00 이후에 쓴다**(그 전에는 전 종목이 거부돼 정상적으로 실패한다).

### B. 장중 (09:00~15:40 · LLM 0토큰)

데몬이 보유 10초·관심 60초 주기로 손절·익절을 판정하고 주문·알림을 낸다. **Claude 는 개입하지 않는다.**

### C. 장후 정산 (GUI 가 거래일 15:50~22:00 에 자동 실행)

1. `settle-day.mjs`(급하면 `--no-candles` 로 캔들 수집을 건너뛴다) → 2. `rollover-lines.mjs` → 3. `kis-master.mjs`(월초에만 · 스스로 판정) → `sync-state --sync`
4. **국면 변경 또는 룰 처리 불가 포지션이 있을 때만** `trade-strategist` 호출(자동화 대상 아님)

자동화는 데몬을 STOP 시키지 않는다. 데몬이 살아 있으면 기다리고 22:00 까지 못 돌면 알린다.

**드라이런으로 엔진을 돌린 날은 1·2·4 를 드라이런 대상으로 한다 — 자동 경로도 같다**(3 은 드라이런 축이 없다 · 오늘 하트비트에서 짝을 읽고, 기동 이력이 없으면 아무것도 실행하지 않는다). 1·2 는 `--dry-run` 을 붙이고 4 의 에이전트에게는 `state/positions.dryrun.json` 을 고치라고 명시한다. 빠뜨리면 테스트가 실보유 종목의 손절선을 바꾼다(ARCHITECTURE §4.3).

### D. 개발·변경 요청

1. `trading-planner` — 스펙 확정. **스펙 없이 구현에 들어가지 않는다**(리스크 로직은 특히) · 만들 필요가 있는지(YAGNI)는 기획자가 판단한다
2. `trading-engineer`(엔진) 또는 `dashboard-designer`(UI) — 구현 + 드라이런 검증
3. `code-reviewer` — **리뷰 없이 커밋하지 않는다.** 차단 항목(`idem:` `ratelimit:` `atomic:` `money:` `order:` `stoploss:` `guess:` `secret:` `race:` `live:` `bug:`)은 권고가 아니라 커밋 게이트이고, 있으면 2 로 돌아간다
4. 사용자 요청 시 `git-release-manager` — 커밋·배포
5. **구현·리뷰 통과·커밋(스펙이 요구하면 실물 확인)까지 끝나면 스펙을 [`docs/archive/`](docs/archive/) 로 옮긴다** — ⛔ 승인 시점에 옮기지 마라. 링크에 `archive/` 를 붙이고, [`docs/STATUS.md`](docs/STATUS.md) 최근 이력에 해시와 함께 직전 2건만 남긴다. `docs/` 에는 살아 있는 스펙만 둔다

**백로그·리뷰가 적어 둔 전제는 착수할 때 실측으로 확인한다** — 전제가 틀리면 스펙 전체가 틀린다.

특정 작업만 명시한 요청은 파이프라인 없이 해당 에이전트만 단독 실행한다("삼성전자 재무만 봐줘" → `fundamental-analyst`).

---

## 운영 규칙

(§6.1·§6.4 는 ARCHITECTURE)

1. **가격 추측 금지.** 모든 가격은 `scripts/get-price.mjs` 또는 KIS API에서 온 값만 쓴다. 조회 실패 시 추측으로 메우지 말고 해당 종목을 제외하거나 사용자에게 알린다. (과거 LLM 추측가가 실제와 10~25% 어긋난 사례 있음 — 손절선이 현재가 위에 놓이면 진입 즉시 청산된다.)
2. **손절 우선.** 손절 판정이 항상 익절보다 먼저 검사된다(§6.1). 손절선은 **상향만 허용, 하향 금지**(§6.4). **예외 없음** — 월간 보유는 삭제됐다(`EU` ② · 2026-12-09). 손절선 없는 잔여 포지션은 장후 재배치(`F`)가 다음 장 시가 매도를 예약한다.
3. **`DOWNTREND`에서 신규 진입 금지 — 예외는 하락장 허용 목록(`DOWNTREND_ELIGIBLE_KEYS` · 현재 `downtrend-rs-breakout`·`downtrend-second-pullback`·`downtrend-panic-rebound` 3개(EI 2026-11-18 · FT-E 2026-12-14 사용자 승인))에 있고 GUI 하락장 매핑에 넣은 전략뿐이다 (`CN` · `CN-4` · 2026-10-20 사용자 승인).** 그 전략들만 · 합계로 · 단기 매매 몫만 · 동시 보유 ≤ 2(`DOWNTREND_MAX_POSITIONS`) · 노출 ≤ 20%(`DOWNTREND_EXPOSURE_PCT`) · 일일 손실 한도 −2% 보다 느슨해질 수 없다. 다른 전략·사용자 정의 전략은 DOWNTREND 진입 금지 그대로이고, 어떤 에이전트도 이 규칙을 우회하거나 예외를 넓히지 않는다(넓히는 변경은 사용자 승인 사항). 허용 목록에 키를 더하는 것도 넓히는 변경이다.
4. **현금 현물만 거래한다.** **미수·신용융자·선물·옵션·ELW·CFD·공매도(대주)·레버리지/인버스 상품은 전면 금지**다. 매수 금액은 **주문가능현금(`ord_psbl_cash`)을 절대 넘지 않고**, 매도 수량은 보유 수량을 넘지 않는다. 상세와 4층 방어는 [`docs/SystemDesign.md`](docs/SystemDesign.md) §4.3. **이 제한을 완화하는 변경은 사용자 승인 사항이다.**
5. **`TRADING_MODE=live`는 기본 비활성.** 실전 전환은 사용자의 명시적 지시가 있을 때만. **전환 전 [`docs/WORK-NEXT-backlog.md`](docs/WORK-NEXT-backlog.md)의 "실운영 전 선결 과제"가 비어 있어야 한다** — 남아 있으면 사용자에게 그 목록을 먼저 알린다.
6. **배포는 사용자 요청 시에만.** 분석·구현이 끝났다고 자동 커밋·배포하지 않는다.
7. **로컬 `npm run build` 금지.** Vercel이 빌드한다. 타입 확인은 `npx tsc --noEmit`.
8. **시크릿 보호.** `.env`·`state/`·`cache/`는 커밋하지 않는다. 앱키를 프론트 번들에 넣지 않는다.
9. **투자 자문 아님.** 모든 산출물에 면책 문구를 포함한다. 모의투자 성과는 실거래를 보장하지 않는다.
10. **한국어.** 모든 산출물·주석·커뮤니케이션은 한국어로 작성한다. ⛔ **사용자에게 하는 대답은 한글로만 한다** — 영어 문장으로 답하지 마라(코드·명령·식별자·파일 경로만 예외 · 2026-12-16 사용자 지시).

---

## 문서 지도

| 문서 | 언제 여는가 |
|------|------------|
| [`docs/OVERVIEW.md`](docs/OVERVIEW.md) | 전체 그림이 헷갈릴 때 — 한 장 지도 |
| [`docs/COMMANDS.md`](docs/COMMANDS.md) | 명령을 실행하기 직전 — 회귀 테스트에는 선행 빌드가 붙은 것들이 있다 |
| [`docs/STATUS.md`](docs/STATUS.md) | 무엇이 돌아가는지 · 직전 세션이 뭘 했는지 · 드라이런 전(더미 정리 SQL) |
| [`docs/SystemDesign.md`](docs/SystemDesign.md) | 배포·데이터 모델·신뢰 경계·화면 — **다른 설계 문서와 겹치면 이것이 이긴다** |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | 엔진 내부 — 상태 스키마·KIS·리스크·텔레그램·안전장치 |
| [`docs/WORK-NEXT-backlog.md`](docs/WORK-NEXT-backlog.md) | 무엇을 할지 정할 때 — 후보·보류·재판단 대상 전부 |
| `docs/WORK-*.md` | 살아 있는 스펙 |
| [`docs/archive/`](docs/archive/) | 종결 스펙 — README 를 먼저 읽는다(재설계 이전 전제가 섞여 있고, 상태 헤더가 `진행` 이어도 끝난 것이다) |

설계 문서는 **해당 § 절만** 읽는다.
