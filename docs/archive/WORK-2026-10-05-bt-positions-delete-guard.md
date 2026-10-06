# 스펙: 후보 BT — 포지션을 모르는 PC 의 데몬이 원격 실거래 포지션 행을 지우지 않게 한다

> 상태: ✅ **종결 (2026-10-06 · 아카이브)** — BT-1 커밋 `59bc3ac`(리뷰 차단 0) · ✅ §9-4 실거래 실물 통과 (2026-10-05 22:33 KST)** — desktop(59bc3ac · `positions.json` 없음)에서 실거래 데몬 기동 → 원격 `positions` 028050 행 생존(qty 166 · 손절 46650 · `updated_at` 22:04 = 회사 PC 복구 동기화 시각) · 미추적 실보유 텔레그램에 다른 PC 안내 2줄 표시(사용자 화면 확인) · 이어 desktop `sync-state --sync` → `positions.json` 에 028050 문서 채택(손절 46650) → 재START 시 `잔고 대조 정상 — 불일치 0건`(사용자 확인 22:4x) · ✅ §9-3 드라이런 실물 통과 (2026-10-06 15:54 KST · 빈 `STOCK_ROOT` · `--dry-run --once` exit 0 · 실거래 행 2건(003160·028050) `updated_at` 불변 · 드라이런 파티션 전후 0건) · ⚠️ 부작용: 하트비트 행이 `dry_run=true`·이 PC `host_id` 로 남음(다음 실거래 데몬 claim 이 덮는다 · 그 전 v8 무경보) → — `G-BT1` ⓐ~ⓘ: `test-gate` +3(ⓕⓖⓗ · 전체 765 통과) · `test-supabase-mirror` +14(ⓐ~ⓔ · 전체 470 통과 · ⓘ 기존 단언 초록) · 역주입 ⓐ~ⓗ 8건 전부 exit≠0 · 스펙 확정 — 사용자 판정 Q1~Q5 전부 권고대로(2026-10-05) · 작성 2026-10-05 `trading-planner` · 착수 지시 2026-10-05 사용자
> 근거: [백로그 `## 후보 BT`](../WORK-NEXT-backlog.md) (관측·원인 원문) · [AU 스펙](../WORK-2026-09-25-au-bidirectional-sync.md) R2-7·R3-6·R3-7·R3-10
> 분류: 🚨 자금 축(손절 감시 원천 소실) · 🚨 live 선결 · 리스크 경로(미러 삭제가 손절선 원천을 지운다) → **`code-reviewer` 필수**

---

## 목적

데몬 미러가 **이 세션이 로컬에 가진 적 없는 티커의 원격 실거래 포지션 행**을 지우지 못하게 해서, 다른 PC 가 `sync-state` 로 받아 갈 손절선 원천이 사라지는 경로를 닫는다.

---

## §1 사실 (코드 확인 2026-10-05)

| # | 사실 | 위치 |
|---|---|---|
| 1 | 데몬 부팅이 로컬 파일을 그대로(없으면 `{positions:[]}`) `markPositions` 한다 — 잔고 대조(`reconcileWithBroker`)가 **이미 미추적 실보유를 찍은 뒤**다 | `engine/daemon.mjs:2074` · `:2116` · `:2137` |
| 2 | `markPositions` 는 슬롯에 `{ rows, tickers }` 를 넣는다 · 슬롯은 코얼레싱(마지막 값만 남는다) | `engine/mirror/index.mjs:263-270` |
| 3 | drain 이 positions 를 upsert 한 뒤 `remove(cfg,'positions', staleTickerFilter(tickers, dryRun))` — keep 이 비면 필터가 `dry_run=eq.false` 하나 = **실거래 파티션 전 행 DELETE**. keep 이 비지 않아도 `ticker=not.in.(keep)` 이라 **이 PC 가 모르는 원격 행은 전부** 지운다 | `engine/mirror/index.mjs:539-545` · `engine/mirror/map.mjs:607-611` |
| 4 | 같은 drain 은 부팅만이 아니라 **포지션이 바뀔 때마다**(`savePositions` → `markPositions`) 돈다 | `engine/daemon.mjs:190-194` |
| 5 | settings·strategies 에는 R2-7 부팅 push 게이트가 있다(원격 판독 + `decide3` · 실패/충돌이면 그 세션 push 생략). positions 에는 없다 | `engine/mirror/index.mjs:140-143` · `:191-221` |
| 6 | `sync-state` 의 positions push 도 `staleTickerFilter` 로 지우지만, **결과 집합이 KIS 잔고로 중재된 뒤**다(R3-7: 원격만·KIS 보유 → 추가 · 원격만·KIS 0 → 미추가 = 원격에서 삭제). 즉 동기화의 삭제는 **KIS 증거가 있는 삭제**다 | `scripts/sync-state.mjs:738-744` · `engine/sync/decide.mjs:660-702` |
| 7 | 잔고 대조 알림의 안내문은 *"장전 계획을 다시 만들거나 HTS 에서 직접 확인하세요"* 뿐 — 다른 PC 의 포지션일 가능성을 말하지 않는다 | `engine/notify/templates.mjs:137-159` |
| 8 | GUI 에는 이미 동기화 배지(`오늘 동기화 없음` 포함)가 있다 | `gui/renderer/src/components/DaemonControl.tsx:167` |

**2026-10-01~02 사건의 경로(확정):** desktop 데몬(로컬 0건) 부팅 → 사실 3 의 빈 keep → 원격 028050 행 삭제 → 10-02 08:30 desktop `sync-state` 가 *"로컬 없음·원격 없음·KIS 있음"* = UNTRACKED 행(편입 금지)에 떨어짐 → 종일 무감시. **원격 행이 살아 있었다면 같은 08:30 동기화가 R3-7 2행(*"원격 문서를 추가"*)으로 손절선 46650 을 복원했을 것이다** — 즉 동기화 설계는 옳았고, 미러 삭제가 그 입력을 지웠다.

---

## §2 설계 비교 — 정당한 삭제 vs 부당한 삭제를 무엇으로 가르나

정당한 삭제 = **이 PC 가 보유했다가 청산·매도한 종목**(웹이 60초 폴링으로 청산을 봐야 한다).
부당한 삭제 = **이 PC 가 모르는 원격 행**(다른 PC 의 포지션 · 다른 PC 가 받아 갈 손절선 원천).

| 안 | 규칙 | 2026-10-01 사건 | 장중 drain 경로(사실 4) | 실패 시 남는 것 | Supabase 호출 | 판정 |
|---|---|---|---|---|---|---|
| **A. 세션 인지 집합** | 이 데몬 세션에서 `markPositions` 로 한 번이라도 로컬에 있었던 티커 중 **지금 로컬에 없는 것만** 지운다(`ticker=in.(…)`) | 막힌다(인지 집합 0 → DELETE 0) | 막힌다(원격 전용 행은 인지 집합 밖) | **유령 행**(이 PC 가 지난 세션에 판 종목의 삭제가 종료 drain 실패로 못 나간 경우) → 웹 표시만 틀림 → **다음 `sync-state`(08:30·장후)가 KIS 0 증거로 지운다**(사실 6) | DELETE 감소(변화 없는 drain 은 DELETE 0) | ✅ **권고** |
| B. 부팅 첫 drain 만 삭제 생략 | 첫 drain upsert 만 | 막힌다 | **안 막힌다** — 로컬 0건 PC 가 장중 아무 변경을 내면 같은 전삭제 | 원천 소실(자금 축) | 동일 | ✗ 부분 해법 |
| C. 동기화 기준 유무 | `sync-base.json` 에 positions 기준이 있을 때만 삭제 | 막힌다 | 기준이 생긴 뒤 다른 PC 가 산 종목은 **여전히 지운다** | 원천 소실 | 동일 | ✗ + `sync-base` 스키마 변경 필요(오늘 기준은 settings·strategies 만 · ARCH §4.8) |
| D. KIS 잔고 보유 티커는 지우지 않는다 | `heldQtyByTicker` 에 있는 티커 제외 | 막힌다(잔고 조회 성공 시) | 막힌다 | ① 잔고 조회 실패(`null`) 시 판정 불가 → 안전 방향이면 삭제 전면 정지 ② 이 PC 가 `ORDER_TIMEOUT` 등으로 로컬에서 지운 **pending 문서**가 원격에 남아 R3-8(미체결 → 포지션 묶음 무변경)로 **동기화 묶음을 매일 멈춘다** | 동일 | ✗ 단독 부적합 · A 와 겹쳐 얻는 것이 ② 의 역효과뿐 |
| E. R2-7 류 부팅 게이트(원격 판독 → 원격 전용 실거래 행이 있으면 그 세션 삭제 전면 생략) | 부팅 GET 1회 | 막힌다 | 막힌다 | 그 세션의 **정당한 청산 삭제도 전부 생략** → 유령 행이 하루 종일(동기화까지) | +1 GET/부팅 | ✗ A 가 같은 보호를 GET 없이, 정당 삭제는 살린 채 준다 |

**결론: A.** 자금 축에서 나쁜 쪽(원천 소실)을 A 는 구조적으로 0 으로 만들고, 남는 실패는 표시 축(유령 행)이며 그것을 지울 **KIS 증거 보유 주체(`sync-state`)가 이미 매일 돈다.** 부팅·장중 두 경로를 하나의 규칙으로 닫는다.

**왜 A 가 "로컬이 진실" 전제를 올바르게 좁히는가:** 미러 데몬이 확실히 아는 사실은 *"내가 가졌다가 이제 안 가졌다"* 뿐이다. *"원격에 있는데 내가 모른다"* 는 다른 PC 의 사실이고, 그것을 판정할 권한은 KIS 잔고를 보는 동기화에만 있다(AU 불변식 2 *"보유를 지어내지도 지우지도 않는다 — KIS 가 중재한다"* 를 미러에도 적용).

---

## §3 변경 대상

- `engine/mirror/map.mjs` — 새 순수 함수 `ownedTickerDeleteFilter(tickers)` 1개
- `engine/mirror/index.mjs` — `state` 에 세션 인지 집합 · `markPositions` 기록 · `drainOnce` positions 분기
- `engine/notify/templates.mjs::reconcileMessage` — 미추적 실보유 안내 1줄
- `engine/daemon.mjs::reconcileWithBroker` — `reconcileMessage` 호출부에 인자 1개
- `scripts/test-gate.mjs` · `scripts/test-supabase-mirror.mjs` — `G-BT1`
- 문서: `docs/ARCHITECTURE.md` §4.3 머리 인용 블록에 한 줄 · AU 스펙 §1 표 #3 각주 한 줄(아래 R7)
- **상태 파일·DB 스키마: 변경 없음 → 마이그레이션 불필요**(0024 를 쓰지 않는다) · `sync-base.json` 무변경

---

## §4 규칙 (BT-1 · 결정론)

**R1 세션 인지 집합.** `engine/mirror/index.mjs` 의 `state` 에 `positionTickersSeen: Set<string>` 을 둔다. `initMirror` 진입 시 **새 Set 으로 초기화**한다(세션 = 데몬 프로세스 1회).

**R2 기록 시점 = `markPositions` 호출 시.** `positionRows` 결과의 티커를 전부 `positionTickersSeen` 에 더한다(drain 시점이 아니다 — 코얼레싱으로 사라진 중간 payload 의 티커도 기록되어야 *"이 세션이 가졌던 것"* 의 상위집합이 된다. 원격에 올라간 적 없는 티커를 지우는 DELETE 는 0행이라 무해). 집합에서 **빼지 않는다**(단조 · 재매수 시 다시 더할 필요 없음 · 크기는 그날 거래 종목 수).
- `guard` 안에서 한다 — `state.enabled === false` 면 기록도 없다(미러 비활성 세션은 삭제도 없다).

**R3 삭제 대상 계산 (실거래 파티션 · `state.dryRun === false`).** drain 의 positions 분기에서:
1. `upsert(cfg, 'positions', rows, 'ticker,dry_run')` — **기존 그대로 먼저**(⛔ 지우기 먼저 금지).
2. `stale = [...positionTickersSeen].filter(t => !keep.has(t))` (`keep` = 그 슬롯의 `tickers`).
3. `stale.length === 0` → **DELETE 를 보내지 않는다.**
4. 아니면 `remove(cfg, 'positions', ownedTickerDeleteFilter(stale))`.
5. 1·4 가 모두 성공한 뒤에만 `state.slots.positions = null`(기존 규약 · 실패 시 슬롯 유지 → 다음 drain 이 같은 계산을 다시 한다 · 인지 집합은 그대로라 결과도 같다 = 멱등).

**R4 `ownedTickerDeleteFilter(tickers)` (map.mjs · 순수).**
- 반환 = `dry_run=eq.false&ticker=in.(<"t1","t2",…>)` — 따옴표·`encodeURIComponent` 는 `staleTickerFilter` 와 같은 방식.
- 빈 입력(정제 후 0개 · `null`·`undefined` 포함) → **`null` 을 반환**한다. 호출부는 `null` 이면 `remove` 를 부르지 않는다.
- ⛔ **이 함수는 어떤 입력에서도 `ticker=` 조건 없는 필터를 내지 않는다.** ⛔ `not.in` 을 쓰지 않는다(그것이 *"모르는 것 전부"* 를 뜻하는 연산자다). ⛔ 파티션 인자를 받지 않는다 — 실거래 전용이다(드라이런은 R5).

**R5 드라이런 파티션은 기존 동작 유지.** `state.dryRun === true` 면 지금처럼 `remove(staleTickerFilter(tickers, true))`.
- 근거: 드라이런 파티션은 동기화 대상 밖(AU R0-7)이라 유령 행을 지울 주체가 없다 — A 를 적용하면 지난 세션의 유령이 **영구히** 남는다. 대가(다른 PC 의 드라이런 행 삭제)는 가상 포지션 표시뿐이다(손절 원천 아님 · 각 PC 의 `positions.dryrun.json` 이 원천). → **사용자 판정 Q2**.

**R6 잔고 대조 알림 안내 (미추적 실보유).** `reconcileMessage(r, { mode, mirrorConfigured })` — `r.untracked.length > 0 && mirrorConfigured === true` 일 때만 안내 블록을 **미추적 블록 바로 뒤**(첫 섹션 다음)에 싣는다. 문구(정본):
  ```
  다른 PC 가 보유·관리하던 포지션일 수 있습니다.
  → 그 PC 에서 상태 동기화를 한 번 돌리고(원격에 손절선 문서를 올림), 이 PC 는 데몬 STOP 뒤 상태 동기화 → 재START 하세요.
  ```
  - `mirrorConfigured` 의 원천: `reconcileWithBroker` 는 `initMirror` **보다 앞**이라(`daemon.mjs:2116` vs `:2122`) 미러 상태를 쓸 수 없다 → 미러 설정 판독의 소유자(`engine/mirror/rest.mjs::readConfig` · `hostGuard.mjs`·`commands.mjs` 가 이미 같은 방식으로 쓴다)를 `try { !!readConfig() } catch { false }` 로 부른다. 네트워크 0 · ⛔ env 이름 사본 금지.
  - ⛔ 이 블록 때문에 **미추적 섹션이 첫 블록에서 밀리지 않게 한다**(1000자 절단 규약 — 위험한 것이 맨 앞 · `templates.mjs:133-135`).
  - ⛔ `parse_mode` · URL · 경로 문자열 금지(`G-TG4`·`G-TG5`). ⛔ "미설정" 낱말 금지.
  - ⛔ 안내만 한다 — **편입·채택·원격 판독 없음**(R8).

**R7 문서.**
- `docs/ARCHITECTURE.md` §4.3 머리 인용 블록에 1줄: *"미러는 실거래 파티션에서 **이 세션이 가졌던 티커만** 지운다(`BT`) — 원격 전용 행의 삭제는 KIS 잔고로 중재하는 `sync-state` 만 한다."*
- AU 스펙 §1 표 #3 의 drain 순서 설명 끝에 *"(실거래 파티션 삭제는 `BT` 이후 세션 인지 집합 한정)"* 1구.

**R8 범위 밖 (명시적으로 하지 않는 것).**
- ⛔ 데몬 부팅에서 원격 positions 를 읽어 미추적 실보유를 채택하는 경로 — 그 일은 `sync-state` R3-7 2행이 이미 R3-6 가드와 함께 한다. 데몬에 넣으면 동기화 로직이 START 경로로 들어온다(AU-4 R4-4 · `CLAUDE.md` 조항). → Q3
- ⛔ GUI START 전 경고 신설 — Q4(권고: 이번 범위 밖).
- ⛔ `BB` 가드 변경 · `hostGuard` 판정 확대 — 이 결함은 **동시** 기동이 아니라 **순차** 기동이고, 차단으로 풀면 그 PC 의 손절 감시가 0 이 된다.
- ⛔ `sync-state` 의 삭제(`staleTickerFilter` · R3-10) 변경 — KIS 중재 뒤라 옳다(사실 6).
- ⛔ watchlist 삭제 변경 — 계획은 PC·날짜별 로컬 산출물이고 표시 축이다.
- 부팅 **upsert** 가 낡은 로컬 문서로 원격 문서를 덮는 경로 — 손절선은 동기화 R3-5 `max` 가 소유 PC 쪽에서 지키고(소유 PC 의 로컬 문서가 원천), 이번 사건과 무관. 별도 후보 등록도 하지 않는다(관측된 피해 0).

---

## §5 불변식

1. **실거래 파티션에서 미러의 positions DELETE 필터는 항상 `ticker=in.(…)` 을 포함하고, 그 목록은 이 세션 `markPositions` 이력의 부분집합이다.** 파티션 단독 필터·`not.in` 필터 0건.
2. **이 세션이 로컬에 가진 적 없는 티커의 원격 실거래 행은 데몬이 지우지 않는다.**
3. **정당한 청산은 계속 지운다** — 이 세션이 가졌다가 로컬에서 사라진 티커는 다음 성공 drain 에서 원격에서도 사라진다(웹 60초 폴링 표시 유지).
4. upsert → remove 순서 유지 · remove 실패 시 슬롯 유지(재시도).
5. 미러 실패·미설정은 매매·기동을 막지 않는다(기존 `initMirror` 계약 무변경).
6. 손절선을 지어내지 않는다 · 편입하지 않는다(잔고 대조는 여전히 경보로 끝난다).
7. 드라이런 파티션 삭제 동작은 변하지 않는다(Q2 판정 전제).

---

## §6 토큰·비용 영향

- LLM: **+0회/일**(룰 · 장중 0토큰 유지).
- KIS: **+0**(잔고 조회는 기존 부팅 1회 그대로 · 새 호출 없음).
- Supabase: **감소 방향** — 오늘은 positions drain 마다 DELETE 1건, 변경 후에는 로컬에서 빠진 티커가 있을 때만. GET 추가 0. 제0원칙 승인 불요.

---

## §7 게이트 (`G-BT1` · 판정은 **exit code 만** · async 는 `await check`)

drain 동작은 fetch 스텁이 있는 `scripts/test-supabase-mirror.mjs` 에, 소스·순수 함수 단언은 `scripts/test-gate.mjs` 에 둔다(⑤ 규약: 소스 grep 과 값 단언을 **함께**).

| ID | 내용 | 역주입(빨개져야 한다) |
|---|---|---|
| ⓐ 빈 keep 부팅 | 실거래 `initMirror` → `markPositions({positions:[]})` → drain → positions 대상 **DELETE 0건**(스텁이 기록한 요청에서 `DELETE /rest/v1/positions` 0) | positions 분기를 `staleTickerFilter(tickers, false)` 로 되돌린다 |
| ⓑ 정당 청산 | `markPositions([X,Y])` → drain → `markPositions([X])` → drain → 두 번째 drain 의 DELETE 가 **정확히 1건** · 디코드한 필터 = `dry_run=eq.false&ticker=in.("Y")` | R2 기록을 drain 시점 슬롯 기준으로만 하되 첫 drain 전에 슬롯을 덮어쓰는 변형 · 또는 기록 누락 |
| ⓒ 원격 전용 행 보존 | 스텁 원격에 Z 행이 있는 상태에서 ⓑ 시나리오 → Z 를 지우는 요청 0건(모든 positions DELETE 필터가 `in.(` 을 포함하고 Z 를 포함하지 않음) | `in.` → `not.in.` |
| ⓓ 드라이런 불변 | `dryRun:true` 세션 · 빈 keep → 필터 = `dry_run=eq.true`(기존과 동일) | R5 를 지워 드라이런도 인지 집합으로 바꾼다 (Q2 가 "유지" 일 때) |
| ⓔ 실패 재시도 | DELETE 를 1회 500 으로 스텁 → 슬롯 유지 → 다음 drain 이 **같은 필터**로 재전송 → 성공 후 슬롯 비움 | remove 전에 `slots.positions = null` |
| ⓕ 순수 함수 | `ownedTickerDeleteFilter([])`·`(null)`·`(['',null])` → `null` · `(['005930'])` → `dry_run=eq.false&ticker=in.(%22005930%22)` · 어떤 입력에서도 반환 문자열이 `ticker=in.(` 을 포함하거나 `null` | 빈 입력에 `'dry_run=eq.false'` 반환 |
| ⓖ 소스 | `engine/mirror/index.mjs` 에서 positions 실거래 분기가 `staleTickerFilter` 를 부르지 않는다(함수 경계 구분자는 **진짜 줄바꿈** · `indexOf === -1` 이면 단언 실패로 처리해 죽은 단언 방지) · `positionTickersSeen` 초기화가 `initMirror` 본문 안 · `scripts/sync-state.mjs` 의 `staleTickerFilter` 사용 1건 유지(KIS 중재 경로 무변경) | `initMirror` 에서 초기화 제거 |
| ⓗ 안내문 | `reconcileMessage` — untracked 1건 + `mirrorConfigured:true` → 안내 2줄 포함 · 첫 섹션 머리가 `🚨 미추적 실보유` 그대로 · untracked 0건 → 안내 0 · `mirrorConfigured:false` → 안내 0 · 본문에 `미설정` 0 | 조건에서 `mirrorConfigured` 를 뺀다 |
| ⓘ 기존 회귀 | `test-supabase-mirror.mjs:312-319` 의 `staleTickerFilter` 단언 그대로 초록(함수는 드라이런·watchlist·`sync-state` 가 계속 쓴다) | — |

역주입은 각 항목 1회씩 실제로 넣어 **exit code ≠ 0** 을 확인하고 되돌린다(결과를 리뷰 요청에 첨부).

---

## §8 분할 · 규모 · 배정

| 단계 | 내용 | 크기 | 담당 |
|---|---|---|---|
| **BT-1** | R1~R7 · `G-BT1` ⓐ~ⓘ | **S** (코드 ~40줄 + 게이트) | `trading-engineer` |
| 리뷰 | 미러 삭제 = 손절 원천 · `race:`(코얼레싱)·`idem:`(재시도)·`stoploss:` 축 | — | `code-reviewer` (필수) |
| 커밋·배포 | **두 PC(회사 PC·desktop)의 리포·설치본을 같은 날 갱신** — 낡은 빌드 하나가 남으면 그 PC 가 여전히 전삭제한다(`BB` 와 같은 성질) | — | `git-release-manager` (사용자 요청 시) |
| (보류) BT-2 | GUI START 전 *"원격에 이 PC 가 모르는 실거래 행"* 경고 — Q4 가 "한다" 일 때만 별도 스펙 | S | `dashboard-designer` |

`gui/` 변경 0 (BT-1) — 단, 세션 규약상 `npm --prefix gui run build:renderer`·`build:main` 통과는 확인한다.

---

## §9 검증 방법

1. `node scripts/test-supabase-mirror.mjs` · `node scripts/test-gate.mjs` 전부 exit 0 (선행 빌드는 `docs/COMMANDS.md`).
2. 역주입 ⓐ~ⓗ 각 1회 → exit ≠ 0 확인 후 원복.
3. 드라이런 실물(로컬 · KIS 무관): `STOCK_ROOT` 를 **빈 임시 디렉터리**로 두고(⛔ `mkdir -p state` 금지) `node --env-file=.env engine/daemon.mjs --dry-run --once` → 데몬 로그·Supabase `positions?dry_run=eq.true` 확인(드라이런은 기존 동작 = R5).
4. 실거래 파티션 실물(사용자 동반 · 장외 시간): desktop 에서 BT-1 빌드로 실거래 데몬을 **장후**에 1회 기동·종료 → Supabase `positions?dry_run=eq.false` 에 회사 PC 문서 행이 **남아 있음**을 확인 · 데몬 로그에 잔고 대조 알림 안내문 2줄 확인. ⚠️ 이 확인은 아래 §10 복구로 원격 행이 먼저 살아 있어야 의미가 있다.

---

## §10 운영 복구 (028050 · 코드 아님 · 사용자 수행)

수정 배포 전에도 할 수 있고, **해야 한다**(현재 desktop 의 028050 은 무감시일 수 있다).
1. **desktop 에서 실거래 데몬을 띄우지 않는다**(BT-1 배포 전까지 — 다시 지운다).
2. 회사 PC: 데몬이 내려가 있고 다른 PC 데몬도 꺼진 상태에서 `node --env-file=.env scripts/sync-state.mjs --sync` → R3-7 *"로컬 있음·원격 없음·KIS 있음 → 로컬 유지"* 로 결과 집합이 원격에 push 된다(손절 46650 문서 복원). `--check` 로 원격 행 확인.
3. 매매를 desktop 에서 할 거라면: desktop 에서 `sync-state --sync` → *"로컬 없음·원격 있음·KIS 있음 → 원격 문서 추가"*(R3-6 가드 통과 시) → BT-1 배포 뒤 START. 회사 PC 에서 할 거라면 회사 PC 데몬만 띄운다(배포 전에는 이것이 유일한 안전 경로).

---

## §사용자 판정 Q

- **Q1 삭제 규칙 = 안 A(세션 인지 집합)를 채택하는가?** — **권고: 예.** 대가: 지난 세션 종료 drain 이 실패한 청산 종목이 웹에 유령 행으로 남는다 → 다음 `sync-state`(08:30·장후)가 KIS 0 증거로 지운다. 동기화가 안 도는 날(GUI 꺼짐)은 유령이 하루 더 남는다(표시 축 · 손절 무관).
- **Q2 드라이런 파티션은 기존 동작(로컬이 진실 · 전삭제 가능) 유지?** — **권고: 유지.** 드라이런은 동기화 대상 밖이라 A 를 적용하면 유령을 지울 주체가 없다. 대가는 두 PC 가 각자 드라이런을 돌릴 때 서로의 **가상** 포지션 표시를 지우는 것뿐.
- **Q3 데몬 부팅에서 미추적 실보유를 원격 문서로 자동 채택하는 경로를 넣는가?** — **권고: 넣지 않는다(안내문만 · R6).** 채택은 `sync-state` R3-7 2행이 R3-6 가드와 함께 이미 소유하고, 데몬에 넣으면 동기화가 START 경로로 들어온다(AU-4 R4-4 · `CLAUDE.md` 조항). BT-1 뒤에는 원격 행이 살아 있으므로 **08:30 동기화가 자동으로 채택한다**(10-02 사건이 정확히 그 경로로 복구됐을 것이다).
- **Q4 GUI START 전 경고(*"원격에 이 PC 가 모르는 실거래 행이 있다"*)를 이번에 넣는가?** — **권고: 이번 범위 밖.** BT-1 이 파괴 효과를 없애면 남는 피해는 *"그 PC 의 그 세션만 무감시"* 이고, 그것은 부팅 잔고 대조 텔레그램(R6 안내 포함)과 기존 `오늘 동기화 없음` 배지가 이미 알린다. 넣으려면 GUI main 의 원격 판독 1회 + 렌더러 표시라 별도 스펙(BT-2 · S)이다. 원하면 "한다" 로 답해 달라.
- **Q5 배포 조건** — **권고:** BT-1 은 회사 PC·desktop 의 리포·설치본을 **같은 날** 갱신하고, 그 전까지 desktop 실거래 START 금지(§10). 이 조건을 `CLAUDE.md` 재발 방지 조항에 한 줄로 남길지(*"⛔ 미러 실거래 positions 삭제를 `not.in`/파티션 단독 필터로 되돌리지 마라 (`BT`)"*) — **권고: 남긴다**(종결 커밋에서).

---

투자 자문 아님 · 모의투자 성과는 실거래를 보장하지 않는다.
