# 현재 상태 · 최근 작업 이력

> `CLAUDE.md` 에서 분리했다(2026-08-24 · 감량 스펙 B안).
> **언제 여는가** — ① 무엇이 이미 돌아가는지 확인할 때 ② 트리 구조·역할을 알아야 할 때
> ③ **드라이런 테스트를 시작하기 전**(더미 데이터 정리 SQL이 여기 있다) ④ 직전 세션이
> 무엇을 했는지 알아야 할 때.

## 지금 무엇이 돌아가는가

데몬 + Supabase 미러 + [배포된 웹 뷰어](https://stock-faqwer.vercel.app/) +
**NSIS 설치본**(리포 없이 혼자 돈다). 웹과 설치본 모두 **실기기 실측을 마쳤다 — 재검증 대상이 아니다.**

**운영은 mini_pc 1대 · 모드는 `live`(실거래) L0 다** — 소액 실측(실계좌 100만 원) · 첫날 2026-12-24 · [스펙](WORK-2026-12-22-live-transition-spec.md).
승인된 것은 L0 뿐이다(자금·PC·한도를 넓히는 것은 새 승인). 모의(`paper`) 운영은 멈췄고 메인 PC 는 무장 해제했다(GUI·데몬을 띄우지 않는다 · 스펙 §2.3).
mini_pc 는 설치본이 아니라 **리포 GUI** 로 돈다 — 배포 = `git pull` + GUI 재시작(`npm start` 가 빌드까지 한다).

**아침 3단계가 무인으로 돈다** — 08:00 1단계 · 08:55 데몬 자동 START · 09:03 2단계(데몬 가동 중 KIS 임대 guest · 지연 상한 09:20 · `BG-3`).
`AUTO_TRIGGER_ENABLED = true`(`T6` · 2026-09-22 · `0a54ca6`)이고 ⛔ **끄는 것도 별도 커밋이다.**
🚨 **단 GUI 가 떠 있을 때만이다 — 꺼져 있으면 아무것도 돌지 않는다**(타이머의 주인이 GUI 다).
수동 버튼은 복구 경로로 남아 있다. **장후 정산도 자동이다**(거래일 15:50~22:00 창 · `Y-5`).
**GUI 수명:** 창 X 는 종료가 아니라 **트레이 숨김**이고, 트레이 메뉴 종료는 확인 뒤 **데몬도 함께 내린다**(`AR`).
**PC 시작 시 실행**은 설치본 전용 · 기본 꺼짐 옵션이다(`AS` — GUI 까지만 · 데몬 기동은 별개).
**달력 휴장 평일**에는 09:00~09:03 에 대표 종목 거래량 변화로 실제 개장을 확인하고, 개장이면 경보 + 그날 브리핑·자동 START 를 깨운다(`AW-1`).
**로컬 ↔ Supabase 동기화:** `scripts/sync-state.mjs`(`--check` 대조 · `--sync` 동기화)가 로컬 `state/` 와 Supabase 의 settings·strategies·positions·regime 을 맞춘다(`AU-1`~`AU-4` · 코어 편성 소비 표식(`AU-5`)은 `EU` 로 소멸 · 기준 `state/sync-base.json` · 포지션은 KIS 잔고로 중재). **장전 1단계 첫 스텝과 장후 자동 패스 끝에서 자동으로 돈다**(`AU-4` · 결과가 1단계를 멈추지 않는다). ⚠️ 이 때문에 "데몬 → Supabase 단방향 push" 는 더 이상 전체 그림이 아니다 — 미러(`engine/mirror`)는 여전히 push 전용이고 pull 은 `sync-state` 하나다.
✅ **아침 자동화는 운영 상태다 (`AG` 종결 · 2026-09-29).** 관측 3거래일(9/23·9/28·9/29)을 마쳤고, 2단계 시세·`apply-plan` 가격 검증은 일시 오류를 1회 재시도한다(`BE`·`BE-2`) · 1단계 지표는 KST 실행일 봉을 뺀 완성봉으로 계산한다(`BD`). 1단계는 KIS 일시 장애면 **마감까지 61초 간격으로 스스로 재시도**한다(`BH` · 2026-09-30). 그래도 최종 실패 텔레그램을 받으면 **09:03 전에** 수동 1단계로 복구한다. 자동 START 성공 알림은 **60초 생존 확인 뒤**에만 온다(`BC`). **다른 PC 에서 데몬이 살아 있으면 기동이 거부된다**(`BB` · `engine/hostGuard.mjs`).

**이행 단계는 전부 닫혔다**(SystemDesign §12) — `0` → `0.5` → `1` Supabase 미러 → `2` 모바일 웹 조회
→ `2.5` 설치본 전환 → `3` 명령 큐·STOP → `4` 전략 테이블화 → `5` 장애 방어. 남은 것은 `live` L0
실측과 백로그다. **각 단계 끝에서 시스템이 정합적이었다** — 이 원칙은 앞으로의 작업에도 그대로 적용한다.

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
- `supabase/` — 부트스트랩 1회분 + 마이그레이션 v1~v39(데몬이 자동 적용 · 정산의 캔들·Market Pulse push 도 적용한다)
  + `functions/notify-daemon-stale/`(감시자 경보를 텔레그램으로 보내는 Edge Function —
  **배포는 사용자 CLI**, `--no-verify-jwt`)
- `frontend/` — Supabase 읽기 전용 웹 뷰어(Vite + React). 온보딩 · 메인(헤더·국면·일일리스크·보유/포착
  통합 보드·상세·**전략 성과**·**손익 달력**(`CI`)·신호 레이더·운용 원칙) · 로그. **URL 라우팅을 쓰지 않는다**(fragment 를 QR payload 와 매직링크
  토큰이 이미 쓴다) — 화면 전환은 상태로 가른다. 빌드는 Vercel 이 한다(푸시가 곧 배포다) — 타입 확인은
  `npx tsc --noEmit`

## 드라이런 파티션 — **모의 체결 52건이 들어 있다 (2026-12-23 분리)** · 더미는 없다(2026-08-26 정리)

**더미를 전부 지웠다.** `fills` 17 · `orders` 17 · `signals` 10 = **44건 삭제**(사용자 요청).
삭제 직후 `positions`·`watchlist`·`signals`·`fills`·`orders` **다섯 테이블 모두 드라이런 0건 ·
실거래 0건**이다. `positions`·`watchlist` 더미는 이 시점에 이미 없었다 — 종전 기재
("positions 3종목 · watchlist 3종목")가 낡아 있었다.

⚠️ **2026-12-23 — 모의 체결 52건을 이 파티션으로 옮겼다**(모의 `daily_risk` 61건은 `paper_archive.daily_risk_20261223` 에 백업 후 제거 · 드라이런 `daily_risk` 14건은 그대로).
`fills` 의 `dry_run=true` 행은 **더미가 아니라 2026-12-24 이전 모의투자 이력**이다 — ⛔ `dry_run` 조건만으로 지우지 마라
(아래 SQL 은 `DUMMY-` 접두사를 함께 걸어 안전하다). 근거·SQL: [L0 스펙](WORK-2026-12-22-live-transition-spec.md) "모의 기록 분리".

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

### `GY`·`GX`·`HB` 앞 체결 섞임 · 남은 잠금 번호 · 종가 매수 — 구현·리뷰·커밋·mini_pc 배포 (2026-12-31 · `36cfd00`·`88e91cd`·`5518426`·`ada3407` · [GY](WORK-2026-12-30-gy-fill-mix-spec.md) · [GX](WORK-2026-12-30-gx-stale-daemon-pid-spec.md) · [HB](WORK-2026-12-30-hb-overnight-engine-merge-spec.md))

`GY` — 주문번호가 있어도 이 주문의 체결일 때만 확정한다. `GX` — 남은 `daemon.pid` 의 번호를 다른 프로그램이 쓰면 시작 시각으로 가려 데몬이 뜬다. `HB` — 종가에 사서 다음 날 시가에 파는 전략(`overnight-close`)을 mini_pc 실계좌에서 2종목·한 종목 10% 로 **켰다**(사용자가 GUI 에서). ⏳ 2027-01-04 = 10시 개장(`GN`)·새 코드 첫 가동 · 01-05 부터 종가 매수 첫 5밤 · 첫 매도 체결일에 수량·체결가 대조. 새 매수만 멈추려면 전략의 활성을 끄거나 `state/NIGHT_STOP` 을 만든다.

### `GV`·`GW` 주문 접수 불명 · 포지션 저장 실패 · 재기동 뒤 매도 수량 원장 — 구현·리뷰·커밋 (2026-12-25 · `1d84abd` · [GV 스펙](WORK-2026-12-24-gv-order-unknown-result-spec.md) · [GW 스펙](WORK-2026-12-24-gw-held-qty-restart-spec.md))

전체 코드 점검(2026-12-24)에서 나온 주문·손절 경로 결함 묶음이다(⛔ 떼어 배포하지 않는다). `GV` — 거부 근거가 없는 주문 응답은 실패가 아니라 **접수 불명**(`pendingOrder.status='unconfirmed'`)이고 체결 조회로 확정한다(재전송 0) · 포지션 저장이 실패하면 메모리로 감시를 잇는다. `GW` — 확정 뒤 매도 수량 원장 = **주문 전 보유 ± 체결**(재기동 뒤 남은 수량의 손절이 "보유 0" 으로 막히던 결함). `G-GV1~9`·`G-GW1~3` · test-gate 1211. ⏳ 첫 주문일·첫 매도 체결일 실물 확인 → 아카이브. 배포 전 코드에서 실제로 났는지는 미확인(mini_pc 로그 확인 = GW 스펙 §5-0). 이어지는 후보 `GX`·`GY` 는 백로그 🗓 `3-05`·`3-06`.
