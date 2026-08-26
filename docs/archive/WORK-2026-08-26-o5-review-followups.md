# O-5 — XS 4건 묶음 리뷰가 남긴 권고 4건

**상태:** 완료 (2026-08-26) · **착수:** 2026-08-26 · **출처:** [`WORK-NEXT-backlog.md`](../WORK-NEXT-backlog.md) 후보 O-5
· **선행 작업:** [`archive/WORK-2026-08-26-xs-quartet.md`](../archive/WORK-2026-08-26-xs-quartet.md) (`c7e4097`)

리뷰어가 차단이 아니라고 판단해 넘긴 4건. **넷 중 셋은 XS 지만 ③은 새 잠금이라 S 다.**

---

## ⚠ 착수 조사에서 드러난 것 — ①의 비용은 리뷰어가 본 것보다 크다

리뷰어는 `maxPrice` 필수 승격을 두고 *"`apply-plan` 이 `asOfDate` 를 오늘로 강제하므로 검증
대상은 항상 `build-plan` 산출물이고 그것은 `maxPrice` 를 100% 채운다"* 고 했다. **그 전제가
룰 경로에서는 맞지만 LLM 경로에서는 틀리다.**

- `.claude/agents/trade-strategist.md` 는 **`minPrice` 만 규칙으로 갖는다**(§32 — "`apply-plan.mjs`
  가 이 필드를 필수로 검증하므로 빠뜨리면 계획 전체가 거부된다"). **`maxPrice` 는 한 번도
  언급되지 않는다.**
- 즉 지금 상태로 필수 승격만 하면, **장전 브리핑 트랙이 재개되는 날 `trade-strategist` 가 낸
  계획이 통째로 거부된다.** 브리핑이 보류 중이라 오늘은 아무도 밟지 않는다 — 그래서 더
  위험하다(발현이 몇 주 뒤로 미뤄진 채 원인이 이 커밋에 있다).

**따라서 ①은 "검증 한 줄"이 아니라 세 곳을 함께 고치는 작업이다:** `apply-plan` 검증 ·
`trade-strategist` 프롬프트 · `ARCHITECTURE.md` 계획 스키마. **셋을 쪼개지 않는다.**

---

## ① `entry.maxPrice` 필수 승격 (크기 S — 3파일)

**왜 승격하나.** "구버전 계획 호환" 은 실효가 없다 — `apply-plan.mjs` 가 `asOfDate !== todayIso`
를 거부하므로 검증 대상은 항상 **오늘 만든 계획**이다. 선택 필드로 두면 *"maxPrice 를 빠뜨린
계획"* 이라는 조용한 상태가 영구히 허용되고, 그 계획은 상한 없이 돈다.

- `scripts/apply-plan.mjs` — `minPrice`(L94) 와 같은 형태로 **누락을 거부**한다.
  기존 정합성 4종은 그대로 두고 `!= null` 가드만 필수 검사로 바꾼다.
- `.claude/agents/trade-strategist.md` — `minPrice` 규칙 옆에 `maxPrice` 규칙을 넣는다.
  **값 규칙:** `maxPrice = ceilToTick(진입 기준가 × 1.01)`, 단 `BREAKOUT` 이면 기준가 자리에
  `triggerPrice` 를 쓴다(그러지 않으면 진입 조건과 상한이 동시에 성립하지 않는다).
  자기검증 목록(§50)에도 `entry.splits[0].price ≤ entry.maxPrice` 를 더한다.
- `docs/ARCHITECTURE.md` — 계획 스키마 예시(L227~)에 `minPrice`·`maxPrice` 가 **필수**임을 적는다.
  지금 예시는 `maxPrice` 만 있고 `minPrice` 가 없어 **실제와 반대로 읽힌다.**

## ② `maxPrice ↔ takeProfit[0]` 대칭 검증 (크기 XS)

`minPrice > stopLoss.price` 검사는 있는데 상한 쪽 대칭이 없다. **`maxPrice >= tp1` 이면 진입
즉시 1차 익절이 나간다**(진입가가 이미 익절선 위).

리뷰어는 *"R:R ≥ 1.5 + `maxPrice = ref × 1.01` 조합에서 `tp1Pct ≤ 1%` 가 필요해 현 파라미터로는
도달 불가"* 라며 확신 없이 남겼다. **룰 경로에서는 그 말이 맞다.** 넣는 근거는 다른 데 있다 —
①이 `trade-strategist` 에게 `maxPrice` 를 **직접 만들라고 시키는 순간**, 이 값은 더 이상
`ref × 1.01` 이 아니라 **LLM 이 고른 임의의 수**가 된다. `minPrice` 쪽에 같은 검사를 둔 이유와
정확히 같다.

## ③ CLI 재배치 중 데몬 START 차단 (크기 S · `race:`)

**남은 절반이다.** E-1 이 "데몬 가동 중 재배치" 를 닫았고, 역방향("재배치 중 데몬 기동")은
GUI in-process 플래그 `rolloverBusy` 뿐이라 **`node scripts/rollover-lines.mjs` 를 보지 못한다.**

**설계 — pid 락, `daemon.pid` 와 같은 모양.**

- `rollover-lines.mjs` 가 저장 경로에서 `state/rollover.pid` 에 자기 pid 를 쓰고 **`finally` 로
  지운다.** `--preview` 는 쓰지 않는다(저장하지 않으므로 경합이 없다).
- **stale 은 자동 무시된다** — 읽는 쪽이 `process.kill(pid, 0)` 으로 생존을 확인한다.
  재배치가 크래시로 파일을 남겨도 **다음 날 아침 데몬 기동이 막히지 않는다.** 이 축에서
  fail-closed 는 오답이다(막는 대상이 몇 초짜리 작업인데 대가가 하루치 손절 감시다).
- **write-then-check 로 동시 진입을 막는다.** 두 쪽이 "상대가 없다" 고 동시에 판단하는 창을
  없앤다 — 각자 **자기 락을 먼저 쓰고 나서** 상대를 확인하면 최소 한쪽은 반드시 상대를 본다.
  - `rollover`: `rollover.pid` 쓰기 → `daemon.pid` 확인 → 있으면 자기 락 지우고 exit 1
  - `daemon`: `acquireLock()`(기존 `daemon.pid` 쓰기) → `rollover.pid` 확인 → 있으면 기동 거부
- GUI `checkStartBlocked` 도 같은 파일을 본다(**배너에 실린다** — `buildStatus.startBlocked`
  로 렌더러에 나가므로 사용자가 버튼을 누르기 전에 사유를 본다). **본체는 데몬 쪽**(CLI 로 데몬을 직접 띄우는
  경로까지 막힌다)이고 GUI 는 사용자에게 사유를 보여주는 자리다 — `rolloverBusy` 훅은
  그대로 둔다(GUI 가 스스로 띄운 재배치는 파일 락보다 이 훅이 먼저 참이 된다).

## ④ `runningDaemonPid` 를 `engine/` 으로 (크기 XS)

소비자가 5곳(`rollover-lines`·`premarket`·`track-signals`·`fetch-market-pulse`·`fetch-candles`
자신)인데 집이 "캔들 수집 스크립트" 라 의존 방향이 어색하다. `statePath` 를 소유한 `engine/`
쪽이 맞는 자리다. ③이 **두 번째 pid 락**을 만들기 때문에 이 이전은 겸사가 아니라 선행이다 —
`runningRolloverPid()` 를 또 `fetch-candles.mjs` 에 넣을 수는 없다.

- 신규 `engine/daemonPid.mjs` — `livePid(fileName)` 하나가 본체이고
  `runningDaemonPid()`·`runningRolloverPid()` 는 그 위의 이름이다.
- `fetch-candles.mjs` 의 export 는 **제거한다**(re-export 로 남기면 사본이 둘인 상태와 같다).
  소비자 4곳의 import 경로를 바꾼다.
- `scripts/test-supabase-mirror.mjs:1481` 은 `fetch-candles.mjs` 소스에서 `/runningDaemonPid/`
  를 찾는다 — 호출부가 남으므로 통과하지만, **검사 의도가 "겹침을 피한다" 이므로 확인한다.**

---

## 검증

- `test-gate.mjs` 회귀:
  - ① 누락 거부 + `trade-strategist` 규칙 문서에 `maxPrice` 가 있는지(문자열 검사 — 프롬프트가
    코드보다 조용히 낡는다)
  - ② `maxPrice >= tp1` 거부
  - ③ **write-then-check 순서**를 실제로 잠근다 — rollover 락이 있을 때 데몬 기동 거부 ·
    stale 락(죽은 pid)은 무시 · `--preview` 는 락을 만들지 않음
  - ④ import 경로 회귀(`fetch-candles.mjs` 가 더 이상 export 하지 않는다)
- `node scripts/test-supabase-mirror.mjs` (④가 그 파일의 소스 검사를 건드린다)
- `npm --prefix gui run build:main` · `build:renderer`

## 비범위

- **`rollover.pid` 를 계좌 잠금(`accountLock.mjs`)에 통합** — 그쪽은 "루트가 달라도 같은 계좌면
  하나만" 을 보는 잠금이고, 이건 같은 루트 안의 파일 경합이다. 축이 다르다.
- **`premarket.mjs` 도 같은 락으로 감싸기** — 브리핑은 이미 양방향 가드가 있다(`premarketBusy`
  훅 + 스크립트 자체 데몬 확인). 범위를 넓히지 않는다.
- 장전 브리핑 트랙 재개 — 보류 상태 그대로다. ①은 재개될 때를 위한 **준비**이지 재개가 아니다.

---

## 진행 결과 · 리뷰 (2026-08-26)

### 리뷰 차단 2건 — 둘 다 실질적이었다

1. **`race:` `acquireRolloverLock` 이 살아 있는 남의 락을 덮었다.** GUI 버튼과 CLI 재배치가
   겹치면, 먼저 끝난 쪽의 `release()` 가 소유자 검사를 통과해 파일을 지우고 **아직 도는
   재배치가 무방비**가 된다 — 이 락이 닫으려던 바로 그 창이다. `daemon.mjs` 의 `acquireLock()`
   과 같은 규칙으로 고쳤다(살아 있으면 거부).
2. **`bug:` `BREAKOUT` 에서 기준이 섞였다.** 프롬프트가 `maxPrice` 만 `triggerPrice` 기준으로
   잡게 하고 손절·익절·R:R 은 현재가 기준으로 뒀다. `maxPrice < tp1` 검증 때문에 **트리거가
   현재가 대비 +4.95%(UPTREND)·+2.97%(SIDEWAYS)·+1.98%(CORRECTION) 를 넘으면 계획 전체가
   거부된다** — 돌파 트리거는 통상 그보다 위다. ①이 막으려던 "브리핑 재개일 통째 거부" 가
   `BREAKOUT` 경로로 그대로 남아 있었다.
   → **`BREAKOUT` 의 기준가는 `triggerPrice` 라고 못 박았다**(실제로 살 가격이 기준이다).
   손절폭·익절폭·R:R 이 전부 진입가 기준이어야 계산이 참이 된다. 자기검산에도 항목을 넣었다.

### 함께 반영한 것 (낮은 심각도 · 권고)

- `livePid` 의 `readFileSync` 를 try/catch 로 감쌌다 — `existsSync` 직후 상대가 락을 지우면
  ENOENT 가 던져지는데, **소비자 하나가 데몬 기동 경로**라 그 예외가 곧 기동 실패다
- **락 나이 상한 10분** — Windows 에서 `SIGTERM`·작업 관리자 종료·`childProc.run` 의 timeout 은
  exit 훅을 태우지 않는다(리뷰어 실측). 남은 락은 pid 검사로 보통 무해하지만 **pid 재사용을
  만나면 그날 데몬 기동이 통째로 막힌다.** 재배치는 수초짜리 작업이라 나이로 자른다
- 데몬 거부 메시지에 `state/rollover.pid` 경로를 넣었다(`acquireLock` 과 같은 문구 규칙)
- **파일 락 검사를 `startDaemon` → `checkStartBlocked` 로 옮겼다** — 그 결과가 `buildStatus.startBlocked`
  로 렌더러에 실리므로 **버튼을 누르기 전에 배너로 보인다.** 자동 START 도 같은 게이트를 지난다
- `fetch-candles.mjs` 의 미사용 import·빈 섹션 헤더 제거 · `statePath` 를 `paths.mjs` 에서 직접

### 리뷰어가 확인해 준 것 (재추론 금지)

- **write-then-check 는 성립한다.** 데몬 check 가 rollover write 뒤면 데몬이 보고, 앞이면
  rollover 의 check 가 데몬 write 뒤이므로 rollover 가 본다. **남는 창 없음.**
  단 **양쪽 동시 후퇴**(둘 다 상대를 봄)가 가능하다 — 자동 START 슬롯은 소진되지만 카톡이
  나가고, 재배치 시각(15:40)과 08:50 이 겹치지 않아 실무 영향이 없다.
- **stale fail-open 은 옳은 선택이다** — 막는 대상이 수초, 대가가 하루치 손절 감시다.
- **②는 룰 경로를 거부하지 않는다** — `tp1` 최소가 CORRECTION 3.0% 이고 R:R ≥ 1.5 가
  `tp1Pct ≤ 1%` 조합을 앞서 잘라낸다.
- **④ 잔여 참조·순환 없음** (`daemonPid → state → paths`, 역방향 없음).

### 최종 검증

- `test-gate` **159건 통과** (신규 12건). 락 행위 테스트를 추가했다 — 순서 문자열 검사와 별개로
  **데몬이 실제로 거부하는지**를 `refuseIfRolloverRunning()` 직접 호출로 잠근다
- `test-supabase-mirror` **404건 통과** · GUI `build:main`·`build:renderer` 통과
