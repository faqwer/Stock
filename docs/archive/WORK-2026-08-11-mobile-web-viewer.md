# WORK — 단계 2: 모바일 웹 조회 (읽기 전용 + 매직링크 + QR 온보딩)

> **상위 설계:** [`SystemDesign.md`](../SystemDesign.md) §3.3(웹) · §4(신뢰 경계) · §5(데이터 모델) · §7.2(모바일 웹) · §8.2(버전 스큐) · §9.1(하트비트 경보) · §11-4·5·9 · §12 단계 2·2.5
> **선행 단계:** 단계 1(Supabase 미러) 완료 — [`WORK-2026-08-10-supabase-mirror.md`](WORK-2026-08-10-supabase-mirror.md). 데몬이 이미 포지션·관심종목·주문·체결·일일리스크·국면·하트비트·경보로그를 자기 Supabase로 push한다.
> **작성:** 2026-08-11 · **갱신:** 2026-08-13 (S8b 종결 — §12 "S8b 배치 판정" 신설 · §8.2.1 미해결 1건 해소 · §17.1a 신설) · **기획자:** trading-planner
> **상태:** **종결 (2026-08-13) — S1~S10 전 세션 완료.** 남은 것은 §17의 후속 단계 인계뿐이다: **§17.1a 웹 용어 가이드** · §17.2 단계 2.5 · §17.3 단계 3 · §17.4 단계 5 · §17.5 §11-5.

---

## 갱신 이력 — 이 스펙에서 뒤집힌 결정

| 날짜 | 뒤집힌 항목 | 이전 결정 | 새 결정 | 근거 |
|---|---|---|---|---|
| 2026-08-11 | S1 실계정 실측 | "publication 소유자 문제로 실패할 수 있다"는 **가설** | **v1~v4 전부 적용 성공 · `security invoker`로 카탈로그 읽힘 · RPC anon 호출 401(42501) · publication 3종/replica identity default/RLS 정상** — §19.0에 못박음 | 사용자 실계정 관측 2026-08-11. **다음 세션은 이 4건을 다시 검증하지 않는다** |
| 2026-08-11 | Realtime publication 대상 (§3.4·§10) | 5종 — `daemon_heartbeat`·`positions`·`watchlist`·`orders`·`fills` | **3종 — `daemon_heartbeat`·`orders`·`fills`.** `positions`·`watchlist`는 **폴링 전용**으로 내린다 | S1 리뷰 차단 2 — Realtime의 `postgres_changes`는 **DELETE 이벤트에 RLS를 적용하지 않는다**. 데몬은 청산·후보 탈락 시 이 두 테이블의 행을 실제로 지우므로(`engine/mirror/index.mjs`), 등록하면 anon 키만 가진 제3자가 **로그인 없이** 청산 시점을 실시간 수신한다 → §4.2의 QR 안전 근거가 깨진다. fail-closed로 뺀다 |
| 2026-08-11 | §9 하트비트 판정 옵션 | A/B/C 세 안 제시 후 사용자 결정 대기 | **안 A** — 단일 임계값 60초, 배지 + 배너 (§9) | 사용자 결정 |
| 2026-08-11 | 웹 프로젝트 위치 | `web/` 신설, `frontend/`는 손대지 않고 단계 2.5에서 도메인 이관 | **`frontend/`를 개편**해 Supabase 뷰어로 전환 (§2·§6) | 사용자 결정 |
| 2026-08-11 | `frontend/api/quote.ts`(KIS 서버리스 프록시) | 유지(스냅샷 뷰어와 함께) | **폐기** — 재설계 원칙 "KIS 앱키는 로컬 `.env`를 벗어나지 않는다" 위배. 웹은 Supabase만 읽는다 (§2·§6.3) | 웹 위치 결정의 파생 함의 |
| 2026-08-11 | `frontend/public/state/snapshot.json` 소비자 | 유지(단계 2.5에서 폐기) | **이번 단계에서 폐기** — 소비자(`useSnapshot`·`App.tsx`)를 Supabase 훅으로 교체 | 위 결정의 필연 결과 |
| 2026-08-11 | `webPush.ts` 처리 시점 | 단계 2.5에서 폐기 | **안 (b) 확정** — 이번 단계 S9에서 호출을 끊고 파일 삭제까지 앞당김 | 사용자 결정 2026-08-11 — 소비자가 사라지는데 producer가 매일 stale 스냅샷을 커밋·push하는 상태를 방치할 이유 없음 |
| 2026-08-12 | **하트비트 stale 시 `running` 표시** (§9.2.1 신설) | 규정 없음 — 하트비트 행의 값을 그대로 표시 | `age > 60s`면 `running`을 **`가동 여부 불명`**으로 접는다. 드라이런 불일치 배너도 stale이면 띄우지 않는다. **`mode`는 예외**(§7 — `live`를 감추는 쪽이 더 위험하다) | S4 실측(사용자). 데몬을 중지했는데 "응답 없음" 배너 옆에 `매매 루프 가동` 초록 배지가 남았다 — **데몬은 멈출 때 `running: false`를 남기지 못한다.** 모순된 두 신호 중 사용자는 안심되는 쪽을 믿기 쉽고, 틀리는 방향이 그쪽뿐이다 |
| 2026-08-12 | **`regime`·`daily_risk` 조회 범위** (§5 표) | "오늘 KST" 1건 | **가장 최근 1건**을 읽고 `trade_date`를 함께 표시하며, **오늘이 아니면 화면이 그 사실을 명시**한다 — 국면 배지 옆 "오늘 판정 아님", 일일리스크는 "오늘 기록이 아닙니다" 배너 | S4 구현·리뷰. 장전 브리핑 전이거나 휴장일이면 오늘 행이 없어 화면이 통째로 빈다. **단 낡았다는 표시가 없으면 "오늘 KST" 조회보다 위험하다** — `loss_limit_hit`은 일 단위로 리셋되고, 엔진도 오늘 것이 아닌 국면의 파라미터를 쓰지 않는다(`daemon.mjs:993`). 화면이 엔진과 다른 이야기를 하면 안 된다 |
| 2026-08-12 | **데몬 `dry_run` 불일치 배너** (§3.3) | 없음 | 데몬이 `dry_run=true`로 도는데 실거래 뷰를 보고 있으면 "지금 보는 실거래 값은 갱신되지 않습니다" 배너 | S4 구현. §3.3이 막으려는 오인("드라이런을 실거래로 착각")의 **반대편 구멍**이다. `hb != null`일 때만 주장한다 — 모르면 침묵 |
| 2026-08-12 | **매직링크 콜백 경로** (§3.2·§4.3·§8.2) | `<배포 URL>/callback` 라우트에서 세션 확립 | **앱 루트로 돌아온다.** `/callback` 라우트를 만들지 않고, Supabase Redirect URL도 `<웹앱주소>/`(끝 슬래시 포함)를 등록한다 | S3 구현·리뷰. 정적 SPA + `base:'./'`에서 `/callback`은 rewrite 없이 404다. implicit flow의 토큰은 **경로가 아니라 fragment**에 실리므로 어느 경로로 돌아와도 `detectSessionInUrl`이 세운다 — rewrite를 넣는 쪽이 코드와 전제를 늘린다. 화면이 등록할 문자열을 그대로 표시한다 |
| 2026-08-12 | **매직링크 신규 가입** (§4.2·§13.3) | 명시 없음 — "이메일 소유 여부가 최종 방어선"이라고만 적었다 | **`shouldCreateUser: false` + 사용자 Supabase 프로젝트의 신규 가입(Sign Ups) 비활성화가 필수 절차다** | S3 리뷰 차단. `signInWithOtp`의 기본값이 `shouldCreateUser: true`라, **QR을 본 제3자가 자기 이메일을 넣으면 자기 받은편지함으로 링크를 받아 authenticated 세션을 얻는다.** `0001_init.sql`의 `for select to authenticated using (true)`가 포지션·주문·체결·손절선을 전부 연다 — §13.3 시나리오 A의 전제가 그대로 무너져 있었다. 클라이언트 플래그는 우리 화면만 막으므로 **서버측(프로젝트 설정) 차단이 본체**다 |
| 2026-08-11 | `frontend/` 재사용/재작성 경계 | Disclaimer·ThemeToggle·useTheme·index.css 3테마 토큰 **재사용 강제**, 나머지는 designer 판단 | **`frontend/src/` 전면 재작성. 이관 대상은 "값 2건"뿐** — (1) 면책 문구 텍스트, (2) 3테마 CSS 변수 값. 코드·컴포넌트·훅·CSS 구조는 100% 신설 (§6·§11-9) | 사용자 결정 2026-08-11 — 규칙 준수 재검증 부담은 값으로 옮기고, 디자인 자유도는 designer에게 |

---

## 0. 이 단계의 불변식

1. **조회 전용이다.** 웹은 어떤 매매도, 어떤 명령도 보내지 않는다. `daemon_commands` 테이블 자체를 만들지 않고, INSERT 정책도 만들지 않는다. **STOP은 단계 3의 일이다.**
2. **매매 로직에 코드 한 줄 붙지 않는다.** 이 단계는 웹 리라이트 + DDL 하나 + `webPush.ts` 폐기뿐이다. `engine/`은 건드리지 않는다.
3. **KIS 앱키·`service_role` 키는 브라우저에 오지 않는다.** 웹이 받는 것은 Supabase URL + **anon 키** + 매직링크 세션뿐이다(§4.1). **KIS를 부르는 서버리스 함수(`frontend/api/quote.ts`)도 이 단계에서 함께 폐기한다**(§6.3).
4. **RLS는 이미 켜져 있다.** 단계 1의 `0001_init.sql`이 전 테이블 RLS를 켜고 `authenticated`에게 SELECT만 열었다. anon은 정책이 없어 아무것도 못 읽는다. **웹은 매직링크로 authenticated 세션을 얻어야 데이터를 본다.**
5. **국내(KOSPI·KOSDAQ)만 연다.** 나스닥 지수는 KIS 해외지수 신청·비용 이슈로 §11-5가 여전히 열려 있다 — 이 단계에서는 제외한다.
6. **`Vercel Hobby` + `Supabase Free` 안에서 끝난다.** 유료 인프라 추가 없음(제0원칙).
7. **`frontend/src/`는 전면 재작성한다.** 이관 대상은 값 2건뿐 — 면책 문구 텍스트 · 3테마 CSS 변수 값. 기존 컴포넌트·훅·CSS 구조는 참고 대상도 아니다(§6·§11-9).

---

## 1. 경계 — 이 단계가 하는 것 / 안 하는 것

| | 이 단계 | 이 단계 아님 |
|---|---|---|
| 조회 | ✅ 포지션·관심종목·손절선·일일리스크·국면·하트비트·경보로그 | — |
| 인증 | ✅ Supabase Auth 매직링크(이메일) | — |
| 온보딩 | ✅ 데스크톱 GUI에서 QR → 모바일이 스캔해 `SUPABASE_URL`·`SUPABASE_ANON_KEY` 주입 | — |
| 하트비트 경고 | ✅ `last_seen_at` 신선도로 "데몬 응답 없음" 화면 최상단 배너 (§9) | 능동 카톡 경보(§9.1 2단계 · 단계 5) |
| **`frontend/src/` 전면 재작성** | ✅ 이관 대상은 값 2건뿐(§6·§11-9). 코드·CSS 구조는 100% 신설 | — |
| **KIS 서버리스 프록시 폐기** | ✅ `frontend/api/quote.ts`·`useQuote`·라이브 차트 폐기 | — |
| **`webPush.ts` 폐기** | ✅ 안 (b) 확정 — S9에서 파일·IPC·GUI 버튼까지 정리 | — |
| 제어 | ❌ | ✅ START/STOP · 전략 전환 → **단계 3** |
| 종목 발굴 UI | ❌ | ✅ 관심종목 수동 추가·게이트 표시 → **단계 4** |
| 나스닥 지수 | ❌ | ✅ §11-5 후속 |
| `.git` 검증 제거·설치본 전환 | ❌ | ✅ 단계 2.5에서 — `webPush.ts` 관련은 이번 단계 S9에서 이미 정리됨 |

**"조회 + 알림 배너"까지가 전부다.** 사용자가 밖에 있을 때 "지금 뭐가 돌고 있고, 데몬이 살아있는가"를 확인하는 화면이다.

> **왜 이 경계인가.** 웹 세션이 탈취되어도 STOP은 최악이 "매매가 멈춤"이지만, 조회조차 없는 것보다 낫다. START·수동 매매·전략 변경은 되돌리기 어려운 방향이라 로컬 GUI에 남긴다(§4.2). 단계를 분리해 각 릴리스에서 무엇이 왜 동작하는지 사용자가 재현 가능하게 검증할 수 있다.

---

## 2. 산출물

**`frontend/`를 리라이트한다. `src/` 이하는 전면 재작성이다.** 별도 `web/` 폴더는 만들지 않는다. 같은 Vercel 프로젝트가 새 코드로 재배포된다.

```
frontend/                            ← 기존 리포 폴더 — Vite + React SPA 유지, src/ 이하는 전면 재작성
├─ package.json                       ← @supabase/supabase-js 추가, @vercel/node·lightweight-charts 제거(§6.3)
├─ vite.config.ts                     ← 그대로 (Vite 설정 변경 불필요)
├─ vercel.json                        ← functions 블록 삭제(§6.3)
├─ index.html                         ← 재작성 — 페이지 title 조정, FOUC 방지 인라인 스크립트는 새 스토리지 키로 갱신(§6.2)
├─ .env.example                       ← 신규 (VITE_APP_MIN_* 두 개)
├─ api/                               ← **디렉터리째 삭제** (§6.3)
├─ public/state/snapshot.json         ← **삭제** (§6.3)
└─ src/                                ← **디렉터리 전체 삭제 후 신규 작성 (§6.2)**
   ├─ main.tsx                         ← 신규
   ├─ App.tsx                          ← 신규 — 라우팅(온보딩 vs 메인) + Supabase 세션 게이트
   ├─ index.css                        ← 신규 — **3테마 CSS 변수 값은 §6.1 표에서 이관**. 구조·선택자·컴포넌트 CSS는 새로
   ├─ lib/
   │  ├─ supabase.ts                   ← createClient(URL, anon). localStorage 세션 유지
   │  ├─ config.ts                     ← URL·anon 저장/삭제 (localStorage)
   │  ├─ freshness.ts                  ← now() - last_seen_at 계산 + 상태 라벨 (§9)
   │  ├─ constants.ts                  ← **면책 문구 상수** (§6.1)
   │  └─ types.ts                      ← DB row 타입 (단계 1 스키마 반영)
   ├─ hooks/
   │  ├─ useSession.ts                 ← Supabase Auth 상태
   │  ├─ useTheme.ts                   ← 신규 (구조·API는 designer 자유. localStorage 키는 §6.2에서 확정)
   │  ├─ useHeartbeat.ts               ← daemon_heartbeat 폴링/구독
   │  ├─ usePositions.ts
   │  ├─ useWatchlist.ts
   │  ├─ useDailyRisk.ts
   │  ├─ useRegime.ts
   │  └─ useDaemonLogs.ts
   ├─ routes/
   │  ├─ Onboarding.tsx                ← Supabase URL·anon 입력 + 매직링크
   │  ├─ Main.tsx                      ← 헤더(모드·하트비트·설정) + 섹션들
   │  ├─ PositionDetail.tsx            ← 종목 상세 오버레이
   │  └─ Logs.tsx                      ← daemon_logs 조회
   └─ components/                      ← 전부 신규. 이름·구조·CSS는 designer 자유
      ├─ Disclaimer.tsx                ← 신규 — 상수는 lib/constants.ts에서 import
      ├─ ThemeToggle.tsx               ← 신규
      ├─ RegimeBadge.tsx               ← 신규
      ├─ HeartbeatBanner.tsx           ← 신규
      ├─ PositionCard.tsx              ← 신규
      ├─ PositionList.tsx              ← 신규
      ├─ WatchlistPanel.tsx            ← 신규
      ├─ FillList.tsx                  ← 신규
      └─ DryRunToggle.tsx              ← 신규

supabase/migrations/
└─ 0002_web_viewer.sql                 ← Realtime publication 추가 (§10)

gui/main/
├─ qrOnboarding.ts                     ← 신규 — 데스크톱 GUI에 "모바일 연결 QR" 표시 (§4)
└─ webPush.ts                          ← **삭제 (S9)** — 안 (b) 확정. 파일 삭제 · IPC 채널 제거 · 자동 트리거 setInterval 제거

gui/renderer/src/components/
├─ MobileQrDialog.tsx                  ← 신규 — 모달: URL·anon 키 QR + 유출 방지 안내
└─ DaemonControl.tsx                   ← **"웹 갱신" 버튼 및 상태 표시 제거 (S9)**

docs/legacy-frontend-assets/           ← **신규 (S2 사전 백업, §6.3)**
├─ 3themes.css.txt                     ← 기존 index.css에서 :root · [data-theme='dark'] · [data-theme='excel'] 세 블록 원문
├─ disclaimer-text.txt                 ← 면책 문구 원문 한 줄
└─ README.txt                          ← 백업 목적·삭제 조건 (§6.3)
```

**Vercel 프로젝트는 그대로 유지된다.** `frontend/`를 루트로 잡은 기존 배포가 새 코드로 재배포된다 — 도메인·환경변수 재설정 없이 연속성을 유지한다. 단, `functions` 블록이 사라지므로 `api/quote.ts` 함수 배포도 자동 사라진다.

> **왜 `frontend/` 리라이트인가.** 사용자 결정으로 확정된 사항이라 이유를 다시 논증하지 않는다. **왜 `src/`를 전면 재작성으로 다시 뒤집었나** — designer에게 "이 컴포넌트는 재사용 강제, 저건 판단 재량"이라는 이중 규칙을 부여할 때의 인지 비용보다, "코드는 100% 새로 · 이관 대상은 값 2건" 규칙이 단순하다. 값 2건(면책 문구·3테마 색)만 이관하면 운영규칙 9와 §7.1.5의 색 토큰 원칙이 그대로 지켜지고, 나머지는 설계 자유가 된다.

---

## 3. 데이터 흐름과 인증

### 3.1 anon 키로 무엇이 되나 (RLS 확인)

단계 1의 `0001_init.sql`이 이미 다음을 해뒀다:

```sql
-- 8개 테이블(daemon_heartbeat, daemon_logs, positions, watchlist,
--          orders, fills, daily_risk, regime) 전부 RLS 활성
alter table public.<t> enable row level security;

-- authenticated 에게만 SELECT 허용
create policy <t>_read on public.<t>
  for select to authenticated using (true);
```

- **anon은 어떤 정책도 없다** → RLS가 켜진 테이블에 정책이 없으면 **거부**다.
- 따라서 anon 키로 접속한 브라우저는 **로그인 전에는 아무 데이터도 못 읽는다.**
- `supabase-selftest.mjs`가 이미 "anon 키로는 안 읽힘"을 실측한다(단계 1 §4 실측 결과).

**웹은 anon 키로 Supabase 클라이언트를 만들되, 실제 조회는 매직링크 세션이 있을 때만 시도한다.** 세션이 없으면 온보딩 화면으로 돌린다.

### 3.2 매직링크 흐름

1. 사용자가 온보딩 화면에서 이메일 입력
2. `supabase.auth.signInWithOtp({ email, options: { emailRedirectTo: <배포 URL>/, shouldCreateUser: false } })`
   - **`shouldCreateUser: false`는 선택 사항이 아니다** — 기본값 `true`면 처음 보는 주소로도 계정을 만들어 링크를 보낸다(§4.2)
3. Supabase가 사용자 이메일로 매직링크 발송(무료 티어 기본 SMTP)
4. 링크 클릭 → **앱 루트**로 돌아오고 `detectSessionInUrl`이 fragment의 토큰으로 세션 확립 → 세션을 브라우저 저장(Supabase JS가 `localStorage`에 자동)
   - 별도 `/callback` 라우트를 만들지 않는다. implicit flow의 토큰은 경로가 아니라 fragment에 실린다(2026-08-12 갱신)
5. 이후 모든 조회는 authenticated 세션으로 나감 → RLS 통과

**Supabase 프로젝트 설정에 배포 URL을 Redirect URL로 등록해야 한다.** 사용자가 자기 프로젝트에서 하는 일 → 온보딩 화면에 안내를 넣는다(§4.3). Vercel 배포 URL·프리뷰 URL 전부 화이트리스트에 등록해야 매직링크가 살아난다(§8.4).

**세션 만료·무효 시:** `useSession`이 감지해 온보딩으로 돌린다. 세션 storage는 anon 키가 그대로 있으므로 재로그인만 하면 된다.

### 3.3 `dry_run` 파티션 처리

단계 1이 `positions`·`watchlist`·`orders`·`fills`·`daily_risk`의 PK에 `dry_run`을 넣었다. **웹은 기본적으로 `dry_run=false`만 표시한다.** 헤더에 토글을 두어 드라이런을 볼 수 있게 하되, 켜져 있을 때는 화면 상단에 눈에 띄는 배너를 띄운다("드라이런 뷰 — 실거래 아님").

> **왜 토글을 두나.** 개발자가 자기 시스템을 검증할 때 필요하다. 없으면 웹으로 드라이런 회귀를 확인할 방법이 없다. 단, 기본이 실거래여야 실수로 드라이런 화면을 실거래로 오인하지 않는다.

### 3.4 데이터 신선도와 갱신 주기

| 데이터 | 갱신 방식 | 이유 |
|---|---|---|
| `daemon_heartbeat` | **30초 폴링 + Realtime 구독 시도** | 살아있는지 자주 확인해야 한다. Realtime 실패 시 폴링으로 자동 폴백 |
| `positions`·`watchlist` | **60초 폴링만 (Realtime 구독 금지)** | **DELETE 이벤트가 RLS를 우회한다** — 이 두 테이블은 데몬이 행을 지우므로 구독을 열면 anon만으로 청산 시점이 샌다(갱신 이력 2026-08-11). **S5는 이 둘에 `postgres_changes`를 붙이지 않는다.** 잃는 것은 즉시성뿐이고, 백업 폴링이 원래 폴백이었다 |
| `daily_risk`·`regime` | 60초 폴링 | 하루 몇 번만 바뀐다 — 구독 대신 폴링이 단순 |
| `orders`·`fills` | Realtime 구독 + 진입 시 재조회 | 체결 알림은 데몬이 카톡으로 보내지만, 웹도 즉시 반영돼야 사용자가 상황을 이해한다 |
| `daemon_logs` | 로그 화면 진입 시 최근 200건 조회 | 상시 스트리밍은 무료 티어 대역폭 낭비 |

> **Realtime을 시도하되 강제하지 않는다.** Supabase Free는 동시 Realtime 연결에 상한이 있다(사용자마다 자기 프로젝트라 한 명은 여유가 크지만, 여러 탭·기기를 열면 부딪힐 수 있다). 폴링이 항상 폴백으로 남아 있으면 UX가 저하될 뿐 데이터가 끊기지 않는다. **단계 1의 데몬도 같은 이유로 Realtime을 쓰지 않는다.**

---

## 4. 온보딩 UX — QR + 매직링크

**목표:** 사용자가 모바일에서 앱을 처음 열었을 때, PC와 모바일 사이를 오가지 않고 한 번에 끝나게 한다.

### 4.1 데스크톱 GUI 쪽 (QR 발급)

**위치:** 메인 화면의 "모바일 조회" 배지 옆 "QR 표시" 버튼. `SUPABASE_URL`·`SUPABASE_SERVICE_ROLE_KEY`·`SUPABASE_ANON_KEY`가 모두 등록돼 있어야 활성화된다(§7.1.5의 기능 가용성 표시와 일관).

**필수 선행 조건:**
- `SUPABASE_URL` 있음
- `SUPABASE_ANON_KEY` 있음 ← **여기서 처음으로 소비되는 값**
- 배포 URL(`VERCEL_URL` 상수 또는 사용자가 입력) 있음

**모달 내용:**

```
┌─ 모바일 연결 ────────────────────────────┐
│                                          │
│        [QR 코드 이미지 200x200]          │
│                                          │
│  이 QR 은 아래 정보를 담고 있습니다:      │
│  · Supabase URL                          │
│  · anon(공개) 키                          │
│  · 웹 앱 주소                             │
│                                          │
│  경고: 스크린샷·타인 공유 금지            │
│    화면을 다른 사람이 보고 있지 않은지    │
│    확인하세요.                            │
│                                          │
│  RLS 가 데이터를 지키지만, 로그인 화면    │
│  까지는 누구나 도달할 수 있습니다.        │
│                                          │
│  [닫기]                                   │
└──────────────────────────────────────────┘
```

**모달에 함께 넣을 Supabase 설정 체크리스트 (2026-08-12, 사용자 요청 — S8에서 구현):**

QR만으로는 로그인이 되지 않는다. 사용자가 **자기 Supabase 대시보드에서** 해야 하는 일이 3건 있고, 하나라도 빠지면 증상이 제각각이라 원인 추적이 어렵다(§4.4). **QR을 띄우는 시점이 정확히 그 설정이 필요한 시점이므로 같은 모달에 체크리스트로 둔다** — 별도 화면을 만들지 않는다.

| # | 위치 | 내용 | 빠뜨리면 |
|---|---|---|---|
| 1 | Authentication → URL Configuration → Redirect URLs | **배포 URL을 끝 슬래시까지 그대로** 등록. GUI가 아는 값을 **복사 버튼으로 제공**한다 — 사용자가 손으로 조합하게 두지 않는다 | 매직링크 클릭 시 Supabase 에러 페이지 |
| 2 | Authentication → Users | 본인 이메일 추가(Auto Confirm 포함) | "Signups not allowed for otp" — 로그인 자체가 불가 |
| 3 | Authentication → Sign In / Providers → Email | **신규 가입(Sign Ups) 비활성화** | ★ QR을 본 제3자가 자기 이메일로 가입해 데이터를 연다(§4.2) |

3번은 편의 안내가 아니라 **§4.2 방어의 서버측 본체**다. 체크리스트에서 시각적으로 구분한다.

**QR payload 형식:**

```
<웹앱주소>#url=<base64url(SUPABASE_URL)>&anon=<base64url(SUPABASE_ANON_KEY)>
```

- **fragment(`#`)를 쓴다.** URL 쿼리(`?`)는 서버 로그·referer 헤더에 남는다. fragment는 브라우저에서 서버로 전송되지 않는다 — 정적 SPA 배포에서 이것이 실질 안전선이다.
- **base64url 인코딩.** 특수문자로 인한 QR 스캐너 파싱 오차 회피.

**모바일 쪽:**
- URL을 열면 fragment를 파싱해 `localStorage`에 저장 → 즉시 매직링크 화면으로 이동
- fragment는 저장 직후 `history.replaceState`로 제거해 브라우저 히스토리에 남기지 않는다

### 4.2 anon 키가 QR로 옮겨지는 것에 대한 안전 근거

**anon 키는 공개돼도 되는 값이라는 전제가 RLS 위에 서 있다** (§4.1). 단계 1이 RLS를 실측 완료했으므로 전제가 성립한다. 그럼에도 다음 방어를 겹친다:

| 방어 | 근거 |
|---|---|
| **QR은 로컬 화면에만 표시** — 서버에 저장·전송하지 않음 | 유출 경로 최소화 |
| **fragment로만 담음** — 서버 로그·referer에 안 남음 | URL 공유·캐시 유출 차단 |
| **모바일에서 저장 후 즉시 fragment 제거** | 브라우저 히스토리·공유 시 노출 차단 |
| **스크린샷 경고 문구** | 사용자 위생에 대한 안내 (기술적 강제 아님 — 이 사실 자체를 문구에 명시) |
| **RLS 실측 완료 + 매직링크 요구** | 최악의 유출 시나리오에서도 로그인 없이는 조회 불가 |
| **신규 가입 차단** — 웹은 `shouldCreateUser: false`로 요청하고, **사용자 Supabase 프로젝트의 Sign Ups를 끈다** | ★ **이 방어가 없으면 위 줄이 성립하지 않는다.** anon 키를 쥔 쪽은 자기 이메일로 계정을 만들어 정당한 authenticated 세션을 얻을 수 있고, RLS 정책은 `authenticated`면 전부 허용한다. 클라이언트 플래그는 우리 화면만 막는다(anon 키로 auth API를 직접 부를 수 있다) — **프로젝트 설정의 Sign Ups 비활성화가 실제 방어선**이고, 온보딩 화면이 이 절차를 안내한다 |

#### 4.2.1 공용 배포가 만드는 신뢰점 (2026-08-13 사용자 결정 · S8a)

**전원이 같은 웹 배포(`https://stock-faqwer.vercel.app/`)를 쓰기로 했다.** `WEB_APP_URL`을 비워 두면 GUI가 이 주소를 쓴다(`qrOnboarding.DEFAULT_WEB_APP_URL`); 자기 Vercel에 배포한 사람만 `.env`로 덮어쓴다.

**데이터 격리는 훼손되지 않는다.** 웹은 서버 상태가 없는 정적 SPA이고, 연결 정보는 브라우저별 `localStorage`이며, 판정은 각자 프로젝트의 RLS + 매직링크 + Sign Ups 차단이 한다. 인증 토큰 키도 `sb-<프로젝트ref>-auth-token`이라 한 오리진에 여러 프로젝트가 섞여도 세션이 충돌하지 않는다. 주소를 공유한다고 데이터가 섞이는 경로는 없다.

**대신 축이 하나 늘어난다 — 신뢰 대상 1명.** 지금까지는 각자 자기 Vercel이라 공통 신뢰점이 없었는데, 이제 그 Vercel 계정을 쥔 쪽이 전원의 브라우저에 JS를 서빙한다. 계정이 탈취되면 각자의 anon 키와 확립된 세션 토큰을 한 번에 회수할 수 있다 — **RLS가 막지 못하는 방향이다.** 사용자가 소수의 신뢰 집단이라면 수용 가능한 거래이지만, 범위가 넓어지면 각자 배포로 되돌리는 것이 정공법이다(`WEB_APP_URL`만 바꾸면 된다).

**anon 키가 아니라 service_role 키가 새어나가면 게임 오버다.** 이 스펙은 `SUPABASE_SERVICE_ROLE_KEY`를 어떤 경로로도 브라우저·QR·네트워크로 내보내지 않는다. `settings.ts:114`가 이미 `secret: true`로 잠갔고, 이 스펙은 그 규약을 지킨다. 추가로 **anon 키를 프론트 번들(`import.meta.env.VITE_*`)에 박지 않는다** — 사용자마다 다른 Supabase 프로젝트를 쓰기 때문에 온보딩 시 주입만 허용한다(§8.5).

### 4.3 온보딩 화면 (모바일)

1. **첫 진입** — `localStorage`에 `supabase_url`·`supabase_anon`이 없으면 이 화면
   - 두 가지 경로 제시:
     - **A. QR 스캔** — "PC 앱에서 '모바일 QR' 버튼을 누르세요" 안내. 모바일 카메라 앱으로 스캔 → 값이 담긴 URL로 열림 → 저장
     - **B. 수동 입력** — Supabase URL·anon 키 두 칸. `settings.ts`의 `SUPABASE_URL` 검증과 동일 정규식으로 형식 확인
2. **매직링크 발송** — 이메일 입력 → `signInWithOtp`(`shouldCreateUser: false`)
3. **콜백 처리** — 링크가 **앱 루트**로 돌아오고 세션 확립 후 메인으로 이동(별도 라우트 없음)
4. **재진입** — 세션이 살아있으면 메인, 없으면 이메일 재입력만

**Supabase 프로젝트 설정 안내 (온보딩 아래 접힘 섹션, 2건 모두 필수):**

1. **Redirect URLs** — "Supabase Dashboard → Authentication → URL Configuration → Redirect URLs에 `<웹앱주소>/`를 **끝 슬래시까지 그대로** 등록하세요." 없으면 매직링크 클릭 시 실패 페이지가 뜬다. **화면이 실제 등록할 문자열을 그대로 표시한다** — 사용자가 조합하게 두지 않는다.
2. **사용자 등록 + 신규 가입 차단** — "Authentication → Users 에 본인 이메일을 추가하고, Authentication 설정에서 신규 가입(Sign Ups)을 끄세요." 이 앱은 계정을 만들지 않으므로 등록이 선행돼야 로그인이 된다. 끄지 않으면 QR을 본 사람이 자기 이메일로 가입해 데이터를 연다(§4.2).

### 4.4 오류 모드와 표시

| 상황 | 화면 |
|---|---|
| Supabase URL 형식 오류 | "URL 형식이 올바르지 않습니다" (저장 안 함) |
| anon 키가 service_role 키 | `settings.ts:184`와 동일 판별(`sb_secret_` 접두사 · JWT role 클레임) → **저장 거부 + 경고** — service_role 키가 브라우저 `localStorage`에 들어가면 그 자체로 대참사 |
| **미등록 사용자로 로그인 시도** | 웹은 계정을 만들지 않는다(`shouldCreateUser: false`, §4.2) → GoTrue가 `Signups not allowed for otp`로 거절한다. 원문 + "Authentication → Users 에서 계정을 먼저 추가하세요"로 번역해 표시. ★ **이메일 열거 방지(Email enumeration protection)가 켜진 프로젝트에서는 오류 없이 200이 오고 메일만 안 갈 수 있다** — 그러면 화면은 "발송됨"을 띄우므로, 발송 안내에 "안 오면 Users 등록을 확인" 문장을 함께 둔다(S10 실측 대상) |
| 매직링크 발송 실패 | Supabase 응답 그대로 표시 + "이메일 오타·Redirect URL 미등록 여부를 확인하세요" |
| 콜백 세션 확립 실패 | 온보딩으로 되돌리고 원인 표시 |
| 세션 만료 | 자동으로 온보딩 화면(이메일 단계로) |

---

## 5. 화면 목록

각 화면이 어떤 테이블을 읽는지, `dry_run` 파티션 처리를 표로 못박는다.

> **`orders`·`fills`가 Realtime을 유지하는 근거.** 데몬은 이 둘에 append만 한다(`insertIgnoreDuplicates`). `daemon_heartbeat`는 upsert만 한다. **DELETE가 나지 않는 테이블만 publication에 남긴다** — 이 불변식은 `scripts/test-supabase-mirror.mjs` [8]절이 `index.mjs` 소스와 대조해 지킨다.

| 화면 | 읽는 테이블 | `dry_run` 처리 | 갱신 |
|---|---|---|---|
| **온보딩** | (없음 — auth API만) | — | — |
| **메인 헤더** | `daemon_heartbeat` | 무관(테이블에 축 없음) | 30초 폴링 + Realtime |
| **국면 배지** | `regime` (오늘 KST) | 무관 | 60초 폴링 |
| **일일리스크** | `daily_risk` (오늘 KST) | 토글 반영 | 60초 폴링 |
| **보유 포지션 리스트** | `positions` | 토글 반영 | **60초 폴링만** (§3.4) |
| **관심종목 리스트** | `watchlist` | 토글 반영 | **60초 폴링만** (§3.4) |
| **최근 체결** | `fills` (최근 24h) | 토글 반영 | Realtime |
| **종목 상세 오버레이** | `positions` 1건 + `orders`·`fills` 필터 | 토글 반영 | 진입 시 재조회 |
| **로그 화면** | `daemon_logs` (level in warn/error, 최근 200건) | 무관 | 진입 시 조회 + "새로고침" 버튼 |

**하트비트 배너**는 헤더에 상시 (§9 안 A로 확정).

**전략 전환 UI는 이 단계에 없다.** `strategies` 테이블 자체가 아직 없다(단계 4). 화면에 "전략" 항목은 두지 않는다.

**라이브 캔들 차트는 이 단계에 없다.** 기존 `CandleChart`는 KIS 프록시(`api/quote`)에 종속돼 있어 함께 폐기한다(§6.3). Supabase에 캔들 데이터를 밀어올리는 스펙이 나오기 전까지 차트는 재개하지 않는다.

---

## 6. `frontend/` 재작성 — 값 2건만 이관, 코드는 100% 신설

**§11-9의 사용자 결정(2026-08-11, 두 번째):**
- 이전(첫 번째) 결정: "재사용 강제 3개(Disclaimer·ThemeToggle+useTheme·index.css 3테마 토큰) + 나머지는 designer 판단"
- **뒤집힘(두 번째):** 코드 수준 재사용은 폐기. `frontend/src/`는 전면 재작성한다. 다만 **규칙/자산 2건은 값으로 옮긴다** — (1) 면책 문구 텍스트, (2) 3테마 CSS 변수 값.
- 근거: designer에게 이중 규칙을 부여할 인지 비용보다 "코드는 새로, 값은 이관" 단일 규칙이 낫다. 운영규칙 9 준수는 값 이관으로, 색 자산 보전은 CSS 변수 값 이관으로 각각 달성.

### 6.1 이관 대상 (값만)

**두 가지 값만 옮긴다. 컴포넌트·훅·CSS 구조는 전부 새로 짠다.**

#### 6.1.1 면책 문구 텍스트 (값 하나)

| 이관 대상 | 원본 위치 | 신규 위치 | 이관 이유 |
|---|---|---|---|
| **문구:** `"본 정보는 자동매매 시스템의 스냅샷으로 투자 자문이 아닙니다."` | `scripts/settle-day.mjs:260` (스냅샷 생성부) · 기존 웹은 이 값을 스냅샷에서 소비 | `frontend/src/lib/constants.ts`의 `DISCLAIMER_TEXT` 상수 | 운영규칙 9(모든 산출물에 면책 문구). 스냅샷이 폐기되면 문구 소스도 사라지므로 웹이 자체 상수로 보유. **문구는 이 스펙 확정 시점의 원문을 그대로 옮긴다** — designer가 임의로 문구를 바꾸지 않는다 |

**주의:** 웹 전용 문구다. `settle-day.mjs`·`SystemDesign.md`·`ARCHITECTURE.md`·CLAUDE.md의 면책 문구는 이 스펙과 무관하며 각자 자기 컨텍스트에 맞춘 문구를 유지한다. 웹 상수만 이 값으로 못박는다.

#### 6.1.2 3테마 CSS 변수 값 (팔레트 하나)

| 이관 대상 | 원본 위치 | 신규 위치 | 이관 이유 |
|---|---|---|---|
| **라이트 팔레트** (`:root` 블록의 CSS 변수 값 전체) | `frontend/src/index.css:12-98` | 새 `frontend/src/index.css`의 `:root` 블록 | §7.1.5의 색 토큰 원칙 |
| **다크 팔레트** (`[data-theme='dark']` 블록의 값 전체) | `frontend/src/index.css:101-165` | 새 `frontend/src/index.css`의 `[data-theme='dark']` 블록 | 위와 동일 |
| **엑셀 팔레트** (`[data-theme='excel']` 블록의 값 전체) | `frontend/src/index.css:170-240` | 새 `frontend/src/index.css`의 `[data-theme='excel']` 블록 | **엑셀 테마는 사용자 자산**(엑셀 조건부서식 색 차용 — 좋음 #C6EFCE/#006100, 보통 #FFEB9C/#9C6500, 나쁨 #FFC7CE/#9C0006, 격자 #C6C6C6, 헤더 #217346). 재구성 시 복원 비용이 크다 |

**이관 경계 명세 — 무엇이 이관되고 무엇이 새로 만들어지는가:**

| 항목 | 이관 여부 | 근거 |
|---|---|---|
| **CSS 변수 값** (색 hex, radius rem 값, 폰트 스택, tone 5단계 bg/fg/border) | ✅ 값 그대로 이관 | 색 자산 · 사용자 자산 |
| **CSS 변수 이름** | ✅ 유지 (`--color-bg` 등) | 값과 이름이 짝을 이루지 않으면 이관이 무의미 |
| **`data-theme` 속성 전환 방식** | ✅ 유지 (`<html data-theme="...">`) | 원본과 동일한 스위칭 메커니즘 유지 시 이관 값이 그대로 동작 |
| **`color-scheme`·`font-feature-settings`·body 스타일·`::-webkit-scrollbar` 등 부수 규칙** | ✅ 그대로 이관 (테마 팔레트 동작에 필수) | 이 규칙들 없으면 팔레트만 옮겨도 화면이 원본과 달라짐 |
| **`--chart-*` 변수** | ❌ 이관 안 함 | CandleChart 폐기로 소비자 없음 |
| **`--rationale-*`·`--conflict-*`·`--fstop-*` 변수** | 판단은 designer | 기존 `frontend/`가 스냅샷 뷰어용으로 쓰던 변수. 새 UI에서 유즈케이스가 있으면 이관, 없으면 뺀다. **뺀 값은 백업 파일에 남으므로 나중에 복원 가능** |
| **컴포넌트별 `.module.css`** (11개 파일) | ❌ 삭제 | 새 UI 구조에 맞춰 designer가 새로 씀 |
| **컴포넌트 파일 (`.tsx`)** | ❌ 삭제 | 위와 동일 |
| **`useTheme.ts` 훅 구현·API** | ❌ 새로 씀 | 단, localStorage 키(§6.2 확정)와 초기화 로직은 실질 동일 결과를 낼 것 |
| **`index.html`의 FOUC 방지 인라인 스크립트** | ⚠️ 새로 씀 — 단, 새 `useTheme`가 쓰는 localStorage 키를 그대로 읽어야 함 (§6.2) | FOUC 방지 원리는 유지, 세부 코드는 자유 |

### 6.2 신설 대상 (전부 designer 자유)

**아래는 100% 새로 짠다. 이전 스펙의 "재사용" 개념은 완전 폐기.**

| 신설 | designer 재량 범위 |
|---|---|
| 컴포넌트 이름·props·구조 | 자유 |
| CSS 구조 (`.module.css` vs 유틸 클래스 vs styled-components) | 자유 — 단, **이관된 CSS 변수를 참조**해야 함 |
| 라우팅 라이브러리 (react-router / TanStack Router / 자체 hash 라우팅) | 자유 |
| `useTheme` 훅의 API 시그니처 | 자유 — 단, **localStorage 키는 신규로 정한다.** 후보: `stock-viewer:theme`. 기존 `investment-report:theme`는 소비자와 함께 사라졌으므로 재사용해도·안 해도 무방하나 **이 스펙에서 신규 키를 확정하면 `index.html`의 인라인 FOUC 스크립트가 같은 키를 읽도록 맞추라** |
| 종목 상세 오버레이 vs 별도 라우트 | 자유 |
| `dry_run` 토글 UI 형태 | 자유 — 단, 켜졌을 때 배너 표시 필수(§3.3) |
| 하트비트 UI 형태 | 자유 — 단, 임계값·문구는 §9 안 A 확정 |

### 6.3 폐기 대상 — 세션 순서와 백업

**§6.1의 이관 대상 값은 폐기 세션(S2) 실행 전에 텍스트 파일로 백업해 값 유실을 방지한다.**

**세션 배치 (§12 확정):**
- **S2 사전 작업 (S2 안에 포함):** `docs/legacy-frontend-assets/` 디렉터리 신설 후 다음을 텍스트로 백업
  - `3themes.css.txt` — 기존 `frontend/src/index.css`의 `:root`·`[data-theme='dark']`·`[data-theme='excel']` 세 블록을 원문 그대로 (부수 규칙 포함)
  - `disclaimer-text.txt` — 이관 대상 문구 한 줄
  - `README.txt` — "이 백업은 S3에서 이관이 완료된 후 삭제 가능. S3 완료 전에는 삭제 금지."
- **S2 본 작업:** 백업 완료 후 `frontend/src/` 전체 삭제 + `frontend/api/`·`frontend/public/state/snapshot.json` 삭제 + `package.json`·`vercel.json`·`index.html`에서 폐기 대상 참조 제거. **이 시점에 빌드는 임시로 깨진 상태다.** stub도 만들지 않는다 — S3가 바로 빈 `src/`부터 새로 채우기 시작한다.
- **S3 시작 시:** 백업 파일에서 값을 읽어 `constants.ts`·`index.css`로 옮김. 옮긴 뒤 S3 종료 시점에 백업 삭제 가능 (README에 절차 명시).
- **✅ 완료 (2026-08-12).** 이관 정합성을 기계 대조로 확인했고(3테마 CSS 변수 **값 변경 0·누락 0** — 소비자가 사라진 `--chart-*` 8종만 의도적 제외, 면책 문구 일치), 사용자가 브라우저에서 3테마 전환과 매직링크 로그인을 실측한 뒤 `docs/legacy-frontend-assets/`를 삭제했다. **팔레트 원문은 이제 `frontend/src/index.css`와 `gui/renderer/src/shared/index.css`가 소유한다** — 백업 디렉터리를 다시 만들지 않는다.

**폐기 확정 항목:**

| 항목 | 폐기 이유 |
|---|---|
| `frontend/src/` 전체 (11 컴포넌트·6 훅·`App.tsx`·`main.tsx`·`index.css`·`types/snapshot.ts` 등) | 전면 재작성 결정 (§6). 이관 대상 값 2건은 백업 후 옮김 |
| `frontend/api/quote.ts` (KIS 서버리스 프록시) | **재설계 원칙 위배** — "KIS 앱키는 로컬 `.env`를 벗어나지 않는다"(SystemDesign §4). 재설계에서 KIS 앱키는 Vercel 환경변수에 두면 안 되고, 웹은 Supabase만 읽는다. 잔존하면 원칙과 코드가 어긋난 상태로 남는다 |
| `frontend/vercel.json`의 `functions` 블록 | 위 파일 폐기로 소비자 소멸 |
| `frontend/public/state/snapshot.json` | 스냅샷 producer(S9)와 소비자(S2) 모두 폐기 |
| `lightweight-charts` 의존성 (`package.json`) | CandleChart 폐기 |
| `@vercel/node` devDependency (`package.json`) | `api/`용 타입 — 필요 없어짐 |

### 6.4 세션 간 상호작용

**소비자 폐기(S2)와 producer 폐기(S9)는 모두 이번 단계에서 처리된다** (안 (b) 확정). S2와 S9는 독립적으로 진행 가능(웹과 GUI가 각자 격리)하지만, **S10(재배포)은 S2·S3·S9가 모두 완료된 뒤에만 실행한다** — 재배포된 웹이 스냅샷을 읽지 않는데 GUI가 스냅샷을 커밋 중이면 리포에 orphan 파일이 쌓인다.

---

## 7. 데몬 상태·모드 표시

**헤더에 상시 표시할 항목** (`daemon_heartbeat` 단일 행에서 읽음):

- **`mode`** — `paper` / `live`. `live`는 눈에 띄게 (§7.1.2 결정) — 배경색 등급 + 라벨
- **`dry_run`** — 위 토글 상태와 함께 표시
- **`running`** — 매매 루프 가동 여부
- **`daemon_version`** — §8.2 버전 스큐. 웹 코드가 기대하는 최소 버전보다 낮으면 "데몬 업데이트 필요" 배너
- **`schema_version`** — 웹 코드가 기대하는 최소 스키마 버전보다 낮으면 위와 동일 배너
- **하트비트 신선도** — §9 안 A로 확정

**모드 표시는 시스템의 안전 문구다.** `live` 배지는 웹의 어느 화면에서도 사라지지 않아야 한다.

---

## 8. 데몬 로그 화면 · Vercel 배포 파이프라인

### 8.1 데몬 로그 화면

**목적:** 원격 지원(§8.3). 사용자가 문제 겪을 때 "이 화면 캡처해서 보내줘"로 해결.

- `daemon_logs.level in ('warn','error')` 최근 200건, `at desc`
- `scope`(kis/order/notify/mirror 등)로 필터
- 각 행: `at` · `level` · `scope` · `message` · `detail`(JSON pretty)
- "새로고침" 버튼 하나. 자동 스트리밍 안 함(대역폭)

**info 로그는 표시하지 않는다.** 너무 많고 대부분 노이즈다. 필요하면 단계 3 이후 필터 확장으로 붙인다.

### 8.2 Vercel 프로젝트 설정 (기존 유지 + 신규 등록)

**기존:** Vercel이 `frontend/`를 프로젝트 루트로 잡아 빌드 중(`frontend/vercel.json` 존재, `regions: ["icn1"]`). **이 스펙은 프로젝트 자체는 유지하고 코드만 갈아 낀다.**

**환경변수 (Vercel Environment Variables — Production/Preview 모두):**

| 키 | 값 | 성격 |
|---|---|---|
| `VITE_APP_MIN_DAEMON_VERSION` | `1` (예시) | 공개 상수 — 번들에 박힘 |
| `VITE_APP_MIN_SCHEMA_VERSION` | `3` | 공개 상수 — 번들에 박힘. v3 = Realtime publication에서 `positions`·`watchlist`가 빠진 상태(§10). **v4는 selftest 전용 RPC라 웹의 최소 요구가 아니다** |

**등록하지 않는 것 (금지):**

| 키 | 이유 |
|---|---|
| `VITE_SUPABASE_URL` · `VITE_SUPABASE_ANON_KEY` | **사용자마다 다른 프로젝트를 쓴다.** 온보딩 시 주입만 허용 (§4.2) |
| `KIS_APP_KEY` 등 | 웹은 KIS를 부르지 않음 (§6.3) |
| `SUPABASE_SERVICE_ROLE_KEY` | 브라우저에 절대 금지 |

**Supabase Redirect URL 화이트리스트 (사용자 Supabase 프로젝트에서 등록):**

**앱 루트다 — `/callback`이 아니다(2026-08-12 갱신).** 끝 슬래시까지 그대로 등록한다(Supabase의 매칭은 glob이다).

- `https://<프로젝트>.vercel.app/` (Production)
- `https://<프로젝트>-*.vercel.app/` (Preview — 와일드카드 지원)
- `http://localhost:5173/` (로컬 dev)

**Supabase Auth 설정 (같은 프로젝트에서, 필수):**

- **Authentication → Users** 에 본인 이메일 등록 (웹이 계정을 만들지 않는다)
- **신규 가입(Sign Ups) 비활성화** — §4.2. 켜둔 채로 QR을 쓰면 anon 키를 본 사람이 자기 이메일로 세션을 얻는다

**빌드 명령:** 기존 `frontend/package.json`의 `build`가 `tsc && vite build`다. 그대로. **`@supabase/supabase-js` 신규 의존성 추가만 필요.**

### 8.2.1 S10 실측 결과 (2026-08-13) — **완료**

`a68fe43..0dafd0b` 푸시로 Vercel이 자동 빌드했다. 배포 확인은 **번들에서 문구를 찾는 방식**으로 했다 — SPA라 정적 페치로는 화면을 볼 수 없다:

```bash
curl -s https://stock-faqwer.vercel.app/ | grep -oE 'src="[^"]*\.js"'
curl -s https://stock-faqwer.vercel.app/assets/<번들>.js | grep -c "경고·오류 최근"   # S7 고유 문구
```

**환경변수는 등록하지 않았다.** 코드에 안전한 기본값이 있어 스펙이 요구하는 값과 같기 때문이다(`MIN_DAEMON_VERSION='1.0.0'` · `MIN_SCHEMA_VERSION=3`). ★ **오히려 빈 값으로 등록하는 쪽이 위험하다** — `Number('')`이 0이 되어 버전 배너가 영원히 침묵한다(`constants.ts`가 `??` 대신 유한수 검사를 쓰는 이유). 값을 바꿀 필요가 생겼을 때만 등록한다.

**모바일 실측(실기기, Android Chrome):** QR 스캔 → 연결 정보 자동 주입 → 매직링크 로그인 → 메인·드라이런 토글·로그 화면까지 전부 통과. 헤더 상태줄이 세 화면 모두에 유지되는 것(§7)과 `가동 여부 불명` fail-closed 판정이 실기기에서 확인됐다.

**롤백 절차:** Vercel 대시보드 → 해당 프로젝트 → **Deployments** → 되돌릴 배포의 `⋯` → **Promote to Production**(= Instant Rollback). 빌드를 다시 돌지 않고 기존 산출물을 승격하므로 즉시 반영된다. git revert는 필요 없다 — 되돌린 뒤 원인을 고쳐 다시 푸시하면 그때 새 배포가 프로덕션이 된다.

★ **배포 주소를 바꾸면 `gui/main/qrOnboarding.ts`의 `DEFAULT_WEB_APP_URL`도 함께 고쳐야 한다.** 그 상수가 QR payload와 Redirect URL 안내의 원본이다.

**~~미해결 1건~~ — 매직링크 실패 안내(§4.4). → 2026-08-13 S8b에서 닫았다.** 실측 중 "Email link is invalid or has expired"가 한 번 나왔고, 재요청으로 해결됐다(원인은 옛 링크 클릭으로 추정 — 새 OTP가 이전 것을 무효화한다). 화면에 그 가능성을 알리는 문구가 없어 사용자가 만료·네트워크 문제로 오해하기 쉬웠다. **두 자리에 넣었다:**

1. **발송 안내**(`Onboarding.tsx`의 `sentTo` 블록) — 예방. "링크가 무효/만료라고 나오면 가장 마지막에 온 메일의 링크인지 확인하세요 — 새 링크가 이전 링크를 무효로 만듭니다. 마지막 메일인데도 같다면 Users 등록을 확인하세요."
2. **콜백 오류 배너**(`config.ts`의 `consumeAuthError`) — 사용자가 **실제로 그 문구를 보는 자리**다. `explainOtpError`와 같은 방침으로 **원문을 앞에 그대로 남기고** 뒤에 조치를 덧붙인다(우리가 분류를 틀려도 원인은 보여야 한다).

---

## 9. **§9.1 하트비트 단절 판정 — 확정 (안 A)**

**사용자 결정(2026-08-11): 안 A — 단일 임계값 60초, 배지 + 배너.**

### 9.1 판정 위치

**브라우저에서 `now() - last_seen_at`을 초 단위 계산.** Supabase 서버에서 계산하려면 view/function이 필요하고, 마이그레이션이 늘어난다. **브라우저 시계가 틀어져 있으면 오탐이 나는데**, 이건 어차피 사용자 환경 문제로 카톡 알림(단계 5)과는 별개다.

### 9.2 판정 규칙 (확정)

| 상태 | 조건 | 표시 |
|---|---|---|
| 정상 | `age ≤ 60s` | 헤더에 조용한 초록 점 + **`정상`** (숫자 없음) |
| **응답 없음** | `age > 60s` | 헤더 배지 빨강(`응답 없음 · {경과}`) + **화면 최상단 빨강 배너**(§9.4) |

**정상일 때 숫자를 빼기로 확정 (2026-08-12, 사용자 결정).** 초판 §9.2는 `정상 · N초 전`이었다. 실측에서 이 표시가 연달아 오해를 만들었다 — "21초 전에 정상이었다는 뜻인가", "다음 갱신까지 21초 남았다는 뜻인가". **정상 구간의 나이(0~30초를 오감)는 사용자가 할 일이 없는 정보인데 흐르는 숫자가 주의를 끈다.** 살아 있으면 `정상` 하나로 족하고, **경과 시간은 고장일 때만 의미가 있다**(그때는 "얼마나 됐는가"가 곧 위험의 크기다).

**카운트다운(`N초 후 갱신`)은 채택하지 않았다.** 두 가지 이유:

1. **웹은 다음 갱신 시각을 모른다.** `MIRROR_HEARTBEAT_SEC`는 데몬 `.env` 값이라 미러 행에 실려 오지 않는다 — 30초를 가정해야 하고, 사용자가 주기를 바꾸면 화면이 조용히 거짓말을 한다(운영규칙 1).
2. **고장을 표현하지 못한다.** 데몬이 죽으면 "다음 갱신"이 존재하지 않아 카운트다운은 0에서 멈추고, 0에서 멈춘 화면은 "곧 갱신됨"처럼 보인다. **경보가 되는 것은 늘어나는 쪽뿐이다.**

배너(§9.4)는 `마지막 갱신 {age}초 전`을 그대로 둔다. 목적어가 앞에 있어 같은 오해가 생기지 않고, **확정 문구다.**

### 9.2.1 하트비트가 낡으면 **같은 행의 다른 값도 낡았다** (2026-08-12 실측 — 사용자 지적)

**증상:** GUI에서 데몬을 중지했는데 "응답 없음" 배너 옆에 `매매 루프 가동` 초록 배지가 남았다.

**원인:** `running`은 데몬이 하트비트 행에 쓰는 값인데, **데몬은 멈출 때 `running: false`를 남기지 못한다** — 마지막으로 쓴 행이 `가동 중`인 채로 얼어붙는다.

**규칙:** `age > 60s`면 `running`을 **`가동 여부 불명`(중립색)** 으로 접는다. 틀리는 방향이 한쪽뿐이다 — 살아 있지 않으면 `false`를 쓸 수도 없으므로 stale 상태의 `true`는 거짓 안심이다. 같은 이유로 **"데몬이 드라이런으로 돌고 있습니다" 배너도 stale이면 띄우지 않는다**(멈춘 데몬에 대해 "돌고 있다"는 사실이 아니고, 하트비트 배너가 더 중요한 말로 이미 덮는다).

**`mode`는 예외다.** stale이어도 그대로 보인다 — 재기동해도 거의 바뀌지 않는 값이고, 낡았다는 이유로 `live` 배지를 감추는 쪽이 훨씬 위험하다(§7). **두 값의 위험 방향이 반대라 다르게 다룬다.**

**근거:**
- 데몬 하트비트 주기가 30초(`MIRROR_HEARTBEAT_SEC` 기본값) → 60초 = 2주기 놓침 = 확실히 문제
- 단일 임계값은 사용자 인지 부담이 최소 (색 하나만 보면 됨)
- 알림 소리·진동은 카톡(단계 5)이 담당 — 웹은 열려 있을 때만 보이므로 시각 신호로 충분

### 9.3 갱신 주기

- **1초 간격 재계산** (`setInterval` — 초 단위 텍스트가 흐르는 UX)
- Supabase 조회 자체는 §3.4의 30초 폴링 + Realtime 유지 (재계산 = 브라우저 시각 vs 마지막 조회값 비교, 네트워크 호출 아님)

### 9.4 배너 텍스트 (확정 문구)

```
데몬 응답 없음 · {경과}
보유 {N}종목의 손절 감시가 멈춰 있을 수 있습니다. PC 상태를 확인하세요.
```

**첫 줄을 배지와 같은 형식으로 통일했다 (2026-08-12, 사용자 결정).** 초판은 `마지막 갱신 {age}초 전`이었다. 같은 값을 배지와 배너가 다른 말로 쓰면 읽는 사람이 두 번 해석한다.

**`{경과}`는 단위를 접는다** — 1분 미만은 `45초`, 그 위는 `12분`, 1시간 이상은 `2시간 30분`. 데몬이 오래 죽어 있으면 초가 네 자리까지 가는데(실측에서 `756초`가 나왔다), 배너의 목적은 "얼마나 위험한가"를 즉시 알리는 것이지 사람에게 나눗셈을 시키는 것이 아니다.

**둘째 줄은 확정 문구 그대로다.**

**보유 종목 수 N은 `positions` 조회 결과에서 파생.** 0이면 후행 문장을 뺀다.

**세 번째 케이스 — N이 미상일 때 (2026-08-12, S4 리뷰 차단):**

```
데몬 응답 없음 · 마지막 갱신 {age}초 전
보유 종목 수를 확인하지 못했습니다. 손절 감시가 멈춰 있을 수 있습니다 — PC 상태를 확인하세요.
```

위 두 확정 문구는 그대로 두고 이 케이스만 추가한다. **`count`가 없을 때 0으로 접으면 안 된다** — 데몬이 죽은 시점에는 `positions` 조회도 함께 실패하기 쉬운데, 그때 "0종목"으로 읽으면 **경고에서 손절 문장이 통째로 사라진다.** 사라지는 방향이 위험한 쪽이므로 미상 전용 문장을 둔다(fail-closed).

### 9.5 오탐 완화

- 일시적 네트워크 흔들림(모바일이 지하철·엘리베이터) 시 오탐 → 곧 정상 복귀. 배너가 잠깐 떴다 사라지는 게 혼란스러울 수 있다 → **본 단계에서는 감내한다.** 실제 문제와 흔들림을 구분하려면 능동 경보(단계 5)의 debounce 로직이 필요하고, 이건 별도 단계다.

---

## 10. DDL 필요 여부 (`0002_web_viewer.sql`)

**단계 1의 `0001_init.sql`이 이미 갖춘 것 (재확인 완료):**
- 8개 테이블 전부 RLS 활성 + `authenticated` SELECT 정책
- `daemon_logs (at desc)` · `orders (placed_at desc)` · `fills (filled_at desc)` 인덱스

**추가로 필요한 것 (`0002_web_viewer.sql`이 만들 것):**

| 항목 | 이유 | 필수/선택 |
|---|---|---|
| `positions` 인덱스는 필요 없음 | 전 종목 리스트가 기본 조회. PK가 이미 있어 상세 조회도 O(1) | — |
| `watchlist` 인덱스도 필요 없음 | 같은 이유 | — |
| `fills` 조회는 `filled_at desc` + `dry_run` 필터 | `filled_at desc` 인덱스는 이미 있음. 추가 인덱스 무의미(데이터량 소량) | — |
| `daily_risk` (`trade_date desc, dry_run`) 인덱스 | 오늘 1건 조회지만 다른 날 조회 유즈케이스 대비 | **선택 — 안 넣는다** (YAGNI) |
| Supabase Realtime publication에 테이블 추가 | Realtime 구독은 기본 `supabase_realtime` publication에 있어야 한다 | **필수 — `daemon_heartbeat`·`orders`·`fills` 3종만.** `positions`·`watchlist`는 **제외**(아래) |

**결론: `0002_web_viewer.sql`은 Realtime publication 추가만 담는다.** (구현 확정본은 `supabase/migrations/0002_web_viewer.sql` — 조건부 `add table` + 자기 검증.)

**`positions`·`watchlist`를 뺀 이유 (S1 리뷰 차단 2, 2026-08-11).** Supabase Realtime의 `postgres_changes`는 **DELETE 이벤트에 RLS를 적용하지 않는다**(문서화된 제약 — old record를 정책으로 거를 수 없다). 데몬은 청산·후보 탈락 시 이 두 테이블의 행을 실제로 지운다(`engine/mirror/index.mjs`의 `remove()`). 등록하면 anon 키 + 프로젝트 URL만 가진 제3자가 로그인 없이 "언제 어느 종목이 빠졌는가"를 실시간으로 받는다 — §4.2가 QR 배포의 안전 근거로 삼은 "로그인 없이는 아무것도 못 읽는다"가 깨진다. **fail-closed로 뺀다.** 백업 폴링이 이미 §3.4에 있으므로 조회 기능 자체는 그대로 성립하고, 잃는 것은 이 두 테이블의 실시간성뿐이다.
> 소프트 삭제(`deleted_at` UPDATE)로 바꾸면 실시간성을 되찾을 수 있으나 매매 인접 코드와 스키마를 함께 건드려야 한다 — 이 단계의 범위가 아니다.

**`0003_realtime_no_delete_leak.sql`이 따라붙는 이유.** `engine/mirror/schema.mjs`는 `version > 현재값`인 파일만 적용한다. 초판 0002(5종 등록)를 이미 적용한 프로젝트는 v2라 0002를 다시 읽지 않으므로, 파일만 고치면 그 프로젝트에는 두 테이블이 영원히 남는다. 마이그레이션은 앞으로만 간다 — 그래서 **0002는 신규 설치가 애초에 등록하지 않도록 고치고, 이미 등록된 프로젝트는 0003이 조건부 `drop table`로 되돌린다.** 두 경로가 같은 상태로 수렴한다. **`VITE_APP_MIN_SCHEMA_VERSION`은 `3`이다**(§8.2 예시의 `2`를 갱신).

**멱등성:** `alter publication ... add table`은 이미 등록된 테이블에 SQLSTATE 42710으로 던지고, `drop table`은 등록돼 있지 않으면 던진다. 두 파일 모두 `pg_publication_tables`를 먼저 조회하는 조건부 형태로 감쌌다.

**`0004_realtime_status_rpc.sql` — 상태 조회 RPC (S1 재리뷰).** `pg_publication_tables`는 pg_catalog 뷰라 PostgREST로 직접 못 읽는다. 그래서 `supabase-selftest.mjs`가 "스키마 v2가 적용됐으니 3종이 등록됐을 것"이라고 **추정**했고, 그 추정이 틀린 상태에서 "3종 등록"이라고 단언했다(성공 위장). **추정을 조회로 바꾼다.** 또한 0003은 1회성이라 재발을 못 잡는다 — 사용자가 대시보드의 테이블별 Realtime 토글로 `positions`를 다시 켜면 v3는 이미 기록돼 있어 0003이 다시 돌지 않는다. 조회만이 그 상태를 본다.

| 항목 | 결정 |
|---|---|
| 함수 | `public.realtime_publication_status()` → `(table_name text, replica_identity text)` |
| 권한 | `revoke all from public/anon/authenticated` + `grant execute to service_role`. **anon에 열리면 "anon으로는 아무것도 못 읽는다"가 깨진다** — 0000의 `exec_sql`과 같은 형태 |
| `security` | **invoker(기본값).** `pg_publication_tables`·`pg_class`는 일반 롤도 읽는 카탈로그라 definer가 필요 없다 — definer는 권한 상승 경로를 새로 만드는 셈이다. `search_path`는 고정 |
| 부수효과 | 없음(`stable`, select만) |
| `replica_identity`를 함께 읽는 이유 | 남은 3종이 안전한 근거의 절반이 "DELETE 페이로드에 PK밖에 안 실린다"는 점이다. 대시보드에서 `old_record` 수신을 켜면 `replica identity full`이 걸리고 같은 유출이 되살아난다. 한 번의 왕복으로 함께 본다 |

> **`VITE_APP_MIN_SCHEMA_VERSION`은 `3`으로 둔다(v4로 올리지 않는다).** 이 값은 "웹 코드가 기대하는 최소 스키마"이고, v4는 selftest 전용 RPC라 웹이 쓰지 않는다. 4로 올리면 웹이 근거 없이 "데몬 업데이트 필요" 배너를 띄운다(§7).

> **웹 코드가 Realtime 실패 시 폴링으로 폴백하므로 이 마이그레이션이 실패해도 화면은 돈다.** **미러도 산다** — `ensureSchema`는 부트스트랩된 스키마가 있는 상태(version > 0)의 마이그레이션 실패를 `ok:true`로 접고 사유를 로그·`daemon_logs` 경보로 남긴다(S1 리뷰 차단 1). hosted 프로젝트에서 `supabase_realtime` publication 소유자가 `exec_sql` 소유자와 다르면 실제로 "must be owner of publication"이 난다 — 그때 편의 기능이 원격 감시의 본체(포지션·하트비트·경보로그 push)를 인질로 잡으면 안 된다.

---

## 11. 환경변수 추가

### 11.1 데스크톱 GUI (`.env`)

**`SUPABASE_ANON_KEY` 신규 필드.** 단계 1은 이 값을 셀프테스트에서만 (선택적으로) 썼다. 단계 2에서는 **QR 발급에 필수**다.

| 키 | 필수 | 소비처 |
|---|:---:|---|
| `SUPABASE_ANON_KEY` | **모바일 조회를 쓰려면 필수** | `gui/main/qrOnboarding.ts` (QR payload에 포함) |

- `settings.ts`에 필드 추가. `secret: false` — anon 키는 공개돼도 되는 값이라는 전제(§4.1)
- 다만 화면 표시는 등록됨/미등록만 (실수 방지)
- **검증:** service_role 키를 넣으면 거부한다. `settings.ts:184`의 `supabaseKeyRole()` 재사용 — role이 `service_role`이면 "anon 키가 필요합니다" 경고
- `.env.example`은 이미 `SUPABASE_ANON_KEY` 항목이 주석으로 있음(§11-5의 셀프테스트용) — 주석 해제하고 소비처 설명 갱신

### 11.2 웹 앱 (`frontend/.env.example` 신설)

**웹은 자기 시크릿을 갖지 않는다.** anon 키·URL은 온보딩 시 사용자가 주입한다. 웹 앱 자체의 `.env`는:

| 키 | 용도 |
|---|---|
| `VITE_APP_MIN_DAEMON_VERSION` | 버전 스큐 배너 판정용 (§7 헤더) |
| `VITE_APP_MIN_SCHEMA_VERSION` | 마찬가지 |

- Vercel Environment Variables에 등록. 웹 빌드 시 번들에 박힌다
- **시크릿 아님** — 공개돼도 안전한 정수 상수

---

## 12. 작업 분해 및 배정 (세션 단위)

**세션 = 스펙 하나를 구현·리뷰·커밋해 종결 가능한 크기.** CLAUDE.md 제1원칙의 개발 세션 예산을 지킨다.

**세션 배치 원칙:**
- **파괴적(백업+삭제) 세션과 건설적(신규 작성) 세션을 분리한다.** 되돌리기 지점을 만든다.
- **트리아지 순서로 `frontend/` 안에서만 격리된 세션이 먼저 나오게** 잡는다 — `gui/`·`supabase/`가 뒤로.
- **재작성 방식으로 인해 designer 담당이 늘어난다** — 이전 스펙에서는 "재사용 여부 판단"이 있었지만, 이제는 컴포넌트·CSS·라우팅을 처음부터 설계한다.

| # | 세션 | 담당 | 산출물 | 검증 |
|---|---|---|---|---|
| **S1** | Supabase Realtime publication + `SUPABASE_ANON_KEY` 필드 | trading-engineer | `supabase/migrations/0002_web_viewer.sql`(+리뷰 후 `0003_realtime_no_delete_leak.sql`) · `gui/main/settings.ts`에 필드 추가 · **`gui/renderer/.../SettingsView.tsx`에 입력칸 추가**(§11.1의 "등록됨/미등록만 표시"는 화면 규약이다 — 입력칸이 없으면 사용자가 값을 넣을 방법 자체가 없다) · `.env.example` 갱신 | `scripts/supabase-selftest.mjs`에 publication 확인 추가. anon 키를 service_role 칸에 넣으면 거부 (`test-env-config.mjs`에 케이스 추가) |
| **S2a** | **GUI 자립화** — `gui/renderer`의 `frontend/src` 결합 제거 (2026-08-11 추가, 아래 "S2 분할" 참조) | trading-engineer | `gui/renderer/src/shared/`로 뷰 컴포넌트 10종·`useTheme`·`types/snapshot.ts`·`index.css`·`App.module.css` 이관 · `@shared` alias와 `publicDir`(→`frontend/public`) 제거 · 죽어 있던 `useQuote`·`CandleChart` 경로 제거(후보 P로 등록) | `npm --prefix gui run build:renderer`·`build:main` 통과. **`frontend/` diff 0** (이 세션은 `gui/`만 건드린다). 회귀 3종 통과 |
| **S2b** | `frontend/` 전면 폐기 + 값 백업 (§6.3) | trading-engineer | (1) `docs/legacy-frontend-assets/` 신설: `3themes.css.txt`(라이트·다크·엑셀 세 블록 원문 + `color-scheme`·body·scrollbar 부수 규칙 포함) · `disclaimer-text.txt`(문구 한 줄) · `README.txt`(삭제 조건). (2) `frontend/src/` 전체 삭제 · `frontend/api/` 삭제 · `frontend/public/state/snapshot.json` 삭제 · `vercel.json`의 `functions` 블록 삭제 · `package.json`에서 `lightweight-charts`·`@vercel/node` 제거 · `index.html`에서 폐기 대상 참조 정리(FOUC 스크립트는 S3까지 임시 유지) | 백업 파일이 존재하고 원문과 diff 0. `frontend/src/` 비어 있음. `frontend/`에 KIS 관련 grep 결과 0. **빌드는 이 시점에 실패하는 것이 정상** — S3가 채운다 |
| **S3** | `src/` 뼈대 + 이관 값 반영 + Supabase 클라이언트 + 온보딩 | dashboard-designer + trading-engineer | `frontend/package.json`에 `@supabase/supabase-js` 추가. **designer:** `src/main.tsx`·`App.tsx` 골격 · 신규 `src/index.css`(백업 `3themes.css.txt`의 3테마 팔레트 값을 그대로 이관, 전역 리셋·body·스크롤바 등 새로 작성) · `hooks/useTheme.ts` · `index.html`의 FOUC 인라인 스크립트를 새 localStorage 키에 맞춰 갱신 · `lib/constants.ts`(`DISCLAIMER_TEXT`는 백업 `disclaimer-text.txt` 원문 그대로) · `components/Disclaimer.tsx`·`ThemeToggle.tsx`. **engineer:** `lib/{supabase,config,freshness,types}.ts` · `hooks/useSession.ts` · `routes/Onboarding.tsx` + `/callback` 처리 · `App.tsx`의 세션 게이트 배선. **완료 시 백업 삭제 가능** (README 절차 따라) | `npx tsc --noEmit` 통과. 로컬 `npm --prefix frontend run dev` — 3테마 전환 시 라이트/다크/엑셀 색이 원본과 시각적으로 동일한지 확인(스크린샷 대조). Supabase URL·anon 입력 → 매직링크 발송 → 세션 확립 수동 확인 |
| **S4** | 메인 화면 뼈대: 헤더(모드·하트비트 안 A) + 국면 + 일일리스크 | dashboard-designer | `routes/Main.tsx` · `hooks/useHeartbeat`·`useRegime`·`useDailyRisk` · `lib/freshness.ts` (§9 안 A 규칙 반영) · `dry_run` 토글 + 배너 · `Disclaimer` 배치 | 로컬 웹에서 자기 Supabase에 붙어 데이터가 표시되는지 확인. 하트비트 60초 임계 경계 수동 테스트 (데몬 정지 → 배너 확인) |
| **S5** | 포지션·관심종목 리스트 + Realtime 폴백 | dashboard-designer | `hooks/usePositions`·`useWatchlist` · `components/PositionCard`·`PositionList`·`WatchlistPanel` | 데몬을 `--dry-run --once` 돌리고 웹에서 반영 확인. Realtime OFF 강제 테스트로 폴링 폴백 검증 |
| **S6** | 종목 상세 오버레이 + 손절선 시각화 | dashboard-designer | `routes/PositionDetail.tsx` (오버레이 vs 라우트 선택은 designer). 손절선·익절선·평단·현재가 표시 | 상세 진입 → 손절·익절·평단·현재가 표시 확인 |
| **S7** | 로그 화면 + 3테마 회귀 | dashboard-designer | `routes/Logs.tsx` · `hooks/useDaemonLogs` · 3테마 전환 시 새 컴포넌트가 전부 정상 작동하는지 회귀 | `daemon_logs`에 테스트 레코드 넣고 표시 확인. 3테마 전환 확인 |
| **S8a** | QR 발급 UI + Supabase 설정 체크리스트 — **완료**(`a27d6ae`) | dashboard-designer + trading-engineer | `gui/main/qrOnboarding.ts`(**순수 모듈** — electron 미import라 회귀 테스트가 직접 부른다) · `gui/renderer/src/components/MobileQrDialog.tsx` · 상태 배지 줄의 "모바일 QR" 버튼 · `settings.ts`에 `WEB_APP_URL` 필드와 `qr:payload` 핸들러 · 모달 안 체크리스트 3건 + Redirect URL 복사 버튼 · `DEFAULT_WEB_APP_URL`(§4.2.1) | `test-env-config.mjs`에 QR 케이스 20건 추가(59 → 79건). GUI에서 3테마 모달·복사·Esc·창 크기 연동 육안 확인 완료. **모바일 카메라 스캔 실측은 S10 재배포 후** — 지금 배포된 웹은 S7 이전 코드다 |
| **S8b** | 용어 가이드 (백로그 후보 Q) — **완료** | dashboard-designer | `shared/glossary.json`(리포 루트 · 19항목 · 5그룹) · `gui/renderer/src/components/GlossaryDialog.tsx`(+`.module.css`) · 상태 배지 줄의 "📖 용어" 버튼 · `scripts/test-glossary.mjs`(14건) · **§8.2.1 미해결 1건(매직링크 실패 안내)도 함께 닫음** | 회귀 14건 + `build:renderer`·`build:main`·`tsc --noEmit` 통과. 기존 회귀 3종 무영향(114·79·117). **육안 확인은 사용자** || **S9** | `webPush.ts` 폐기 (안 (b) 확정) — **2026-08-11 S2b 직후로 당겨 실행**(아래 "S9 앞당김" 참조) | trading-engineer | `gui/main/webPush.ts` 삭제 · **공용 유틸을 `childProc.ts`·`schedule.ts`로 추출**(스펙 누락분 — 아래 참조) · `preload.ts`에서 `web:push`·`web:pushStatus` 채널 제거 · `DaemonControl.tsx`의 "웹 갱신" 버튼·상태 표시 제거 · `index.ts`의 `registerWebPush` 호출 제거 · `test-gate` 관련 항목 정리 · **루트 `.gitignore`의 `!frontend/public/state/` 예외 제거** | `npx tsc --noEmit` 통과. `gui/`에 `webPush`·`snapshot.json` grep 결과가 0. GUI 기동 확인 |
| **S10** | Vercel 재배포 + Redirect URL 문서화 — **완료**(`0dafd0b` 푸시로 자동 배포) | git-release-manager | 배포 확인(번들 문구 대조) · 환경변수는 **등록하지 않음**(기본값이 스펙 값과 같다 — §8.2.1) · 롤백 절차(Promote to Production) 문서화 | **모바일 실기기 실측 통과** — QR 스캔 → 연결 정보 주입 → 매직링크 로그인 → 메인·드라이런 토글·로그 화면. 상세는 §8.2.1 || **REV** | 각 세션 종료 시 code-reviewer 리뷰 | code-reviewer | 리뷰 코멘트. **차단 항목이 있으면 해당 세션으로 돌아간다** | — |

**총 10세션(S2·S8 분할로 실질 12) + 리뷰. S9는 안 (b) 확정으로 스펙에 포함. → 2026-08-13 전부 완료.**

### S2 분할 — S2a·S2b (2026-08-11, 사용자 결정)

**이 스펙의 §12·§13.1이 사실관계를 하나 놓쳤다.** S2 구현 중 리뷰가 잡았다.

- **놓친 것:** `gui/renderer/`가 `frontend/src/`에 **빌드 타임으로 하드 결합**돼 있었다 — `gui/renderer/vite.config.ts`의 `@shared` alias(→`frontend/src`)와 `publicDir`(→`frontend/public`), `gui/renderer/tsconfig.json`의 `paths`. `App.tsx`가 뷰 컴포넌트 9종 + `useTheme`을, `main.tsx`가 `index.css`(3테마 토큰 전체)를, 훅·타입 3곳이 `types/snapshot`을 가져다 썼다.
- **왜 차단이었나:** S2가 `frontend/src/`를 지우면 `build:renderer`가 `TS2307` 12건으로 실패한다. GUI는 CLAUDE.md "인간 관문"상 **데몬을 기동하는 유일한 경로**이고, S1이 추가한 `SUPABASE_ANON_KEY` 입력칸도 렌더러를 빌드하지 못하면 사용자에게 도달하지 않는다. 로컬에 남은 구버전 `gui/renderer/dist/`(gitignore 대상)가 이 결함을 가리고 있었다 — 신규 클론에서는 빌드 자체가 불가능했다.
- **왜 §13.1이 이걸 못 봤나:** "매매 무영향"을 `engine/` diff로만 정의했다. `gui/`는 매매 코드가 아니지만 **매매를 시작하는 경로**다.
- **결정(사용자):** **건설적 세션을 먼저.** S2a(GUI 자립화, `frontend/` diff 0) → S2b(`frontend/` 폐기). §12 배치 원칙 "파괴적 세션과 건설적 세션을 분리한다 · 되돌리기 지점을 만든다"와 일치하며, **어느 커밋에서도 GUI 빌드가 깨지지 않는다.**
- **파생 결정(사용자):** GUI의 시세·차트(`useQuote`·`CandleChart`)는 **S2a에서 제거**한다. `file://`로 뜨는 렌더러가 `/api/quote` 상대경로를 부르던 구조라 **이미 항상 실패하고 있었다** — 기능 손실 0. 메인 프로세스 IPC로 되살리는 정공법은 [`WORK-NEXT-backlog.md`](../WORK-NEXT-backlog.md) **후보 P**로 등록했다.

### S9 앞당김 — S2b 직후 실행 (2026-08-11, 사용자 결정)

**S2b 커밋 직후 사용자가 `settle-day.mjs`를 돌리자 `snapshot.json`이 되살아났고, 그때 실제 위험이 드러났다.**

- **발견:** `gui/main/webPush.ts`의 자동 트리거가 **조건 없이 무장돼 있었다** — `index.ts`가 `registerWebPush`를 항상 호출하고, enable 플래그가 없다. Electron GUI가 떠 있으면 거래일 **08:50·15:45 KST**에 `settle-day` 실행 → `git add snapshot.json` → commit → **`origin`으로 push**. 발견 시각이 15:29 KST로 **16분 전**이었다.
- **왜 위험인가:** 방금 S2b가 지운 파일을 자동으로 되살려 커밋·푸시한다 — 사용자가 관여하지 않은 채 커밋이 부분 되돌려진다. 게다가 **읽는 사람이 없는 데이터다**(웹이 스냅샷을 안 읽는다).
- **결정(사용자):** S9를 지금 당긴다. 스펙 §12가 이미 "S9는 `gui/` 격리 · S4~S7 어디에도 안 걸림"으로 명시했고 S10이 S9 완료를 전제하므로 순서상 문제가 없다.

**스펙 §12의 S9 서술이 놓친 것 — `webPush.ts`는 통째로 지울 수 없었다.** 이 파일이 공용 유틸을 export하고 있었다:

| export | 소비자 |
|---|---|
| `loadMaskTargets` | `index.ts` · `settings.ts` |
| `scrub` · `tail` · `run` | `premarket.ts` |
| `dueTrigger` · `loadCalendar` · `CalendarApi` | `premarket.ts` · `test-gate.mjs` |

그대로 지웠으면 장전 브리핑과 **KIS 앱키 마스킹**이 함께 죽는다. 두 모듈로 추출했다 — `gui/main/childProc.ts`(마스킹·자식 실행), `gui/main/schedule.ts`(트리거 판정·달력). **백로그 후보 O-4가 지적한 중복이 소유자 폐기와 함께 자연히 해소됐다.**

`.gitignore`의 `!frontend/public/state/` 예외도 함께 제거했다 — 그 예외의 유일한 목적이 webPush의 커밋이었다. `settle-day.mjs`는 파일을 계속 쓰고 GUI가 계속 읽지만, 이제 git에 들어가지 않는다.

**S2b가 남긴 인계 사항 (단계 2.5가 처리) — S9로 절반 닫혔다.** §6.3 표는 `snapshot.json`의 "producer(S9)·소비자(S2) 모두 폐기"라 적었으나 부정확했다. S9가 지운 것은 **git push 트리거**(`webPush.ts`)와 **gitignore 예외**뿐이다. 남은 것:

| 남은 것 | 위치 | 지금 상태 |
|---|---|---|
| 스냅샷 **쓰기** | `scripts/settle-day.mjs` | 살아 있다 — 로컬 GUI가 이 데이터를 본다 |
| 스냅샷 **읽기** | `gui/main/daemonControl.ts:530` | 살아 있다 — GUI 스냅샷 뷰의 유일한 소스 |

**둘 다 정상 동작 중이고 git에는 들어가지 않는다.** 단계 2.5에서 데이터 루트로 옮길지(`state/` 아래) 판단한다 — 지금 위치(`frontend/public/`)는 웹이 이 파일을 정적 자산으로 서빙하던 시절의 잔재다.

**세션 크기 재확인 (planner 자체 검토, 재작성 결정 반영):**
- **S2a**는 `gui/` 안에서만 도는 건설적 세션이다. 끝난 시점에 GUI가 `frontend/` 없이 빌드된다 — 그래야 S2b가 안전하다.
- **S2b**는 백업 + 삭제만 하는 파괴적 세션이라 잘게 유지된다. **`frontend/` 빌드 실패 상태 허용**(임시 stub 없음) — S3가 곧바로 채운다. 단 **GUI 빌드는 깨지지 않는다**(S2a 덕분).
- **S3**은 재작성 방식에서 가장 큰 세션이다: 신규 `index.css`(3테마 값 이관·부수 규칙 새로) + `useTheme` + `Disclaimer`/`ThemeToggle` + Supabase 클라이언트 + 온보딩 라우트. **designer + engineer 병렬 작업**으로 자른다:
  - designer: `index.css` 이관 · `useTheme` · `App.tsx` 골격 · `Disclaimer`·`ThemeToggle`·`main.tsx`
  - engineer: `lib/*.ts` · `useSession` · Onboarding/callback · 세션 게이트 배선
  - 두 사람이 동일 파일을 건드리는 지점은 `App.tsx`뿐 — designer가 뼈대를 먼저 두면 engineer가 게이트를 삽입
- **S4~S7**은 각 세션이 화면 한 조각 + 훅 몇 개로 예산 안.
- **S8·S9는 `gui/` 안에서 격리** — `frontend/`와 독립적으로 진행 가능.
- **S8은 2026-08-12에 두 건이 붙어 커졌다** — Supabase 설정 체크리스트(§4.1)와 용어 가이드(백로그 후보 Q). 세 산출물이 전부 "GUI가 사용자에게 설명하는 화면"이라 함께 설계하는 값이 있지만, 예산을 넘기면 **S8a(QR + 체크리스트) / S8b(용어 가이드)** 로 쪼갠다. 순서는 뒤집을 수 없다 — QR payload 실측이 S8a에서 끝나야 한다.
  - **선행 판정 1건 (planner):** 용어 사전을 어디에 두어 GUI와 웹이 함께 쓰는가. S2a에서 두 트리가 갈렸으므로 복사하면 곧 어긋난다. 웹에도 같은 필요가 있다(모바일에서 보는 사람이 오히려 맥락이 적다) — 사전 데이터는 S8에서 만들고 **웹 표시는 후속 세션**으로 둔다. → **아래에서 확정.**

### S8b 배치 판정 — 리포 루트 `shared/glossary.json` (2026-08-13 확정)

**후보는 넷이었고, 셋이 먼저 탈락했다.**

| 후보 | 왜 탈락했나 |
|---|---|
| 두 트리에 각각 사본 | 후보 Q가 지목한 바로 그 실패다. 손절·국면 설명이 두 화면에서 조용히 갈린다 |
| `frontend/src`에 두고 GUI가 참조 | **S2a를 되돌린다.** `gui/renderer`가 `frontend/src`를 빌드 타임으로 다시 물면 그 트리를 지우거나 옮길 때 GUI 빌드가 또 깨진다 |
| `gui/renderer`에 두고 웹이 참조 | 방향만 반대일 뿐 같은 결합이고, **Vercel이 `frontend/`를 프로젝트 루트로 잡아** `gui/`가 빌드 컨테이너에 없을 수 있다 |
| **리포 루트 `shared/glossary.json`** | **채택.** 어느 트리도 상대를 소유하지 않는다 |

**채택 근거:**

- **순수 JSON이라 빌드 결합이 없다.** 각 vite가 자기 번들에 인라인할 뿐 alias·`paths`·`publicDir` 어느 것도 건드리지 않는다. 두 `tsconfig.json`이 이미 `resolveJsonModule: true`라 추가 설정도 없다.
- **사본이 없으므로 드리프트가 구조적으로 불가능하다.** 생성기·동기화 스크립트·검사기를 만들 필요가 사라진다(그 셋이 있어야 하는 설계는 이미 진 설계다).
- **회귀 테스트가 빌드 없이 돈다.** `scripts/test-glossary.mjs`가 Node로 파일을 직접 읽는다 — `test-env-config`처럼 `gui/dist/`를 선행 빌드할 필요가 없다.
- **`gui/renderer`에는 dev 서버가 없다**(`build:renderer`가 `vite build`뿐이라 `server.fs.allow` 문제가 성립하지 않는다). 번들에 인라인되므로 electron-builder의 `extraResources`에도 걸리지 않는다.

**★ 웹 표시 세션이 먼저 확인할 것 1건.** Vercel의 Root Directory가 `frontend`이므로, 빌드 컨테이너에 상위 디렉터리가 포함돼야 `../../shared/glossary.json`이 해석된다 — 프로젝트 설정의 **"Include source files outside of the Root Directory in the Build Step"** 를 켜는 것으로 끝난다(무료·비용 영향 없음). 꺼져 있으면 **빌드가 크게 실패하므로 조용히 잘못될 여지는 없다.** 이 확인 전에는 웹 코드에 사전 import를 넣지 않는다.

**데이터 규약 두 가지 (스펙이므로 지킨다):**

- **`aka`는 모든 항목에 있다**(비어 있어도 빈 배열). 선택 필드로 두면 TS의 JSON 모듈 추론이 유니온으로 갈라져 `t.aka` 접근이 컴파일되지 않고, 그러면 소비자마다 인터페이스를 손으로 선언하게 된다 — 그 순간 타입이 사본이 된다.
- **항목마다 `source`가 있고 화면에도 보인다.** 사전이 `SystemDesign`·`ARCHITECTURE`에 이은 세 번째 진실이 되지 않게 한다. 정의를 고칠 일이 생기면 출처 문서를 먼저 고친다.

**병렬화 여지:**
- S1은 S2~S7과 독립 (S1은 DB·GUI, 나머지는 웹)
- **S2a → S2b → S3 → (S4·S5·S6·S7 순차).** S2a와 S2b의 순서는 뒤집을 수 없다 — 반대로 하면 GUI 빌드가 깨진 커밋이 남는다
- S8은 S3이 웹 온보딩 URL·payload 형식을 확정한 뒤에만 실측 가능
- S9는 S4~S7 어디에도 걸리지 않음(GUI 격리)
- **S10은 마지막에.** 로컬에서 전부 검증한 뒤에만 재배포. **S2·S3·S9 모두 완료 후에만 실행** — GUI가 스냅샷을 계속 커밋하는 상태로 웹만 새로 배포되면 리포에 orphan 파일이 쌓인다

---

## 13. 리스크·검증

### 13.1 매매 무영향

- **`engine/` 코드에 한 줄도 붙지 않는다** (S1의 `SUPABASE_ANON_KEY` 검증은 `settings.ts`뿐, S9는 GUI IPC만 건드림)
- **데몬은 변경 없음** — 단계 1이 만든 미러가 이미 데이터를 push하고 있다
- **드라이런 회귀:** 기존 `scripts/test-supabase-mirror.mjs` 통과 확인. 단계 2가 이 테스트를 깨뜨릴 이유가 구조적으로 없음
- **모든 세션에서 `npm --prefix gui run build:renderer`·`build:main`이 통과해야 한다.**
  **2026-08-11 추가 — 이 기준이 없어서 S2가 GUI를 깨뜨릴 뻔했다.** 위 세 항목은 "매매 무영향"을 `engine/` diff로만 정의했는데, `gui/`는 매매 코드가 아니지만 **데몬을 기동하는 유일한 경로**다(CLAUDE.md 인간 관문). GUI가 빌드되지 않으면 매매를 시작할 수 없으므로 이것도 매매 영향이다.
  **주의: `gui/renderer/dist/`는 gitignore 대상이라 로컬에 구버전이 남는다** — `electron .`이 뜬다고 빌드가 되는 것이 아니다. 반드시 빌드 명령으로 확인한다.

### 13.2 실패 모드

| 실패 | 결과 | 복구 |
|---|---|---|
| Supabase URL 오타 | 웹 접속 즉시 조회 실패 → 온보딩으로 되돌리며 원인 표시 | 사용자가 URL 재입력 |
| anon 키 오타·만료 | 매직링크는 발송되나 조회가 401 | 온보딩에서 anon 재입력 |
| service_role 키를 anon 칸에 붙여넣음 | **저장 거부** (§4.4) — 브라우저 `localStorage`에 절대 들어가지 않음 | 사용자가 anon 키를 다시 복사 |
| 매직링크 Redirect URL 미등록 | 매직링크 클릭 시 Supabase가 에러 페이지 | 온보딩 안내대로 Supabase Dashboard에서 등록 |
| Realtime 구독 실패 | 폴링으로 자동 폴백 (§3.4) — UX만 저하 | 자동 복구 |
| 데몬 오프라인 | 하트비트 배너 (§9 안 A) | 사용자가 PC 상태 확인 |
| Supabase Free 대역폭 초과 | Supabase가 응답 제한 | Realtime 구독 축소, 폴링 주기 늘림 (§10) |
| **service_role 키가 브라우저로 새어나감** | **DB 전권 유출** — 이 스펙은 그 경로를 모두 차단 (§4.2, §4.4) | 해당 없음 (구조적 차단) |
| Vercel 재배포가 깨진 상태로 릴리스 | 사용자가 아무것도 못 봄 (S10 시점) | Vercel Dashboard에서 이전 배포로 롤백 (수 초) |
| **S2 이후 S3 지연 시 웹 다운** | S2는 빌드 깨진 상태로 두는 세션 — S3가 시작 안 되면 프로덕션이 배포 불가 | S2·S3를 한 사람이 연달아 실행하거나, 급하면 S2 이전 커밋으로 revert. Vercel은 자동 재빌드 대상이 아니므로 (S10 전까지 재배포 안 함) 프로덕션 즉시 영향은 없음 |
| **이관 값 유실** | 백업 파일 없이 S2 실행하면 3테마 색·면책 문구 소실 → 원본 히스토리에서 복구 부담 | S2 체크리스트에 백업 완료 검증 필수. 백업이 없으면 삭제 진행 금지 |

### 13.3 QR 유출 시나리오

**시나리오 A: 어깨너머로 QR을 봄.**
- 결과: 공격자가 Supabase URL + anon 키 확보 → 웹 앱 열어 온보딩 통과 가능
- 방어: **매직링크 이메일 필요** → 공격자가 사용자 이메일 계정을 갖지 않는 한 세션 확립 불가
- ★ **이 방어는 신규 가입이 꺼져 있을 때만 성립한다**(2026-08-12, S3 리뷰 차단). 켜져 있으면 공격자는 사용자 이메일을 뚫을 필요가 없다 — **자기 이메일로 가입해** 정당한 authenticated 세션을 받고, RLS 정책이 `authenticated`면 전부 허용하므로 그대로 열린다. 웹의 `shouldCreateUser: false`와 프로젝트 설정의 Sign Ups 비활성화가 이 구멍을 닫는다(§4.2)
- 잔여 위험: 사용자와 같은 이메일 계정을 이미 뚫은 공격자에게는 방어 없음 → **그 경우 KIS 앱키·카톡도 이미 위험** (이 시스템의 상위 가정 벗어남)

**시나리오 B: QR을 스크린샷으로 촬영해 유출.**
- 시나리오 A와 동일 — 이메일 소유 여부가 최종 방어선
- 방어: 스크린샷 경고 문구, fragment 즉시 제거

**시나리오 C: 모바일 브라우저 히스토리에 fragment가 남음.**
- 방어: `history.replaceState`로 즉시 제거 (§4.1)

**QR을 재발급하는 경로가 필요한가?** 아니다 — anon 키는 재발급 시 이 시스템 모든 사용자(=본인 1명)가 다시 온보딩해야 한다. Supabase Dashboard에서 anon 키 회전 후 GUI에 새 키 입력 → 새 QR 발급으로 처리 가능. 별도 UI 불필요.

---

## 14. §7 참조 반영 사항

읽은 절: §7.1.5(화면 흐름) · §7.2(모바일 웹) · §7.1(로컬 설정 UI).

- **§7.1.5의 "모바일 조회" 배지가 이 단계에서 소비자를 갖는다** — `SUPABASE_URL`·`SUPABASE_SERVICE_ROLE_KEY`·`SUPABASE_ANON_KEY` 세 값이 모두 있을 때 활성. 없으면 QR 버튼 비활성 + "모바일에서 볼 수 없습니다"
- **§7.2의 "실시간 지수 차트"는 §11-5 미결이라 이 단계에 포함하지 않는다** — 코스피·코스닥은 데몬이 밀어올릴 수 있으나 `market_index` 테이블 자체가 단계 1에서 만들어지지 않았다(WORK-2026-08-10 §1.6 표). 지수는 단계 2 이후 별도 검토
- **§7.2의 "종목 발굴"과 "매수 체결 시 카톡 알림"은 이 단계 아님** — 발굴은 단계 4, 카톡은 데몬 몫
- **§7.1의 로컬 설정 UI에 QR 버튼이 새로 붙는다** — 위치는 §7.1.5의 "모바일 조회" 배지 옆

---

## 15. 비용 (제0원칙)

**유료 인프라 추가 없음. 승인 필요 없음.**

- **Vercel Hobby** — 정적 SPA 하나. 대역폭·빌드 시간 무료 한도 안. **`functions` 폐지로 서버리스 실행 크레딧 소모도 사라짐** (§6.3)
- **Supabase Free** — 각자 자기 프로젝트. 단계 1이 이미 무료 한도로 운용 중임을 실측 확인 (WORK-2026-08-10 §5)
- **Supabase Auth 매직링크** — Free 티어의 SMTP로 하루 수 건 발송 예상 (한도 안)
- **Realtime 구독** — Free 티어의 동시 연결 한도(200개 정도, 변동) 안. 사용자 1명이 여러 탭·기기를 열어도 여유
- **CDN·이미지 최적화 등 유료 기능 사용 없음**

**모니터링:** Supabase Dashboard의 사용량 지표를 사용자가 직접 확인 가능. 초과 시 Supabase가 과금 대신 제한한다(Free 티어 기본).

---

## 16. 검증 방법 (세션 10 완료 후)

**End-to-end 시나리오:**

0. **사용자 Supabase 프로젝트에서 Auth 준비** — Redirect URLs에 앱 루트 등록 · Users에 본인 이메일 추가 · **Sign Ups 비활성화**(§4.2)
1. 데스크톱 GUI에서 `SUPABASE_URL`·`SUPABASE_SERVICE_ROLE_KEY`·`SUPABASE_ANON_KEY` 등록
2. 데몬 기동 → 미러 활성화 확인 (`daemon_heartbeat` 갱신)
3. GUI 메인 화면에서 "QR 표시" 클릭 → 모달에 QR
4. 모바일 카메라로 QR 스캔 → 웹 앱 URL이 열림 → `localStorage`에 자동 저장
5. 이메일 입력 → 매직링크 발송 → 이메일 클릭 → 세션 확립
6. 메인 화면 로드 → 헤더에 `paper`·`정상 · Ns 전`·모드 배지
7. 국면·일일리스크·포지션·관심종목·최근 체결 표시
8. 데몬을 `--dry-run` 재기동 → 웹 헤더의 `dry_run` 상태 반영 → 토글로 드라이런 뷰 확인
9. 데몬 중지 → **60초** 경과 후 하트비트 배너 표시 (§9)
10. 세션 로그아웃 → 온보딩(이메일 단계)으로 되돌아감

**회귀 테스트:**
- `scripts/test-supabase-mirror.mjs` (단계 1 회귀 — 통과 유지 필수)
- `scripts/test-env-config.mjs`에 `SUPABASE_ANON_KEY` 검증 케이스 추가
- 새 `frontend/scripts/test-qr-payload.mjs` — QR payload 생성·파싱 왕복 오프라인 테스트
- **3테마 시각 회귀:** S3 완료 시점에 새 3테마 화면의 스크린샷을 폐기 전 원본 히스토리 스크린샷과 대조. 색 hex는 이관 값과 완전 일치해야 함

---

## 17. 다음 단계에 남기는 것

### 17.1 `webPush.ts` 처리 — **안 (b) 확정 (2026-08-11)**

**결정:** 안 (b) — `webPush.ts` 호출·파일 삭제까지 이번 단계 S9로 앞당김. 소비자 없는 stale 스냅샷 자동 커밋 리스크를 이번 단계에서 제거.

이번 단계 S9에서:
- `gui/main/webPush.ts` 파일 삭제
- `preload.ts`에서 `web:push`·`web:pushStatus` IPC 채널 제거
- `DaemonControl.tsx`의 "웹 갱신" 버튼·상태 표시 제거
- `index.ts`의 `registerWebPush` 호출 및 자동 트리거 `setInterval` 제거
- `test-gate`에서 `TRIGGER_TIMES`·`dueTrigger`·`pushSnapshot` 관련 항목 정리

단계 2.5에서는 **`.git` 검증 제거 + 설치본 전환**만 남는다. `webPush.ts` 관련 정리는 이번 단계에서 완결.

### 17.1a 웹 용어 가이드 (S8b가 남긴 것)

사전은 두 트리가 함께 읽도록 **리포 루트 `shared/glossary.json`** 에 있고, S8b는 GUI 쪽만 붙였다. 웹에도 같은 필요가 있다 — 모바일에서 보는 사람이 오히려 맥락이 적다.

- **먼저 확인:** Vercel 프로젝트의 "Include source files outside of the Root Directory in the Build Step". Root Directory가 `frontend`라 이게 꺼져 있으면 `../shared/`가 빌드 컨테이너에 없다(§12 "S8b 배치 판정"). 켜는 것으로 끝나고 비용은 없다. **꺼져 있으면 빌드가 실패하므로 조용히 잘못되지는 않는다.**
- 화면은 GUI와 같은 데이터를 쓰되 배치는 웹 규약을 따른다 — **URL 라우팅을 쓰지 않으므로**(§6) 상태로 가르고, 새 화면이면 `StatusBar`·`SafetyBanners`를 반드시 단다(§7).
- 항목마다 `short`(한 줄 정의)가 이미 있으므로, 용어 옆 물음표 → 팝오버(백로그 후보 Q의 선택지 b)를 붙일 때 데이터를 다시 만들지 않는다.

### 17.2 단계 2.5

- `.git` 검증 제거 + 설치본 전환(`supabase/` `extraResources`) + `rollover-lines` GUI 배선 + PID 잠금 재검토

### 17.3 단계 3

- `daemon_commands` 테이블·STOP 명령·RLS INSERT 정책·웹 STOP 버튼

### 17.4 단계 5

- `pg_cron`+`pg_net`으로 하트비트 단절 시 카톡 능동 경보

### 17.5 §11-5

- 나스닥 지수 확보 방법. 국내 지수만이라도 데몬 push + `market_index` 테이블 신설 검토 시 별도 스펙. 확정 후 라이브 차트 재개 여부 함께 판단

---

## 18. 확정 결정 (재추론 금지)

| 결정 | 근거 |
|---|---|
| **§9 하트비트 판정 안 A — 60초 단일 임계, 배지 + 배너** | 사용자 결정 2026-08-11 |
| **웹 프로젝트는 `frontend/` 리라이트 (`web/` 신설 안 함)** | 사용자 결정 2026-08-11 |
| **`frontend/src/` 전면 재작성. 이관 대상은 값 2건뿐 (면책 문구·3테마 CSS 변수 값)** | 사용자 결정 2026-08-11 — designer 이중 규칙 인지 비용 회피 |
| **§17.1 안 (b) 확정 — `webPush.ts` 폐기를 S9로 앞당김** | 사용자 결정 2026-08-11 |
| **`frontend/api/quote.ts`·`useQuote`·`CandleChart`·`lightweight-charts`·`snapshot.json` 소비자 폐기** | 재설계 원칙("KIS 앱키 로컬 국한") 위배 + 소비자 사라진 훅 · SystemDesign §4 |
| 조회 전용 (STOP 없음) | 단계 3으로 이연 — 릴리스 단위 검증 |
| Vercel + Supabase Free 안에서 끝 | 제0원칙 |
| QR payload는 fragment(`#`)로 담고 저장 직후 제거 | 서버 로그·referer 유출 차단 |
| service_role 키는 브라우저에 절대 안 감 | §4.2 |
| **anon 키는 Vercel 환경변수에 박지 않고 온보딩 시 주입** | 사용자마다 다른 Supabase 프로젝트 — §4.2 |
| anon 키의 저장·검증은 service_role 판별 재사용 | `settings.ts:184` 유틸 |
| 하트비트 판정 위치는 브라우저 | 서버 자원 최소화 |
| `dry_run` 기본은 false, 토글로 노출 | §5.4 결정과 정합 |
| **이관 값 백업 파일 필수 (S2 사전 작업)** | 값 유실 방지 — §6.3 · §13.2 |
| **이관 대상 문구:** `"본 정보는 자동매매 시스템의 스냅샷으로 투자 자문이 아닙니다."` | `scripts/settle-day.mjs:260`의 스냅샷 생성값을 웹 상수로 옮김. designer가 임의 변경 금지 |
| **이관 대상 3테마 팔레트:** 라이트·다크·엑셀 세 블록 CSS 변수 값 전체 + `color-scheme`·body·scrollbar 부수 규칙 | `frontend/src/index.css`의 `:root`·`[data-theme='dark']`·`[data-theme='excel']` 블록. 엑셀 테마는 사용자 자산 |
| 나스닥 지수·라이브 차트는 이 단계 제외 | §11-5 |
| `0002_web_viewer.sql`은 Realtime publication만 | 조회 인덱스는 소량 데이터라 불필요 |
| Vercel 프로젝트는 그대로 유지, 코드만 재배포 | 사용자 결정의 파생 — 도메인 연속성 |

## 19. 확인 필요 (구현 세션에서 실측)

### 19.0 S1 실측 완료 (2026-08-11, 사용자 실계정) — **재검증 불필요**

| 관측 | 결과 |
|---|---|
| 마이그레이션 자동 적용 | **v1 → v2 → v3 → v4 전부 성공.** `must be owner of publication`은 **발생하지 않았다** — 가설이었고, 실계정에서는 재현되지 않는다 |
| `0004` RPC의 `security invoker` | **카탈로그가 읽힌다.** `[4]`가 `daemon_heartbeat(default) · fills(default) · orders(default)` 반환 → **`security definer` 전환 불필요** |
| RPC 권한 회수 | **확인.** anon 호출 시 `401 {"code":"42501","message":"permission denied for function realtime_publication_status"}` |
| publication 상태 | `positions`·`watchlist` **미등록 확인** · replica identity 전부 `default` · RLS 정상 |

> **이 4건을 다시 검증하지 않는다.** 부분 실패 경로(`ensureSchema`가 `ok:true`로 접는 길)는 여전히 코드로 살아 있지만, 그 트리거였던 소유자 가설은 이 프로젝트에서 관측되지 않았다.

- ~~`alter publication supabase_realtime add table ...`의 멱등 형태~~ **해결(S1) + 실측 완료** — `pg_publication_tables` 조건부 add/drop
- Supabase Auth 매직링크의 무료 티어 발송 한도 (예상: 하루 수십~수백 건)
- Vercel Preview 배포 URL 패턴(와일드카드 vs 명시적 등록 필요) — Supabase Redirect URL 화이트리스트에 정확히 어떻게 넣는지
- Supabase JS 클라이언트가 `localStorage` 세션을 저장하는 정확한 키 이름 (온보딩 화면에서 세션 리셋 시 사용)
- **S9 실행 시** `test-gate`가 `TRIGGER_TIMES`·`dueTrigger`·`pushSnapshot`을 잠그는 정확한 지점 (함께 삭제·수정 필요)
- **S3 실행 시** 새 3테마 화면과 폐기 전 원본 화면의 색 hex 대조 절차 — 스크린샷 도구·비교 대상 화면 선정

---

## 20. CLAUDE.md 갱신 조각 (사용자가 그대로 반영 예정)

**갱신 위치:** 최상단 "다음 작업" 블록 내부.

**"다음 작업" 첫 줄 다음에 삽입할 블록:**

```
> **후속 스펙 확정 (2026-08-11): [`WORK-2026-08-11-mobile-web-viewer.md`](docs/WORK-2026-08-11-mobile-web-viewer.md) — 단계 2.**
> - 하트비트 판정 안 A (60초 단일 임계, 배지 + 배너)
> - 웹 위치: `web/` 신설 안 함. `frontend/`를 개편하되 **`src/`는 전면 재작성** — 이관 대상은 값 2건(면책 문구 · 3테마 CSS 변수 값)뿐
> - `frontend/api/quote.ts`(KIS 서버리스 프록시) 폐기 — 재설계 원칙("KIS 앱키 로컬 국한") 위배
> - `webPush.ts` 폐기를 단계 2 S9로 앞당김 (안 (b) 확정) — 소비자 없는 stale 스냅샷 자동 커밋 리스크 제거
> - 총 10세션 (§12). S2에서 이관 값 백업 후 `frontend/src/` 전체 삭제, S3부터 새로 채운다
```

**"이행 단계" 문단 갱신 (재설계 요지 아래 블록 대체):**

```
> **이행 단계 (SystemDesign §12):**
> ~~`0` 데이터 루트 통일(`STOCK_ROOT`)~~ **완료** → ~~`0.5` `.env` 편집 UI~~ **완료**
> → **`1` Supabase 미러 완료 → `2` 모바일 웹 조회 (스펙 확정, WORK-2026-08-11)**
> → `2.5` `.git` 검증 제거 + 설치본 전환 (`webPush.ts` 관련은 단계 2 S9에서 이미 정리됨)
> → `3` 명령 큐·STOP → `4` 전략 테이블화 → `5` 장애 방어.
> **각 단계 끝에서 시스템이 정합적이다. 순서를 지킨다** — 특히 2.5는 단계 2 이후여야 웹 데이터가 끊기지 않는다.
```

---

## 면책

본 시스템은 투자 자문을 제공하지 않는다. 모의투자 성과는 실거래를 보장하지 않는다.
