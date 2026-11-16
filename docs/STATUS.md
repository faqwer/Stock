# 현재 상태 · 최근 작업 이력

> `CLAUDE.md` 에서 분리했다(2026-08-24 · 감량 스펙 B안).
> **언제 여는가** — ① 무엇이 이미 돌아가는지 확인할 때 ② 트리 구조·역할을 알아야 할 때
> ③ **드라이런 테스트를 시작하기 전**(더미 데이터 정리 SQL이 여기 있다) ④ 직전 세션이
> 무엇을 했는지 알아야 할 때.

## 지금 무엇이 돌아가는가

데몬(`paper`) + Supabase 미러 + [배포된 웹 뷰어](https://stock-faqwer.vercel.app/) +
**NSIS 설치본**(리포 없이 혼자 돈다). 웹과 설치본 모두 **실기기 실측을 마쳤다 — 재검증 대상이 아니다.**

모드는 `paper`(KIS 모의)이고 `live` 는 미승인이다.

**아침 3단계가 무인으로 돈다** — 08:00 1단계 · 08:55 데몬 자동 START · 09:03 2단계(데몬 가동 중 KIS 임대 guest · 지연 상한 09:20 · `BG-3`).
`AUTO_TRIGGER_ENABLED = true`(`T6` · 2026-09-22 · `0a54ca6`)이고 ⛔ **끄는 것도 별도 커밋이다.**
🚨 **단 GUI 가 떠 있을 때만이다 — 꺼져 있으면 아무것도 돌지 않는다**(타이머의 주인이 GUI 다).
수동 버튼은 복구 경로로 남아 있다. **장후 정산도 자동이다**(거래일 15:50~22:00 창 · `Y-5`).
**GUI 수명:** 창 X 는 종료가 아니라 **트레이 숨김**이고, 트레이 메뉴 종료는 확인 뒤 **데몬도 함께 내린다**(`AR`).
**PC 시작 시 실행**은 설치본 전용 · 기본 꺼짐 옵션이다(`AS` — GUI 까지만 · 데몬 기동은 별개).
**달력 휴장 평일**에는 09:00~09:03 에 대표 종목 거래량 변화로 실제 개장을 확인하고, 개장이면 경보 + 그날 브리핑·자동 START 를 깨운다(`AW-1`).
**로컬 ↔ Supabase 동기화:** `scripts/sync-state.mjs`(`--check` 대조 · `--sync` 동기화)가 로컬 `state/` 와 Supabase 의 settings·strategies·positions·regime·코어 편성 소비 표식을 맞춘다(`AU-1`~`AU-5` · 기준 `state/sync-base.json` · 포지션은 KIS 잔고로 중재). **장전 1단계 첫 스텝과 장후 자동 패스 끝에서 자동으로 돈다**(`AU-4` · 결과가 1단계를 멈추지 않는다). ⚠️ 이 때문에 "데몬 → Supabase 단방향 push" 는 더 이상 전체 그림이 아니다 — 미러(`engine/mirror`)는 여전히 push 전용이고 pull 은 `sync-state` 하나다.
✅ **아침 자동화는 운영 상태다 (`AG` 종결 · 2026-09-29).** 관측 3거래일(9/23·9/28·9/29)을 마쳤고, 2단계 시세·`apply-plan` 가격 검증은 일시 오류를 1회 재시도한다(`BE`·`BE-2`) · 1단계 지표는 KST 실행일 봉을 뺀 완성봉으로 계산한다(`BD`). 1단계는 KIS 일시 장애면 **마감까지 61초 간격으로 스스로 재시도**한다(`BH` · 2026-09-30). 그래도 최종 실패 텔레그램을 받으면 **09:03 전에** 수동 1단계로 복구한다. 자동 START 성공 알림은 **60초 생존 확인 뒤**에만 온다(`BC`). **다른 PC 에서 데몬이 살아 있으면 기동이 거부된다**(`BB` · `engine/hostGuard.mjs`).

**이행 단계는 전부 닫혔다**(SystemDesign §12) — `0` → `0.5` → `1` Supabase 미러 → `2` 모바일 웹 조회
→ `2.5` 설치본 전환 → `3` 명령 큐·STOP → `4` 전략 테이블화 → `5` 장애 방어. 남은 것은 `live` 승인
스펙과 백로그다. **각 단계 끝에서 시스템이 정합적이었다** — 이 원칙은 앞으로의 작업에도 그대로 적용한다.

## 트리별 역할

- `engine/` — 데몬·리스크 판정·KIS 연동·텔레그램 + `mirror/`(Supabase push 전용) + `sync/`(로컬 ↔ Supabase 동기화 판정 · `AU`). 장중 LLM 0토큰
- `gui/` — Electron 데스크톱 앱. 데몬 제어 + 장전 브리핑·**익일 라인 재배치** 실행 + 로컬 설정(`.env` 편집)
  + 스냅샷 뷰 + 모바일 온보딩 QR + 용어 가이드. **웹 화면의 상위집합이다**(2026-08-25 —
  웹에 있는 화면은 GUI 에도 있다. 새 화면을 웹에 만들면 **같은 세션에서 GUI 에도 만든다**). **`renderer/src/shared/` 가 뷰 컴포넌트를 소유한다**
  (`frontend/src` 를 alias 로 빌려 쓰지 마라 — 두 트리는 목적이 다르다). 런타임 의존성 0 · 번들 의존성은
  `qrcode-generator` 하나. **`npm run electron:build` 로 NSIS 설치본을 만든다**
  (`engine/`·`scripts/`·`supabase/` 가 `extraResources` 로 동봉된다 · 설치 화면 커스텀은 `gui/build/installer.nsh`)
- `shared/` — **두 프런트가 함께 읽는 데이터.** 지금은 `glossary.json`(용어 사전) 하나뿐이다. 리포 루트에
  두는 이유는 트리 결합 없이 공유하기 위해서다 — **코드를 넣지 마라**(넣는 순간 `gui/` 와 `frontend/` 의
  빌드 설정이 얽힌다)
- `scripts/` — 에이전트용 CLI + 장전 룰(`premarket.mjs`) + 동기화(`sync-state.mjs`) + 개장 확인(`market-open-probe.mjs`) + 회귀 테스트 **15종**([`COMMANDS.md`](COMMANDS.md)) + 분석 스크립트(`analysis/` · ⛔ `test-gate` 미등록)
- `supabase/` — 부트스트랩 1회분 + 마이그레이션 v1~v36(데몬이 자동 적용 · 정산의 캔들·Market Pulse push 도 적용한다)
  + `functions/notify-daemon-stale/`(감시자 경보를 텔레그램으로 보내는 Edge Function —
  **배포는 사용자 CLI**, `--no-verify-jwt`)
- `frontend/` — Supabase 읽기 전용 웹 뷰어(Vite + React). 온보딩 · 메인(헤더·국면·일일리스크·보유/포착
  통합 보드·상세·**전략 성과**·**손익 달력**(`CI`)·신호 레이더·운용 원칙) · 로그. **URL 라우팅을 쓰지 않는다**(fragment 를 QR payload 와 매직링크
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

### 전략 탐색 백테스트 `DV`·`DW`·`DX`·`DY`·`DZ` + F 매핑 운영 반영 (2026-11-13~16 · main 반영 PR #16 `ccbf66f` · [기록](WORK-2026-11-13-mapping-prune-account-backtest.md))

통합 계좌 러너·실적 드리프트 도구에 실험 옵션(국면 변형 · 하락장/스윙 가상 전략 · 실적×52주 고가 · 월간 보유 규칙)을 더하고 세 구간(2017~19 · 2020~23 · 2024~26)에서 사전 고정 판정으로 쟀다(분석 도구만 · 매매 경로 0줄 · 호출 0 · company_pc 실행 · 스펙 5건 [archive/](archive/)). **재현된 것은 매핑 정리 F 하나**(하락장 `[]` · 상승 터틀 → 주도주 L1 — 결과를 본 뒤 만든 변형)이고, 국면 완화·하락장 전략 개선·L1 확대·되돌림 스윙 병행·실적×52주 고가 통합 계좌·트립 뒤 월간 보유 규칙은 전부 미재현 · 소액 계좌 월간 보유 종목 수 10 만 채택 후보. **운영 반영(2026-11-16 · 사용자가 GUI 에서 직접 · 코드 0):** mini_pc `settings.json` 14:07:54 저장 확인 — F 매핑 · `core_max_positions` 10 · `downtrend-rs-breakout` active:false. 데몬 14:03 원격 STOP → 14:11 재기동. ⏳ 확인: 11-17 2단계 계획에 빠진 전략 후보 0건 · 12월 첫 재조정 목표 10종목(상위 10 밖 보유는 재조정 매도).

### `DU` GUI 백테스트 탭 (2026-11-13 · main 반영 `720d9f1` · 실물 확인 완료 · 종결 · [스펙](archive/WORK-2026-11-12-du-gui-backtest-tab-spec.md))

GUI 전용 "백테스트" 탭. 국면 4칸 전략 조합(가상 · 운영 `state/` 무접촉)·기간·시작 자금을 골라 `DS` 러너를 보수·낙관 2회 돌리고, 집계 요약(종목별 거래 목록 제외)을 로컬 파일 + Supabase `backtest_runs`(`0037` · RLS on · 정책 0 · GUI 단독 소유)에 실행 1건 = 1행으로 쌓아 표로 본다. 원천은 로컬 관리(git 금지)이고 "KRX 에서 받기" 가 고른 기간 + 선행 17개월의 누락분만 받는다(1클릭 2,000건 · 하루 8,000호출). 실행 시간 차단 없음(사용자 판정) — 기술적 상호 배제만. 메모리: 일반 Node(20+)가 있으면 그것으로 띄워 4GB 제약 해제 · 상한 = 여유 − 2GB(최대 총 75%) · 여유 부족 확인 창 · 실행 중 여유 500MB 미만 연속 3회면 자동 중단. 수집기의 "미게시 최근 거래일을 `[]` 로 영구 저장" 결함도 함께 닫았다. 게이트 `G-DU1`~`G-DU11`. 2026-11-13 추가: 탭에서 원천 폴더 지정(`backtest-settings.json` · 장후 수집기도 같은 폴더) · KRX 재수집 몫 = 한도 10,000 − 운영 예약(725 + 수집기 미실행일 80) − 오늘 장부(데이터 루트 고정 `cache/krx-fetch-ledger.json`) · 전략 선택 `[순위] | [박스]` 끌어서 순서 · 화면 재배치(①원천→②입력→③실행→④결과 · 결과 줄 전체 클릭). 게이트 `G-DU12`·`G-DU13`. ✅ 사용자 실물 확인(2026-11-13): 화면·실행(L1 포함 최대 RSS 5.7GB → 필요 추정 6,144MB)·KRX 실수집·폴더 지정·끌어서 순서·두 PC 누적 표·장후 수집 완료 줄. 장후 수집 줄은 실행 중 / 도중 중단 / 완료 / 실패를 나눠 보인다(`ee2a046`).

