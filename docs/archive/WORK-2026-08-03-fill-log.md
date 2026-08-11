# 대시보드 체결 내역 노출 (백로그 후보 A)

**상태:** 진행 · **작성:** 2026-08-03 · **크기:** S(~1시간) · **담당:** 직접 처리(에이전트 미호출)

---

## 배경

`6fccfc4`(주문/체결 라벨 정정) 과정에서 드러난 기능 공백이다. 라벨은 정직해졌지만 요구는 미충족이다.

`scripts/settle-day.mjs:150-151`의 `todayTrades`가 `!t.event` 필터라 **주문 이벤트만** 스냅샷에 실린다. 대시보드는 "무엇을 주문했나"만 보여주고 **실제 체결 결과(체결 수량·체결단가·실현손익)는 전혀 표시하지 않는다.**

`estimateRealized()`가 이미 `FILL_CONFIRMED`를 읽어 `todayRealizedPnlPct`를 계산하므로 **데이터는 있고 노출만 없다.** 카톡·CLI 로그에는 나오므로 감시 구멍은 아니다.

---

## 데이터 구조 (확인 완료)

`state/trades.jsonl`은 두 종류 레코드가 섞인다 — `event` 필드 유무로 구분한다.

**주문 이벤트** (`executor.mjs:98-110`, `event` 없음)
`ts` `ticker` `side` `qty` `price` `market` `reason` `strategyTag` `orderId` `orgNo` `dryRun` `notified`

**체결 이벤트** (`executor.mjs:252-264`, `event: 'FILL_CONFIRMED'`)
`ts` `ticker` `orderId` `event` `side` `filledQty` `remainingQty` `avgFillPrice` `avgPrice` `realizedPnl` `dryRun`

체결 레코드에는 `reason`·`strategyTag`가 없다. **`orderId`가 양쪽에 있어 조인 가능하다.**

---

## 설계 결정

### 1. `reason`은 orderId 조인으로 채운다 — 조인 원천은 `todaysTrades`가 아니라 **전체 `trades`**

어제 낸 주문이 오늘 체결되면 오늘 파일에 주문 이벤트가 없다. 이것이 후보 A가 다루는 바로 그 시나리오이므로, 조인 맵은 `trades` 전체에서 만든다. 그래도 못 찾으면 `null`로 두고 UI가 `-`를 표시한다(우아한 저하). 조인 실패가 렌더를 막지 않는다.

### 2. 별도 섹션으로 노출한다 (탭 아님)

현재 `App.tsx`는 `grid2`로 "오늘 주문 | 관심 종목"을 배치한다. 체결을 주문과 탭으로 묶으면 **더 중요한 정보(실제 체결 결과)가 탭 뒤로 숨는다.** 실현손익 컬럼이 있어 넓은 폭도 필요하다. 보유 포지션 아래 full-width 섹션으로 둔다. `useState` 없이 끝나 diff도 짧다.

### 3. 필드 선택 — `remainingQty`·`avgPrice`는 노출하지 않는다

- `remainingQty`: 보유 포지션 테이블이 이미 현재 수량을 보여준다. 중복.
- `avgPrice`(포지션 평단): 실현손익의 계산 근거지만 로그 재구성용이다. 화면에서는 실현손익 자체가 답이다.

컬럼: **시각 · 종목 · 구분 · 체결수량 · 체결단가 · 실현손익 · 사유**

### 4. `realizedPnl` 표기 — null과 0을 구분한다

- `realizedPnl === null` → **"체결가 미확인"** (카톡 `templates.mjs`의 `pricingUnknown` 문구와 동일하게 맞춘다). 이 행이 곧 `unpricedSellCount`에 잡힌 건이라 `PortfolioSummary` 배지("체결가 불명 N건 제외")와 화면에서 연결된다.
- **매수 체결** → `-`. `applyPendingFill`에서 매수는 `realizedPnl = 0`인데, 이를 "0원 손익"으로 표기하면 손익이 확정된 것처럼 오독된다. 매수는 실현손익 개념이 없으므로 `-`.
- 그 외 → 부호 포함 원 단위.

### 5. 스냅샷 필드는 `todayFills` optional

옛 스냅샷 파일(필드 없음)을 로드해도 UI가 깨지지 않게 `todayFills?`로 두고 `?? []`로 방어한다. `unpricedSellCount`가 이미 같은 방식이다.

---

## 작업 범위

1. `scripts/settle-day.mjs` — `orderId → {reason, strategyTag}` 맵을 전체 `trades`에서 구축, `todayFills` 배열을 스냅샷에 추가
2. `frontend/src/types/snapshot.ts` — `FillInfo` 타입 + `Snapshot.todayFills?`
3. `frontend/src/components/FillLog.tsx` + `.module.css` — 신규 (TradeLog 스타일 재사용)
4. `frontend/src/App.tsx` — "오늘 체결" 섹션 추가
5. `docs/ARCHITECTURE.md` — §4.4 절 제목 정정(현재 "체결 로그 (한 줄 = 한 체결)"인데 실제로는 주문+체결 혼재)

5번은 `6fccfc4`에서 범위 밖으로 남겨둔 항목이다. 같은 결의 오류라 여기서 흡수한다.

> **스펙 정정(구현 중):** 착수 시 "§11 스냅샷 스키마에 `todayFills` 반영"을 범위에 넣었으나 **전제가 틀렸다.** §11은 배포 절이고 `ARCHITECTURE.md`에는 `snapshot.json` 스키마 정의가 아예 없다(`grep snapshot.json` 0건). 스냅샷 스키마의 SSOT는 `frontend/src/types/snapshot.ts`다. 해당 항목을 범위에서 뺀다.

---

## 검증

- `npx tsc --noEmit` 통과 (로컬 `npm run build` 금지 — CLAUDE.md 운영규칙 6)
- 픽스처로 `settle-day.mjs` 실행: 매수 체결·매도 체결·`realizedPnl: null`·어제 주문의 오늘 체결(조인 실패) 4케이스가 의도대로 렌더되는지
- 기존 테스트 41건(test-gate 30 + test-eodexit-settle 11) 회귀 없음
- `todayFills` 없는 옛 스냅샷으로 UI 정상 렌더

---

## 리뷰

`settle-day.mjs`는 주문·리스크 코드가 아니라 정산·표기 경로이고 이번 변경은 **읽기·매핑만 추가**(집계 로직 `estimateRealized` 무수정)한다. 그래도 스냅샷 스키마가 바뀌므로 구현 후 code-reviewer 판단을 받는다.

---

## 완료 정의

- [x] settle-day.mjs todayFills 추가
- [x] 타입 + FillLog 컴포넌트 + App 배치
- [x] ARCHITECTURE.md §4.4 정정 (§11은 전제 오류 — 위 정정 참고)
- [x] tsc --noEmit + 테스트 41건 통과
- [x] 픽스처 4케이스 확인
- [x] code-reviewer 리뷰 — 차단 5건 제기, 전량 수정
- [x] 커밋

---

## 리뷰 대응 (code-reviewer, 2026-08-03)

차단 5건 전부 코드로 사실 확인 후 수정했다. **두 건은 내 신규 코드의 실 버그였고, 나머지는 기존 결함을 새 기능이 물려받은 것이다.**

| 지적 | 검증 | 대응 |
|------|------|------|
| **취소 주문이 체결 행으로 실린다** | `executor.mjs:147` `closed = filled >= ordered \|\| canceled === true` 확인. 취소면 `filledQty:0`인 FILL_CONFIRMED가 남고 데몬이 30초 만기 주문을 상시 취소하므로 정상 경로 | `fillList`에 `filledQty > 0` 필터 |
| **`slice(11,19)`가 UTC 시각** | `daemon.mjs:695`에 동일 함정 경고 주석 + `kstParts` 사용 확인. 09:03 KST가 "00:03"으로 표기됨 | `kstTimeOf()` 헬퍼 추가. `todayTrades`도 같은 결함이라 함께 수정 |
| ARCHITECTURE.md `ts`가 `+09:00` | 구현은 `toISOString()`(Z). SSOT가 틀린 포맷을 규정 | 예시를 UTC로 정정 + "문자열을 그대로 자르면 안 된다" 명문화 |
| `realizedPnl: null`이 취소도 포함 | 확인됨 | §4.4에 null의 두 원인(체결가 미확인 / 취소) 명시 |
| ODNO 재사용 시 조인 오염 (의문형) | ODNO는 주문일자 단위 유일. 로그는 영구 append-only라 이론상 가능 | `orderMetaById`에 `ticker` 저장, 불일치 시 조인 폐기 |

**범위 밖 지적 중 2건도 수정했다** — 새 기능이 직접 물려받거나 직전 작업의 누락이라 남겨두면 이번 변경이 틀린 값을 낸다.

- `todaysTrades` 날짜 필터가 UTC 문자열 비교 → PRE_AUCTION(08:30~09:00 KST) 체결이 통째로 누락. `kstDateOf()`로 교체.
- CLI 출력의 "N건 체결" 라벨 → `6fccfc4`가 UI에서 고친 그 라벨이 CLI에 남아 있었다. "주문 N건 · 체결 M건"으로 정정.

**재검증에서 리뷰가 짚지 않은 결함을 하나 더 찾았다.** 취소 건을 `fillList`에서만 걸렀더니 `estimateRealized`는 여전히 취소를 "체결가 불명"으로 세어 CLI·UI 배지가 **"체결가불명 2건"**(실제 1건)을 보고했다. 방금 문서화한 §4.4 계약과도 어긋나 `estimateRealized`에도 같은 필터를 넣었다.

### 미해결 — 별건으로 남김

`estimateRealized`가 `dryRun` 체결을 거르지 않는다. `executor.mjs:263` 주석("드라이런 체결이 실거래 집계에 섞이지 않게 하는 표식")의 약속과 어긋나고 `daemon.mjs:694`(`!!r.dryRun !== DRY_RUN`)와도 불일치한다. **드라이런 손익이 대시보드 실현손익%에 섞인다.** 고치려면 settle-day에 모드 판별 개념을 넣어야 해서(현재 없음) 설계 판단이 필요하다 — 백로그로 넘긴다.

### 권고 대응

- `shrink: fmt 중복` → `TradeLog`에서 export해 재사용(-3 lines)
- `yagni: side 2중 판별` → 계층별 책임(스냅샷은 외부에서도 온다)임을 주석으로 명시하고 유지
- `PnlCell`의 `side === 'buy'` 선판별을 `side !== 'sell'`로 전환 — buy도 sell도 아닌 값이 "체결가 미확인"으로 흘러 없는 손익을 감추지 않게
- `nit: CSS 파일명` → 유지(골격 동일, 주석으로 계약 명시)

---

## 재검증 결과 (리뷰 대응 후)

픽스처에 취소·PRE_AUCTION·ODNO 충돌 케이스를 추가해 재실행.

| 케이스 | 기대 | 결과 |
|--------|------|------|
| KST 시각 | `00:01:05Z` → `09:01:05` | ✅ |
| PRE_AUCTION 체결 (`08-02T23:40Z` = 08:40 KST) | 오늘분으로 집계 | ✅ (수정 전이면 누락) |
| 취소 (`filledQty:0`) | `todayFills`에서 제외 | ✅ |
| ODNO 재사용 (ticker 불일치) | `reason: null` | ✅ 틀린 사유 안 붙음 |
| `unpricedSellCount` | 1 (취소 제외) | ✅ 수정 전 2 |
| CLI 라벨 | "주문 2건 · 체결 5건" | ✅ |

`tsc --noEmit` 클린, 회귀 41건 통과, 픽스처·스냅샷 복원 완료.

---

## 검증 결과 (픽스처 4케이스)

`state/trades.jsonl`에 픽스처를 넣고 `settle-day.mjs --date 2026-08-03` 실행. 확인 후 픽스처 삭제·`snapshot.json` 복원 완료(상태 파일 잔재 없음).

| 케이스 | 입력 | 결과 | 판정 |
|--------|------|------|------|
| 매수 체결 | `side:buy, realizedPnl:0` | `realizedPnl: null` → UI가 `-` 표기 | ✅ 0원 손익 오독 차단 |
| 매도 체결 | `realizedPnl:15000` | `+15,000원`, `reason: TAKE_PROFIT_1` | ✅ |
| **어제 주문의 오늘 체결** | 주문 `ts:08-02`, 체결 `ts:08-03` | `reason: TAKE_PROFIT_1` **조인 성공** | ✅ 설계 결정 1 실증 |
| 조인 실패 + 체결가 불명 | `orderId` 미존재, `realizedPnl:null` | `reason:null`(`-`), "체결가 미확인", DRY 배지 | ✅ 우아한 저하 |

**부수 확인 — `6fccfc4` 라벨 정정의 정당성이 실증됐다.** 이 픽스처에서 `todayTradeCount`는 **1**인데 실제 체결은 **3건**이다. 정정 전 라벨이었다면 화면에 "1건 체결"로 표기됐을 것이다.

옛 스냅샷 호환: 복원된 `snapshot.json`에 `todayFills`가 `undefined`이고 `App.tsx`가 `?? []`로 방어함을 확인.

---

## 진행 로그

| 일시 | 이벤트 | 비고 |
|------|--------|------|
| 2026-08-03 | 스펙 확정 | 데이터 구조 확인 완료. orderId 조인 가능, 조인 원천은 전체 trades |
| 2026-08-03 | 스펙 정정 | §11 스냅샷 스키마 반영은 전제 오류(문서에 스키마 정의 없음). 범위에서 제외 |
| 2026-08-03 | 구현·검증 완료 | tsc 클린, 회귀 41건 통과, 픽스처 4케이스 의도대로. 리뷰 대기 |
