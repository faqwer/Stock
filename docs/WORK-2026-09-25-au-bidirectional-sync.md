# 스펙: 후보 `AU` — Supabase ↔ 로컬 **양방향 동기화** (장전 시작 시 · 장후 정산 후)

- **상태:** 🟡 **스펙 확정 대기**(1회차 · 2026-09-25) — 구현 0줄. ⛔ 승인만 받고 `docs/archive/` 로 옮기지 마라(2026-08-31 실패 사례).
- **출처:** 백로그 `## 후보 AU`(2026-09-23 사용자 요청 · `docs/WORK-NEXT-backlog.md:2527`) · 동기: *"GUI 를 다른 PC 에서 실행 시 잘못된 데이터를 가지고 있을 수 있다."*
- **사용자 판정 (2026-09-25 · 재추론 금지):**
  1. **전체 양방향** — `positions` 포함. 장전 브리핑 시작 시·장후 정산 후 로컬 `state/` ↔ Supabase 를 대조해 맞춘다.
     **CLAUDE.md 재설계 요지(2026-08-10 · "데몬이 상태를 Supabase로 단방향 push")를 사용자가 뒤집었다.** 백로그의
     *"⛔ 첫 판부터 양방향으로 만들지 마라 · 경고만 하는 읽기 전용 대조부터"* 권고는 **최종 형태로서는 기각**됐다 —
     이 스펙의 `AU-1`(판독 전용)은 그 권고의 부활이 아니라 **분할 출하의 첫 단계**다(§7).
  2. **일정: 9/27(일)까지 커밋 시도.** `AG` 관측이 9/28(월)부터(기준 코드 `a4ba279`). 크기 L → **단계 분할**(§7).
- **이 스펙의 입장:** 판정 1 을 거스르지 않는다. **"양방향이되 §4 불변식 안에서"** 다 — 자금 안전장치는 판정과 별개로 박는다.
- **분할 (§7):** `AU-1` 판독 전용 대조 CLI(**9/27 목표 · 아침 경로 무접촉**) → `AU-2` 설정·전략 양방향 → `AU-3` 포지션·국면 양방향(마이그레이션 0020 · KIS 대조) → `AU-4` GUI·브리핑 배선(**아침 경로 변경**). `AU-2`~`AU-4` 는 **`AG` 관측 종료 뒤**.
- **토큰 영향:** LLM **+0회/일**(전부 결정론 룰).
- **KIS 영향:** `AU-1`·`AU-2` **+0건/일** · `AU-3` 부터 **+2~4건/일**(동기화 1회당 잔고 조회 1회(연속조회 페이지 포함) × 장전·장후 · `paper` 만) → ⚠️ **제0원칙 "호출량 증가" 대상 — §12 Q1 승인 필요.**
- **비용 영향:** 새 인프라·의존성 0 · Supabase 호출은 동기화 1회당 GET 수 건 + 기존과 같은 upsert/PATCH(무료 티어 안) · 마이그레이션 1건(`AU-3` · 컬럼 2개 추가).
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
| 3 | drain 순서 = heartbeat → strategies → settings → positions(upsert 후 `remove(staleTickerFilter)`) → watchlist → regime → daily_risk → trades | `engine/mirror/index.mjs:430-490` |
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
| 미러에 없는 로컬 파일(`cache/factors/latest.json` 의 `consumedOnDate` · `mirror-cursor.json` · 마커류 · `state/candles/`) | **대상 밖**(사용자 지시) | — | — | — | §12 Q4 |

⛔ 표에 없는 대상을 "하는 김에" 넣지 마라 — 넣으려면 이 표를 먼저 개정한다.

---

## §3. 규칙

### §3.0 공통 (전 단계)

- **R0-1 실행 주체.** 동기화는 **엔진 스크립트 `scripts/sync-state.mjs` 하나**다. GUI main 은 **spawn 만** 한다(`AU-4`) — ⛔ GUI main 이 Supabase 에 쓰거나(`supabaseRead.ts` 의 읽기 전용 규약 유지) `state/` 를 직접 쓰지 않는다. 판정·병합은 **순수 함수 모듈 `engine/sync/decide.mjs`** 가 소유한다(I/O 0 · 시계 0).
- **R0-2 선행 가드 (순서가 규칙이다 · 하나라도 걸리면 아무것도 읽거나 쓰지 않고 종료).**
  1. `readConfig()` 가 null → stdout 에 `SYNC_UNCONFIGURED` 1줄 · **exit 0**(`AJ` 승계 · 미설정은 실패가 아니다). ⛔ 이 판정을 기동·브리핑 게이트로 승격하지 마라.
  2. 로컬 데몬 가동(`livePid('daemon.pid')`) · 재배치 가동(`runningRolloverPid()`) · 편성 가동(`runningBuildPlanPid()`) 중 하나라도 >0 → `SYNC_BUSY` · exit 0. 판독 소유자는 `engine/daemonPid.mjs` 하나(⛔ 사본 금지).
  3. 원격 `daemon_heartbeat` 가 `running = true` **이고** `last_seen_at` 이 **지금 − 10분 이후** → `SYNC_REMOTE_DAEMON_LIVE` · exit 0(다른 PC 데몬이 상태를 움직이는 중). 10분은 PC 간 시계 차 허용폭이다 — 틀려도 방향은 "동기화 안 함"(손실 0).
  4. `readConfig` 가 던짐(설정 오류) → 실패(exit 1) · 알림 1건. ⛔ 이 사유 문자열에 "미설정" 을 넣지 마라(`engine/mirror/index.mjs:153` 류의 삼킴 방지).
- **R0-3 원자성.** 한 실행은 **계획 → 검증 → 커밋** 3단이다. 대상 묶음은 셋이다 — **{settings+strategies}**(서로 참조하므로 한 묶음) · **{positions}** · **{regime}**. ① **실패**(원격 판독 오류·KIS 실패·CAS 불일치·로컬 판독 손상)는 **전 묶음 무변경**(로컬 파일 0개 · 원격 쓰기 0건 · exit 1). ② **충돌·`unsyncable`** 은 **그 묶음만 무변경**이고 나머지 묶음은 진행한다(묶음 간 참조 없음 · exit 2). ⛔ 한 묶음 **안에서** 일부 필드·일부 파일만 적용하는 경로는 없다. 커밋은 로컬 쓰기(임시파일 → rename · `engine/state.mjs::writeJSON`) 전부 → 원격 쓰기 순서다. 원격 쓰기 도중 실패는 원격이 부분 갱신될 수 있으나(기존 드레인과 같은 성질) **기준(`sync-base.json`)을 갱신하지 않으므로** 다음 실행이 같은 결론을 다시 낸다(멱등).
- **R0-4 CAS.** 로컬 파일을 rename 하기 직전에 **그 파일을 다시 읽어 계획 시점 해시와 같은지** 확인한다. 다르면(GUI 전략 탭 저장 등) 전 대상 무변경 · exit 1.
- **R0-5 알림.** 한 실행당 **텔레그램 최대 1건**. **변경 0건·충돌 0건·실패 0건이면 보내지 않는다**(거짓 경고가 진짜 경고를 죽인다). 첫 줄 = 무엇/왜(예: `🔄 상태 동기화 — 원격→로컬 2 · 로컬→원격 1 · 충돌 1`). 본문 = 대상별 **필드 단위 변경 전→후**. 손절선이 바뀐 줄은 맨 앞. 4096자 초과 시 **앞을 남기고** `…(N자 잘림)`(⛔ 분할 전송 · ⛔ `parse_mode`). 로그(stdout)는 알림과 같은 내용 + 무변경 대상까지 전부.
- **R0-6 종료 코드.** 0 = 완료(무변경·미설정·BUSY 포함 · 구분은 stdout 마커) · 2 = 충돌·`unsyncable` 이 1묶음 이상(그 묶음만 무변경) · 1 = 실패(전 묶음 무변경). ⛔ exit code 하나로 미설정을 가르지 마라(`G-TG10` 승계).
- **R0-7 파티션.** 동기화는 **`dry_run=false` 파티션과 `positionsPath(false)` 만** 읽고 쓴다. `--dry-run` 인자가 **없다**(⛔ 만들지 마라). 모든 원격 positions 질의에 `dry_run=eq.false` 를 명시한다.
- **R0-8 시크릿.** URL·키를 로그·예외·알림에 싣지 않는다(`rest.mjs::scrubKey` 재사용).
- **R0-9 기준 파일 `state/sync-base.json`.** 형식 `{ projectionVersion, settings: <hash>|null, strategies: { <key>: <hash> } }`. **동기화 성공 커밋 뒤에만** 쓴다. `projectionVersion` 이 코드 상수와 다르면 **기준 부재로 취급**한다(투영이 바뀌면 옛 해시는 무의미). 판독 실패(손상 JSON) = 기준 부재(⛔ 빈 객체로 접어 "전부 변경" 으로 읽지 마라 — 부재는 충돌로 간다).
- **R0-10 해시.** `canonicalHash(obj)` = 키를 재귀 정렬한 JSON 의 sha256(`node:crypto`). **배열 순서는 보존한다**(국면 전략 배열의 순서 = 우선순위 · ④ §5.2). 제외 필드: 파일 수준 `updatedAt`, 행 수준 `updated_at` **뿐**.

### §3.1 `AU-1` — 판독 전용 대조

- **R1-1** `node --env-file=.env scripts/sync-state.mjs`(인자 없음 = `--check`)는 R0-2 가드 뒤 원격 `settings`·`strategies`·`positions(dry_run=false)`·`regime(최신 1행)` 을 `select` 로 읽고, 로컬을 **미러 매핑 함수(`settingsRow`·`strategyRows`·`positionRows`·`regimeRow`)로 투영**해 같은 모양끼리 비교한 보고를 stdout 에 낸다. ⛔ 투영 사본 금지(`map.mjs` 를 import 한다).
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
- **R2-8 첫 대면 해소.** `sync-state.mjs --adopt remote|local` — `settings`·`strategies` 에 한해 이 실행에서 한쪽을 이기게 하고 기준을 쓴다. `--adopt` 도 R2-2·R2-4(S6)·R2-5·R2-6·R0-3 을 **그대로** 지난다. ⛔ `positions`·`regime` 에는 `--adopt` 가 없다(그 둘은 병합 규칙이 해소한다).

### §3.3 `AU-3` — 포지션·국면 양방향

- **R3-1 스키마 0020.** `positions.doc jsonb null`(로컬 포지션 객체 전체) · `regime.hysteresis_base text null`. ⛔ default·CHECK·NOT NULL 금지(0018 유지 선례 · 기존 행 검사로 스키마가 멈춘다). `positionRow` 는 `schemaVersion >= 20` 일 때만 `doc` 을 싣는다(`CAPITAL_SCHEMA_VERSION` 형 가드). `regimeRow` 도 같다. ⛔ `VITE_APP_MIN_SCHEMA_VERSION` 을 올리지 마라(표시 무관). ⛔ `replica identity full` 금지(positions Realtime 유출 조항).
- **R3-2 원격 포지션 판독.** `doc` 이 null 인 원격 행이 하나라도 있으면(구 빌드 데몬이 push) **포지션 그룹 = `unsyncable`**(무변경 · 알림). ⛔ 행 컬럼으로 문서를 재구성하지 마라(§1 #4 손실).
- **R3-3 동일성.** 포지션 동일성은 `(ticker, entryDate)` 다. 같은 티커라도 `entryDate` 가 다르면 **다른 포지션**(청산 후 재진입)이고 필드를 섞지 않는다.
- **R3-4 선택.** 동일성 하나에 로컬·원격 둘 다 있으면 **`holdingDays` 가 큰 쪽의 문서 전체**를 택한다. 같으면 **로컬**. ⛔ `updatedAt`·`updated_at`·`lastPriceAt` 으로 고르지 마라.
- **R3-5 손절선 max (운영규칙 2).** 택한 문서의 `stopLoss.price` 를 `max(로컬, 원격)` 으로 바꾼다. 한쪽이 null(무감시)이면 다른 쪽 값. **둘 다 null 이면 null**(⛔ 지어내지 마라 · F 조항). 값이 바뀌면(= 진 쪽이 더 높았다) 그 사실을 알림 맨 앞에 싣는다. ⛔ 다른 필드(`pct`·`takeProfit`·`trailingStop`·`eodExit`)는 섞지 않는다 — 문서 단위 선택(R3-4)이 소유한다.
- **R3-6 가격 가드.** R3-5 에서 **진 쪽 값으로 올라간** 손절선이 KIS 잔고의 `lastPrice` **이상**이면 포지션 그룹 전체 무변경 · 충돌(원격 값 하나가 즉시 시장가 청산을 일으키는 경로를 닫는다). 택한 문서 자신의 손절선은 재판정하지 않는다(재배치가 `STOP_BELOW_CLOSE` 로 정당하게 만든 상태 · `rollover-lines.mjs:312`).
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

- **R4-1 장전.** `scripts/premarket.mjs` 1단계의 **첫 스텝(`market-indicators` 앞)** 에 `sync-state.mjs` 를 spawn 한다. **결과와 무관하게 1단계는 계속된다**(⛔ `fail(` 로 잇지 마라 · ⛔ 차단 게이트로 승격 금지). 타임아웃 = `httpTimeoutMs()` 기반 합계 상한 90초 — 넘기면 kill 후 계속. 2단계(09:03)에는 넣지 않는다.
- **R4-2 장후.** `gui/main/postmarket.ts` 의 패스 끝(**`core-monthly` 뒤**)에 4번째 spawn 으로 붙인다. 드라이런 날에도 돈다(R0-7 로 실거래 파티션만 만진다). ⛔ `--force` 금지 · ⛔ 엔진 스크립트 3종 수정 금지 · 날짜 래치·마커 규약은 기존 패스를 그대로 따른다.
- **R4-3 수동.** GUI 에 **충돌 배지 + [원격으로 맞추기]·[이 PC 로 맞추기]** 버튼(각각 `--adopt remote|local` spawn) — **새 탭을 만들지 않는다**(기존 운영 화면의 한 줄). 배지 원천은 스크립트가 쓰는 `state/sync-last.json`(`{ date, result, conflicts[] }` · 판정 입력 아님 · GUI 관측 전용). "오늘 동기화 없음" 도 배지로 보인다(08:30 에 GUI 가 꺼져 있던 PC 에서 수동 START 하려는 사용자에게).
- **R4-4** ⛔ START(수동·자동) 경로에 동기화를 넣지 마라 — 09:05 자동 START 순서(`AG`)를 흔든다.

---

## §4. 불변식

1. **손절선은 동기화로 내려가지 않는다.** 어떤 경로(pull·adopt·병합)에서도 결과 `stopLoss.price` < 동기화 전 로컬 `stopLoss.price` 인 포지션이 0건. null → 값은 허용(무감시 해소), 값 → null 은 금지.
2. **동기화는 보유를 지어내지도 지우지도 않는다 — KIS 가 중재한다.** 추가는 KIS 보유 ∧ 원격 문서, 제거는 KIS 0 ∧ 원격 부재일 때만. 수량은 고치지 않는다.
3. **벽시계는 판정 입력이 아니다.** `engine/sync/decide.mjs` 에 `Date.now`·`new Date` 0건. 예외는 R0-2 ③ 원격 데몬 생존 판정 하나(방향: 안 함).
4. **부분 적용 없음.** 묶음(R0-3) 단위로 "전부 적용" 또는 "무변경" 둘 중 하나 · 실패는 전 묶음 무변경.
5. **조용한 덮어쓰기 없음.** 로컬 파일이 바뀐 실행은 반드시 텔레그램 1건(설정 시) + stdout 에 필드 단위 전→후.
6. **데몬과 겹치지 않는다.** 로컬 데몬·재배치·편성이 살아 있으면 0바이트도 읽거나 쓰지 않는다 · 포지션 쓰기는 재배치 락 안에서만.
7. **파티션 불침범.** `positions.dryrun.json`·`dry_run=true` 행을 읽지도 쓰지도 않는다.
8. **미설정 = 실패 아님.** 미설정은 기동·브리핑·장후 패스 어느 것도 막지 않는다.
9. **service_role 키는 엔진 프로세스·GUI main 밖으로 나가지 않는다**(렌더러·프론트 번들 0).
10. **무손실이 아닌 대상은 pull 하지 않는다**(§2 의 ✗ · 무손실화 단계 전 대상 · `doc`/`hysteresis_base` null).
11. **`settings` 원격 쓰기는 `pushSettings`(PATCH) 하나**(`Z-8` 조항).

---

## §5. 신뢰 경계 — 무엇이 바뀌는가

- **지금:** 원격 → 로컬 방향이 **닫혀 있다**. service_role 키 유출의 피해 = 웹 표시 위조 + 읽기.
- **`AU` 이후:** 키 보유자(다른 PC·개발 리포 데몬·유출자)와 Supabase 대시보드 소유자가 **로컬 매매 입력**(전략 선택·전략 수치·국면·포지션 메타)에 닿는다. 웹(authenticated)은 여전히 못 쓴다(§1 #10 · 0005 정책만).
- **이 스펙이 남겨 두는 방어:** 손절선 하향 불가(§4-1) · 보유 날조·삭제 불가(§4-2) · 즉시 청산 유도 불가(R3-6) · 원격 발 전략 수치는 **마지막 게이트(`apply-plan`·`AC` 20% 상한)** 를 그대로 지난다 · 모든 변경은 알림으로 드러난다(§4-5).
- **남는 위험(수용 · 사용자 판정 1 의 대가):** 원격이 **정상 범위 안에서** 전략 선택·수치·`exposure_pct` 를 바꾸면 로컬이 따른다. → ⚠️ **`SUPABASE_SERVICE_ROLE_KEY` 의 등급이 "표시 키" 에서 "매매 입력 키" 로 올라간다.** CLAUDE.md 종결 개정 시 이 문장을 남긴다.
- ⚠️ **개발 리포와 설치본이 같은 Supabase 를 쓰면** 개발 중 편집·테스트 포지션 push 가 설치본으로 흘러든다(§12 Q2).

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

ⓐ **손절 max 값 표**(원격 낮음 → 로컬 유지 · 원격 높음 → 원격 값 · null/값 → 값 · 값/null → 값 · null/null → null) · ⓑ **R3-7 표 7행 전부** + 수량 불일치 → 무변경 + 동일 티커 복수 `entryDate` → 무변경 · ⓒ R3-6 가격 가드(진 쪽 값 ≥ `lastPrice` → 무변경 · 택한 문서 자신의 값 ≥ `lastPrice` → 통과) · ⓓ `holdingDays` 동률 → 로컬 · ⓔ `pendingOrder` 한쪽 → 무변경 · ⓕ `doc` null 원격 행 → 포지션 그룹 `unsyncable` · ⓖ KIS 실패 스텁 → 전 대상 무변경(설정 그룹까지 · R0-3) · ⓗ `acquireRolloverLock(` 위치 < 포지션 `writeJSON` 위치 · 새 `.pid` 리터럴 0 · ⓘ `positionRow` 의 `doc` 은 `schemaVersion >= 20` 에서만(19 → 키 부재) · ⓙ `doc` 왕복 deep-equal(§1 #4 손실 필드 전부 포함 픽스처) · ⓚ 0020 에 `default`·`not null`·`check`·`replica identity` **0건** · ⓛ **불변식 1 성질 검사** — 무작위 로컬/원격 쌍 200개(고정 시드)에서 결과 손절 < 로컬 손절 **0건**.

### `G-AU4` (`AU-4`)

ⓐ `premarket.mjs` 1단계에서 `sync-state` spawn 위치 < `'market-indicators.mjs'` 위치 · 그 spawn 결과가 `fail(` 로 이어지지 않는다 · 2단계 구간에 `sync-state` **0건** · ⓑ `postmarket.ts` 에서 `sync-state` 위치 > `core-monthly.mjs` 위치 · `--force` 0건 · ⓒ `gui/renderer` 전역 `SERVICE_ROLE` 0건(기존 게이트 확인) · ⓓ `daemonControl.ts` START 경로에 `sync-state` 0건 · ⓔ `gui/main` 에 Supabase **쓰기** 메서드(`POST`·`PATCH`·`DELETE` 를 `supabase` URL 로) 0건.

- 기존 게이트 전건 그대로 초록(특히 `G-Z9`·`G-D41b`·`G-D45h`·`G-D65`·`G-F7`·`G-TG*`·`G-AR*`·`G-AS1`).

---

## §7. 🚨 분할·착수·커밋 시점

> **`AG` 관측은 2026-09-28(월)부터이고 기준 코드는 `a4ba279` 다.** ⛔ 관측일 사이에 아침 경로(`premarket.mjs`·`gui/main` 타이머·데몬 부팅·미러 드레인)를 바꾸는 커밋을 반쯤 넣는 것이 가장 나쁘다(`AP`·`AV`·`AR`·`AS` 선례).

| 단계 | 범위 | 크기 | 아침 경로 | 커밋 시점 |
|---|---|---|---|---|
| **`AU-1`** | 새 파일 `engine/sync/decide.mjs`(순수 · `canonicalHash`·`decide3`·투영 비교) + `scripts/sync-state.mjs`(`--check` 만) + `G-AU1` + `docs/COMMANDS.md` 1줄 | S | **무접촉** — `premarket.mjs`·`gui/`·`engine/daemon.mjs`·`engine/mirror/*` **수정 0**(`map.mjs`·`rest.mjs` 는 import 만) | **9/27(일)까지.** 못 하면 `AU-2` 와 함께 관측 뒤 |
| **`AU-2`** | §3.2 전부 · `map.mjs::settingsRow` exposure · `index.mjs` `pushSettings` export + R2-7 부팅 게이트 · `sync-base.json` · `--adopt` · 텔레그램 · `G-AU2` | M | **데몬 부팅·드레인 변경** | `AG` 관측 종료 뒤 |
| **`AU-3`** | §3.3 전부 · 마이그레이션 0020 · `positionRow`/`regimeRow` · KIS 잔고 중재 · 재배치 락 · `G-AU3` | L | **데몬 드레인 변경** | `AU-2` 커밋·실물 확인 뒤 · **Q1(KIS 호출 증가) 승인 선행** |
| **`AU-4`** | §3.4 전부 · `G-AU4` | M | **변경(08:30 1단계 첫 스텝)** | `AU-3` 뒤 · 관측 중이 아닐 때 |

- `AU-1` 은 **런타임 경로 파일이 0개**라 `AG` 스펙 §8-3 `:883` 의 기준 코드 문장을 고칠 필요가 없다(`git-release-manager` 가 diff 파일 목록으로 확인 — `premarket.mjs`·`gui/`·`engine/daemon.mjs`·`engine/mirror/` 가 하나라도 있으면 **커밋 중단**).
- `AU-1` 만으로 얻는 것: 두 PC 에서 CLI 를 돌려 **어긋남(특히 티커별 손절선)을 눈으로 확인**할 수 있다. 쓰기는 0 이다 — 판정 1 의 최종 형태는 `AU-3`·`AU-4` 에서 완성된다.
- **`AU-2` 배포 첫날 절차(이 PC):** 데몬 기동 **전에** `sync-state.mjs` 1회 → `agree` 면 기준 생성 · `conflict`(첫 대면)면 `--adopt local` 1회. 안 하면 R2-7 이 그날 settings·strategies push 를 건너뛴다(웹 운용 원칙 카드만 옛 값 · 매매 무관).

---

## §8. 비범위 (⛔)

- ⛔ 두 PC 데몬 **동시 가동** 차단(계좌 잠금 원격화) — §1 #12 · 별도 후보(§12 Q3).
- ⛔ 장중 동기화 · 데몬 안의 pull.
- ⛔ `trades.jsonl`·`plan`·`watchlist`·`daily_risk`·`candles`·팩터 캐시 동기화(§2).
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
- **`AU-3`:** ① A 에 보유 1종목 · 장후 `rollover-lines` 로 손절 상향 → 장후 `sync-state`(push) → B(포지션 파일 없음) `sync-state` → 문서 추가 · 손절선 = A 의 상향값 ② B 에 **더 높은** 손절을 손편집 → B 동기화 후에도 B 값 유지 · A 동기화 시 A 가 그 값으로 **올라감** + 알림 맨 앞 ③ 원격 `doc.stopLoss.price` 를 대시보드 SQL 로 현재가 위로 → R3-6 무변경 · 충돌 ④ KIS 토큰 무효화 → 전 대상 무변경 ⑤ A 에서 전량 청산된 종목 → B 동기화 시 제거(원격 부재 ∧ 잔고 0).
- **`AU-4`:** 거래일 1회 — 08:30 1단계 로그에 동기화 줄이 `market-indicators` 앞 · 1단계 완주 시각이 기존 대비 +90초 이내 · 09:03 2단계·09:05 자동 START 정상 · 장후 패스 4번째 스텝 기록.

---

## §10. 배정

| 작업 | 담당 에이전트 |
|------|---------------|
| `AU-1`·`AU-2`·`AU-3` 엔진·미러·마이그레이션·스크립트·게이트 | `trading-engineer` |
| `AU-4` 의 `premarket.mjs` 스텝 | `trading-engineer` |
| `AU-4` 의 `postmarket.ts` spawn · 충돌 배지·adopt 버튼 · `sync-last.json` 표시 | `dashboard-designer` |
| 단계별 구현 리뷰(차단 항목 = 커밋 게이트 · 특히 `stoploss:` `atomic:` `race:` `secret:` `guess:`) | `code-reviewer` |
| 단계별 커밋 · `AU-1` diff 파일 목록 확인(§7) · 사용자 요청 시에만 | `git-release-manager` |

---

## §11. 종결 조건

1. `AU-1`~`AU-4` 구현·리뷰 통과·커밋 · §9 실물 확인 전부 통과.
2. **CLAUDE.md 개정(종결 시점 작업 · ⛔ 지금 고치지 마라):** 재설계 요지의 *"단방향 push"* 를 *"데몬 push + 장전·장후 양방향 동기화(`AU` · 2026-09-25 사용자 판정)"* 로 · §5 의 service_role 키 등급 문장 추가 · `AU` ⛔ 조항(손절 max · KIS 중재 · 기준 부재 = 충돌 · `pushSettings` 단일 · 시계 금지) 헤더 등재. `SystemDesign.md` 의 미러 방향 서술도 함께(겹치면 SystemDesign 이 이긴다).
3. 백로그 `## 후보 AU` 절 제거 · `docs/STATUS.md` 이력 · 스펙 아카이브.

---

## §12. 열린 질문 (사용자에게)

- **Q1 (제0원칙 · `AU-3` 선행):** KIS 잔고 조회 **+2~4건/일**(장전·장후 동기화 × 연속조회 페이지 · `paper` 만)을 승인하는가? 거부하면 포지션 존재·수량 중재가 불가능해 **`positions` pull 을 켤 수 없다**(§4-2 를 지킬 원천이 없다) — `AU-3` 은 regime·push 방향만으로 줄어든다.
- **Q2 (신뢰 경계):** 개발 리포와 설치본이 **같은 Supabase 프로젝트**를 쓰는가? 그렇다면 개발 중 전략 편집·테스트 포지션이 설치본으로 흘러든다. 선택지: (가) 개발용 Supabase 를 따로 둔다(권장 · 코드 0) (나) 개발 리포에서 동기화를 끄는 방법을 스펙에 추가.
- **Q3 (범위 밖 위험 확인):** 두 PC 의 데몬이 **같은 날 동시에** 뜨는 것은 이 스펙이 막지 않는다(계좌 잠금이 PC 로컬 · §1 #12 · 이중 주문 가능). 별도 후보로 등록할까? `AU` 는 동기화 시점에 원격 데몬 생존만 본다(R0-2 ③).
- **Q4:** 미러에 없는 로컬 상태 중 **`cache/factors/latest.json` 의 `consumedOnDate`**(월간 코어 소비 표식)는 대상 밖이다 — 두 PC 가 각자 장후 `core-monthly` 를 돌리면 같은 달 코어 편성이 두 번 시도될 수 있다. 수용하는가, 별도 후보로 둘까?
- **Q5:** 장중에 PC 를 바꾸는 운용(오전 A · 오후 B)을 하는가? 한다면 `trades.jsonl` 이 동기화 대상 밖이라 **B 의 일일손실 한도가 오전 손실을 모른다**(한도가 사실상 완화된다). 안 하면 무관하다.
- **확인 필요 (실측 · `AU-3` 착수 시):** 08:30 장전에 KIS 잔고 조회가 정상 응답하는가(데몬은 09:05 에 처음 부른다) · `lastPrice` 가 그 시각에 전일 종가인지.

---

> 투자 자문 아님 — 모의투자 도구의 상태 동기화 스펙이다.
