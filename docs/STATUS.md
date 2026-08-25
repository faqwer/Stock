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

## ⚠ 드라이런 테스트 전에 지울 것 — Supabase 더미 데이터

**Supabase 드라이런 파티션에 화면 확인용 더미가 남아 있다 — 실거래(`dry_run=false`)는 깨끗하다.**
`fills`·`orders` 체결 17건(`client_key` 가 `DUMMY-` 로 시작) + **`signals` 10건**
(`source='DUMMY'` · 2026-08-24 T-3 실측용) + **`positions` 3종목 · `watchlist` 3종목**
(2026-08-25 통합 보드 레이아웃 확인용 · `rationale` 이 `[화면 확인용 더미]` 로 시작한다).
**안 지우면 성과·포착·보유·신호 채점이 전부 섞인다.** Supabase SQL 에디터에서:

```sql
delete from public.fills     where client_key like 'DUMMY-%';
delete from public.orders    where client_key like 'DUMMY-%';
-- 2026-08-19 T-1 실측 잔재(이미 비어 있을 수 있다)
delete from public.watchlist where dry_run and ticker in ('079550','322000','039030','067310','007660','064350');
delete from public.positions where dry_run and ticker in ('035420');
-- 2026-08-25 통합 보드 레이아웃 확인용 — rationale 로 식별한다(실보유와 티커가 겹친다)
delete from public.positions where dry_run and rationale like '[화면 확인용 더미]%';
delete from public.watchlist where dry_run and source = 'DUMMY';
delete from public.signals   where dry_run and source = 'DUMMY';
```

**보유·포착 더미는 티커가 실보유와 겹친다**(005930·000660·207940 등 — 실제 체결가를 재활용해
현실적인 화면을 만들었기 때문이다). 그래서 티커가 아니라 **`rationale` 접두사와 `source='DUMMY'`
로 지운다.** 티커로 지우면 나중에 진짜 보유가 생겼을 때 그것까지 날아간다.

**신호 더미는 특히 위험하다** — 신호 레이더가 답하는 질문이 "사지 않은 후보가 어땠나" 인데,
가짜 채점이 섞이면 그 통계가 그대로 거짓이 된다. 드라이런 채점 테스트(`track-signals.mjs
--dry-run`) 전에 반드시 지운다.

## 최근 작업 이력

**직전 2건만 둔다.** 그 앞은 `git log` 와 [`archive/`](archive/) 가 소유한다.

### 후보 V — 웹·GUI 반응형 탭 재배치 (2026-08-25)

`db937ab` — 스펙
[`archive/WORK-2026-08-25-responsive-tabs.md`](archive/WORK-2026-08-25-responsive-tabs.md) ·
사용자 지시 3라운드(탭 구성 → 폭·면책 → 레일 조작·디자인).

**세로 스택이 끝났다.** 고정 헤더 + 탭 레일 + 스크롤 패널 — 넓은 화면(≥1024px)은 좌측 세로
레일, 좁은 화면은 하단 가로 레일. 탭 6개(웹) / 7개(GUI · `제어` 추가).

- **안전 표시가 구조로 보장된다** — `StatusBar`·`SafetyBanners` 를 `TabShell` 의 고정
  헤더가 소유한다. 탭이 늘어도 빠뜨릴 방법이 없다. `Logs` 는 자체 헤더를 잃고 탭 패널이
  됐다(props 4개 소멸). **셸 밖에 새 화면을 만들 때만 직접 달면 된다**
- **스냅샷 종속이 끊겼다**(GUI) — 예전 `{data && <main>…}` 은 정산 전이면 Supabase 기반
  카드까지 통째로 감췄다. 이제 매이는 탭은 `현황` 하나다
- **전략 관리가 탭이 됐다**(GUI) — 헤더 버튼 제거. `StrategiesView.onClose` 는 선택 prop
  (탭 안에는 돌아갈 자리가 없다). 설정만 헤더에 남는다 — 온보딩이 강제로 여는 화면이라
  탭 밖이어야 한다
- **폭 상한 제거 · 패딩만 반응**(0.75 → 1 → 1.5rem). 보드는 `fill` 로 패널 높이를 끝까지
  쓴다: `min(82vh,54rem)` → `height:100%`(옛 값은 헤더 높이를 모르는 채 뷰포트를 쟀다).
  리스트 폭은 `clamp(16rem,22%,22rem)` 고정 — 남는 폭은 전부 상세가 가져간다
- **스크롤바를 전역에서 감췄다** — 기능은 그대로(휠·터치·키보드). 막대가 유일한 단서였던
  레일에는 `useRailDrag`(축 자동 판정 · 5px 임계 · 드래그 후 click 삼킴)를 붙였다.
  `--scrollbar-*` 토큰 3종은 3테마 원문이라 남겨 뒀다
- 좁은 화면 레일은 `justify-content: safe center` — **`safe` 가 없으면 넘치는 순간 시작
  부분이 잘려 첫 탭에 닿을 수 없다**
- 면책 문구는 탭마다 반복하지 않고 `운용 원칙` 탭에 한 번만

**KIS 호출 증분 0 · LLM 0 · 새 의존성 0.**

### GUI ↔ 웹 화면 동등화 (2026-08-25)

`949cd0e` · `f9beb59` · `f5a8716` · `9780801` · `c00ed93` — 스펙
[`archive/WORK-2026-08-25-gui-web-parity.md`](archive/WORK-2026-08-25-gui-web-parity.md) ·
사용자 결정 3건(원칙 · Supabase 통일 · 오버레이 제거).

**GUI 는 웹 화면의 상위집합이다.** 웹은 밖에서 읽는 자리, GUI 는 데몬 조작 + 웹에 있는 화면
전부. **웹에 새 화면을 만들면 같은 세션에서 GUI 에도 만든다** — 안 그러면 이 작업이 반복된다.

- **S1~S3 은 없던 화면을 더했다** — 운용 원칙 · 일일 리스크 · 신호 레이더 · 전략 성과(+하위 4개)
- **S4 는 있던 화면을 바꿨다** — 스냅샷 기반 4개 섹션(보유·오늘 체결·오늘 주문·포착)이
  통합 보드 하나로. 셋이 "장후 기준" 이라 장중에는 오늘을 말하지 못했고, **포착 종목의
  현재가는 로컬 파일에 아예 없었다**(데몬이 미러에만 밀어 올린다)
- **GUI 도 Supabase 를 읽는다**(`gui/main/supabaseRead.ts`) — 로컬 파일은 "다음 기동부터
  적용될 값", 미러는 "지금 매매에 쓰이는 값" 이라 **의미가 다르다.** 의존성 0(`fetch`) ·
  main 전용 · 읽기 전용 · 서비스 롤 키는 그 파일을 벗어나지 않는다(번들 JWT 0건 확인)
- **`daily-risk.json` 으로는 안 된다** — 파일에는 기준자산·현금뿐이고 실현손익·진입횟수·
  한도도달은 데몬 메모리에서 미러로 바로 나간다. 로컬 경로로 갔으면 S2 에서 막혔다
- **복제 함정 두 개**: 웹 CSS 의 `--space-*` 는 GUI 에 없어 padding·gap 이 0 으로 접힌다 ·
  `panels.module.css` 공용 시트도 없어 카드마다 필요한 클래스를 자기 CSS 로 합쳐야 한다
- **`trailing_stop` jsonb 는 camelCase** — 컬럼명은 snake_case 지만 값은 엔진이 쓴 객체 그대로
- **`in.(...)` 은 URL 길이 상한(~8KB)에 걸린다** — `ORD_CHUNK=200`. 안 자르면 414 로 죽고
  그 실패가 삼켜져 전 건의 사유·전략이 빈다
- 죽은 컴포넌트 6종 제거(`PositionList`·`PositionCard`·`FillLog`·`TradeLog`·`WatchlistPanel`·
  `StockDetail`) · `useDragScroll` 은 옮기지 않았다(모바일 터치용 · GUI 는 데스크톱)

**KIS 호출 증분 0 · LLM 0 · 새 의존성 0.** 전부 이미 있는 데이터를 읽는다.

## 면책

본 문서는 시스템 상태 기록이며 투자 자문이 아니다. 모의투자 성과는 실거래를 보장하지 않는다.
