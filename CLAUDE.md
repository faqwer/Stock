# CLAUDE.md

> **다음 작업:** **미정 — 사용자가 고른다.** 후보 T-1d(상세 창 캔들 차트)는 개정 6~9 실측까지 끝나 닫혔다. **`CLAUDE.md` 가 약 32,000자다**(감량 스펙 작성 시점 18,111자의 1.8배) — 매 세션 로드되므로 감량이 가장 급한 후보다([스펙](docs/WORK-2026-08-20-claude-md-slimming.md) · 구조 미확정).
> **캔들 수집은 데몬이 살아 있으면 스스로 건너뛴다** — KIS rate limiter 가 프로세스 단위라 겹치면 손절 감시 시세가 EGW00201 로 밀린다. 워크플로우 C 대로 데몬 종료 뒤 정산하면 걸리지 않는다.
>
>
> **이행 단계 (SystemDesign §12):** ~~`0`~~ → ~~`0.5`~~ → ~~`1` Supabase 미러~~ → ~~`2` 모바일 웹 조회~~ → ~~`2.5` 설치본 전환~~ → ~~`3` 명령 큐·STOP~~ → ~~`4` 전략 테이블화~~ → ~~`5` 장애 방어~~. **이행 경로는 전부 닫혔다** — 남은 것은 `live` 승인 스펙과 백로그다.
> **각 단계 끝에서 시스템이 정합적이었다.** 이 원칙은 앞으로의 작업에도 그대로 적용한다.
>
> **재설계 요지 (2026-08-10 사용자 결정):** 1인용 self-hosted 도구를 여러 명이 각자 복제해 쓴다. 각자 PC 데몬 + 자기 Supabase + 자기 KIS 계좌, **데이터 완전 격리.** 데몬이 상태를 Supabase로 **단방향 push**하고 Vercel 웹 껍데기로 조회한다. **KIS 앱키는 로컬 `.env`를 벗어나지 않는다.** 회원·권한·키 위탁 없음.
>
> **지금 무엇이 돌아가는가:** 데몬(`paper`) + Supabase 미러 + [배포된 웹 뷰어](https://stock-faqwer.vercel.app/) + **NSIS 설치본**(리포 없이 혼자 돈다). 웹과 설치본 모두 **실기기 실측을 마쳤다 — 재검증 대상이 아니다.**
>
> **확정된 설계 결정 — 재추론 금지:**
> - START는 로컬 GUI만 · STOP은 웹도 허용(RLS로 DB 강제) · **전략 선택·편집도 GUI 전용**(2026-08-18 재확인 — 참고 앱은 웹에서 자동매매를 켜지만 우리는 안 한다 · 백로그 후보 T)
> - 데이터 루트는 설치 폴더 **밖**(NSIS가 `$INSTDIR`을 지운다) · 코드 루트는 설치본에서 `resources/`이고 **쓰기 대상이 아니다**
> - `TRADING_MODE` 기본 `paper`, `KIS_BASE_URL`은 여기서 파생(§7.1.3)
> - 전략 전환 시 **진입 당시 전략 유지**(§5.2.1) · 수동 추가 종목도 **게이트 우회 없음**(§7.3)
> - **`positions`·`watchlist`는 웹에서 60초 폴링으로만 읽는다 — `postgres_changes` 구독 금지.** Realtime의 DELETE가 RLS를 우회하는데 데몬은 이 두 테이블의 행을 실제로 지운다 → 청산·탈락 시점이 anon으로 샌다. 구독 3종은 `daemon_heartbeat`·`orders`·`fills`. **`replica identity full`을 걸면 유출이 되살아난다**(`supabase-selftest.mjs`가 매 실행 감지).
> - `VITE_APP_MIN_SCHEMA_VERSION`은 **`6`**(v4=selftest 전용 RPC · v5=웹 STOP 의 `daemon_commands` · v6=전략 테이블. 미달이면 배너 + STOP 버튼 잠금). **v7(감시자)·v8(미기동)·v9(포착가)·v10(캔들)·v11(트리거가)은 올리지 않았다** — 올리면 배포 안 한 사용자에게 헛배너가 뜨고 STOP 버튼이 잠긴다. 캔들·트리거가는 표시용이라 없으면 차트만 비거나 기준선이 포착가로 접힌다
> - **매직링크는 앱 루트로 돌아온다 — `/callback` 라우트를 만들지 마라.** 토큰이 경로가 아니라 fragment에 실린다. 등록할 Redirect URL도 `<웹앱주소>/`(끝 슬래시 포함)
> - **`shouldCreateUser: false` + 사용자 Supabase의 Sign Ups 비활성화는 안전장치다 — 빼지 마라.** 기본값이면 QR을 본 제3자가 자기 이메일로 가입해 포지션·주문·손절선을 전부 연다. **프로젝트 설정 차단이 본체**이고 클라이언트 플래그는 우리 화면만 막는다
> - **클라우드 감시자는 알림만 보낸다 — 두 축.** **(v7 응답 없음)** 하트비트 5분 단절 + `running=true` + 드라이런 아님. **(v8 미기동)** `running=false` + 평일(SQL `dow between 1 and 5`) + 09:15 이후 + 하트비트 `is_trading_day is true` + `dry_run=false` + 포지션 있음(`dry_run=false`). **v7 이 먼저 평가되고 v7 이 안 잡은 경로만 v8 이 본다** — 두 축이 같은 `stale_alerted_at` 을 공유해 사이클당 1건만 발송. `pg_net` 비동기라 **발송 실패 재시도 없음**(폭주 방지). `.env` 의 `WATCHDOG_INVOKE_KEY` 가 비면 전부 no-op. 임시공휴일에는 v8 가 카톡 1회 오경보(수용 · 자금 손실 없음)
> - **재배치(`rollover-lines`)는 하루 1회다.** 멱등이 아니라 실행할 때마다 `holdingDays`가 +1이고 그것이 익일 청산을 앞당긴다(ARCHITECTURE §6.4)
>
> **인간 관문:** **부분 개봉** — **데몬 자동 START 는 S1 로 열렸다**(GUI 가 떠 있으면 08:50 · `dueTrigger` 재사용 · `checkStartBlocked` 게이트 통과 필수 · 성공/실패 카톡 · paper/live 문구 갈림 · 09:20 이후 GUI 켠 경우 `staleToday` 배지). 브리핑 자동화(S2)는 §8-6 실측 대기. **웹 START 는 그대로 불가**(RLS 유지 · §4.2 의 세션 탈취 근거는 자동 기동과 무관) · `live` 도 자동 대상이나 **모드 전환 자체는 수동**(§7.1.2).
> **`live`(실거래) 전환은 아직 승인 없음.** 승인 시 별도 스펙 필요 — F·H-2·UNTRACKED 소액 실측을 묶는다.
>
> **밟기 쉬운 함정 (전부 실제로 밟았던 것들):**
> - **매 세션 `npm --prefix gui run build:renderer`·`build:main`이 통과해야 한다.** GUI는 매매 코드가 아니지만 **데몬을 기동하는 유일한 경로**다. `renderer/dist/`는 gitignore라 구버전이 남는다 — `electron .`이 뜬다고 빌드가 된 게 아니다
> - **GUI 재실행 전 기존 Electron을 죽여라.** 단일 인스턴스라 새 프로세스가 조용히 죽고 옛 창이 앞으로 나온다(기동 로그 3줄이 안 찍혔으면 그 상황)
> - **설치본과 리포가 같은 KIS 계좌를 쓴다 — 계좌 잠금 때문에 데몬은 둘 중 하나만 뜬다.** 개발 중 기동이 거부되면 이걸 먼저 의심하라
> - **빈 데이터 루트는 진짜로 비운다.** 테스트가 `mkdir -p state`를 곁들이면 "첫 실행에만 나는" 결함을 덮는다(2.5 S4에서 실제로 그랬다)
> - **`extraResources`에서 `supabase/`를 빼지 마라.** 빠져도 미러는 조용히 돌아서(`loadMigrations`가 `[]`) 다음 스키마 변경 때까지 아무도 모른다
> - **`gui/renderer`에는 `--space-*` 토큰이 없다** — 웹 습관으로 쓰면 padding·gap이 0으로 접힌다. GUI CSS는 rem 직접 값이 컨벤션
> - **웹의 안전 표시는 `StatusBar`·`SafetyBanners`가 소유한다 — 새 화면에는 둘 다 단다.** `live` 배지와 단절 경고는 어느 화면에서도 사라지면 안 된다
> - **용어 사전은 리포 루트 `shared/glossary.json` 한 벌뿐이다 — 트리 안으로 복사하지 마라.** 항목마다 `source`가 있고 **`aka`는 모든 항목에 필수**다(선택 필드면 TS 추론이 갈라져 소비자가 컴파일되지 않는다). `test-glossary.mjs`가 둘 다 검사한다
> - **Vercel 환경변수를 빈 값으로 등록하면 배너가 침묵한다**(`Number('')`이 0) — 등록하려면 값을 채운다. 배포 주소를 바꾸면 **사본 세 곳을 함께 고친다**: `gui/main/qrOnboarding.ts`의 `DEFAULT_WEB_APP_URL` · `.env`의 `WEB_APP_URL` · Edge Function 시크릿 `WEB_APP_URL`(감시자 경보 링크)
> - **Supabase 드라이런 파티션에 화면 확인용 더미가 남아 있다 — 실거래(`dry_run=false`)는 깨끗하다.** `fills`·`orders` 체결 17건(`client_key` 가 `DUMMY-` 로 시작) + `watchlist` 6종목 + `positions` 3종목(2026-08-19 T-1·T-1b·T-1c 실측용). **다음에 진짜 드라이런 테스트를 하기 전에 지운다** — 안 지우면 성과·포착·보유가 전부 섞인다. Supabase SQL 에디터에서:
>   ```sql
>   delete from public.fills     where client_key like 'DUMMY-%';
>   delete from public.orders    where client_key like 'DUMMY-%';
>   delete from public.watchlist where dry_run and ticker in ('079550','322000','039030','067310','007660','064350');
>   delete from public.positions where dry_run and ticker in ('005930','000660','035420');
>   ```
> - **`.gitignore`의 `frontend/public/state/` 예외를 되살리지 마라** · **`docs/legacy-frontend-assets/` 백업을 다시 만들지 마라**(3테마 원문은 두 `index.css`가 소유한다)
> - **`SUPABASE_SERVICE_ROLE_KEY`는 활성 상태다** — 미러가 켜져 있어 데몬을 돌리면 웹에 반영된다. 이 키가 비면 미러가 조용히 꺼지고 웹은 옛 값에서 멈춘다
>
> ---
>
> **장전 브리핑 트랙 전체가 보류다 (2026-08-13 사용자 결정) — 자발적으로 재개하지 마라.** 사용자가 다시 열 때 방향부터 정한다.
> - **장전 룰화** [`WORK-2026-08-06-rule-based-premarket.md`](docs/WORK-2026-08-06-rule-based-premarket.md) — 세션 1~4 완료, 세션 6(문서 갱신)이 남았다. **산출된 엔진 룰은 이미 돌아간다** — 보류는 남은 세션에 대한 것이다. 실질 부채 1건: `ARCHITECTURE.md` §4.1 표에 `trailingStopPct`·`maxDailyLossPct` 열이 없어 **코드가 사실상 SSOT**다
> - **2단계 트리거** [`WORK-2026-08-12-premarket-two-stage-trigger.md`](docs/WORK-2026-08-12-premarket-two-stage-trigger.md) — 기획만 끝났다. **T0 실측(거래일 08:35·09:03 KIS 원시 응답)이 착수 선행조건**이라 개발로 앞당길 수 없다
> - **08:30 자동 트리거는 꺼져 있다**(`AUTO_TRIGGER_ENABLED = false`). 켜는 것은 위 자동 실행 스펙 S2 이고 **선결 실측 1건이 남았다** — 동시호가에서 전일 종가가 오면 `priceIsSane`이 통과해 **어제 종가로 오늘 손절선이 잡힌다**(§8-6)
> - **국면 파일이 2026-08-07에 멈춘 것은 결함이 아니라 의도된 상태다.** 화면·로그가 계속 경고하지만 **브리핑을 돌려 고치려 하지 마라**
> - **§8-8: R:R 게이트를 그대로 둔다.** 1.5가 SIDEWAYS·CORRECTION을 통과율 0%로 막지만 fail-closed다. 데이터가 쌓이기 전에는 임계값을 건드리지 않는다
>
> **보류 항목:** **S(예약주문 백스톱 — 모의 미지원 `EGW02006` 실측으로 동결 · `live` 와 함께 깨운다)** · E-1 잔여(rollover 동시 쓰기 — CLI 만 무방비) · J/K/L · M ≡ SystemDesign §11-6(LLM 증강 — **빼기 전용**) · F(`live` 스펙과 함께). **E-2 는 해소**(2.5 S2 계좌 잠금).
> **재판단 대상:** [`WORK-2026-08-05-h-candidates.md`](docs/WORK-2026-08-05-h-candidates.md)의 H-0·H-4 는 **구 스냅샷 뷰어 전제**였다 — SystemDesign §11-9 와 함께 다시 판단한다. **소멸: I·H-2**(`/api/quote` 폐기) · **O-4**(`webPush.ts` 폐기). **H-3(빠른 종목 전환 시 호출 겹침)은 소멸했으나 후보 P 가 부활시킨다** — 상세는 백로그. **후보 P 는 범위가 줄었다 — 차트 축은 T-1d 가 IPC 로 닫았고(`candles:read` · SVG 직접 그림) 남은 건 현재가 시세 IPC 하나다. `lightweight-charts` 를 다시 꺼내지 마라.**
> **웹 용어 가이드**(후속 세션 후보): 사전은 이미 있고 GUI만 붙었다. **착수 전 Vercel의 "Include source files outside of the Root Directory" 확인이 선행**이다(꺼져 있으면 `../shared/`가 빌드 컨테이너에 없다 · 켜면 끝 · 비용 0).
>
> **직전 종결:** **차트 개정 6~9 — 상세 차트 전면 손질** (2026-08-24, `a8492f9`·`13811f2`·`4d06ce2`·개정 9) — 사용자 실측 개정 4라운드.
> **(6)** 팬은 포인터가 차트를 벗어나면 끝난다(`setPointerCapture` 제거 · 터치는 좌표로 판정) · 스크롤이 끝에 닿으면 부모로 넘어간다(`overscroll-behavior: contain` 제거 + `useDragScroll` 이 넘길 거리를 직접 계산) · **`PriceGauge` 삭제**(차트에 기준선 실선이 들어와 같은 정보를 두 번 보여줬다 · 트레일링 실효가는 트레일링 상세의 필드로 옮겼다) · 크로스헤어+툴팁 · 오른쪽 가격축(`niceTicks`) · 아래쪽 날짜축. **웹 포착 기준선도 GUI 와 같은 진입 트리거가로 맞췄다 — 마이그레이션 v11 `watchlist.trigger_price`**(v11 미적용 DB 는 포착가로 접힌다 · **`entry_min_price` 와 겸용 금지** — minPrice 는 갭하락 하한선이고 triggerPrice 는 기준가다).
> **(7)** 줌이 `viewBox` 를 좁히면 x·y 가 **함께** 커져 캔들이 세로로 늘어나고 가격/거래량 높이 비율까지 달라졌다. 이제 `viewBox` 는 `0 0 600 200` **고정**이고 확대는 **보이는 봉 수를 줄이는 것**이다 — 가로로만 넓어지고 y축은 보이는 구간의 고가·저가로 매번 다시 잡힌다. 상태 `{count, offset}` 의 **`offset` 은 오른쪽 끝에서 떨어진 봉 수**라 폴링으로 봉이 늘어도 최신에 붙어 있는다. `PAD` 6→10.
> **(8)** 크로스헤어 가로선이 포인터 y 를 따라다녀 아무 가격이나 가리켰다 → **그 봉의 종가**에 스냅(`CandleRect.closeY` — 몸통 좌표에서 역산하면 도지봉의 최소 1px 보정 때문에 어긋난다).
> **(9)** **차트 드래그를 부모가 채갔다** — 상세 패널의 `useDragScroll` 이 pointerdown 을 받아 `setPointerCapture` 를 잡는 순간 차트가 pointermove 를 잃었다. **React 의 `stopPropagation()` 으로는 못 막는다** — `useDragScroll` 은 네이티브 리스너라 root 에 위임된 React 합성 이벤트보다 **먼저** 실행된다(한 번 헛짚었다). 소유권은 `data-no-drag-scroll` 표식으로 가른다 — 차트가 팬 가능할 때만 달고, 훅이 `closest()` 로 보고 물러선다. 세로 스크롤 수단은 휠과 `touch-action: pan-y` 로 남는다. **GUI 상세 팝업은 배경 클릭으로 닫지 않는다**(차트를 끌다 포인터가 패널 밖에서 떨어지면 창이 통째로 닫혔다 · 닫기 버튼과 Escape 만).
> 회귀 64건(캔들 · 32케이스 × 2사본) + 305건(미러). **3테마·모바일·터치 실측까지 사용자 확인 완료 — 재검증 대상이 아니다.**
> 그 앞은 **후보 T-1d — 상세 창 캔들 차트 세션 3(배선·GUI)** (2026-08-23, `45da36c`) — 웹·GUI 상세 창에 캔들 차트 삽입 · 일/주/월 세그먼트 · 60이평 축적 배지 · GUI IPC 경로(`candles:read`) · `candleGeometry`·`CandleChart` GUI 사본.
>
> **종결 스펙은 [`docs/archive/`](docs/archive/)에 있다** — 문서 안 "상태:" 헤더가 `진행`으로 남아 있어도 전부 끝난 것이다(갱신 누락).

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

### A. 장전 브리핑 (08:30, 순차 — 앞 단계 출력이 뒤 단계 입력)

1. `market-regime-analyst` → `state/regime.json` (국면 + 리스크 파라미터)
2. `stock-screener` → 후보 5~8종목. **`DOWNTREND`면 빈 리스트로 끝내고 3~4단계를 건너뛴다**
3. `fundamental-analyst` → 캐시 미스 종목만 등급 판정. D등급 제외
4. `trade-strategist` → `state/plan-YYYY-MM-DD.json` (실시간 시세 기준 가격 확정)
5. `node --env-file=.env scripts/apply-plan.mjs <계획파일>` — 스키마·정합성 검증

병렬 실행하지 않는다. 국면이 종목 선발을, 재무가 계획을 제약하므로 순서가 의미를 갖는다.

### B. 장중 집행 (08:50~15:40, LLM 0토큰)

```bash
node --env-file=.env engine/daemon.mjs
```

데몬이 보유 10초·관심 60초 주기로 폴링하며 손절·익절을 판정하고 KIS 모의주문을 내고 카톡을 보낸다. **Claude는 개입하지 않는다.**

### C. 장후 정산 (15:40)

1. `node --env-file=.env scripts/settle-day.mjs` — 정산 + 프론트 스냅샷 + **캔들 수집**(보유+포착의 일/주/월봉 · KIS 약 2분 · 급하면 `--no-candles`)
2. `node --env-file=.env scripts/rollover-lines.mjs` — 익일 손절·익절선 룰 재배치 (§6.4)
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

**종결된 스펙을 `docs/`에 두지 않는다.** 상태 헤더만 `완료`로 고치고 남겨두면 다음 세션이 진행 중인 작업으로 읽는다 — 실제로 그렇게 17건이 쌓여 2026-08-11에 한꺼번에 치웠다(대부분 헤더가 `진행`인 채였다). 옮길 때 함께 하는 것:

- 살아 있는 문서가 그 스펙을 참조하면 링크에 `archive/` 경로를 붙인다
- `CLAUDE.md` 최상단 **"직전 종결"** 에 커밋 해시와 함께 한 줄 남기고, **직전 2건만 남기고 그 앞은 지운다.** 이 파일은 매 세션 로드되므로 이력 저장소가 아니다 — 지운 내용은 archive 스펙과 git 히스토리에 있다(2026-08-13에 한 줄이 7,500자까지 자라 정리했다)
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

## 자주 쓰는 명령

```bash
# 시세 단건
node --env-file=.env scripts/get-price.mjs 005930 KOSPI

# 장전 지표 / 스크리닝
node --env-file=.env scripts/market-indicators.mjs
node --env-file=.env scripts/screen-candidates.mjs --regime UPTREND

# 엔진 (드라이런 — 주문 전송 없음. positions·daily-risk는 *.dryrun.json으로 갈린다.
#        trades.jsonl은 공유하되 레코드의 dryRun 표식으로 구분한다)
node --env-file=.env engine/daemon.mjs --dry-run

# 드라이런 장후 처리 (--dry-run 없으면 실거래 상태를 건드린다)
node --env-file=.env scripts/settle-day.mjs --dry-run
node --env-file=.env scripts/rollover-lines.mjs --dry-run
node --env-file=.env scripts/rollover-lines.mjs --dry-run --preview  # 계산만, 저장 안 함

# 캔들 수집 (일/주/월봉 — 보유+포착. 정산이 자동으로 부르므로 평소엔 직접 안 친다)
node --env-file=.env scripts/fetch-candles.mjs                    # KIS 5회/종목 · 약 2분
node --env-file=.env scripts/fetch-candles.mjs --ticker 005930 --no-push  # 1종목만, 로컬에만

# 연동 점검
node --env-file=.env scripts/kakao-test.mjs
node --env-file=.env scripts/supabase-selftest.mjs   # 미러 실연결 (부트스트랩·마이그레이션·Realtime·RLS·명령큐·전략·감시자)
node --env-file=.env scripts/supabase-selftest.mjs --read-only   # ↑ 마이그레이션·쓰기 없이 현재 버전만

# 회귀 테스트 (전부 오프라인 — 계정·네트워크 불필요)
node scripts/test-gate.mjs                # 125건. 선행: npm --prefix gui run build:main
                                          #   (dueTrigger 케이스가 gui/dist/main/schedule.js를 읽는다)
node scripts/test-supabase-mirror.mjs     # 305건 (약 17초 — selftest 자식 프로세스 3회 포함)
node scripts/test-env-config.mjs          # 79건. 선행: npm --prefix gui run build:main
                                          #   (QR payload 케이스가 gui/dist/main/qrOnboarding.js를 읽는다)
node scripts/test-glossary.mjs            # 14건. 선행 없음 — shared/glossary.json을 직접 읽는다
node scripts/test-account-lock.mjs        # 36건. 선행 없음 — 잠금 디렉터리를 주입해 tmpdir을 안 건드린다
node scripts/test-track-record.mjs        # 74건. 선행: npm --prefix frontend install
                                          #   (esbuild로 .ts를 메모리에서 import — 빌드 산출물이 안 남는다)
node scripts/test-candle-geometry.mjs     # 64건(32케이스 × 2사본). 선행: npm --prefix frontend install
                                          #   (frontend/gui 두 트리의 candleGeometry 사본을 같은 케이스로 잠근다)
node scripts/test-candles-ipc.mjs         # 42건. 선행: npm --prefix gui run build:main
                                          #   (gui/dist/main/candles.js 에서 readCandles 를 꺼내 path traversal 검증)
```

---

## 현재 상태

**엔진·GUI·미러는 전부 구현돼 돌아간다.** 모드는 `paper`(KIS 모의)이고 `live`는 미승인이다.

- `engine/` — 데몬·리스크 판정·KIS 연동·카톡 + `mirror/`(Supabase 단방향 push). 장중 LLM 0토큰
- `gui/` — Electron 데스크톱 앱. 데몬 제어 + 장전 브리핑·**익일 라인 재배치** 실행 + 로컬 설정(`.env` 편집) + 스냅샷 뷰 + 모바일 온보딩 QR + 용어 가이드. **`renderer/src/shared/`가 뷰 컴포넌트를 소유한다**(`frontend/src`를 alias로 빌려 쓰지 마라 — 두 트리는 목적이 다르다). 런타임 의존성 0 · 번들 의존성은 `qrcode-generator` 하나. **`npm run electron:build`로 NSIS 설치본을 만든다**(`engine/`·`scripts/`·`supabase/`가 `extraResources`로 동봉된다)
- `shared/` — **두 프런트가 함께 읽는 데이터.** 지금은 `glossary.json`(용어 사전) 하나뿐이다. 리포 루트에 두는 이유는 트리 결합 없이 공유하기 위해서다 — **코드를 넣지 마라**(넣는 순간 `gui/`와 `frontend/`의 빌드 설정이 얽힌다)
- `scripts/` — 에이전트용 CLI + 장전 룰(`premarket.mjs`) + 회귀 테스트 6종
- `supabase/` — 부트스트랩 1회분 + 마이그레이션 v1~v11 (데몬이 자동 적용 · 정산의 캔들 push 도 적용한다) + `functions/notify-daemon-stale/`(감시자 경보를 카톡 form-encoded 로 옮기는 Edge Function — **배포는 사용자 CLI**, `--no-verify-jwt`)
- `frontend/` — Supabase 읽기 전용 웹 뷰어(Vite + React). 온보딩 · 메인(헤더·국면·일일리스크·포지션·관심종목·상세 오버레이·**전략 성과**) · 로그. **URL 라우팅을 쓰지 않는다**(fragment를 QR payload와 매직링크 토큰이 이미 쓴다) — 화면 전환은 상태로 가른다. **새 화면에는 `StatusBar`·`SafetyBanners`를 반드시 단다**(§7). **`https://stock-faqwer.vercel.app/`에 배포돼 실기기 실측까지 끝났다**(S10). 빌드는 Vercel이 한다(푸시가 곧 배포다) — 타입 확인은 `npx tsc --noEmit`

### 문서 지도

| 문서 | 담당 범위 |
|------|-----------|
| `CLAUDE.md` (이 파일) | 오케스트레이션 규칙. **매 세션 로드되므로 얇게 유지한다** |
| [`docs/SystemDesign.md`](docs/SystemDesign.md) | **재설계 이후 SSOT** — 배포·데이터 모델·신뢰 경계·화면·이행 경로 |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | 엔진 내부 — 상태 스키마·KIS API·리스크 로직·카톡·안전장치 |
| `docs/WORK-*.md` | 살아 있는 스펙 8건 — **CLAUDE.md 감량**([스펙](docs/WORK-2026-08-20-claude-md-slimming.md) · **이 파일이 약 32,000자까지 자랐다** · **구조 미확정 — 스펙 §5 에서 사용자가 고른다**) · 장전 룰화·2단계 트리거(**보류**) · **후보 S(동결 — `live` 와 함께)** · **자동 실행(S2 실측 대기)** · **후보 U(v8 잔여 실측 대기)** · 후보 H(재판단) · 백로그 |
| [`docs/archive/`](docs/archive/) | 종결 스펙 27건(+README). **재설계 이전 전제가 섞여 있다 — README를 먼저 읽는다**(단계 1·2·2.5 스펙은 예외로 현행과 어긋나지 않는다) |

**두 설계 문서가 겹치면 `SystemDesign.md`가 이긴다.** 2026-08-10 재설계 이후 문서이기 때문이다. `ARCHITECTURE.md`의 배포·디렉토리 서술에는 재설계 이전 상태가 남아 있을 수 있다.

