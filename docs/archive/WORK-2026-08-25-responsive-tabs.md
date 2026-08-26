# 후보 V — 웹·GUI 반응형 탭 재배치

**상태:** 진행 · **착수:** 2026-08-25 · **크기:** M~L
**원 백로그:** [`WORK-NEXT-backlog.md`](../WORK-NEXT-backlog.md) 후보 V (2026-08-19 사용자 요청)

---

## 1. 문제

화면이 **세로 스택 기준으로 자랐다.** 모바일 우선(SystemDesign §3.3)으로 카드를 위에서 아래로
쌓았고, 카드가 7~8개가 된 지금 PC 로 보면 **가로가 통째로 남고 스크롤만 길어진다.**

- 웹 `Main.module.css` 의 `.sections` 는 `flex-direction: column` 하나 — 어느 폭에서도 1열.
- GUI `shared/App.module.css` 의 `.main` 도 같다.
- 폭에 반응하는 것은 T-1 지표 그리드와 T-1c 보드 2단 **뿐**이다.

## 2. 목표 (2026-08-25 사용자 지시)

1. **탭으로 분리해 한 탭이 최대한 한 화면에 들어오게 한다.** 기준 폭은 **대중적 PC 모니터
   (1920×1080)**.
2. **헤더를 분리해 스크롤해도 계속 보이게 한다.**
3. **탭 버튼이 화면을 넘치면 슬라이드로 전부 볼 수 있게 한다.**
4. **웹·GUI 공통 레이아웃.**

사용자가 제시한 배치(참조 이미지):

```
Frame 1 — 넓은 화면                    Frame 2 — 좁은 화면
┌──────────────────────────┐          ┌────────────────┐
│  헤더 (고정)              │          │  헤더 (고정)     │
├──┬───────────────────────┤          ├────────────────┤
│탭│                       │          │                │
│탭│      콘텐츠            │          │    콘텐츠       │
│탭│      (여기만 스크롤)    │          │  (여기만 스크롤) │
│탭│                       │          ├────────────────┤
└──┴───────────────────────┘          │ 탭 탭 탭 탭 →   │
                                      └────────────────┘
```

## 3. 셸 구조 — 웹·GUI 동일

```
.shell        height:100dvh · grid-template-rows: auto 1fr · overflow:hidden
├ .header     고정. 타이틀줄 + 상태 배지줄 + 안전 배너
└ .body       grid
  ├ .rail     탭 버튼. 넓을 때 좌측 세로 / 좁을 때 하단 가로. 넘치면 스크롤
  └ .panel    선택된 탭. **문서에서 스크롤하는 유일한 영역**
```

- **브레이크포인트 `1024px`.** 이상이면 `grid-template-columns: auto 1fr` (rail 좌측),
  미만이면 `grid-template-rows: 1fr auto` + `.rail { grid-row: 2 }` (rail 하단).
- **DOM 순서는 rail 이 먼저다** — 탭 목록 → 패널이 읽기·키보드 순서로 맞다. 좁은 화면의
  하단 배치는 `grid-row` 로만 뒤집는다.
- **`.panel` 에 폭 상한을 두지 않는다** (2026-08-25 사용자 지시 — *"화면 사이즈에 따라
  패널들이 조금 패딩을 두고 꽉 채워졌으면"*). 카드가 화면을 끝까지 쓰고 **패딩만** 폭에 따라
  자란다: `0.75rem` → `1rem`(≥1024) → `1.5rem`(≥1600).
- **`TabDef.fill`** — 그 탭은 패널 높이를 끝까지 채운다(`height:100%` + 자식 `flex:1 1 auto;
  min-height:0`). **내부에 자체 스크롤을 가진 화면에만 준다** — 지금은 `board` 하나다.
  콘텐츠 높이대로 흐르는 탭에 주면 짧은 카드가 억지로 늘어난다.
- **보드 리스트 폭을 줄였다**(사용자 지시 1): `.left` 가 `flex: 1 1 0`(좌:우 = 1:2) 에서
  **`flex: 0 0 clamp(16rem, 22%, 22rem)`** 으로 바뀌고 `.right` 는 남는 폭 전부를 가져간다.
  리스트는 종목명·등락률·가격 몇 줄이라 넓어질 이유가 없고, 큰 모니터에서 함께 늘어나던
  것이 상세를 좁히고 있었다.
- 그에 맞춰 `PortfolioBoard` 의 `height: min(82vh, 54rem)` 을 **`height: 100%`** 로 바꿨다.
  옛 값은 헤더 높이를 모르는 채 뷰포트를 재던 값이라 패널 안에서 넘치거나 남았고, 54rem
  상한은 큰 모니터에서 리스트를 더 못 보게 막고 있었다. `min-height: 34rem` 은 유지한다.
- **탭 전환 시 `.panel` 의 `scrollTop` 을 0 으로 되돌린다.** 기존 `window.scrollTo(0,0)`
  (Logs.tsx) 는 문서 스크롤이 사라지므로 무효가 된다.

### 3.1 슬라이드 (개정 2026-08-25 — 사용자 지시 2·3)

**스크롤바는 앱 전체에서 보이지 않는다** — 두 `index.css` 가 `*` 에 걸어 전역으로 감춘다
(2026-08-25 사용자 지시). 스크롤 **기능**은 그대로다(휠·터치·키보드). `--scrollbar-*` 토큰
3종은 세 팔레트에 남겨 둔다 — 되살릴 때 쓸 값이고, 지우면 3테마 원문(사용자 자산)에 구멍이
난다.

막대가 유일한 단서였던 곳에는 잡아 끄는 조작을 붙였다 — 레일은 아래 `useRailDrag`,
리스트·상세는 기존 `useDragScroll`. 그래서 `.rail` 은 넘치는 탭에 닿는 수단을 이렇게 준다:

- **`useRailDrag`(TabShell 지역 훅)** — 마우스·터치·펜으로 레일을 잡아 끈다. 축은 pointerdown
  시점에 정한다(가로로 넘치면 가로, 아니면 세로). 5px 를 넘겨야 드래그로 판정하고, 뒤이어
  오는 click 을 capture 단계에서 삼킨다 — **끌었을 뿐인데 손 뗀 자리의 탭이 선택되면 안 된다.**
- 넘치지 않으면 `pointerdown` 에서 곧바로 빠진다 — 평소 클릭 흐름을 건드리지 않는다.

> `hooks/useDragScroll` 을 쓰지 않는다. 그쪽은 **세로 전용**이고 스크롤 체이닝·
> `[data-no-drag-scroll]` 같은 리스트 전용 규약을 얹고 있다. 레일이 필요한 것은 넘치는 축
> 하나를 끄는 것뿐이라 셸 안에서 짧게 끝낸다.

### 3.2 레일 모양 (2026-08-25 사용자 지시 4·5)

- **좁은 화면(하단 가로)** — `justify-content: safe center`. 넘치지 않을 때는 가운데,
  넘치면 왼쪽부터. **`safe` 가 없으면 넘치는 순간 시작 부분이 잘려 첫 탭에 닿을 수 없다.**
- **넓은 화면(좌측 세로)** — 레일 배경·경계선을 **투명**으로 두고 버튼만 떠 있게 한다.
  버튼은 라운드 사각(`border-radius: 0.625rem`)이고 각자 윤곽(보더+표면색)을 갖는다.
  활성 탭은 보더가 `--color-accent`. 세로 정렬은 `flex-start`(상단).

## 4. 탭 구성 (2026-08-25 사용자 선택 — 6탭 세분)

| 키 | 라벨 | 웹 내용 | GUI 내용 |
|----|------|---------|----------|
| `control` | 제어 | — | `StatusBadges` + `DaemonControl` + 드라이런 경고 배너 |
| `overview` | 현황 | `DaemonStopControl` · 국면 · `MarketPulseCard` · `DailyRiskCard` | 국면+`PortfolioSummary` · `MarketPulseCard` · `DailyRiskCard` |
| `board` | 보유·포착 | `PortfolioBoard` (`fill`) | `PortfolioBoard` (`fill`) |
| `record` | 성과 | `TrackRecordCard` | `TrackRecordCard` |
| `radar` | 레이더 | `SignalRadarCard` | `SignalRadarCard` |
| `rules` | 운용 원칙 / **GUI: 운용 원칙 · 전략 관리** | `OperatingRulesCard` + `Disclaimer` | `OperatingRulesCard` + **`StrategiesView`** + `Disclaimer` |
| `logs` | 로그 | `Logs` 본문 | — |

- **`control` 은 GUI 전용, `logs` 는 웹 전용.** 나머지 5개는 두 화면이 같다 — GUI 가 웹의
  상위집합이라는 확정 결정(2026-08-25)을 탭 단위에서도 유지한다.
- **`overview` 탭만 다열이다** — `repeat(auto-fit, minmax(22rem, 1fr))`. 1920 에서 3열로
  펴지고 좁아지면 자연히 1열이 된다. 나머지 탭은 카드 하나라 폭을 그대로 먹는다.
- **GUI 보드의 섹션 제목("보유 · 포착 / 60초 폴링 / DRY RUN")을 걷어냈다** (2026-08-25 사용자
  지시). 탭 이름이 이미 같은 말을 하고, 드라이런은 고정 헤더의 배지·배너가 말한다 — 안쪽
  리스트에 그만큼 높이가 더 간다.
- **전략 관리는 `운용 원칙` 탭 안으로 들어갔다**(2026-08-25 사용자 지시 6 — 앞선 "헤더 버튼"
  결정을 뒤집는다). 헤더의 `전략 관리` 버튼은 제거했다. "지금 쓰는 값"(운용 원칙 · Supabase)과
  "다음 기동부터 쓸 값"(전략 관리 · 로컬 파일)이 한 화면에 있는 편이 읽기 쉽다.
  `StrategiesView` 의 `onClose` 는 **선택 prop**이 됐다 — 없으면 닫기 버튼을 그리지 않는다
  (탭 안에는 돌아갈 자리가 없다). **웹에는 이 패널이 없다** — 전략 편집은 GUI 전용(확정 결정).
- **설정만 헤더 버튼으로 남는다.** 온보딩(`missingRequired`)이 강제로 여는 화면이라 탭 밖에
  있어야 한다(§7.1.5) — 열려 있는 동안에는 `override` 로 rail 을 감추고 패널 전체를 내준다.

## 5. 안전 표시 — 구조로 보장한다

CLAUDE.md: *"웹의 안전 표시는 `StatusBar`·`SafetyBanners` 가 소유한다 — 새 화면에는 둘 다
단다."*

**셸의 고정 헤더가 이 둘을 렌더한다.** 화면(탭)이 늘어나도 개별 탭이 다시 달 필요가 없고,
빠뜨릴 방법도 없다 — 후보 V 가 이 함정을 **구조적으로 제거한다.**

- `Logs.tsx` 는 자체 헤더·`StatusBar`·`SafetyBanners` 를 **잃는다**(셸이 갖는다). 그래서
  `hb`·`freshness`·`positionCount`·`dryRun`·`theme`·`onCycleTheme`·`onBack` props 가 전부
  불필요해지고 `{ client }` 하나만 남는다.
- **면책 문구(`Disclaimer`)는 `운용 원칙` 탭에 한 번만 둔다** (2026-08-25 사용자 지시 —
  탭마다 반복할 필요가 없다). 운영규칙 9 의 "모든 산출물에 포함" 은 **화면 단위로** 지킨다:
  같은 앱 안에서 규칙·파라미터를 설명하는 탭이 문구의 자리다. `TabShell` 에 `footer` 슬롯을
  두지 않는다.
- 배너가 길어져 헤더가 화면을 삼키지 않도록 헤더 배너 영역에 `max-height: 40dvh` +
  `overflow-y: auto` 를 둔다.

## 6. 파일

**웹** (`frontend/src/`)
- `components/TabShell.tsx` · `components/TabShell.module.css` — 신설
- `routes/Main.tsx` · `routes/Main.module.css` — 셸 적용 · `.sections` 제거
- `routes/Logs.tsx` — 헤더 제거, 본문만 남김
- `index.css` — `.shell` 이 뷰포트를 차지하므로 `body` 쪽 정리가 필요하면 여기

**GUI** (`gui/renderer/src/`)
- `shared/components/TabShell.tsx` · `shared/components/TabShell.module.css` — 웹과 같은
  내용. **단 CSS 는 `--space-*` 토큰을 쓰지 않고 rem 직접 값**(CLAUDE.md 함정 — GUI 렌더러에
  그 토큰이 없다)
- `App.tsx` · `shared/App.module.css`

## 7. 비범위

- 카드 **내부** 레이아웃은 건드리지 않는다. 탭이 폭을 넓혀 주면 기존 `auto-fit` 그리드들이
  알아서 펴진다.
- 탭 상태를 저장하지 않는다(새로고침하면 첫 탭). `dryRun` 토글과 같은 규약이다.
- 화살표 키 탭 이동을 구현하지 않는다 — 버튼이라 Tab 순회로 닿는다.
- 모바일 배치는 **현행 유지**가 목표다. 세로 스택은 이미 실측을 통과했고, 바뀌는 것은
  "한 페이지에 다 쌓이던 것"이 "하단 탭으로 갈린 것"뿐이다.

## 8. 검증

1. `npx tsc --noEmit` (`frontend/`)
2. `npm --prefix gui run build:renderer` · `build:main` — **매 세션 필수**(CLAUDE.md)
3. 육안: 1920 폭에서 rail 좌측 · 현황 3열 · 헤더 고정 · 패널만 스크롤 · **보드가 패널
   높이를 꽉 채우는지**
4. 육안: 좁은 폭에서 rail 하단 · 가로 슬라이드 · 헤더 고정
5. 3테마(라이트·다크·엑셀) 에서 rail 대비 확인
6. `live` 배지·단절 배너가 **모든 탭에서** 보이는지

---

## 9. 리뷰 반영 (2026-08-25 · `code-reviewer` 차단 8건 + 권고)

### 차단 — 전부 닫았다

1. **RLS 거부가 200 `[]` 로 위장한다** — 정책이 `for select to authenticated` 뿐인데
   supabase-js 는 세션이 없으면 anon 키로 요청을 보낸다. 조회는 **성공하고 행만 0건**이라
   화면이 "보유 종목이 없습니다" 를 그렸다. → `usePolled` 가 조회 전 `getSession()` 으로
   세션을 확인하고, 없으면 요청을 보내지 않고 `error` 로 표시한다. **사용자가 보고한
   "가끔 리스트가 비는" 현상의 데이터 측 원인.**
2. **그 `[]` 가 `positionCount = 0` 이 되어 §9.4 손절 경고를 접었다** — "미상 ≠ 0" 이
   조회 실패 경로로 뚫려 있었다. → `positions.error != null` 도 미상으로 친다.
3. **보드의 DRY RUN 표시가 사라졌다**(GUI) — 헤더 배지에 위임했는데 그쪽은
   `snapshot.dryRun`(장후 스냅샷)이라 **다른 변수다.** 스냅샷이 없거나 스냅샷은 실거래인데
   데몬이 드라이런이면 더미 보유가 무표시로 실보유가 된다. → 보드 탭에 `riskDryRun` 기반
   배너 복원.
4. **`dryRunBadge`·`dryRunBanner` 가 정의 없이 쓰이고 있었다** — 후보 V 이전부터(사용 3곳 ·
   정의 0) `className={undefined}` 로 렌더됐다. 불변식의 경고가 평문이었다. → 정의 추가.
5. **GUI 하트비트 표시가 `제어` 탭에 갇혔다** — 나머지 6탭에서 데몬이 죽어도 화면이 말하지
   않았다. → `DaemonStatusBar` 신설, 고정 헤더에 배치(웹 `StatusBar` 와 같은 fail-closed 규약).
6. **`panelFill` 이 좁은 화면에서 리스트를 압착했다** — 보드는 ≥1024px 에서만 내부 스크롤
   구조를 갖는데 미디어쿼리 없이 걸려 있었고, `.detail` 의 `min-height:20rem` 은 안 줄어
   리스트만 0 에 가깝게 눌렸다. → `@media (min-width:1024px)` 로 한정 · `> :last-child` 만
   늘림(배너가 함께 늘어나지 않게) · `min-height:0` 제거해 보드의 34rem 하한이 이기게 함
   (예전에는 두 선언의 특이도가 같아 **번들 소스 순서가 승패를 갈랐다**).
7. **`useRailDrag` 3건** — early return 이 `pointerId` 리셋보다 뒤에 있어 다음 클릭을 삼킬 수
   있었다 · `finish` 가 `didDrag` 를 안 지워 click 이 오지 않는 경로에서 플래그가 남았다 ·
   effect deps 가 `[]` 라 레일이 언마운트됐다 돌아오면(GUI 설정 화면) **리스너가 다시 붙지
   않아 드래그가 죽었다.** → 리셋 선행 · `setTimeout` 확정 해제 · `enabled` deps.
8. **`useBoard` 경합**(GUI) — `dryRun` 이 마운트 직후 `false` 에서 데몬 값으로 뒤집혀 **두
   파티션 요청이 실제로 겹친다.** 늦게 온 옛 응답이 새 값을 60초간 덮을 수 있었다. →
   실행 순번 가드 + 파티션 전환 시 이전 값 즉시 폐기(웹 `usePolled` 의 `key` 와 같은 규약).

### 권고 반영

- `tabs` 의 `useMemo` 제거(웹·GUI) — deps 가 매 렌더 새 객체라 **한 번도 적중하지 않았다.**
- `StrategiesView.onClose` 통째로 제거(호출자 없음) · 죽은 `.grid2` 제거 ·
  `PortfolioBoard` 의 지역 스크롤바 숨김 4벌 제거(전역 규칙과 중복) · `-ms-overflow-style` 제거.
- **하단 레일이 아이폰 홈 인디케이터에 물렸다** — `index.html` 이 `viewport-fit=cover` 인데
  `env(safe-area-inset-bottom)` 을 쓰는 곳이 리포에 없었다. 후보 V 이전에는 화면 하단에
  고정된 것이 없어 무해했다. → 레일 `padding-bottom` 에 safe-area 를 더한다.
- **배너의 `max-height: 40dvh` 를 없앴다** — 스크롤바를 감춘 뒤로 **잘렸다는 단서가
  사라졌고**, 잘리는 대상이 손절 경고다. 대신 `.header` 에 `70dvh` 안전판을 둔다(패널이
  0 이 되는 것만 막는다).
- `role="tabpanel"` 에 `tabIndex={0}` — 스크롤바를 감춘 뒤 **키보드만으로 패널을 스크롤할
  방법이 없어졌다**(포커스 가능한 자식이 없는 탭에서).

### 반영하지 않은 것

- **면책 문구가 `전략 성과`·`신호 레이더` 탭에 없다**(운영규칙 9 와 어긋나는 지점). 탭마다
  반복하지 않기로 한 것은 **2026-08-25 사용자 지시**다 — 리뷰어의 관찰만 기록해 둔다.
