# 스펙: 후보 `AU` — Supabase ↔ 로컬 **양방향 동기화** (장전 시작 시 · 장후 정산 후)

> ⚠️ **`EU` 로 일부 소멸 (2026-12-09~10)** — 이 문서의 코어 편성 소비 표식(`AU-5` · `{factor}` 묶음 · `factor_snapshot` 쓰기)은 월간 보유 삭제로 대상 소멸이다(테이블·`0023` 은 남는다 · [EU 스펙](archive/WORK-2026-12-09-core-removal-spec.md)). 나머지 동기화 절은 현행이다.
- **상태:** 🟡 **진행** — `AU-1` 커밋 `28c5fdc`(판독 전용 대조 CLI) · `AU-2` 커밋 `ab55cd5`(settings·strategies 양방향 · 데몬 부팅 설정 push 게이트 · 사용자 판정으로 관측 전 커밋) · **첫 동기화 완료(2026-09-25 · 리포 루트 `--adopt local` · 설치본 루트 `--adopt remote` · 이 PC 기준 국면 전략 배열 6/4/2 · 동시보유 상한 9/6)** · **`AU-3` 커밋 `9143bbf`(2026-09-29 · 마이그레이션 `0022` · 리뷰 5회차 차단 0 · 사용자 판정 3건 — 원격발 문서 즉시 청산 차단 · 평단 KIS 대조 · `eodExit` 수용+알림) · ⏳ §9 `AU-3` 실물(두 PC · 평단 대조 실측 포함)** · **`AU-5` 커밋 `476e666`(2026-09-30 · 리뷰 2회 차단 0 · 마이그레이션 `0023` · 사용자 판정: 강제 리밸런싱은 같은 세대 문서의 소비만 인정 — R5-4 ②) · ⏳ §9 `AU-5` 실물** · **`AU-4` 커밋 `2158d08`(2026-09-30 · 리뷰 2회 차단 0 · 장전 1단계 첫 스텝 · 장후 4단계 · GUI 제어 탭 배지·adopt 버튼 · 커밋 예산 30초/부모 90초 — `engine/sync/base.mjs`) · ✅ §9 `AU-4` 통과**(2026-10-12 · mini_pc · 본문 §9 — 아침 순서는 `BG-3` 이후 08:00·08:55·09:03). ⛔ 종결 전 `docs/archive/` 로 옮기지 마라(2026-08-31 실패 사례).
- **사용자 답 (2026-09-25 · §12):** **Q1 승인**(KIS 잔고 +2~4건/일 · `AU-3` 선행 조건 해소) · **Q2 같은 Supabase 사용 — 사용자 수용**(개발 편집 유입) · **Q3 → 후보 `BB` 로 분리** · **Q4 → `AU-5` 코어 편성 소비 표식 동기화 신설**(§3.5) · **Q5 장중 PC 교체 안 함 → 비범위 확정**(§8).
- **출처:** 백로그 `## 후보 AU`(2026-09-23 사용자 요청 · `docs/WORK-NEXT-backlog.md:2527`) · 동기: *"GUI 를 다른 PC 에서 실행 시 잘못된 데이터를 가지고 있을 수 있다."*
- **사용자 판정 (2026-09-25 · 재추론 금지):**
  1. **전체 양방향** — `positions` 포함. 장전 브리핑 시작 시·장후 정산 후 로컬 `state/` ↔ Supabase 를 대조해 맞춘다.
     **CLAUDE.md 재설계 요지(2026-08-10 · "데몬이 상태를 Supabase로 단방향 push")를 사용자가 뒤집었다.** 백로그의
     *"⛔ 첫 판부터 양방향으로 만들지 마라 · 경고만 하는 읽기 전용 대조부터"* 권고는 **최종 형태로서는 기각**됐다 —
     이 스펙의 `AU-1`(판독 전용)은 그 권고의 부활이 아니라 **분할 출하의 첫 단계**다(§7).
  2. **일정: 9/27(일)까지 커밋 시도.** `AG` 관측이 9/28(월)부터(기준 코드는 [`AG` 스펙](archive/WORK-2026-08-12-premarket-two-stage-trigger.md) §8-3 의 기준 코드 문장이 소유한다 · ✅ 2026-09-29 관측 종료). 크기 L → **단계 분할**(§7).
- **이 스펙의 입장:** 판정 1 을 거스르지 않는다. **"양방향이되 §4 불변식 안에서"** 다 — 자금 안전장치는 판정과 별개로 박는다.
- **분할 (§7):** `AU-1` 판독 전용 대조 CLI(✅ `28c5fdc`) → `AU-2` 설정·전략 양방향(✅ `ab55cd5`) → (`BB`) → `AU-3` 포지션·국면 양방향(마이그레이션 · KIS 대조) → `AU-5` 코어 편성 소비 표식(마이그레이션) → `AU-4` GUI·브리핑 배선(**아침 경로 변경**). `AU-3` 이후는 **`AG` 관측 종료 뒤**(✅ 2026-09-29 종료 — 착수 가능).
- **마이그레이션 번호 (예정 · 커밋 순서가 확정한다):** 규칙은 [`BB` 스펙](archive/WORK-2026-09-25-bb-cross-pc-daemon-guard.md) R1-3 — 번호 = **커밋 시점 리포 최대 번호 + 1**(먼저 커밋하는 쪽이 갖는다 · ⛔ 예약 번호 건너뛰기 금지). **`0020` 은 `BI`(`5281c3d`)·`0021` 은 `BB` 가 가졌다** — 계획 순서대로면 **`AU-3` 0022 → `AU-5` 0023** 이다(2026-09-29 정정). 본문의 `schemaVersion >= N` 임계도 그 확정 번호를 따른다. ⚠️ [`AN`](archive/WORK-2026-09-22-an-ao-watchdog-and-banner.md) 도 같은 규칙을 따르므로 `AN` 이 먼저 커밋되면 뒤 번호가 하나씩 밀린다.
- **토큰 영향:** LLM **+0회/일**(전부 결정론 룰).
- **KIS 영향:** `AU-1`·`AU-2`·`AU-5` **+0건/일** · `AU-3` 부터 **+2~4건/일**(동기화 1회당 잔고 조회 1회(연속조회 페이지 포함) × 장전·장후 · `paper` 만) → ✅ **제0원칙 승인 (2026-09-25 사용자 · Q1).** `AU-5` 는 오히려 **감소 방향**이다(다른 PC 가 받은 스냅샷이 그 달 `core-monthly` 발동(~35분 · KIS)을 없앤다).
- **비용 영향:** 새 인프라·의존성 0 · Supabase 호출은 동기화 1회당 GET 수 건 + 기존과 같은 upsert/PATCH(무료 티어 안) · 마이그레이션 2건(`AU-3` 컬럼 2개 · `AU-5` 테이블 1개 · 월 1행).
- ⚠️ **리스크 로직이다** — `engine/` 의 포지션 쓰기 경로. 모든 단계 `code-reviewer` 필수.

> 투자 자문 아님 — 모의투자 도구의 상태 동기화 스펙이다. 모의투자 성과는 실거래를 보장하지 않는다.

---

## §0. 목적

다른 PC 에서 GUI·데몬을 띄워도 **손절선을 한 번도 낮추지 않고, 계좌에 없는 보유를 지어내지 않고, 조용히 덮어쓰지 않으면서** 설정·전략·포지션·국면이 가장 진전된 상태로 맞춰지게 한다.

---

## §1. 사실관계 (코드 확인 · 2026-09-25)

| # | 사실 | 위치 |
|---|------|------|
| 1 | 미러는 **push 전용**이다. `push*`/`mark*` 만 있고 pull 경로가 0건. 단 GET 헬퍼 `select(cfg, table, query)` 는 **이미 있다** | `engine/mirror/index.mjs:203-289` · `engine/mirror/rest.mjs:117` |
| 2 | `settings` push 는 **`PATCH ?id=eq.1`** 이고 함수가 **모듈 비공개**다(`pushSettings`) | `engine/mirror/index.mjs:377-418` |
| 3 | drain 순서 = heartbeat → strategies → settings → positions(upsert 후 `remove(staleTickerFilter)`) → watchlist → regime → daily_risk → trades (실거래 파티션 삭제는 `BT` 이후 세션 인지 집합 한정) | `engine/mirror/index.mjs:430-490` |
| 4 | **positions 매핑이 손실이다.** `positionRow` 가 싣는 것: ticker·dry_run·name·market·capital_bucket(v15+)·qty·avg_price·last_price·entry_date·holding_days·`stop_loss`(=`stopLoss.price` 만)·`take_profit_1/2`(=price 만)·trailing_stop·`pending`(**boolean** 으로 접힘)·strategy_key·rationale·updated_at. **버리는 것:** `stopLoss.pct`·`rolledOver`·`takeProfit[].filled`·`sellPctOfPosition`·`pendingOrder` 객체·**`eodExit`**·`factorRank`·`lastPriceAt`·`strategyTag` | `engine/mirror/map.mjs:59-99` · 로컬 shape `engine/daemon.mjs:778-818` · `scripts/rollover-lines.mjs:312,349` · `docs/ARCHITECTURE.md` §4.3 |
| 5 | **regime 매핑이 손실이다** — 로컬 `hysteresisBase` 를 버린다. 그 값은 `decide-regime` 의 **다음 날 판정 입력**이다 | `engine/mirror/map.mjs:281-291` · `state/regime.json:20` · `scripts/decide-regime.mjs:190-197,277` |
| 6 | **settings 매핑이 손실이다** — 로컬 `<regime>_exposure_pct` 3개를 **싣지 않는다**(DB 컬럼은 0017 이 만들고 default 100 으로 채웠다 → 원격 값은 로컬과 무관한 100). `core_pct` 비정수는 **0 으로 세탁**, 배열·`max_positions` 손상은 **컬럼 생략**(원격이 옛 값에 머문다), 단수 키 무효면 **행 전체 스킵** | `engine/mirror/map.mjs:329-471`(특히 `:451-470` · `:465`) · `supabase/migrations/0017_multi_strategy_settings.sql:21-36` · `state/settings.json:19,27,33` |
| 7 | strategies 매핑은 **유효값에 한해 무손실**(로컬 12키 = 행 12컬럼 · 9전략 108키 실측). 손상값은 `Number(v) \|\| 0`·`?? 0` 로 **세탁**된다. push 는 **upsert 전용이라 원격 행이 지워지지 않는다**(로컬에서 지운 사용자 전략이 원격에 영구히 남는다) | `engine/mirror/map.mjs:301-321` · `engine/mirror/index.mjs:456-459` · `state/strategies.json` |
| 8 | 원격 `updated_at` 은 **push 시각**이다(strategies·settings·regime·daily_risk 는 `new Date()`, positions 는 파일 `updatedAt`). 데몬이 부팅마다 settings·strategies 를 push 하므로 **내용이 안 바뀌어도 원격이 매일 "더 최신"** 이 된다 | `engine/mirror/map.mjs:97,102,289,319,469` · `engine/daemon.mjs:1734-1737` |
| 9 | **`rollover-lines`·`settle-day`·`core-monthly` 는 미러에 push 하지 않는다**(grep 0건). 장후 재배치가 올린 손절선·`holdingDays +1`·`eodExit` 예약은 **다음 데몬 기동까지 원격에 없다** | `scripts/{rollover-lines,settle-day,core-monthly}.mjs` grep · `scripts/rollover-lines.mjs:507` |
| 10 | 웹(authenticated)의 쓰기 정책은 **`daemon_commands` STOP insert 하나**다. 나머지 전 테이블은 select 정책뿐 → 원격 값을 바꾸는 주체는 **service_role 키 보유자**(각 PC 의 데몬 미러·개발 리포 데몬·GUI main)와 **Supabase 대시보드 소유자**뿐 | `supabase/migrations/0005_daemon_commands.sql:69-71` · `0001_init.sql:164` · `0006:70,92` |
| 11 | GUI main 은 **이미 service_role 키로 Supabase 를 읽는다**(읽기 전용 규약 · 렌더러에는 결과만) | `gui/main/supabaseRead.ts:13-20,51-58` |
| 12 | 계좌 잠금은 **`tmpdir()` 파일 = PC 로컬**이다. **두 PC 의 데몬이 같은 KIS 계좌로 동시에 뜨는 것을 막는 장치가 없다** | `engine/accountLock.mjs:62,123-178` |
| 13 | 기동 잔고 대조는 **경보만 하고 파일을 고치지 않는다**(UNTRACKED·PHANTOM·수량 불일치). 판정 함수는 **순수 함수**로 분리돼 있다 | `engine/daemon.mjs:1364-1446` · `engine/risk.mjs:94-135` |
| 14 | 잔고 조회는 종목별 `qty`·`avgPrice`·`lastPrice`(=`prpr`)를 준다 · 드라이런은 대조 대상이 아니다(가상 포지션) | `engine/kis/balance.mjs:58,63` · `engine/daemon.mjs:1381-1384` |
| 15 | pid 락 판독 소유자 `engine/daemonPid.mjs` — `livePid`·`runningRolloverPid`·`acquireRolloverLock`(write-then-check · 데몬이 이 락을 보고 기동을 거부)·`runningBuildPlanPid` | `engine/daemonPid.mjs:23,66,92,145,167` |
| 16 | `holdingDays` 를 올리는 주체는 **`rollover-lines` 하나**이고 하루 1회다(멱등 아님) — 포지션 단위의 **단조 논리 시계**로 쓸 수 있다 | `scripts/rollover-lines.mjs:507` · CLAUDE.md "재배치는 하루 1회" |
| 17 | 전략 부활 차단 소유자 `S6_REMOVED_STRATEGY_KEYS`(규칙 11) · 로컬 시딩 `ensureLocalSeed` | `scripts/seed-strategies.mjs:342,486` |
| 18 | 장전 1단계 첫 스텝은 `market-indicators` 이고 `premarket.mjs` 는 데몬 가동 시 스스로 차단된다 · 1단계 ~7분, 2단계까지 ~26분 여유 | `scripts/premarket.mjs:216` · 백로그 `:2547` |
| 19 | 장후 자동 패스는 GUI main 이 `settle-day` → `rollover-lines` → `core-monthly` 를 spawn 한다(⛔ 엔진 스크립트 3종을 자동화 때문에 고치지 마라) | `gui/main/postmarket.ts:16,414` · `gui/main/index.ts:214` |
| 20 | 포지션 파일은 파티션이 갈린다 — 경로 계산 소유자 `positionsPath(dryRun)` · DB 는 `dry_run` 컬럼 | `engine/state.mjs:32` · `engine/mirror/map.mjs:541-545` |
| 21 | 팩터 스냅샷 `cache/factors/latest.json` = `{ monthKey, coreScoring{asOfDate(생성일)·universe·universeSize·scoredCount·factorSetVersion·topN·monthKey}, weights, scored(상위 N), forcedRebalance, consumedOnDate }` · 생성은 **장후 `core-monthly`**(항상 `consumedOnDate: null` 로 쓴다 · 강제 리밸런싱도 같은 달에 새 세대를 만든다) · **미러 대상 아님** | `scripts/core-monthly.mjs:466,474-475,603-613` |
| 22 | **소비 표식을 찍는 주체는 09:03 2단계의 `apply-plan`** 이다(계획 승인 뒤 `markSnapshotConsumed` · build-plan 은 찍지 않는다). 소비 판정: 같은 달 · `consumedOnDate` 가 null 도 오늘도 아니면 **그 달 코어 0건 · 경고 없음**(월중 정상 경로) · `apply-plan` 규칙 2 도 같은 조건으로 계획을 거부한다 | `scripts/core-monthly.mjs:640-701,716-725` · `scripts/apply-plan.mjs:614-645` |
| 23 | `apply-plan` 규칙 2 는 스냅샷을 *"LLM 이 만들 수 없는 파일"* 로 삼아 코어 후보를 대조한다(스냅샷 밖 종목 = 거부) | `scripts/apply-plan.mjs:614-645` |

**§1 의 결론 3개 — 이 스펙의 설계는 여기서 나온다.**

- **(가) "더 최신" 을 벽시계로 판정할 수 없다.** 원격 `updated_at` 은 push 시각(#8)이고 PC 시계는 서로 다르다. → 대상마다 **시계가 아닌 원천**을 쓴다: 설정·전략은 **로컬 기준 해시(3-way)**, 포지션은 **`holdingDays`(논리 시계) + 단조 병합 + KIS 중재**, 국면은 **`asOfDate`(거래일 문자열)**.
- **(나) 오늘의 원격은 포지션·국면·설정을 무손실로 복원하지 못한다**(#4·#5·#6). 사용자 규칙("무손실이 아니면 pull 불가")을 그대로 적용하면 **현 스키마로는 셋 다 pull 불가**다 → 판정 1(포지션 포함)을 지키려면 **push 를 먼저 무손실로 만든다**(`AU-2`: settings `exposure_pct` · `AU-3`: `positions.doc`·`regime.hysteresis_base`). 무손실화 전에는 그 대상의 pull 을 켜지 않는다.
- **(다) 장후 재배치 결과가 원격에 없다**(#9). 장후 동기화의 로컬→원격 방향이 이 구멍을 메우는 것이 **이 스펙의 핵심 가치 절반**이다 — 없으면 다른 PC 가 아침에 받아 가는 것은 **어제 재배치 전의 더 낮은 손절선**이다.

---

## §2. 대상별 방향·충돌 규칙 표

| 대상 (로컬 → 원격) | 방향 | "더 최신"의 원천 | 충돌 시 | 무손실? | 단계 |
|---|---|---|---|---|---|
| `state/settings.json` → `settings`(id=1) | 양방향 | **3-way 해시**(로컬·원격·기준) | 무변경 + 알림 · `--adopt` 로 사람이 해소 | `AU-2` 의 `exposure_pct` push 추가 **후에만** | `AU-2` |
| `state/strategies.json` → `strategies` | 양방향(**키 단위**) | 키별 3-way 해시 | 키별 무변경 + 알림 | 유효값에 한해 예(§1 #7) · 손상 로컬은 동기화 불가 | `AU-2` |
| `state/positions.json` → `positions`(`dry_run=false`) | 양방향 | **포지션 동일성 `(ticker, entryDate)` 별 `holdingDays`** · 손절선은 **max** · 존재·수량은 **KIS 잔고** | 그룹 전체 무변경 + 알림 | `AU-3` 의 `doc` 컬럼 **후에만** | `AU-3` |
| `state/regime.json` → `regime` | 양방향 | **`asOfDate`** 큰 쪽 | 같은 날짜·다른 내용 = 무변경 + 알림 | `AU-3` 의 `hysteresis_base` 컬럼 **후에만** | `AU-3` |
| `state/positions.dryrun.json` → `positions`(`dry_run=true`) | **대상 밖**(데몬 push 만 유지) | — | — | — | — |
| `plan-<날짜>.json` → `watchlist`·`signals` | **대상 밖** | — | — | ✗(`splits`·`indicators`·`capitalPlan`·`cashCheck`·`warnings` 소실) · 매일 아침 재생성 | — |
| `trades.jsonl` → `orders`·`fills` | **대상 밖** | — | — | ✗(주문 레코드의 `notified` 등 소실) · 판정 소비자(`restoreRealizedToday`)는 **당일분만** 읽는데 동기화 시점(08:30 · 장후)에는 당일 거래가 없거나 정산이 끝났다 | — |
| `daily_risk` | **대상 밖** | — | — | 파생값(원천은 `trades.jsonl`) | — |
| `daemon_heartbeat`·`daemon_logs`·`daemon_commands`·`candles`·`market_pulse*` | **대상 밖** | — | — | 원격 전용·표시용·시장 사실(KIS 재수집 가능) | — |
| `cache/factors/latest.json`(팩터 스냅샷 + 소비 표식) → **새 테이블 `factor_snapshot`** | 양방향 | 세대 키 **`(monthKey, coreScoring.asOfDate)`** 큰 쪽 문서 · `consumedOnDate` 는 **같은 달 소비가 이긴다**(§3.5) | 같은 세대·다른 내용 = 무변경 + 알림 | `AU-5` 의 `doc jsonb`(파일 전체) **후에만** | `AU-5` (Q4 사용자 요청) |
| 그 밖의 미러에 없는 로컬 파일(`mirror-cursor.json` · 마커류 · `state/candles/` · 강제 리밸런싱 요청 파일) | **대상 밖**(사용자 지시) | — | — | — | — |

⛔ 표에 없는 대상을 "하는 김에" 넣지 마라 — 넣으려면 이 표를 먼저 개정한다.

---

## §3. 규칙

### §3.0 공통 (전 단계)

- **R0-1 실행 주체.** 동기화는 **엔진 스크립트 `scripts/sync-state.mjs` 하나**다. GUI main 은 **spawn 만** 한다(`AU-4`) — ⛔ GUI main 이 Supabase 에 쓰거나(`supabaseRead.ts` 의 읽기 전용 규약 유지) `state/` 를 직접 쓰지 않는다. 판정·병합은 **순수 함수 모듈 `engine/sync/decide.mjs`** 가 소유한다(I/O 0 · 시계 0).
- **R0-2 선행 가드 (순서가 규칙이다 · 하나라도 걸리면 아무것도 읽거나 쓰지 않고 종료).** ⚠️ **`AU-4` 개정(2026-09-30 · 구현이 스펙보다 먼저 벗어났고 리뷰 1회차가 발견 · 관측 전용 파일이라 매매 영향 0 · 사용자 추인 2026-09-30):** ①·③·④ 는 관측 전용 배지 파일 `state/sync-last.json` **하나만** 쓴다(R4-3 · 판정 입력 아님 · 동기화 대상 파일·원격 쓰기는 여전히 0). **②(`SYNC_BUSY`)는 그 파일도 쓰지 않는다**(불변식 6 "0바이트" 유지). `G-AU1 ⓔ` 의 *"루트 파일 0개"* 는 *"`sync-last.json` 하나"* 로 함께 개정됐다.
  1. `readConfig()` 가 null → stdout 에 `SYNC_UNCONFIGURED` 1줄 · **exit 0**(`AJ` 승계 · 미설정은 실패가 아니다). ⛔ 이 판정을 기동·브리핑 게이트로 승격하지 마라.
  2. 로컬 데몬 가동(`livePid('daemon.pid')`) · 재배치 가동(`runningRolloverPid()`) · 편성 가동(`runningBuildPlanPid()`) 중 하나라도 >0 → `SYNC_BUSY` · exit 0. 판독 소유자는 `engine/daemonPid.mjs` 하나(⛔ 사본 금지).
  3. 원격 `daemon_heartbeat` 가 `running = true` **이고** `last_seen_at` 이 **지금 − 10분 이후** → `SYNC_REMOTE_DAEMON_LIVE` · exit 0(다른 PC 데몬이 상태를 움직이는 중). 10분은 PC 간 시계 차 허용폭이다 — 틀려도 방향은 "동기화 안 함"(손실 0).
  4. `readConfig` 가 던짐(설정 오류) → 실패(exit 1) · 알림 1건. ⛔ 이 사유 문자열에 "미설정" 을 넣지 마라(`engine/mirror/index.mjs:153` 류의 삼킴 방지).
- **R0-3 원자성.** 한 실행은 **계획 → 검증 → 커밋** 3단이다. 대상 묶음은 넷이다 — **{settings+strategies}**(서로 참조하므로 한 묶음) · **{positions}** · **{regime}** · **{factor}**(`AU-5`). ① **실패**(원격 판독 오류·KIS 실패·CAS 불일치·로컬 판독 손상)는 **전 묶음 무변경**(로컬 파일 0개 · 원격 쓰기 0건 · exit 1). ② **충돌·`unsyncable`** 은 **그 묶음만 무변경**이고 나머지 묶음은 진행한다(묶음 간 참조 없음 · exit 2). ⛔ 한 묶음 **안에서** 일부 필드·일부 파일만 적용하는 경로는 없다 — **유일한 명시적 예외는 R5-5**(충돌한 {factor} 묶음에서도 소비 표식 overlay 는 적용 · 안전 축). 커밋은 로컬 쓰기(임시파일 → rename · `engine/state.mjs::writeJSON`) 전부 → 원격 쓰기 순서다. 원격 쓰기 도중 실패는 원격이 부분 갱신될 수 있으나(기존 드레인과 같은 성질) **기준(`sync-base.json`)을 갱신하지 않으므로** 다음 실행이 같은 결론을 다시 낸다(멱등).
- **R0-4 CAS.** 로컬 파일을 rename 하기 직전에 **그 파일을 다시 읽어 계획 시점 해시와 같은지** 확인한다. 다르면(GUI 전략 탭 저장 등) 전 대상 무변경 · exit 1.
- **R0-5 알림.** 한 실행당 **텔레그램 최대 1건**. **변경 0건·충돌 0건·실패 0건이면 보내지 않는다**(거짓 경고가 진짜 경고를 죽인다). 첫 줄 = 무엇/왜(예: `🔄 상태 동기화 — 원격→로컬 2 · 로컬→원격 1 · 충돌 1`). 본문 = 대상별 **필드 단위 변경 전→후**. 손절선이 바뀐 줄은 맨 앞. 4096자 초과 시 **앞을 남기고** `…(N자 잘림)`(⛔ 분할 전송 · ⛔ `parse_mode`). 로그(stdout)는 알림과 같은 내용 + 무변경 대상까지 전부.
- **R0-6 종료 코드.** 0 = 완료(무변경·미설정·BUSY 포함 · 구분은 stdout 마커) · 2 = 충돌·`unsyncable` 이 1묶음 이상(그 묶음만 무변경) · 1 = 실패(전 묶음 무변경). ⛔ exit code 하나로 미설정을 가르지 마라(`G-TG10` 승계).
- **R0-7 파티션.** 동기화는 **`dry_run=false` 파티션과 `positionsPath(false)` 만** 읽고 쓴다. `--dry-run` 인자가 **없다**(⛔ 만들지 마라). 모든 원격 positions 질의에 `dry_run=eq.false` 를 명시한다.
- **R0-8 시크릿.** URL·키를 로그·예외·알림에 싣지 않는다(`rest.mjs::scrubKey` 재사용).
- **R0-9 기준 파일 `state/sync-base.json`.** 형식 `{ projectionVersion, settings: <hash>|null, strategies: { <key>: <hash> } }`. **동기화 성공 커밋 뒤에만** 쓴다. `projectionVersion` 이 코드 상수와 다르면 **기준 부재로 취급**한다(투영이 바뀌면 옛 해시는 무의미). 판독 실패(손상 JSON) = 기준 부재(⛔ 빈 객체로 접어 "전부 변경" 으로 읽지 마라 — 부재는 충돌로 간다).
- **R0-10 해시.** `canonicalHash(obj)` = 키를 재귀 정렬한 JSON 의 sha256(`node:crypto`). **배열 순서는 보존한다**(국면 전략 배열의 순서 = 우선순위 · ④ §5.2). 제외 필드: 파일 수준 `updatedAt`, 행 수준 `updated_at` **뿐**.

### §3.1 `AU-1` — 판독 전용 대조

- **R1-1** `node --env-file=.env scripts/sync-state.mjs --check` 는 (⚠️ **`AU-2` 리뷰 `bug:` 로 개정 · 2026-09-25** — 모드는 명시해야만 한다: `--check`(판독) · `--sync`(동기화) · `--sync --adopt local|remote`(채택). **인자 없는 실행은 사용 오류 exit 1 + 사용법** — ⛔ 쓰기로 해석하지도, `--check` 로 조용히 접지도 마라 · `--adopt` 단독도 exit 1) R0-2 가드 뒤 원격 `settings`·`strategies`·`positions(dry_run=false)`·`regime(최신 1행)` 을 `select` 로 읽고, 로컬을 **미러 매핑 함수(`settingsRow`·`strategyRows`·`positionRows`·`regimeRow`)로 투영**해 같은 모양끼리 비교한 보고를 stdout 에 낸다. ⛔ 투영 사본 금지(`map.mjs` 를 import 한다).
- **R1-2** 보고 항목: 대상별 `같음 / 다름(필드 목록) / 한쪽에만 있음(티커·키)` · 포지션은 **티커별 `stop_loss` 로컬 vs 원격**을 반드시 보인다 · §1 의 손실 필드는 `비교 불가(원격에 없음)` 로 명시한다(⛔ "같음" 으로 접지 마라).
- **R1-3** `AU-1` 은 **파일 0개·원격 쓰기 0건·텔레그램 0건·KIS 0건**이다. `sync-base.json` 도 쓰지 않는다.
- **R1-4** 결정 함수 `decide3(L, R, B)` 와 `canonicalHash` 는 `AU-1` 에서 **순수 함수로 출하·게이트로 잠근다**(`AU-2` 가 그대로 쓴다). 표:

| L=R | B 부재 | L=B | R=B | 결정 |
|---|---|---|---|---|
| 예 | — | — | — | `agree`(기준을 L 로) |
| 아니오 | 예 | — | — | **`conflict`**(첫 대면 · ⛔ pull 로 읽지 마라) |
| 아니오 | 아니오 | 예 | 아니오 | `pull` |
| 아니오 | 아니오 | 아니오 | 예 | `push` |
| 아니오 | 아니오 | 아니오 | 아니오 | `conflict` |

  (`L=B ∧ R=B` 는 `L=R` 이라 첫 행에 흡수된다.) `AU-1` 에서는 결정을 **보고만** 한다.

### §3.2 `AU-2` — 설정·전략 양방향

- **R2-1 push 무손실화.** `settingsRow` 가 `<regime>_exposure_pct` 3컬럼을 싣는다. 가드는 `<regime>_max_positions` 와 **같은 컬럼 단위 생략**(0017 제약: int4 · not null · 범위)이고 ⛔ clamp·기본값 대체 금지(`map.mjs:413-449` 규약 승계). ⚠️ **이 한 줄이 데몬 드레인을 바꾼다** — 제약 위반 값은 반드시 **생략**되어야 한다(던지면 settings 가 drain 맨 앞이라 positions 이하가 세션 내내 멈춘다).
- **R2-2 투영 = 무손실 판정.** 로컬이 **투영 왕복에서 값이 바뀌면**(`settingsRow` 가 컬럼을 생략·세탁하거나 행을 스킵 · `strategyRows` 가 `\|\| 0`·`?? 0` 으로 바꿈 · `strategy_key` 불일치로 행을 떨굼) 그 대상은 **`unsyncable`** — pull·push 둘 다 안 하고 사유를 알린다(⛔ 손상을 고치지 마라 — 마지막 게이트가 거부하게 둔다).
- **R2-3 settings.** `decide3` 결과대로: `pull` → 원격 행을 로컬 키로 되돌려 `settings.json` 의 **해당 키만** 교체(로컬에만 있는 키는 보존) · `push` → **`pushSettings` 를 export 해 재사용**(⛔ `upsert(cfg, 'settings', …)` · ⛔ 사본) · `conflict` → 무변경.
- **R2-4 strategies (키 단위).** 각 키에 `decide3(L_k, R_k, B_k)`. 부재 규칙:
  - 원격에 없음 = **"아직 push 안 됨"** 으로만 읽는다(원격은 지우지 않으므로 · §1 #7) → 로컬 키 `push`.
  - 로컬에 없음 + `B_k` 있음 = **이 PC 가 지웠다** → 무변경(원격 행은 남는다 · 기준에서 키 제거).
  - 로컬에 없음 + `B_k` 없음 = 다른 PC 가 만들었거나 다른 PC 가 지운 잔재 → **pull 결과 settings 배열이 그 키를 참조할 때만** 가져온다. 그 외 무시.
  - `S6_REMOVED_STRATEGY_KEYS` 는 **어떤 경우에도 로컬에 쓰지 않는다**(규칙 11 소유자 import · ⛔ 술어 일반화 금지).
- **R2-5 닫힘 검사.** 커밋 후 상태에서 settings 의 세 배열·단수 키가 가리키는 키가 **전부** strategies 맵에 있어야 한다. 아니면 {settings+strategies} 묶음 무변경 · 충돌로 알린다(⛔ 빠진 원소를 걸러 쓰지 마라 — 규칙 10 이 비우면 그 국면 신규 진입이 멈춘다).
- **R2-6 쓰기 순서.** 두 파일은 rename 이 2번이라 사이 창이 있다. **중간 상태도 R2-5 를 만족하는 순서**를 고른다: (새 strategies + 옛 settings) 가 닫혀 있으면 strategies 먼저, 아니면 (옛 strategies + 새 settings) 가 닫혀 있으면 settings 먼저, **둘 다 아니면 무변경 · 충돌**.
- **R2-7 데몬 부팅 push 게이트.** `initMirror` 가 settings·strategies 를 push 하기 전에 원격을 읽고 `decide3` 를 돌린다. 결정이 `pull`·`conflict`(첫 대면 포함) 이거나 원격 판독이 실패하면 **그 세션의 settings·strategies push 를 건너뛴다**(로그 + `markLog('warn', …)` 1건). ⚠️ **이 게이트가 없으면 동기화가 무너진다** — 새 PC 의 데몬이 출하 기본 설정을 push 하고 옛 PC 가 다음 동기화에서 그것을 `pull` 한다(사용자가 고른 전략이 사라진다). 매매·기동에는 영향 0(settings·strategies 원격은 표시 축).
- **R2-8 첫 대면 해소.** `sync-state.mjs --adopt remote|local` — `settings`·`strategies` 에 한해 이 실행에서 한쪽을 이기게 하고 기준을 쓴다. `--adopt` 도 R2-2·R2-4(S6)·R2-5·R2-6·R0-3 을 **그대로** 지난다. ⛔ `positions`·`regime`·`factor` 에는 `--adopt` 가 없다(병합 규칙이 해소한다).
- **R2-9 어느 쪽을 채택할지는 사람이 고른다 — 에이전트·스크립트가 정하지 않는다.** 첫 대면(`conflict` · 기준 부재)에서 스크립트는 **아무것도 채택하지 않고** 판독 전용 보고(`AU-1` `--check` 와 같은 형식)로 **로컬 vs 원격 차이를 필드 단위로** 낸 뒤 exit 2 로 끝난다. 보고 첫 줄은 *"첫 대면 — 어느 쪽을 기준으로 삼을지 정하세요: `--adopt local`(이 PC) 또는 `--adopt remote`(원격)"* 이다. ⛔ 기본 채택 방향을 두지 마라(`--adopt` 인자 없는 실행이 한쪽을 이기게 하는 경로 0).
  - ⚠️ **실측(2026-09-25 · `AU-1` `28c5fdc` · 개발 리포):** 리포 `state/settings.json` ≠ 원격 — 국면 전략 배열 **6/4/2 vs 3/2/1** · 동시보유 상한 **9/6 vs 5/3**. 원격은 이 리포 데몬이 마지막으로 push 한 뒤 로컬이 바뀌었거나 다른 루트(설치본)가 push 한 값이다. **어느 쪽이 사용자가 실제로 원하는 운용인지는 코드가 알 수 없다** — `AU-2` 배포 첫날(§7) 이 차이를 사용자에게 보여 주고 채택 방향을 **사용자 답으로** 받는다. 동시보유 상한은 큰 쪽(9/6)이 **완화 방향**이다 — 이 사실을 질문에 함께 적는다.
  - ⚠️ **배열 순서도 다르다(리뷰 2026-09-25):** 설치본 UPTREND 첫 원소 `chaikin-ad-line` vs 리포 `turtle-20d-breakout` — 순서 = 우선순위다(④ §5.2). 첫 대면 보고는 배열을 **순서 그대로** 필드 단위로 보인다(`canonicalHash` 가 배열 순서를 보존 · `diffRow` 가 양쪽 배열 전체를 출력 · `G-AU1 ⓒ`) — 질문에 원소 구성뿐 아니라 **순서 차이**도 적는다.
  - ⚠️ **원격 `<regime>_exposure_pct` 는 신뢰 불가:** `AU-2` 빌드가 한 번 push 하기 전까지 원격 값은 0017 기본값 100 이다(로컬과 무관 · §1 #6). 보고의 계획 요약이 이 경고를 1줄 낸다 — `--adopt remote` 를 고르면 로컬 exposure 가 100(= 상한 해제)으로 바뀔 수 있다는 사실을 질문에 적는다.
  - ⚠️ **과도기 — 스키마 v17 미만 DB:** 투영이 배열·상한·노출 컬럼을 싣지 않아 로컬 settings 가 **`unsyncable`** 이 된다 → 동기화도 R2-7 부팅 push 도 막힌다(웹 운용 원칙 카드만 옛 값 · 표시 축 · 매매 무관). 마이그레이션 적용으로 해소된다.

### §3.3 `AU-3` — 포지션·국면 양방향

- **R3-1 스키마 0022(예정 · 번호는 상단 "마이그레이션 번호" 줄 · 아래 `22` 도 확정 번호를 따른다).** `positions.doc jsonb null`(로컬 포지션 객체 전체) · `regime.hysteresis_base text null`. ⛔ default·CHECK·NOT NULL 금지(0018 유지 선례 · 기존 행 검사로 스키마가 멈춘다). `positionRow` 는 `schemaVersion >= 22` 일 때만 `doc` 을 싣는다(`CAPITAL_SCHEMA_VERSION` 형 가드). `regimeRow` 도 같다. ⛔ `VITE_APP_MIN_SCHEMA_VERSION` 을 올리지 마라(표시 무관). ⛔ `replica identity full` 금지(positions Realtime 유출 조항).
- **R3-2 원격 포지션 판독.** `doc` 이 null 인 원격 행이 하나라도 있으면(구 빌드 데몬이 push) **포지션 그룹 = `unsyncable`**(무변경 · 알림). ⛔ 행 컬럼으로 문서를 재구성하지 마라(§1 #4 손실).
- **R3-3 동일성.** 포지션 동일성은 `(ticker, entryDate)` 다. 같은 티커라도 `entryDate` 가 다르면 **다른 포지션**(청산 후 재진입)이고 필드를 섞지 않는다.
- **R3-4 선택.** 동일성 하나에 로컬·원격 둘 다 있으면 **`holdingDays` 가 큰 쪽의 문서 전체**를 택한다. 같으면 **로컬**. ⛔ `updatedAt`·`updated_at`·`lastPriceAt` 으로 고르지 마라.
- **R3-5 손절선 max (운영규칙 2).** 택한 문서의 `stopLoss.price` 를 `max(로컬, 원격)` 으로 바꾼다. 한쪽이 null(무감시)이면 다른 쪽 값. **둘 다 null 이면 null**(⛔ 지어내지 마라 · F 조항). 값이 바뀌면(= 진 쪽이 더 높았다) 그 사실을 알림 맨 앞에 싣는다. ⛔ 다른 필드(`pct`·`takeProfit`·`trailingStop`·`eodExit`)는 섞지 않는다 — 문서 단위 선택(R3-4)이 소유한다. **예외:** lastPrice 는 관측값이라 원격발 문서에서는 KIS 현재가로 대체한다(2026-09-29 · 4차 리뷰).
- **R3-6 가격 가드.** R3-5 에서 **진 쪽 값으로 올라간** 손절선이 KIS 잔고의 `lastPrice` **이상**이면 포지션 그룹 전체 무변경 · 충돌(원격 값 하나가 즉시 시장가 청산을 일으키는 경로를 닫는다). **택한 문서가 로컬이면** 그 자신의 손절선은 재판정하지 않는다(재배치가 `STOP_BELOW_CLOSE` 로 정당하게 만든 상태 · `rollover-lines.mjs:312`).
  - **원격발 문서도 잰다 (2026-09-29 사용자 판정 "막는다").** 원격에서 온 문서 — (a) 로컬 없음·원격 있음·KIS 있음으로 **추가되는 문서**, (b) `holdingDays` 로 **원격 문서가 채택된 경우** — 는 그 문서 자신의 `stopLoss.price ≥ lastPrice` 이거나 **미체결**(`filled` 아님) `takeProfit[].price` 중 하나라도 `≤ lastPrice` 면 포지션 그룹 전체 무변경 · 충돌이다(사유는 알림 맨 앞). 체결된 익절 단은 `evaluateHolding` 이 다시 발동하지 않으므로 재지 않는다(재면 1차 익절 뒤 오른 종목이 매번 충돌). `lastPrice` 가 0·비유한수(판독 불가)면 원격발 문서는 충돌(안전 방향). 위 "진 쪽 값으로 올라간 손절선" 가드는 그대로 유지한다.
  - **트레일링 스톱·비수치 익절가도 같은 부류다 (2026-09-29 재리뷰 `bug:` · 사용자 판정 "막는다" 승계).** 원격발 문서가 `trailingStop.active` 이고 `peakPrice*(1-trailPct/100) ≥ lastPrice` 면 충돌(`risk.mjs::evaluateHolding` 의 발동식과 **같은 산식·같은 부등호** — `G-AU3 ⓒ` 가 소스 문장과 값으로 대조한다) · active 인데 `peakPrice`·`trailPct` 가 유한 양수가 아니면 충돌. 미체결 익절 단의 `price` 가 유한 양수(숫자형)가 아니면 충돌(엔진은 문자열 `"1"` 을 숫자로 바꿔 비교해 발동한다).
  - **일일 손실 한도 입력 — KIS 값과 대조 (2026-09-29 3차 리뷰 차단 · 사용자 판정 "KIS 값과 대조").** 데몬의 `dailyPnlPct` = (실현 + Σ(`lastPrice`−`avgPrice`)·qty) / (현금 + Σ`avgPrice`·qty) 는 첫 REGULAR 보유 패스가 **시세 갱신 전에 파일 값으로** 계산한다(`daemon.mjs::dailyPnlPct`·`establishBaseEquity`) — 원격 문서의 평단 1억·현재가 1원 하나가 한도를 트립시켜 `runDailyLossExit` 가 전 종목을 시장가로 판다. 그래서 원격발 문서는 같은 잔고 응답의 KIS 평단(`pchs_avg_pric`)·현재가(`prpr`)와 대조한다(KIS 호출 증가 0). **손실을 크게 보이게 하는 방향만** 막는다: `avgPrice` 는 KIS 평단 **+0.5원 초과**(평단이 높을수록 비율이 나빠진다 · 매수 체결 시 executor 가 체결평균으로 덮으므로 정상 차이는 KIS 소수 자리 반올림뿐) 또는 **−1% 미만**(한도 판정은 안전 방향이나 재배치가 평단으로 본전 손절·익절을 다시 계산한다)이면 충돌 · `lastPrice` 는 **비교하지 않고 KIS 현재가로 대체한다**(2026-09-29 · 4차 리뷰 `bug:` — 문서 값은 데몬의 15:20 전후 마지막 폴링 관측값이고 KIS `prpr` 는 확정 종가라, 비교하면 종가가 오른 날마다 정상 문서가 충돌했다 · 대체하면 산식의 현재가 입력이 조작 불가이고 허용 폭이 필요 없다 · 운영규칙 1 — 가격의 원천은 KIS · 데몬도 첫 보유 패스에서 시세로 덮는다 · 대체는 stdout 필드 변경 줄에 남되 그것만으로 알림 조건을 만들지 않는다 · 손절·익절·트레일링 판정은 원래부터 KIS 현재가를 쓴다) · KIS 평단·현재가가 유한 양수가 아니면 충돌. 원격 문서 모양도 본다(`avgPrice` 숫자형 양수 · `takeProfit` 객체 배열 · `takeProfit[].sellPctOfPosition` 이 있으면 0 초과 100 이하 — 위반은 동기화 불가 · `lastPrice` 는 대체되므로 보지 않는다). `G-AU3 ⓒ-2` 가 데몬 산식 문장을 대조하고, "KIS 실제 값으로는 트립하지 않는데 원격 문서로 트립" 이 대조 통과 조합에서 0건임을 값으로 잰다.
  - **원격 `eodExit` 는 예외로 수용한다 (2026-09-29 사용자 판정).** 받은 당일 첫 REGULAR tick 에 전량 시장가 청산된다(`daemon.mjs:986`) — 정당한 재배치 예약과 구별할 수 없어 수용한다(2026-09-29 사용자 판정). 대신 알림 맨 앞 줄(머리 다음 · 손절 상향 줄보다 앞)에 `⚠️ <ticker>: 다음 정규장 시가(첫 REGULAR tick) 전량 청산 예정(원격 eodExit · <사유>)` 을 싣는다.
  - **해석 기록:** 체결된 익절 단(`filled: true`)은 재지 않는다 — 엔진이 `!tp.filled` 인 단만 발동시킨다(`risk.mjs` 1·2차 익절 분기). 재면 1차 익절 뒤 오른 종목이 매 동기화 충돌이 된다.
- **R3-7 존재·수량의 진실 = KIS 잔고.** `getBalance()` 1회. 조회 실패·연속조회 미완 = **포지션 그룹 무변경**(fail-closed · 미지를 보유 0건으로 접지 마라). 동일성 합집합의 각 포지션에 대해:

| 로컬 | 원격 | KIS 보유(qty>0) | 결과 |
|---|---|---|---|
| 있음 | 있음 | 있음 | R3-4·R3-5 선택 문서 |
| 없음 | 있음 | 있음 | **원격 문서를 추가**(다른 PC 가 산 것 · 이 스펙의 본 시나리오) |
| 있음 | 없음 | 있음 | 로컬 유지(원격 부재는 삭제 근거가 아니다) |
| 없음 | 있음 | 없음 | 추가하지 않음 |
| 있음 | 없음 | 없음 | **제거**(다른 PC 에서 청산됨 — 원격 부재 ∧ 잔고 0 의 **양쪽 증거**가 있을 때만) |
| 있음 | 있음 | 없음 | 로컬 유지(동기화가 판정할 일이 아니다 · 기동 잔고 대조가 PHANTOM 으로 경보) |
| 없음 | 없음 | 있음 | 아무것도 하지 않음(UNTRACKED · 손절선을 모른다 · ⛔ 편입 금지 — `daemon.mjs:1370` 사유 승계) |

  - 결과 집합의 티커별 `qty` 합이 KIS `qty` 와 **다르면** 포지션 그룹 무변경 · 충돌(⛔ 수량을 KIS 값으로 고쳐 쓰지 마라 — 자동 보정 금지 조항).
  - 동일 티커에 서로 다른 `entryDate` 가 둘 이상 남으면 그룹 무변경 · 충돌.
- **R3-8 미체결.** 로컬·원격 어느 문서든 `pendingOrder` 가 있으면 포지션 그룹 무변경 · 충돌(체결 수렴은 데몬의 `resolvePendingOrders` 소유).
- **R3-9 쓰기 락.** 포지션을 쓰는 실행은 **`acquireRolloverLock()` 을 잡은 뒤** R0-2 ②를 다시 확인한다(write-then-check · 데몬은 이 락을 보고 기동을 거부한다). ⛔ 새 락 파일을 만들지 마라(판독 소유자 1곳 원칙).
- **R3-10 push(로컬→원격).** 결과 문서 집합을 `positionRows` 로 매핑해 `upsert(... 'ticker,dry_run')` → `remove(staleTickerFilter(tickers, false))` 순서(`index.mjs:465-471` 과 같은 순서 · ⛔ 지우기 먼저 금지). ⛔ 빈 목록 필터로 파티션 전체 삭제 금지(`staleTickerFilter` 재사용).
- **R3-11 regime.** 원격 `trade_date` > 로컬 `asOfDate` → pull(`hysteresis_base` 포함 · null 이면 **pull 안 함** = 무손실 아님) · 작으면 push · 같고 내용이 같으면 무변경 · 같고 다르면 충돌. ⚠️ 장전 동기화는 `decide-regime` **앞**에서 돌아 그날 히스테리시스 입력을 바꾼다 — 그것이 목적이다(§1 #5).
- **R3-12 드라이런.** `positions.dryrun.json` 을 **열지 않는다**(R0-7).

### §3.4 `AU-4` — 배선

- **R4-1 장전.** `scripts/premarket.mjs` 1단계의 **첫 스텝(`market-indicators` 앞)** 에 `sync-state.mjs --sync` 를 spawn 한다(⛔ 인자 없는 spawn 은 exit 1 이다 — R1-1). **결과와 무관하게 1단계는 계속된다**(⛔ `fail(` 로 잇지 마라 · ⛔ 차단 게이트로 승격 금지). 타임아웃 = `httpTimeoutMs()` 기반 합계 상한 90초 — 넘기면 kill 후 계속. 2단계(09:03)에는 넣지 않는다.
- **R4-2 장후.** `gui/main/postmarket.ts` 의 패스 끝(**`core-monthly` 뒤**)에 4번째 spawn(`sync-state.mjs --sync`)으로 붙인다. 드라이런 날에도 돈다(R0-7 로 실거래 파티션만 만진다). ⛔ `--force` 금지 · ⛔ 엔진 스크립트 3종 수정 금지 · 날짜 래치·마커 규약은 기존 패스를 그대로 따른다.
- **R4-3 수동.** GUI 에 **충돌 배지 + [원격으로 맞추기]·[이 PC 로 맞추기]** 버튼(각각 `--sync --adopt remote|local` spawn) — **새 탭을 만들지 않는다**(기존 운영 화면의 한 줄). 배지 원천은 스크립트가 쓰는 `state/sync-last.json`(`{ date, result, conflicts[] }` · 판정 입력 아님 · GUI 관측 전용). "오늘 동기화 없음" 도 배지로 보인다(08:30 에 GUI 가 꺼져 있던 PC 에서 수동 START 하려는 사용자에게).
- **R4-4** ⛔ START(수동·자동) 경로에 동기화를 넣지 마라 — 09:05 자동 START 순서(`AG`)를 흔든다.
- **R4-5** 충돌 배지의 두 버튼은 누르기 전에 R2-9 차이 보고를 **화면에 먼저 보인다**(보고 없이 방향만 고르게 하지 않는다).

### §3.5 `AU-5` — 코어 편성 소비 표식 (Q4 · 2026-09-25 사용자 요청 *"코어 편성도 동기화할 수는 없나?"*)

**답: 된다. 동기화할 대상은 "스냅샷 파일 전체" 이고, 안전을 좌우하는 것은 그 안의 소비 표식 `consumedOnDate` 하나다.**

- **왜 필요한가.** 소비 표식은 09:03 에 **아침 브리핑을 돈 PC** 에만 찍힌다(§1 #22). 다른 PC 는 그 달 코어가 이미 편성된 줄 모르고, 자기 스냅샷이 미소비면 **같은 달 코어를 다시 편성**한다(코어 = 자산의 최대 40%). `AU-3` 이 포지션을 맞추면 `coreReservedByHoldings` 가 보유 코어만큼 신규 한도를 깎아 **피해가 줄지만**, 체결되지 않은 코어 주문·보유 청산 뒤 재편성까지는 못 막는다 → 표식 자체를 맞춘다.
- **스냅샷 본문도 옮기는 이유.** 스냅샷은 시장 사실이라 원칙상 각 PC 가 다시 만들 수 있다. 하지만 ① 생성이 ~35분 · KIS 를 태우고(§1 #21) ② 두 PC 가 **다른 날** 만들면 상위 N 종목이 달라, 한 PC 가 편성한 코어를 다른 PC 의 `apply-plan` 규칙 2 가 *"스냅샷 밖 종목"* 으로 보게 된다(§1 #23 · 월중 리밸런싱·강제 리밸런싱에서 의미가 갈린다). **한 달에 한 벌**로 맞추는 쪽이 싸고 결정론적이다.
- **R5-1 스키마 0023(예정 · 번호는 상단 "마이그레이션 번호" 줄).** 새 테이블 `factor_snapshot(month_key text primary key, doc jsonb not null, updated_at timestamptz)` · RLS **enable · 정책 0**(웹 표시 대상 아님 → service_role 만 · 웹·GUI 화면에 새 표면 0 이라 "GUI ⊇ 웹" 규약 무관). ⛔ 새 테이블이라 `not null` 은 허용(기존 행 검사 문제 없음) · ⛔ `VITE_APP_MIN_SCHEMA_VERSION` 올리지 마라.
- **R5-2 push 주체.** 데몬 미러가 아니라 **동기화 스크립트만** 올린다(스냅샷은 데몬이 쓰지 않는 파일이다 · 장후 `core-monthly` 가 만들고 09:03 `apply-plan` 이 표식을 찍는다 → 장후 동기화가 둘 다 실어 나른다). `doc` = 파일 원문 객체 그대로(무손실).
- **R5-3 세대 키.** 스냅샷의 세대 = `(monthKey, coreScoring.asOfDate)` 사전식 비교(둘 다 문자열 · 벽시계 아님). 로컬·원격 중 **세대가 큰 문서 전체**를 택한다. 같으면 로컬. 한쪽이 없으면 있는 쪽. `coreScoring.asOfDate` 가 없거나 형식이 `YYYY-MM-DD` 가 아닌 문서는 **`unsyncable`**(묶음 무변경 · 알림).
- **R5-4 소비 표식 overlay — "같은 달에 한 번이라도 소비됐으면 소비됨" (손절 max 와 같은 안전 필드 overlay 형).** 택한 문서를 `W` 라 할 때:
  1. 후보 집합 `C` = 로컬·원격 문서 중 **`monthKey === W.monthKey`** 인 것들의 `consumedOnDate`(null 제외).
  2. `W.forcedRebalance === true` 이면 `C` 를 **`W` 와 같은 세대(`monthKey`·`coreScoring.asOfDate` 둘 다 같음) 문서의 소비로만** 좁힌다(강제 리밸런싱은 사용자가 요청한 **정당한 소비 초기화**다 · §7.4 — 옛 세대 문서에 찍힌 소비는 날짜와 무관하게 버린다). 아니면 `C` 를 그대로 쓴다. ⚠️ **2026-09-30 사용자 판정으로 날짜 비교(*"asOfDate 보다 앞선 날짜"*)를 대체했다** — 강제 스냅샷의 `asOfDate` 는 장후 생성일이라 **같은 날 09:03 소비가 "앞선" 이 아니어서 살아남고**, 다른 PC 의 동기화가 그것을 강제 세대에 다시 얹어 **요청한 강제 리밸런싱이 알림 없이 사라졌다**(`AU-5` 리뷰 발견). 세대 기준이면 장후 수동 `apply-plan` 의 소비는 강제 문서 자신에 찍히므로 남는다. 대가(수용): 다른 PC 가 옛 세대로 이미 코어를 샀다면 재매수 창이 열린다 — `AU-3` 포지션 동기화의 `coreReservedByHoldings` 가 보유 코어만큼 신규 한도를 깎는다. ⚠️ 그 방어는 **체결된 보유**에만 닿는다 — 옛 세대 코어 주문이 아직 미체결이면 막지 못한다(2회차 리뷰 · 수용 범위 안).
  3. `W.consumedOnDate` = `C` 가 비었으면 `null`, 아니면 **가장 이른 날짜**(min). 이른 날짜가 이기는 이유: `apply-plan` 은 *"null 도 오늘도 아니면 거부"* 라, 늦은 날짜(=오늘)를 남기면 **어제 이미 편성된 코어의 같은 날 재편성 창**이 다시 열린다.
  - 이 overlay 로 **값이 바뀌면**(`W` 자신은 미소비였는데 다른 문서가 소비를 알았다) 알림 맨 앞에 싣는다.
  - ✅ **방향 판정: "소비됨이 이긴다" 는 안전 방향이다.** 틀렸을 때의 비용 비교 — 소비를 잘못 이기게 하면 **그 달 코어 0건**(자금이 논다 · 손실 아님 · 강제 리밸런싱으로 회복 가능), 미소비를 잘못 이기게 하면 **코어 이중 매수**(노출 최대 2배). 손실 회피 우선(운영규칙) → 전자.
  - ⚠️ 알려진 대가: `apply-plan` 이 표식을 찍었지만 **주문이 하나도 체결되지 않은** 달도 "소비됨" 이다 — 이것은 단일 PC 에서도 이미 같은 동작이다(동기화가 새로 만드는 결함 아님).
- **R5-5 같은 세대·다른 내용.** 세대 키가 같은데 `consumedOnDate` 외의 필드가 다르면(같은 날 두 PC 가 각자 `core-monthly` 를 돌렸다) **묶음 무변경 · 충돌 · 알림**. ⚠️ 단 R5-4 의 소비 overlay 는 **안전 축이라 충돌이어도 로컬에 적용한다**(로컬 문서의 `consumedOnDate` 만 min 으로 · 그 밖의 필드 무접촉) — R0-3 의 "묶음 안 부분 적용 없음" 에 대한 **유일한 명시적 예외**이고, 그 이유는 손절 max 가 문서 선택과 독립인 것과 같다.
- **R5-6 쓰기.** 로컬은 `writeJSON(factorsLatestPath(), …)`(원자적 · 경로 계산 사본 금지 — `core-monthly.mjs` 의 `factorsLatestPath`·`readFactorSnapshot` 재사용). 편성 락(`runningBuildPlanPid`)이 살아 있으면 R0-2 ②로 이미 종료돼 있다 — 로컬 판독은 `factorsLatestPath()` + `sync-state.mjs::readRaw`(부재 = null · **손상 = 실패**)다 — ⚠️ `core-monthly.mjs::readFactorSnapshot` 은 손상을 `null`(부재)로 접어 **원격이 손상 로컬을 조용히 덮게** 되므로 쓰지 않는다(R0-3 ① · 구현 시 정정 2026-09-30). 스냅샷을 쓰는 주체는 둘이다 — `core-monthly` 는 편성 락을 쥔다(`core-monthly.mjs:800`), **`apply-plan` 은 락을 쥐지 않는다**(grep 0건 · 09:03 2단계 `premarket` 체인 안에서만 돈다). 장전 동기화는 1단계 맨 앞(08:30 · R4-1)이고 장후 동기화는 `core-monthly` 뒤라 **정례 경로에서는 순서로만 겹치지 않는다.** 수동 `apply-plan` 과 수동 `sync-state` 를 동시에 치는 경우는 R0-4 CAS(재판독 해시 불일치 → 전 묶음 무변경)가 잡는다.
- **R5-7 신뢰 경계.** 스냅샷은 `apply-plan` 규칙 2 가 *"LLM 이 만들 수 없는 파일"* 로 믿는 대조 원천이다(§1 #23). 동기화 뒤에는 **service_role 키 보유자가 코어 후보 목록을 바꿀 수 있다** → §5 에 한 줄 추가. 방어: 코어 후보도 `apply-plan` 의 나머지 게이트(예산·비중 20%·`coreNewEntryCapKRW`)를 그대로 지난다. `Y-6`(`forcedRebalance` 미대조)의 노출 면이 원격으로 넓어진다 — 브리핑 재개 선결 조건에 이 사실을 함께 적는다.
- **R5-8 단계 배치: `AU-5`(별도 커밋 · `AU-3` 뒤).** `AU-3` 에 넣지 않는 이유: ① `AU-3` 이 이미 L 이고 ② 소비 표식의 가치는 포지션 동기화가 있을 때 **두 겹 방어**가 된다(순서상 뒤가 맞다) ③ 마이그레이션이 테이블 신설이라 `AU-3` 의 컬럼 추가와 리뷰 축이 다르다. 비용: KIS **0**(감소 방향) · LLM 0 · Supabase 월 1행.

---

## §4. 불변식

1. **손절선은 동기화로 내려가지 않는다.** 어떤 경로(pull·adopt·병합)에서도 결과 `stopLoss.price` < 동기화 전 로컬 `stopLoss.price` 인 포지션이 0건. null → 값은 허용(무감시 해소), 값 → null 은 금지.
2. **동기화는 보유를 지어내지도 지우지도 않는다 — KIS 가 중재한다.** 추가는 KIS 보유 ∧ 원격 문서, 제거는 KIS 0 ∧ 원격 부재일 때만. 수량은 고치지 않는다.
3. **벽시계는 판정 입력이 아니다.** `engine/sync/decide.mjs` 에 `Date.now`·`new Date` 0건. 예외는 R0-2 ③ 원격 데몬 생존 판정 하나(방향: 안 함).
4. **부분 적용 없음.** 묶음(R0-3) 단위로 "전부 적용" 또는 "무변경" 둘 중 하나 · 실패는 전 묶음 무변경 · 예외는 R5-5 소비 overlay 하나.
5. **조용한 덮어쓰기 없음.** 로컬 파일이 바뀐 실행은 반드시 텔레그램 1건(설정 시) + stdout 에 필드 단위 전→후.
6. **데몬과 겹치지 않는다.** 로컬 데몬·재배치·편성이 살아 있으면 0바이트도 읽거나 쓰지 않는다 · 포지션 쓰기는 재배치 락 안에서만.
7. **파티션 불침범.** `positions.dryrun.json`·`dry_run=true` 행을 읽지도 쓰지도 않는다.
8. **미설정 = 실패 아님.** 미설정은 기동·브리핑·장후 패스 어느 것도 막지 않는다.
9. **service_role 키는 엔진 프로세스·GUI main 밖으로 나가지 않는다**(렌더러·프론트 번들 0).
10. **무손실이 아닌 대상은 pull 하지 않는다**(§2 의 ✗ · 무손실화 단계 전 대상 · `doc`/`hysteresis_base` null).
11. **`settings` 원격 쓰기는 `pushSettings`(PATCH) 하나**(`Z-8` 조항).
12. **코어 소비 표식은 동기화로 사라지지 않는다.** 같은 달에 어느 쪽이든 소비가 있었으면 결과도 소비됨이다 — 유일한 예외는 결과 문서 `W` 가 **강제 리밸런싱 세대일 때 옛 세대 문서에 찍힌 소비**다(날짜 무관 · R5-4 ② · 2026-09-30 개정 — ⛔ 날짜 비교로 되돌리지 마라).
13. **첫 대면의 채택 방향은 사용자 답으로만 정해진다**(R2-9).

---

## §5. 신뢰 경계 — 무엇이 바뀌는가

- **지금:** 원격 → 로컬 방향이 **닫혀 있다**. service_role 키 유출의 피해 = 웹 표시 위조 + 읽기.
- **`AU` 이후:** 키 보유자(다른 PC·개발 리포 데몬·유출자)와 Supabase 대시보드 소유자가 **로컬 매매 입력**(전략 선택·전략 수치·국면·포지션 메타)에 닿는다. 웹(authenticated)은 여전히 못 쓴다(§1 #10 · 0005 정책만).
- **이 스펙이 남겨 두는 방어:** 손절선 하향 불가(§4-1) · 보유 날조·삭제 불가(§4-2) · 즉시 청산 유도 불가(R3-6 — 진 쪽 값으로 올라간 손절선 **및 원격발 문서 자신의 손절선·미체결 익절가(비수치 포함)·활성 트레일링 발동가**가 KIS 현재가를 넘으면 무변경 · 원격발 문서의 평단이 KIS 대비 손실을 과장하면 무변경 · 원격발 문서의 현재가는 KIS 값으로 대체(일일 손실 한도 거짓 트립 차단) · 원격 eodExit 는 수용하되 알림 맨 앞에 드러낸다 · 2026-09-29 사용자 판정) · 원격 발 전략 수치는 **마지막 게이트(`apply-plan`·`AC` 20% 상한)** 를 그대로 지난다 · 모든 변경은 알림으로 드러난다(§4-5).
- **남는 위험(수용 · 사용자 판정 1 의 대가):** 원격이 **정상 범위 안에서** 전략 선택·수치·`exposure_pct` 를 바꾸면 로컬이 따른다. → ⚠️ **`SUPABASE_SERVICE_ROLE_KEY` 의 등급이 "표시 키" 에서 "매매 입력 키" 로 올라간다.** CLAUDE.md 종결 개정 시 이 문장을 남긴다.
- `AU-5` 이후 키 보유자는 **코어 후보 목록**(팩터 스냅샷 `scored`)에도 닿는다 — `apply-plan` 규칙 2 가 믿는 대조 원천이 원격 쓰기 가능해진다(R5-7).
- ✅ **개발 리포와 설치본은 같은 Supabase 를 쓴다 — 사용자 수용 (2026-09-25 · Q2).** 사용자: *"내가 테스트하고 내가 쓸 거라서 문제는 없다."* 개발 중 전략 편집·테스트 포지션 push 가 설치본으로 흘러드는 것은 **알려진 수용 사항**이다. 기획자 권고(개발용 Supabase 분리)는 **철회하지 않고 기록으로 남긴다** — 다른 사용자가 이 리포를 복제해 쓸 때(재설계 요지의 다중 사용자 전제) 다시 판단할 근거다. 완화 수단은 이 스펙에 이미 있다: 모든 변경은 알림으로 드러나고(§4-5) 손절·보유·코어 소비는 불변식 1·2·12 가 지킨다. ⛔ 이 수용을 근거로 개발 리포 전용 끄기 플래그를 만들지 마라(요청되지 않았다).

---

## §6. 게이트 — `G-AU* ★ 손절 하향 0 · 날조 0 · 부분 적용 0 · 시계 0`

> 소스 grep + 순수 함수 값 단언을 **함께** 둔다. 역주입 판정은 **exit code 로만**. 함수 경계 구분자는 진짜 줄바꿈이 아니라 **앵커 문자열·정규식**(CRLF 함정 · 메모리 `crlf-breaks-test-gate`). async 테스트는 `await check(...)`.

### `G-AU1` (`AU-1`)

| 항목 | 재는 것 | 역주입 |
|---|---|---|
| ⓐ 판독 전용 | `scripts/sync-state.mjs`·`engine/sync/*.mjs` 에 `writeJSON`·`writeFileSync`·`renameSync`·`upsert(`·`patch(`·`remove(`·`insertIgnoreDuplicates(`·`notify` **0건** | `writeJSON(statePath('sync-base.json'), …)` 한 줄을 넣으면 빨강 |
| ⓑ `decide3` 값 표 | §3.1 표 5행 전부 + **기준 부재 ∧ L≠R = `conflict`** | 기준 부재를 `pull` 로 접으면 빨강 |
| ⓒ 해시 | 키 순서 무관 동일 · **배열 순서 다르면 다름** · `updatedAt`/`updated_at` 만 다르면 동일 · 그 밖의 필드 1개 다르면 다름 | 배열을 정렬해서 해시하면 빨강 |
| ⓓ 시계 0 | `engine/sync/decide.mjs` 에 `Date.now`·`new Date` **0건** | `updated_at` 비교 분기를 넣으면 빨강 |
| ⓔ 미설정 | 빈 임시 `STOCK_ROOT`(⛔ `mkdir -p state` 금지) · SUPABASE 변수 없음 → exit 0 · stdout `SYNC_UNCONFIGURED` · 실행 후 루트 파일 수 0 | 미설정에서 `process.exit(1)` 하면 빨강 |
| ⓕ 가드 순서·소유자 | `sync-state.mjs` 가 `engine/daemonPid.mjs` 에서 `livePid`·`runningRolloverPid`·`runningBuildPlanPid` import · `.pid` 를 직접 `readFileSync` **0건** · 가드 위치 < 첫 `select(` 위치 | 가드를 `select` 뒤로 옮기면 빨강 |
| ⓖ 파티션 | 원격 positions 질의 문자열에 `dry_run=eq.false` 1건 이상 · `dry_run=eq.true`·`positionsPath(true)`·`positions.dryrun` **0건** | `positionsPath(DRY_RUN)` 로 바꾸면 빨강 |
| ⓗ 투영 사본 없음 | `sync-state.mjs` 가 `settingsRow`·`strategyRows`·`positionRows`·`regimeRow` 를 `../engine/mirror/map.mjs` 에서 import · `stop_loss:` 리터럴 **0건** | 로컬에 `stop_loss: p.stopLoss?.price` 사본을 쓰면 빨강 |

### `G-AU2` (`AU-2` · `G-AU1` ⓐ 는 "`AU-2` 이후 쓰기 호출은 `commit` 구간 안에만" 으로 교체)

ⓐ `exposure_pct` 컬럼 생략 가드(`-1`·`"150"`·`3.5`·`2147483648` → 키 부재 · 정상 정수 → 실림) · ⓑ `pushSettings` export · 리포 전역 `upsert(cfg, 'settings'` 가 `pushSettings` 폴백 1곳뿐 · ⓒ R2-2 `unsyncable`(세탁되는 `position_size_pct: "12"` 픽스처 → 무변경) · ⓓ R2-4 부재 4분기 값 단언 + `S6_REMOVED_STRATEGY_KEYS` 원격 행 → 로컬 미기록 · ⓔ R2-5 닫힘 위반 → 두 파일 모두 원문 그대로 · ⓕ R2-6 순서 판정 3분기 · ⓖ R0-4 CAS(계획 후 파일 변경 주입 → exit 1 · 파일 원문 그대로) · ⓗ 기준 파일은 커밋 **뒤**에만 쓴다(원격 쓰기 예외 주입 → `sync-base.json` 불변) · ⓘ R2-7 데몬 게이트(`initMirror` 구간에서 원격 판독 위치 < `markSettings`/`markStrategies` 슬롯 적재 · 원격 판독 실패 → 슬롯 null) · ⓙ 알림 0건 조건(무변경 → `notify` 미호출) · ⓚ `test-supabase-mirror` 스텁이 exposure 컬럼 제약을 흉내낸다(`Z-8` 교훈 — 반환값만 재지 마라).

### `G-AU3` (`AU-3`)

ⓐ **손절 max 값 표**(원격 낮음 → 로컬 유지 · 원격 높음 → 원격 값 · null/값 → 값 · 값/null → 값 · null/null → null) · ⓑ **R3-7 표 7행 전부** + 수량 불일치 → 무변경 + 동일 티커 복수 `entryDate` → 무변경 · ⓒ R3-6 가격 가드(진 쪽 값 ≥ `lastPrice` → 무변경 · **원격 추가 문서** 손절 ≥ `lastPrice` → 무변경 · **원격 채택 문서** 미체결 익절 ≤ `lastPrice` → 무변경 · **로컬 채택 문서** 자신의 손절 ≥ `lastPrice` → 통과 · `lastPrice` 판독 불가 → 원격발 문서 무변경 · 트레일링 발동 조건(`≤ peakPrice*(1-trailPct/100)`) → 무변경 · 발동가 미만 → 통과 · 트레일링 파라미터 비수치 → 무변경 · 미체결 tp price `"1"` 문자열 → 무변경 · `evaluateHolding` 이 매도하는 원격 문서 = 반드시 무변경(값 대조) · 발동 산식 문장 두 벌 일치 · **ⓒ-2** 원격발 문서 평단 +0.5원 초과·−1% 미만·KIS 평단 판독 불가 → 무변경 · lastPrice 는 KIS 값으로 대체(정상 15:20 관측가 < KIS 종가 → 통과 · 묵은 낮은/높은 값 → 통과 · 조작 1원 → 통과하되 결과 = KIS 값 · 로컬 채택 문서 무접촉) · 원격 문서 평단·익절 배열·`sellPctOfPosition` 모양 위반 → 동기화 불가 · 데몬 `dailyPnlPct` 산식 문장 대조 + 고정 시드 값 대조(KIS 로는 안 트립 → 원격 문서로 트립 0건 · 공허 방지) · **eodExit 수용 알림 문구** 값 단언 · 2026-09-29 사용자 판정) · ⓓ `holdingDays` 동률 → 로컬 · ⓔ `pendingOrder` 한쪽 → 무변경 · ⓕ `doc` null 원격 행 → 포지션 그룹 `unsyncable` · ⓖ KIS 실패 스텁 → 전 대상 무변경(설정 그룹까지 · R0-3) · ⓗ `acquireRolloverLock(` 위치 < 포지션 `writeJSON` 위치 · 새 `.pid` 리터럴 0 · ⓘ `positionRow` 의 `doc` 은 `schemaVersion >= 22` 에서만(21 → 키 부재) · ⓙ `doc` 왕복 deep-equal(§1 #4 손실 필드 전부 포함 픽스처) · ⓚ `AU-3` 마이그레이션(번호 예정 · 상단 줄)에 `default`·`not null`·`check`·`replica identity` **0건** · ⓛ **불변식 1 성질 검사** — 무작위 로컬/원격 쌍 200개(고정 시드)에서 결과 손절 < 로컬 손절 **0건**.

### `G-AU4` (`AU-4`)

ⓐ `premarket.mjs` 1단계에서 `sync-state` spawn 위치 < `'market-indicators.mjs'` 위치 · 그 spawn 결과가 `fail(` 로 이어지지 않는다 · 2단계 구간에 `sync-state` **0건** · ⓑ `postmarket.ts` 에서 `sync-state` 위치 > `core-monthly.mjs` 위치 · `--force` 0건 · ⓒ `gui/renderer` 전역 `SERVICE_ROLE` 0건(기존 게이트 확인) · ⓓ `daemonControl.ts` START 경로에 `sync-state` 0건 · ⓔ `gui/main` 에 Supabase **쓰기** 메서드(`POST`·`PATCH`·`DELETE` 를 `supabase` URL 로) 0건.

### `G-AU5` (`AU-5`)

ⓐ **세대 선택 값 표** — `(monthKey, asOfDate)` 큰 쪽 · 동률 → 로컬 · 한쪽 부재 → 있는 쪽 · `asOfDate` 형식 위반 → `unsyncable` · ⓑ **소비 overlay 값 표** — (미소비 W · 같은 달 다른 문서 소비 `D`) → `D` · (소비 `D1`·`D2`) → `min` · (다른 달 문서의 소비) → 무시 · (`forcedRebalance` W · 옛 세대 문서의 소비 — **생성일 당일 포함**) → `null` · (`forcedRebalance` W · 같은 세대 문서의 소비) → 그 날짜 · ⓒ **성질 검사** — 무작위 쌍 200개(고정 시드)에서 "입력에 같은 달·유효 소비가 있는데 결과가 null" **0건**(강제 리밸런싱 예외 제외) · ⓓ R5-5 같은 세대·다른 내용 → 로컬 문서의 `consumedOnDate` 외 필드 **원문 그대로** · 소비만 overlay · ⓔ 경로 사본 없음 — 동기화 코드에 `'factors'`·`latest.json` 리터럴 **0건**(`factorsLatestPath` import · 판독은 `readRaw` — R5-6) · ⓕ `AU-5` 마이그레이션(번호 예정 · 상단 줄)에 `enable row level security` 1건 · `create policy` **0건** · ⓖ 데몬 미러(`engine/mirror/index.mjs`)에 `factor_snapshot` **0건**(push 주체는 동기화 스크립트 하나).

- 기존 게이트 전건 그대로 초록(특히 `G-Z9`·`G-D41b`·`G-D45h`·`G-D65`·`G-F7`·`G-TG*`·`G-AR*`·`G-AS1`).

---

## §7. 🚨 분할·착수·커밋 시점

> ✅ **`AG` 관측은 2026-09-29 에 종료됐다 — 아래 *"관측 종료"* 선행 조건은 충족됐다(착수 가능 · 다른 선행 조건은 그대로).** 기준 코드 문장은 [`AG` 스펙](archive/WORK-2026-08-12-premarket-two-stage-trigger.md) §8-3 에 기록으로 남는다. (판정 당시:) ⛔ 관측일 사이에 아침 경로(`premarket.mjs`·`gui/main` 타이머·데몬 부팅·미러 드레인)를 바꾸는 커밋을 반쯤 넣는 것이 가장 나쁘다(`AP`·`AV`·`AR`·`AS` 선례).

| 단계 | 범위 | 크기 | 아침 경로 | 커밋 시점 |
|---|---|---|---|---|
| **`AU-1`** | 새 파일 `engine/sync/decide.mjs`(순수 · `canonicalHash`·`decide3`·투영 비교) + `scripts/sync-state.mjs`(`--check` 만) + `G-AU1` + `docs/COMMANDS.md` 1줄 | S | **무접촉** — `premarket.mjs`·`gui/`·`engine/daemon.mjs`·`engine/mirror/*` **수정 0**(`map.mjs`·`rest.mjs` 는 import 만) | ✅ **`28c5fdc`** |
| **`AU-2`** | §3.2 전부 · `map.mjs::settingsRow` exposure · `index.mjs` `pushSettings` export + R2-7 부팅 게이트 · `sync-base.json` · `--adopt` · R2-9 첫 대면 보고 · 텔레그램 · `G-AU2` | M | **데몬 부팅·드레인 변경** | ✅ **`ab55cd5`**(사용자 판정으로 관측 전 커밋 · 첫 동기화 2026-09-25 완료) |
| **`AU-3`** | §3.3 전부 · 마이그레이션 0022(예정) · `positionRow`/`regimeRow` · KIS 잔고 중재 · 재배치 락 · `G-AU3` | L | **데몬 드레인 변경** | `AG` 관측 종료 ✅(2026-09-29) · `BB` 커밋 뒤 · Q1 승인 ✅(2026-09-25) |
| **`AU-5`** | §3.5 전부 · 마이그레이션 0023(예정 · `factor_snapshot`) · 소비 overlay · `G-AU5` | S~M | 무접촉(동기화 스크립트만 · 데몬·`premarket` 수정 0) | `AU-3` 뒤 · 별도 커밋 |
| **`AU-4`** | §3.4 전부 · `G-AU4` | M | **변경(08:30 1단계 첫 스텝)** | `AU-5` 뒤 · 관측 중이 아닐 때(✅ `AG` 관측 2026-09-29 종료) |

- `AU-1` 은 **런타임 경로 파일이 0개**라 `AG` 스펙 §8-3 의 기준 코드 문장을 고칠 필요가 없었다(`git-release-manager` 가 diff 파일 목록으로 확인 — `premarket.mjs`·`gui/`·`engine/daemon.mjs`·`engine/mirror/` 가 하나라도 있으면 **커밋 중단**).
- `AU-1` 만으로 얻는 것: 두 PC 에서 CLI 를 돌려 **어긋남(특히 티커별 손절선)을 눈으로 확인**할 수 있다. 쓰기는 0 이다 — 판정 1 의 최종 형태는 `AU-3`·`AU-4` 에서 완성된다.
- **`AU-2` 배포 첫날 절차(루트마다 · 개발 리포와 설치본 각각):** ⓪ **선행 조건: 설치본을 `AU-2` 빌드로 재설치한 뒤에 시작한다** — 옛 설치본 데몬은 R2-7 게이트 없이 부팅마다 push 하므로, 리포에서 먼저 채택하면 옛 설치본이 그 위에 출하·옛 값을 덮고 리포의 다음 동기화가 그것을 `pull` 한다(R2-7 시나리오 그대로) ① 데몬 기동 **전에** `sync-state.mjs --sync` 1회(⛔ 인자 없는 실행은 exit 1) ② `agree` 면 기준 생성으로 끝 ③ `conflict`(첫 대면)면 **R2-9 보고를 사용자에게 그대로 보여 주고 채택 방향을 묻는다** — 개발 리포는 이미 불일치가 실측됐다(R2-9 ⚠️) ④ 사용자가 답한 방향으로 `--sync --adopt local|remote` 1회 ⑤ 두 번째 루트는 ①부터 반복(첫 루트가 원격을 바꿨으면 그 루트에는 새 원격이 보인다). ⛔ 에이전트가 방향을 추정해 `--adopt` 를 치지 마라. 절차를 건너뛰면 R2-7 이 그날 settings·strategies push 를 건너뛴다(웹 운용 원칙 카드만 옛 값 · 매매 무관).

---

## §8. 비범위 (⛔)

- ⛔ 두 PC 데몬 **동시 가동** 차단(계좌 잠금 원격화) — §1 #12 · **후보 `BB` 로 분리 등록**(2026-09-25 · Q3 사용자: *"한쪽에서만 쓸 것이다. 하지만 중복 실행은 방지하는 게 좋겠다."* · `AU` 와 별개 커밋).
- ⛔ **장중 PC 교체 운용 지원 — 비범위 확정 (2026-09-25 · Q5 사용자: *"아니다 · 지금은 테스트기라서"*).** 그래서 `trades.jsonl` 을 동기화하지 않아 생기는 *"두 번째 PC 의 일일손실 한도가 오전 손실을 모른다"* 는 **도달하지 않는 경로**로 둔다. ⚠️ 장중 교체 운용을 시작하는 날 이 판정을 다시 연다(그때는 `fills` 당일분 합류가 선결).
- ⛔ 장중 동기화 · 데몬 안의 pull.
- ⛔ `trades.jsonl`·`plan`·`watchlist`·`daily_risk`·`candles` 동기화(§2).
- ⛔ 드라이런 파티션 동기화.
- ⛔ 원격 `strategies` 행 삭제(FK · §1 #7).
- ⛔ 벽시계 기반 "최신" 판정 · 새 버전 카운터 컬럼(§1 결론 (가)가 필요 없음을 보였다).
- ⛔ 웹에서 동기화 트리거.
- ⛔ `isConfigured()` 류의 기동 게이트.

---

## §9. 검증 방법 (실물 확인 — 두 PC 시나리오)

PC-A(현 개발 PC) · PC-B(두 번째 PC 또는 **다른 `STOCK_ROOT`** 로 흉내 · 같은 `.env` Supabase·KIS). ⚠️ 흉내 시 R0-2 ③ 원격 하트비트가 A 데몬을 보므로 **A 데몬 정지 상태**에서 한다.

- **`AU-1`:** ① A·B 각각 `node --env-file=.env scripts/sync-state.mjs` → 대상별 보고 · 손실 필드 `비교 불가` 표기 · 파일 수 불변(`git status` + `STOCK_ROOT` 파일 목록 전후 비교) ② `.env` 의 SUPABASE 두 줄을 비운 임시 루트 → `SYNC_UNCONFIGURED` · exit 0 ③ A 데몬 가동 중 → `SYNC_BUSY`.
- **`AU-2`:** ① A 에서 GUI 전략 탭으로 SIDEWAYS 배열 순서 변경 → A 데몬 기동(push) → B `sync-state` → `pull` · B `settings.json` 배열 순서 일치 · 텔레그램 1건 ② B 를 새 루트(출하 시딩)로 → B 데몬 기동 → R2-7 로그 "push 건너뜀" · A `sync-state` 가 **출하 기본을 pull 하지 않음** ③ A·B 둘 다 다른 편집 → `conflict` · 양쪽 무변경 · `--adopt remote` 로 해소 ④ `position_size_pct: "12"` 손편집 → `unsyncable`.
- **`AU-3`:** ① A 에 보유 1종목 · 장후 `rollover-lines` 로 손절 상향 → 장후 `sync-state`(push) → B(포지션 파일 없음) `sync-state` → 문서 추가 · 손절선 = A 의 상향값 · **`positions.json` 의 `avgPrice` 와 KIS `pchs_avg_pric` 1건 대조**(수수료 포함이면 KIS 평단이 더 높아 −1% 폭으로 흡수된다 · +0.5원 충돌은 문서 평단이 KIS 보다 높은 경우(체결평균 판독 실패 등)에만 난다 — 실측으로 그 차이가 0.5원 안인지 확인한다 · R3-6) ② B 에 **더 높은** 손절을 손편집 → B 동기화 후에도 B 값 유지 · A 동기화 시 A 가 그 값으로 **올라감** + 알림 맨 앞 ③ 원격 `doc.stopLoss.price` 를 대시보드 SQL 로 현재가 위로 → R3-6 무변경 · 충돌 ④ KIS 토큰 무효화 → 전 대상 무변경 ⑤ A 에서 전량 청산된 종목 → B 동기화 시 제거(원격 부재 ∧ 잔고 0).
  - ✅ **① B 반영 통과 (2026-10-28 · 회사 PC = B · mini_pc = A · 사용자 판정 통과)** — 원격 `028050@2026-10-28`(15주 · 손절 62,300 · `downtrend-rs-breakout`) · KIS 15주. 처음 두 번은 B 로컬에 9/30 잔재 문서(166주 · 손절 46,650 · 이미 매도)가 남아 R3-7 conflict(*진입일이 다른 포지션 2개* · *수량 181 ≠ KIS 15*) → 포지션 묶음 무변경(설계대로 fail-closed) · 사람이 잔재 문서 삭제 후 `--sync` → `028050|2026-10-28: 원격 문서 추가 — 다른 PC 가 산 보유 (KIS 15주)` · 손절 62,300 그대로 · 원격 `eodExit`(MAX_HOLDING_DAYS) 승계 경고 동반. ⚠️ A 장후 **상향** 경유는 아니다(원격 값 그대로 반영 — 상향 판정은 `rollover-lines` 소유라 동기화 경로는 같다). ⏳ 남은 것: `avgPrice` ↔ KIS `pchs_avg_pric` 1건 대조(미측정). 부수 발견 → 후보 `DB`(BT-2 경고가 티커만 비교).
- **`AU-2` 추가:** ⑤ 개발 리포(실측 불일치 상태) 첫 실행 → **아무것도 채택하지 않고** 차이 보고 + exit 2 · 사용자 답 뒤 `--adopt` 1회 → `agree`.
- **`AU-5`:** ⚠️ **실측 조건 재작성 (사용자 판정 2026-10-14)** — 장후 자동 패스 순서가 `settle-day` → `rollover-lines` → `core-monthly` → `sync-state --sync` 다(`gui/main/postmarket.ts` 단계 1~4). 같은 날 두 PC 가 다 돌면 B 는 A 스냅샷을 받기 **전에** 자기 `core-monthly` 로 스냅샷을 만든다 → 아래 ① 의 *"B 가 발동하지 않음"* 은 자동 경로에서 **구조적으로 관측 불가**다. **새 통과 조건: ③(같은 세대 스냅샷 수렴 · 소비 표식 동기화) + 코어 비중(다이얼) > 0 이면 ②(코어 승인 소비 동기화).** 아래 옛 조건 ①~④ 는 기록으로 남긴다(① 은 자동 경로 관측 불가로 통과 조건에서 빠진다 · **④ 강제 리밸런싱은 "발생 시 확인"** — 사용자가 요청해야만 생기는 조작이라 통과 조건에서 빠지고 동작은 `G-AU5` 값 표가 지킨다 · 사용자 판정 2026-10-14).
  (옛 조건) ① A 에서 월초 장후 `core-monthly` → 장후 동기화(push) → B 동기화 → B `latest.json` 이 A 세대와 동일 · 그 뒤 B 장후 `core-monthly` 가 **발동하지 않음**(같은 달 스냅샷 보유) ② A 09:03 코어 승인(소비 찍힘) → A 장후 동기화 → B 동기화 → B 의 `consumedOnDate` = A 의 날짜 · B 다음 날 계획에 코어 0건 ③ B 가 미동기화 상태로 자기 스냅샷을 만든 뒤(세대가 더 큼) A 와 동기화 → **B 세대 채택 + 소비는 A 날짜** ④ A 에서 강제 리밸런싱 세대 생성 → 동기화 → B 의 옛 소비가 **지워짐**(생성일 이전).
- **`AU-4`:** 거래일 1회 — 08:30 1단계 로그에 동기화 줄이 `market-indicators` 앞 · 1단계 완주 시각이 기존 대비 +90초 이내 · 09:03 2단계·09:05 자동 START 정상 · 장후 패스 4번째 스텝 기록.
  - ✅ **통과 (2026-10-12 · mini_pc)** — 아침 절반: 동기화 줄이 `market-indicators` 앞 · 동기화 실패(Supabase 타임아웃)에도 1단계 계속 · 08:00:06→08:00:30 code 0 · 08:55 자동 START·09:03 2단계 정상. 장후 절반: 자동 패스(trigger `auto`) settle-day 15:50:13→15:52:20 · rollover-lines 15:52:21 · core-monthly 15:52:21 · **`sync-state --sync` 15:52:21.675→15:52:22.699 code 0**(`SYNC_DONE — 원격→로컬 0 · 로컬→원격 0 · 기준 갱신` · `sync-last.json` `unchanged` · conflicts 0) · `postmarket-run.json` 4스텝 ok. 무보유·무주문일.

---

## §10. 배정

| 작업 | 담당 에이전트 |
|------|---------------|
| `AU-1`·`AU-2`·`AU-3`·`AU-5` 엔진·미러·마이그레이션·스크립트·게이트 | `trading-engineer` |
| `AU-2` 배포 첫날 첫 대면 채택 방향 질문(R2-9 보고를 사용자에게 전달) | 오케스트레이터(메인 세션) — ⛔ 에이전트가 방향을 정하지 않는다 |
| `AU-4` 의 `premarket.mjs` 스텝 | `trading-engineer` |
| `AU-4` 의 `postmarket.ts` spawn · 충돌 배지·adopt 버튼 · `sync-last.json` 표시 | `dashboard-designer` |
| 단계별 구현 리뷰(차단 항목 = 커밋 게이트 · 특히 `stoploss:` `atomic:` `race:` `secret:` `guess:`) | `code-reviewer` |
| 단계별 커밋 · `AU-1` diff 파일 목록 확인(§7) · 사용자 요청 시에만 | `git-release-manager` |

---

## §11. 종결 조건

1. `AU-1`~`AU-5` 구현·리뷰 통과·커밋 · §9 실물 확인 전부 통과.
2. **CLAUDE.md 개정(종결 시점 작업 · ⛔ 지금 고치지 마라):** 재설계 요지의 *"단방향 push"* 를 *"데몬 push + 장전·장후 양방향 동기화(`AU` · 2026-09-25 사용자 판정)"* 로 · §5 의 service_role 키 등급 문장 추가 · `AU` ⛔ 조항(손절 max · KIS 중재 · 기준 부재 = 충돌 · `pushSettings` 단일 · 시계 금지) 헤더 등재. `SystemDesign.md` 의 미러 방향 서술도 함께(겹치면 SystemDesign 이 이긴다).
3. 백로그 `## 후보 AU` 절 제거 · `docs/STATUS.md` 이력 · 스펙 아카이브.

---

## §12. 열린 질문 — 1회차 5건은 전부 답을 받았다 (2026-09-25 사용자)

| # | 질문 요지 | 사용자 답 | 반영 |
|---|---|---|---|
| Q1 | KIS 잔고 조회 +2~4건/일(제0원칙) | **승인** | 헤더 · `AU-3` 선행 조건 해소 |
| Q2 | 개발 리포·설치본이 같은 Supabase 인가 | **같다 · *"내가 테스트하고 내가 쓸 거라서 문제는 없다"*** | §5 수용 기록(분리 권고는 철회하지 않음) · R2-9 첫 대면 절차 |
| Q3 | 두 PC 데몬 동시 가동 | ***"한쪽에서만 쓸 것이다. 하지만 중복 실행은 방지하는 게 좋겠다."*** | 후보 **`BB`** 등록(백로그 · 별개 커밋) · §8 |
| Q4 | 코어 소비 표식 | ***"코어 편성도 동기화할 수는 없나?"*** | **`AU-5` 신설**(§3.5 · 가능 · 소비됨이 이긴다) |
| Q5 | 장중 PC 교체 운용 | **아니다 · 지금은 테스트기라서** | §8 비범위 확정 |

**남은 확인 사항 (사용자 질문 아님 · 착수 시 실측):**
- `AU-2` 배포 첫날: 개발 리포·설치본 각각의 첫 대면 **채택 방향**(R2-9 · 그날 차이 보고를 보고 사용자가 답한다).
- **`AU-3` 착수 시:** 08:30 장전에 KIS 잔고 조회가 정상 응답하는가(데몬은 09:05 에 처음 부른다) · `lastPrice` 가 그 시각에 전일 종가인지.

---

> 투자 자문 아님 — 모의투자 도구의 상태 동기화 스펙이다.

## 실측 기록 — 실측 대장에서 이관 (2026-10-27)

> 대장 행에 쌓였던 관측 기록 원문이다. **남은 조건은 대장 행이 갖는다** — 여기는 기록이다.

> | 월초 코어 편성 장후(다음: 11월) | `AU-5` | 두 PC — **③ 같은 세대 스냅샷 수렴 · 소비 표식 동기화** + 코어 비중(다이얼) > 0 이면 **② 코어 승인 소비 동기화** · 강제 리밸런싱(옛 ④)은 **발생 시 확인**(사용자 판정 2026-10-14). (사용자 판정 2026-10-14: 장후 순서가 `settle-day`→`rollover-lines`→`core-monthly`→`sync-state` 라 같은 날 두 PC 가 다 돌면 B 는 A 스냅샷을 받기 전에 자기 스냅샷을 만든다 → 옛 조건 *"B 가 다시 발동하지 않음(①)"* 은 자동 경로에서 구조적으로 관측 불가 · 삭제) | [`AU`](WORK-2026-09-25-au-bidirectional-sync.md) §9 |
