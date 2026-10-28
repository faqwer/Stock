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
- `supabase/` — 부트스트랩 1회분 + 마이그레이션 v1~v34(데몬이 자동 적용 · 정산의 캔들·Market Pulse push 도 적용한다)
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

### 화면 — **글라스 · 배경 효과 · 탭 전환** (2026-10-28 · `9b78fcb` · `d69ae3c` · `28d453b` · `2f0504c` · `d4e094e` · `b832220` · 스펙 없음 · 화면 계층만)

사용자 *"AI스럽지 않게"* 진단에서 시작. ① 카드 토큰(`--color-surface-card` 등) · 보유 목록 `⚠ 손절선 없음` 칩 · 요약 줄 손익 색(같은 특이도 덮어쓰기 결함) · 웹 원격 제어 한 줄. ② **배경 효과 `Ambient`** — 인트로 마지막 장면을 이어받는 반복 배경(생성기 `design/intro-cyber/generate.mjs` 가 같은 키프레임에서 생성 · 반복 시작값 = 인트로 t=2000) + 블러 유리 카드(라이트·다크 · 엑셀 없음). **웹은 항상 켜짐 · GUI 는 설정 탭 `배경 효과`**(사용자 판정 · mini_pc 는 끔). 인트로가 걷히면 장면 펌핑(1→2.09→1.9) · 정점 이후 셸 전체(헤더 포함 — 사용자 판정 · 대가로 안전 표시가 인트로 뒤 ~1.1초 늦게 다 보인다 · 그동안 입력 차단)가 0.8·투명→1로 진입. ③ **탭 전환** — 옛 화면 0.2초 사라짐(DOM 복제 `ExitSnapshot`) → 새 화면 0.3초(옆 레일 가로 · 아래 레일 세로) · 차트는 진입이 끝난 뒤 그린다. ④ `code-reviewer` 차단 0 · 권고 7 전부 반영 + 리뷰가 놓친 GUI 전략 모달 위치 결함(블러 카드 = `position:fixed` 기준 상자 → body 포털). ⑤ 사용자 보고 2건: 다크 탭 전환 끝 깜박임 — **조상 opacity < 1 이 backdrop-filter 를 끊는다**(재현: 줄무늬 대비 7.4→28.2) → 켜짐이면 컨테이너는 이동만, 투명도는 유리 요소가 `--glass-fade` 로 스스로 · 라이트 유리감 — 카드 0.6 + 그 상태에서만 글자·의미색 한 단계 진하게. 글자 대비는 전부 화면 픽셀 실측 ≥ 4.5:1(카드 · 헤더 · 레일 · 라이트·다크). 게이트 `G-AT7`·`G-AT7 ⓑ` 신설 · `G-AT1 ⓑ`·`G-AT2 ⓑ`·`G-AT4 ⓔ` 갱신 · 역주입 다수 · `test-gate` 1064건(Linux O-3 1건 기준선). ✅ **실물 2026-10-28** — 웹·GUI 사용자 확인(mini_pc 배경 효과 끔 상태 정상).


### 실측 종결 3건 — `DA` · `CU` · `CN` (2026-10-28 · `7a0d8c9` · `9ad80d2` · `cea2e6f` · 문서만)

10-28 하락장 거래일 mini_pc 텔레그램·`trades.jsonl`·데몬 로그(읽기 전용 회신)로 판정. **`DA`** — `028050` 보유 상한 청산이 주문(09:00:04 · 체결가·손익 없음) → 체결(09:01:11 · 63,000×16 · +11,200원) 두 통 · `FILL_CONFIRMED` 일치 → [아카이브](archive/WORK-2026-10-27-da-sell-order-fill-notify.md). **`CU`** — `downtrend-rs-breakout` 2건 계획 트리거 = `ceilToTick(KRX 시가 + 전일 레인지×0.5)`(`028050` 63,000→64,900 · `000100` 80,100→81,200) · skip·*maxPrice 초과* 0 · ⚠️ 대조 시가는 **KRX 단독** — 네이버 시세는 KRX+NXT 통합이라 `000100` 시가가 79,600(NXT 프리마켓)으로 보였다 → [아카이브](archive/WORK-2026-10-21-cu-lw-open-based-plan.md). **`CN`** — ④ 트리거 상향 로그는 `CU` 이후 구조적으로 안 나와 대상 소멸 · ⑥ `active:false` 날은 **발생 시 확인**(사용자 판정 · 끄면 M1-S 관측이 멈춘다 · 대장 ⑤) → [아카이브](archive/WORK-2026-10-20-cn-downtrend-rs-breakout.md). 그 밖에 `M` M1-S 6/10 · 대장 `BG` M1·M2·M6·`CL` 에 *"DOWNTREND 날은 익일 시가 청산으로 09:03 보유 0 — 측정 불가"* 조건 기록. `000100` 09:03·09:17 지정가 미체결 0주 확정 → 09:32 재주문 → 09:34 12주 체결(이중 매수 없음 · KIS 보유 12주 사용자 확인).
