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
- `scripts/` — 에이전트용 CLI + 장전 룰(`premarket.mjs`) + 회귀 테스트 **14종**([`COMMANDS.md`](COMMANDS.md)) + 분석 스크립트(`analysis/` · ⛔ `test-gate` 미등록)
- `supabase/` — 부트스트랩 1회분 + 마이그레이션 v1~v14(데몬이 자동 적용 · 정산의 캔들·Market Pulse push 도 적용한다)
  + `functions/notify-daemon-stale/`(감시자 경보를 카톡 form-encoded 로 옮기는 Edge Function —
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

### 후보 `E-6` — 3층 주문 가드 잔여 2건 **종결 (`158f4f3` · ⚠️ 리스크 로직 · `test-gate` 444 → 453 · 마이그레이션 0건 · KIS 호출 증감 0회)** (2026-09-14)

스펙은 [`archive/WORK-2026-09-14-e6-order-guards.md`](archive/WORK-2026-09-14-e6-order-guards.md) ·
리뷰 **1회**(차단 **0** · 권고 **4건 전량 반영**) · 역주입 **8건**(전부 `exit code` 판정) ·
화면 변경 0. [`SystemDesign.md`](SystemDesign.md) §4.3 3층이 **4항목 전부 ✅** 가 됐다.

**① 미수 동결 — 결함의 정체는 판정 *순서* 였다.** `ord_psbl_cash < 0` 검사를 `< needed` 뒤에 두면
음수는 **항상** `needed` 미만이라 그 분기에 **영원히 도달하지 않는다.** `classifyCashBlock` 순수
함수가 순서를 소유하고, `MARGIN_DEBT` 면 `entryFrozen` 으로 **신규 진입만** 동결 + 카톡 1건(계좌당
하루 1건). **손절·익절·트레일링·일일손실·EOD 청산은 전부 계속 돈다** — 미수 상태일수록 청산이
필요하다. **당일 해제 없음**(양수 회복이 **반대매매 결과**일 수 있다) · 파일 영속화 없음(재기동해도
음수 현금은 같은 함수에 다시 걸린다 — 영속화가 사는 것은 카톡 1건뿐이고 대가는 3축 확장이다).

**② 매도 가드 — 거부가 아니라 하향이고, KIS 조회는 0회다.** 상한의 원천은 **기동 시 잔고 대조가
이미 받아 온 스냅샷**이고 우리 자신의 확정 체결로만 증감한다(주문 직전 조회는 **손절 hot path** 에
limiter 큐를 얹는다). 파일 100주 / 실잔고 10주에서 **전량 거부하면 팔 수 있었던 10주까지 못 판다**
= 손절을 끄는 선택이라 **clamp** 다. **모르면 통과(fail-open)** — 원장이 `null`(드라이런·조회 실패)
이거나 키가 없으면 거동이 이전과 동일하다. ⛔ 조회 실패를 **빈 `Map`** 으로 두면 "전 종목 보유 0"
이라 **그날 매도가 전멸한다.**

🚨 **권고 반영이 게이트의 실제 구멍을 닫았다.** `sideOf()` 가 두 마커 모두 부재일 때 `'sell'` 로
접혀, `sellQtyGate` 를 `executeSignal` **최상단 무조건 호출**로 옮기는 주입(= **매수에도 클램프**)이
**초록인 채로** 통과했다. 분기 존재 자체를 재는 단언 2건으로 닫고 **그 주입을 8번째 역주입으로**
추가했다. ⚠️ **원 스펙이 한 곳을 놓쳤다** — 하향 수량의 소비처가 3곳이 아니라 **6곳**(매도 로그·
카톡 `sellMessage.qty`·`realizedPnl` 포함)이었고, 안 고쳤으면 4주 나간 매도를 **10주로 읽고**
실현손익이 2.5배로 찍혔다(리뷰가 *"스펙이 틀렸고 구현이 옳다"* 로 판정).

⛔ **되돌리지 말 것 4가지** — ① 음수 검사를 `< needed` 뒤로 ② `heldQty` 기본값 `0`(호출부 누락
1건이 매도 전멸) ③ 매도 가드를 "전량 거부" 로 ④ 상한에 `availableQty`(`ord_psbl_qty`) 사용
(우리 pending 이 다음 매도를 깎는다).

⚠️ **`paper` 에서 `ord_psbl_cash` 가 음수가 되는지는 미확정이다.** 아니라면 미수 경로는 `live`
전까지 실측 불가이고 검증 근거는 `G-E6a` 값 단언 하나다. ⛔ **실계좌에서 일부러 미수를 내지 마라.**

### 후보 `E-7` — 선발 유동성 하한 정직화 **종결 (`f439e35` + 2026-09-14 장후 실측 · 매매 판정 0줄 · 게이트 444)** (2026-09-14)

스펙은 [`archive/WORK-2026-09-14-e7-liquidity-floor.md`](archive/WORK-2026-09-14-e7-liquidity-floor.md).
**필터를 만든 게 아니라 거짓 표기를 지웠다** — 선언만 있던 임계 상수와 출력
`filters.minDailyTradeValueKRW` 를 없앴다.

**장후 실측(§14-3 · KIS 1회성 182회 · 추가 호출 0):** `r = tradeValueRaw / (volumeShares × price)`
표본 **9건 전부 `1e0`**(1.0030~1.1010 · 제외 0 · KOSPI 7 · KOSDAQ 2) → **단위 = 원(KRW).**
`poolSize` 58 · `filteredSize` 9 · `filters` 키 2개. ⚠️ 표본 9건은 문면의 "15건" 에 못 미치지만
(그날 필터 통과가 9건) 판정의 실질은 **만장일치**이고 인접 가설이 **1,000배** 떨어져 있다.

⚠️ **후속 소비 확인은 실행이 아니라 정적 확인으로 닫혔다** — `build-plan` 이 **국면 신선도
게이트에서 exit 1** 이다(`regime.json` 이 2026-08-25 에 멈춘 **의도된 상태** · 우회 플래그 없음).
⛔ **브리핑을 돌려 고치지 마라** · ⛔ **국면과 리스크 파라미터를 지어낸 픽스처로 대체하지 마라**
(실 `regime.json` 은 `DOWNTREND`·`maxPositions: 0` — 날조가 된다). 대신 `build-plan.mjs:1071-1079`
가 후보 파일에서 **`candidates`/`selected` 배열만** 읽고 `filters` 를 읽는 지점이 **없다**는 것과,
리포 전역 소비자 **0건**을 확인했다(잔존 2건은 gitignore 된 `gui/release/` 구 빌드 산출물).

⛔ **이 실측으로 절대 임계를 열지 마라** — **08:30 시점의 시간 의미가 여전히 미측정**이고(후보 `W`
소유) 0이어도 `log10(0+1)=0` 이라 **증상이 어디에도 안 남는다.** 갈라져 나온 후보 → **`AF`**
(`market-indicators.mjs:58` 이 **지수 API** 의 같은 필드를 `tradeValueKRW` 라는 원 단위 가정
이름으로 LLM 에 넘긴다 · **순위 API 실측을 그대로 옮기면 안 된다** · 브리핑 재개 선결).
