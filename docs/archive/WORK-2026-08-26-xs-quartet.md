# XS 4건 묶음 — E-1 · J · O-1 · O-2

**상태:** 완료 (2026-08-26) · **착수:** 2026-08-26 · **출처:** [`WORK-NEXT-backlog.md`](../WORK-NEXT-backlog.md) 후보 E-1 · J · O-1 · O-2

네 건 모두 **지금 발현하지 않는 부채**다. 하나도 감시 구멍이 아니고, 넷을 합쳐야 한 세션이 된다.
공통점은 "발현하면 조용하다" — 로그도 예외도 남지 않는 실패들이다.

---

## ① E-1 — `rollover-lines.mjs` CLI 경로에 데몬 가드

**문제.** 데몬은 틱마다 `positions.json` 을 read-modify-write 한다. 재배치를 가동 중에 돌리면
**재배치 결과가 통째로 유실**되거나 데몬의 포지션 갱신이 덮인다. GUI 버튼 경로는 2026-08-13
(단계 2.5 S5)에 양방향 프로브로 닫혔지만, **`node scripts/rollover-lines.mjs` 한 줄은 아무도 막지
않는다.** 파일을 쓰는 쪽이 스스로를 지켜야 한다 — `premarket.mjs` 가 같은 이유로 자기 가드를 갖고
있고, 그 주석이 이 논리를 이미 적어 두었다.

**설계.**

- `scripts/fetch-candles.mjs` 의 `runningDaemonPid()` 를 **그대로 import 한다.**
  `track-signals.mjs` 가 이미 같은 경로로 쓰고 있다 — 세 번째 사본을 만들지 않는다.
- 살아 있는 데몬이 있으면 **exit 1 로 거부**한다. `--force` 로 뚫리지 않는다 —
  `--force` 는 "같은 날 재실행" 을 푸는 플래그이지 동시 쓰기를 허용하는 플래그가 아니다.
- **`--preview` 는 통과시킨다.** 저장하지 않으므로 경합이 없다. 대신 경고 1줄을 남긴다
  (가동 중에는 데몬이 곧 값을 바꾸므로 미리보기가 실제 결과와 달라질 수 있다).
- **모드로 가르지 않는다.** `daemon.pid` 는 원래 모드를 공유하고(E-2 에서 규칙으로 확정),
  드라이런 데몬도 `positions.dryrun.json` 을 같은 방식으로 쓴다.

**위치.** 인자 파싱 직후 · `readJSON(POSITIONS_FILE)` **앞**. 파일을 읽기 전에 거부해야
"읽고 계산한 뒤 버리는" 낭비가 없고, 실패 메시지가 포지션 유무와 섞이지 않는다.

---

## ② J — `entry.maxPrice` 를 배선한다

**문제.** `risk.evaluateEntry` 가 `entry.minPrice`(갭하락 하한)만 읽고 `entry.maxPrice` 를 **아예
읽지 않는다.** `build-plan.mjs` 는 매일 `ceilToTick(ref * 1.01)` 로 값을 채우고, 미러(`entry_max_price`
컬럼)·정산 스냅샷·GUI 타입까지 그 값이 흐른다. **계획 JSON 을 읽는 사람에게는 상한이 걸려 있는
것으로 보이는데 실제로는 안 걸린다.**

**배선을 택한 이유(재추론 금지).** 백로그는 "쓰지 않을 거면 스키마에서 빼고, 쓸 거면 배선한다"
로 양자택일을 남겼다. **제거는 XS 가 아니다** — DB 컬럼 · `mirror/map.mjs` · `settle-day.mjs`
스냅샷 · `gui/renderer` 타입까지 따라가야 하고, 그 끝에 남는 것은 "상한이 없는 계획" 이다.
배선은 한 줄이고 방향이 안전 쪽이다.

**설계.**

```js
// engine/risk.mjs · evaluateEntry, minPrice 검사 바로 뒤
if (Number.isFinite(entry.maxPrice) && price > entry.maxPrice) return null
```

- **`minPrice` 와 대칭**이다. 없는 계획(구버전)은 검사를 건너뛴다.
- **현재 룰 경로에는 아무 영향이 없다.** `build-plan.mjs` 가 내는 계획은 항상
  `LIMIT_ON_DIP` + `splits[0].price = ref` 이고 `maxPrice = ref × 1.01 > ref` 다 —
  진입 조건(`price <= ref`)이 이미 상한보다 아래다. **실제로 작동하는 것은 `MARKET_OPEN`**
  (개장가 갭상승 차단)이고, 그것이 이 필드가 원래 노렸던 케이스다.
- **`BREAKOUT` 은 데드락 위험이 있다.** `price >= triggerPrice` 로 진입하는데
  `triggerPrice > maxPrice` 인 계획이 오면 **영원히 진입하지 않고 로그도 남지 않는다.**
  → `apply-plan.mjs` 가 계획 단계에서 거부한다(아래).

**`apply-plan.mjs` 정합성 검증 추가** (`minPrice` 블록 옆):

- `maxPrice` 는 **선택 필드로 유지**한다(구버전 계획 호환). 단 **있으면** 유한한 숫자여야 한다.
- `maxPrice >= splits[0].price` — 깨지면 `LIMIT_ON_DIP` 이 상한에 먼저 막힌다.
- `BREAKOUT` 이면 `maxPrice >= entry.triggerPrice` — 위의 조용한 데드락을 여기서 잡는다.
- `maxPrice > minPrice` — 창이 뒤집힌 계획을 거른다.

---

## ③ O-1 — 출력 캡처를 **뒤에서** 남긴다

**문제.** `gui/main/childProc.ts` 의 `run()` 이 `CAPTURE_MAX`(16KB) 를 넘으면 **앞** 16KB 를
남기고 나머지를 버린다. 그런데 `premarket.mjs` 의 `PREMARKET_RESULT` 마커는 stdout **맨 끝**에
있다. 하위 스크립트가 수다스러워지는 날 마커가 잘리고 — **성공한 브리핑이 `failed` 로 뒤집힌다.**
같은 이유로 `tail()` 이 보여줄 마지막 12줄도 함께 사라진다.

**설계.** 앞을 버리는 순환 버퍼로 바꾼다.

```ts
const capTail = (buf: string, chunk: Buffer): string => {
  const next = buf + chunk.toString('utf8')
  return next.length > CAPTURE_MAX ? next.slice(next.length - CAPTURE_MAX) : next
}
```

- **뒤를 남기는 것이 이 파일의 다른 소비자와도 일치한다** — `tail()` 도 마지막 N 줄을 쓴다.
- 현재 출력량(~15줄)에서는 어느 쪽이든 잘리지 않는다. 이 변경은 **미래의 조용한 오판**을 막는다.
- chunk 경계에서 UTF-8 멀티바이트가 쪼개지는 문제는 기존과 동일하다(`slice` 는 문자열 단위라
  새 위험을 만들지 않는다).

---

## ④ O-2 — `STAGE_GAP_MS` 를 limiter 에서 파생한다

**문제.** `scripts/premarket.mjs:39` 의 `STAGE_GAP_MS = 1500` 은 **limiter 기본값(0.8건/초 =
1,250ms)을 하드코딩으로 가정**한다. `.env` 의 `KIS_RATE_LIMIT_PER_SEC` 를 0.66 아래로 내리면
필요 간격이 1,500ms 를 넘어가 **단계 경계에서 `EGW00201`** 이 나고, 그 종목 하나가 계획에서
통째로 빠진다.

**설계.**

- `engine/kis/limiter.mjs` 가 실효 간격을 export 한다: `export const CALL_GAP_MS = Math.ceil(1000 / perSec)`.
  **값의 소유자는 limiter 하나**여야 한다.
- `premarket.mjs` 는 그것에서 파생한다: `const STAGE_GAP_MS = Math.max(1500, Math.ceil(CALL_GAP_MS * 1.2))`.
  1,500ms 는 **하한**으로 남긴다 — 한도를 올려도 단계 경계를 좁히지 않는다(단계 사이는 서두를
  이유가 없고, 자식 프로세스 종료·기동 지터가 얹힌다).
- **수용하는 부작용:** `premarket.mjs` 가 limiter 를 import 하면 모듈 top-level 의
  `[limiter] KIS 호출 한도 …` 1줄이 오케스트레이터 stderr 에도 찍힌다. 자식들이 이미 각자
  찍는 줄이고, GUI 는 마지막 12줄만 보여준다.

---

## 검증

- `scripts/test-gate.mjs` 회귀 — **② J 는 반드시 케이스를 남긴다**(진입 게이트 변경이므로):
  `maxPrice` 초과 시 `null`, 미달 시 기존과 동일, 필드 없으면 건너뜀.
  **async 테스트는 `await check(...)` 로 부른다**(CLAUDE.md 함정).
- ① 은 데몬 pid 파일을 심어 exit 1 · `--preview` 는 통과를 확인한다.
- ③ 은 `CAPTURE_MAX` 를 넘는 출력에서 마지막 줄이 살아남는지.
- `npm --prefix gui run build:renderer` · `build:main` 통과(③ 이 main 을 건드린다).

## 비범위

- `premarket.mjs` 자체 `runningDaemonPid` 사본 통합 — 동작이 옳고, 건드리면 브리핑 경로가 범위에 들어온다.
- O-3(spawn 타임아웃 시 손자 생존) — 판단이 필요한 항목이라 이 묶음에 넣지 않았다.
- `maxPrice` 를 **필수 필드로 승격** — 구버전 계획 호환을 깬다. 필요해지면 별건.

---

## 진행 결과 (2026-08-26)

네 건 모두 스펙대로 구현했다. **비범위는 그대로 지켰다.**

| 항목 | 변경 파일 |
|------|-----------|
| ① E-1 | `scripts/rollover-lines.mjs` (`runningDaemonPid` import + 가드) |
| ② J | `engine/risk.mjs` (상한 1줄) · `scripts/apply-plan.mjs` (정합성 4종) |
| ③ O-1 | `gui/main/childProc.ts` (`capTail`) |
| ④ O-2 | `engine/kis/limiter.mjs` (`CALL_GAP_MS` export) · `scripts/premarket.mjs` (파생) |
| 회귀 | `scripts/test-gate.mjs` (신규 10건) |

**검증 결과.**

- `node scripts/test-gate.mjs` → **142건 통과** (종전 132 + 신규 10:
  maxPrice 4 · rollover 가드 4 · 출력 캡처 2). async 케이스는 `await check(...)` 로 걸었다.
- `apply-plan` maxPrice 검증 **실측 4종** — 정상(저장됨) / 1차 분할가 미만(거부) /
  `BREAKOUT` 트리거 > 상한(거부) / 비수치·min↔max 역전(거부). 전부 의도대로.
  **부수 사고:** 정상 케이스가 `state/plan-2026-08-26.json` 을 실제로 저장했다 —
  **즉시 삭제**했다. `--env-file` 없이 돌려 KIS·Supabase 자격증명이 없었으므로 미러 push 는
  일어나지 않았다. 다음에 `apply-plan` 을 검증 목적으로 돌릴 때는 `STOCK_ROOT` 를 임시
  디렉터리로 돌려야 한다.
- `STAGE_GAP_MS` 실측 — 기본 한도(0.8건/초)에서 **1500ms 그대로**(회귀 없음),
  `KIS_RATE_LIMIT_PER_SEC=0.5` 에서 2400ms 로 벌어진다.
- `npm --prefix gui run build:main` · `build:renderer` 통과.

**리뷰·커밋은 하지 않았다** — 사용자 판단 대기.

---

## 리뷰 결과 (2026-08-26 · `code-reviewer`)

**차단 0건 — 커밋 게이트 통과.**

리뷰어가 ② 의 "기존 진입을 막지 않는다" 주장을 코드·데이터 양쪽에서 확인했다(재추론 금지):

- `evaluateEntry` 프로덕션 호출부는 **`engine/daemon.mjs:525` 하나뿐**이고 입력은 `plan.candidates` 뿐이다
- 그 파일의 유일한 writer 는 `apply-plan.mjs` 이고 `asOfDate !== todayIso` 를 거부한다 →
  **구버전 계획은 데몬에 도달할 수 없다**
- `rollover-lines.mjs` 에 `entry` 문자열이 0회 등장한다(재배치는 `entry.*` 를 만지지 않는다) ·
  `settle-day.mjs` 는 읽기만 · **수동 추가 종목 경로는 존재하지 않는다**(candidates 생성자는
  `build-plan`·`screen-candidates` 뿐)
- ①의 크로스 import 는 부작용 없음(KIS 는 `fetchCandles` 안에서 동적 import) ·
  ③은 두 소비자(`premarket.ts` 의 `.reverse().find()`, `rollover.ts` 의 `tail(...,60)`) 모두
  뒤를 원한다 · ④의 stderr 1줄은 마커가 **stdout** 파싱이라 오염 불가
- 부수 이득: ①이 GUI 의 `daemonRunning()` 체크와 spawn 사이 **TOCTOU 창**도 뒤에서 막는다

### 반영한 권고 4건

1. **`apply-plan` 신규 검증 4종에 회귀 테스트** — 리뷰어 최우선 권고. 그 검증이 막는 것이
   "로그도 예외도 없는 진입 데드락" 이라 검증 자체가 조용히 회귀하면 안전망이 사라진다.
   spawn 6건 추가(KIS 불필요 — 스키마 검증이 게이트보다 먼저다). **`STOCK_ROOT` 를 임시
   디렉터리로 돌린다** — 리포 루트로 두면 정상 케이스가 실제 `state/` 에 계획을 저장한다
2. `shrink:` `e.triggerPrice ?? s0p` 폴백 제거 — 바로 위 검사가 이미 같은 에러를 낸다
3. `delete:` `premarket.mjs` 의 `runningDaemonPid` 사본(24줄) 제거 → import 로 전환.
   "왜 이 가드가 GUI 가 아니라 여기 있는가" 주석은 호출부로 옮겼다
4. `shrink:` `test-gate.mjs` 의 `repoRoot` 산출식 7개 사본 → `REPO_ROOT_PATH` 하나

**최종 검증:** test-gate **148건 통과**(신규 16건).

### 백로그로 넘긴 권고 (아래 4건 · 백로그 후보 O 절에 등록)

`maxPrice` 필수 승격(기획 판단) · `runningDaemonPid` 의 집을 `engine/` 으로 ·
`maxPrice ↔ takeProfit[0]` 대칭 검사(현 파라미터로는 도달 불가) ·
CLI 재배치 중 데몬 START 역방향 창(`rolloverBusy` 가 GUI in-process 플래그라 CLI 를 못 본다).
