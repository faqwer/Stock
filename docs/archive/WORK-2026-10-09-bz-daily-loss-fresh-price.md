# WORK 2026-10-09 — 후보 `BZ` · 일일 손실 한도 판정을 **이번 보유 패스의 시세**로도 한다

> 상태: **기획 확정(2026-10-09 · Q1 수용 · Q2 현행 유지 — 사용자 판정) · ✅ **완료 2026-10-09**(리뷰 차단 0 · `G-BZ1`·`G-BZ2` · test-gate 824건) · 장중 실물은 스펙 검증 3(선택)이라 미확인으로 종결** · 크기 **XS** · 🚨 리스크 로직(`engine/daemon.mjs`) · 담당 `trading-engineer` → `code-reviewer`
> 출처: [백로그 후보 BZ](WORK-NEXT-backlog.md) · [BR 스펙](WORK-2026-10-08-BR-holding-price-mirror.md) Q3(비범위로 분리) · 2026-10-09 사용자 결정(다음 착수 1순위)
> 착수 조건: `BR` 커밋 `50a69c3` 뒤 — **충족**

## 스펙: 일일 손실 한도 판정을 종목 루프 뒤에서 한 번 더 한다

### 목적
일일 손실 트립 판정이 **방금 받은 시세**를 보게 해서, 판정 입력 지연을 ≤ 약 70~85초에서 **이번 패스 시세 수집 시간(종목 수 × 약 1.25초)** 으로 줄인다.

---

### 1. 사실 확인 (2026-10-09 · `50a69c3` 기준 실측)

| # | 사실 | 근거 |
|---|------|------|
| F1 | `tick` 이 매 tick `positions.json` 을 다시 읽는다. 메인 루프 주기는 `TICK_SEC = 5` | `engine/daemon.mjs:749` · `:157` |
| F2 | `maybeHoldingPass` 는 **종목 루프 앞**에서 `dailyPnlPct(positionsData.positions)` → `isDailyLossBreached` → 트립 래치 → `runDailyLossExit` 순으로 돈다 | `:1144-1159` |
| F3 | 종목 루프는 종목마다 `fetchPriceSafe` 를 부르고 받은 값을 **메모리의 `positionsData.positions[i].lastPrice`** 에 즉시 반영한다(손절 판정 `evaluateHolding` 도 이 값) | `:1206-1230` |
| F4 | 그래서 루프가 끝난 시점의 `positionsData.positions` 에는 **이번 패스 시세가 이미 있다**. 별도 오버레이가 필요 없다. 지금은 이 값을 **같은 패스의 일일 손실 판정이 쓰지 않는다**(판정이 루프 앞이라서) | F2·F3 |
| F5 | 같은 tick 안의 두 번째 이후 패스(관심 루프 안 `maybeHoldingPass` · `:917`)는 같은 객체를 쓰므로 앞 패스 값(≤10초 + 수집 시간)을 본다. **묵은 값은 각 tick 의 첫 패스에서만 쓴다** — 관심 루프가 없는 대부분의 tick 에서는 모든 패스가 첫 패스다 | `:871` · `:917` |
| F6 | 파일 `lastPrice` 의 나이 상한(BR 이후): 가격만 바뀐 저장은 `nowSec - lastPriceSaveSec >= 60` 일 때 **패스 끝에서** 한다 → 그 값으로 판정하는 패스는 최대 **60초 + 패스 간격 오차(≤10초) + 저장 패스의 수집 시간**(10종목이면 약 12초) = **약 70~85초**. 저장이 실패하면(`:1256` catch) 실패가 이어지는 동안 상한이 없다(로그 1회) | `:432-437` · `:1248-1258` |
| F7 | 종목별 손절·트레일링은 실시간 시세라 이 지연과 무관하다 | `:1213` |
| F8 | §6.1 문서는 일일 손실을 **5번**(손절 1~익절 4 뒤)으로 적었지만, 코드는 그것을 **루프 앞**에서 판정한다. 손실 회피에는 지장이 없다 — 트립하면 전량 **시장가**(`dailyLossExitSignals` · `risk.mjs:305-317`)이고 손절·트레일링도 시장가다. 다른 점은 `reason` 라벨뿐이다 | ARCHITECTURE §6.1 · `risk.mjs:188·197` |
| F9 | 익절 1·2차는 **지정가**다. `dailyLossExitSignals` 는 `pendingOrder` 가 있는 종목을 건너뛴다 → 같은 패스에서 익절 지정가가 먼저 나가면 그 종목 잔량의 시장가 청산은 체결·만료 취소(`PENDING_STALE_SEC = 90`) 뒤로 밀린다 | `risk.mjs:209·219` · `:313` · `daemon.mjs:668` |
| F10 | 트립 래치는 영구이고(`:673`) 진입 게이트 2곳(`:879` · `:922`)이 본다. `:922` 는 관심 루프 안 `maybeHoldingPass` **뒤**에서 다시 확인한다 | `:673` · `:879` · `:922` |
| F11 | 게이트 `G-AU3` 계열(`test-gate.mjs:16408-16415`)이 `daemon.mjs` 에서 문자열 `isDailyLossBreached(pnlPct, maxDailyLossPct)` 를 그대로 찾는다 | `scripts/test-gate.mjs:16414` |

### 2. 지연 ≤ 약 70~85초가 실제로 노출인가 — **노출이다(작지만 0이 아니고, 고치는 비용이 0에 가깝다)**

- **늦게 트립하는 쪽(손실 축).** 일일 손실 한도가 막으려는 상황은 **개별 손절선에 아직 닿지 않은 종목들이 함께 빠지는 날**이다(개별 급락은 F7 손절이 실시간으로 막는다). 예시(추정 · 크기 비교용): 계좌 1억 · 75% 투자 · 한도 −2%(−200만 원)에서 보유 종목들이 1분에 1%씩 함께 빠지면, 판정이 60초 늦을 때마다 트립 시점 손실이 약 75만 원(**계좌의 0.75%p · 한도의 약 37%**) 더 깊어진다. 일방향 급락일(예: 2024-08-05 유형)에 손실 한도는 "어디서 멈추는가" 를 정하는 장치이므로 이 차이는 그 장치의 정밀도 그 자체다.
- **헛트립하는 쪽(기회 축).** 묵은 저가로 트립하면 이미 반등한 계좌를 전량 청산하고 그날 진입을 막는다. 보수적 방향이라 손실 축보다 가볍다(§3 에서 다룬다).
- **저장 실패 꼬리(F6).** 디스크 쓰기가 실패하는 동안은 지연에 상한이 없다 — 이번 수정이 이 의존을 끊는다(판정이 파일을 거치지 않는다).
- **비용.** LLM 0 · KIS 0 · 저장 0 추가. 코드 약 10~15줄.

→ "코드 없이 닫기" 를 택하지 않는다. 손실 축의 노출이 0이 아니고, 수정이 새 원천·새 호출 없이 **이미 메모리에 있는 값**만 쓴다.

### 3. 선택지 비교

| 안 | 내용 | 판정 |
|----|------|------|
| ① 판정 이동 | 루프 앞 판정을 루프 **뒤로 옮긴다**(앞은 제거) | **기각.** 루프 중간 예외(`savePositions` 실패 등 · `tick` 예외는 메인 루프가 삼킨다 `:2450`)가 나면 그 패스는 판정 0회가 된다 — 지금은 예외 위치와 무관하게 앞에서 1회는 돈다. 안전망을 줄이는 변경이다 |
| ② tick 간 시세 오버레이 | 모듈 수준 `Map<ticker, price>` 를 두고 파일 값 위에 덮는다 | **기각.** 가격의 두 번째 원천(BR 이 지운 유형) · 나이·티커 소멸 관리가 새로 생긴다. F4 로 필요가 없다 |
| ③ 저장 주기 단축 | `PRICE_SAVE_SEC` 60 → 10 | **기각.** 파일·미러 쓰기 6배(제0원칙 대상 · BR 이 60초로 승인받았다) · 판정 지연은 여전히 파일 경유 |
| **④ 2점 판정 (권장)** | 루프 앞 판정은 **그대로 둔다**(안전망) + 루프 **뒤**에 같은 판정을 1번 더 둔다. 뒤 판정이 래치를 새로 세웠을 때만 같은 패스에서 `runDailyLossExit` 를 부른다 | **채택.** 앞 판정의 fail-closed 성질 유지 · 이번 패스 시세로 트립 · 새 원천 0 · §6.1 순서(손절 → … → 일일 손실)에 코드가 맞춰진다 |

### 변경 대상
- `engine/daemon.mjs` — `maybeHoldingPass` 의 트립 판정 블록(`:1144-1153`)을 모듈 함수 하나로 빼서 루프 앞·뒤 2곳에서 부른다. 루프 뒤 호출 + 조건부 `runDailyLossExit` 추가.
- `docs/ARCHITECTURE.md` §6.1 — 5번 항목에 판정 지점 2곳 한 줄 추가.
- `scripts/test-gate.mjs` — `G-BZ1`·`G-BZ2` 신설.
- `docs/WORK-NEXT-backlog.md` — BZ 절 상태 갱신(종결 시).
- `state/` 스키마 변경 **없음** → 마이그레이션 불필요.

### 규칙 (결정론)

1. 트립 판정 블록(`:1144-1153` — `dailyPnlPct` → `isDailyLossBreached(pnlPct, maxDailyLossPct)` → `dailyLossTripped = true` → `dailyLossTrippedAt = nowSec` → 로그·`notifySafe`)을 모듈 함수 `tripDailyLossIfBreached(positions, nowSec)` 로 옮긴다. **본문·문구·순서는 그대로**(래치가 알림보다 먼저 · 문자열 `isDailyLossBreached(pnlPct, maxDailyLossPct)` 유지 — F11). 반환값: **이번 호출이 래치를 세웠으면 `true`**, 이미 트립됐거나 미달이면 `false`.
2. **루프 앞(현행 자리):** `tripDailyLossIfBreached(positionsData.positions, nowSec)` 호출 → 그다음 현행대로 `if (dailyLossTripped) changed = (await runDailyLossExit(...)) || changed`. 동작 무변경.
3. **루프 뒤:** 종목 루프의 닫는 괄호 **직후**, `markDailyRiskIfChanged(positionsData)` **앞**에 둔다.
   - `if (tripDailyLossIfBreached(positionsData.positions, nowSec)) changed = (await runDailyLossExit(positionsData, nowSec)) || changed`
   - 반환이 `false` 면(이미 트립 · 미달) **아무것도 하지 않는다** — 이미 트립된 경우의 재시도는 다음 패스의 루프 앞 경로가 소유한다(한 패스에서 청산 시도 2회 금지 · 매도 실패 스트릭이 2배로 소모되지 않게).
4. 루프 뒤 판정은 반드시 `if (changed) { … savePositions … }` **앞**이다 — 청산 주문의 `pendingOrder` 와 트립 래치가 같은 패스에 저장·미러된다.
5. 판정 입력은 **`positionsData.positions` 하나**다. 시세를 새로 받지 않는다(`fetchPriceSafe`·`getPrice` 추가 0) · 별도 가격 저장소를 만들지 않는다.
6. 이번 패스에서 시세를 못 받은 종목(`!q` · 이상치 · `pendingOrder` · `eodExit` 처리 종목)은 메모리 값(파일 값 또는 앞 패스 값)이 그대로 들어간다 — **현행과 같다**. 지어내지 않는다.
7. 루프 뒤 트립 시 같은 패스에서 이미 손절·트레일링 시장가(또는 익절 지정가)가 나간 종목은 `pendingOrder` 가드로 청산 대상에서 빠진다(F9 · 현행 `dailyLossExitSignals` 그대로). ⛔ 이 가드를 우회하는 경로를 만들지 마라(orderId 유실 · 중복 매도).

### 불변식
- 손절 우선(§6.1 · 운영규칙 2): 종목 루프 안의 손절·트레일링 판정 순서 무변경. 루프 뒤 판정은 그 **뒤**다.
- 트립 래치는 영구 · 알림은 프로세스당 1회(래치가 보장) · 래치는 첫 청산 주문 전송보다 먼저 선다.
- `maybeHoldingPass` 는 tick 예산(`TICK_BUDGET_MS`) 대상이 아니다 — 이번 수정도 예산을 보지 않는다.
- ⛔ `process.exit` 형 워치독·재시도 루프 신설 금지.
- ⛔ 루프 앞 판정을 지우지 마라(안전망 · 안 ①이 기각된 이유).
- 분모(`baseEquityKRW`)·한도(`maxDailyLossPct`)·산식(`dailyPnlPct`·`unrealizedPnlKRW`) 무변경 — 미확정이면 `dailyPnlPct` 가 0 을 내 트립하지 않는 현행 그대로.
- KIS 호출 수 · 저장 횟수 · 미러 push 횟수 무변경.

### 판정 순서·멱등·fail-closed 영향 (리뷰어용 요약)

| 축 | 영향 |
|----|------|
| 순서 | 트립 패스에서 손절·트레일링이 먼저 나가면 `reason` 이 `DAILY_LOSS_LIQUIDATE` 대신 `STOP_LOSS`·`TRAILING_STOP` 로 남는다 — 둘 다 시장가 전량이라 손실 회피는 같다. 익절이 같은 패스에 걸린 종목은 지정가가 먼저 나가고 잔량 청산이 체결·90초 만료 뒤로 밀린다(Q1) |
| 멱등 | 래치 1개 · `!dailyLossTripped` 가 두 호출 모두를 가른다 · 청산 중복은 `pendingOrder` 가드 · 루프 뒤는 새 트립일 때만 청산 1회 |
| fail-closed | 루프 중간 예외 → 루프 뒤 판정 생략 → 다음 패스 루프 앞 판정이 잡는다(현행과 같은 하한) |
| 헛트립 | 루프 앞 판정이 묵은 값으로 트립할 가능성은 **현행 그대로 남는다**(Q2). 루프 뒤 판정은 헛트립을 늘리지 않는다(입력이 더 신선할 뿐) |

### 토큰 영향
LLM 호출 증감: **+0회/일**(룰 기반). KIS 호출 +0 · 파일/미러 쓰기 +0.

### 배정
| 작업 | 담당 에이전트 |
|------|---------------|
| 엔진 구현 + 게이트 `G-BZ1`·`G-BZ2` + ARCHITECTURE §6.1 한 줄 | trading-engineer |
| 구현 리뷰(`stoploss:` `order:` `idem:` 축 · 역주입 확인) | code-reviewer |
| 커밋(사용자 요청 시) | git-release-manager |

대시보드 변경 없음.

### 게이트 (test-gate 신설안)

**`G-BZ1` 배선(소스 grep)** — `maybeHoldingPass` 본문(경계는 **진짜 줄바꿈** `'\n}\n'` · CRLF 주의). 종목 루프 시작 = `for (let i = 0; i < positionsData.positions.length; i++) {`, 루프 끝 = 그 뒤 첫 `'\n  }\n'`.
- ⓐ `tripDailyLossIfBreached(positionsData.positions, nowSec)` 가 본문에 **정확히 2회** · 1회는 루프 시작 앞, 1회는 루프 끝 뒤.
- ⓑ 루프 뒤 호출이 `markDailyRiskIfChanged(positionsData)` 앞이고 `if (changed) {` 앞이다.
- ⓒ 루프 뒤 호출은 `if (tripDailyLossIfBreached(` 형태이고 그 조건 안에서만 `runDailyLossExit(` 를 부른다 · 본문 내 `runDailyLossExit(` 는 **정확히 2회**.
- ⓓ 루프 앞 `if (dailyLossTripped) {` … `runDailyLossExit` 현행 블록이 남아 있다.
- ⓔ `tripDailyLossIfBreached` 본문에 `isDailyLossBreached(pnlPct, maxDailyLossPct)` · `dailyLossTripped = true` 가 있고 `dailyLossTripped = true` 의 위치가 `notifySafe(` 보다 앞 · `fetchPriceSafe`·`getPrice`·`TICK_BUDGET_MS` 0건.
- ⓕ `maybeHoldingPass` 본문의 `fetchPriceSafe(` 는 **2회**(eodExit·종목 시세 — 새 시세 원천 0).

**`G-BZ2` 값 단언** — `daemon.mjs` 는 최상위 부작용이 있어 import 할 수 없다(F11 게이트와 같은 사정). 순수 함수 `unrealizedPnlKRW`(export 됨)와 `risk.mjs::isDailyLossBreached` 로 픽스처를 잰다.
- 기준 자산 1억 · 한도 −2% · 보유 3종목. **파일 값**(`lastPrice` = 평단 −2%)으로는 **미트립**, 루프가 덮은 값(`{ ...p, lastPrice: q.price }` 와 같은 갱신 · 평단 −3.5%)으로는 **트립** — 두 결과가 **달라야 한다**(공허 방지: 같으면 실패).
- 같은 픽스처에서 매수 pending 수량 제외(BO R10)가 유지되는지 1건.
- 한계(정직하게 적는다): 이 값 단언은 산식이 신선한 값에 반응함을 잴 뿐, **루프 뒤 배선은 ⓐ~ⓕ 가 소유한다**.

**역주입(exit code 로만 판정 · 리뷰 전 개발자가 실행 · 결과를 리뷰 요청에 첨부)**
1. 루프 뒤 호출 삭제 → `G-BZ1` 실패
2. 루프 뒤 호출을 루프 안(마지막 줄)으로 이동 → 실패
3. 루프 앞 호출 삭제 → 실패
4. 루프 뒤에서 조건 없이 `runDailyLossExit` 호출 → 실패
5. 루프 뒤 호출을 `if (changed)` 저장 블록 뒤로 이동 → 실패
6. `tripDailyLossIfBreached` 에서 `dailyLossTripped = true` 를 `notifySafe` 뒤로 이동 → 실패
7. `G-BZ2` 픽스처에서 갱신 값을 파일 값과 같게 → 실패(공허 방지 동작 확인)

기존 게이트 `G-AU3` 계열 문자열 사본(`test-gate.mjs:16414`)·`G-BO8`·`G-BR3`·`G-BG8`·`G-BM6` 이 **수정 없이** 초록이어야 한다(`G-BR3` 이 루프 뒤 구조를 잡고 있으니 깨지면 그 게이트의 단언을 먼저 읽는다 — ⛔ 단언을 느슨하게 고쳐 통과시키지 마라).

### 검증 방법
1. `npm --prefix gui run build:main` → `node scripts/test-gate.mjs` 전부 ✅(`G-BZ1`·`G-BZ2` 포함).
2. 역주입 1~7 각각 exit code ≠ 0 확인 후 원복.
3. 장중이면(선택) `node --env-file=.env engine/daemon.mjs --dry-run` 기동 → 로그에 보유 패스가 정상 반복되고 트립 오탐 0 확인. 장외라 못 하면 리뷰 요청에 "장중 실물 미확인" 으로 적는다(트립을 일부러 일으키는 실물 확인은 하지 않는다 — 드라이런이라도 파티션 청산이 일어난다).

### 비범위
- 저장 주기·미러 push 빈도(BR 소유) · 한도 값·분모 산식 · 헛트립 완화(Q2) · 익절 지정가와 청산의 경합 해소(Q1).

---

### 사용자 판정 질문

**Q1. 트립 패스에서 익절이 같이 걸린 종목의 잔량 청산이 최대 약 90초 늦어지는 것을 수용하는가?** (기본안: **수용**) → ✅ **수용**(2026-10-09 사용자 판정)
루프 뒤 판정에서 트립하면, 같은 패스에서 익절 지정가(1차 50% 등)가 먼저 나간 종목은 그 주문이 체결되거나 90초 만료 취소된 뒤에 잔량을 시장가로 판다. 대상은 **익절가에 도달한 = 이익 중인** 종목뿐이고, 지정가는 현재가 이하라 대개 즉시 체결된다. 막으려면 루프 안에서 익절을 트립 여부에 따라 바꿔야 하는데 그것은 §6.1 종목 판정 자체를 고치는 일이라 이 스펙 크기를 넘는다.

**Q2. 루프 앞 판정(묵은 값)의 헛트립 가능성을 현행대로 두는가?** (기본안: **둔다**) → ✅ **둔다**(2026-10-09 사용자 판정)
루프 앞 판정은 안전망으로 남기므로, 직전 저장 이후 반등한 계좌를 묵은 저가로 트립할 가능성(현행에도 있는 것)은 그대로다. 보수적 방향(손실 회피 > 수익 추구)이라 남기는 것을 권한다. 없애려면 안전망을 지워야 하고(안 ① · 기각) 그것은 예외 경로에서 판정 0회를 만든다.

> 면책: 이 문서는 모의투자 시스템의 설계 문서이며 투자 자문이 아니다. 모의투자 성과는 실거래 성과를 보장하지 않는다.
