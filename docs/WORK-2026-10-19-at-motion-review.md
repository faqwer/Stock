# 검토: 후보 `AT` — 프론트 화면 애니메이션 (`prefers-reduced-motion` 기반 + 변화 하이라이트)

- **상태:** 📝 **검토 · 사용자 판정 대기** (2026-10-19). 구현 0줄 — 이 문서는 판정 재료다.
- **출처:** 백로그 `## 후보 AT`(2026-09-23 등록, "고려") · 2026-10-19 사용자 검토 지시
- **크기:** S (AT-1 XS + AT-2 XS~S)
- **토큰/KIS/비용 영향:** LLM +0 · KIS +0 · 비용 0 (순수 CSS + 렌더러 상태. 제0원칙 대상 아님)
- **전제(백로그에서 승계, 재논의 없음):** ⛔ 카운트업 금지 · ⛔ blink/1초 미만 반복 금지(WCAG 2.3.1) · ⛔ `StatusBar`·`SafetyBanners`·하트비트 배너 진입 애니메이션 금지 · ⛔ 애니메이션 라이브러리 금지 · 🚨 `prefers-reduced-motion` 을 먼저 세운다.

---

## §1. 현황 실측 (2026-10-19, `grep` 전수)

### 1.1 `transition` / `animation` / `@keyframes`

`@keyframes` **0건**, `animation` **0건** (두 트리 모두). `prefers-reduced-motion`·`prefers-` 미디어쿼리 **0건** (두 트리, `index.css` 포함) — 재확인 완료. `scroll-behavior: smooth`·`smooth` scroll 도 0건 (`TabShell` 의 `scrollTo(0,0)` 은 즉시 이동).

| 트리 | 파일:줄 | 걸린 대상 | 속성 · 지속 |
|---|---|---|---|
| 웹 | `frontend/src/index.css:285` | `body` (테마 전환) | background-color·color 0.2s ease |
| 웹 | `frontend/src/components/PortfolioBoard.module.css:129` | 종목 행(터치 타깃) hover | background 0.1s |
| 웹 | `frontend/src/components/panels.module.css:241` | `.itemClickable` hover | background 0.12s |
| 웹 | `frontend/src/components/BoardDetail.module.css:227` | `.periodBtn` | background·color 0.1s |
| 웹 | `frontend/src/components/DaemonStopControl.module.css:20` | STOP 버튼 | opacity 0.12s |
| GUI | `gui/renderer/src/shared/index.css:283` | `body` (테마 전환) | background-color·color 0.2s ease |
| GUI | `gui/renderer/src/shared/components/PortfolioBoard.module.css:129` | 종목 행 | background 0.1s |
| GUI | `gui/renderer/src/shared/components/BoardDetail.module.css:227` | `.periodBtn` | background·color 0.1s |
| GUI | `gui/renderer/src/shared/components/ThemeToggle.module.css:21` | 테마 토글 버튼 | background·color 0.15s |
| GUI | `gui/renderer/src/components/Settings.module.css:278` | 설정 배지 버튼 | background·color·border-color 0.12s |

판정: 전부 **색만 바꾸는 0.1~0.2초 hover/테마 전환**이다. 이동·크기·위치 변화가 없어 전정기관 위험은 사실상 0 이므로 **기존 transition 은 `reduce` 에서 꺼도 되고 둬도 된다**(§3). 유일하게 면적이 큰 것은 `body` 테마 전환(0.2s 전화면 색 변화)뿐이다.

### 1.2 3테마 구조

두 벌의 `index.css` 가 각각 `:root`(라이트) · `[data-theme='dark']` · `[data-theme='excel']` 토큰 블록을 가진다(웹 `frontend/src/index.css` 120·189·261행, GUI `gui/renderer/src/shared/index.css` 118·190·327행). 컴포넌트는 `var(--color-*)`·`var(--tone-*)` 만 참조한다. 관련 기존 토큰: `--color-up/--color-down`(빨강/파랑 관례), `--tone-{strong,buy,neutral,caution,danger}-{bg,fg,border}`, `--radius-*`(엑셀 테마에서 0).

### 1.3 두 벌 구조 — 공통 위치가 없다 (중요)

웹은 `frontend/src/components/*`, GUI 는 `gui/renderer/src/shared/components/*` 로 **파일이 복제**돼 있고 `diff` 결과 대부분이 다르다(`PortfolioBoard`·`BoardDetail`·`MarketPulseCard` 등 — 공유 심볼릭 링크·워크스페이스 없음). 즉 "공통 토큰/클래스 한 곳"은 **존재하지 않는다** — 두 `index.css` 에 같은 블록을 각각 넣고 `G-` 게이트(또는 테스트)로 드리프트를 잰다. 또 웹 `index.css` 는 `--space-*` 가 있고(104행) GUI `shared/index.css` 에는 **없다** → GUI 쪽 새 CSS 는 rem 직접값.

### 1.4 데이터가 바뀌는 경로 (변화 감지의 입력)

| 화면 | 웹 | GUI |
|---|---|---|
| 포지션·관심종목·국면·일일리스크 | `usePolled` **60초** (`usePositions`·`useWatchlist`·`useRegime`·`useDailyRisk`) | `useBoard`·`useDailyRisk`·`useMarketPulse` **60초** IPC 폴링 |
| 체결 이력 | `useFills` **300초** | `useFills` **300초** |
| 하트비트 | 30초 폴링 + Realtime 구독(`daemon_heartbeat`) | `useDaemon`·`useSnapshot` **5초** |

→ **현재가는 약 60초 단위로 계단식으로 바뀐다**(`BR`). 체결은 5분 단위로 한꺼번에 도착한다. "실시간 틱 애니메이션"을 만들 데이터 자체가 없다 — 정당한 애니메이션은 **계단 변화가 도착한 순간에 1회 짚어 주는 것**뿐이다.

---

## §2. 판정 ⓐ — 어디에 쓰는가

### 2.1 감지 원칙 (공통)

`usePolled` 는 갱신마다 새 객체를 주므로 참조 비교는 쓸 수 없다. **값 비교**를 한다.

- 훅(`useChangeFlash(key, value)` 가칭)이 `useRef` 에 **직전 값**을 들고, 새 값이 직전과 **다르고 직전이 `undefined`(첫 값)가 아닐 때만** 플래시 신호를 낸다.
- **거짓 하이라이트 방지 조건 4개** (전부 충족해야 한다):
  1. **첫 로드 면제** — 직전 값 부재(`loading` 종료 후 첫 데이터)는 비교하지 않는다. `usePolled.loading` 이 이미 "첫 조회 전에만 true" 를 준다.
  2. **파티션 전환 면제** — `dryRun` 토글 등 `deps` 가 바뀌면 직전 값을 버린다(`usePolled` 가 이미 이전 값을 즉시 버린다 · 같은 키에서만 비교).
  3. **탭 전환 면제** — `TabShell` 이 탭을 언마운트하면 ref 가 사라져 재마운트 시 "첫 값"이 된다(면제됨). 마운트 유지형이면 `document.visibilityState`/숨김 중 도착한 변화는 **복귀 시 소급 재생하지 않는다**(복귀 후 새 폴링에서만 비교).
  4. **데이터 없음 ↔ 값** 전이 면제 — `null → 값`·`값 → null`("데이터 없음")은 변화가 아니라 **가용성** 변화다. 숫자 → 숫자만 비교한다. (손익 0원과 미조회를 섞지 않는다는 표시 규칙의 연장.)
- 한 번 재생은 `animation` 1회(1초 이상, 반복 0). 같은 요소에 연속 변화가 오면 클래스 토글 대신 `key` 재마운트가 아니라 **animation-name 교체**로 재시작한다.
- 낡은 데이터(하트비트 stale)일 때는 플래시를 내지 않는다 — 낡은 값의 "갱신" 이 신선하다는 인상을 준다(`freshness` 규칙과 충돌).

### 2.2 정당 용도 후보

| # | 용도 | 변화 신호 | 판정 |
|---|---|---|---|
| U1 | **포지션 행 추가** (신규 체결로 보유 시작) | `positions` 폴링 결과의 `ticker` 집합이 직전 대비 증가 | ✅ 권고(후보). 행 배경에 1.2초 연한 강조. 첫 로드 면제 필수 |
| U2 | **포지션 행 삭제**(청산) | 집합 감소 — 그런데 **행이 사라진 뒤에는 짚을 대상이 없다** | ❌ 배제. 퇴장 애니메이션은 DOM 유지가 필요해 복잡도 대비 가치가 낮다. 대체: 체결 이력 U3 가 청산을 알린다 |
| U3 | **체결 이력 새 행** (손절/익절1/트레일링) | `fills` 의 id 집합 증가(5분 폴링) | ✅ 권고. 새 행에 1회 강조. `reason` 이 손절이면 비모션 신호(§3)도 동시 |
| U4 | **현재가 갱신 하이라이트** | 숫자 `lastPrice` 가 직전과 다름 | ⚠️ **조건부 비권고.** 60초마다 전 종목 대부분이 바뀌어 항상 번쩍인다 = 신호가 아니라 소음. 거래일 내내 반복되는 장식에 가깝고 "방향" 색을 쓰면 상승/하락 색(빨강/파랑)과 이익/손실 색이 겹쳐 오독 위험. 쓰려면 **숫자 셀 배경 옅은 페이드만, 방향색 금지** — AT-2 범위에서 제외 권고 |
| U5 | **손절선 근접(2% 이내) 진입** | 거리 임계 `>2% → ≤2%` 로 **전이한 순간** | ✅ **가장 가치 있는 후보.** 이 화면의 핵심 기능이고, 값이 아니라 **상태 전이**라 소음이 없다. 1회 강조 + 정적 경고 표식은 그대로 유지. 하향 전이(2% 밖으로 회복)는 알리지 않는다 |
| U6 | **손절 발동**(포지션이 손절 사유 체결과 함께 사라짐) | U3 의 `reason`=손절 | U3 에 흡수 |
| U7 | **국면 전환** | `regime` 라벨이 직전과 다름 | ✅ 권고(저빈도). 배지 1회 강조. `DOWNTREND` 전이는 정적 신호가 더 중요 |
| U8 | 탭 전환·카드 진입 페이드 | — | ❌ 장식. 정보 0 · 전환 때마다 읽기 지연. 배제 |
| U9 | 테마 전환 크로스페이드(기존 0.2s) | — | 유지 가능(기존). `reduce` 에서만 끈다 |
| U10 | 손익 막대/게이지 너비 transition | 너비 보간 | ❌ 배제. 값이 "흐르는" 것과 같은 오독(카운트업 금지의 시각판) — 막대는 지금 값으로 즉시 |
| U11 | 로딩 스피너·스켈레톤 pulse | 반복 | ❌ 반복 모션. 필요하면 정적 "불러오는 중" 문구 |

**배제 근거 요약:** 장식(U8·U11)은 정보가 없고, 보간(U10)·빈번 갱신(U4)은 "숫자가 흐른다"·"항상 반짝인다" 로 **지금 값이 진실**이라는 전제를 흐린다. 퇴장(U2)은 대상이 사라진다.

### 2.3 권고 범위

U5(손절 근접 전이) · U3(체결 새 행) · U7(국면 전환) 중 **U5 + U3** 를 AT-2 로. U1·U7 은 사용자 판정(Q3).

---

## §3. 판정 ⓑ — `prefers-reduced-motion: reduce` 에서 남는 것

원칙: **모션만 끄고 정보는 끄지 않는다.** 모든 하이라이트는 "모션 + 정적 신호" 쌍으로 설계하고, `reduce` 에서 모션만 제거한다.

| 용도 | 모션(기본) | `reduce` 에서 남는 비모션 신호 |
|---|---|---|
| U5 손절 근접 | 행 배경 1.2s 페이드 | 행 **좌측 테두리 굵게**(`--tone-danger-border`) + `⚠` 아이콘 + 문구 "손절선 근접" — **이미 있는 정적 경고가 기본**이고 모션은 전이 순간 보조일 뿐. 색만으로 쓰지 않는다(색맹 대응) |
| U3 체결 새 행 | 행 배경 1.2s 페이드 | 행에 **`신규` 칩** (`--tone-neutral-*`)을 같은 길이(다음 폴링 1회분)만 표시 — 칩 표시는 모션이 아니라 상태. 사라지는 시점이 곧 "확인함" |
| U7 국면 전환 | 배지 1회 강조 | 배지 옆 `전환` 라벨 + 직전 국면 문구("이전: 횡보") 1회 폴링분 유지 |
| 테마 전환 | body 0.2s | 즉시 전환(`transition: none`) |
| hover | 0.1s | 즉시 전환(정보 없음) |

구현 형태: 하이라이트 정적 신호는 **모션 유무와 무관하게 항상 렌더**한다(칩·테두리). `@media (prefers-reduced-motion: no-preference)` 안에서만 `animation` 을 선언하는 **모션 옵트인** 방식으로 쓴다 — `reduce` 를 "예외로 끄는" 것보다 안전하다(깜빡 누락 시 기본이 정적). 기존 `transition` 은 전역 한 줄 `@media (prefers-reduced-motion: reduce) { *,*::before,*::after { transition-duration: 0.01ms !important; animation-duration: 0.01ms !important; animation-iteration-count: 1 !important } }` 로 한 번에 정리할 수 있다(기존 10곳 개별 수정 불필요 · `0.01ms` 는 `transitionend` 계열 의존 코드 보호용).

⚠️ 주의: 위 정적 신호가 현재 화면에 이미 있는지(손절 근접 경고 표식)는 AT-1 착수 시 `PortfolioBoard.tsx` 에서 확인한다. 없으면 AT-2 가 아니라 **별도 결함**이다(핵심 기능).

---

## §4. 판정 ⓒ — 두 벌 규약

- **GUI 는 웹의 상위집합**이므로 웹에 넣는 하이라이트는 GUI 에도 같은 모양으로 넣는다. 단 §1.3 대로 **공유 파일이 없다** → 같은 CSS 블록을 두 `index.css` (또는 각 컴포넌트 모듈)에 각각 둔다.
- **전역 reduce 블록 위치:** `frontend/src/index.css` 와 `gui/renderer/src/shared/index.css` 말미 각 1개(테마 블록 뒤). 한 파일에만 있으면 GUI 가 빠지는 전례(테마 두 벌 드리프트)가 반복된다.
- **토큰:** 지속시간·강조색을 토큰화한다 — `--motion-flash-ms: 1200ms`, `--motion-flash-bg: var(--tone-caution-bg)` 를 **두 `index.css` 의 `:root` 에 같은 값으로**. 3테마별 재정의 불필요(tone 토큰이 이미 테마별). 엑셀 테마는 `--radius` 0 이고 격자 룩이라 페이드가 어색하면 `[data-theme='excel']` 에서 `--motion-flash-ms: 0ms` 로 끌 수 있다(Q4).
- **GUI `--space-*` 없음:** 하이라이트 CSS 에서 padding/gap 을 쓰면 rem 직접값. 새 칩(`신규`)은 GUI 용 모듈에 `0.1rem 0.4rem` 식으로. 웹은 `var(--space-*)`.
- **변화 감지 훅:** `useChangeFlash` 는 두 트리에 복제(웹 `frontend/src/hooks/`, GUI `gui/renderer/src/shared/hooks/`). 로직 20줄 내외. 드리프트는 동일 단위 테스트/게이트 문구 grep 으로 잠근다.
- **안전 표시 제외:** `StatusBar`·`SafetyBanners`·`HeartbeatBanner`(웹)/`DaemonStatusBar`(GUI)에는 어떤 `animation`/`transition` 도 추가하지 않는다. 게이트: 이 파일들의 CSS 에서 `animation` 0건 grep.
- 렌더러 `ErrorBoundary` 0건이라(CLAUDE.md) 새 훅이 렌더에서 던지면 START 경로를 잃는다 → 훅은 **예외를 던지지 않게** 비교 전에 `Number.isFinite` 가드.

---

## §5. 범위 권고

| 단계 | 내용 | 크기 |
|---|---|---|
| **AT-1** | 두 `index.css` 에 전역 `prefers-reduced-motion: reduce` 블록(§3) + `--motion-*` 토큰 선언. 기존 transition 10곳은 손대지 않는다(전역 블록이 처리). 게이트 1건: 두 트리 모두 `prefers-reduced-motion` 존재 + 안전 표시 CSS 에 `animation` 0건. 모션 추가 **0** | XS (CSS ~15줄×2 + 게이트) |
| **AT-2** | `useChangeFlash` 훅(두 트리) + U5(손절 근접 전이) + U3(체결 새 행) 하이라이트, 비모션 신호(칩·테두리)와 쌍. 첫 로드/파티션/탭/null 면제 4조건을 단위 테스트로 잠근다 | XS~S (훅 2 + CSS 2 + 테스트) |
| (보류) | U1·U7 · U4 는 사용자 판정 후 | — |

순서: AT-1 단독으로 먼저 커밋(접근성 부채 해소 · 모션 추가 0 이라 위험 없음). AT-2 는 AT-1 뒤. 커밋은 단계별 분리.

검증: GUI 를 건드리므로 `npm --prefix gui run build:renderer`·`build:main` 통과 필수, 웹은 `npx tsc --noEmit`(`npm run build` 금지). 시각 검증은 DevTools 의 "Emulate CSS prefers-reduced-motion" 로 양쪽을 본다.

## §6. 사용자 판정 질문

- **Q1.** AT-1(전역 reduce 기반만)을 모션 추가 없이 **단독 착수**할까? — **권고: 예.** 접근성 부채이고 위험이 0 에 가깝다. AT-2 는 보류해도 AT-1 은 의미가 있다.
- **Q2.** AT-2 의 범위를 **U5(손절 근접 전이) + U3(체결 새 행)** 로 제한할까? — **권고: 예.** 둘 다 "전이/신규"라 소음이 없고 핵심 기능에 맞닿는다.
- **Q3.** U7(국면 전환 배지)·U1(포지션 행 추가)을 AT-2 에 포함할까? — **권고: 이번에는 제외**(빈도가 낮아 효용이 작고 면제 조건이 늘어난다). 필요해지면 AT-3.
- **Q4.** 엑셀 테마에서는 하이라이트 모션을 끌까(정적 신호만)? — **권고: 예**(`--motion-flash-ms: 0ms`). 격자 룩에서 부드러운 페이드가 이질적이다.
- **Q5.** U4(현재가 갱신 하이라이트)를 **영구 비채택**으로 못박을까? — **권고: 예.** 60초마다 전 종목이 바뀌어 신호가 아니라 소음이며 방향색은 이익/손실 색과 충돌한다.
- **Q6.** 하이라이트 재생 시간 **1.2초 1회**(반복 0)로 확정할까? — **권고: 예**(WCAG 2.3.1 여유 · 폴링 주기 대비 충분히 짧음).

## §7. 미확인(착수 시 실측)

- 손절 근접(2%) 정적 경고 표식이 웹·GUI `PortfolioBoard` 에 지금 어떤 형태(색/아이콘/문구)로 있는지 — §3 의 "정적 신호 기본" 전제의 근거.
- `TabShell` 이 비활성 탭을 언마운트하는지 숨김(`hidden`)으로 두는지 — 탭 전환 면제 조건 3의 구현 방식이 갈린다.
- 체결 id 의 안정성(`fills` 키) — U3 의 "신규" 판정 키.
