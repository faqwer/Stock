# 스펙: 후보 BT-2 — GUI 가 START 전에 "원격에 이 PC 가 모르는 실거래 보유" 를 알리고, 한 번에 동기화할 버튼을 준다

> 상태: ✅ **구현·리뷰(차단 0 · 권고 ⓒ 경계 단언 반영)·커밋 2026-10-18** · ⏳ §9-3·4 GUI 육안 + §9-5 실물(🔬 ③ `BT-2` 행) → 아카이브 — 사용자 판정 Q1~Q4 전부 권고안 수용(Q1 버튼 항상 · Q2 ①② 수용 · Q3 확인 대화상자 없음 · Q4 최대 60초 지연 수용 · ⛔ 재추론 금지) · 착수 지시 2026-10-18 사용자(BT 스펙 Q4 = "한다")
> 근거: [BT 스펙(아카이브)](archive/WORK-2026-10-05-bt-positions-delete-guard.md) §8 "(보류) BT-2" 행 · §사용자 판정 Q4 · [닫힌 후보 보관본](archive/BACKLOG-closed-2026-10-09.md) BT 절 "남은 것"(1011행) · [AU 스펙](WORK-2026-09-25-au-bidirectional-sync.md) R3-6·R3-7·R4-3~R4-5
> 분류: 표시 축 + 수동 복구 버튼 · **START·자동 START 경로 무접촉** · LLM·자동 KIS·자동 Supabase 호출 +0 · 마이그레이션 없음

---

## 목적

이 PC 의 데몬이 정지해 있을 때, 원격 `positions`(실거래)에 이 PC 의 `positions.json` 에 없는 종목이 있으면 START 버튼 옆에 경고를 띄우고, CLI 없이 상태 동기화를 실행할 수 있는 "지금 동기화" 버튼을 준다.

---

## §1 사실 (코드 확인 2026-10-18)

| # | 사실 | 위치 |
|---|---|---|
| 1 | **원격 실거래 포지션은 렌더러가 이미 60초마다 읽고 있다** — `useBoard(riskDryRun)` 가 `positions:read` IPC 로 `positions?select=*&dry_run=is.<파티션>` 을 가져온다. 파티션 `riskDryRun` = 가동 중 모드 → 오늘 하트비트 모드 → 없으면 `false`(실거래) | `gui/renderer/src/App.tsx:97-101` · `gui/renderer/src/hooks/useBoard.ts:18`·`:66-101` · `gui/main/board.ts:104-106`·`:137-140` |
| 2 | 그 GET 은 `selectRows` 하나로 나간다 — 타임아웃 10초(`AbortSignal.timeout`) · **던지지 않는다**(`{rows:null,error}`) · 미설정이면 `error` | `gui/main/supabaseRead.ts:26`·`:65-106` |
| 3 | **로컬 포지션도 렌더러가 이미 5초마다 받고 있다** — `buildStatus` 가 `positions.json`(또는 `.dryrun`)을 읽어 `summarizePositions` 결과(`ticker` 포함)를 `status.positions` 로 준다. **파일 부재·판독 실패 = `null`**(빈 배열이 아니다) · 어느 파일인지는 `status.positionsSource`(`'real'`·`'dryrun'`) | `gui/main/daemonControl.ts:519-559` · `engine/summary.mjs:37-44` · `gui/renderer/src/hooks/useDaemon.ts:40-44` |
| 4 | → **경고 판정에 필요한 두 집합이 이미 렌더러에 있다.** 새 원격 판독 없이 차집합 하나로 끝난다 | 1 + 3 |
| 5 | **"지금 동기화" 수동 버튼은 없다.** 동기화 UI 는 배지 1줄 + **충돌이고 `adoptable` 일 때만** `원격으로 맞추기`·`이 PC 로 맞추기` 2버튼(`--sync --adopt remote|local`) — 포지션 묶음 충돌에는 버튼이 없다. 동기화가 안 돈 날·동기화가 끝난 뒤 원격이 바뀐 날은 CLI 뿐이다 | `gui/renderer/src/components/DaemonControl.tsx:159-191`·`:690-742` |
| 6 | 수동 동기화 spawn 경로는 이미 있다 — `runSyncAdopt` 가 `premarketRunning()`·`postmarketRunning()`·자기 `running` 플래그로 겹침을 막고 `sync-state.mjs` 를 90초 상한·`paper` 고정 env 로 spawn · stdout 마커 `SYNC_(UNCONFIGURED\|BUSY\|REMOTE_DAEMON_LIVE)` 면 `skipped` · exit 2 = `alert` | `gui/main/sync.ts:32`·`:42`·`:102-151` |
| 7 | 인자 조립은 `buildAdoptArgs` 하나이고 `remote`·`local` 외 전부 `null` — `G-AU4 ⓖ-2` 가 값으로 잠근다 · `sync.ts` 의 `'sync-state.mjs'` 리터럴은 1곳 | `gui/main/sync.ts:95-98` · `scripts/test-gate.mjs:18109-18129` |
| 8 | `sync-state --sync` 의 순서: 미설정 → **로컬 데몬·재배치·편성 가동 중이면 `SYNC_BUSY` exit 0** → **원격 데몬 생존이면 `SYNC_REMOTE_DAEMON_LIVE` exit 0** → 판독 → (포지션 중재가 필요할 때만) **KIS `getBalance` 1회** → 커밋(포지션 쓰기는 재배치 락 보유 — 데몬은 그동안 기동을 거부) | `scripts/sync-state.mjs:130-150`·`:172-184`·`:571`·`:696` |
| 9 | `sync-state` R3-7: *로컬 없음·원격 있음·KIS 있음 → 원격 문서 추가*(R3-6 가드 통과 시) · *원격만·KIS 0 → 원격에서 삭제*. 즉 **경고가 가리키는 바로 그 행을 KIS 증거로 해소하는 주체가 이미 있다** | BT 스펙 §1 사실 6 · `engine/sync/decide.mjs:660-702` |
| 10 | START 차단 판정 `checkStartBlocked` 는 로컬 파일만 본다(.env·모드·필수 키·재배치 락·편성 락) — 원격 판독 0건 | `gui/main/daemonControl.ts:333-401` |
| 11 | 데몬이 뜬 뒤에는 BT-1 R6 잔고 대조 텔레그램이 *"다른 PC 가 보유·관리하던 포지션일 수 있습니다 … STOP 뒤 상태 동기화 → 재START"* 를 보낸다 — **사후 통지**이고 복구에 CLI 가 필요하다 | `engine/notify/templates.mjs::reconcileMessage` (BT-1 R6) |
| 12 | `sync-last.json` 은 그날 마지막 동기화 결과(결과 열거·요약·충돌 사유)만 담는다 — 원격 행 목록이 없고 동기화 **뒤**의 원격 변화를 모른다 | `gui/main/sync.ts:48-70` |
| 13 | 렌더러 `.ts` 값 단언 선례: `esbuild.buildSync` 로 메모리 번들 → `data:` URL import · test-gate 가 `--only <ID>` 로 spawn 해 exit code 판정 | `scripts/test-pnl-calendar.mjs:33-46` · `scripts/test-gate.mjs:24695-24698` |

---

## §2 설계 비교

### 2.1 경고 — 무엇으로 "원격에 이 PC 가 모르는 행" 을 아는가

| 안 | 방법 | 새 호출 | START 경로 | 판정 |
|---|---|---|---|---|
| **A. 렌더러 차집합** | 사실 1(원격 실거래 행) − 사실 3(로컬 티커) | **0** | 무접촉 | ✅ **권고** |
| B. main 이 START 전에 GET | 버튼 누를 때·상태 폴링 때 `positions` GET | +1 GET/회 (사실 1 과 중복) | **START 경로에 원격 판독이 들어간다**(⛔ `AU-4` · `BB` 의 "판독 실패를 거부로" 위험) | ✗ |
| C. `sync-state --check` 재사용 | 주기적 spawn 또는 START 전 spawn | 프로세스 spawn + 원격 GET 여럿 | 주기적이면 비용, START 전이면 ⛔ START 경로 | ✗ |
| D. `sync-last.json` 재사용 | 파일 판독 | 0 | 무접촉 | ✗ 정보가 없다(사실 12) — 동기화가 안 돈 날이 정확히 경고가 필요한 날이다 |
| E. 아무것도 안 함 | 사실 11 텔레그램 + `오늘 동기화 없음` 배지 | 0 | — | ✗ 텔레그램은 **기동 뒤**에 오고 배지는 포지션 차이를 말하지 않는다. 사용자가 착수를 지시했다 |

### 2.2 복구 — "지금 동기화" 버튼

| 안 | 방법 | 판정 |
|---|---|---|
| **α. `runSyncAdopt` 의 실행부를 공유하는 `--sync` 단독 버튼** | 가드·env·상한·마커 해석 전부 재사용 · 인자만 `['--sync']` | ✅ **권고** |
| β. 장전 1단계 수동 버튼으로 안내 | 1단계 전체(KIS ~182건)를 돌려야 동기화가 따라온다 | ✗ 과하다 · 09:00 이후엔 1단계를 다시 돌릴 이유가 없다 |
| γ. 장후 정산 수동 버튼으로 안내 | 오늘 기동 이력이 없으면 비활성(`DaemonControl.tsx:150-157`) — 경고가 필요한 PC 가 바로 그 PC 다 | ✗ |
| δ. CLI 안내문 | ⛔ 가드 없는 경로를 고르게 한다(`DaemonControl.tsx:121-125` 의 판정) | ✗ |

**결론: A + α.** 경고는 이미 렌더러에 있는 두 값의 차집합이라 **새 네트워크 호출 0**이고, 버튼은 이미 리뷰를 통과한 adopt 실행부에서 인자만 바꾼다.

---

## §3 변경 대상

- `gui/renderer/src/lib/unknownRemotePositions.ts` — **신규** 순수 함수 1개(GUI 전용 · 웹 사본 없음 — 웹에는 START 가 없다)
- `gui/renderer/src/App.tsx` — `DaemonControl` 에 prop 1개 전달
- `gui/renderer/src/components/DaemonControl.tsx` — 경고 1블록 + 버튼 1개
- `gui/renderer/src/hooks/useSync.ts` — `syncNow()` 1개
- `gui/main/sync.ts` — 실행부 공유 리팩터 + `buildSyncNowArgs` · `runSyncNow` · IPC 1채널
- `gui/main/preload.ts` — 채널 `sync:now` · `window.sync.now()`
- `gui/renderer/src/types/daemon.d.ts` (또는 `window.sync` 선언 위치) — `now()` 시그니처
- `scripts/test-bt2.mjs` — **신규** 값 단언(사실 13 방식) · `scripts/test-gate.mjs` — `G-BT2`
- **상태 파일·DB 스키마·`engine/`·`scripts/sync-state.mjs`: 변경 없음 → 마이그레이션 불필요**

---

## §4 규칙 (결정론)

### R1 판정 함수 `unknownRemotePositions(remoteRows, localPositions)` (순수 · 렌더러)

입력: `remoteRows: PositionRow[] | null` · `localPositions: { ticker: string }[] | null`.

1. `remoteRows === null` → **`null`**(판정 불가 · 경고 없음). ⛔ `[]` 로 접지 마라 — "원격에 없다" 와 "원격을 못 읽었다" 가 같아진다.
2. `remoteRows` 에서 `dry_run === false` 이고 `ticker` 가 비지 않은 문자열인 행만 남긴다(방어 — 파티션은 호출부가 보장하지만 행 단위로 한 번 더 거른다).
3. `localPositions === null`(파일 부재·판독 실패) → 로컬 티커 집합 = **공집합**. 근거: 경고의 질문은 *"이 PC 가 아는가"* 이고 파일이 없으면 모른다(2026-10-01 desktop 사건이 정확히 이 경우). 이 함수는 **표시만** 하므로 `UNKNOWN_POSITIONS` 류 fail-closed 축과 무관하다.
4. 결과 = 2 의 행 중 `ticker ∉ 로컬 티커 집합` 인 행, `ticker` 오름차순, 티커 중복 제거.
5. 반환은 행 배열(`ticker`·`name`·`qty`·`stop_loss` 를 화면이 쓴다). ⛔ 함수 안에서 `window`·IPC·시각을 읽지 마라.

### R2 표시 조건 (DaemonControl · 전부 AND)

1. `!status.running` — **정지 중에만**. 가동 중에는 청산 직후 로컬은 지워졌는데 원격 행은 다음 drain·다음 60초 폴링까지 남아 **거짓 경고**가 난다. 가동 중의 같은 사실은 BT-1 R6 텔레그램이 이미 알렸다.
2. `status.positionsSource === 'real'` — 로컬 집합이 실거래 파일일 때만.
3. 원격 집합이 실거래 파티션일 때만 — App 이 `riskDryRun === false` 일 때만 `board.positions.rows` 를, 아니면 `null` 을 넘긴다(R1-1 → 경고 없음). ⛔ 실거래 파티션을 따로 한 번 더 읽지 마라(+1 GET/60초 · 오늘 드라이런을 돌린 날의 경고는 범위 밖 — Q2).
4. `board.positions.error === null` 이고 `loading === false` — 읽기 실패·첫 로딩 중엔 경고 없음(판정 불가를 경고로도, 정상으로도 표시하지 않는다 — 블록 자체를 그리지 않는다).
5. R1 결과의 길이 ≥ 1.

### R3 경고 문구 (정본 · START 버튼 줄 바로 아래 · `styles.alert` 계열 경고색)

```
▲ 원격에 이 PC 가 모르는 실거래 보유가 있습니다 — <N>종목: <티커 이름>, … (최대 5개 · 넘으면 "외 <M>종목")
다른 PC 가 보유·관리하던 포지션일 수 있습니다. 이대로 기동하면 이 종목들은 이 PC 데몬의 손절 감시를 받지 않습니다.
→ "지금 동기화" 를 누르면 KIS 잔고로 확인해 보유 중인 종목은 이 PC 로 가져오고, 보유하지 않는 종목은 원격에서 정리합니다.
```

- ⛔ **"기동하지 마세요"·"정지하세요" 류 지시 금지** — 경고는 정보다. 08:55 자동 START 는 이 경고와 무관하게 돈다(R5).
- ⛔ "미설정" 낱말 금지(미설정이면 R2-4 로 블록 자체가 없다).
- 이름이 `null` 이면 티커만.

### R4 "지금 동기화" 버튼

1. **위치:** 상태 동기화 배지 줄(`DaemonControl.tsx:693-698` 의 `actions`) 안, 배지 뒤. **경고 유무와 무관하게 항상 보인다**(Q1) — `오늘 동기화 없음`(GUI 를 늦게 켠 날)의 복구 수단이기도 하다.
2. **비활성:** `sync.busy || status.running`. `status.running` 이면 `title` = *"데몬 가동 중에는 동기화하지 않습니다 — 정지 뒤 누르십시오."* (sync-state 도 `SYNC_BUSY` 로 건너뛰지만 누르기 전에 알린다.)
3. **확인 대화상자 없음** — `--sync` 단독은 방향을 고르지 않는다(충돌은 쓰지 않고 멈춘다 · 사실 8·9). 덮어쓰기 선택은 기존 adopt 2버튼만의 일이다.
4. **main `gui/main/sync.ts`:**
   - `runSyncAdopt` 의 가드~결과 해석(현 `:107-150`)을 내부 함수 `runSyncState(roots, tailArgs, logName)` 로 옮긴다 — **같은 `running` 플래그**(adopt 와 now 가 서로 겹치지 않는다) · `premarketRunning()`·`postmarketRunning()` 가드 · 90초 · env · `SYNC_NOT_RUN` · exit 2 = `alert` 전부 그대로.
   - `runSyncAdopt(roots, direction)` = `buildAdoptArgs` 검사 뒤 `runSyncState(roots, args, 'sync-adopt')` — **반환값·문구 비트 동일**(`G-AU4 ⓖ-2` 무수정 초록).
   - 신규 `export function buildSyncNowArgs(): ['--sync']` · `export function runSyncNow(roots)` = `runSyncState(roots, buildSyncNowArgs(), 'sync-now')`. **렌더러 payload 를 받지 않는다**(인자 0).
   - IPC `sync:now` → `runSyncNow(roots)`.
   - ⛔ `--force`·`--adopt`·`--check` 를 이 경로에 넣지 마라 · ⛔ `'sync-state.mjs'` 리터럴을 두 번째로 만들지 마라(1곳 유지).
5. **렌더러 `useSync`:** `syncNow()` — `adopt` 와 같은 `busyRef`·`busy`·`actionError`·`lastOutput`·끝나면 `refresh()`. 결과 표시는 기존 `동기화 실행 결과` 블록(`DaemonControl.tsx:737-742`)을 그대로 쓴다. 경고 블록은 다음 보드 폴링(≤60초)에 사라진다 — ⛔ 즉시 반영을 위해 보드를 강제 재조회하는 배선을 새로 만들지 마라(Q4).

### R5 START·자동 START 경로 — 무접촉 (불변)

- ⛔ `gui/main/daemonControl.ts` 무수정 — `checkStartBlocked`·`effectiveStartBlocked`·`tickAutoStart`·`startDaemon` 에 이 판정·이 채널을 넣지 마라(지연 사유로도 · 차단 사유로도). 넣으면 Supabase 장애·원격 잔존 행 하나가 그날 손절 감시를 0 으로 만든다(`BB`·`AU-4`·`AG` 조항).
- ⛔ START 버튼의 `disabled` 조건에 R1 결과를 넣지 마라 · ⛔ START 클릭에 `window.confirm` 을 더하지 마라(Q3).
- 자동 START(08:55) 앞에는 08:00 1단계의 `sync-state --sync` 가 이미 돌아 같은 행을 R3-7 로 해소한다 — 정상일의 08:55 에는 경고가 대개 이미 없다. 1단계 동기화가 실패·충돌한 날 경고가 남아 있어도 **자동 START 는 그대로 뜬다**(옳다 — 이 PC 의 나머지 보유 감시가 산다).

### R6 범위 밖

- ⛔ 원격 하트비트로 "다른 PC 가 가동 중이면 경고 숨김" — 새 판독·host 비교가 필요하다 → Q2 의 대가로 수용.
- ⛔ 반대 방향(로컬에 있는데 원격에 없음) 경고 — 미러 지연·비활성의 표시 축이고 손절 원천과 무관.
- ⛔ 텔레그램 신설 — 기동 뒤 R6 텔레그램(BT-1)이 이미 있다.
- ⛔ 웹 화면 — START 가 없다(`GUI 는 웹의 상위집합` 규약은 웹 → GUI 방향).

---

## §5 불변식

1. 이 스펙이 더하는 **자동** 네트워크 호출(Supabase·KIS) = 0. 수동 버튼 1회 = `sync-state --sync` 1회(KIS `getBalance` ≤ 1 · 텔레그램 ≤ 1 — 기존 adopt 와 같은 비용).
2. START(수동·자동)의 가능 여부·시각·지연은 이 스펙 전후로 비트 동일.
3. 경고는 원격을 못 읽으면 **안 뜬다**(거짓 경고 0 · 판정 불가를 경고로 승격하지 않는다).
4. `G-AU4` 전부 무수정 초록(adopt 경로 동작 불변).
5. adopt 와 now 는 동시에 돌지 않는다(같은 `running` 플래그).

---

## §6 토큰·비용 영향

- LLM: **+0회/일**.
- KIS: 자동 +0 · 수동 버튼 1회당 ≤ 1(`getBalance` · 포지션 중재가 필요할 때만 · 로컬 데몬 가동 중엔 KIS 전에 `SYNC_BUSY` 로 끝난다 — `BG-2` 임대 규약 무관).
- Supabase: 자동 +0(경고는 기존 60초 보드 판독을 재사용) · 수동 1회 = 기존 `sync-state` 판독·쓰기.
- 사용자가 누를 때만 드는 비용이라 제0원칙 승인 대상 아님(호출량 자동 증가·크론·주기 단축 없음).

---

## §7 게이트 (`G-BT2` · 판정은 **exit code 만** · async 는 `await check`)

값 단언은 `scripts/test-bt2.mjs`(사실 13 방식 · `--only <ID>` · 하나도 안 돌면 exit 1) — test-gate 가 spawn 해 exit code 로 판정한다. 소스 단언은 `test-gate.mjs`. 함수 경계 구분자는 **진짜 줄바꿈** · `indexOf === -1` 이면 단언 실패.

| ID | 내용 | 역주입(빨개져야 한다) |
|---|---|---|
| ⓐ 차집합 값 | 원격 `[A,B]`·로컬 `[A]` → `[B]` · 로컬 `null` → `[A,B]` · 원격 `[]` → `[]` · 원격 `[B,A,A]` → `[A,B]`(정렬·중복 제거) · `dry_run:true` 행·빈 티커 행 무시 | 로컬 `null` 을 "판정 불가 → null" 로 바꾼다 |
| ⓑ 판정 불가 | 원격 `null` → `null`(`[]` 아님 · `deepEqual`) | `remoteRows ?? []` |
| ⓒ 표시 조건(소스) | `DaemonControl.tsx` 의 경고 블록 조건 안에 `!status.running` · `positionsSource === 'real'` 이 함께 있다 · `App.tsx` 가 prop 에 `riskDryRun` 분기를 건다 | `!status.running` 삭제 |
| ⓓ START 무접촉(소스) | `gui/main/daemonControl.ts` 에 `unknownRemote`·`sync:now`·`runSyncNow`·`positions:read`·`selectRows` 0건 · `DaemonControl.tsx` 의 START 두 버튼 `disabled={!canStart}` 그대로(다른 항 0) · `start(` 호출 앞 `confirm` 0건 | 모의 기동 버튼 `disabled` 에 `\|\| unknown.length > 0` |
| ⓔ 버튼 인자(값) | `gui/dist/main/sync.js` 의 `buildSyncNowArgs()` `deepEqual ['--sync']` · `runSyncNow` 가 인자를 받지 않는다(`length === 1` = roots 만) · `sync.ts` 에 `--force` 0건(주석 제외) · `'sync-state.mjs'` 1곳 · `G-AU4 ⓖ-2` 그대로 초록 | `buildSyncNowArgs` 에 `'--force'` 추가 |
| ⓕ 실행부 공유(소스) | `sync.ts` 에 `spawn`/`run(` 호출 1곳 · `premarketRunning()`·`postmarketRunning()` 각 1곳(공유 실행부 안) · `running` 플래그 1개 | `runSyncNow` 에 별도 `run(` 사본 |
| ⓖ 문구 | `DaemonControl.tsx` 경고 블록 문자열에 `미설정` 0 · `기동하지`·`정지하` 0 · `손절 감시` 1 이상 | 문구에 "기동하지 마십시오" |
| ⓗ 렌더러 순수성(소스) | `unknownRemotePositions.ts` 에 `window`·`ipc`·`Date`·`fetch` 0건 · `\|\| 0`·`?? 0` 0건 | 함수 안에서 `window.positionsBoard` 호출 |

역주입은 각 항목 1회씩 실제로 넣어 **exit code ≠ 0** 을 확인하고 되돌린다(결과를 리뷰 요청에 첨부).

---

## §8 분할 · 규모 · 배정

| 작업 | 내용 | 크기 | 담당 에이전트 |
|---|---|---|---|
| BT-2 구현 | R1~R4 · 렌더러 4파일 + main 2파일 + 게이트 | **S** (코드 ~70줄 + 게이트) | `dashboard-designer` |
| 구현 리뷰 | `race:`(adopt·now·장전·장후 겹침) · `bug:`(파티션 혼동 · 거짓 경고) · START 무접촉 | — | `code-reviewer` |
| 커밋·배포 | 사용자 요청 시 · 두 PC 같은 날일 필요는 없다(표시·수동 버튼 · 옛 빌드가 위험해지지 않는다) | — | `git-release-manager` |

분할 없음(단일 커밋).

---

## §9 검증 방법

1. `npm --prefix gui run build:renderer` · `npm --prefix gui run build:main` 통과 → `node scripts/test-gate.mjs` 전부 exit 0(선행 빌드는 `docs/COMMANDS.md`) · `node scripts/test-bt2.mjs` exit 0.
2. 역주입 ⓐ~ⓗ 각 1회 → exit ≠ 0 확인 후 원복.
3. **GUI 육안 — 경고 표시(쓰기 없음):** 기존 Electron 을 죽이고 `STOCK_ROOT` 를 **빈 임시 디렉터리**(⛔ `mkdir -p state` 금지)로 두고 실제 `.env` 만 복사해 GUI 기동 → 원격 실거래 보유가 있으면 경고 블록에 그 종목이 뜬다 · 데몬 정지 상태 · START 버튼 활성(차단 사유 없음). ⛔ **이 임시 루트에서 "지금 동기화" 를 누르지 마라** — 빈 로컬의 설정·전략이 3방향 판정에 들어간다.
4. **GUI 육안 — 버튼(실제 데이터 루트):** 데몬 정지 · 장전 브리핑·장후 정산이 돌지 않는 시각에 "지금 동기화" → `동기화 실행 결과` 블록 출력 · 배지가 `동기화됨`/`변경 없음` 으로 바뀜 · 데몬 가동 중엔 버튼 비활성.
   - ✅ **결과 블록·배지 통과 (2026-10-28 · 회사 PC · 데몬 정지)** — `동기화 실행 결과` 블록 · 배지 `상태 동기화: 동기화됨 (17시 24분 13초)` · START 버튼 활성 · 경고 없음 · ✅ 데몬 가동 중 버튼 비활성(같은 날 사용자 육안) → **④ 통과**. 부수 발견: 로컬에 같은 티커의 옛 진입일 문서가 남은 동안 경고가 침묵했다(티커만 비교) → 후보 `DB`.
5. **실물(발생 시):** 두 PC 중 한쪽에서 산 종목을 다른 PC GUI 가 정지 상태로 볼 때 경고 → 버튼 → ≤60초 뒤 경고 소멸 · 로컬 `positions.json` 에 그 종목 문서(원격 손절선 그대로). 🔬 실측 대장 ③ 에 커밋 시 1행 추가.

---

## §사용자 판정 Q

- **Q1 "지금 동기화" 버튼을 항상 보이게 하는가, 경고가 있을 때만인가?** — **권고: 항상.** 경고가 없는 날도 `오늘 동기화 없음`(GUI 를 늦게 켠 날)의 복구 수단이 된다. 비용은 누를 때만 든다. 가동 중엔 비활성.
- **Q2 다음 두 경우 경고가 안 뜨거나 계속 뜨는 것을 수용하는가?** — ① 오늘 이 PC 가 **드라이런**으로 돌았으면 실거래 경고를 계산하지 않는다(실거래 파티션을 따로 읽으면 +1 GET/60초) ② **다른 PC 데몬이 가동 중**이면 이 PC(보기 전용)에 그 PC 가 장중에 산 종목이 경고로 뜬다(이 PC 의 START 는 어차피 `BB` 가드가 막는다 · 숨기려면 원격 하트비트 판독·host 비교가 새로 필요). — **권고: 둘 다 수용.**
- **Q3 START 클릭 시 확인 대화상자(*"원격에 이 PC 가 모르는 보유가 있습니다. 그래도 기동할까요?"*)를 넣는가?** — **권고: 넣지 않는다(START 버튼 바로 아래의 상시 경고만).** 대화상자는 수동 START 에 마찰을 더하고, 자동 START 와 수동 START 의 거동을 갈라 놓으며, 이미 보이는 경고를 한 번 더 말할 뿐이다.
- **Q4 버튼 실행 뒤 경고는 다음 보드 폴링(≤60초)에 사라진다 — 즉시 갱신 배선 없이 수용하는가?** — **권고: 수용.** 실행 결과 블록이 즉시 결과를 보이고, 즉시 갱신은 훅 사이 배선(보드 강제 재조회)을 새로 만든다.

---

투자 자문 아님 · 모의투자 성과는 실거래를 보장하지 않는다.
