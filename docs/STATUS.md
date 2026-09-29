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
**GUI 수명:** 창 X 는 종료가 아니라 **트레이 숨김**이고, 트레이 메뉴 종료는 확인 뒤 **데몬도 함께 내린다**(`AR`).
**PC 시작 시 실행**은 설치본 전용 · 기본 꺼짐 옵션이다(`AS` — GUI 까지만 · 데몬 기동은 별개).
**달력 휴장 평일**에는 09:00~09:03 에 대표 종목 거래량 변화로 실제 개장을 확인하고, 개장이면 경보 + 그날 브리핑·자동 START 를 깨운다(`AW-1`).
**설정·전략 동기화:** `scripts/sync-state.mjs`(`--check` 대조 · `--sync` 동기화)가 로컬 `state/` 와 Supabase 의 settings·strategies 를 맞춘다(`AU-1`·`AU-2` · 기준 `state/sync-base.json`).
✅ **아침 자동화는 운영 상태다 (`AG` 종결 · 2026-09-29).** 관측 3거래일(9/23·9/28·9/29)을 마쳤고, 2단계 시세·`apply-plan` 가격 검증은 일시 오류를 1회 재시도한다(`BE`·`BE-2`) · 1단계 지표는 KST 실행일 봉을 뺀 완성봉으로 계산한다(`BD`). ⚠️ **1단계는 아직 KIS 일시 장애 1회에 그날 통째로 실패한다**(9/23·9/29 실측 · 후보 `BH`) — 실패 텔레그램을 받으면 **09:03 전에** 수동 1단계로 복구한다.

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
  (`engine/`·`scripts/`·`supabase/` 가 `extraResources` 로 동봉된다 · 설치 화면 커스텀은 `gui/build/installer.nsh`)
- `shared/` — **두 프런트가 함께 읽는 데이터.** 지금은 `glossary.json`(용어 사전) 하나뿐이다. 리포 루트에
  두는 이유는 트리 결합 없이 공유하기 위해서다 — **코드를 넣지 마라**(넣는 순간 `gui/` 와 `frontend/` 의
  빌드 설정이 얽힌다)
- `scripts/` — 에이전트용 CLI + 장전 룰(`premarket.mjs`) + 동기화(`sync-state.mjs`) + 개장 확인(`market-open-probe.mjs`) + 회귀 테스트 **14종**([`COMMANDS.md`](COMMANDS.md)) + 분석 스크립트(`analysis/` · ⛔ `test-gate` 미등록)
- `supabase/` — 부트스트랩 1회분 + 마이그레이션 v1~v19(데몬이 자동 적용 · 정산의 캔들·Market Pulse push 도 적용한다)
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

### 후보 `BI` — 포착 종목 **캔들 캐시** · **전략 이름 표시** 종결 (`5281c3d` 엔진 + `1edd4fd` 표시 · 마이그레이션 0020 · KIS +0회/일 · LLM +0회/일) (2026-09-29)

스펙은 [`archive/WORK-2026-09-29-bi-watch-candles-strategy-name.md`](archive/WORK-2026-09-29-bi-watch-candles-strategy-name.md).
① 1단계(`screen-candidates`)가 **이미 받은** top 후보 D봉을 `state/candles/<ticker>.json` 에 병합 저장(`cacheDailyCandles` · W·M 보존 · 읽기 실패 무접촉 · pid tmp → rename · 실패는 stderr 1줄 · exit code 불변) — GUI 포착 상세 차트가 장후 정산을 기다리지 않는다. 웹 차트는 그대로 장후(후보 `BJ` 로 보류).
② `watchlist.strategy_key`(0020 · nullable · FK 없음) 를 미러가 **v20 이상일 때만** 싣고, GUI·웹 포착 목록·상세와 **보유 상세 배지**가 `strategyDisplayName` 으로 전략 이름을 보인다(못 찾으면 키 원문).
**실물 확인** 1단계 임시 루트 1회(15종목 기록 · 마지막 D봉 = 전일) · 데몬 재기동 후 GUI·웹 전략 이름 표시 ✅. **남은 것** 08:30 실경로에서 포착 차트가 아침부터 차는지 자연 확인(오늘 08:30 은 수정 전 코드였다).

### 후보 `AG` — 장전 브리핑 **2단계 자동 실행** 종결 (구현 `T1`~`T6` · 활성화 `0a54ca6` · 관측 3거래일 9/23·9/28·9/29 · LLM +0회/일) (2026-09-29)

스펙은 [`archive/WORK-2026-08-12-premarket-two-stage-trigger.md`](archive/WORK-2026-08-12-premarket-two-stage-trigger.md)(결과 요약은 머리말 · 관측 기록은 §8-3).
08:30 1단계(판단) · 09:03 2단계(정규장 체결가로 가격선 · `quoteIsLive = q.open > 0` 단독) · 09:05 자동 START(2단계 점유 시 지연 · 상한 09:20)가 **GUI 만 떠 있으면 무인으로 돈다.**
**관측 결과** — ⓐ 자동 START 지연: 1일차만 ✅(2·3일차는 2단계가 09:05 전에 끝나 미발생) · ⓑ 단계당 텔레그램 1건: 3일 ✅ · ⓒ 편성: 1·2일차 0건 → 3일차(`BD` 이후) **첫 편성 1건**(직접 비교 불가) · ⓔ `plan` mtime 09:03:42(`AN` 전제 확정).
**관측 중 드러나 커밋된 것** `BD` `cb48658` · `BE` `da46966` · `BE-2` `9a0d341`. **남은 것** `AP`(지연이 나는 날 배지 실물 확인 · 사용자 판정으로 남김). **등록** `BH`(1단계 KIS 일시 장애 재시도) · `BG`(브리핑 중 감시 공백) · `W`(후보 풀 확장 스펙).
"관측 기준 코드" 개념은 이 종결로 끝났다 — 다른 후보의 *"관측 중 착수 금지"* 조건은 전부 해제.
