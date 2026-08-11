# A+B 병합 · 주문/체결 라벨 정정 + 잔여 NIT · Side 관통 완결

**상태:** 진행 · **작성:** 2026-08-03 · **크기:** XS(~30분) · **담당:** 직접 처리(에이전트 미호출)

백로그 후보 A + B를 병합하고, 파악 과정에서 발견한 `ARCHITECTURE.md` 잔재를 흡수한다.

---

## 1. 후보 A — PortfolioSummary WARN의 진짜 원인

리뷰어는 `todayTradeCount === 0 && unpricedSellCount > 0` 조합에서 두 카드가 모순된 문구를 낸다고 WARN을 남겼다. 착수 전 원천을 확인한 결과 **모순은 증상이고 원인은 라벨 오류**다.

`scripts/settle-day.mjs`에서 두 값의 원천이 다르다:

| 값 | 필터 | 세는 대상 |
|----|------|-----------|
| `todayTradeCount` (L147) | `!t.event` | **주문 이벤트** |
| `unpricedSellCount` (L73-74) | `event === 'FILL_CONFIRMED' && side === 'sell' && realizedPnl == null` | **체결 이벤트** |

`todayTradeCount`는 체결 건수가 아니라 **주문 건수**인데 UI가 이를 "체결"로 표기한다. 그래서:

- 어제 낸 주문이 오늘 아침 체결되면 → 오늘 주문 이벤트 0건, `FILL_CONFIRMED`는 존재 → `todayTradeCount === 0`, `unpricedSellCount > 0`
- "체결 없음"과 "체결가 불명 N건 제외"가 동시에 뜬다.

더 넓게, `unpricedSellCount === 0`이어도 **오늘 주문 없이 어제 주문분만 체결된 날은 "체결 없음"이 그냥 거짓**이다. 리뷰어가 본 조합은 이 결함이 눈에 띄는 한 사례일 뿐이다.

**같은 오류가 3곳에 퍼져 있다** (모두 `!t.event` = 주문 이벤트를 "체결"로 부름):

1. `frontend/src/components/PortfolioSummary.tsx` — "체결" 카드
2. `frontend/src/App.tsx:62` — 섹션 제목 "오늘 체결"
3. `frontend/src/components/TradeLog.tsx:26` — 빈 상태 "오늘 체결 없음"

### 결정 — 라벨을 "주문"으로 정정한다 (백로그 제안 우회안 대신)

백로그는 "체결 없음(어제 잔여 체결 N건)"으로 우회하거나 배지 문구를 명확화하는 안을 제시했다. 채택하지 않는다:

- 우회안은 `todayTradeCount === 0 && unpricedSellCount > 0` 조합만 땜질한다. 위에 적은 더 넓은 거짓("오늘 주문 없이 어제분만 체결된 날")은 그대로 남는다.
- 라벨 정정은 원인을 없앤다. "오늘 주문 없음" + "체결가 불명 1건 제외"는 서로 모순되지 않는 참인 진술이다.
- diff가 더 짧다(문자열 3곳). ponytail 원칙에 맞다.

**범위 제한:** 스냅샷 스키마 필드명 `todayTradeCount`는 **바꾸지 않는다.** 이름을 바꾸면 `settle-day.mjs`·타입·옛 스냅샷 호환까지 번지는데, 지금 고칠 결함은 UI 표기다. 필드가 주문을 센다는 사실은 `snapshot.ts` 주석으로 고정한다.

---

## 2. 후보 B — 잔여 NIT + Side 관통 완결

1. `PortfolioSummary.tsx:L37-39` — `todayTradeCount === 0` 분기가 value/suffix/valueClass 3항에 반복. 지역변수로 축약. (1번 라벨 정정과 같은 줄이라 함께 처리)
2. `scripts/test-eodexit-settle.mjs:L164-165` — `'BUY'`/`'SELL'` 대문자 리터럴을 소문자로. 필터(`t.event !== 'FILL_CONFIRMED'`)에서 걸러지는 무시 케이스라 동작 영향 없지만, 소문자 관통 계약의 마지막 코드 잔재.
3. **(백로그 미기재 · 파악 중 발견)** `docs/ARCHITECTURE.md:255` — `state/trades.jsonl` 스키마 예시가 `"side":"BUY"`. **SSOT 문서라 코드와 계약이 어긋난 상태**이고, 이 문서를 보고 구현하면 대문자가 다시 유입된다. `dffebdb`가 `executor.mjs`의 `.toUpperCase()`를 제거했으므로 문서가 틀린 쪽이다.

`state/trades.jsonl`은 아직 존재하지 않아 과거 대문자 레코드 마이그레이션 문제는 없다 — 지금이 관통을 완결하기 가장 싼 시점이다.

---

## 검증

- `npx tsc --noEmit` 통과 (로컬 `npm run build` 금지 — CLAUDE.md 운영규칙 6)
- `node scripts/test-eodexit-settle.mjs` 11건 통과
- `node scripts/test-gate.mjs` 30건 통과
- 코드에 남은 대문자 side 리터럴 0건 확인 (grep)

---

## 리뷰

`engine/` 주문·리스크 코드를 건드리지 않는다(프론트 문자열 + 테스트 픽스처 + 문서). 백로그가 후보 B를 "리뷰 생략 가능"으로 분류했고 후보 A도 프리젠테이션 계층이라 code-reviewer 생략. 커밋은 사용자 요청 시.

---

## 완료 정의

- [x] 후보 A 원인 규명 및 방향 결정
- [x] 라벨 정정 3곳
- [x] PortfolioSummary 3항 중복 축약
- [x] test-eodexit-settle.mjs 소문자화
- [x] ARCHITECTURE.md:255 소문자화
- [x] tsc --noEmit + 테스트 통과
- [ ] 커밋(사용자 요청 시)

---

## 진행 로그

| 일시 | 이벤트 | 비고 |
|------|--------|------|
| 2026-08-03 | 어제 커밋 파악 | `dffebdb` 1건이 실 코드 변경. 파악 중 ARCHITECTURE.md 잔재 발견 |
| 2026-08-03 | 후보 A 원인 재규정 | settle-day 원천 대조로 모순이 라벨 오류의 증상임을 확인. 우회안 대신 라벨 정정 채택 |
| 2026-08-03 | 구현 완료 | 라벨 3곳 + NIT 축약 + 잔재 2곳. tsc 클린, 테스트 41건 통과, 대문자 side 리터럴 0건 |
