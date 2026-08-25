# 하트비트를 진실하게 — `last_seen_at` 이 tick 생존을 말하게 한다 (크기 XS~S)

**상태:** 진행 · **착수:** 2026-08-25
**발견:** [E-5 리뷰](archive/WORK-2026-08-25-getprice-timeout.md) §1 정정

---

## 1. 문제 — 하트비트가 엉뚱한 것의 생존을 보고한다

`daemon_heartbeat.last_seen_at` 은 **미러 드레인 시각**에 찍힌다:

- `engine/mirror/map.mjs` 의 `heartbeatRow()` 가 `last_seen_at: new Date().toISOString()`
- 드레인은 `engine/mirror/index.mjs` 의 **독립 `setTimeout` 루프**다
- `state.slots.heartbeat` 는 push 후에도 **지워지지 않는다**(`strategies`·`settings` 와 다르다)

그래서 `tick()` 이 `await` 에 매달려도 이벤트 루프는 막히지 않고, 드레인이 30초마다 돌며
**새 타임스탬프를 계속 올린다.**

**결과: 데몬이 멈춰도 웹과 클라우드 감시자(v7)는 "살아 있음" 으로 본다.** 감시자 SQL
(`0007_daemon_watchdog.sql`)은 `last_seen_at` 하나만 보므로 영원히 침묵한다.

로컬 GUI 는 감지한다 — `writeHeartbeat()` 가 while 루프 최상단이라 함께 멈춘다. 즉 지금은
**PC 앞에 있어야만 알 수 있다.**

## 2. 왜 이것부터인가 (워치독보다 먼저)

hang 대응 체인에서 **끊긴 고리가 여기 하나뿐**이다:

| 단계 | 현재 |
|------|------|
| hang 발생 | — |
| 감지 | ❌ **클라우드가 모른다** ← 이 스펙이 닫는다 |
| 알림 | v7 이 5분 임계로 카톡(단 Vault 토큰 미결) |
| 정지 | 사용자가 웹에서 STOP → **60초 fail-safe 가 강제 종료**(`SHUTDOWN_DEADLINE_SEC`) |
| 복구 | GUI 에서 재기동 |

**정지 경로는 이미 있다.** tick 이 hang 이어도 원격 STOP 의 fail-safe 타이머는 이벤트 루프에
따로 걸려 있어 반드시 발동한다. 그래서 자동 워치독(프로세스 자살)이 없어도 대응이 되고,
**in-flight 매도가 잘리는 위험을 감수할 이유가 지금은 없다.**

## 3. 설계

**`last_seen_at` 의 의미를 "미러가 살아 있다" 에서 "tick 이 돌고 있다" 로 바꾼다.**

- 데몬이 tick 을 **정상 완료**할 때마다 `markHeartbeat({ tickAt })` 로 시각을 심는다.
- `heartbeatRow()` 는 `new Date()` 대신 그 값을 쓴다. 없으면 종전대로 현재 시각(호환).
- **부팅 시 초기값을 부팅 시각으로 심는다** — 첫 tick 전에 hang 이 나도 값이 멈춰야 한다.

### tick 이 **던졌을 때는 심지 않는다** (fail-closed)

하트비트는 "손절 감시가 돌고 있다" 를 말하는 값이다. tick 이 예외로 끝났으면 **그 바퀴는
감시를 못 했다.** 반복되면 경보가 나는 쪽이 맞다.

> 이 수정이 잡지 못하는 것: tick 이 **빠르게 예외를 반복**하는 경우, 로그(`tick 예외:`)에는
> 남지만 이 스펙 이후에는 하트비트도 멈추므로 감시자가 잡는다. 반대로 tick 이 정상 완료하는데
> **내부적으로 아무것도 못 하는** 경우(예: 전 종목 시세 실패)는 여기서 안 잡힌다 — 그쪽은
> E-5 의 연속 실패 경보가 담당한다.

### 미러가 죽으면?

값이 아예 올라가지 않으므로 `last_seen_at` 이 멈춘다 — 지금과 같다. 즉 이 변경 후
`last_seen_at` 은 **tick 생존과 미러 생존의 논리곱**이 되고, 그것이 "데몬이 제 일을 하고
있다" 의 정확한 정의다.

### 지연 상한 — 임계와의 여유

| | 값 |
|---|---|
| tick 주기 | `TICK_SEC = 5`초 (소요 시간을 뺀 만큼만 쉰다) |
| 하트비트 push 주기 | `MIRROR_HEARTBEAT_SEC = 30`초 |
| **정상 상태의 `last_seen_at` 최대 나이** | **약 35초** (직전 tick 완료 5초 + push 대기 30초) |
| 웹 stale 임계 | 60초 (`HEARTBEAT_STALE_SEC`) |
| 감시자 임계 | 300초 (`watchdog_stale_threshold_sec`) |

여유가 있다. **웹은 `postgres_changes` 로 하트비트를 구독**하므로 push 되는 즉시 반영된다
(폴링 지연이 더 붙지 않는다).

### ★ 트레이드오프 — tick 이 길어지면 하트비트도 늙는다

예전에는 드레인이 자기 시각을 찍어 **항상 싱싱했다.** 이제는 tick 주기가 곧 하트비트
주기라, tick 이 40초 걸리면 `last_seen_at` 도 그만큼 늙어 웹이 stale 배지를 띄울 수 있다.

**이것은 오경보가 아니다.** `TICK_SEC` 이 5초인데 tick 이 40초 걸린다면 **손절 감시 주기가
실제로 8배 늘어난 것**이고, 화면이 그 사실을 말하는 편이 맞다. 정직해지는 대가로 얻는
민감도이며, 감시자 임계(5분)는 그보다 훨씬 관대해 카톡 오경보로는 이어지지 않는다.

## 4. 변경 파일

- `engine/mirror/map.mjs` — `heartbeatRow()` 가 `tickAt` 을 받아 `last_seen_at` 에 쓴다
- `engine/mirror/index.mjs` — 슬롯의 `tickAt` 을 `heartbeatRow()` 로 전달
- `engine/daemon.mjs` — 부팅 시 초기 `tickAt` · while 루프에서 tick **정상 완료** 후 갱신

## 5. 비범위

- **tick 워치독(프로세스 자살)** — §2 대로 정지 경로가 이미 있어 미룬다. in-flight 매도를
  안전하게 다루는 설계가 선행이라는 판단은 그대로다 → 백로그
- 감시자 SQL(`0007`) — **고치지 않는다.** `last_seen_at` 하나만 보므로 이 변경으로 자동으로
  옳아진다. 스키마 변경도 없다(`VITE_APP_MIN_SCHEMA_VERSION` 무관)

## 6. 검증

1. `test-supabase-mirror.mjs` 회귀(하트비트 매핑 케이스가 여기 있다)
2. **tickAt 이 없을 때 종전 동작**(현재 시각)으로 폴백하는지 — 구버전 호환
3. **tickAt 이 있으면 그 값이 그대로 `last_seen_at` 에 실리는지**
4. 잘못된 `tickAt`(빈 문자열·숫자)이 하트비트를 **얼리지 않는지** — 데몬이 살아 있는데
   감시자가 오경보를 내는 방향이라 폴백이 맞다

### 실측 결과 (2026-08-25)

`scripts/test-supabase-mirror.mjs` 에 회귀 4건을 추가했다 — **404건 통과**:

- ★★ `tickAt` 이 있으면 그 값이 `last_seen_at` 이 된다(드레인 시각이 아니다)
- `tickAt` 이 없으면 현재 시각으로 폴백(부팅 직후·구버전 호출부 호환)
- 빈 문자열·숫자 `tickAt` 도 폴백(잘못된 값이 하트비트를 얼리지 않는다)

그 외 회귀: `test-gate` 125건 · `test-account-lock` 36건 · `test-env-config` 79건 통과.
