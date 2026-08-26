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

### 후보 P — 전제 셋이 전부 무너져 닫혔다 (2026-08-26 · **코드 변경 없음**)

`b97a543` — 스펙 [`archive/WORK-2026-08-26-p-gui-quote-ipc.md`](archive/WORK-2026-08-26-p-gui-quote-ipc.md).
사용자 결정: *"코드 없이 닫는다"*.

백로그는 *"GUI 상세의 현재가는 스냅샷 기준값이라 KIS 를 IPC 로 불러야 한다"* 고 적었다.
**착수 전 실측에서 세 전제가 전부 무너졌다.**

- **① "스냅샷 기준값이다" → 거짓.** 후보 P 의 범위 축소는 2026-08-24 에 쓰였고 **그 다음 날**
  S4(GUI↔웹 동등화)가 GUI 보드를 `snapshot.json` → Supabase 로 갈아치웠다. `gui/main/board.ts`
  머리주석이 그 교체를 직접 말한다. 지금 값은 **데몬이 KIS 에서 받아 미러로 올린 장중
  실시간**이고 지연은 **보유 ~72초 · 관심 ~122초**(10초/60초 폴링 + 미러 2초 + GUI 60초).
  화면 STALE 임계가 **5분**이라 애초에 "신선" 구간이고, 넘으면 보유·관심 양쪽 다 마지막
  갱신 시각을 함께 띄운다
- **② 차트 축 → 이미 T-1d 로 닫힘** (백로그도 인정하던 부분)
- **③ "데몬과 같은 rate limiter 공유" → 구조적으로 불가능.** `engine/kis/limiter.mjs` 의
  토큰버킷은 **모듈 in-memory 상태**라 프로세스 경계를 못 넘고 GUI main 과 데몬은 별개
  프로세스다. 별도 limiter 는 예산 0.8건/초(2026-07-29 실측값)를 넘겨 `EGW00201` 을 내고,
  `daemon.mjs:745` 의 `if (!q) continue` 가 **그 tick 의 손절 판정을 통째로 건너뛴다** —
  로그도 예외도 없다. **얻는 것 ≤72초, 대가는 손절 감시 유실**이라 사다리 첫 칸에서 걸린다

**대신 불변식 2건을 `test-gate` 에 잠갔다** — "`gui/main` 의 `fetch` 는 Supabase REST 뿐이다" ·
"`gui/main` 은 `kis` 를 import 하지 않는다". **회귀 테스트가 아니라 감시다.**
위반 파일을 실제로 넣어 **빨간불을 확인한 뒤 지웠다** — 통과만 보고 끝내면 정적 검사는
조용히 아무것도 안 잡을 수 있다.

**실측 중 확인한 별건은 등록하지 않았다.** 관심종목 `last_price` 갱신(`markWatchPrice`)이
신규 진입 루프 안에 있어 15:15 이후·트립·동결·계획 없음 상태에서 멈추지만, 같은 STALE
표시가 `last_price_at` 기준으로 덮고 있고 그 구간은 정의상 진입하지 않는다.

**검증:** test-gate **163건 통과**(신규 2건).


### O-3 — 실측으로 전제가 반박돼 닫혔다 (2026-08-26 · **코드 변경 없음**)

`23183a2` — 스펙 [`archive/WORK-2026-08-26-o3-process-tree-kill.md`](archive/WORK-2026-08-26-o3-process-tree-kill.md).

백로그는 *"타임아웃이 걸리면 `premarket.mjs` 만 죽고 `spawnSync` 손자는 Windows 에서 계속
돈다"* 고 적었다. **착수 전 실측에서 세 조건 모두 재현되지 않았다** — 부모 `node` · 부모
`node` + `detached`(콘솔 그룹 가설 배제) · **부모 `electron.exe` + `ELECTRON_RUN_AS_NODE`
(실제 경로와 같은 조합)**. 손자가 **뜨자마자** 표식을 쓰고 **3초 뒤** 두 번째 파일을 쓰게 해
확인했다: 첫 표식은 있고 두 번째는 없다 — **손자는 떴고 부모와 함께 죽었다.**

`killTree`(win32 `taskkill /T /F`)를 실제로 구현해 테스트까지 통과시킨 뒤 **되돌렸다.**
`spawn` 의 `timeout` 옵션을 자체 타이머로 **대체**하는 일이라 순수 추가가 아니다 — 타이머
해제 책임 · `taskkill` 실패 대비 하드 폴백(없으면 **GUI 버튼이 영원히 도는 중으로 남는다**) ·
`/F` 가 `rollover.pid` 해제 훅을 건너뛰어 **O-5 의 나이 상한에 기대는 새 의존**이 생긴다.
막을 것이 없는 상태에서 검증 책임만 늘어난다.

**대신 불변식을 `test-gate` 에 잠갔다** — "타임아웃 뒤에는 아무것도 남지 않는다".
현행(=종전) 구현에서 통과하며, **사유 문구는 검사하지 않는다**(구현이 고르는 것이다).
관측이 바뀌는 날 빨간불이 켜지고, 그때 스펙 §2 의 설계를 그대로 꺼내 쓴다.

**검증:** test-gate **161건 통과**(신규 2건) · GUI `build:main` 통과.


## 면책

본 문서는 시스템 상태 기록이며 투자 자문이 아니다. 모의투자 성과는 실거래를 보장하지 않는다.
