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
  + 스냅샷 뷰 + 모바일 온보딩 QR + 용어 가이드. **`renderer/src/shared/` 가 뷰 컴포넌트를 소유한다**
  (`frontend/src` 를 alias 로 빌려 쓰지 마라 — 두 트리는 목적이 다르다). 런타임 의존성 0 · 번들 의존성은
  `qrcode-generator` 하나. **`npm run electron:build` 로 NSIS 설치본을 만든다**
  (`engine/`·`scripts/`·`supabase/` 가 `extraResources` 로 동봉된다)
- `shared/` — **두 프런트가 함께 읽는 데이터.** 지금은 `glossary.json`(용어 사전) 하나뿐이다. 리포 루트에
  두는 이유는 트리 결합 없이 공유하기 위해서다 — **코드를 넣지 마라**(넣는 순간 `gui/` 와 `frontend/` 의
  빌드 설정이 얽힌다)
- `scripts/` — 에이전트용 CLI + 장전 룰(`premarket.mjs`) + 회귀 테스트 8종([`COMMANDS.md`](COMMANDS.md))
- `supabase/` — 부트스트랩 1회분 + 마이그레이션 v1~v11(데몬이 자동 적용 · 정산의 캔들 push 도 적용한다)
  + `functions/notify-daemon-stale/`(감시자 경보를 카톡 form-encoded 로 옮기는 Edge Function —
  **배포는 사용자 CLI**, `--no-verify-jwt`)
- `frontend/` — Supabase 읽기 전용 웹 뷰어(Vite + React). 온보딩 · 메인(헤더·국면·일일리스크·보유/포착
  통합 보드·상세·**전략 성과**) · 로그. **URL 라우팅을 쓰지 않는다**(fragment 를 QR payload 와 매직링크
  토큰이 이미 쓴다) — 화면 전환은 상태로 가른다. 빌드는 Vercel 이 한다(푸시가 곧 배포다) — 타입 확인은
  `npx tsc --noEmit`

## ⚠ 드라이런 테스트 전에 지울 것 — Supabase 더미 데이터

**Supabase 드라이런 파티션에 화면 확인용 더미가 남아 있다 — 실거래(`dry_run=false`)는 깨끗하다.**
`fills`·`orders` 체결 17건(`client_key` 가 `DUMMY-` 로 시작) + `watchlist` 6종목 + `positions` 3종목
(2026-08-19 T-1·T-1b·T-1c 실측용). **안 지우면 성과·포착·보유가 전부 섞인다.** Supabase SQL 에디터에서:

```sql
delete from public.fills     where client_key like 'DUMMY-%';
delete from public.orders    where client_key like 'DUMMY-%';
delete from public.watchlist where dry_run and ticker in ('079550','322000','039030','067310','007660','064350');
delete from public.positions where dry_run and ticker in ('005930','000660','035420');
```

## 최근 작업 이력

**직전 2건만 둔다.** 그 앞은 `git log` 와 [`archive/`](archive/) 가 소유한다.

### CLAUDE.md 감량 — B안 (2026-08-24)

스펙 [`archive/WORK-2026-08-20-claude-md-slimming.md`](archive/WORK-2026-08-20-claude-md-slimming.md) §5 에서
사용자가 **B 채택**(하위 `CLAUDE.md` 없이 `docs/` 분리). **19,291자 → 10,955자(43% 감량)** ·
이 문서와 [`COMMANDS.md`](COMMANDS.md) 가 그때 생겼다. 트리별 함정은 **전부 루트에 남기고 문구만 압축**했다 —
분리 문서는 "읽어야 한다는 걸 아는 세션만" 읽는데 함정은 정의상 모르고 밟는 것이라서다.

### 차트 개정 6~9 — 상세 차트 전면 손질 (2026-08-24)

`a8492f9` · `13811f2` · `4d06ce2` · `33ce8d2` — 사용자 실측 개정 4라운드.

- **(6)** 팬은 포인터가 차트를 벗어나면 끝난다(`setPointerCapture` 제거 · 터치는 좌표로 판정) ·
  스크롤이 끝에 닿으면 부모로 넘어간다(`overscroll-behavior: contain` 제거 + `useDragScroll` 이 넘길
  거리를 직접 계산) · **`PriceGauge` 삭제**(차트에 기준선 실선이 들어와 같은 정보를 두 번 보여줬다 ·
  트레일링 실효가는 트레일링 상세의 필드로 옮겼다) · 크로스헤어+툴팁 · 오른쪽 가격축(`niceTicks`) ·
  아래쪽 날짜축. **웹 포착 기준선도 GUI 와 같은 진입 트리거가로 맞췄다 — 마이그레이션 v11
  `watchlist.trigger_price`**(v11 미적용 DB 는 포착가로 접힌다 · **`entry_min_price` 와 겸용 금지** —
  minPrice 는 갭하락 하한선이고 triggerPrice 는 기준가다).
- **(7)** 줌이 `viewBox` 를 좁히면 x·y 가 **함께** 커져 캔들이 세로로 늘어나고 가격/거래량 높이 비율까지
  달라졌다. 이제 `viewBox` 는 `0 0 600 200` **고정**이고 확대는 **보이는 봉 수를 줄이는 것**이다 —
  가로로만 넓어지고 y축은 보이는 구간의 고가·저가로 매번 다시 잡힌다. 상태 `{count, offset}` 의
  **`offset` 은 오른쪽 끝에서 떨어진 봉 수**라 폴링으로 봉이 늘어도 최신에 붙어 있는다. `PAD` 6→10.
- **(8)** 크로스헤어 가로선이 포인터 y 를 따라다녀 아무 가격이나 가리켰다 → **그 봉의 종가**에 스냅
  (`CandleRect.closeY` — 몸통 좌표에서 역산하면 도지봉의 최소 1px 보정 때문에 어긋난다).
- **(9)** **차트 드래그를 부모가 채갔다** — 상세 패널의 `useDragScroll` 이 pointerdown 을 받아
  `setPointerCapture` 를 잡는 순간 차트가 pointermove 를 잃었다. **React 의 `stopPropagation()` 으로는
  못 막는다** — `useDragScroll` 은 네이티브 리스너라 root 에 위임된 React 합성 이벤트보다 **먼저**
  실행된다(한 번 헛짚었다). 소유권은 `data-no-drag-scroll` 표식으로 가른다. **GUI 상세 팝업은 배경
  클릭으로 닫지 않는다**(차트를 끌다 포인터가 패널 밖에서 떨어지면 창이 통째로 닫혔다 · 닫기 버튼과 Escape 만).

회귀 64건(캔들 · 32케이스 × 2사본) + 305건(미러).
**3테마·모바일·터치 실측까지 사용자 확인 완료 — 재검증 대상이 아니다.**

---

## 면책

본 문서는 시스템 상태 기록이며 투자 자문이 아니다. 모의투자 성과는 실거래를 보장하지 않는다.
