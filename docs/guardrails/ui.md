# 재발 방지 조항 — 화면 — GUI(`gui/`)·웹(`frontend/`)

> 루트 `CLAUDE.md` 에서 옮긴 원문이다(2026-12-06 · 문구 무변경). 괄호 속 후보 ID 가 근거 스펙을 찾는 열쇠다(`docs/archive/` · `git log --grep`).
> 이 파일은 영역별 `CLAUDE.md`(`engine/`·`scripts/`·`gui/`·`frontend/`·`supabase/`)가 `@` 로 불러온다 — **조항을 고치면 여기 1곳만 고친다**(사본 금지).

- ⛔ **전략 탭의 `정원`·`국면 동시보유 상한` 을 `최대`·`국면 상한` 으로 되돌리지 마라 (후보 `AE`).** 정본 소유자는 `OperatingRulesCard` **2벌**이고 `G-Z11 ⓓ` 가 5축으로 잠근다. ⛔ ⓓ 범위에 `gui/main/strategyFile.ts` 를 넣지 마라(`최대 종목 수` 가 살아 있어 ⓓ-1 이 즉시 빨개진다) · ⛔ 맨 `최대` 2글자 0-카운트 금지(흔한 낱말 → 헛빨강).

## 화면 함정 — 전부 실제로 밟았던 것들

- **GUI 재실행 전 기존 Electron을 죽여라.** 단일 인스턴스라 새 프로세스가 조용히 죽고 옛 창이 앞으로 나온다
- **`extraResources`에서 `supabase/`를 빼지 마라.** 빠져도 미러는 조용히 돌아서(`loadMigrations`가 `[]`) 다음 스키마 변경 때까지 아무도 모른다
- **`gui/renderer`에는 `--space-*` 토큰이 없다** — 웹 습관으로 쓰면 padding·gap이 0으로 접힌다. GUI CSS는 rem 직접 값이 컨벤션
- **웹 화면의 가장자리에 고정 요소를 두면 `env(safe-area-inset-*)`를 함께 넣는다.** `frontend/index.html`이 `viewport-fit=cover`라 콘텐츠가 아이폰 홈 인디케이터·노치 **아래까지 간다.** 후보 V 이전에는 고정 요소가 없어 무해했던 부채이고, 하단 탭 레일이 처음으로 밟았다. 폴백값을 반드시 준다(`env(..., 0px)`) — 미지원 브라우저에서 `calc()`가 통째로 무효가 된다
- **모바일 브라우저 문법은 폴백을 앞에 깐다** — `dvh`는 iOS Safari 15.4+이고, **모르는 브라우저는 선언을 통째로 무시한다**(`height: 100vh; height: 100dvh;` 순서로 쓴다). `justify-content: safe center`처럼 Safari 지원이 늦은 키워드는 아예 피한다 — 가운데 정렬은 양 끝 자식의 `margin-inline: auto`가 전 브라우저에서 같게 동작한다
- **안전 표시(`StatusBar`·`SafetyBanners`)는 `TabShell`의 고정 헤더가 소유한다 — 새 탭에는 달지 않는다.** 셸 **밖에** 화면을 만들 때만 직접 단다. `live` 배지와 단절 경고는 어느 화면에서도 사라지면 안 된다
- **용어 사전은 리포 루트 `shared/glossary.json` 한 벌뿐이다 — 트리 안으로 복사하지 마라.** `aka`는 모든 항목에 필수다(선택 필드면 TS 추론이 갈라져 소비자가 컴파일되지 않는다)
- **Vercel 환경변수를 빈 값으로 등록하면 배너가 침묵한다**(`Number('')`이 0). 배포 주소를 바꾸면 **사본 세 곳을 함께 고친다**: `gui/main/qrOnboarding.ts`의 `DEFAULT_WEB_APP_URL` · `.env`의 `WEB_APP_URL` · Edge Function 시크릿 `WEB_APP_URL`
- **웹에서 자식이 드래그를 쓰면 `data-no-drag-scroll` 을 단다.** `useDragScroll` 은 네이티브 리스너라 React 의 `stopPropagation()` 으로 못 막는다 — 합성 이벤트는 root 에 위임돼 조상의 네이티브 리스너가 **먼저** 실행된다
