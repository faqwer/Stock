# 현재 상태 · 최근 작업 이력

> `CLAUDE.md` 에서 분리했다(2026-08-24 · 감량 스펙 B안).
> **언제 여는가** — ① 무엇이 이미 돌아가는지 확인할 때 ② 트리 구조·역할을 알아야 할 때
> ③ **드라이런 테스트를 시작하기 전**(더미 데이터 정리 SQL이 여기 있다) ④ 직전 세션이
> 무엇을 했는지 알아야 할 때.

## 지금 무엇이 돌아가는가

데몬(`paper`) + Supabase 미러 + [배포된 웹 뷰어](https://stock-faqwer.vercel.app/) +
**NSIS 설치본**(리포 없이 혼자 돈다). 웹과 설치본 모두 **실기기 실측을 마쳤다 — 재검증 대상이 아니다.**

모드는 `paper`(KIS 모의)이고 `live` 는 미승인이다.

**아침 3단계가 무인으로 돈다** — 08:30 1단계 · 09:03 2단계 · 09:05 데몬 자동 START(지연 상한 09:20).
`AUTO_TRIGGER_ENABLED = true`(`T6` · 2026-09-22 · `0a54ca6`)이고 ⛔ **끄는 것도 별도 커밋이다.**
🚨 **단 GUI 가 떠 있을 때만이다 — 꺼져 있으면 아무것도 돌지 않는다**(타이머의 주인이 GUI 다).
수동 버튼은 복구 경로로 남아 있다. **장후 정산도 자동이다**(거래일 15:50~22:00 창 · `Y-5`).
🔭 **`AG` 관측 3거래일 중 1일차(2026-09-23) 완료** — 확인 항목 5개 중 3개(ⓐⓑⓓ)가 닫혔다.

**이행 단계는 전부 닫혔다**(SystemDesign §12) — `0` → `0.5` → `1` Supabase 미러 → `2` 모바일 웹 조회
→ `2.5` 설치본 전환 → `3` 명령 큐·STOP → `4` 전략 테이블화 → `5` 장애 방어. 남은 것은 `live` 승인
스펙과 백로그다. **각 단계 끝에서 시스템이 정합적이었다** — 이 원칙은 앞으로의 작업에도 그대로 적용한다.

## 트리별 역할

- `engine/` — 데몬·리스크 판정·KIS 연동·텔레그램 + `mirror/`(Supabase 단방향 push). 장중 LLM 0토큰
- `gui/` — Electron 데스크톱 앱. 데몬 제어 + 장전 브리핑·**익일 라인 재배치** 실행 + 로컬 설정(`.env` 편집)
  + 스냅샷 뷰 + 모바일 온보딩 QR + 용어 가이드. **웹 화면의 상위집합이다**(2026-08-25 —
  웹에 있는 화면은 GUI 에도 있다. 새 화면을 웹에 만들면 **같은 세션에서 GUI 에도 만든다**). **`renderer/src/shared/` 가 뷰 컴포넌트를 소유한다**
  (`frontend/src` 를 alias 로 빌려 쓰지 마라 — 두 트리는 목적이 다르다). 런타임 의존성 0 · 번들 의존성은
  `qrcode-generator` 하나. **`npm run electron:build` 로 NSIS 설치본을 만든다**
  (`engine/`·`scripts/`·`supabase/` 가 `extraResources` 로 동봉된다)
- `shared/` — **두 프런트가 함께 읽는 데이터.** 지금은 `glossary.json`(용어 사전) 하나뿐이다. 리포 루트에
  두는 이유는 트리 결합 없이 공유하기 위해서다 — **코드를 넣지 마라**(넣는 순간 `gui/` 와 `frontend/` 의
  빌드 설정이 얽힌다)
- `scripts/` — 에이전트용 CLI + 장전 룰(`premarket.mjs`) + 회귀 테스트 **14종**([`COMMANDS.md`](COMMANDS.md)) + 분석 스크립트(`analysis/` · ⛔ `test-gate` 미등록)
- `supabase/` — 부트스트랩 1회분 + 마이그레이션 v1~v14(데몬이 자동 적용 · 정산의 캔들·Market Pulse push 도 적용한다)
  + `functions/notify-daemon-stale/`(감시자 경보를 텔레그램으로 보내는 Edge Function —
  **배포는 사용자 CLI**, `--no-verify-jwt`)
- `frontend/` — Supabase 읽기 전용 웹 뷰어(Vite + React). 온보딩 · 메인(헤더·국면·일일리스크·보유/포착
  통합 보드·상세·**전략 성과**) · 로그. **URL 라우팅을 쓰지 않는다**(fragment 를 QR payload 와 매직링크
  토큰이 이미 쓴다) — 화면 전환은 상태로 가른다. 빌드는 Vercel 이 한다(푸시가 곧 배포다) — 타입 확인은
  `npx tsc --noEmit`

## 드라이런 파티션 — **비어 있다 (2026-08-26 정리 완료)**

**더미를 전부 지웠다.** `fills` 17 · `orders` 17 · `signals` 10 = **44건 삭제**(사용자 요청).
삭제 직후 `positions`·`watchlist`·`signals`·`fills`·`orders` **다섯 테이블 모두 드라이런 0건 ·
실거래 0건**이다. `positions`·`watchlist` 더미는 이 시점에 이미 없었다 — 종전 기재
("positions 3종목 · watchlist 3종목")가 낡아 있었다.

**드라이런 테스트 전 정리 단계는 지금 필요 없다.** 다시 화면 확인용 더미를 넣는 날 아래를 쓴다:

```sql
-- ★ fills·orders 에도 dry_run 조건을 넣는다. 종전 SQL 은 client_key 만 봐서 실거래
--   파티션을 구조적으로 배제하지 못했다(실측상 걸리는 행은 없었지만 조건을 좁히는 비용이 0이다).
delete from public.fills     where dry_run and client_key like 'DUMMY-%';
delete from public.orders    where dry_run and client_key like 'DUMMY-%';
delete from public.signals   where dry_run and source = 'DUMMY';
delete from public.watchlist where dry_run and source = 'DUMMY';
-- 보유·포착 더미는 **티커가 실보유와 겹칠 수 있다**(실제 체결가를 재활용해 만들기 때문).
-- 그래서 티커가 아니라 rationale 접두사로 지운다 — 티커로 지우면 진짜 보유까지 날아간다.
delete from public.positions where dry_run and rationale like '[화면 확인용 더미]%';
```

**신호 더미는 특히 위험하다** — 신호 레이더가 답하는 질문이 "사지 않은 후보가 어땠나" 인데,
가짜 채점이 섞이면 그 통계가 그대로 거짓이 된다.

## 최근 작업 이력

**직전 2건만 둔다.** 그 앞은 `git log` 와 [`archive/`](archive/) 가 소유한다.

### 후보 `AR` 축 ⓐ — GUI 창 X 를 **트레이 숨김**으로 종결 (`2728701` · `test-gate` **580**(G-AR1 ⓐ~ⓖ) · 마이그레이션 0건 · KIS +0회/일 · LLM +0회/일) (2026-09-23)

스펙은 [`archive/WORK-2026-09-23-ar-tray-hide.md`](archive/WORK-2026-09-23-ar-tray-hide.md).
X 가 앱을 끄던 탓에 창 정리 한 번으로 **08:30·09:03·09:05 무인 실행이 그날 통째로 사라지던** 구멍을 닫았다 — 이제 X 는 숨김이고 GUI(타이머의 주인)는 산다.
트레이 생성 실패 시에는 옛 동작(X = 종료)으로 돌아간다(보이지도 끄지도 못하는 프로세스 금지) · `session-end` 는 숨기지 않는다(Windows 업데이트 재부팅 비차단).

🚨 **리뷰 2회 · 1회차가 `bug:` 차단 1건** — 첫 X 의 안내 플래그 쓰기가 `config.json` 읽기 실패(EBUSY·백신 잠금)를 `{}` 로 받아 덮으면
`dataRoot` 가 지워져 **다음 기동 데몬이 빈 `state/` 로 뜬다**(손절 감시 0). 읽기 실패를 ENOENT 와 그 밖으로 갈라 **후자는 쓰지 않는다**로 닫았다.

⛔ **되돌리지 말 것** — ① `markTrayHintShown` 의 `!ok` 가드 ② 트레이 널 가드가 `preventDefault` 보다 먼저 ③ `window-all-closed` 의 `if (!tray)` ④ `session-end` 의 `quitting = true`.
**실물 확인(2026-09-23 사용자 · 다른 PC).** 5항목 통과 · 트레이 `종료` 후 데몬 생존만 장외라 **미실측**(코드 무변경으로 판정 · 축 ⓑ 가 바꿀 동작).

### 후보 `AQ` — GUI 배치 출력 **마스킹 보관** 종결 (`05b8f58`+`c2b203a` · `test-gate` 538 → **553** · 마이그레이션 0건 · KIS +0회/일 · LLM +0회/일) (2026-09-23)

스펙은 [`archive/WORK-2026-09-23-aq-batch-logging.md`](archive/WORK-2026-09-23-aq-batch-logging.md).
GUI 가 spawn 하는 `premarket`·`settle-day`·`core-monthly`·`rollover` 의 stdout·stderr 가
`logs/<이름>-<KST날짜>.log` 에 **줄 단위 scrub 후 append** 된다 · 날짜 로그는 GUI 기동 시 **30일** 넘은 것을 지운다(이름 기준 · mtime 아님).
🔄 **`AG` 관측 중 사용자 판정으로 앞당겼다** — 관측 2·3일차(9/28~)의 기준 코드는 그 뒤 `AP`(`1fccf38`)·`AV`(`371fb16`)·`AR` ⓐ(`2728701`)·`AR` ⓑ(`3beb4fd`)까지 들어가 **`3beb4fd`** 이다.

🚨 **리뷰 3회 · 2회차가 `secret:` 차단 1건을 실물 재현으로 잡았다.** 64KB 강제 flush 가 **가린 문자열**을 자르면
봇 토큰 숫자 접두부가 먼저 `[숫자 마스킹됨]` 이 되어 이어 오는 `:AAH…` 가 **평문으로 샌다** — 필요한 성질은 멱등이 아니라
**합성 안정성**이다. 원문을 **공백 경계**에서 자르고, 공백 없는 64KB 초과 덩어리는 **통째로 생략**(과잉 마스킹 쪽)으로 닫았다.
같은 축의 기존 결함도 함께 닫혔다 — `scrub` 이 숫자 규칙을 값 대조보다 **먼저** 돌려 봇 토큰 뒷부분이 화면에 남던 순서를 뒤집었다.

⛔ **되돌리지 말 것** — ① 가린 꼬리를 남기는 flush ② `scrub` 순서(값 대조 → 정규식) ③ 마스킹 라벨에 공백·`/`·`@`
④ 텔레그램 자식(`runChild`)에 로그 인자 ⑤ `mtime` 으로 보존 판정 ⑥ `truncate`(같은 날 재실행이 앞 증거를 덮는다).

**실물 확인(2026-09-23 사용자).** `rollover` 3회가 한 파일에 append · `.env` 값 평문 0건 · 기동 시 옛 데몬 로그 6개만 삭제.
