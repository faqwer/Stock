# 스펙: 후보 BR — 보유 종목 현재가 갱신 · 정산의 묵은 `lastPrice`

> 상태: ✅ **종결 2026-10-27 — `BR-2` §12-4 실물 통과와 함께 아카이브** · ✅ **커밋 `50a69c3`(2026-10-09 · 리뷰 2회 차단 0 · `G-BR1~7`)** · ⏳ 보유가 있는 거래일 실물(검증 ③ · F11) → 아카이브 · ❌ **F11 불일치 2/2(10-23 `028050` 59,700≠59,800 · 10-26 `000100` 81,400≠81,700) → 재판정 = [`BR-2`](WORK-2026-10-26-br2-closing-price-source.md)(✅ 커밋 `85e64b2` · 실물은 BR-2 와 함께 · 함께 아카이브)** · 작성·판정 2026-10-08 · 원천: [백로그 후보 BR](../WORK-NEXT-backlog.md)
> ➡️ **재판정 스펙: [`BR-2`](WORK-2026-10-26-br2-closing-price-source.md)**(2026-10-26 · 종가 원천 = 오늘 D봉 · 종가 패스 15:35 · R3 대체 · KIS ±0 · 사용자 판정 대기) — 이 스펙은 `BR-2` 실물 통과와 함께 아카이브한다.
> 제0원칙 승인 2건:
> - **2026-10-01 사용자** — *"장중 보유 현재가 미러 push 증가(≈60초 × 보유 수 · 가격 변화 시만 · Supabase 무료 티어 안)"*.
> - **2026-10-08 사용자** — R2 종가 패스의 **KIS 호출 증가(+N/일 · 최대 3N · N=보유 수)**.
> 승인 범위와 이 스펙의 추정치 대조는 §6.

---

## 0. 사용자 판정 기록 (2026-10-08)

**Q1. 정산·재배치가 쓸 "종가" 의 원천 → A안 확정.** 데몬이 15:30~15:40 `CLOSED` 구간에 보유 종목 시세를 1회 읽어 `savePositions` 로 남긴다(R2). KIS 증가는 제0원칙 승인 완료. ⚠️ 전제 *"15:30 이후 `stck_prpr` = 당일 종가"*(F11)는 **미확인 · 첫 거래일 실측 항목**으로 남는다(§검증 ③).
- 배경: 가격 저장 스로틀(R1)만으로는 종가가 파일에 **절대 들어가지 않는다** — 데몬의 마지막 보유 패스는 15:29:5x 의 `POST_AUCTION` 이고 그 시각 `stck_prpr` 는 15:20 직전 체결가다(`AU-3` 의 *"15:20 관측값 < 종가"* 가 그 실관측).
- **기각 B안** — `rollover-lines` 가 `closingPrice` 를 오늘 D봉 종가로 바꾸는 안. 기각 사유: `settle-day` 스냅샷·장후 요약이 그대로 틀린다(스냅샷이 캔들 수집 **앞**에서 만들어진다 · `settle-day.mjs:199` vs `:321`) · `--no-candles` 날 폴백 · **재배치 위험 로직의 입력 원천 변경**이라 리뷰 부담이 크다.
- **기각 C안** — 종가 축 제외(R1 + 경고만). 기각 사유: 재배치가 종가 아닌 값으로 손절선을 계속 긋는다(요구 1 불충족).

**Q2. 저장 방식 → 파일+미러 동반 60초 스로틀 확정.** `savePositions` 단일 경로 원칙에 부합한다. 미러 전용은 ① 별도 push 경로를 새로 만들고 ② 원격 `doc` 이 로컬 파일보다 새로워져 `AU-3` 동기화가 원격을 옛 로컬 값으로 되덮으며 ③ 데몬이 **매 tick 파일을 다시 읽어**(`daemon.mjs:705`) 정산·재배치·일일 손실 판정·GUI 로컬 상태가 계속 묵는다.
- **"매 tick 쓰기 금지" 의 해석(확정):** *매 tick(5초)·매 보유 패스(10초)가 아니라 **60초에 1회 이하 · 가격이 변했을 때만*** 쓴다. 참고로 `daemon-status.json` 은 이미 5초마다 같은 `writeJSON` 으로 쓰인다(`daemon.mjs:209-217` · `:2326`) — 60초 쓰기는 새 I/O 축이 아니다.

**Q3. 일일 손실 판정 지연 → 이 스펙 비범위 확정.** 이 스펙은 지연을 **≤ 약 70초**(저장 60초 + 패스 10초)로 줄이는 데서 멈춘다. 판정 위치 이동·시세 오버레이는 리스크 로직 변경이라 **[후보 `BZ`](../WORK-NEXT-backlog.md)** 로 분리 등록했다(근거 `daemon.mjs:1093`·`:705` · 기획자 선행 · 착수 조건 `BR` 커밋 뒤).

---

## 목적

보유 종목의 가격 관측값(`lastPrice`·`lastPriceAt`)을 **기존 단일 저장 경로(`savePositions`)로, 60초 이하 빈도로** 파일·미러에 남기고 장 마감 뒤 종가를 1회 기록해, 화면·장후 정산·재배치·일일 손실 판정이 묵은 값을 먹지 않게 한다.

## 1. 실측으로 확인한 전제 (2026-10-08 · 코드)

| # | 사실 | 근거 |
|---|---|---|
| F1 | 보유 패스는 시세를 받으면 `positionsData.positions[i]` 의 `lastPrice`·`lastPriceAt` 을 갱신하지만, 저장은 `changed`(패치·주문·eodExit 전송)일 때만 한다 | `engine/daemon.mjs:1161-1189` |
| F2 | **tick 마다 파일을 다시 읽는다** — 위 메모리 갱신은 그 tick 이 끝나면 버려진다(백로그의 "메모리에만 반영" 은 정확히는 "그 tick 동안만") | `engine/daemon.mjs:705` |
| F3 | 일일 손실 판정이 그 파일 값을 먹는다(→ `BZ`) | `engine/daemon.mjs:1093` · `:1706-1722` |
| F4 | 장후 소비자가 파일 `lastPrice` 를 **종가로 취급**한다: `rollover-lines` `closingPrice = pos.lastPrice ?? pos.avgPrice` → 손절 본전 상향·국면 손절 재계산·`STOP_BELOW_CLOSE`·`STALE_POSITION` 판정·트레일링 `peakPrice` 의 입력(**손절선 축**) · `settle-day` 스냅샷 미실현(`summarizePositions`) → GUI 스냅샷·장후 텔레그램 요약 | `scripts/rollover-lines.mjs:304-309,339,396-421,465` · `scripts/settle-day.mjs:61,199` · `engine/summary.mjs:39-41` · `gui/main/postmarket.ts:212` |
| F5 | 그 밖의 소비자: `build-plan` 코어 예약(`lastPriceAt` ≥ 오늘 08:30 이 아니면 KIS 재조회 — **신선도 판정 있음 · 안전 방향**) · GUI 로컬 상태(`buildStatus`) · 드라이런 시장가 체결가 추정 · eodExit 매도 알림의 시세 실패 폴백 · `core-monthly` 축소 대상 선정(`Y-2` 미배선 · 오늘 미도달) | `scripts/build-plan.mjs:608-617` · `gui/main/daemonControl.ts:490-521` · `engine/executor.mjs:507` · `engine/daemon.mjs:1134-1135` · `scripts/core-monthly.mjs:302` |
| F6 | `positions.json` 쓰기 경로 전수: **데몬** `savePositions`(파일+`markPositions`) 호출 4곳 `:810`(체결 반영)·`:981`(진입)·`:1188`(보유 패스)·`:1496`(취소) + 부팅 `markPositions` 1곳 `:2265`(파일 쓰기 없음 · 읽은 값 그대로 미러) · **`rollover-lines`** `:565`(미러 push 없음) · **`sync-state`** `:710·719`(CAS · 원격은 자체 upsert `:741-743`) · GUI main 쓰기 0건 | 위 줄 · `gui/main` grep |
| F7 | 미러 positions 슬롯은 `markPositions` 하나가 채우고(코얼레싱), 드레인은 upsert 후 실거래는 `ownedTickerDeleteFilter`(인지 집합 − 현재), 드라이런은 `staleTickerFilter` 로 지운다. upsert 는 `return=minimal` | `engine/mirror/index.mjs:271-282,551-567` · `engine/mirror/rest.mjs:140` |
| F8 | 미러 행은 `last_price` 컬럼과 `doc`(로컬 객체 전체 · v22+)을 싣는다 — 스키마 변경 불필요 | `engine/mirror/map.mjs:88,109` |
| F9 | `sync-state` 는 원격 채택 문서의 `lastPrice` 를 **KIS 현재가로 대체**한다(비교 아님 · R3-6) · 로컬 채택 문서는 건드리지 않는다 · 데몬 가동 중에는 커밋하지 않는다 | `engine/sync/decide.mjs:498-506,651,663` · `scripts/sync-state.mjs:694-695` |
| F10 | 시간 축: `REGULAR` 09:00~15:20 · `POST_AUCTION` 15:20~15:30 · 그 뒤 `CLOSED` · 데몬은 15:40 에 스스로 끝난다 · 보유 패스는 `REGULAR`·`POST_AUCTION` 에서만 | `engine/calendar.mjs:6-8,112-114` · `engine/daemon.mjs:1083,2360` |
| F11 | ⚠️ **확인 필요(첫 거래일 실측):** KIS `inquire-price` 의 `stck_prpr` 가 15:30~15:40 에 **당일 종가**인지. 공개 자료로 확정하지 못했다(현재가 = 마지막 체결가라는 일반 서술뿐) | WebSearch 2026-10-08 |

## 2. 범위 / 비범위

**범위:** R1(보유 패스 가격 저장 스로틀) · R2(종가 패스) · R3(장후 종가 신선도 경고) · R4(문서).

**비범위 (⛔ 이 스펙으로 하지 마라):**
- 미러 전용 함수·슬롯 신설(`markHoldingPrice` 류) — Q2 판정.
- 일일 손실 판정 위치·시세 오버레이 변경 — Q3 판정 · **[후보 `BZ`](../WORK-NEXT-backlog.md)** 소유.
- `rollover-lines` 의 `closingPrice` 원천 변경 — Q1 B안 기각.
- `rollover-lines` 결과의 미러 push · 웹/GUI 화면 변경(데이터만 신선해진다 · 화면은 이미 `last_price`·파일을 읽는다).
- 환경변수·설정 플래그 신설(주기는 상수).
- `postgres_changes` 구독·publication 변경(positions 는 60초 폴링 유지).

## 3. 변경 대상

- `engine/daemon.mjs` — `maybeHoldingPass` 끝에 가격 저장 분기(R1) · 순수 함수 `priceSaveDue`·`closingPassDue` export · 종가 패스 함수 + `tick()` 배선(R2)
- `engine/summary.mjs`(또는 같은 성질의 순수 모듈) — `staleCloseTickers` (R3 · I/O 0)
- `scripts/rollover-lines.mjs` — R3 경고 1줄(동작 무변경)
- `scripts/settle-day.mjs` — R3 경고 1줄(동작 무변경)
- `scripts/test-gate.mjs` · (필요 시) `scripts/test-supabase-mirror.mjs` — `G-BR*`
- `docs/ARCHITECTURE.md` §4.3 · `CLAUDE.md`(BR ⚠️ 서술 — **종결 시**) · 백로그 BR 절
- `state/positions*.json` — **필드 추가 없음 · 마이그레이션 불필요**(기존 `lastPrice`·`lastPriceAt`). `lastPriceAt` 이 없는 옛 포지션은 R1 의 날짜 조건으로 첫 패스에 채워진다.
- Supabase — **마이그레이션 없음**(`last_price`·`doc` 기존 컬럼).

## 4. 규칙

### R1. 보유 패스 가격 저장 스로틀 (`maybeHoldingPass`)

1. 상수 `PRICE_SAVE_SEC = 60`(환경변수 아님) · 모듈 변수 `lastPriceSaveSec = 0`.
2. 패스 시작 시 `priceDirty = false`.
3. 종목 루프에서 `lastPrice: q.price, lastPriceAt` 을 쓰는 **바로 그 자리**(`:1166-1172`)에서, `p`(이번 tick 에 파일에서 읽은 값) 기준으로
   `q.price !== p.lastPrice` **또는** `p.lastPriceAt` 의 KST 날짜 ≠ 오늘 KST 날짜(부재 포함) 이면 `priceDirty = true`.
   - ⛔ `lastPriceAt` 의 시각 차이만으로 dirty 로 보지 마라(그러면 매 패스 dirty → 승인 문구 "가격 변화 시만" 위반).
4. 루프 뒤:
   - `changed` 이면 → 기존 그대로 `savePositions` · `lastPriceSaveSec = nowSec`.
   - 아니고 `priceSaveDue({ changed, priceDirty, nowSec, lastPriceSaveSec })` 이 참이면 → `positionsData.updatedAt = now` · `savePositions(positionsData)` · 성공 시 `lastPriceSaveSec = nowSec`.
     - **이 분기의 예외는 삼키고 `⚠️` 로그 1줄**(관측 저장이 tick 을 죽이면 그 tick 의 진입·하트비트 스탬프가 사라진다 — 하트비트 파일과 같은 원칙). `lastPriceSaveSec` 를 올리지 않으므로 다음 패스가 재시도한다.
     - `changed` 분기의 예외 처리는 **현행 유지**(바꾸지 마라).
5. `priceSaveDue` = `!changed && priceDirty && nowSec - lastPriceSaveSec >= PRICE_SAVE_SEC`. 순수 함수 · export.
6. ⛔ 루프 **안**에서 `savePositions`·`writeJSON`·`markPositions` 를 부르지 마라.

### R2. 종가 패스

1. 모듈 래치 `closingPass = { done: false, attempts: 0, lastAttemptSec: 0 }`(프로세스 단위 · 같은 날 재기동이면 다시 돈다 — 종가를 다시 쓰는 것이라 무해).
2. `closingPassDue({ phase, hhmm, tradingDay, done, attempts, nowSec, lastAttemptSec })` 순수 함수 · export:
   `phase === 'CLOSED' && tradingDay && 1530 <= hhmm && hhmm < 1540 && !done && attempts < 3 && nowSec - lastAttemptSec >= 30`.
3. 배선: `tick()` 의 `await maybeHoldingPass(positionsData, phase)`(`:827`) **바로 뒤**. `shutdownRequested` 이면 건너뛴다(종료를 KIS 로 늦추지 않는다 · `lateBaseEquityPass` 와 같은 이유).
4. 본문: `attempts += 1` · `lastAttemptSec = nowSec`(시도 **전**에 올린다) → `qty > 0` 인 각 포지션에 `fetchPriceSafe(ticker)` → `q && priceIsSane(q.price, q.previousClose)` 이면 `lastPrice`·`lastPriceAt` 갱신, 아니면 실패로 센다(기존 값 유지 · ⛔ 지어내지 마라).
   1건 이상 갱신했으면 `updatedAt` 갱신 후 `savePositions` 1회. 실패 0건이면 `done = true`.
5. ⛔ 이 패스는 **판정·주문을 하지 않는다** — `evaluateHolding`·`evaluateEodExit`·`executeSellSignal`·주문 함수 호출 0건. `pendingOrder` 가 붙은 포지션도 가격만 갱신한다.
6. ⛔ 시세 조회 경로를 새로 만들지 마라 — `fetchPriceSafe` 하나(연속 실패 경보도 그쪽이 소유).
7. 보유 0건이면 KIS 0회.

### R3. 장후 종가 신선도 경고 (동작 무변경)

1. 순수 함수 `staleCloseTickers(positions, todayYmd)` → `lastPriceAt` 이 부재 · 파싱 불가 · KST 날짜 ≠ `todayYmd` · KST 시각 < 15:30 인 포지션의 티커 배열.
2. `rollover-lines`: 재배치 계산 **전**에 1회 호출, 비어 있지 않으면 stderr 에
   `⚠️ 종가가 아닌 관측값으로 재배치한다 — <티커 목록> (lastPriceAt 이 오늘 15:30 이전)` 1줄. **계산·저장·exit code 무변경.**
3. `settle-day`: 스냅샷 저장 뒤 콘솔에 같은 형식 1줄(`미실현은 종가 기준이 아니다`). 스냅샷 구조 무변경.
4. ⛔ 이 경고를 근거로 재배치를 건너뛰거나 exit code 를 바꾸지 마라(재배치 유실 = 어제 손절선 잔존 · 더 나쁘다).
5. 이 경고가 나는 날 = 종가 패스가 못 돈 날(데몬이 15:30 전에 멈춤 · 시세 3회 실패)이다 — 조용한 묵은 값을 시끄럽게 만드는 것이 목적이다.

### R4. 문서

- `ARCHITECTURE.md` §4.3: `lastPriceAt`(종목별 관측 시각) 추가 · 저장 주기(변경 시 즉시 + 가격만 바뀌면 ≤60초 + 15:30~15:40 종가 1회) 1문단.
- `CLAUDE.md` "확정된 설계 결정" 의 `⚠️ 보유 종목은 실시간이 아니다 (BR)` 서술을 **종결 커밋에서** 새 사실로 교체(⛔ 구현 전에 고치지 마라).

## 5. 불변식

- `writeJSON(POSITIONS_FILE, …)` 은 데몬 안에서 **`savePositions` 본문 1곳뿐**이다. 데몬의 `markPositions(` 호출은 `savePositions` 본문 + 부팅 `:2265` **2곳뿐**이다.
- 미러에 보유 가격 전용 슬롯·함수를 만들지 않는다 — `state.slots.positions = {` 대입은 `markPositions` 1곳.
- 가격만 바뀐 저장은 **60초에 1회 이하**, 보유 패스 루프 밖에서만.
- 판정 순서(§6.1)·손절 우선·손절선 하향 금지 무변경. 종가 패스는 주문 0건.
- 실거래 파티션: 티커 집합이 그대로인 가격 저장은 **DELETE 요청 0건**(`ownedTickerDeleteFilter([])` = null · `BT`).
- `AU-3`: `withKisLastPrice` 의 **대체**를 비교로 되돌리지 않는다 — BR 이후에도 원격 `doc.lastPrice` 는 종가 패스 실패·조기 종료로 종가와 다를 수 있다(15:2x 관측값). `G-AU3 ⓒ-2` 무수정 초록.
- `positions` 는 Realtime publication 밖 · 웹은 60초 폴링 유지.
- 보유 감시·체결 조회는 tick 예산 대상이 아니다 — R1 은 동기 파일 쓰기 1회(ms 단위)라 관심 루프 예산(`TICK_BUDGET_MS`)과 무관하고, R2 는 `CLOSED` 구간(관심 루프 미가동)에서만 돈다.

## 6. 비용 · 토큰 영향 (제0원칙 승인 대조)

**LLM:** +0회/일(전부 룰).

**Supabase 쓰기(2026-10-01 승인 범위):**
- 가격 저장 → 미러 positions upsert: 09:00~15:30 = 390분 → **최대 390회/거래일**(가격이 안 움직이면 0) + 종가 패스 1~3회(15:30~15:40 · 2026-10-08 승인에 포함).
- 요청 1회 = HTTP POST 1건에 N행(N=보유 수) · `return=minimal`(응답 본문 0 → egress ≈ 0).
- 행 크기 ≈ 1~2KB(`doc` jsonb 포함). **N=5 기준 ≤ 1,950 행 갱신/일 · ≤ 약 4MB/일 · 월(20거래일) ≤ 약 80MB 인그레스.** N=10 이면 두 배.
- DB 크기: positions 는 N행 그대로(upsert · dead tuple 은 autovacuum) → 무료 티어 500MB 에 영향 없음. Realtime 메시지 0(publication 밖).
- 드라이런만: push 마다 `staleTickerFilter` DELETE 1건 추가(≤390회/일).

**로컬 파일:** `positions.json` ≤ 약 391회/일 원자적 쓰기(비교: `daemon-status.json` 은 이미 5초마다 = 약 4,680회/일).

**KIS (2026-10-08 승인):** R1 은 **+0**(이미 받은 시세를 저장할 뿐). R2 는 **+N/일 · 최대 3N/일**(N=보유 수 · `CLOSED` 구간이라 손절 감시 시세와 경합 없음 · 보유 0건이면 0).

## 7. 배정

| 작업 | 담당 에이전트 |
|------|---------------|
| R1~R3 구현 + `G-BR*` + R4 문서(§4.3) | trading-engineer |
| 화면 | **불필요** — GUI·웹은 이미 `last_price`·파일 값을 그린다(데이터만 신선해진다) |
| 구현 리뷰(데몬 보유 패스 · 재배치 입력 — 예외 없이) | code-reviewer |
| 종결 커밋 · `CLAUDE.md` BR 서술 교체 · 아카이브 | git-release-manager (사용자 요청 시) |

## 8. 게이트 (`scripts/test-gate.mjs` · async 는 `await check` · 역주입은 **exit code 로만** 판정)

| ID | 종류 | 단언 | 역주입(빨개져야 한다) |
|---|---|---|---|
| G-BR1 | 소스 grep | `daemon.mjs` 의 `writeJSON(POSITIONS_FILE` = 1건이고 `function savePositions(` 본문 안 · `markPositions(` 호출 = 2건(`savePositions` 본문 · 부팅) · `mirror/index.mjs` 의 `state.slots.positions = {` = 1건 · `export function mark…Price` 는 `markWatchPrice` 뿐 | `maybeHoldingPass` 에 `markPositions(positionsData)` 직접 호출 추가 |
| G-BR2 | 값 | `priceSaveDue`: changed=true→false · dirty=false→false · 경과 59→false · 60→true · 첫 패스(last=0)→true | `>= PRICE_SAVE_SEC` → `>= 0` |
| G-BR3 | 배선 grep | `maybeHoldingPass` 본문(함수 경계 = **진짜 줄바꿈**)에서 종목 `for` 루프 구간 안 `savePositions`·`writeJSON`·`markPositions` 0건 · 루프 뒤에 `priceSaveDue(` → `savePositions(` 순서 · `priceDirty` 대입이 `lastPriceAt` 대입과 같은 블록 · 가격 분기의 `try`/`catch` 존재 | 루프 안에 `savePositions(positionsData)` 삽입 · `catch` 제거 |
| G-BR4 | 값 | `closingPassDue`: CLOSED·1530 → true · 1529 → false · 1540 → false · POST_AUCTION → false · 비거래일 → false · attempts=3 → false · done → false · 간격 29초 → false | `1530 <=` → `1520 <=` |
| G-BR5 | 배선 grep | `tick()` 에서 `maybeHoldingPass(positionsData, phase)` 뒤에 종가 패스 호출 · 그 함수 본문에 `fetchPriceSafe(`·`priceIsSane(`·`savePositions(` 존재 · `evaluateHolding`·`evaluateEodExit`·`executeSellSignal`·`placeOrder` 0건 · `shutdownRequested` 검사 존재 | 본문에 `evaluateHolding(` 추가 |
| G-BR6 | 값 (미러 스텁) | 실거래 미러에 같은 티커 집합으로 `lastPrice` 만 다른 `markPositions` 3회 + 드레인 → **DELETE 요청 0건** · upsert 행의 `last_price` 가 마지막 값 | 드레인의 실거래 분기를 `staleTickerFilter(tickers, false)` 로 교체 |
| G-BR7 | 값 + grep | `staleCloseTickers`: 부재·파싱불가 → 포함 · 오늘 15:29 → 포함 · 오늘 15:31 → 제외 · 어제 15:31 → 포함 · `rollover-lines`·`settle-day` 가 각각 호출(grep) · `rollover-lines` 의 `closingPrice` 줄 무변경(grep) | 시각 조건 `< 1530` → `< 1520` |
| (기존) | — | `G-AU3 ⓒ-2`·`G-BT*`·`G-BO8`·`test-supabase-mirror` **무수정 초록** | — |

역주입은 각 1회 · 실행 후 원복 · 결과(exit code)를 리뷰에 첨부한다.

## 9. 리스크

- **재배치 결과가 바뀐다.** 종가가 15:2x 관측값과 다르면 익일 손절선이 달라진다 — 의도한 교정이지만 **손절선 축의 동작 변경**이다. 리뷰어는 `isValidStop`(종가 위 손절 거부)·하향 금지가 그대로인지 본다(코드는 안 바뀌고 입력만 신선해진다).
- **`updatedAt` 의미 변화.** 가격만 바뀌어도 ≤60초마다 전진한다 → `build-plan` 파일 신선도 조건(조건 2)이 더 자주 참. 종목별 `lastPriceAt`(조건 3)이 그대로 지키므로 안전 방향 유지.
- **Windows rename 경합.** GUI `buildStatus` 가 읽는 중 rename 실패(EPERM) 가능 — 이미 `changed` 저장에서 같은 위험이 있고, 가격 분기는 예외를 삼켜 다음 패스가 재시도한다.
- **F11 미확인.** 15:30~15:40 `stck_prpr` 가 종가가 아니면 R2 는 15:2x 값을 한 번 더 쓸 뿐이다(해는 없고 효과도 없음). 첫 거래일 실측에서 불일치가 나오면 **구현을 멈추지 말고** 결과를 기획자에게 되돌린다(종가 원천 재판정 — 기각한 B안 재검토 포함).
- **두 PC.** 교차 동작 변경 없음(BT 인지 집합·hostGuard 무관). 옛 빌드 PC 는 그대로 묵은 값을 올릴 뿐이다.
- **일일 손실 판정 잔여 지연(≤ 약 70초).** 이 스펙의 비범위 — `BZ` 가 소유한다.

## 검증 방법

명령은 [`docs/COMMANDS.md`](../COMMANDS.md) 를 실행 직전에 연다.

1. `node scripts/test-gate.mjs` — `G-BR*` 포함 전부 초록 · 역주입 7건 exit code 빨강 확인. `test-supabase-mirror` 초록.
2. 장중 드라이런 `node --env-file=.env engine/daemon.mjs --dry-run`(보유 드라이런 포지션 있는 상태): `state/positions.dryrun.json` 의 mtime 이 **가격이 움직일 때만, 60초 간격 이하로** 바뀌는지 · 10초마다 바뀌지 않는지 · Supabase `positions`(`dry_run=true`) 의 `last_price` 가 따라오는지.
3. 첫 거래일 실물(paper): 15:30~15:40 로그에 종가 패스 1회 → `settle-day` 뒤 `state/candles/<티커>` 의 오늘 D봉 종가와 `positions.json` 의 `lastPrice` 대조(**F11 실측**) · 스냅샷 미실현이 종가 기준인지 · R3 경고가 **안 나오는지**. 반대로 15:30 전에 데몬을 멈춘 날 R3 경고가 **나오는지**.
   - ⚠️ 종가 패스는 15:30 직후 **1회 성공하면 끝난다** — 종가 단일가에 랜덤엔드(최대 약 30초)가 걸리면 그 값이 종가가 아닐 수 있는데, `lastPriceAt` 이 15:30 이후라 **R3 경고도 안 난다**. 종가 패스 **로그 시각**과 D봉 종가를 함께 대조하고, 어긋나면 기획자에게 넘긴다.
   - **2026-10-23 실측 (`028050` · mini_pc · 판독 2026-10-26):** ✅ 종가 패스 1회(15:30:05 KST · `종가 패스 1회차 — 갱신 1건`) · `lastPrice` **59,700** · ✅ 15:40 정상 종료 · ✅ R3 경고 0건(`rollover-2026-10-23.log` 에 `종가가 아닌 관측값` 없음 · GUI 로그 싱크가 stderr 도 기록) · ❌ **F11 불일치 — D봉 10-23 종가 59,800**(`state/candles/028050.json` · `updatedAt 2026-10-26T06:51:11Z` · 10-26 시가 59,400). 15:30:05 의 `stck_prpr` 이 종가 단일가 확정 전 값으로 보인다(랜덤엔드 가설 · 위 ⚠️ 조건이 그대로 일어났다) — **R3 경고가 안 나는 채로 종가가 아닌 값**이 남은 사례. → **기획자 재판정 대상**(종가 원천 · 종가 패스 시각/재시도 · 기각한 B안 재검토 · 백로그 🔬 `BR` 행). 참고: 10-23 15:01~15:10 `028050` 타임아웃 5000ms 3회(각 1회 연속).
   - **2026-10-26 실측 (`000100` · mini_pc · 두 번째 표본):** ✅ 종가 패스 1회(15:30:02.094 KST · `갱신 1건` · 15:30~15:40 실패·재시도 0) · `lastPrice` **81,400** · `lastPriceAt` 15:30:02.091(로그와 3ms) · 장후 `rollover`·`sync-state`·`settle-day` 가 값을 덮지 않음(스냅샷 `lastPrice 81400` · `unrealizedPct -3.44`) · ✅ 15:40 정상 종료 · ✅ R3 경고 0건 · ❌ **D봉 10-26 종가 81,700**(−300원). → **두 표본 모두 같은 모양**(1회차에서 끝난 15:30:0x 값 < 종가 · R3 미발동) — 15:30 직후 `stck_prpr` 은 종가 단일가 반영 전 값이라는 가설이 굳어진다. **F11 전제 기각 판정 재료 확보 → 기획자 재판정**(종가 원천 · 패스 시각/재시도 · B안).
4. 장중 GUI·웹 보유 현재가가 ~70초 안에 갱신되는지(2026-09-30 재현 조건: 새 고점 없이 오르내리는 종목).

> 본 문서는 자동매매(모의) 시스템의 개발 스펙이며 투자 자문이 아니다.
