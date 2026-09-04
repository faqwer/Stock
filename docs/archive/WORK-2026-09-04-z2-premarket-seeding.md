# 스펙 Z-2 — 08:30 브리핑 파이프라인에 로컬 SSOT 시딩을 태운다

**상태: 승인 대기 (구현 전) · 크기 XS · 등록 근거: 스펙 ④ 최종 재리뷰 권고 W1**
**작성: 2026-09-04 · `trading-planner`**

> ⚠️ 이 문서는 **구현·리뷰·커밋이 끝난 뒤에** `docs/archive/` 로 옮긴다.
> 승인 시점에 옮기지 않는다 (2026-08-31 실패 사례 · CLAUDE.md).

---

## 목적

08:30 브리핑 경로가 `state/strategies.json` 을 **읽기만 하고 아무도 만들지 않아**, ④ 배포 후
데몬이 한 번도 뜨지 않은 아침에 `apply-plan` §8.2 FK 가 그날 계획을 통째로 exit 1 시키는
창을 닫는다.

---

## 판정 결과 (백로그 Z-2 의 ⓐ/ⓑ/ⓒ)

**ⓑ 를 택한다 — 단, 진입점은 `build-plan.mjs` + `core-monthly.mjs` 두 곳이고
`apply-plan.mjs` 는 제외한다.** 릴리스 절차 한 줄(ⓐ)은 잔여 창을 덮는 **보완**으로 함께 넣되,
이것만으로 닫지 않는다.

### 왜 `apply-plan` 이 아닌가 (⚠️ 가장 중요한 판정)

`apply-plan` 에 시딩을 넣으면 **마지막 게이트가 자기 검증 대상을 스스로 만들어 낸다.**
`scripts/test-gate.mjs:5252` 의 **`G-N8b`** 가 그 계약을 이미 잠가 두었다 —
*"strategies 로드 실패는 fail-closed — 계획 검증 불가 (C3)"*. 시딩을 넣으면 이 테스트가
깨지고, 통과시키려면 ④ 가 의도적으로 세운 fail-closed 를 해제해야 한다. **이것은 XS 가 아니라
안전 축 계약 변경이다.** 넣지 않는다.

- 부수 효과로 `apply-plan` 은 pid 락이 없다는 문제도 함께 사라진다 (락을 새로 달지 않는다 —
  "검증은 언제나 돌릴 수 있다" 는 성질을 깨뜨린다).

### 왜 두 곳인가

| 진입점 | 락 | 덮는 경로 | 근거 |
|---|---|---|---|
| `scripts/build-plan.mjs` | **있음** (`acquireBuildPlanLock()` · 700행) | **룰 경로 전체** (오늘의 활성 경로) | 08:30 에 계획 초안을 만드는 유일한 스크립트 |
| `scripts/core-monthly.mjs` | **있음** (799행) | **코어 축은 룰·LLM 양 경로** | **코어 후보는 이 스크립트가 쓴 `cache/factors/latest.json` 없이 존재할 수 없다**(`apply-plan.mjs:588` 이 스냅샷 부재 시 코어를 거부). 즉 이 스크립트는 모든 코어 후보의 인과 상류이고, 워크플로우 C 3번으로 **매 거래일 장후** 돈다 |

두 곳 다 **이미 `acquireBuildPlanLock()` 안**이므로 Z-3 `W5`(CLI 진입점 pid 가드 부재)가
새 진입점에 대해 자동으로 덮인다. 새 락을 만들지 않는다.

### 백로그가 명시한 두 질문에 대한 답

**(1) 이것이 매매 로직의 새 축인가 → 아니다.**
`ensureLocalSeed` 는 **출하 상수의 물질화**이지 판단이 아니다. 값은 마이그레이션 `0006`·`0017`
시딩과 **동일**하고, 존재하는 키는 값이 무엇이든 건드리지 않으며, 채울 것이 0 이면 쓰기 자체를
하지 않는다. 새 조건·새 파라미터·새 분기가 생기지 않는다. 데몬은 부팅 시 1회만
`loadStrategies()`/`loadSettings()` 를 캐시하므로(`daemon.mjs:1462~1463`) 외부 시딩이 파일에 키를
더해도 **그날 장중 매매 파라미터가 흔들리지 않는다** (실측 확인됨).

**(2) 08:30 경로가 상태 파일을 쓰는 것이 스냅샷 규약과 충돌하는가 → 아니다.**
그 경로는 **이미 writer** 다 — `build-plan` 은 `state/plan-draft-<오늘>.json` 을,
`apply-plan` 은 `state/plan-<오늘>.json` 과 `cache/factors/latest.json` 의 `consumedOnDate` 를
쓴다. "08:30 은 읽기 전용" 이라는 규약은 존재한 적이 없다.
단, 아래 불변식으로 못박는다 — **`strategies.json`·`settings.json` 에는 드라이런 파티션이
없다**(팩터 스냅샷과 같은 성격의 공용 SSOT). `--dry-run` 여부와 무관하게 같은 파일을 시딩한다.

---

## 변경 대상

- `scripts/build-plan.mjs` — `acquireBuildPlanLock()` **직후 · `regime.json` 읽기 직전**에
  `ensureLocalSeed(log)` 호출 (import 1줄 + 호출 1줄)
- `scripts/core-monthly.mjs` — 락 획득 **직후 · `maybeMonthlyCoreRefresh()` 호출 직전**에
  `ensureLocalSeed(log)` 호출 (import 1줄 + 호출 1줄)
- `scripts/test-gate.mjs` — 테스트 3건 추가 (`G-Z1`·`G-Z2`·`G-Z3`)
- `docs/COMMANDS.md` — 릴리스 보완 한 줄
- **마이그레이션 불필요** · **스키마 변경 없음** · **`state/` 필드 추가 없음**

**만들지 않는 것:** 새 모듈 · `ensureLocalSeed` 의 새 인자·플래그(`{ only: 'strategies' }` 류) ·
`apply-plan` 용 pid 락 · 시딩 결과를 담는 새 상태 파일 · GUI/데몬 쪽 변경.

---

## 규칙 (결정론적 — 그대로 코드로 옮길 수 있어야 한다)

1. `build-plan.mjs::main()` 에서 `acquireBuildPlanLock()` 이 성공하면 → 곧바로
   `ensureLocalSeed(log)` 를 호출한다. **`state/regime.json` 을 읽기 전이어야 한다.**
2. `core-monthly.mjs::main()` 에서 `acquireBuildPlanLock()` 이 성공하면 → 곧바로
   `ensureLocalSeed(log)` 를 호출한다. **`maybeMonthlyCoreRefresh()` 를 부르기 전이어야 한다**
   (발동 조건 판정보다 **앞**이라 트리거일이 아닌 날에도 시딩이 돈다 — 그것이 이 배치의 목적이다).
3. 두 곳 모두 `log` 는 **stderr** 로 보낸다. 형식: `⚠️ [시딩] <메시지>`.
   `ensureLocalSeed` 가 이미 채운 키 목록을 메시지에 담으므로 **별도 요약 로직을 만들지 않는다.**
4. 반환값 `filled` 가 빈 배열이면 아무것도 출력하지 않는다 (`ensureLocalSeed` 가 이미 그렇게
   동작한다 — 호출자가 조건 분기를 추가하지 않는다).
5. `ensureLocalSeed` 가 **던지면**(= `writeJSON` 의 파일시스템 오류) → 잡지 않는다.
   두 파일 모두 기존 `main().catch` (`build-plan.mjs:1093` · `core-monthly.mjs:835`)가
   메시지 출력 + **exit 1** 을 낸다. **새 try/catch 를 만들지 않는다.**
6. `apply-plan.mjs` 는 **변경하지 않는다.** §8.2 FK 는 지금 그대로 fail-closed 다.
7. `--dry-run` 분기를 만들지 않는다. 드라이런에서도 같은 파일을 시딩한다.

### 실패 시 거동 요약 (질문 C)

| 상황 | 거동 | 결과 |
|---|---|---|
| 누락 키 있음 | 채우고 stderr 에 목록 1줄 | 파이프라인 계속 |
| 채울 것 없음 | 쓰지 않음 · 무출력 | 파이프라인 계속 |
| 파일 파싱 실패 / `strategies` 가 객체 아님 | `ensureLocalSeed` 가 **던지지 않고** 건너뜀 + 경고 | **거동 불변** — `loadStrategies` 가 null → `build-plan` 은 새틀라이트 0건, `apply-plan` 은 계획 거부(`G-N8b`) |
| FS 쓰기 오류 (EACCES 등) | 던짐 → `main().catch` | **fail-closed · exit 1.** 상태 파일을 못 쓰는 환경은 계획 파일도 못 쓴다 |

---

## 불변식

- **`apply-plan` §8.2 FK 는 자기 참조 대상을 만들지 않는다.** `G-N8b` 계약 유지.
- **`ensureLocalSeed` 의 "존재 키 불변" 규약을 건드리지 않는다** (④ §4B · `money:` 축).
  손상값을 시딩이 "고치면" `loadSettings` → `build-plan` → `apply-plan intIn` 3지점 연쇄가
  통째로 무의미해진다.
- **손절 우선 · 손절선 하향 금지 · `DOWNTREND` 신규 진입 금지 — 이 스펙은 전혀 건드리지 않는다.**
- **데몬 부팅 캐시 규약 유지** — 장중에 전략·설정을 다시 읽지 않는다.
- **`strategies.json`·`settings.json` 에 드라이런 파티션을 만들지 않는다.**
- **pid 락 판독 소유자는 `engine/daemonPid.mjs` 하나다** — 사본 금지.

---

## 잔여 위험 (수용 · 명시)

1. **LLM 브리핑 경로의 새틀라이트 축은 덮이지 않는다.** `trade-strategist` 가 초안을 직접 쓰는
   경로에는 08:30 스크립트가 없다. **코어 축은 `core-monthly` 가 인과 상류라 덮인다.**
   → **브리핑 트랙 재개 시 `Z-6` 에서 함께 판정한다**(워크플로우 A 에 step 0 을 둘지,
   프롬프트에 넣을지). 트랙이 보류인 지금 코드로 덮지 않는다.
2. **④급 스키마 추가를 "장후 정산 이후 · 다음 아침 브리핑 이전" 에 배포하면** 그 하루는 여전히
   창이 열려 있다. 다음 데몬 부팅 또는 장후 정산 1회로 자가 치유된다.
   → **릴리스 보완 한 줄**로 덮는다: *"로컬 SSOT 키 집합을 바꾼 배포 직후에는
   `node scripts/seed-strategies.mjs` 를 1회 돌린다."* (`docs/COMMANDS.md`)

---

## Z-3 `W2` 와의 관계 — **분리 가능 · 이 스펙 범위 밖 (Z-3 유지)**

`W2` 는 `multiShapeDefaults` 가 **단수·복수 매핑 키가 둘 다 없는** `settings.json` 에
`default-*` 를 심어, ④ §4.2 가 fail-closed 로 적어 둔 자리를 출하 기본 매매로 되돌리는 문제다.
Z-2 를 ⓑ 로 닫으면 시딩 호출점이 늘어나므로 함께 판정해야 하는지 검토했다. **결론: 분리한다.**

1. **Z-2 가 그 거동을 만들지 않는다.** 데몬 부팅 호출점(`daemon.mjs:1458`)이 이미 같은 시딩을
   하고 **매 거래일 08:50 에 돈다.** Z-2 는 같은 쓰기를 20분 앞당길 뿐이다.
2. **파일의 최종 상태가 동일하다.** 시딩하든 안 하든 그날 08:50 데몬 부팅이 같은 값을 심는다.
   차이는 **그날 하루의 신규 진입 유무** 하나로 국한된다.
3. **도달 조건이 좁다.** 단수 3개·복수 3개를 **모두** 지운 `settings.json` 이어야 하는데,
   시딩·마이그레이션 어느 쪽도 그런 파일을 만들지 않는다 (손편집 경로뿐).
4. **제대로 고치려면 `ensureFile` 의 "신규 파일 기본값" 과 "기존 파일 보강 기본값" 을 분리해야
   한다.** `SETTINGS` 스프레드가 단수 키까지 채우므로 `multiShapeDefaults` 만 고쳐서는 닫히지
   않는다. 이는 §4.2 의미 변경이고 **데몬 부팅 경로에 직접 닿는 안전 축 판정**이라
   XS 스펙에 얹지 않는다.

**대신 이 스펙이 하는 것:** 규칙 3 으로 **채운 키 목록을 stderr 에 노출**시킨다. 매핑 키가
채워진 사실이 브리핑 트랜스크립트에 남으므로 `W2` 가 조용히 넓어지지 않는다.
**`W2` 를 "안전 방향" 으로 임의 판정하지 않는다 — Z-3 에 그대로 둔다.**

---

## 토큰 영향

**LLM 호출 증감: +0회/일.** 순수 시딩(파일 I/O)이다. KIS 호출도 0 (시딩은 네트워크를 쓰지 않는다).
장중 tick 경로 무변경.

---

## 배정

| # | 작업 | 담당 | 성공조건 |
|---|---|---|---|
| 1 | `build-plan.mjs`·`core-monthly.mjs` 에 `ensureLocalSeed` 호출 (규칙 1~5·7) | `trading-engineer` | 두 파일 합계 diff 가 **import 2줄 + 호출 2줄 + 로그 표현** 안에 든다. `apply-plan.mjs` diff 0줄 |
| 2 | `docs/COMMANDS.md` 릴리스 보완 한 줄 (잔여 위험 2) | `trading-engineer` | 명령 원문 포함 · 조건("로컬 SSOT 키 집합을 바꾼 배포 직후") 명시 |
| 3 | `test-gate.mjs` 테스트 3건 (아래 D) | `trading-engineer` | 3건 ✅ + **기존 `G-N8b`·`G-N30`·`G-N31`·`G-N28` 무수정 통과** |
| 4 | 구현 리뷰 | `code-reviewer` | 차단 0건. **특히 확인**: `apply-plan` 이 시딩하지 않는가 · 시딩이 락 안쪽인가 · `ensureLocalSeed` 본체·시그니처가 무변경인가 |
| 5 | 커밋 (사용자 요청 시) | `git-release-manager` | `state/`·`cache/`·`.env` 미포함 |

**대시보드 변경 없음** — `dashboard-designer` 배정 없음. GUI 변경 없음(웹 화면을 늘리지 않으므로
"GUI ⊇ 웹" 규칙에 걸리지 않는다).

---

## 검증 방법 (D)

### 회귀 테스트 3건 — 전부 `scripts/test-gate.mjs`

> ⚠️ 성공조건이 본문과 어긋나면 테스트가 결함을 되살리는 구현을 요구한다 (④ `G-N23` 사례).
> 아래 조건은 위 "규칙" 절과 1:1 이다.
> ⚠️ async 테스트는 **`await check(...)`** 로 부른다. 아래 3건은 `spawnSync` 라 동기다.

**`G-Z1` ★★ — `build-plan` 이 KIS 이전에 시딩한다**
- 임시 `STOCK_ROOT` (빈 디렉터리 · `state/` 를 **미리 만들지 않는다**).
- `node scripts/build-plan.mjs --candidates <존재하지 않는 경로>` 를 `spawnSync`.
- 성공조건:
  1. `status === 1` 이고 출력에 `/regime\.json/` — **KIS 에 닿기 전에 멈췄다는 증거**
     (여기서 멈추지 않으면 테스트가 실계좌 호출을 낸다).
  2. `<root>/state/strategies.json` 이 **존재**하고 `strategies['core-monthly-factor']` 가
     `SEED_STRATEGIES['core-monthly-factor']` 와 **깊은 동등**.
  3. `<root>/state/settings.json` 이 존재.
- 구현 메모: 락은 `STOCK_ROOT` 기준이라 임시 루트에서 격리된다(실제 데몬과 경합하지 않는다) —
  **착수 시 실측 확인.** 모듈 로드 시점에 KIS 환경변수를 요구해 spawn 이 죽으면 더미 값을
  `env` 로 넣는다(어차피 호출에 도달하지 않는다).

**`G-Z2` ★★ — `core-monthly` 는 발동 조건이 아니어도 시딩한다**
- 임시 `STOCK_ROOT` 에 `cache/factors/latest.json` 을 **이번 달 `monthKey`** 로 심어
  발동 조건을 확정적으로 미충족(no-op)으로 만든다.
- `node scripts/core-monthly.mjs` 를 `spawnSync`.
- 성공조건:
  1. `status === 0` 이고 출력에 `/발동 조건 미충족/`.
  2. `<root>/state/strategies.json` 의 `core-monthly-factor` 가 심겨 있다.
- ⚠️ **하드 제약**: 이 테스트가 `maybeMonthlyCoreRefresh` 의 due 분기에 들어갈 가능성이 조금이라도
  남으면(= 594회 KIS 소비 위험) **테스트를 만들지 말고**, 대신 `core-monthly.mjs` 소스에서
  `ensureLocalSeed` 호출 인덱스 < `maybeMonthlyCoreRefresh` 호출 인덱스 를 단언하는
  순서 grep 테스트로 대체한다(`G-N34`·`5122행` 과 같은 방식).

**`G-Z3` ★★ — `apply-plan` 은 여전히 시딩하지 않는다 (마지막 게이트 보존)**
- 기존 `runApply` 계열 하네스 재사용. `seedStrategiesFile(root, <core-monthly-factor 를 뺀
  SEED_STRATEGIES>)` + `forcedCorePlan()` + 정합 스냅샷.
- 성공조건:
  1. `status !== 0` 이고 출력에 `/strategies 에 없음: core-monthly-factor/`.
  2. `state/plan-<오늘>.json` **미생성**.
  3. 실행 후 `state/strategies.json` 에 `core-monthly-factor` 가 **여전히 없다**
     (= apply-plan 이 자기 검증 대상을 만들지 않았다).
- 이 테스트가 Z-2 를 "apply-plan 에 시딩을 넣어" 닫는 미래의 수정을 차단한다.

### 수동 확인 1회

```
# ⚠️ STOCK_ROOT 를 임시 디렉터리로 돌린다 (실 state/ 를 건드리지 않게)
STOCK_ROOT=<임시> node --env-file=.env scripts/core-monthly.mjs
```
→ `발동 조건 미충족` 로 끝나면서 `<임시>/state/strategies.json` 이 생기고
`⚠️ [시딩] ...` 한 줄이 stderr 에 남는지 본다.

---

## 범위 밖 (미루는 것 · 소유자 명시)

| 항목 | 소유 |
|---|---|
| `W2` — 매핑 키 부재 시 fail-closed vs 출하 기본 (§4.2 의미 판정) | **Z-3** (별도 스펙) |
| `W3` — 단수 키 역방향 채움 → 미러 표시 불일치 | **Z-3** (표시 축 · Z-1 과 같은 자리) |
| `W4` — `ensureFile` catch 의 EACCES 진단 문구 | **Z-3** |
| `W5` — CLI 진입점 pid 가드 (이 스펙의 두 진입점은 이미 락 안) | **Z-3** (잔여: `seed-strategies.mjs` 자체 CLI) |
| LLM 브리핑 경로의 새틀라이트 축 시딩 | **Z-6** (브리핑 재개 시) |
| ④ 테스트 강도 보강 (`G-N28`·`G-N34`) | **Z-4** |
| `ARCHITECTURE.md` §4.2 계획 스키마 블록 | **Z-5** |
| 미러/웹의 배열 컬럼 표시 | **Z-1** |

---

## 면책

본 문서는 모의투자 자동화 시스템의 내부 설계 문서이며 투자 자문이 아니다.
모의투자 성과는 실거래 성과를 보장하지 않는다.
