# 스펙: 후보 CA — 월간 보유 리밸런싱 탈락 매도 (③ §4.5 ㈎) · `BY` 다이얼 잠금 해제

> ⚠️ **DN-3 가 흡수했다 (2026-11-05 · [DN-3 스펙](../WORK-2026-11-05-dn3-index-core-spec.md) C-2).** 장후 탈락 예약(`CORE_REBALANCE_OUT`)·`coreRebalanceVerdict`·편성 보류(`CORE_REBALANCE_PENDING`)는 삭제됐고, 목표 밖 월간 보유는 재조정일 2단계에서 목표 0주로 매도된다(매도 먼저 → 체결 확인 → 매수). 아래 본문은 이력이다 — ⛔ 탈락 예약을 되살리지 마라. 배포 전 심긴 예약은 그대로 발동한다(G-DN3).

> **상태:** 📝 스펙 작성 2026-10-12 · 🚨 리스크 로직 · 크기 **M** · **사용자 판정 완료 2026-10-12 — Q1~Q4 전부 (A)(§9)** · ✅ **커밋 `a0a52ca`(2026-10-12 · 리뷰 차단 0 · `G-CA1~8`)** · ✅ §11-3 드라이런 실물 통과 2026-10-16 · ✅ **종결 2026-11-09 — §11-4·5 실물은 대상 소멸**(11-02~06 전부 DOWNTREND 로 11월 소비 0 · DN-3 C-1·C-2 `ea01126` 가 탈락 판정·편성 보류·장후 예약을 전 종목 재조정으로 흡수 · 두 PC 배포는 11/30 장후 전 · 사용자 판정 2026-11-09 · §11-6)
> ⚠️ **이 스펙의 장치는 현행 코드에 없다** — `coreRebalanceVerdict`·`CORE_REBALANCE_PENDING`·`rollover-lines` 탈락 예약 패스는 DN-3 C-2 에서 지워졌고 남은 것은 옛 빌드 잔여 예약용 라벨(`engine/daemon.mjs` `CORE_REBALANCE_OUT`)뿐이다. 현행 정본은 [DN-3 스펙](../WORK-2026-11-05-dn3-index-core-spec.md) C-1·C-2.
> **근거:** [백로그 후보 CA 절](../WORK-NEXT-backlog.md) 정할 것 1~6(7번 표시명은 `CC` 가 가져가 종결) · [③ 아카이브](WORK-2026-08-30-strategy-engine-03-monthly-track.md) §4.5·§4.5.1·§7.2·§7.3·§7.3.2·§7.4·§7.5 · [`BY` 아카이브](WORK-2026-10-11-by-core-dial.md) §0 판정 8·9·10 · §4.2 · §5
> ⛔ 승인만으로 다이얼 잠금을 풀지 마라 — 해제는 **이 스펙의 구현 커밋 안에서**(`BY` §5 · 워크플로우 D 5번).

---

## 0. 착수 전제 실측 (2026-10-12 · 기획자 · 코드 판독)

| # | 전제 | 결과 | 근거 |
|---|------|------|------|
| P1 | ㈎ 를 내는 코드가 0줄인가 | ✅ **0줄 확인** | `engine/risk.mjs::REASON` 9값에 리밸런싱 값 없음 · `rollover-lines.mjs:384` 코어 조기 return 은 `eodExit` 를 심지 않음 · `:340-343` 보유기간 룰·`:540` F 패스 모두 `capitalBucket === 'core'` 제외 · `core-monthly.mjs` 의 쓰기는 `cache/factors/latest.json`·아카이브·월간 로그뿐(positions 쓰기 0) |
| P2 | 코어 보유가 지금 있는가 | ✅ **LHJ2-PC 0건** — 리포 `state/positions.json` 1건(`satellite`) · `positions.dryrun.json` 없음 · 설치본 데이터 루트(`%LOCALAPPDATA%\StockDaemon\state`)에 positions 파일 없음 · `settings.core_pct = 0` · ⚠️ **mini_pc 미확인 → 착수 실측 E1** | 파일 판독 |
| P3 | `eodExit` 소비자가 코어에도 발동하는가 | ✅ **몫 무관하게 발동** — `daemon.mjs:1185` `phase === 'REGULAR' && p.eodExit` 에 `capitalBucket` 조건 없음 · `risk.mjs::evaluateEodExit` 의 사유 소멸 재검사는 `UNARMED_STOPLOSS` 한정(`:57`) → 새 사유는 그대로 발동 · 전량 시장가 `REASON.EOD_LIQUIDATE` · 손절·익절 판정보다 **먼저**(`:1182`) · `hasPendingOrder` 가드가 앞(`:1180`) | 코드 |
| P4 | 하위 사유가 `trades.jsonl` 에 남는가 | 남지 않는다(기존 `STALE_POSITION`·`MAX_HOLDING_DAYS` 와 같음) — `reasonLabel` 은 알림 라벨로만 간다(`daemon.mjs:1199` → `templates.mjs:101`) | 코드 |
| P5 | 장후 순서 | `settle-day` → `rollover-lines` → `core-monthly` → `sync-state`(`gui/main/postmarket.ts:388-449`) — **재배치가 편성보다 먼저** 돈다 | 코드 |
| P6 | 스냅샷 세대의 원천 | `(monthKey, coreScoring.asOfDate)` — `engine/sync/decide.mjs::factorGenCmp`(비공개) · 형식 검사 `factorDocProblem`(비공개) | 코드 |
| P7 | 계획의 세대가 데몬 진입 지점까지 닿는가 | ✅ `daemon.mjs:784` `plan` 이 `newPos` 조립(`:999`)과 같은 스코프 · `plan.coreScoring` = 스냅샷 `coreScoring` 원본(`build-plan.mjs:1455`) | 코드 |
| P8 | 원격 포지션 문서 가드가 새 필드를 막는가 | 막지 않는다 — `positionDocProblems`(`decide.mjs:414`)는 ticker·entryDate·holdingDays·qty·stopLoss 만 본다 · 미러 `doc` 은 무손실 사본(`map.mjs:117`) → **마이그레이션 불필요** | 코드 |

**현재 스냅샷:** `cache/factors/latest.json` = `2026-10` · asOfDate `2026-09-30` · 미소비 · 비강제.

---

## 1. 목적

월간 보유 종목이 새 팩터 스냅샷에서 빠지면 **기존 `eodExit: NEXT_OPEN` 메커니즘으로 익일 시가에 전량 매도**하고, 그 매도가 끝나기 전에는 그 세대의 신규 월간 보유 편성을 열지 않으며, 같은 커밋에서 `BY` 다이얼 잠금을 푼다.

## 2. 범위 · 비범위

**범위**
1. 탈락 판정 순수 함수 1벌(`R1`) · 포지션 세대 필드 `coreGen`(`R2`) · 재배치의 탈락 예약 패스(`R3`) · 알림 라벨(`R4`) · `build-plan` 편성 보류 게이트(`R5`) · `apply-plan` 세대 대조 1줄(`R6`) · 다이얼 잠금 장치 제거(`R7`) · 문서(`R8`).

**비범위 (만들지 않는다)**
- ⛔ 새 매도 경로·새 `REASON` 값(⑤ 판정 ② · `AB`). 매매 경로는 기존 `eodExit` 그대로다.
- ⛔ 잔류 종목의 비중 재조정(증액·감액 매도). ③ 이 정의하지 않았고 요청되지 않았다.
- ⛔ `Y-2`(월중 배율 축소 매도) — `BY` 판정 10 수용 잔여 그대로.
- ⛔ 예약 취소 UI · 탈락 사유의 `trades.jsonl` 기록 필드(P4 — 기존 하위 사유와 같은 규약을 유지한다).
- ⛔ 재시도 창(1~5거래일) 변경 · 소비 표기 규약 변경 · F 패스 변경.
- ⛔ `BY-B` 리뷰 권고 ②(장후 `sync-state` ↔ GUI 저장 lost-update) — 별도 후보 판단 대상 그대로.

---

## 3. 규칙 (결정론)

### R1. 탈락 판정 — 순수 함수 1벌

`scripts/core-monthly.mjs` 에 `export function coreRebalanceVerdict(pos, snap)` → `'OUT' | 'KEEP' | 'UNKNOWN'`. (③ 소유 파일 · `build-plan` 은 이미 import 한다. `rollover-lines` 가 import 할 때 **최상위 부작용·순환이 생기면** `engine/` 의 순수 모듈로 옮긴다 — 위치는 개발자 판단, ⛔ 사본 금지.)

순서대로 첫 결론을 반환한다:
1. `positionBucket(pos) !== 'core'` → `'KEEP'` (몫의 정의는 `engine/state.mjs::positionBucket` 하나 · `BY`).
2. `snap` 이 `factorDocProblem(snap) !== null` 이거나 `!Array.isArray(snap.scored)` → `'KEEP'` (스냅샷을 모르면 **팔지 않는다**).
3. `pos.coreGen` 이 `{ monthKey: /^\d{4}-\d{2}$/, asOfDate: ISO 날짜 }` 형식이 아니면 → `'UNKNOWN'`.
4. `g = factorGenCmp(snap, { monthKey: pos.coreGen.monthKey, coreScoring: { asOfDate: pos.coreGen.asOfDate } })` · `g <= 0` → `'KEEP'` (그 세대 또는 더 새 세대로 산 종목 — 로컬 스냅샷이 묵은 PC 에서 거짓 매도를 막는다).
5. `snap.monthKey === pos.coreGen.monthKey && snap.forcedRebalance !== true` → `'KEEP'` (같은 달의 비강제 새 세대는 정상 경로에 없다 — `AU-5` 이상 상태에서 팔지 않는다). **Q4 가 (B)면** 이 항목은 `snap.monthKey === pos.coreGen.monthKey` → `'KEEP'` 로 바뀐다.
6. **Q1 (A):** `snap.scored` 의 `String(ticker)` 집합에 `String(pos.ticker)` 가 있으면 → `'KEEP'`. *(Q1 (B)면 "`scored` 에서 순위가 `core_max_positions` 이내" — §9.)*
7. → `'OUT'`.

- `factorDocProblem`·`factorGenCmp` 는 `engine/sync/decide.mjs` 에서 **export 해 재사용**한다(⛔ 사본 · `AU-5` 의 세대 정의를 두 벌로 만들지 마라).
- ⛔ **날짜 비교 금지**(`entryDate` 대 `asOfDate` 등 · `AU-5`/`0023` 조항과 같은 결). 세대 비교는 `factorGenCmp` 뿐이다.

### R2. 포지션 필드 `coreGen` (스키마 추가 · 마이그레이션 불필요)

- `engine/daemon.mjs` `newPos`: `capitalBucket === 'core'` 인 후보에만
  `coreGen: { monthKey: plan.coreScoring.monthKey, asOfDate: plan.coreScoring.asOfDate }`, 그 밖·`plan.coreScoring` 형식 위반이면 `null`(⛔ 지어내지 않는다 — `factorRank` 와 같은 규약).
- **진입 당시 확정 · 이후 불변**(`capitalBucket` 과 같은 불변식). rollover·재배치·동기화 어디서도 고치지 않는다.
- 기존 파일 읽기: 필드 부재 = `UNKNOWN`(R1-3). 새틀라이트·옛 포지션은 R1-1 에서 먼저 끝나 영향 0. P2 기준 **코어 보유 0건이라 이행 대상 0** — E1(mini_pc) 이 0이 아니면 착수 전 사용자에게 되돌린다.
- 미러: `doc` 무손실 사본으로 원격에 간다(P8) · DB 컬럼 추가 없음 · `VITE_APP_MIN_SCHEMA_VERSION` 무변경.

### R3. 재배치의 탈락 예약 패스 (`scripts/rollover-lines.mjs` · Q3 (A) 기준)

1. **위치:** `rolled = positions.map(rollover + holdingDays)` **뒤**, F 패스(`reserved` 루프) **뒤**의 별도 루프. ⛔ `rollover()` 안쪽·앞쪽 금지(앞에 두면 `STOP_BELOW_CLOSE` 를 덮는다) · ⛔ F 패스 루프에 합치지 마라(F 는 코어 제외가 규칙이다).
2. **입력:** `cache/factors/latest.json` 원문 1회 판독. 판독 실패·부재 → 패스 전체 no-op(로그 1줄 · exit code 무영향).
3. **대상:** `p.eodExit` 가 **없고** `coreRebalanceVerdict(p, snap) === 'OUT'` 인 포지션 →
   `{ ...p, eodExit: { reason: 'CORE_REBALANCE_OUT', scheduledAt: 'NEXT_OPEN' } }`.
   - ⛔ 이미 `eodExit` 이 있으면 덮어쓰지 않는다(사후 감사 · F 와 같은 규칙).
   - `pendingOrder` 는 보지 않는다 — 데몬이 pending 해소 뒤 다음 REGULAR tick 에 발동한다(`hasPendingOrder` 가드).
   - 손절선 유무와 무관하다(무감시 코어도 탈락이면 판다 — 매도 방향이라 보수적이다).
4. **`'UNKNOWN'`** 인 코어는 예약하지 않고 stderr 에 목록 출력 + **exit 2**(기존 *"저장됨 + 사람이 볼 것"* 의미 그대로).
5. **알림:** 예약 ≥ 1건이면 텔레그램 1건 — 기존 `notifyBlock` 재사용 · 제목 `월간 보유 리밸런싱 탈락 N건 — 익일 시초가 매도 예약` · 원인 `종목명(티커) 수량` 목록 · 안내 `새 팩터 스냅샷(<monthKey> · <asOfDate>)의 상위 종목에서 빠졌다. 익일 첫 정규장 tick 에 전량 시장가 매도한다.` · 마커 `rollover-core-rebalance-out`(드라이런은 `-dryrun` 접미 · 제목 앞 `(드라이런)` — 리뷰 권고 반영). 예약만으로는 exit code 를 바꾸지 않는다(정상 운영).
6. **`--preview`:** 메모리에서만 심고 출력한다(F 와 같음) · 알림 없음.
7. **드라이런 축:** 기존 `--dry-run`(→ `positions.dryrun.json`)을 그대로 따른다. 스냅샷은 시장 사실이라 두 파티션이 같은 파일을 읽는다 · 패스는 **자기 파티션 파일만** 쓴다.
8. **멱등:** 하루 1회는 기존 `rolledOverAt` 가드가 소유한다. 상태 기반이라 재실행해도 예약은 늘지 않는다(이미 `eodExit` 보유 · 매도된 종목은 파일에서 사라짐). 매도 주문이 만료·거부로 남으면 **다음 장후에 다시 예약된다**(복구 경로).
9. 헤더 주석 표(`:17-18`)에 1행: `월간 보유 & 새 스냅샷 탈락 | eodExit=CORE_REBALANCE_OUT 예약 (후보 CA)`.

### R4. 알림 라벨

`engine/daemon.mjs::eodExitLabel` 에 1줄: `CORE_REBALANCE_OUT` → `'🔵 월간 보유 리밸런싱 탈락 청산'`. `REASON`·`REASON_KO` 무변경(`AB` — `reason` 은 발동 메커니즘 = `EOD_LIQUIDATE` 이고 손익 축이 아니다).

### R5. `build-plan` 편성 보류 게이트 (정할 것 2 · Q2 (A) 기준)

1. 위치: `6.5) loadCoreSnapshot()` 직후 · 코어 루프(7-C) 앞.
2. `monthly.coreScoring` 이 있을 때(= 오늘 소비 가능한 스냅샷)만 판정한다: 비교 문서 `S = { monthKey: monthly.coreScoring.monthKey, coreScoring: monthly.coreScoring, scored: monthly.top, forcedRebalance: monthly.forcedRebalance }`. ⛔ 스냅샷 파일을 두 번째로 읽지 마라(판독 사본 금지 — `loadCoreSnapshot` 이 원천).
3. `pending = holdings.filter(p => coreRebalanceVerdict(p, S) === 'OUT')` 가 1건 이상이면:
   - 코어 루프에 **들어가지 않는다**(코어 후보 0건 · 코어 KIS 시세 0건) → `coreScoring` 미기록 → `apply-plan` 이 소비를 찍지 않는다(§7.3.2 규칙 3) → 다음 거래일 재시도(재시도 창·강제 세대 규약 그대로).
   - `warnings` 에 `{ code: 'CORE_REBALANCE_PENDING', severity: 'warn', message: '월간 보유 탈락 종목 매도가 끝나지 않아 오늘 신규 월간 보유 편성을 보류한다 — <티커 목록>' }`.
   - 단기 매매 편성은 그대로 진행한다.
4. `apply-plan` warning code 화이트리스트(`apply-plan.mjs:263` 부근)에 `CORE_REBALANCE_PENDING` 추가. 같은 목록의 다른 사본(LLM 프롬프트 등)이 있으면 함께 — `CORE_NEW_ENTRY_BLOCKED` 로 리포 전역 grep.
5. 이유: 매도 전에 사면 ㈀ 탈락 보유가 자리(`coreSlots`)·예산(`coreReservedByHoldings`)을 점유한 채 일부만 편성되고 ㈁ 그 계획이 소비를 찍어 **남은 자리가 그 달 내내 빈다**. 보류는 매수만 늦추고 매도·손절을 막지 않는다.

### R6. `apply-plan` 세대 대조 1줄

`validateMonthlyTrigger` 규칙 2 에 추가: 코어 후보 ≥ 1 이면 `plan.coreScoring.asOfDate === S.coreScoring.asOfDate` 아니면 거부(`coreScoring.asOfDate` · `스냅샷과 세대 불일치`). 이유: R2 가 `plan.coreScoring` 을 포지션 세대로 굳히므로 그 값이 스냅샷과 같다는 것을 마지막 게이트가 보증해야 한다(룰 경로는 항상 같다 · 휴면 LLM 경로 방어).

### R7. 다이얼 잠금 해제 — **장치째 제거** (`BY` §5 · 같은 커밋)

플래그를 `false` 로 두면 도달 불가 분기(`LOCKED`)와 그 문구 자리가 남아 다음 사람이 다시 잠그는 손잡이가 된다 — 제거한다.
1. `gui/main/strategyFile.ts`: `MONTHLY_DIAL_LOCKED` 선언 · `validateCapital` 의 `{ locked }` 옵션과 5번 `LOCKED` 분기 · `CapitalCode` 의 `'LOCKED'` 삭제.
2. `gui/main/strategies.ts`: import·`locked` 필드 삭제 · `preload.ts` 주석 · `gui/renderer/src/hooks/useStrategies.ts` 의 `CapitalCode`·`locked` 타입 삭제.
3. `gui/renderer/src/components/StrategiesView.tsx`: `CAPITAL_LOCK_NOTICE`·`capitalLockWarn` 상수와 사용처(`:384-385` 의 `LOCKED` 예외 · `:553` 블록) 삭제.
4. `shared/glossary.json` `monthly-holding` body 의 *"리밸런싱 탈락 매도는 후보 CA 가 구현되기 전까지 없어, 지금은 다이얼 0%(꺼짐)로만 저장된다."* → *"새 월간 스냅샷의 상위 종목에서 빠지면 다음 거래일 시가에 전량 매도한다."* (`test-glossary` 자문 표현 검사 통과).
5. `BY-B` 리뷰 권고 ①(0/0 + `core_max_positions` 손상 시 빨강 없음) **재판정: 무변경** — 비중 0 이면 코어 예산 0 이라 엔진 영향 0 이고, `core_pct > 0` 을 저장하는 순간 `validateCapital` 이 `MAX_RANGE` 로 거부한다.

### R8. 문서

- `docs/ARCHITECTURE.md` §4.3 — 필드 설명 1줄: `coreGen`(월간 보유만 · 진입 시 계획 `coreScoring` 의 `(monthKey, asOfDate)` · 불변 · 탈락 판정의 세대). §6.4 재배치 표 1행(R3-9 와 같은 문구).
- `CLAUDE.md` 재발 방지 1줄(아래 §7).
- 백로그 CA 절 · `BY` 다이얼 잠금 서술(glossary 외)이 남은 살아 있는 문서는 grep `후보 CA` 로 찾아 고친다(⛔ archive 는 고치지 않는다).

---

## 4. 불변식

- **손절 우선(§6.1) 무변경.** 탈락 매도는 기존 `eodExit` 자리(손절·익절 앞 · pending 가드 뒤)를 그대로 쓴다. 판정 순서 추가 0.
- 손절선 하향 금지 — 이 스펙은 손절선을 쓰지 않는다. **`G-M42` 불변식**(코어의 `stopLoss`·`takeProfit`·`trailingStop` 은 rollover 전후 동일) 유지 — 추가되는 것은 `eodExit` 뿐.
- 스냅샷을 모르면 팔지 않는다 · 세대를 모르면 팔지 않는다(시끄럽게 남긴다).
- 탈락 판정의 세대 비교는 `factorGenCmp` 하나 · 몫의 정의는 `positionBucket` 하나 · 판정 함수는 R1 한 벌(재배치·편성 게이트가 같은 함수).
- F 패스는 여전히 코어를 제외한다(`F` 조항 무변경).
- 보류 게이트는 **매수만** 막는다 — 매도·손절·일일손실·EOD 경로 무접촉.

### 4.1 경합·순서 (정할 것 2·3)

| 상황 | 결과 |
|---|---|
| 같은 종목에 `STOP_BELOW_CLOSE` 가 이미 예약 | R3-3 이 덮지 않는다 → 손절 사유로 매도(같은 시가 · 같은 전량) |
| 장중 손절 발동 중(pending 매도) | 데몬 `hasPendingOrder` 가 `eodExit` 평가 전에 `continue` → 중첩 매도 0 · 손절 체결로 포지션 소멸 |
| 일일손실 청산 트립 | `runDailyLossExit` 가 루프 앞에서 pending 을 붙인다 → 위와 같음 |
| 탈락 매도 전송 성공 | 데몬이 `eodExit` 제거 + pending(기존 `:1203`) → 체결 시 포지션 제거 → 다음 `build-plan` 게이트 해소 |
| 탈락 매도 만료·거부 | 포지션 잔존 · `eodExit` 없음 → 그날 게이트 계속 보류 → 그 장후 R3 재예약 → 다음 날 시가 재시도 |
| 거래정지 등으로 계속 못 팖 | 매일 재예약 · 게이트가 그 세대 편성을 계속 보류(`warn` 매일) · 창(5거래일)을 넘기면 기존 `CORE_FACTOR_STALE` block 이 알린다 — **그 달 신규 월간 보유 0(수용)** |
| 2단계(09:03)가 매도 체결 확인 전에 돈다 | 게이트 보류 → 다음 거래일 편성 |

### 4.2 정상 타임라인 (Q3 (A) · 월말 거래일 T · 다음 달 거래일 ①②…)

T 장후: rollover(기존 세대라 탈락 0) → core-monthly 가 새 세대 스냅샷 저장 → ① 09:03: 탈락 보유 있으면 **보류**(없으면 바로 편성) → ① 장후 rollover 가 탈락 예약 → ② 09:00 첫 REGULAR tick 매도 → ② 09:03 체결됐으면 편성·소비.
⚠️ **창 축소(수용 · Q3 대가):** 스냅샷이 ④ 장후에 늦게 생기면(③까지 3회 연속 실패) 예약 ⑤ 장후 → 매도 ⑥ → 창 밖이라 그 달 신규 0. Q3 (B)면 하루 당겨진다.

### 4.3 같은 달 재진입 (정할 것 6)

- 월간 보유 경로: 코어 루프는 그 세대 `scored` 만 돈다 → 탈락 종목은 같은 세대로 재진입 불가 · `apply-plan` 규칙 2(`⊆ S.scored`)가 LLM 경로도 막는다.
- 강제 리밸런싱 새 세대(§7.4)에 다시 들어오면 재진입한다 — 사용자가 요청한 새 세대라 정당하다.
- 단기 매매 경로: 탈락 매도 체결 뒤 스크리너가 같은 종목을 단기 매매 후보로 담을 수 있다(다른 몫·다른 손절 · 같은 날 09:03 도 가능) — **수용**(월간 보유 재진입이 아니다 · 막는 규칙을 만들지 않는다).
- `F` 조항의 *"팔면 그 달 재매수 불가"* 는 **F 패스(무감시 청산)** 의 근거이고, 탈락 매도는 그 달 상위에서 빠진 종목이라 재매수 대상이 아니다 — 두 조항은 충돌하지 않는다.

---

## 5. 토큰 · 비용 영향

- **LLM: +0회/일** (룰).
- **KIS:** 탈락 매도 1건당 시세 1 + 주문 1 + 체결 조회 몇 건 — 월 1회 · 최대 `core_max_positions`(≤10)건 · 데몬 기존 예산 안. 해제 후 월간 보유 소비일 코어 루프 시세 ≤10건(`BY` D6 · guest 칸). 보류일은 코어 시세 0건(감소). 장후 재배치 판정은 파일 판독뿐(0).
- Supabase: 새 테이블·컬럼 0 · 비용 0. **제0원칙 승인 대상 아님**(한도 내 · 무료).

## 6. 배정

| 작업 | 담당 |
|------|------|
| R1~R6 · R7-1·2(main·타입) · R8 · 게이트 `G-CA*` · 기존 `G-BY12`/`G-BY13` 정리 | `trading-engineer` |
| R7-3 렌더러 삭제·R7-4 glossary — **삭제·문구 교체뿐이라 같은 개발자가 한다**(`dashboard-designer` 생략 · 기획자 판단) · `build:renderer`·`build:main` 통과 | `trading-engineer` |
| 구현 리뷰 — 차단 등급 전부, 특히 `stoploss:` `order:` `idem:` `money:` `guess:` `race:` | `code-reviewer` |
| 커밋·배포(사용자 요청 시 · **두 PC 같은 날** — 옛 빌드는 `coreGen` 을 심지 않아 그 PC 가 산 코어가 `UNKNOWN` 이 된다) | `git-release-manager` |

**커밋은 하나다**(잠금 해제가 탈락 매도와 같은 커밋이어야 한다 — `BY` §5).

## 7. `CLAUDE.md` 재발 방지 1줄 (구현 커밋에 포함)

`⛔ 월간 보유 탈락 매도(eodExit CORE_REBALANCE_OUT)를 rollover() 안쪽·앞쪽·F 패스에 합치지 마라 · 탈락 판정을 날짜 비교로 바꾸지 마라(세대 = 포지션 coreGen 대 스냅샷 (monthKey, asOfDate) · factorGenCmp 하나) · 스냅샷·세대를 모르면 팔지 마라 · 탈락 보유가 남은 날 월간 보유 편성을 열지 마라(남은 자리가 그 달 내내 빈다) (CA) — 판정 함수는 core-monthly 의 coreRebalanceVerdict 한 벌.`

---

## 8. 게이트 (`G-CA*` · ⛔ 판정은 exit code 로만 · 함수 경계는 진짜 줄바꿈 · 역주입으로 잡히는지 확인)

- **G-CA1 판정 값** — `coreRebalanceVerdict` 행렬: ⓐ 새틀라이트·`capitalBucket` 부재 → KEEP ⓑ 스냅샷 null·`monthKey` 형식 위반·`scored` 비배열 → KEEP ⓒ `coreGen` 부재·형식 위반 → UNKNOWN ⓓ 같은 세대 · ∉ scored → KEEP ⓔ 포지션 세대가 더 새 것 → KEEP ⓕ 다음 달 세대 · ∉ → OUT · ∈ → KEEP ⓖ 같은 달 · 늦은 asOfDate · 비강제 → KEEP · 강제 → OUT(Q4 (A)) ⓗ `scored[].ticker` 와 `pos.ticker` 의 타입이 달라도(문자열 대 문자열화된 값) `String()` 비교로 KEEP. 역주입: R1-4 제거 → ⓓ 빨강 · R1-5 제거 → ⓖ 비강제 빨강.
- **G-CA2 재배치 통합**(`STOCK_ROOT` 임시 루트 · 실거래·`--dry-run` 각각) — 탈락 코어 → `eodExit {CORE_REBALANCE_OUT, NEXT_OPEN}` · 잔류 코어 → `eodExit` 없음 + 손절·익절·트레일링 바이트 동일 · 종가 ≤ 손절선 탈락 코어 → `STOP_BELOW_CLOSE` 유지 · 새틀라이트 ∉ scored → 무접촉 · 스냅샷 부재 → 예약 0 · exit 0 · UNKNOWN 코어 → exit 2 · `--dry-run` 실행 시 실거래 파일 바이트 무변경 · 같은 날 재실행 → 기존 가드 거부(예약 수 불변). 역주입: 패스를 `rollover()` map 앞으로 → `STOP_BELOW_CLOSE` 케이스 빨강.
- **G-CA3 소스** — `rollover-lines.mjs` 에서 탈락 패스가 `rollover(p, strategies)` 호출 **뒤**에 있고 `coreRebalanceVerdict` import 사용(판정 사본 0) · F 패스 줄의 `p.capitalBucket === 'core'` 제외 존속 · `risk.mjs::REASON` 키 집합 = 현행 9개(신설 0) · `eodExitLabel('CORE_REBALANCE_OUT')` 이 문자열 · `decide.mjs` 의 `factorGenCmp` 선언 1벌(사본 0 · 리포 전역).
- **G-CA4 편성 게이트** — 소비 가능 스냅샷 + 탈락 보유 1건 → 코어 후보 0 · 코어 시세 스텁 호출 0 · `CORE_REBALANCE_PENDING` 1건 · 단기 매매 후보 정상 · 탈락 0건 → 코어 루프 진입. 그 초안을 `apply-plan`(임시 루트) → 통과 + `consumedOnDate` null 유지. 역주입: 게이트 제거 → 빨강 · 화이트리스트에서 코드 제거 → `apply-plan` exit 1 로 빨강.
- **G-CA5 세대 운반** — 데몬 `newPos` 블록 안에 `coreGen` 이 `plan.coreScoring` 에서 오고 코어 조건부·형식 위반 `null` 인지 소스 단언 + (진입 경로 하네스가 있으면) 값 단언: 코어 후보 → `{monthKey, asOfDate}` · 새틀라이트 → `null`. 역주입: 줄 제거 → 빨강.
- **G-CA6 `apply-plan` 세대 대조** — 코어 후보 + `plan.coreScoring.asOfDate` ≠ 스냅샷 → exit 1 · 같으면 통과 · 코어 0건이면 미검사. 역주입: 검사 제거 → 빨강.
- **G-CA7 발동** — `evaluateEodExit` 에 손절선 있는 코어 + `CORE_REBALANCE_OUT` → 전량 매도 · `REASON.EOD_LIQUIDATE`(UNARMED 재검사에 삼켜지지 않음).
- **G-CA8 잠금 제거**(`G-BY13` 대체 · `G-BY12` 의 LOCKED 단언 제거) — 리포 추적 소스에서 `MONTHLY_DIAL_LOCKED`·`'LOCKED'`(CapitalCode)·잠금 문구 3종·glossary 의 `후보 CA` 0건 · `validateCapital(30,70,10)` ok · `(10,90,10)` ok. 역주입: 문구 1종 되살림 → 빨강.
- 기존 `G-M42`·`G-M44`·`G-F7`·`G-BY*`(13 제외)·`test-glossary`·`test-supabase-mirror` 전부 초록 유지.

## 9. 사용자 판정 (Q)

| Q | 질문 | 선택지 | 권장 |
|---|------|--------|------|
| **Q1** | "탈락" 의 정의 | **(A)** 새 스냅샷 상위 10(`TOP_N`)에 없으면 탈락 · **(B)** 새 스냅샷 순위가 월간 보유 상한(`core_max_positions`) 밖이면 탈락 | **(A)** — 기본 상한 10 에서는 둘이 **같다**. 상한을 낮춘 경우 (A)는 11위 밖만 팔아 회전(수수료·거래세)을 줄이는 완충대가 되고, 판정 입력이 스냅샷 하나라 단순하다(설정 손상이 매도를 유발하는 경로 0). 대가: 상한 5 에서 6~10위 보유는 더 나은 신규 종목이 있어도 유지된다 |
| **Q2** | 탈락 매도가 끝나기 전 날의 신규 월간 보유 편성 | **(A)** 그날 월간 보유 편성 전체 보류(다음 거래일 재시도) · **(B)** 탈락 보유가 자리·예산을 점유한 채 남은 자리만 편성 | **(A)** — (B)는 그 계획이 소비를 찍어 **비워질 자리가 그 달 내내 빈다**. (A)의 대가는 매수 하루 지연뿐(매도·손절 무영향) |
| **Q3** | 매도 예약 위치(= 매도 시점) | **(A)** `rollover-lines`(장후 재배치) — 새 스냅샷 **다음** 장후에 예약 → 그 다음 거래일 시가 매도(정상 경로: 새 달 2번째 거래일 매도·편성) · **(B)** `core-monthly` 스냅샷 저장 직후 — 다음 거래일(1번째) 시가 매도 | **(A)** — 예약 주체(`eodExit` 를 심는 곳)가 한 스크립트로 유지되고, 드라이런 축·하루 1회 가드·알림·exit 규약이 이미 있다. (B)는 시장 사실 생산자(`core-monthly` · 드라이런 축 없음)가 **두 파티션 포지션 파일을 쓰는 새 쓰기 주체**가 된다. 대가: 하루 늦고, 스냅샷이 4번째 거래일 장후에야 생긴 달은 창을 넘겨 그 달 신규 0(§4.2) |
| **Q4** | 월중 **강제 리밸런싱**(§7.4) 세대에도 탈락 매도를 적용하는가 | **(A)** 적용 — 새 세대에서 빠진 보유를 판다 · **(B)** 월 경계 세대에만 적용 | **(A)** — §7.4 버튼 문구가 *"재편성"* 이고, (B)면 강제 세대가 빈 자리만 채워 요청의 의미가 반쪽이 된다 |

**결정 반영:** Q 결과가 권장과 다르면 R1-5·R1-6·R3·R5 와 게이트 ⓖ·G-CA2 를 그에 맞춰 고친 뒤 구현에 넘긴다(기획자).

> ✅ **사용자 판정 (2026-10-12):** Q1 (A) 상위 10 밖 탈락 · Q2 (A) 그날 편성 전체 보류 · Q3 (A) `rollover-lines` 예약 · Q4 (A) 강제 리밸런싱 세대에도 적용. 본문의 (A) 기준 서술이 정본이다 — (B) 분기 문장은 구현하지 않는다.

## 10. 착수 실측 (구현 전 · 각 몇 분)

- **E1** mini_pc 리포 `state/positions.json`·`positions.dryrun.json` 의 `capitalBucket: "core"` 0건 확인(P2 짝 · ⛔ 판독만). 0 이 아니면 그 포지션의 세대를 정할 수 없다 → 착수 전 사용자에게 되돌린다.
  - ✅ **통과 (2026-10-12 · 원격 판독):** 원격 `positions` **0행**(두 PC 의 미러 push 합집합) · 원격 `settings.core_pct = 0`(코어 예산 0 → 코어 편성 자체가 돈 적 없음 · `BX`) → 이행 대상 0.
- **E2** `rollover-lines.mjs` → `core-monthly.mjs` import 시 최상위 부작용(CLI 실행·락)·순환 없음 확인 — 있으면 R1 함수를 `engine/` 으로.
- **E3** `apply-plan` warning 화이트리스트 사본 위치(grep `CORE_NEW_ENTRY_BLOCKED`).
  - ✅ **E2 (2026-10-12 · 개발자):** `core-monthly.mjs` 최상위는 상수·함수뿐이고 CLI 는 `import.meta.url` 가드 안 · 락 획득도 `main()` 안 · `rollover-lines` 를 import 하는 모듈 없음 → 순환 0. 유일한 부수 효과는 전이 import(`financial-snapshot` → `kis/limiter`)의 **stderr 1줄**(`[limiter] KIS 호출 한도 …`)이고 KIS 호출·파일 쓰기는 0 → R1 함수는 `core-monthly.mjs` 에 둔다.
  - ✅ **E3 (2026-10-12 · 개발자):** 사본은 `apply-plan.mjs::VALID_WARNING_CODES` · `.claude/agents/trade-strategist.md:70`(G-M11 이 정합을 잰다) · `docs/ARCHITECTURE.md` 의 warnings `code` 화이트리스트 줄 — 셋 다 갱신.

## 11. 검증 방법 · 실물 확인

1. `node scripts/test-gate.mjs`(신규 `G-CA*` · 기존 전부 ✅ · 역주입 각 1회 exit code) · `test-supabase-mirror` · `test-glossary` · `npm --prefix gui run build:renderer`·`build:main` — 명령줄은 [`COMMANDS.md`](../COMMANDS.md).
2. `node scripts/rollover-lines.mjs --preview --dry-run` 을 임시 루트(코어 탈락 1 · 잔류 1 · STOP_BELOW_CLOSE 1 픽스처)에서 돌려 예약 목록 확인.
3. **드라이런 실물(배포 뒤 아무 거래일):** `positions.dryrun.json` 에 옛 세대 `coreGen` · 스냅샷 밖 티커 코어 1건을 심고 → 장후 `rollover-lines --dry-run` 예약·텔레그램 1건 → 다음 거래일 드라이런 데몬 09:00 첫 REGULAR tick 매도 알림 라벨 `🔵 월간 보유 리밸런싱 탈락 청산` 확인 → ⚠️ 끝나면 Supabase 드라이런 파티션 더미 정리(`STATUS.md` SQL).
   ✅ **실물 통과 2026-10-16(mini_pc · 간소화 절차 — 예약 생성은 `G-CA2` 가 소유 · `eodExit` 을 심은 픽스처로 장중 드라이런 데몬):** 첫 REGULAR tick 09:05:36 텔레그램 `🔵 월간 보유 리밸런싱 탈락 청산` · 테스트 표기 수신 · `trades.jsonl` 에 `EOD_LIQUIDATE` 매도 + `FILL_CONFIRMED`(`dryRun:true` — `settle-day` 가 `!!t.dryRun === DRY_RUN` 으로 거르므로 실거래 정산 무영향) · `positions.dryrun.json` 09:05:41 `[]`. 원상복구: 실거래 데몬 재기동(하트비트 paper/`dry_run=false`) · 드라이런 파일 삭제 · Supabase 드라이런 `orders`·`fills` 각 1행 사용자가 삭제. 부수 관찰 2건 — 결함 아님: ① 픽스처에 손절선이 비어 `🚨 손절 감시 없음` 동반(픽스처 산물) ② 알림 가격 213,000(현재가) ≠ 기록 체결가 210,000 — 드라이런 체결 가정이 `pendingOrder.price ?? lastPrice ?? avgPrice`(`executor.mjs` 드라이런 `fillOf`)라 `lastPrice` 없는 픽스처는 평단으로 떨어진다(드라이런 전용 · 실거래는 KIS 체결 조회값). 1차 시도(10/15)는 권한 거부로 미완이었다.
4. **11월 실물(사용자가 다이얼을 0% 초과로 저장한 경우):** 10/30(금) 장후 `2026-11` 스냅샷 → 11/2 09:03 편성(첫 달이라 탈락 0 · 보류 없음) → 산 코어 포지션의 `coreGen = (2026-11, 2026-10-30)` · 11/2 장후 재배치 예약 0건.
   ⏳ **1차 관측 2026-11-02(mini_pc · 운영 루트 `C:\wd\Stock`) — 스냅샷 ✅ · 소비는 DOWNTREND 로 미발생(판정 이월).**
   ✅ 스냅샷: `latest.json`(10-30 15:58) `monthKey "2026-11"` · `coreScoring.asOfDate "2026-10-30"`(universe KOSPI100 99 · scored 85 · topN 10) · `scored` 10종목(402340·326030·000660·005930·138040·036570·003230·021240·039490·071050) · `forcedRebalance false` · 로그 `logs/core-monthly-2026-10-30.log` 7행 `✅ 팩터 스냅샷 저장 (2026-11) — 상위 10종목` → 두 번째 실행은 `발동 조건 미충족` no-op(code 0 · 멱등 정상) · 실패 문자열 0.
   ⏸ 소비: 10-30·11-02 국면 모두 `DOWNTREND`(1단계 파일 2개) → `build-plan` CN R6-2 ⓒ 분기(`downtrendException` → 월간 트랙 미진입)로 `plan-2026-11-02.json` 에 `coreScoring` 없음 · 월간 보유 후보 0(단기 매매 2건 011200·033780 `downtrend-rs-breakout`) · `consumedOnDate null` · core 보유 0 · `CORE_REBALANCE_PENDING`·`CORE_FACTOR_STALE`·`CORE_CYCLE_SKIPPED` 0건(계획·초안) · `capitalPlan` `corePct 10 · coreBudgetKRW 995711 · coreMaxPositions 10 · coreCycleSkipped false`. **설계 의도대로다**(§7.2.B — 진입 없는 날 소비를 찍지 않아 국면이 풀린 날 편성).
   → **판정일 = 국면이 DOWNTREND 를 벗어난 첫 거래일**(재시도 창 11-02~11-06 · 5거래일). ⚠️ 11-06 까지 전부 DOWNTREND 면 11-09 이후 `CORE_FACTOR_STALE`(block) 로 그 달 월간 보유 0건 — 회복은 강제 리밸런싱(§7.4)뿐이고 그 경우 4 는 12월로 다시 이월된다(5 의 탈락 대상도 0).
   🔒 **판정 2026-11-09 — 대상 소멸(사용자 확인):** 11-04~11-06 도 전부 DOWNTREND → 11월 월간 보유 편성 0건(11-09 부터 `CORE_FACTOR_STALE`). 12월로 이월하면 그 편성은 DN-3 C-1·C-2 의 전 종목 재조정 경로(11/30 장후 전 두 PC 배포)로 돌아 이 절의 대상(CA 세대 운반·예약 0건)을 다시 관측할 수 없다. 남는 실측(월간 보유 첫 편성·`consumedOnDate`)은 DN-3 배포 확인과 DN-4 관찰이 소유한다.
5. **12월 실물(첫 실제 탈락):** 11/30 장후 `2026-12` 스냅샷 → 12/1 09:03 탈락 보유 있으면 `CORE_REBALANCE_PENDING` → 12/1 장후 예약 → 12/2 09:00 매도 → 12/2 09:03 편성. ⚠️ **확인 필요:** KIS 모의계좌에서 **당일 시장가 매도 체결 대금이 `ord_psbl_cash` 에 즉시 반영되는가** — 반영이 늦으면 그날 `apply-plan` 현금 검사가 계획 전체를 거부할 수 있다(신규 진입 0 · 손실 무관). 첫 발생일 실측으로 판정하고, 문제면 별도 후보로 올린다.
   🔒 **판정 2026-11-09 — 대상 소멸:** DN-3 를 11/30 장후 전에 두 PC 에 배포하므로(사용자 판정) 11/30 장후 탈락 예약·12/2 탈락 매도 경로가 존재하지 않는다(11월 보유 0 이라 옛 빌드라도 탈락 대상 0). ⚠️ **`ord_psbl_cash` 반영 시점 질문은 살아 있다** — DN-3 C-2 는 같은 날 *매도 → 체결 확인 → 매수* 라 더 직접 걸린다 → 백로그 🔬 ⑥ `DN-3` 첫 재조정일 행으로 옮겼다.
6. **종결 요건:** 구현·리뷰·커밋 + 11월 실물 4(다이얼을 켠 경우) — 12월 항목 5 는 종결 시 백로그 실측 항목으로 옮긴다.
   ✅ **종결 2026-11-09** — 구현·리뷰·커밋(`a0a52ca`) · §11-3 실물 ✅ · 4·5 대상 소멸(위) · 5 의 `ord_psbl_cash` 질문은 백로그 ⑥ DN-3 행으로 이관.

---

**면책:** 이 문서는 자동매매(모의) 시스템의 설계 스펙이며 투자 자문이 아니다. 모의투자 성과는 실거래를 보장하지 않는다.
