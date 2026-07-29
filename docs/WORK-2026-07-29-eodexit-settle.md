# 작업: eodExit 집행 + settle-day 실현손익 재정의

**시작:** 2026-07-29 · **담당:** trading-engineer → code-reviewer · **크기:** S+S

새 작업을 시작할 때 이 파일을 대체하고 `CLAUDE.md` 최상단 링크를 갱신한다.

---

## 스펙

### #1 — `eodExit` 시초가 청산 집행 (감시 구멍)

**문제.** `scripts/rollover-lines.mjs`가 두 경로에서 `position.eodExit = { reason, scheduledAt: 'NEXT_OPEN' }`을 심지만, `engine/` 전체에 `eodExit` 참조 0건. 데몬이 이 필드를 완전히 무시해 손절선 아래로 종가 마감한 포지션이 익일 시초가 청산되지 않는다. ARCHITECTURE.md §6.4 불변식 절반 미구현.

**구현 지점.** `engine/risk.mjs`에 판정 함수 추가 + `engine/daemon.mjs` 진입 지점 1곳.

**결정 사항 (기획자 확정).**

1. **트리거 시각:** `phase === 'REGULAR'` 첫 tick. `OPENING_AUCTION`은 슬리피지 회피 위해 배제 (§6.3과 일관).
2. **주문 타입:** 시장가 매도. reason 코드: `EOD_LIQUIDATE` (§4.4 기정의).
3. **`eodExit` 필드 제거 시점:** 주문 전송 시. 중복 방지는 기존 `pendingOrder` 가드가 담당.
4. **카톡 사유 문구:**
   - `eodExit.reason === 'STOP_BELOW_CLOSE'` → "장전 손절선 하회 청산"
   - `eodExit.reason === 'STALE_POSITION'` → "보유 장기화 청산"

**불변식.**
- `eodExit`가 설정된 포지션은 `REGULAR` 첫 tick에서 손절·익절 판정보다 **먼저** 처리한다.
- 이미 `pendingOrder`가 있으면 스킵(중복 주문 금지).
- 주문 전송 성공 후에만 `eodExit` 제거. 실패 시 유지해 다음 tick 재시도.

---

### #2 — `settle-day` 실현손익을 `FILL_CONFIRMED` 기반으로 재정의 (데이터 정합)

**문제.** `executor.applyPendingFill`이 `FILL_CONFIRMED` 이벤트에 `realizedPnl`을 정확히 기록하고 데몬은 이를 진실 원천으로 사용(`daemon.restoreRealizedToday`)한다. 반면 `scripts/settle-day.mjs`의 `estimateRealized()`는 이 이벤트를 `continue`로 건너뛰고 BUY 트레이드에서 취득 평단을 재계산하는 근사치 방식. 결과: 대시보드 스냅샷의 `todayRealizedPnlPct`가 데몬 계산값과 어긋나 사용자가 카톡·대시보드에서 다른 손익을 본다.

**구현 지점.** `scripts/settle-day.mjs`의 `estimateRealized()` 재작성.

**결정 사항 (기획자 확정).**

1. **집계 원천:** `FILL_CONFIRMED` 이벤트의 `realizedPnl` 필드를 합산. BUY 트레이드 재계산 로직 제거.
2. **`realizedPnl === null` (체결가 불명) 처리:** 별도 필드 `unpricedSellCount`로 스냅샷에 표시하고 `%` 계산에서 제외. 현재의 낙관치보다 정직한 표기.
3. **분모(`todayRealizedPnlPct`):** 취득원가 합(realizedBase) 유지. 카톡 장후 요약은 계좌 전체(baseEquityKRW) 기준이라 표기 차이 주석 필요.

---

## 검증

1. `node --env-file=.env engine/daemon.mjs --dry-run --once` — eodExit 설정된 이월 포지션이 있는지 시나리오로 확인.
2. 이월 포지션이 없으면 임시 `state/`에 `eodExit` 필드를 심은 fixture로 유닛 확인.
3. `node --env-file=.env scripts/settle-day.mjs --dry-run` — 스냅샷의 `todayRealizedPnlPct`가 데몬의 마지막 로그값과 일치하는지 대조.

---

## 진행 체크리스트

- [x] trading-engineer: #1 `eodExit` 집행 구현 (risk.mjs + daemon.mjs)
- [x] trading-engineer: #2 `settle-day.estimateRealized` 재작성
- [x] trading-engineer: 드라이런 검증 로그 캡처
- [x] code-reviewer: 차단 등급 리뷰 (특히 `idem:` `order:` `stoploss:` `race:`)
- [ ] (조건부) 리뷰 지적 반영 → 재리뷰
- [ ] git-release-manager: 사용자 요청 시 커밋·푸시

---

## 진행 로그

| 시각 | 이벤트 | 비고 |
|------|--------|------|
| 2026-07-29 | 스펙 확정 | trading-planner 판정 결과 반영 |
| 2026-07-29 | #1 구현 완료 | `engine/risk.mjs`에 `evaluateEodExit` 추가 · `engine/daemon.mjs` `maybeHoldingPass`의 손절·익절 판정 앞에 REGULAR 게이트 + pendingOrder 가드 + 전송 성공 시 필드 제거 삽입 · `sellMessage`에 optional `reasonLabel` 추가로 STOP_BELOW_CLOSE/STALE_POSITION 문구 분기 |
| 2026-07-29 | #2 구현 완료 | `scripts/settle-day.mjs` `estimateRealized` 재작성: `FILL_CONFIRMED.realizedPnl` 합산, `unpricedSellCount`로 체결가 불명 건 제외, `realizedPnlKRW`/`realizedBaseKRW` 스냅샷 노출 · `frontend/src/types/snapshot.ts` optional 필드 추가 |
| 2026-07-29 | 검증 통과 | `scripts/test-eodexit-settle.mjs` 11건 통과 · 기존 `scripts/test-gate.mjs` 30건 회귀 없음 · settle-day fixture 실행 결과 계산값 정확(15,000원 / 1.03% / unpricedSellCount=1) · `daemon --dry-run --once` 정상 기동(현재 KST가 CLOSED라 eodExit 경로는 유닛 fixture로 커버) |
| 2026-07-29 | 리뷰 통과 | code-reviewer: 차단 0건. #1 `hasPendingOrder` 가드가 eodExit 판정 앞(daemon L327 → L332)에 위치·전송 실패 시 `removeEodExit` 미호출로 다음 tick 재시도 확인·`continue`로 같은 tick 재평가 차단 · #2 `t.event==="FILL_CONFIRMED" && t.side==="sell"` 필터가 `pendingOrder.side`(소문자) 규약과 일관·null/undefined 건은 realizedBase에도 넣지 않아 % 왜곡 없음 · 주의(WARN) 1건: 시세 폴백 `currentPrice`는 카톡 표기·손익 계산용일 뿐 시장가 주문 자체는 정상 전송(스펙 취지 부합) · 정리(NIT) 2건: `snapshot.ts`의 `Side="BUY"|"SELL"` 대문자 타입과 실 데이터 소문자 불일치(기존 코드, 이번 범위 밖) / `unpricedSellCount>0`이고 `realizedPnlPct===0`일 때 대시보드가 "체결 없음"과 구분 불가(표기 이슈, dashboard-designer 담당) |
