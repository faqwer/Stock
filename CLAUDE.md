# CLAUDE.md

> **다음 작업:** **후보 N** — `rollover-lines`의 익절가가 호가단위를 무시해 KIS가 주문을 거부한다([`WORK-NEXT-backlog.md`](docs/WORK-NEXT-backlog.md)). **크기 XS인데 돈이 걸렸고, 2.5 S5가 재배치를 원클릭으로 만들어 노출이 커졌다** — 실운용 테스트 전에 닫는다. 헬퍼(`ceilToTick`)를 `engine/`으로 올리는 구조 변경이라 스펙이 필요하다(planner). 그 뒤가 **이행 단계 3**(명령 큐·웹 STOP).
> - **이행 단계 2.5가 끝났다** — S1(`1c64d4b`)·S2(`42bdf93`)·S3(`f73ff18`)·S4(`f21ad61`)·S5(`ff687ea`) + 리뷰 반영. 설치본이 **리포 없이 혼자 돈다**는 것까지 실측했다.
> - **설치본은 실물로 존재한다** — `gui/release/`에 NSIS 인스톨러 78MB(동봉 코드 494KB). 데이터 루트는 `%LOCALAPPDATA%\StockDaemon`이고 사용자가 거기 `.env`를 넣어 뒀다. **리포와 설치본이 같은 KIS 계좌를 쓰므로 S2 잠금 때문에 둘 중 하나만 뜬다** — 개발 중 데몬이 안 뜨면 이걸 먼저 의심하라.
> - **★ S4가 찾은 결함:** `acquireLock`이 pid 파일을 raw `writeFileSync`로 써서 **`state/`가 없는 빈 데이터 루트에서 데몬이 기동조차 못 했다.** `writeJSON`은 스스로 mkdir하는데 pid 쓰기만 아니었고 그게 첫 쓰기다. **개발 모드에서는 영영 안 보인다**(리포에 `state/`가 이미 있다). 빈 루트 재현: `STOCK_ROOT=<빈 폴더> node --env-file=.env engine/daemon.mjs --dry-run`.
> - **테스트가 결함을 덮을 수 있다** — S2의 교차 루트 실측이 임시 루트를 만들면서 `mkdir -p state`를 함께 해버려 이 버그를 가렸다. **빈 루트는 진짜로 비운다.**
> - **미러는 `supabase/`가 없어도 조용히 돈다** — `loadMigrations`가 `[]`를 돌려주고 DB가 최신이면 로그가 정상과 똑같다. `ensureSchema`가 이제 `⚠️`로 알리지만, **`extraResources`에서 `supabase/`를 빼지 마라.**
> - **Node.js 별도 설치는 필요 없다** — GUI가 `process.execPath` + `ELECTRON_RUN_AS_NODE=1`로 데몬을 띄운다. 설치본의 최대 걸림돌로 보이던 것이 이미 풀려 있었다.
> - **단계 2는 끝났다** — S8b까지 전부 닫혔고 스펙은 [`archive/`](docs/archive/)로 내려갔다. **`code-reviewer`는 돌리지 않았다**(사용자가 바로 커밋을 지시했다 · S8b는 `engine/` 무변경).
> - **후보 P에 라이브러리 판정이 끝났다**(2026-08-13, 사용자가 TradingView를 지목). **TradingView Advanced Charts·Trading Platform은 쓸 수 없다** — 배포처가 개인 용도 제공을 명시적으로 배제한다(우리는 1인용 self-hosted다). 남는 것은 `lightweight-charts`(Apache 2.0) 하나이고 **그건 S2b에서 우리가 지운 바로 그 라이브러리다.** 후보 P의 진짜 병목은 라이브러리가 아니라 **시세 IPC 경로**다. 백로그 "차트 라이브러리 조사" 참조 — **재조사하지 마라.**
> - **후속 세션 후보 1건:** 웹 용어 가이드(§17.1a). 사전은 이미 `shared/glossary.json`에 있고 GUI만 붙였다. **착수 전 Vercel 설정 확인 1건** — Root Directory가 `frontend`라 "Include source files outside of the Root Directory"가 꺼져 있으면 `../shared/`가 빌드 컨테이너에 없다(켜면 끝, 비용 0, 꺼져 있으면 빌드가 크게 실패하므로 조용히 잘못되지는 않는다).
> - **`SUPABASE_SERVICE_ROLE_KEY`는 활성 상태다**(2026-08-13 사용자가 주석 해제). 미러가 켜져 있으므로 데몬을 돌리면 웹에 반영된다 — 이 키가 비면 미러가 조용히 꺼지고 웹은 옛 값에서 멈춘다.
> - **용어 사전은 리포 루트 `shared/glossary.json` 한 벌뿐이다 — 트리 안으로 복사하지 마라.** GUI와 웹이 함께 읽는 원본이고, 사본을 두는 순간 손절·국면 설명이 두 화면에서 갈린다. 항목마다 `source`(정의의 출처 문서)가 있고 **`aka`는 모든 항목에 있어야 한다**(선택 필드로 만들면 TS의 JSON 추론이 유니온으로 갈라져 소비자가 컴파일되지 않는다). `scripts/test-glossary.mjs`가 둘 다 검사한다.
>
> **완료: 단계 2 전부.** S1(`1a55f57`) · S2a(`7f2d426`) · S2b(`ddd3cef`) · S9(`5da2780`) · S3(`7cc4016`·`cd237a0`·`edba0d7`) · S4(`bb4c675`·`b0c9429`·`a8801ad`·`6a34ca0`·`ca3bc84`) · S5(`c62e7af`) · S6(`b46aa8f`) · S7(`a6420d3`) · S8a(`a27d6ae`) · S10(`0dafd0b` 푸시로 배포·실측 완료) · S8b(`bd97b28`).
> - **웹은 프로덕션에서 실기기 실측까지 끝났다**(2026-08-13, §8.2.1) — QR 스캔 → 매직링크 → 메인·드라이런·로그 화면. **재검증 대상이 아니다.**
> - **Vercel 환경변수는 등록하지 않았다.** 코드 기본값이 스펙 값과 같다(`MIN_SCHEMA_VERSION=3`). ★ **빈 값으로 등록하면 오히려 배너가 침묵한다** — `Number('')`이 0이다. 등록하려면 값을 반드시 채운다.
> - **배포 주소를 바꾸면 `gui/main/qrOnboarding.ts`의 `DEFAULT_WEB_APP_URL`도 함께 고친다.** 그 상수가 QR payload와 Redirect URL 안내의 원본이다.
> - **`gui/renderer`에는 `--space-*` 토큰이 없다** — `shared/index.css`가 가진 것은 색과 `--radius-*`뿐이다. 웹(`frontend/src`)에는 있어서 습관대로 `var(--space-3)`을 쓰면 **전부 무효가 되어 padding·gap이 0으로 접힌다**(S8a에서 실제로 겪었다). GUI 쪽 CSS는 rem 직접 값이 컨벤션이다.
> - **GUI를 재실행할 때는 기존 Electron 프로세스를 먼저 죽여라.** `index.ts`가 단일 인스턴스만 허용해서, 창이 떠 있는 채로 `electron .`을 다시 부르면 **새 프로세스가 조용히 죽고 옛 빌드 창이 앞으로 나온다.** 기동 로그 3줄이 안 찍혔으면 그 상황이다.
> - **웹의 안전 표시는 `StatusBar`·`SafetyBanners`가 소유한다 — 새 화면을 만들면 둘 다 단다**(S7 리뷰 차단). 모드·하트비트 배지가 `Main.tsx` 지역 함수였던 탓에 로그 화면이 그것들 없이 전체 화면을 대체했다. `live` 배지와 단절 경고는 §7상 **어느 화면에서도 사라지면 안 된다.** 배너 쪽은 `positionCount`가 드라이런 파티션 값이라 드라이런 배너와 짝으로 떠야 한다(0이 어느 파티션의 0인지).
> - **S3는 실측까지 끝났다** — 사용자가 브라우저에서 3테마 전환·매직링크 로그인·세션 확립을 확인했다. 온보딩 흐름은 재검증 대상이 아니다.
> - **3테마 팔레트 원문은 이제 두 `index.css`가 소유한다** — `frontend/src/`(웹)와 `gui/renderer/src/shared/`(GUI). 백업본 `docs/legacy-frontend-assets/`는 이관 검증 후 삭제했다(`7cc4016` 이전 커밋에서 복구 가능). **다시 만들지 마라.**
> - **S2는 S2a/S2b로 쪼개졌다** — `gui/renderer`가 `frontend/src`에 빌드 타임으로 하드 결합돼 있어 그냥 지우면 GUI 빌드가 죽었다. 건설적 세션(GUI 자립화)을 파괴적 세션 앞에 뒀다.
> - **S9를 앞당겼다** — `webPush.ts`의 자동 트리거가 enable 플래그 없이 무장돼 있어, GUI만 떠 있으면 08:50·15:45에 스냅샷을 커밋·푸시했다. 읽는 사람이 사라진 뒤였다.
> - **모든 세션에서 `npm --prefix gui run build:renderer`·`build:main`이 통과해야 한다**(§13.1). GUI는 매매 코드가 아니지만 **데몬을 기동하는 유일한 경로**다. `gui/renderer/dist/`는 gitignore라 구버전이 남는다 — `electron .`이 뜬다고 빌드가 되는 게 아니다.
>
> **이행 단계 (SystemDesign §12):**
> ~~`0` 데이터 루트~~ → ~~`0.5` `.env` 편집 UI~~ → ~~`1` Supabase 미러~~ → ~~`2` 모바일 웹 조회~~ → **`2.5` 설치본 전환 — 다음**(`extraResources`에 `supabase/`도) + `snapshot.json` 위치 정리 → `3` 명령 큐·STOP → `4` 전략 테이블화 → `5` 장애 방어.
> **각 단계 끝에서 시스템이 정합적이다. 순서를 지킨다** — 2.5는 단계 2 이후여야 웹 데이터가 안 끊긴다.
> **git 스냅샷 폐기는 2.5를 기다리지 않고 끝났다**(S2b·S9). `frontend/public/state/snapshot.json`은 이제 gitignore이고, `settle-day.mjs`가 쓰고 로컬 GUI만 읽는다. **`.gitignore`의 예외를 되살리지 마라** — 되살리면 `git add -A` 한 번에 다시 커밋된다.
>
> **재설계 요지 (2026-08-10 사용자 결정):** 1인용 self-hosted 도구를 여러 명이 각자 복제해 쓴다. 각자 PC 데몬 + 자기 Supabase + 자기 KIS 계좌, **데이터 완전 격리.** 데몬이 상태를 Supabase로 **단방향 push**하고 Vercel 웹 껍데기로 조회한다. **KIS 앱키는 로컬 `.env`를 벗어나지 않는다.** 회원·권한·키 위탁 없음.
>
> **단계 1(완료):** `engine/mirror/`가 포지션·관심종목·주문·체결·일일리스크·국면·하트비트·경보로그를 자기 Supabase로 push한다. **의존성 0**(내장 `fetch` + PostgREST). **미러는 매매를 인질로 잡지 않는다** — 실패를 tick으로 던지지 않고, `SUPABASE_*` 미설정이 기본이라 그러면 조용히 꺼진다. **부트스트랩만 수동**(`supabase/0000_bootstrap.sql` 1회). 스펙 [`WORK-2026-08-10-supabase-mirror.md`](docs/archive/WORK-2026-08-10-supabase-mirror.md).
>
> **확정된 설계 결정 — 재추론 금지:**
> - START는 로컬 GUI만 · STOP은 웹도 허용(RLS로 DB 강제)
> - 데이터 루트는 설치 폴더 **밖**(NSIS가 `$INSTDIR`을 지운다)
> - `TRADING_MODE` 기본 `paper`, `KIS_BASE_URL`은 여기서 파생(§7.1.3)
> - 전략 전환 시 **진입 당시 전략 유지**(§5.2.1) · 수동 추가 종목도 **게이트 우회 없음**(§7.3)
> - **`positions`·`watchlist`는 웹에서 60초 폴링으로만 읽는다 — `postgres_changes` 구독 금지(S3~S7 주의).** Realtime의 DELETE 이벤트가 RLS를 우회하는데 데몬은 이 두 테이블의 행을 실제로 지운다 → 청산·탈락 시점이 anon으로 샌다. 구독 3종은 `daemon_heartbeat`·`orders`·`fills`(upsert·append 전용). **`replica identity full`을 걸면 유출이 되살아난다** — `supabase-selftest.mjs`가 매 실행 감지한다.
> - `VITE_APP_MIN_SCHEMA_VERSION`은 **`3`**(4 아님 — v4는 selftest 전용 RPC라 웹이 안 쓴다)
> - **매직링크는 앱 루트로 돌아온다 — `/callback` 라우트를 만들지 마라**(S3 결정). 정적 SPA + `base:'./'`에서 `/callback`은 rewrite 없이 404이고, implicit flow의 토큰은 경로가 아니라 fragment에 실린다. 사용자가 Supabase에 등록할 Redirect URL도 `<웹앱주소>/`(끝 슬래시 포함)다
> - **`shouldCreateUser: false` + 사용자 Supabase의 Sign Ups 비활성화는 안전장치다 — 빼지 마라**(S3 리뷰 차단). 기본값 `true`면 **QR을 본 제3자가 자기 이메일로 가입해** authenticated 세션을 얻고, RLS의 `to authenticated using (true)`가 포지션·주문·손절선을 전부 연다. 클라이언트 플래그는 우리 화면만 막으므로 **프로젝트 설정 차단이 본체**다
>
> **인간 관문:** 계획 생성까지만 자동화한다. **데몬 기동은 사용자 버튼으로만** — 자동 기동은 만들지 않는다. 원격(웹)에서도 START는 불가하다.
>
> **`live`(실거래) 전환은 아직 승인 없음.** 승인 시 별도 스펙 필요 — F·H-2·UNTRACKED 소액 실측을 묶는다. 지금은 `paper` 유지.
>
> ---
>
> **장전 브리핑 트랙 전체가 보류다 — 방향을 나중에 다시 정한다 (2026-08-13 사용자 결정).** 아래 세 갈래가 한 묶음으로 멈춰 있다. **이 트랙의 작업을 자발적으로 재개하지 마라 — 사용자가 다시 열 때 방향부터 정한다.**
> - **장전 룰화** [`WORK-2026-08-06-rule-based-premarket.md`](docs/WORK-2026-08-06-rule-based-premarket.md) — 세션 1~4 완료, 세션 6(문서 갱신)이 남았다. **산출된 엔진 룰은 이미 돌아가고 있고 재설계에서도 그대로 쓴다**(SystemDesign §11-1이 그릇) — 보류는 "남은 세션"에 대한 것이지 이미 든 룰을 되돌린다는 뜻이 아니다. 세션 6이 남긴 실질 부채 1건: `ARCHITECTURE.md` §4.1 표에 `trailingStopPct`·`maxDailyLossPct` 열이 없어 **코드가 사실상 SSOT**다.
> - **2단계 트리거**(08:30 판단 / 09:03 가격) [`WORK-2026-08-12-premarket-two-stage-trigger.md`](docs/WORK-2026-08-12-premarket-two-stage-trigger.md) — 기획만 끝났고 미착수. **T0 실측(거래일 08:35·09:03 KIS 원시 응답 덤프)이 착수 선행조건**이라 개발로 앞당길 수 없다.
> - **08:30 자동 트리거는 꺼둔 상태다**(`AUTO_TRIGGER_ENABLED = false`). 켜기 전 선결 실측 1건 — 동시호가에서 `stck_prpr`이 0이면 전 종목이 제외되고, 전일 종가면 `priceIsSane`이 무조건 통과해 **어제 종가로 오늘 손절선이 잡힌다**(§8-6).
>
> **국면 파일이 2026-08-07에 멈춰 있는 것은 결함이 아니라 의도된 상태다.** 웹 화면·로그가 그 사실을 계속 경고하지만 **브리핑을 돌려 고치려 하지 마라.** 실운용 테스트에 들어갈 때 함께 판단한다.
> **§8-8 (2026-08-10, 사용자): R:R 게이트를 그대로 둔다.** 1.5가 SIDEWAYS·CORRECTION을 통과율 0%로 막지만 fail-closed라 손실 위험은 없다. 데이터가 쌓이기 전에는 임계값을 건드리지 않는다.
>
> **보류 항목:** E-1 잔여(rollover 동시 쓰기 — **GUI 경로는 2.5 S5에서 닫혔고 CLI만 무방비다**) · J/K/L(`entry.maxPrice` 미배선 · 공시 기반 배제 · 선발 백테스트) · M ≡ SystemDesign §11-6(LLM 선택적 증강 — **빼기 전용**) · H-2·F(`live` 스펙과 함께). **E-2는 해소**(2.5 S2 계좌 잠금). **후보 N은 보류가 아니라 다음 작업이다**(위 참조).
> **재판단 대상:** [`WORK-2026-08-05-h-candidates.md`](docs/WORK-2026-08-05-h-candidates.md)의 H-0·H-3·H-4는 **구 `frontend/` 스냅샷 뷰어 전제**였다 — 그 뷰어가 사라졌으므로 SystemDesign §11-9와 함께 다시 판단한다. **후보 I는 소멸**(`/api/quote` 폐기), **후보 P 신설**(GUI 차트를 메인 프로세스 IPC로 되살리기 — 그 경로는 원래부터 `file://`에서 동작하지 않았다).
>
> **직전 종결:** **이행 단계 2.5 전체** (2026-08-13) — 설치본 전환. 스펙은 [`archive/WORK-2026-08-13-stage-2_5-installer.md`](docs/archive/WORK-2026-08-13-stage-2_5-installer.md). **NSIS 인스톨러가 실물로 존재하고**(78MB · 동봉 코드 494KB) 리포 없이 혼자 돈다. **S4가 결함 2건을 잡았다** — ① `acquireLock`이 raw `writeFileSync`로 pid를 써서 **빈 데이터 루트에서 데몬이 기동조차 못 했다**(개발 모드에서는 리포에 `state/`가 있어 영영 안 보인다) ② 미러가 `supabase/` 없이도 조용히 돌았다(→ `⚠️` 경고). **S5 리뷰가 차단 4건을 잡았고 넷 다 S5가 만든 위험이다** — CLI를 원클릭으로 바꾸면 "손이 많이 가서 자연히 안 일어나던 일"이 쉬워진다: 재배치 비멱등(`holdingDays` +1 → 익일 청산 하루 일찍) · 저장됐는데 exit 1이라 화면은 "실패" · 재배치 중 데몬 START 통과 · 파티션 조용한 누락. 상세는 스펙 §4.3·§4.4. 그 앞은 단계 2.5 **S2** (`42bdf93`) — 계좌 단위 데몬 잠금. `engine/accountLock.mjs`가 **데이터 루트 밖**(`os.tmpdir()`)에 `KIS_CANO`+`TRADING_MODE` 단위 잠금을 건다. 기존 `state/daemon.pid`를 **대체하지 않고 더한 것**이다 — 그쪽은 같은 루트를, 이쪽은 계좌 축을 본다. 계좌번호는 해시(`/tmp`는 공유 디렉터리 · **해시는 `ls` 우회일 뿐 기밀 경계가 아니다**). 리뷰 차단 0건이었으나 **전제가 틀린 것 하나**를 잡았다 — `os.tmpdir()`이 재부팅으로 비워진다는 가정이 Windows에서 거짓이라, 남은 잠금 + pid 재사용이 **장중에 기동을 영구히 막을 수 있었다**(→ `isStale()`이 부팅 시각을 함께 본다). 그 외 stale 정리 TOCTOU · 인프라 오류 fail-open(⚠️ 경고) · **배선 회귀**(호출 한 줄을 지워도 전건 통과하던 것) · 해시 한계 명시. `engine/paths.mjs`가 `DATA_ROOT`를 export한다(거부 메시지에 홀더의 데이터 폴더를 싣는다). 회귀 `test-account-lock.mjs` 36건. 그 앞은 단계 2.5 **S1** (2026-08-13, `1c64d4b`) — 스냅샷을 코드 루트에서 데이터 루트로(`state/snapshot.json`). `settle-day.mjs`가 실거래 스냅샷만 `frontend/public/state/`에 쓰고 있었다 — **설치본에는 `frontend/`가 없어 장후 정산이 죽는다.** 옛 경로 문구 5곳도 갱신했다(그중 `useSnapshot.ts`의 것은 주석이 아니라 **사용자에게 보이는 오류 메시지**였다). 그 앞은 단계 2 S8b (2026-08-13, `bd97b28`) — 용어 가이드(백로그 후보 Q 종결) + §8.2.1 매직링크 안내. 사전은 **리포 루트 `shared/glossary.json`**(19항목·5그룹): 두 트리 어느 쪽도 상대를 소유하지 않는 중립 위치이고 순수 JSON이라 빌드 결합이 없다 — **사본이 없으므로 드리프트가 구조적으로 불가능하다**(생성기·동기화 스크립트를 만들지 않은 이유). GUI는 상태 배지 줄의 "📖 용어" 버튼 → `GlossaryDialog`(모달 규약은 `MobileQrDialog`와 동일 · 별칭·출처 표시 · 별칭까지 걸리는 검색). 매직링크 안내는 **두 자리**에 넣었다 — 발송 안내(예방)와 콜백 오류 배너(`consumeAuthError`, 실제로 그 문구를 보는 자리). 원문을 앞에 남기는 `explainOtpError` 방침을 따른다. 회귀 `scripts/test-glossary.mjs` 14건 신설(빌드 불필요). **웹 표시는 후속 세션**(§17.1a). 그 앞은 단계 2 S10 (2026-08-13, `0dafd0b` 푸시) — Vercel 재배포 + **모바일 실기기 실측**. QR 스캔 → 연결 정보 자동 주입 → 매직링크 로그인 → 메인·드라이런 토글·로그 화면까지 프로덕션에서 통과했다(§8.2.1). 배포 확인은 **번들에서 S7 고유 문구를 찾는 방식**(SPA라 정적 페치로는 화면을 볼 수 없다). 환경변수는 등록하지 않았다 — 코드 기본값이 스펙 값과 같고, 빈 값 등록이 오히려 배너를 침묵시킨다. 롤백은 Vercel Deployments → Promote to Production. 그 앞은 단계 2 S8a (2026-08-13, `a27d6ae`) — 모바일 온보딩 QR 발급 + Supabase 설정 체크리스트 3건. `gui/main/qrOnboarding.ts`는 **electron을 import하지 않는 순수 모듈**이라 회귀 테스트가 직접 부른다(anon 키가 화면 밖으로 나가는 유일한 경로라 거부 규칙이 회귀 없이 유지돼야 한다). `qr:payload` IPC는 **인자를 받지 않고** 캐시도 하지 않는다. anon 칸의 service_role 키를 발급 직전에 한 번 더 막는다. `DEFAULT_WEB_APP_URL` 도입(§4.2.1) · `.env.example`에서 폐기 변수 3종(`KIS_QUOTE_*`·`ALLOWED_ORIGINS`·`LLM_DAILY_CALL_LIMIT`) 삭제 + 선택 항목 주석 처리. 의존성 `qrcode-generator` 1건 추가(MIT·하위 의존성 0·devDependency). **S8은 S8a/S8b로 쪼개졌다** — 용어 가이드가 S8b로 남았다. 그 앞은 단계 2 S7 (2026-08-13, `a6420d3`) — 데몬 로그 화면 + 상태줄·안전 배너 공유 + 3테마 회귀. `daemon_logs`의 warn/error 200건을 **진입 시 1회 + 수동 새로고침**으로만 읽는다(`usePolled` 미사용 — 그 훅의 visibilitychange 자동 재조회가 §8.1의 "자동 스트리밍 안 함"과 충돌). scope 칩은 조회된 200건 안에서 거르고, 마지막 **성공** 조회 시각을 표시한다. 리뷰가 §7 위반을 차단으로 잡아 배지·배너를 `components/StatusBar.tsx`·`SafetyBanners.tsx`로 추출했다(판정 로직 무변경). 3테마 회귀는 정적(하드코딩 색 0건 + 세 팔레트 토큰 완전 재정의) + 실 Supabase 시각 확인 둘 다 끝났다. 그 앞은 단계 2 S6 (2026-08-12, `b46aa8f`) — 종목 상세 오버레이 + 정적 손절선 게이지. CSS position만으로 손절·평단·현재가·익절1/2·트레일 위치를 한 축에 배치(`lightweight-charts` 재도입 없음). 카드 클릭 → 오버레이 상태 라우팅(URL 미사용 유지). `stop_loss == null` 3중 경보 유지. 손절선 근접 UX 힌트(≤2%)는 화면 소유(엔진 판정과 무관). 데스크톱 힌트 문구는 `@media (hover: hover)`로 숨김. 그 앞은 단계 2 S5 (2026-08-12, `c62e7af`) — 포지션·관심종목 리스트 + 빈 상태 문구. `usePositionCount`가 자기 주석대로 삭제되고 `positions.data`에서 파생. 그 앞은 단계 2 S4 (2026-08-12, `bb4c675`·`b0c9429`·`a8801ad`·`6a34ca0`·`ca3bc84`) — 메인 화면 뼈대(헤더·하트비트·국면·일일리스크) + 하트비트 배지·배너 실측 후속 수정. 그 앞은 단계 2 S3 (2026-08-12, `7cc4016`·`cd237a0`·`edba0d7`) — 웹 뷰어 골격(Supabase 클라이언트 + 매직링크 온보딩 + 3테마 이관) + 이관 값 백업 폐기. 그 앞은 단계 2 S2a·S2b·S9 (2026-08-11, `7f2d426`·`ddd3cef`·`5da2780`) — `frontend/src/` 폐기 + GUI 자립화 + 웹 스냅샷 자동 푸시 제거. 그 앞은 단계 2 S1(`1a55f57`, Realtime DELETE 유출 차단), 단계 1 미러 병합(`f0fce28`·`63aab77`·`1ac3158`), 장전 룰화 세션 3.5, H-1(`4cb5723`·`b1172bf`), D-3 Electron 이관(`7a5c5f8`·`3c64302`·`d294ceb`).
>
> **부수 종결(트랙 밖):** 장전 브리핑 2단계 자동화 스펙 (2026-08-12, `2f360f2`) — 08:30 국면·선발 / 09:03 가격 확정 분리. **T0 실측이 착수 선행조건**(거래일 08:35/09:03 KIS 원시 응답 덤프). 세션은 T0~T5로 분리돼 있고 S6~S10과 독립 트랙이다.
>
> **종결 스펙은 [`docs/archive/`](docs/archive/)에 있다** — 문서 안 "상태:" 헤더가 `진행`으로 남아 있어도 전부 끝난 것이다(갱신 누락). 실제 종결 여부는 위 "직전 종결" 체인과 git 히스토리가 말한다.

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

1. `node --env-file=.env scripts/settle-day.mjs` — 정산 + 프론트 스냅샷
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
- `CLAUDE.md` 최상단 **"직전 종결"** 체인에 커밋 해시와 함께 한 줄 남긴다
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

# 연동 점검
node --env-file=.env scripts/kakao-test.mjs
node --env-file=.env scripts/supabase-selftest.mjs   # 미러 실연결 (부트스트랩·마이그레이션·Realtime·RLS)
node --env-file=.env scripts/supabase-selftest.mjs --read-only   # ↑ 마이그레이션·쓰기 없이 현재 버전만

# 회귀 테스트 (전부 오프라인 — 계정·네트워크 불필요)
node scripts/test-gate.mjs                # 114건. 선행: npm --prefix gui run build:main
                                          #   (dueTrigger 케이스가 gui/dist/main/schedule.js를 읽는다)
node scripts/test-supabase-mirror.mjs     # 117건 (약 17초 — selftest 자식 프로세스 3회 포함)
node scripts/test-env-config.mjs          # 79건. 선행: npm --prefix gui run build:main
                                          #   (QR payload 케이스가 gui/dist/main/qrOnboarding.js를 읽는다)
node scripts/test-glossary.mjs            # 14건. 선행 없음 — shared/glossary.json을 직접 읽는다
node scripts/test-account-lock.mjs        # 36건. 선행 없음 — 잠금 디렉터리를 주입해 tmpdir을 안 건드린다
```

---

## 현재 상태

**엔진·GUI·미러는 전부 구현돼 돌아간다.** 모드는 `paper`(KIS 모의)이고 `live`는 미승인이다.

- `engine/` — 데몬·리스크 판정·KIS 연동·카톡 + `mirror/`(Supabase 단방향 push). 장중 LLM 0토큰
- `gui/` — Electron 데스크톱 앱. 데몬 제어 + 로컬 설정(`.env` 편집) UI + 스냅샷 뷰 + **모바일 온보딩 QR**(S8a) + **용어 가이드**(S8b). **`renderer/src/shared/`가 뷰 컴포넌트를 소유한다**(S2a 이전엔 `frontend/src`를 alias로 빌려 썼다 — 다시 그러지 마라, 두 트리는 이제 목적이 다르다). 런타임 의존성 0 · 번들 의존성은 `qrcode-generator` 하나
- `shared/` — **두 프런트가 함께 읽는 데이터.** 지금은 `glossary.json`(용어 사전) 하나뿐이다. 리포 루트에 두는 이유는 트리 결합 없이 공유하기 위해서다 — **코드를 넣지 마라**(넣는 순간 `gui/`와 `frontend/`의 빌드 설정이 얽힌다)
- `scripts/` — 에이전트용 CLI + 장전 룰(`premarket.mjs`) + 회귀 테스트 5종
- `supabase/` — 부트스트랩 1회분 + 마이그레이션 v1~v4 (데몬이 자동 적용)
- `frontend/` — Supabase 읽기 전용 웹 뷰어(Vite + React). **S3~S7로 화면이 다 찼다**: 온보딩 · 메인(헤더·국면·일일리스크·포지션·관심종목·상세 오버레이) · 로그. **URL 라우팅을 쓰지 않는다**(fragment를 QR payload와 매직링크 토큰이 이미 쓴다) — 화면 전환은 상태로 가른다. **새 화면에는 `StatusBar`·`SafetyBanners`를 반드시 단다**(§7). **`https://stock-faqwer.vercel.app/`에 배포돼 실기기 실측까지 끝났다**(S10). 빌드는 Vercel이 한다(푸시가 곧 배포다) — 타입 확인은 `npx tsc --noEmit`

### 문서 지도

| 문서 | 담당 범위 |
|------|-----------|
| `CLAUDE.md` (이 파일) | 오케스트레이션 규칙. **매 세션 로드되므로 얇게 유지한다** |
| [`docs/SystemDesign.md`](docs/SystemDesign.md) | **재설계 이후 SSOT** — 배포·데이터 모델·신뢰 경계·화면·이행 경로 |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | 엔진 내부 — 상태 스키마·KIS API·리스크 로직·카톡·안전장치 |
| `docs/WORK-*.md` | 살아 있는 스펙 4건 — 장전 룰화·2단계 트리거(**보류**) · 후보 H(재판단) · 백로그 |
| [`docs/archive/`](docs/archive/) | 종결 스펙 20건. **재설계 이전 전제가 섞여 있다 — README를 먼저 읽는다**(단계 1·2·2.5 스펙은 예외로 현행과 어긋나지 않는다) |

**두 설계 문서가 겹치면 `SystemDesign.md`가 이긴다.** 2026-08-10 재설계 이후 문서이기 때문이다. `ARCHITECTURE.md`의 배포·디렉토리 서술에는 재설계 이전 상태가 남아 있을 수 있다.
