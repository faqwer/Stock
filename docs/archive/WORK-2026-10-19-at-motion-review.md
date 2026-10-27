# 스펙: 후보 `AT` — 화면 모션 (탭 전환 · 차트 그리기 · 시작 인트로) + `prefers-reduced-motion` 기반

- **상태:** ✅ **종결 2026-10-27 — AT-4 실물 통과(웹·GUI · 3초 그리기 · D/W/M 전환마다 재생 · 손절/익절선 즉시 · 탭 복귀 재생 · 사용자 육안) → 아카이브** · AT-5 는 백로그 보류 · ✅ **사용자 판정 완료 (2026-10-19 · §9 Q1~Q10 + 추가 판정) · AT-1 구현·리뷰 차단 0·커밋 `ae5acf6` · AT-2 커밋 `ceac44c` · AT-4 커밋 `d9f8c31` (G-AT4 ⓐ~ⓔ + G-AT5) · AT-3 커밋 `9960309`(재리뷰 차단 0 · 인트로는 옵션 '애니메이션 스킵' 단독 판정 — 사용자 판정 2026-10-19) · ⏳ AT-4 실물(종목 생기는 날 · 백로그 🔬 ②) → 아카이브.** 직전 판(2e01d3f)은 "검토 문서"였고, 이번 개정은 사용자 요청 3건을 **채택**으로 확정해 스펙으로 승격한다.
- ⚠️ **개정 (2026-10-26 사용자 판정 — 아래 본문보다 이것이 이긴다):** *"효과 버튼은 없애 버리고 무조건 애니메이션이 나오게"*. `MotionMenu`·`motionPrefs` 두 벌을 지웠다 — **인트로는 세션당 1회 항상 재생**(옵션·OS reduce 무관 · CSS 예외 블록 유지) · **차트 그리기는 항상 재생**(기본 꺼짐·OS reduce 게이트 제거 · 기록 곡선 점 1개 제외는 유지) · 탭 전환은 현행(전역 reduce 블록이 즉시화). 본문의 Q3·Q8·§3.3·§3.4 와 *"옵션 '애니메이션 스킵'"* · *"차트 그리기 기본 끔"* 서술은 이 개정으로 폐기됐다. 게이트: `G-AT1 ⓒ`(제거 잠금) · `G-AT4` · `G-AT3`.
- ⚠️ **개정 (2026-10-27 사용자 요청 — 인트로 장면 교체):** 로켓·개미 장면을 **Cyber & Fintech 장면**(홀로그램 지구본 · 데이터 입자 → 우상향 차트 · 방패)으로 바꿨다. 수명 로직(`runIntro`·세션 1회·입력 소비·reduce 예외)은 그대로다. 장면 원천은 [`design/intro-cyber/`](../../design/intro-cyber/README.md) 생성기 · 본문의 로켓·개미 서술(§0 3번 등)은 이 개정으로 대체됐다. 게이트 `G-AT3` 마커·토큰을 새 장면으로 갱신.
- ⚠️ **개정 (2026-10-27 사용자 판정 — 차트 기간 전환):** *"일/주/월 차트 변경할때 매번 그리는 애니 나오게"* — 종목 상세 차트는 **D/W/M 전환마다 다시 그린다**(재생 키 = 종목 + 그려진 봉의 주기 · `BoardDetail` ChartBlock). 본문·대장의 *"기간(D/W/M) 전환은 재생 없음"* 은 이 개정으로 폐기. 같은 날 전환 중 영역 깜빡임(차트 언마운트)을 고쳐 이전 봉을 유지하다가 새 봉 도착 순간 그린다.
- **출처:** 백로그 `## 후보 AT`(2026-09-23) · 2026-10-19 사용자 요청(아래 §0)
- **크기:** **M** (AT-1 S + AT-2 XS + AT-3 M + AT-4 S · 단계별 별도 커밋)
- **토큰/KIS/비용 영향:** LLM +0 · KIS +0 · 비용 0 · 의존성 0 (인라인 SVG + CSS `@keyframes` + 렌더러 상태. 제0원칙 대상 아님)
- **전제(승계, 재논의 없음):** ⛔ 카운트업 금지 · ⛔ blink/초당 3회 초과 섬광 금지(WCAG 2.3.1) · ⛔ `StatusBar`·`SafetyBanners`·하트비트 배너·`live` 배지에 진입 애니메이션 금지 · ⛔ 애니메이션 라이브러리·외부 이미지/폰트/Lottie 금지 · 🚨 `prefers-reduced-motion` 을 먼저 세운다.

---

## §0.1 사용자 판정 (2026-10-19) — 되돌리지 않는다

Q1 승인(인트로 2.0초) · Q2 **화면 전체** · Q3 **옵션 '애니메이션 스킵' 이 켜져 있을 때만 생략** · Q4 세션당 1회 · Q5 탭 전환 항상 · Q6 기록 곡선 진입마다 · Q7 승인(700ms clipPath → **3000ms 로 개정 2026-10-25**) · Q8 승인(`MotionMenu` = `ThemeToggle` 옆) · Q9 평면 실루엣 · Q10 AT-5 보류. **추가 판정:** 인트로가 떠 있는 동안 **전 구간(0~2.0초)** 클릭·터치·키 = 즉시 건너뛰기, 그 입력은 소비된다(아래 버튼 통과 없음) — 사용자 원문 "1.2초가 지나면 인트로 위로 버튼을 누를 수 있습니다 — 이건 하지마 어쩌피 클릭이나 키입력으로 건너뛸 수 있으니".

> **정직한 대가 (Q2·Q3 사용자 판정으로 채택):** 인트로 동안(최대 2.0초 · 클릭/키로 즉시 건너뛰기 가능) `live` 배지·단절 경고가 가려진다. 남는 안전장치: ① 건너뛰기 ② 앱 마운트 비지연(자동 START/브리핑 타이머 무영향) ③ 세션당 1회 ④ 종료 후 오버레이 DOM 제거(전 구간 입력 소비라 `pointer-events:none` 전환은 쓰지 않는다). `live`·안전 경고에 의한 자동 생략/종료는 **하지 않는다**(Q3).
>
> **해석 (Q3 ↔ OS `prefers-reduced-motion`) — 사용자 판정 2026-10-19("GUI 의 애니메이션 스킵 기능으로만 쓰고 싶다"):** 인트로 표시 여부는 옵션 '애니메이션 스킵' **하나**로만 정한다. OS reduce 는 옵션의 **초기값**(저장값이 없을 때만 · 저장값이 있으면 그것이 이김 · 손상값은 초기값)으로만 들어간다. 옵션이 '재생'이면 **OS reduce 여도 정상 속도로 재생**한다 — 전역 reduce 블록(`animation-duration 0.01ms !important`)이 인트로에 적용되지 않게 `Intro.module.css` 말미에서 같은 `!important` shorthand 를 더 높은 명시도로 되돌린다(인트로 규칙 한정). 탭 전환·차트 그리기는 reduce 를 그대로 존중한다. 옵션 이름: '애니메이션 스킵'(인트로 생략) · '차트 그리기'(기본 끔). reduce 라고 `MotionMenu` 항목을 잠그지 않는다. 차트 그리기는 §5.4 대로 reduce 에서 무시.

---

## §0. 사용자 결정 (2026-10-19) — 되돌리지 않는다

1. **화면 탭 전환 시 자연스러운 애니메이션.** (옛 판의 U8 "장식이라 배제"를 **뒤집는다**)
2. **차트를 서서히 그려 주는 애니메이션 — 옵션 · 기본 꺼짐.**
3. **GUI·웹 실행 시 인트로 애니메이션 후 화면이 서서히 페이드인.** 인트로는 **지구에서 개미들이 로켓을 타고 날아가며 확대되는** 연출.

옛 판의 U5(손절 근접 전이)·U3(체결 새 행)·U7·U1 하이라이트(`useChangeFlash`)는 이번에 요청되지 않았다 → **AT-5 보류**(사용자가 원하면 다음, §7). U4(현재가 갱신 하이라이트)·U10(막대 너비 보간)·U2·U11 은 **배제 유지**(카운트업 금지의 시각판 · 소음).

---

## §1. 현황 실측 (2026-10-19)

### 1.1 기존 모션
`@keyframes` 0건 · `animation` 0건 · `prefers-reduced-motion` 0건 (두 트리). `transition` 은 색만 바꾸는 0.1~0.2초 hover/테마 전환 10곳(웹 5: `index.css:285` body · `PortfolioBoard.module.css:129` · `panels.module.css:241` · `BoardDetail.module.css:227` · `DaemonStopControl.module.css:20` / GUI 5: `shared/index.css:283` · `PortfolioBoard.module.css:129` · `BoardDetail.module.css:227` · `ThemeToggle.module.css:21` · `components/Settings.module.css:278`). 이동·크기 변화 없음.

### 1.2 두 벌 구조 — 공유 파일이 없다
웹 `frontend/src/**` 와 GUI `gui/renderer/src/shared/**` 는 **파일이 복제**돼 있다(공유 링크·워크스페이스 없음). 새 모션 코드는 **두 트리에 각각** 두고 게이트로 드리프트를 잰다. 웹 `index.css` 는 `--space-*` 가 있고 GUI `shared/index.css` 는 **없다**(rem 직접값). 3테마 블록: 웹 `index.css` 120·189·261행 / GUI `shared/index.css` 118·190·327행.

### 1.3 `TabShell` — **비활성 탭을 언마운트한다** (실측 · 두 트리 파일 동일)
`TabShell.tsx:94` `{override ?? current?.render()}` — `render()` 는 **선택된 탭 하나만** 호출한다(주석 7행: "선택되지 않은 탭의 트리를 만들지 않기 위해서"). 탭을 바꾸면 이전 트리는 **언마운트**, 새 트리가 마운트된다. 함의:
- **퇴장(exit) 애니메이션은 불가**(옛 DOM 이 이미 사라진다 — 유지하려면 두 트리 동시 렌더가 필요해 훅·폴링이 이중이 된다). → **진입(enter) 애니메이션만** 한다.
- 진입은 `.panelInner` 가 새로 마운트(또는 `key` 교체)될 때 **CSS `animation` 1회**로 충분하다. 상태·타이머 불필요.
- 고정 헤더(`<header>`)와 탭 레일(`<nav>`)은 `.panel` 의 **형제**라 패널 애니메이션이 닿지 않는다(구조적 보장).
- 기존 `useEffect([active]) → panelRef.scrollTo(0,0)` 은 그대로 둔다.

### 1.4 차트 구현 — **직접 SVG, 라이브러리 없음** (실측)
| 차트 | 위치(웹/GUI) | 구성 | 폴링과의 관계 |
|---|---|---|---|
| `CandleChart` | `components/CandleChart.tsx` / `shared/components/CandleChart.tsx` | `<svg viewBox="0 0 600 200" preserveAspectRatio="none">` 안에 `<rect>`·`<line>`·`<path>`(이평선). **축 라벨·툴팁·눈금은 HTML overlay** | `BoardDetail` 이 `useCandles` 로 받음. 줌·팬 상태 `{count, offset}` |
| `TrackRecordChart` | `components/TrackRecordChart.tsx` / `shared/components/TrackRecordChart.tsx` | `<svg>` `<polyline vectorEffect="non-scaling-stroke">` + 0선·MDD 선·마커 + 십자선 툴팁 | `TrackRecordCard` 안, 탭 진입 시 마운트 |

⚠️ **`stroke-dashoffset` 은 쓸 수 없다.** 두 차트 모두 `vector-effect: non-scaling-stroke` + `preserveAspectRatio="none"` 이라 **대시 길이가 화면 픽셀 기준**으로 계산돼, `getTotalLength()`(user unit)와 어긋난다(선이 덜 그려지거나 끊긴다). 또 `CandleChart` 의 본체는 선이 아니라 `<rect>` 다. → **clipPath 좌→우 reveal** 로 정한다(§5).

### 1.5 설정 저장소 (실측)
- 웹: 설정 화면이 **없다.** 테마는 `localStorage('stock-viewer:theme')` + `useTheme.ts`(try/catch) + 헤더의 `ThemeToggle`(`routes/Main.tsx:172`).
- GUI: `SettingsView` 는 **`.env` 편집 화면**(`useSettings` — 시크릿 비반송)이라 UI 취향 값의 자리가 아니다. 테마는 렌더러 `localStorage('investment-report:theme')`(`shared/hooks/useTheme.ts`) + `App.tsx:388` 의 `ThemeToggle`.
→ **UI 취향은 양쪽 다 `localStorage` + `ThemeToggle` 옆**이 기존 관례다. GUI 에 새 IPC·`.env` 키를 만들지 않는다.

### 1.6 진입점
웹 `main.tsx` → `App.tsx` → `routes/Main.tsx`(`TabShell`) / `routes/Onboarding.tsx`(셸 밖). GUI `main.tsx` → `App.tsx`(`TabShell` + `override` 로 설정·온보딩). GUI 의 `START` 는 `DaemonControl`(제어 탭 본문 · `App.tsx:187`)에 있다 → **인트로가 본문을 덮으면 START 를 막을 수 있다**(§4.4 가 해소).

---

## §2. 단계 분할

| 단계 | 내용 | 크기 | 선행 |
|---|---|---|---|
| **AT-1** | **기반(모션 0 추가).** ① 두 `index.css` 에 전역 `@media (prefers-reduced-motion: reduce)` 블록 + `--motion-*` 토큰 ② `motionPrefs`(localStorage 읽기/쓰기 · try/catch) + `MotionMenu`(토글 2개) 를 `ThemeToggle` 옆에 | S | — |
| **AT-2** | **탭 전환 진입 애니메이션**(`TabShell` 패널 본문만) | XS | AT-1 |
| **AT-3** | **시작 인트로**(SVG 일러스트 + 스토리보드 + 페이드인 + 건너뛰기 + 안전 연동) | M | AT-1 |
| **AT-4** | **차트 그리기 옵션**(`CandleChart`·`TrackRecordChart` clipPath reveal · 기본 꺼짐) | S | AT-1 |
| (AT-5 보류) | 변화 짚기 하이라이트 U5·U3·U7·U1(`useChangeFlash`) — 옛 판 §2~3 설계는 `git show 2e01d3f:docs/WORK-2026-10-19-at-motion-review.md` | — | 사용자 요청 시 |

순서 AT-1 → AT-2 → AT-4 → AT-3 권고(위험 낮은 것부터 · 인트로는 아트 검수가 길다). 커밋은 단계별 분리. **AT-1 단독 커밋 가능**(접근성 부채 해소 · 모션 추가 0).

---

## §3. AT-1 — 기반

### 3.1 reduced-motion 전역 블록 (두 `index.css` 말미 · 테마 블록 뒤)
```
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    transition-duration: 0.01ms !important;
    animation-duration: 0.01ms !important;
    animation-delay: 0s !important;
    animation-iteration-count: 1 !important;
  }
}
```
`0.01ms`(0 아님)는 `animationend`/`transitionend` 에 의존하는 코드 보호용 — 인트로 종료 판정을 `animationend` 에 걸면 `reduce` 에서도 즉시 종료 이벤트가 온다. 기존 10곳의 개별 수정은 없다. 단, **인트로·차트 reveal 은 이 블록에 기대지 않고 JS 에서도 `matchMedia('(prefers-reduced-motion: reduce)')` 로 렌더 자체를 막는다**(이중 방어 · §4.6 · §5.4).

### 3.2 토큰 (두 `:root`, 같은 값)
`--motion-tab-ms: 160ms` · `--motion-tab-shift: 6px` · `--motion-ease: cubic-bezier(0.2, 0, 0, 1)`. 인트로 시간은 CSS 변수가 아니라 §4 스토리보드의 상수 한 곳(`INTRO_MS = 2000`)이 소유한다.

### 3.3 `motionPrefs` (두 트리 복제 · 웹 `frontend/src/lib/motionPrefs.ts` / GUI `gui/renderer/src/shared/lib/motionPrefs.ts`)
- 키: 웹 `stock-viewer:anim-skip` · `stock-viewer:chart-draw`, GUI `investment-report:anim-skip` · `investment-report:chart-draw`(각 트리의 기존 테마 키 접두 관례 승계). 키는 각 트리 `motionPrefs.ts` 의 `PREFIX` 한 줄 + 키 상수가 소유한다(웹 `STORAGE_KEYS` 에는 넣지 않는다 — 구현 결정). `index.html` 인라인 스크립트는 건드리지 않는다(이 값은 번들 로드 후에 읽어도 되는 값).
- 값 규약: `anim-skip` — `'1'` = 스킵 / `'0'` = 재생 / **부재·손상 = `prefersReducedMotion()`**(위 해석). `chart-draw` — `'1'` 만 켬(**기본 꺼짐**). 알 수 없는 값은 **기본값**으로 접는다(여기는 매매 축이 아니다).
- 읽기/쓰기 모두 `try/catch`(사파리 프라이빗 모드·접근 불가 → 기본값/무저장). 예외를 던지지 않는다(GUI 렌더러에 ErrorBoundary 0건 — 렌더 중 throw = START 경로 상실).
- 읽기는 **사용 시점**(인트로 마운트·reveal 시작)에 한다 — 컨텍스트·구독 불필요. 토글은 자기 `useState` 로 표시.
- `prefersReducedMotion()` 헬퍼도 여기서 소유(`matchMedia` 부재 시 `false`가 아니라 **`true`로 접는다** — 모르면 움직이지 않는다).

### 3.4 `MotionMenu` (두 트리 · `ThemeToggle` 옆)
`<details>` 기반 작은 메뉴 "효과": 체크박스 2개 — **애니메이션 스킵**(초기값 = OS reduce 여부) · **차트 그리기**(기본 끔). 항목을 잠그지 않는다(AT-1 구현). 헤더 액션 줄의 기존 자리(`Main.tsx:172` / `App.tsx:388` 옆)에 두며 **안전 표시 요소가 아니다**(StatusBar·SafetyBanners 는 건드리지 않는다). 웹·GUI 동일 위치·동일 문구(GUI 는 웹 상위집합 — 이 항목은 양쪽 다 있어야 한다).

**[리뷰 반영]** 패널은 `position: fixed`(열 때 summary 의 `getBoundingClientRect` 로 좌표) — `TabShell` `.header` 가 `overflow-y:auto` 라 absolute 는 잘리거나 헤더를 스크롤시킨다. Escape·바깥 클릭·resize·scroll 로 닫는다. 두 벌 동일.

### 3.5 검증
DevTools "Emulate CSS prefers-reduced-motion" 로 양쪽. 웹 `npx tsc --noEmit`, GUI `npm --prefix gui run build:renderer`·`build:main`(웹 `npm run build` 금지).

---

## §4. AT-3 — 시작 인트로

### 4.1 원칙
- **오버레이는 라이브 앱 위에 얹는다.** `App` 자식(훅·폴링·자동 START/브리핑 타이머)의 **마운트를 지연시키지 않는다** — 인트로는 순수 시각 레이어다. ⛔ "인트로 끝나면 앱 마운트" 금지(GUI 가 떠 있어야 08:00/08:55/09:03 자동화가 돈다 · 늦게 마운트하면 그만큼 타이머 시작이 밀린다).
- **[Q2 사용자 판정으로 변경] 인트로는 화면 전체(헤더 포함)를 덮는다** — `position: fixed; inset: 0` 전체 화면 오버레이를 앱 루트(`App`)에 렌더한다. ~~`TabShell.bodyOverlay`~~ 는 만들지 않는다. 대가는 §0.1 에 남겼다(인트로 동안 `live` 배지·단절 경고 가려짐 · 최대 2.0초 · 건너뛰기 가능). 셸 밖 화면(웹 `Onboarding`)도 같은 오버레이다.
- **앱 실행당 1회.** 웹: `sessionStorage('...:intro-shown')`(같은 탭의 새로고침에서는 재생하지 않음 · 새 탭/새 세션에서는 재생) + try/catch(실패하면 모듈 변수). GUI: 렌더러 모듈 변수(창을 새로 띄우면 재생). 로그아웃→재로그인 등 같은 세션 안 재마운트에서 재생하지 않는다.
- **의존성·자산 0.** 인라인 SVG(JSX) + CSS Modules `@keyframes`. 장면 도형은 `<path>`/`<circle>`/`<ellipse>`/`<rect>` 로 직접 그린다(장면 JSX·CSS 는 [`design/intro-cyber/generate.mjs`](../../design/intro-cyber/README.md) 생성물). 외부 이미지·폰트·Lottie 금지. 파일: 웹 `frontend/src/components/Intro.tsx` + `Intro.module.css` / GUI `gui/renderer/src/shared/components/Intro.tsx` + `Intro.module.css`(복제 · 게이트가 SVG 구조 마커 문자열 일치 확인).

### 4.2 스토리보드 (총 2.0초 · 시계 `t` · 전 구간 입력=건너뛰기)
배경은 **앱의 `--color-bg`**(테마 배경과 동일)다 — 인트로가 끝날 때 배경이 바뀌는 큰 휘도 점프가 없고, 사라지는 것은 "그림"뿐이다.

> ⚠️ **2026-10-27 개정 — 로켓·개미 장면은 Cyber & Fintech 장면으로 교체됐다.** 옛 스토리보드는 `git log` 가 갖는다. 그룹별 키프레임(기준점·시각·이동·크기·회전·투명도·cubic-bezier)의 정본은 [`design/intro-cyber/MOTION.md`](../../design/intro-cyber/MOTION.md) 다.

| 구간 | 장면 |
|---|---|
| **0.00–0.70초 · 지구본** | 홀로그램 지구본(외곽·위선·경선 4개)이 회전하며 커지고(scale 0.4→1 · rotate −30°→0) HUD 링이 함께 나타난다. 경선은 가로 크기(scaleX=\|cos 위상\|)만 변해 자전처럼 보인다(경로 변형 없음). |
| **0.04–0.80초 · 데이터 입자** | 0(고리)·1(막대) 도형 24개가 사방에서 모여 차트 꼭짓점 8개를 만든다(글자 아님). |
| **0.70–1.38초 · 차트** | 꼭짓점 사이 직선 7개가 시작점 기준 확대로 왼쪽부터 차례로 그려진다(우상향 · `stroke-dashoffset` 없음). |
| **1.15–1.75초 · 방패 · 파동** | 지구본 앞 방패 윤곽("안전하게") · 도착점 파동 1회(섬광 아님). |
| **1.85–2.00초 · 페이드인** | 오버레이 opacity 1→0(150ms)로 앱 화면이 드러난다. 2.00초에 언마운트. |

### 4.3 성능·섬광 안전
- 애니메이션은 **`transform`·`opacity` 만**(컴포지터 전용). `filter`/`blur`/`box-shadow` 애니메이션 금지. `will-change` 는 쓰지 않는다(그룹 49개 · 종료 시 오버레이째 제거).
- **섬광 없음:** 반복 애니메이션 0건(`iteration-count: 1`) · 밝기 교번 0 · 파동은 1회 · 배경 점프 0(위 §4.2). 초당 3회 초과 휘도 변화가 구조적으로 불가능하다. 게이트로 `infinite`·`alternate` 문자열 0건을 잰다.
- **3테마:** 색은 전부 토큰 — 두 `index.css` 3테마 블록의 `--intro-globe`(지구본) · `--intro-hud`(HUD·궤도·방패) · `--intro-line`(차트 · 에메랄드) · `--intro-bit`(입자) · `--intro-glow`·`--intro-cap`·`--intro-join`. 컴포넌트에 hex 하드코딩 금지. **엑셀은 평면** — `--intro-glow: none`(번짐 레이어 숨김) · `butt`·`miter`(각진 선 끝·이음).
- 빨강/파랑 상승·하락 의미색(`--color-up/down`)은 **쓰지 않는다** — 빨강 0 · 파랑은 지구본(구조물)에만 · 방향을 가진 차트 라인은 에메랄드. 라이트 지구본 값도 `--color-down` 과 다른 hex 다.

### 4.4 건너뛰기 · 입력 · START
- **[추가 판정] 전 구간(0~2.0초) 오버레이는 입력을 받는다:** **클릭/터치/아무 키**(Esc·Enter·Space 포함) → 즉시 **150ms 페이드아웃**으로 종료. 입력은 **소비**(아래 앱으로 통과시키지 않는다 — 건너뛰려던 클릭이 START/STOP 을 누르면 안 된다). ⛔ `pointer-events:none` 전환(1.2초 입력 개방)은 하지 않는다. 종료(자연·건너뛰기) 뒤 오버레이는 DOM 에서 제거. 따라서 인트로가 조작을 막는 최대 시간은 2.0초이고 건너뛰기로 더 짧아진다.
- 오버레이 `aria-hidden="true"` · 포커스를 가져가지 않는다(키 캡처는 `window` keydown 리스너 1개, 종료 시 해제). 스크린 리더에는 존재하지 않는 것과 같다.
- 이벤트 핸들러 존재는 게이트로 잰다(`G-AT3` ⓓ).

### 4.5 안전 경고와의 공존 — [Q2·Q3 사용자 판정으로 개정]
`live`·안전 경고에 의한 인트로 자동 생략/즉시 종료는 **하지 않는다**(Q3). 헤더도 덮는다(Q2). 남는 안전장치는 §0.1 목록(건너뛰기 · 앱 마운트 비지연 · 세션당 1회 · 종료 후 DOM 제거)이 전부다. 인트로 생략의 유일한 기준은 옵션 '애니메이션 스킵' 이다.

### 4.6 reduced-motion — [사용자 판정 2026-10-19]
인트로 생략은 옵션 '애니메이션 스킵' 하나로 판정한다(`Intro.tsx` 는 `matchMedia`·`prefersReducedMotion` 을 부르지 않는다). OS reduce 는 그 옵션의 **초기값**만 정한다(§0.1 해석). 스킵이면 렌더하지 않는다(정지 프레임 없음). 옵션이 '재생'이면 OS reduce 여도 재생하며, 이를 위해 `Intro.module.css` 의 reduce 예외 블록이 인트로 규칙(`.root`·`.stage`·… 10개 animation + `.leaving` transition)만 `!important` 로 되돌린다 · 건너뛰기의 `animation: none` 은 인라인 `important` 로 그 위에 선다 · 기본 opacity 0 과 예외는 한 쌍이다(예외가 깨져도 오버레이는 보이지 않는 채 JS 타이머(2.0초)로 제거 — 입력 소비도 그때 끝난다).

### 4.7 첫 페인트
오버레이 표시 여부는 **첫 렌더에서 동기 결정**(`useState(() => shouldShowIntro())`)한다 — 앱이 먼저 보였다가 인트로가 덮는 깜빡임을 막는다. 결정 입력은 스킵 옵션·세션 플래그뿐(비동기 데이터 대기 없음).

---

## §5. AT-4 — 차트 그리기 (옵션 · 기본 꺼짐)

### 5.1 방식 — clipPath 좌→우 reveal (stroke-dashoffset 아님 · §1.4)
- 데이터 레이어(`CandleChart`: 거래량·캔들·이평선 `<g>` / `TrackRecordChart`: 곡선 `<polyline>`)만 `<g clip-path="url(#reveal-<id>)">` 로 감싼다. `<clipPath><rect x=0 y=0 width=… height=전체>` 의 **width 를 `requestAnimationFrame` 으로 0→전체**(**3000ms** · ease-out · 2026-10-25 사용자 판정으로 700ms 에서 늘림 — 실물에서 너무 빠름)로 올린다. rAF 가 `ref.current.setAttribute('width', …)` 를 직접 쓴다 — React 상태·재렌더 없음(차트는 이미 호버·줌으로 무겁다). 언마운트·키 변경 시 `cancelAnimationFrame`.
- CSS 대안(`transform: scaleX` + `transform-box: fill-box`)은 `<clipPath>` 내부 변환의 Safari 편차가 있어 **택하지 않는다**(착수 시 Safari 실측으로 CSS 가 안전하면 교체 가능하나 기본은 rAF).
- 성능: 프레임당 속성 1개 갱신 · 레이아웃 무영향 · 약 42프레임. 모바일 OK.

### 5.2 값이 틀려 보이지 않게
- **즉시 표시(애니메이션 없음):** 축 눈금·날짜축·수평선 라벨(HTML overlay) · **손절선·익절선·평단/트리거 기준선**(SVG 안이지만 clipPath 밖 레이어) · 0선 · MDD 선/마커의 라벨 · 현재가/누적 수치 텍스트. 이것들이 "지금 값"의 진실이고 reveal 이 만지지 않는다.
- **그려지는 것:** 캔들/거래량/이평선/곡선뿐. 왼쪽부터 드러나므로 아직 안 그려진 구간은 **빈 것**이지 0 이나 평평한 선이 아니다. y 스케일·축은 reveal 시작 전에 이미 최종값(스케일 변화 애니 없음).
- **카운트업 금지 조항과의 관계:** 숫자·가격·퍼센트 텍스트는 **움직이지 않는다**(표시 값은 첫 프레임부터 최종값). 애니메이션되는 것은 이미 확정된 도형을 가린 마스크 하나의 폭이다 — "흐르는 숫자" 가 아니다. 막대/게이지 너비 보간(U10)은 **여전히 금지**.
- 크로스헤어/툴팁은 reveal 중 비활성(`pointer` 핸들러 early return)해 "아직 안 그려진 봉의 값"을 읽는 일을 막는다(`REVEAL_MS` 동안 · 현재 3초).

### 5.3 재생 조건 — 첫 표시·종목 전환만
- `CandleChart` 에 `revealKey?: string` prop(= `BoardDetail` 이 넘기는 `ticker`)을 더한다. 직전 키는 **상세 패널(`PositionDetailPanel`/`WatchlistDetailPanel`)의 `useRef`** 가 갖고 `ChartBlock` → `CandleChart` → 훅으로 내려간다 — 기간 전환은 `useCandles` loading 으로 차트를 **재마운트**시키므로 차트 안 ref 는 리셋돼 쓸 수 없고(리뷰 차단), 모듈 수준 기억은 탭 복귀에도 남아 쓰지 않는다. **탭을 나갔다 같은 종목으로 돌아오면 패널이 언마운트됐으므로 다시 그린다(사용자 판정 2026-10-19).** **키가 바뀌고 `candles.length > 0` 일 때만** 재생. **60초 폴링으로 `candles` 배열이 갱신돼도 키는 같으므로 재생하지 않는다.** 기간(D/W/M)·줌/팬 변경도 재생하지 않는다(사용자가 반복 조작하는 축 — 매번 그리면 방해).
- `TrackRecordChart`: **마운트당 1회**(데이터 도착 후 첫 유효 곡선에서). 폴링 갱신은 재마운트가 아니므로 재생 0. 탭을 나갔다 다시 들어오면(언마운트→마운트) 다시 그려진다 — "첫 표시"에 해당(§Q6 에서 확인).
- 데이터 없음 / 점 1개(`single`) / 빈 곡선은 reveal 하지 않는다("데이터 없음" 표시는 즉시).

### 5.4 옵션 · reduced-motion
- `motionPrefs.chartDraw()` 가 `'1'` 일 때만 재생(**기본 꺼짐**). 꺼짐이면 `clipPath` 를 만들지 않고 빈 `<g>` 만 남는다(렌더 동일 → 회귀 위험 0).
- `prefersReducedMotion()` 이면 옵션이 켜져 있어도 **무시하고 즉시 표시**. 토글은 disabled 로 표시(§3.4).
- 토글은 `MotionMenu` 의 "차트 그리기"(웹·GUI 동일). 저장은 `localStorage`(try/catch) — 웹 `stock-viewer:chart-draw` / GUI `investment-report:chart-draw`.

---

## §6. AT-2 — 탭 전환

- **방식:** 진입 애니메이션만(§1.3). `TabShell` 의 `.panelInner` 에 `key={override ? 'override' : current.key}` 를 주어 탭 변경 시 새 노드로 마운트 → CSS `@keyframes tabEnter { from { opacity: 0; transform: translateY(var(--motion-tab-shift)) } to { opacity: 1; transform: none } }` 를 `.panelInner` 에 `animation: tabEnter var(--motion-tab-ms) var(--motion-ease) backwards`(= **`both` 아님**: 종료 후 transform 이 남아 `position:fixed` 자손의 기준 박스를 바꾸는 부작용 방지).
- **첫 마운트 면제:** 인트로·앱 최초 표시와 겹치지 않게 `prevActive` ref 로 **최초 렌더에는 클래스를 붙이지 않는다**(탭이 바뀐 렌더에서만 `styles.panelEnter`).
- **게이트 대체:** AT-1 의 G-AT1 ⓕ(두 트리 CSS 전역 `@keyframes`·`animation` 0건)는 AT-2 가 첫 애니메이션을 더하는 순간 깨진다 — **ⓕ → G-AT2 ⓑ 로 대체**한다(`tabEnter` 가 `.panelInner` 계열에만 선언). AT-2 착수 때 ⓕ 를 지운다.
- **크기:** 160ms · 이동 6px · 옵션 토글 없음(작아서 거슬리지 않음 — §Q5). 퇴장 없음.
- **고정 헤더 제외:** 애니메이션은 `.panelInner` 한 요소에만 선언한다. `header`/`banners`/`rail` 셀렉터에 `animation` 0건(게이트).
- **웹 하단 탭 레일(모바일):** 방향성 슬라이드(좌우) 대신 **수직 6px + 페이드**를 택한다 — 레일이 드래그 스크롤 가능한 탭 스트립이라 좌우 이동은 스와이프 제스처로 오해된다. `transform`/`opacity` 만 → 컴포지터 처리, 저사양 폰에서도 프레임 드롭 없음. `fill` 탭(보유·포착 보드: 내부 스크롤)에서도 `.panelInner` 가 높이를 채우므로 애니 중 레이아웃 변경이 없다.
- **reduced-motion:** 전역 블록(§3.1)이 `animation-duration: 0.01ms` 로 사실상 즉시. 별도 분기 불필요.
- **`override`(GUI 설정·전략 관리)** 진입도 같은 규칙(키 `'override'`).

---

## §7. 보류 · 배제

- **AT-5 (보류, 사용자가 원하면 다음):** U5 손절 근접 전이 · U3 체결 새 행 · U7 국면 전환 · U1 포지션 행 추가 — `useChangeFlash` + 비모션 신호(칩·테두리) 쌍. 설계 원문은 `git show 2e01d3f:docs/WORK-2026-10-19-at-motion-review.md` §2~4. 이번 요청에 없다.
- **배제 유지:** U4 현재가 갱신 하이라이트(60초마다 전 종목 → 소음) · U10 막대/게이지 너비 보간 · U2 퇴장 · U11 스피너 pulse.
- **채택으로 전환:** 옛 U8(탭 진입 페이드) → AT-2.

---

## §8. 게이트 초안 (`test-gate` 등록 — 위치·명령은 `docs/COMMANDS.md`)

규약: 소스 grep 과 값 단언을 함께 · 역주입으로 잡히는지 확인 · 실패 판정은 exit code.

- **G-AT1(구현됨 · ⓐ~ⓕ)** ⓐ 두 `index.css` 에 `prefers-reduced-motion: reduce` 블록 존재 · ⓑ 두 `index.css` 의 `--motion-*` 토큰 값 일치 · ⓒ `motionPrefs` 두 벌의 키 접두를 제외한 본문 일치 · ⓓ `prefersReducedMotion` 의 `matchMedia` 부재 시 `true` 반환 단언(값 테스트).
- **G-AT2** ⓐ `StatusBar`·`SafetyBanners`·`HeartbeatBanner`(웹)/`DaemonStatusBar`(GUI)·`TabShell.module.css` 의 `.header`/`.banners`/`.rail` 규칙에 `animation`·`@keyframes` 0건 · ⓑ `tabEnter` 가 `.panelInner` 계열에만 선언 · ⓒ `animation` 선언에 `both`/`forwards` 0건(transform 잔존 방지).
- **G-AT3** ⓐ `Intro.module.css` 에 `infinite`·`alternate` 0건 · ⓑ `@keyframes` 안에 `transform`·`opacity` 외 속성 0건 · ⓒ hex 리터럴 0건(`--intro-*` 토큰만) · ⓓ `Intro.tsx` 에 `keydown`·`pointerdown` 건너뛰기 핸들러 존재 + 입력 소비(`stopPropagation`/`preventDefault`) 존재 + ⛔ `pointer-events: none` 0건(전 구간 입력 소비) + 종료 시 언마운트 · ⓔ `INTRO_MS ≤ 2000` 단언 · ⓕ `App.tsx` 에서 `Intro` 가 `TabShell` 자식 마운트를 조건부로 감싸지 않음(`{introDone && <TabShell` 형태 0건 — 앱 마운트 지연 금지) · ⓖ 외부 `url(http`·`@import`·`<image`·`.png`·`.svg` 파일 import 0건.
- **G-AT4** ⓐ `chart-draw` 기본값 단언(부재 → 꺼짐) · ⓑ `CandleChart`/`TrackRecordChart` 두 벌에 `revealKey` 또는 마운트 1회 가드 존재 · ⓒ `stroke-dashoffset`·`getTotalLength` 0건(non-scaling-stroke 와 충돌) · ⓓ `cancelAnimationFrame` 정리 존재.
- **G-AT4 구현됨(ⓐ~ⓔ):** 훅 `useChartReveal.ts` 두 벌 바이트 동일 · `chartDrawEnabled()`(옵션 AND NOT reduce)가 clip 래퍼의 유일한 입구 · key 가드 · 손절/익절/기준선 clip 그룹 밖 · 그리는 중 크로스헤어 차단 · 값 단언(기본 꺼짐·reduce 무시). **CSS animation/@keyframes 를 쓰지 않으므로(rAF) G-AT2 ⓑ(.panelEnter 1건)는 갱신하지 않는다.**
- **G-AT3 구현됨(ⓐ~ⓗ):** (ⓗ = `runIntro` 값 단언 — 가짜 window·타이머로 타이머 발화→done · 건너뛰기→150ms 교체 · cleanup→리스너 0 · 건너뛴 뒤 꼬리(첫 click/≤500ms) · 입력 소비 · 단축키 비소비 · 옵션만으로 판정. G-AT2 ⓑ 의 Intro 예외는 두 경로 정확 나열 · 경로는 `sep` 무관) `Intro.module.css` 두 벌 바이트 동일 · `Intro.tsx` 는 `PREFIX`·`PERSIST_SESSION` 두 줄만 다름(웹 true=sessionStorage · GUI false=모듈 변수) · SVG 마커(지구본·방패·차트·입자) · 개수(선분 7·꼭짓점 8·입자 24) · 엑셀 평면 3축 · 글자·폰트 0 · `infinite|alternate|both|forwards|pointer-events:none` 0 · `@keyframes` 속성은 transform·opacity(+`animation-timing-function`) · hex 0 · `--intro-*` 6종이 두 `index.css` 3테마에 각각 · 키·포인터 두 핸들러가 입력 소비(캡처 단계) · initializer 순수(표식은 effect — StrictMode 이중 호출) · `<Intro />` 는 화면의 형제(앱 마운트 비지연) · `INTRO_MS ≤ 2000` = CSS 오버레이 길이. **G-AT2 ⓑ 의 "전체 CSS 모션은 .panelEnter 1건" 은 TabShell 파일에 한정하고 `Intro.module.css` 만 예외로 둔다**(그 안은 G-AT3 이 잰다 · 안전 표시·헤더 CSS 모션 0 은 G-AT2 ⓐ 가 그대로 잠근다).
- **구현 메모(AT-3):** 모든 애니메이션이 2000ms 끝까지 덮고 마지막 키프레임이 홀드한다(fill-mode 불필요 · 지연 0 · 2026-10-27 개정 후 전 그룹 `2000ms linear 1`). `.root` 기본 opacity 0 — 애니메이션이 끝난 프레임에 불투명으로 되돌아가는 깜빡임 방지. 건너뛰기는 현재 opacity 를 읽어 인라인으로 고정한 뒤 150ms transition. Ctrl/⌘/Alt 조합 키는 소비하지 않는다(새로고침·창 닫기 보호). (OS reduce 이면 렌더하지 않던 보수적 적용은 사용자 판정으로 철회 — §4.6.) 건너뛴 뒤에도 첫 click(상한 500ms)까지 소비 리스너를 남긴다(느린 탭의 click 누수 방지).
- **G-AT5(의존성 · 구현됨)** 두 `package.json` 에 framer-motion·gsap·lottie·react-spring·animate.css 류 0건(이름 목록 grep).
- **두 트리 동형:** 웹/GUI 파일 쌍 목록을 게이트가 열거해 한쪽만 있으면 실패(옛 `diff` 드리프트 전례).

검증: 웹 `npx tsc --noEmit`, GUI `build:renderer`·`build:main`. 수동: 3테마 × reduce 켬/끔 × 인트로 건너뛰기 × 모바일 Safari 하단 레일.

---

## §9. 사용자 판정 질문 (권고안 포함)

- **Q1. 인트로 길이 2.0초로 확정할까?** — **판정: 승인(2.0초). 추가 판정으로 입력 개방(1.2초)은 폐기 — 전 구간 입력=건너뛰기·소비.**
- **Q2. 인트로를 고정 헤더 아래 본문 영역에만 깔까(권고) vs 화면 전체를 덮을까?** — 권고: **본문만.** 전체를 덮으면 `live` 배지·단절 경고가 인트로 동안 가려져 "늦게 나타나는 안전 표시"가 된다. 대가: 헤더 줄은 인트로 동안에도 보임(상단 얇은 띠).
  - **판정: 화면 전체**(권고 뒤집음 · §0.1)
- **Q3. `live` 모드이거나 안전 경고가 켜지면 인트로 생략/즉시 종료할까?** — 권고: 예(§4.5). 아니라면 헤더 비가림(Q2)만으로 간다.
  - **판정: 옵션 '애니메이션 스킵' 일 때만 생략**(§0.1)
- **Q4. 인트로를 끄는 옵션(`화면 효과` 메뉴)을 둘까? 웹은 새로고침마다가 아니라 세션당 1회로 할까?** — 권고: 둘 다 예. 매 새로고침 재생은 모바일 웹에서 피로를 만든다.
  - **판정: 세션당 1회**
- **Q5. 탭 전환(AT-2)은 옵션 없이 항상 켤까(reduce 제외)?** — 권고: 예(160ms·6px 로 미미함). 거슬리면 `MotionMenu` 에 항목 추가.
  - **판정: 항상**
- **Q6. `TrackRecordChart` 는 탭에 들어올 때마다(마운트마다) 그릴까, 세션 첫 1회만 그릴까?** — 권고: 마운트마다(옵션을 켠 사용자는 그리는 모습을 보려는 것). 소음이면 세션 1회로 좁힌다.
  - **판정: 진입마다**
- **Q7. 차트 그리기 700ms · 좌→우 clip reveal 로 확정할까?** — 권고: 예. → 🔄 **2026-10-25 사용자 판정: 3초(3000ms)로 개정**(AT-4 실물 — 그리기는 정상이나 0.7초가 너무 빠름). (선 끝이 펜처럼 그려지는 `dashoffset` 느낌은 non-scaling-stroke 때문에 불가 — §1.4. 필요하면 차트의 stroke 방식을 바꾸는 별도 판정.)
  - **판정: 승인**
- **Q8. `MotionMenu` 위치를 양쪽 `ThemeToggle` 옆으로 둘까?** — 권고: 예(웹엔 설정 화면이 없고 GUI `SettingsView` 는 `.env` 전용이라 취향 값을 넣으면 책임이 섞인다).
  - **판정: 승인**
- **Q9. 인트로 일러스트(지구·개미 3마리·로켓) 아트 방향 — 단순 평면 실루엣(권고) vs 디테일 많은 그림?** — 권고: 평면 실루엣. 3테마·엑셀 테마 호환, SVG 용량·모바일 성능 모두 유리.
  - **판정: 평면 실루엣**
- **Q10. AT-5(변화 하이라이트)는 이번 범위에서 보류 유지로 확정할까?** — 권고: 예.
  - **판정: 권고대로(보류)**

## 실측 기록 — 실측 대장에서 이관 (2026-10-27)

> 대장 행에 쌓였던 관측 기록 원문이다. **남은 조건은 대장 행이 갖는다** — 여기는 기록이다.

> | `AT-4` | 보유·관심 종목이 생긴 날(국면 무관) · **2026-10-26 효과 메뉴 제거 — 차트 그리기는 항상 재생(켜는 조작 없음)** → 종목 상세 캔들이 왼쪽부터 **3초** 그려짐(2026-10-25 사용자 판정 · 700ms → 3000ms) · 손절/익절선·라벨은 즉시 보임 · 기간(D/W/M) 전환은 재생 없음 · 다른 탭 갔다 복귀하면 재생 · ~~끄면 즉시 표시~~(메뉴 제거로 대상 소멸)(2026-10-19 사용자: 종목 0이라 미확인) · 2026-10-25 사용자(웹 · 028050): 0.7초 그리기 정상 — 너무 빨라 3초로 개정 · ⏳ 3초 빌드 배포 뒤 웹·GUI 재확인(나머지 조건 포함) | [`AT`](WORK-2026-10-19-at-motion-review.md) §5 |
> - ✅ 2026-10-27 사용자: 보유·관심 종목 상세 차트가 **3초**에 걸쳐 그려진다(3초판 첫 확인). 나머지 조건은 대장 행이 갖는다.
> - ✅ 2026-10-27 사용자: 웹·GUI 모두 D/W/M 전환마다 다시 그려진다(개정 판정 반영 빌드 · `b0caa0c`) · 전환 중 영역 깜빡임 없음(`fa81ed8`).
> - ✅ 2026-10-27 사용자: 손절·익절선·라벨은 그리는 동안에도 처음부터 보이고, 다른 탭 갔다 복귀하면 다시 그린다 → **AT-4 실물 전부 통과 · 종결.**
