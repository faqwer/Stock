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

### 후보 X — Market Pulse 패널 (2026-08-25)

`8b294ef` · `82eaddc` · `ed61f29` · `a8a99a0` — 스펙
[`archive/WORK-2026-08-24-t-x-market-pulse.md`](archive/WORK-2026-08-24-t-x-market-pulse.md) ·
세션 2개 + 사용자 개정 3라운드(끝점·배지·장중 갱신).

**"우리 엔진의 판정" 옆에 "판정의 재료가 된 바깥 상황" 을 놓는 자리다.** KOSPI·KOSDAQ·QQQ 3카드.
매매 판정에는 쓰지 않는다.

- **두 축이 한 카드에 얹힌다** — EOD 20영업일 종가(정산이 하루 1회)와 **장중 5분봉 곡선**(데몬이
  시간당 1회). 오늘 곡선이 있으면 값·등락률·스파크라인이 **함께** 그쪽으로 옮겨간다
- **장중 수집은 데몬 프로세스 안에서 돈다** — KIS rate limiter 가 프로세스 단위라 밖에서 부르면
  손절 감시 시세가 `EGW00201` 로 밀린다. tick 맨 끝인 것은 손절 우선(§6.1) 때문이다
- **트id `FHKUP03500200` 의 `FID_INPUT_HOUR_1` 은 조회 시각이 아니라 봉 간격(초)** 이다.
  `FID_ETC_CLS_CODE` 를 빠뜨리면 rt_cd=2. 5분봉이면 하루 78봉이라 한 응답에 오늘 곡선 전체가 온다
- **마이그레이션 v13·v14** — EOD 와 일중은 축이 달라(하루 1행 vs 78행) 테이블을 나눴다.
  `VITE_APP_MIN_SCHEMA_VERSION` 은 올리지 않았고, 그래서 **웹의 일중 조회는 실패를 삼킨다**
  (던지면 v14 미적용 사용자의 EOD 카드까지 사라진다)
- **스파크라인은 `preserveAspectRatio="none"` 을 쓰지 않는다** — viewBox 를 카드 실폭으로 늘리면
  끝점 원이 타원이 되고 선 기울기가 왜곡된다. `ResizeObserver` 로 실폭을 재서 1:1 로 맞춘다
- **GUI 는 EOD 로컬 파일이 없으면 패널을 통째로 숨긴다.** EOD 는 장후 정산에서만 만들어지므로
  설치 후 첫 정산 전까지는 안 보인다(의도된 동작 · 우회는 `fetch-market-pulse.mjs --no-push`)
- 회귀: `test-supabase-mirror.mjs` 400건 · `supabase-selftest.mjs` 전 항목

**KIS 증분: +3회/일(EOD) + 2회/시간(장중).** limiter 48건/분 대비 손절 감시 잠식 없음.

## 면책

본 문서는 시스템 상태 기록이며 투자 자문이 아니다. 모의투자 성과는 실거래를 보장하지 않는다.
