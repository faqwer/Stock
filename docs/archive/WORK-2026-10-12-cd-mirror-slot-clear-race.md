# 후보 CD — 미러 드레인이 전송 중 들어온 새 값을 지운다

> **상태:** ✅ 완료 2026-10-12 (구현·리뷰 차단 0 · test-gate 860 · test-supabase-mirror 555 · 20회 반복 0 실패 · 실물 확인 없음 = 커밋으로 종결) · 크기 XS · 표시 축(매매 판정 무변경 · 엔진 `engine/mirror/index.mjs` 만)
> 담당: `trading-engineer` → `code-reviewer`. 계기: `CB` 리뷰 권고(`G-BT1 ⓔ` 간헐 빨강의 본체).

## 1. 사실 (2026-10-12 코드 실측)

`drainOnce` 는 슬롯 값을 `await` 로 보낸 **뒤** 슬롯을 비교 없이 비운다. `mark*()` 는 동기 함수라
그 await 사이에 새 값을 슬롯에 넣을 수 있고, 그 새 값이 지워진다.

| 위치 | 패턴 | 유실 결과 |
|------|------|-----------|
| `strategies`·`settings`·`positions`·`watchlist`·`regime`·`dailyRisk` 슬롯 | `await upsert(...)` → `state.slots.X = null` | 다음 `mark` 까지 원격이 옛 값. `regime`·`dailyRisk` 는 데몬 메모 키 때문에 **키가 바뀔 때까지 재전송 없음** |
| `watchPrices` (Map) | `await patch(ticker)` → `pending.delete(ticker)` | 그 사이 `markWatchPrice` 가 같은 티커에 넣은 최신가가 지워진다 |
| `tradesDirty` 플래그 (`pushTrades`) | 파일 판독 → `await insert` → `tradesDirty = false` | 그 사이 `markTrades` 신호가 지워져 새 체결이 다음 `markTrades` 까지 원격에 안 간다(커서 기반이라 영구 유실은 아님) |

`heartbeat` 슬롯은 비우지 않으므로(병합만) 대상 밖. `logQueue` 는 앞에서 `splice` 하고 새 항목은 뒤에 붙으므로 안전.

## 2. 규칙

- **R1. 보낸 것과 같을 때만 비운다.** 각 슬롯은 await 전에 참조를 잡고(`const sent = state.slots.X`), 성공 뒤
  `if (state.slots.X === sent) state.slots.X = null`. 모든 `mark*` 가 슬롯을 **새 객체로 교체**하므로(`index.mjs` 437·448·476·483·510·524행) 참조 비교가 정확하다.
  ⛔ 깊은 비교·직렬화 비교 금지(불필요 · 비용).
- **R2. `watchPrices`** — 반복에서 항목 참조를 잡고 `if (pending.get(ticker) === entry) pending.delete(ticker)`.
  포착가(`captured_price`)·신호 이력 블록은 무변경(포착가는 비어 있을 때만 채우므로 최신가 유지와 무관).
  `pending.size === 0` 일 때만 슬롯을 비우는 기존 줄 유지.
- **R3. `tradesDirty`** — 판독 **전에** 내린다(`state.tradesDirty = false`). 전송이 던지면 `true` 로 되돌리고 다시 던진다
  (기존의 실패 = 다음 주기 재시도 · `failStreak` 계약 유지). 파일 손상·커서 최신 갈래는 현행대로 `false`.
- **R4. 실패 경로 무변경.** 던지면 슬롯이 남아 다음 드레인이 재시도한다(기존 계약). positions 의 `BT` 삭제 필터·순서(strategies·settings 가 positions 앞 · watchPrices 맨 끝)는 그대로.
- ⛔ 슬롯 큐잉·버전 번호 도입 금지(코얼레싱 = 최신 1건이 설계다 · 머리 주석).

## 3. 게이트 (`test-supabase-mirror`)

- **G-CD1** 슬롯 R1 — 스텁이 `regime` upsert 응답을 지연시키는 동안 `markRegime(d2)` → 응답 뒤 다음 드레인이 `d2` 를 보낸다. 같은 방식으로 `positions`·`dailyRisk` 중 최소 1개 추가.
- **G-CD2** `watchPrices` R2 — 같은 티커 patch 지연 중 새 가격 mark → 다음 드레인이 새 가격을 patch 한다.
- **G-CD3** `tradesDirty` R3 — insert 지연 중 `trades.jsonl` 에 줄 추가 + `markTrades` → 다음 드레인이 그 줄을 보낸다 · insert 실패 시 플래그가 남아 재시도한다.
- **G-CD4** (`test-gate` 소스) — `drainOnce` 본문에 무조건 `state.slots.(strategies|settings|positions|watchlist|regime|dailyRisk) = null` 0건(함수 경계는 진짜 줄바꿈 · CRLF 주의).
- 기존 `G-BT1 ⓔ` 는 이 수정 뒤 **반복 20회 0 실패**를 확인한다(정확한 판정은 exit code).
- 역주입: R1·R2·R3 각각을 되돌려 해당 게이트가 exit 1 인지 확인.

## 4. 실물 확인

없음 — 스텁으로 완전 재현된다(경합 창이 ms 단위라 실물 관측은 비결정적). 커밋 = 종결 → 아카이브.

## 5. 비용

LLM +0 · KIS +0 · Supabase 호출 증감 0(유실되던 값이 다음 드레인에 나갈 뿐 — 코얼레싱 유지).

## 6. 구현 기록 (2026-10-12)

- R3 의 try 범위를 판독~커서 쓰기 전체로 넓혔다(옛 계약 = 어디서 던져도 재시도 · 리뷰 판정 정당).
- 기존 시험 단언 2개 타이밍 안정화(*"실패해도 재시도한다"* 진입 기준 +2 · R2-7 로그 수집을 `stopMirror` 뒤로 — 리뷰: 느슨해지지 않음).
- 리뷰 참고 → 후보 `CE` 등록(`insertIgnoreDuplicates` 가 `on_conflict` 없이 보낸다 — `client_key` 중복 흡수 전제 의문).

---
면책: 본 문서는 모의투자 시스템의 내부 설계 문서이며 투자 자문이 아니다. 모의투자 성과는 실거래를 보장하지 않는다.
