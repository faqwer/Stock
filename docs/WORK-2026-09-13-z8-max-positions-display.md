# Z-8 — 카드의 "최대 보유" 가 국면 상한이 아니라 전략 정원을 편다

> **상태: 승인 대기 (1회차)** · 등록 2026-09-13(`Z-1` `db77bb0` 에서 갈라짐) · 크기 S
> **표시 축 · 매매 판정 0줄 · 마이그레이션 0건**
> 선행: [`archive/WORK-2026-09-13-z1-multi-strategy-display.md`](archive/WORK-2026-09-13-z1-multi-strategy-display.md)(가드 형태·게이트 규약을 그대로 상속한다)

---

## §1. 목적

두 화면의 운용 원칙 카드가 **전략 정원**(`strategies[key].max_positions`)을 *"최대 보유 N종목"* 으로
쓴다. 데몬이 진입을 막는 값은 **국면 동시보유 상한**(`settings.<regime>_max_positions`)이고 화면
어디에도 없다. `Z-1` 로 한 국면이 여러 행이 되면서 이 문장은 **3행이 각각 "최대 보유 5종목" 을
말하는데 실제 상한은 5** 인 상태가 됐다 — 화면이 15종목까지 산다고 읽힌다.

**두 숫자를 각자 제 이름으로 부르게 하고, 없던 국면 상한을 미러에 실어 화면에 낸다.**

---

## §2. 전제 — 착수 전 실측 (2026-09-13 · 이 세션에서 완료)

백로그가 요구한 *"`strategy.max_positions` 런타임 소비처 실측"* 의 결과다. **재실측하지 마라
(같은 grep 을 반복하지 마라).** 아래가 틀렸다고 판단되는 순간에만 다시 연다.

| # | 사실 | 근거 |
|---|------|------|
| 1 | **전략 정원은 살아 있다** — 후보를 전략에 배정할 때의 잔여 정원이다. 정원이 없으면 첫 전략이 전 후보를 먹고 배열 2번째 이후가 매매에 도달하지 않는다 | `scripts/build-plan.mjs::assignByPriority:797` |
| 2 | 실효 부등식 경고(앞선 전략 정원 합 ≥ 국면 상한)는 **이미 stderr 에 있다**. 출하 기본값(정원 5 · 상한 5)이 정확히 그 상태 | `build-plan.mjs::effectiveQuotaWarning:847` |
| 3 | 전략 정원은 `strategyToParams` → `plan.candidates[].params` → `rollover-lines` 로도 흐른다 | `engine/state.mjs:176` · `build-plan.mjs:1247` · `rollover-lines.mjs:206` |
| 4 | **국면 동시보유 상한이 진입을 막는 값이다.** `regimeMaxPositions` 가 `strategyToParams` 의 값을 **덮어쓴다** | `state.mjs::resolveActiveStrategies:271` → `daemon.mjs:449` → `risk.mjs:320` |
| 5 | 그 판정의 피제수는 **계좌 전체 보유 수**다(`positions.length` · 코어 포함 · 국면별로 세지 않는다) | `daemon.mjs:672` `positionsCount: positionsData.positions.length` |
| 6 | 두 카드가 동일하게 `<Param label="최대 보유" value={`${s.max_positions}종목`} />` — `s` 는 **전략 행**이다. 국면 상한은 두 화면 어디에도 없다 | `frontend/.../OperatingRulesCard.tsx:135` · `gui/renderer/.../OperatingRulesCard.tsx:148` |
| 7 | 행 조립은 **동명 사본 2벌**(`buildRuleRows`)이고 `RuleRow` 는 flat 하다. 국면 단위 값을 실을 자리가 없다 | `frontend/src/lib/operatingRules.ts` · `gui/renderer/src/shared/lib/operatingRules.ts` |
| 8 | 미러 `settingsRow` 가 싣는 것: 단수 키 3 + (v17+) 배열 3 + (v15+) `core_pct`·`satellite_pct` + `updated_at`. **`<regime>_max_positions`·`<regime>_exposure_pct` 6컬럼은 push 하지 않는다** | `engine/mirror/map.mjs:329~432` |
| 9 | DB 는 **6컬럼을 이미 갖고 있다** — `not null` · default(5/3/2 · 100) · CHECK(`>= 0` · `0~100`). 컬럼 타입은 **`int`(int4)** | `supabase/migrations/0017_multi_strategy_settings.sql:18~77` |
| 10 | 두 쿼리 모두 `select=*` — **쿼리 변경 0줄**, 타입만 넓히면 값이 그대로 흐른다 | `frontend/src/hooks/useOperatingRules.ts:30` · `gui/main/operatingRules.ts:61,76` |
| 11 | **`loadSettings` 는 부재만 승계하고 손상은 고치지 않는다** — `"150"`·`3.5`·`-1` 이 그대로 데몬 메모리에 남고 그 객체가 미러로 간다 | `state.mjs::intOrKeep:147~156` (④ §4.2 · `money:`) |
| 12 | GUI 전략 탭은 국면 상한을 **정수 ≥ 0 이면 무조건 저장한다**(상한 없음). `10000000000` 저장이 가능하다 | `StrategiesView.tsx:207` |
| 13 | 실효 부등식 경고는 **GUI 전략 탭에도 이미 있다**(편집 카드 안 `capWarning`) | `StrategiesView.tsx:227,650` |
| 14 | `settings.<regime>_exposure_pct` 는 두 카드 어디에도 없다. `regimeExposurePct` 는 데몬만 쓴다 | (실측) |
| 15 | 기준선: `test-gate` **439** · `test-operating-rules` **22**(웹↔GUI `deepEqual` 포함). 후자에 **전 행 객체를 `deepEqual` 하는 케이스는 없다** → `RuleRow` 필드 추가로 기존 22건은 깨지지 않는다 | `scripts/test-operating-rules.mjs` |
| 16 | `test-supabase-mirror.mjs` 에도 `settingsRow` 의 **키 집합 단언이 없다** → 컬럼 추가로 깨지지 않는다 | `test-supabase-mirror.mjs:126~177` |

> ⚠️ **백로그 문면("카드가 국면 상한이 아니라 전략 행 값을 편다")은 반만 맞다.** 두 숫자가
> **다 살아 있고 축이 다르다.** 전략 정원을 지우거나 국면 상한으로 대체하는 방향은 **오답이다** —
> 지우면 `Z-1` 이 편 배열의 2번째 이후 전략이 매매에서 사라진다(전제 1).

---

## §3. 판정

### ⓐ 카드가 무엇을 어떻게 말하는가 — **라벨 정정 + 국면 상한을 국면당 1회**

| 판정 | 내용 |
|------|------|
| **ⓐ-1 라벨 정정** | 전략 행의 `최대 보유` → **`전략 정원`**. 값 표기(`N종목`)는 그대로 |
| **ⓐ-2 국면 상한 노출** | 그 국면의 **첫 행에만** `국면 동시보유 상한 N종목` 을 낸다 |
| **ⓐ-3 구조 변경 범위** | `RuleRow` 에 **필드 2개**(`regimeCap`·`isRegimeHead`)만 더한다. **⛔ 그룹 배열(`RuleGroup[]`)로 바꾸지 마라** |
| **ⓐ-4 용어** | 엔진 주석(`daemon.mjs:448`)이 이미 쓰는 **"국면 동시보유 상한" · "전략 정원"** 을 그대로 쓴다 |

**근거.**

- **왜 국면당 1회인가.** 같은 값을 3행에 반복하면 그것이 다시 *행 단위 숫자*로 읽힌다 — 이
  스펙이 없애려는 바로 그 오독이다. 국면 단위 사실은 국면에 **한 번** 나와야 한다.
- **왜 그룹 배열이 아닌가.** 그룹으로 바꾸면 두 트리의 `buildRuleRows` 반환 타입 · 두 카드의
  렌더 루프 · CSS · 기존 22건 테스트가 전부 따라 움직인다(전제 15). 얻는 것은 같은 화면이다.
  **`isRegimeHead` 는 그 그룹핑을 순수 함수 안에 1줄로 접은 것**이고, 그래야
  *"⛔ 렌더러에서 조립하지 마라 — 두 트리가 갈라진다"*(`rowKey` 선례)를 지킨다.
  ⛔ **카드에서 `rows[i-1].regime !== row.regime` 로 유도하지 마라** — 사본이 2벌 생긴다.
- **왜 라벨을 고치는 것으로 끝내지 않는가.** 웹에는 국면 상한을 볼 수 있는 화면이 **하나도
  없다**(GUI 는 전략 탭에 있다 · 전제 13). 카드 제목이 "운용 원칙" 인데 진입을 막는 실제 숫자가
  빠져 있다.

### ⓑ 미러가 싣는 컬럼 — **`max_positions` 3컬럼만. `exposure_pct` 는 비범위**

**판정: 3컬럼.** 백로그 원문(6컬럼)을 좁힌다.

- 미러는 **표시 채널**이다. 화면이 읽지 않는 컬럼을 push 하는 것은 payload 와 **가드 표면**만
  늘리고 사용자 가치가 0이다(사다리 1번). DB 는 0017 default 로 이미 값이 채워져 있어
  "비어 보이는 자리" 도 생기지 않는다.
- `Z-8` 이 등록된 결함은 **`max_positions` 의 거짓 라벨** 하나다. `exposure_pct` 에는 대응하는
  거짓 표시가 **없다**(카드가 언급하지 않는다 · 전제 14).
- **재개 조건:** 사용자가 웹에서 국면 노출 상한을 보고 싶다고 말할 때. 그때는 이 스펙이 만든
  가드 루프에 컬럼 3개와 `0 ≤ v ≤ 100` 판정을 더하는 작업이고, 형태가 이미 있어 XS 다.

### ⓒ 미러 가드 — **컬럼 단위 생략 · 버전 게이트 재사용 · 손상은 고치지 않는다**

**판정: `Z-1` 의 가드 형태를 그대로 상속한다.** 다만 축이 하나 다르다 — 여기에는 FK·전략 맵
의존이 **없다**(판정이 값 자체로 닫힌다).

- **생략의 대가는 0이다.** 컬럼이 `not null` + default 라 **어떤 경우에도 DB 의 옛 값을 지울 수
  없다.** 안 보내면 DB 는 직전 값(또는 default)을 그대로 갖는다 = 화면이 옛 값에서 멈출 뿐이고,
  그 사실은 카드 각주("데몬이 마지막으로 기동할 때 읽은 값")가 이미 말한다.
- **보내면 던진다.** `-1` → 0017 `nonneg` CHECK(23514) · `"abc"`·`3.5` → 400/22P02 ·
  `2147483648` → int4 overflow(22003). **`settings` 는 drain 맨 앞이라** 하나라도 던지면 그 아래
  `positions`·`orders`·`fills` 가 **세션 내내 멈춘다**(하트비트는 초록이라 경보도 없다).
  → **"안 보내면 안 던진다" 가 성립하므로 컬럼 단위 생략이 정답이다.**
- ⛔ **행 전체 스킵 금지** — 배열·`core_pct`·단수 키·`updated_at` 까지 함께 언다(`Z-1` 과 동일).
- ⛔ **clamp·기본값 대체 금지** — 손상값을 5/3/2 나 0 으로 바꾸면 사용자가 넣지 않은 숫자가
  화면에 사실로 뜬다. **`loadSettings` 가 손상을 고치지 않는 이유**(전제 11)와 같은 축이고,
  중간에 세탁이 하나 들어가면 그 연쇄가 통째로 무의미해진다.
- ⛔ **DB CHECK 신설·`DROP COLUMN` 금지 · 마이그레이션 0건**(0018 유지).
- **버전 게이트는 `MULTI_STRATEGY_SCHEMA_VERSION`(=17) 을 재사용한다** — 같은 0017 이 만든
  컬럼이다. ⛔ 새 상수를 만들지 마라.

### ⓓ 실효 부등식(정원 합 ≥ 국면 상한)을 화면에 낼 것인가 — **아니다 (비범위)**

**판정: 카드에 계산을 넣지 않는다.** 대신 **각주 한 문장**으로 규칙만 말한다(§4-C 3).

- 이 경고는 **편집 시점의 안내**다. 소유자는 고칠 수 있는 자리(GUI 전략 탭 `capWarning` ·
  전제 13)와 계획 편성(stderr · 전제 2) 둘이다. 읽기 전용 카드에 넣으면 **같은 부등식의 사본이
  두 트리에 하나씩 더 생겨 총 4벌**이 되고, 어느 것도 원천이 아니다.
- 카드는 이 스펙 뒤에 **두 피연산자를 자연스러운 읽기 순서로 다 보여준다**(국면 상한 → 전략
  정원들). 계산 없이도 사용자가 본다.
- `missing` 행이 섞이면 정원 합을 **알 수 없다**(그 전략 행이 DB 에 없다). 카드가 헤지 문구를
  달아야 하는데, 그 값은 경고가 주는 값보다 작다.
- **재개 조건:** 사용자가 "웹에서 뒤쪽 전략이 잘리는 걸 몰랐다" 고 말할 때. 그때는 부등식을
  **공유 순수 모듈(두 트리 1벌씩)** 에 넣고 동형 단언으로 잠근다.

### ⓔ 게이트 — `test-gate` **439 → 441** · `test-operating-rules` **22 → 28**

§8 이 성공조건과 역주입 절차를 소유한다. 요약: 신규 `G-Z10`(미러 값·버전·생략) ·
`G-Z11`(표시층 배선 + 두 카드 문구 동형) · `test-operating-rules` +6건.
**역주입 판정은 `spawnSync(...).status !== 0` 하나다** — ⛔ 테스트 이름·출력 문자열 grep 금지.

---

## §4. 규칙 (결정론적 — 그대로 코드로 옮길 수 있어야 한다)

### §4-A. 미러 (`engine/mirror/map.mjs::settingsRow`)

1. `schemaVersion < MULTI_STRATEGY_SCHEMA_VERSION`(17)이면 **3컬럼 키 자체를 payload 에 넣지
   않는다**(PGRST204 방지). 버전 인자가 없으면(기본 0) 역시 넣지 않는다.
2. v17 이상이면 `uptrend`·`sideways`·`correction` 각각에 대해 `settings[`${p}_max_positions`]` 를
   본다. 아래 판정을 **전부** 통과할 때만 그 컬럼을 싣는다:
   - `Number.isInteger(v)` — `"150"`·`'5'`·`3.5`·`NaN`·`null`·`undefined`·`true`·`[]`·`{}` 는 전부 탈락
   - `v >= 0` — 0017 `nonneg` CHECK 를 그대로 뒤집은 판정
   - `v <= 2147483647` — 컬럼이 int4 다. 넘기면 DB 가 22003 으로 던진다(전제 12 로 **도달 가능한
     경로다** — 손편집이 아니어도 GUI 가 저장한다)
3. 탈락하면 **그 컬럼만 생략**하고 `log?.(...)` 로 **1줄** 남긴다. 문구 규약:
   `` `settings.${field} 컬럼 생략 — ${사유} (표시 축 · 매매 무관 · GUI 전략 탭에서 고치면 해소)` ``
4. **행은 언제나 살아 있다.** 단수 키·배열 컬럼·`core_pct`·`satellite_pct`·`updated_at` 은
   이 판정의 영향을 받지 않는다.
5. **값을 고치지 않는다.** 통과한 값은 그대로 싣는다 — `101`·`150` 도 싣는다(그 값이 지금
   데몬 메모리에 있는 값이고 `risk.mjs` 가 실제로 쓰는 값이다 · 전제 11). 거부는 마지막
   게이트(`apply-plan` 의 `intIn`)가 한다. ⛔ 여기서 범위 정책을 재발명하지 마라 — 이 층의
   판정 기준은 **"DB 가 받아들이는가" 하나**다.
6. 호출부(`engine/mirror/index.mjs`)는 **변경 없다** — 이미 `settingsRow(settings, state.schemaVersion, strategies)` 로 부른다.

### §4-B. 표시층 순수 함수 (`operatingRules.ts` **2벌 · 동형**)

1. `RuleRow` 에 필드 2개를 더한다.
   ```ts
   /** 국면 동시보유 상한 (`settings.<regime>_max_positions`). 없거나 손상이면 null. */
   regimeCap: number | null
   /** 이 국면의 첫 행. 상한을 국면당 1회만 그리기 위한 표시. ⛔ 렌더러에서 유도하지 마라. */
   isRegimeHead: boolean
   ```
2. 국면 → 컬럼 이름 맵을 `MAPPING_COLUMN` 과 같은 형태로 둔다
   (`UPTREND: 'uptrend_max_positions'` 3건 · **DOWNTREND 는 없다**).
3. `regimeCap` 판정: `Number.isInteger(v) && v >= 0 ? v : null`.
   `DOWNTREND`·`settings === null`·컬럼 부재·손상은 전부 **`null`**.
   ⛔ `Number(v) || 0` 세탁 금지 · ⛔ 기본값(5/3/2) 대체 금지 — **`0` 은 유효값이다**
   (그 국면 신규 진입 정지 · falsy 로 떨구면 화면이 상한을 숨긴다).
4. `isRegimeHead` 는 **그 국면이 낸 행 배열의 index 0** 에만 `true`. 국면마다 정확히 1건이고,
   `unmapped`·`missing`·`no-entry` 행도 그 국면의 첫 행이면 `true` 다.
5. 나머지 동작(배열 순서 보존 · `isActive` 국면 단위 판정 · `missing`/`unmapped` 분기)은
   **변경 없다**.

### §4-C. 카드 (`OperatingRulesCard.tsx` **2벌** + CSS 2벌)

1. **라벨 정정** — `<Param label="전략 정원" value={`${s.max_positions}종목`} />`.
   ⛔ `Param` 에 `title` prop 을 더하지 마라(설명의 소유자는 각주다).
2. **국면 상한 줄** — `RuleRowItem` 안, `rowHead` **아래 · 본문(`RuleBodyView`) 위**에,
   `row.isRegimeHead && row.regimeCap != null` 일 때만 그린다. **두 트리 바이트 동일**:
   - 본문: `국면 동시보유 상한 {N}종목`
   - `title`: `이 국면일 때 계좌 전체 보유 종목 수가 이 값에 도달하면 신규 진입이 멈춥니다 (코어 포함)`
   - `null` 이면 **아무것도 그리지 않는다**(⛔ "확인 불가"·"—" 같은 자리 채우기 금지 —
     0017 미적용 DB 에서 헛경고가 뜬다).
3. **각주 1문장 추가** — 기존 `styles.note` 문단 **끝**에 붙인다. **두 트리 바이트 동일**
   (기존 문장은 트리별로 다르게 남는다 — GUI 는 "상단 전략 화면", 웹은 "PC 의 GUI"):
   > 전략 정원은 그 전략 하나에 배정되는 종목 수이고, 국면 동시보유 상한은 그 국면일 때 계좌 전체의 보유 종목 수 상한입니다 — 정원의 합이 상한보다 커도 상한에 도달하면 신규 진입이 멈춥니다.
4. CSS — 새 클래스 `.regimeCap` 1개씩. **웹은 `var(--space-*)` 토큰 · GUI 는 rem 직접 값**
   (GUI 에는 `--space-*` 가 없다 · CLAUDE.md 함정). 색은 두 트리 모두 기존 토큰만 쓴다.
5. 타입 3곳을 넓힌다(값 흐름은 `select=*` 라 이미 온다 · 전제 10):
   `frontend/src/lib/types.ts::Settings` · `gui/renderer/src/types/daemon.d.ts::OperatingRulesSettings` ·
   `gui/main/operatingRules.ts::SettingsRow` 에 `<regime>_max_positions: number | null` 3필드.
   ⛔ 쿼리 문자열을 건드리지 마라.

---

## §5. 불변식

- **매매 판정 0줄** — `engine/risk.mjs`·`daemon.mjs` 진입 판정·`build-plan` 배정 로직 무수정.
- **전략 정원은 화면에서 사라지지 않는다** — 이름만 바뀐다(전제 1: 지우면 배열 2번째 이후가 죽는다).
- **마이그레이션 0건 · 0018 유지** · ⛔ CHECK 신설 · ⛔ `DROP COLUMN`.
- **표시층은 옛 단수 키(`<regime>_strategy_key`)를 읽지 않는다** (`G-Z9` 가 3트리 전역을 잰다).
- **배지 문구는 국면을 주장하지 않는다** — "지금 사용 중" 유지(`test-operating-rules` `C4b`).
- **미러 가드는 컬럼 단위 생략이다** — 행 전체 스킵으로 되돌리지 않는다.
- **두 트리 동형** — `buildRuleRows` 출력은 `deepEqual` 로 같고, 새 문구 3종은 바이트 동일.
- **값을 고치지 않는다** — clamp·기본값 대체·`|| 0` 세탁 전면 금지.

---

## §6. 비범위 (명시적으로 하지 않는 것)

| 항목 | 이유 |
|------|------|
| `<regime>_exposure_pct` 3컬럼 push·표시 | 판정 ⓑ — 읽는 화면이 없다 |
| 실효 부등식 경고를 카드에 표시 | 판정 ⓓ — 사본 4벌 · 소유자 부재 |
| `RuleRow[]` → `RuleGroup[]` 구조 전환 | 판정 ⓐ-3 — 같은 화면에 비용만 |
| DB CHECK·마이그레이션·컬럼 삭제 | CLAUDE.md 최상단 ⛔ |
| GUI 전략 탭(`StrategiesView`) 변경 | 국면 상한을 이미 편집·경고까지 한다(전제 13) |
| `strategy.max_positions` 소비 경로 수정 | 전제 1·3 — 살아 있는 매매 축이다 |
| 하트비트·`active_strategy_key` 축 | `Z-1` 이 닫았다 |

---

## §7. 변경 파일 · 예상 diff

| 파일 | 내용 | 예상 |
|------|------|------|
| `engine/mirror/map.mjs` | `settingsRow` 에 상한 3컬럼 블록(§4-A) | +25 (주석 포함) |
| `frontend/src/lib/operatingRules.ts` | `RuleRow` +2필드 · `CAP_COLUMN` · `row()` 인자 | +25 |
| `gui/renderer/src/shared/lib/operatingRules.ts` | 위와 **동형** | +25 |
| `frontend/src/components/OperatingRulesCard.tsx` | 라벨 · 상한 줄 · 각주 | +12 |
| `gui/renderer/src/shared/components/OperatingRulesCard.tsx` | 위와 **문구 동일** | +12 |
| `frontend/src/components/OperatingRulesCard.module.css` | `.regimeCap`(토큰) | +8 |
| `gui/renderer/src/shared/components/OperatingRulesCard.module.css` | `.regimeCap`(rem 직접값) | +8 |
| `frontend/src/lib/types.ts` | `Settings` +3 | +6 |
| `gui/renderer/src/types/daemon.d.ts` | `OperatingRulesSettings` +3 | +6 |
| `gui/main/operatingRules.ts` | `SettingsRow` +3 | +5 |
| `scripts/test-gate.mjs` | `G-Z10`·`G-Z11` | +90 |
| `scripts/test-operating-rules.mjs` | 픽스처 +3필드 · 신규 6건 | +80 |

**합계 약 +300줄(테스트 절반) · 마이그레이션 0 · 쿼리 0 · 매매 판정 0.**

---

## §8. 게이트

### 8.1 `scripts/test-gate.mjs` — 439 → **441**

**`G-Z10` ★★ 미러가 국면 동시보유 상한을 싣는다 — 버전 가드 + 컬럼 단위 생략 (Z-8 §4-A)**
픽스처는 `SEED_SETTINGS`(이미 `_max_positions` 3필드를 갖는다 · 전제와 동일).

| 축 | 성공조건 |
|----|----------|
| ⓐ | `settingsRow(base, 16)` 에 3키가 **없다** · 버전 인자 누락 시에도 없다 |
| ⓑ | `settingsRow(base, 17)` 이 로컬 값을 **그대로** 싣는다(값 단언) |
| ⓒ | **`0` 이 실린다** — falsy 로 떨구지 않는다(그 국면 진입 정지라는 유효한 설정) |
| ⓓ | 손상값 각각(`"150"`·`'5'`·`3.5`·`-1`·`NaN`·`null`·`undefined`·`true`·`[]`·`{}`·`2147483648`)에서 **그 컬럼만** 빠지고, 행·다른 두 상한 컬럼·배열 컬럼·단수 키·`core_pct` 는 살아 있다 · 로그 1줄 |
| ⓔ | ⛔ **대체값이 실리지 않는다** — 손상 입력의 결과 payload 에 `5`·`3`·`2`·`0` 어느 것도 그 키로 들어 있지 않다(clamp 회귀 감지) |
| ⓕ | 정상값과 손상값이 섞이면 정상 컬럼은 그대로 실린다 |
| ⓖ | `MULTI_STRATEGY_SCHEMA_VERSION === 17` — ⛔ 새 상수를 만들지 않았다 |

**`G-Z11` ★ 표시층이 국면 상한을 소비한다 (Z-8 §4-B·§4-C · 소스 grep)**
`git ls-files` 로 추적 파일만 본다(빌드 산출물 배제 · `G-Z9`·`G-D5 ⓒ` 규약).

| 축 | 성공조건 |
|----|----------|
| ⓐ | 두 트리 `operatingRules.ts` 가 **각각** `_max_positions` 를 읽는다(한쪽만 고친 상태 차단) |
| ⓑ | 두 카드 파일에 옛 라벨 `"최대 보유"` 가 **0건**이다 |
| ⓒ | 두 카드 파일이 `전략 정원`·`국면 동시보유 상한`·§4-C 3 각주 문장을 **각각 정확히 1건** 갖는다(바이트 동일) |

### 8.2 `scripts/test-operating-rules.mjs` — 22 → **28**

전건이 기존 `run()`(웹↔GUI `deepEqual`)을 통과한다. 픽스처 `SETTINGS` 에
`uptrend_max_positions: 5`·`sideways_max_positions: 3`·`correction_max_positions: 2` 를 더한다.

| # | 성공조건 |
|---|----------|
| G1 | 국면별 `regimeCap` 이 5·3·2 로 그 국면의 **모든 행**에 실린다 |
| G2 | DOWNTREND 행은 `regimeCap === null`(컬럼 자체가 없다) |
| G3 | 손상·부재(`'5'`·`3.5`·`-1`·`null`·필드 부재·`settings === null`)면 `regimeCap === null` |
| G4 | **`0` 은 유효값이다** — `regimeCap === 0`(⛔ null 로 접지 않는다) |
| G5 | `isRegimeHead` 가 국면당 정확히 1건이고 **그 국면 첫 행**에만 true(`unmapped`·`no-entry` 행 포함) |
| G6 | 두 카드가 상한 줄을 **`isRegimeHead` 게이트 아래에서만** 그린다 — JSX 앵커(`row.isRegimeHead`)로 잡고 그 뒤 `title` 문자열이 두 트리 동일(C4b 방식) |

### 8.3 역주입 — **`exit code` 로만 판정한다**

⛔ 테스트 **이름·출력 문자열 grep 금지**(이름에 그 문구가 들어 있어 거짓 양성이 난다 ·
`Z-1` 이 죽은 단언 3건으로 값을 치렀다). 함수 경계로 자를 때 구분자는 **진짜 줄바꿈**이다.

| # | 주입 | 빨개져야 하는 것 |
|---|------|------------------|
| 1 | `settingsRow` 의 정수 판정을 통과로(손상값 그대로 싣기) | `test-gate` exit ≠ 0 |
| 2 | 생략을 clamp(`v < 0 → 0`)로 | `test-gate` exit ≠ 0 |
| 3 | 버전 게이트 제거(v16 에도 싣기) | `test-gate` exit ≠ 0 |
| 4 | 웹 `buildRuleRows` 의 `regimeCap` 파생 삭제(항상 null) | `test-operating-rules` exit ≠ 0 |
| 5 | GUI 카드 라벨만 `최대 보유` 로 되돌림 | `test-operating-rules` **또는** `test-gate` exit ≠ 0 |
| 6 | `isRegimeHead` 를 전 행 `true` 로 | `test-operating-rules` exit ≠ 0 |

6건 모두 확인하고 **원복 후** 다시 전건 초록임을 확인한다.

---

## §9. 배정

| 작업 | 담당 에이전트 |
|------|---------------|
| 1. 미러 가드(`engine/mirror/map.mjs` §4-A) + `G-Z10`·`G-Z11` | `trading-engineer` |
| 2. 표시층 2벌 + 카드 2벌 + CSS 2벌 + 타입 3곳(§4-B·§4-C) + `test-operating-rules` 6건 | `dashboard-designer` |
| 3. 리뷰 (`money:`·`guess:`·`bug:` 축 · 두 트리 동형 · 역주입 6건 재현) | `code-reviewer` |
| 4. 커밋·아카이브 이관 (사용자 요청 시) | `git-release-manager` |

> 1 과 2 는 파일이 겹치지 않는다 — 순서 제약은 **없다**. 다만 `dashboard-designer` 는
> DB 에 값이 없어도(미러 미배포) 화면이 `null` 로 접히는지 함께 본다.

---

## §10. 검증 절차

1. `node scripts/test-gate.mjs` — **441건 · 실패 0**
2. `node scripts/test-operating-rules.mjs` — **28건 · 실패 0**(두 트리 `deepEqual` 전건 포함)
3. `node scripts/test-supabase-mirror.mjs` — 기존 건수 유지 · 실패 0(전제 16)
4. `npx tsc --noEmit`(frontend) · `npm --prefix gui run build:renderer` · `build:main` — **매 세션 필수**
5. §8.3 역주입 6건 — 전부 exit ≠ 0 확인 후 원복
6. 실물 확인: 데몬 1회 기동 → `settings` 행에 상한 3컬럼이 올라갔는지 → GUI 운용 원칙 카드가
   국면당 1줄로 상한을 그리는지 · 웹 화면 동일. **드라이런 축 없음**(설정 표시라 파티션 무관)
7. 회귀: 카드가 `unmapped`·`missing`·DOWNTREND 행에서 상한 줄을 어떻게 그리는지 눈으로 확인

---

## §11. 토큰 영향

**LLM 호출 증감: +0회/일.** 표시 축이고 전부 결정론적이다.
KIS 호출 증감 0 · Supabase payload 는 행당 정수 3개(무시 가능) · 폴링 주기 변화 없음.

---

## §12. 종결 절차

1. 리뷰 차단 0 + §10 전건 통과 + 커밋까지 끝난 **뒤에** 이 문서를 `docs/archive/` 로 옮긴다
   (⛔ 승인 시점에 옮기지 마라 — 2026-08-31 실패 사례).
2. `docs/WORK-NEXT-backlog.md` — `### Z-8` 절을 `~~취소선~~ → ✅ 종결` 로 바꾸고 **표 라인 177**
   을 "닫힌 것" 표로 옮긴다(⚠️ 둘 다 고친다).
3. `docs/STATUS.md` 최근 작업 이력 — 커밋 해시와 함께 남기고 **직전 2건만** 유지.
4. `CLAUDE.md` 최상단 — 이 스펙 링크를 아카이브 경로로 바꾸고, 남은 ④ 잔여(`Z-6`)를 다시 적는다.
   이 작업이 새 ⛔ 조항을 만들었다면 **한 줄로** 더한다(얇게 유지).

---

## §13. 실물 확인이 잡은 결함 — `settings` 는 이제 **PATCH 로 나간다** (2026-09-13)

> 이 절은 Z-8 구현 뒤 **리포 데몬을 실제로 띄워** 발견한 결함과 그 고침이다. 원인은 Z-8 이
> 아니라 **`Z-1`(전략 배열 컬럼 단위 생략)** 이지만, 실측이 Z-8 작업 트리 위에서 났으므로
> 여기 남긴다.

### 13.1 실측 로그 (2026-09-13 · 리포 데몬 드라이런 1틱)

⑤ `S6` 시딩이 `state/settings.json` 의 `default-*` 참조 3건을 제거해 **배열 3개가 전부 빈
배열**이 됐고(CLAUDE.md 가 *"기존 설치는 데몬을 한 번 띄우면 `settings` 배열이 빈다"* 로 적어
둔 **정상 상태**), `Z-1` 가드가 세 배열 컬럼을 생략했다. 그 push 가 실패했다:

```
[mirror] settings.uptrend_strategy_keys 컬럼 생략 — 빈 배열 — 0017 nonempty CHECK 위반
[mirror] settings.sideways_strategy_keys 컬럼 생략 — 빈 배열 — 0017 nonempty CHECK 위반
[mirror] settings.correction_strategy_keys 컬럼 생략 — 빈 배열 — 0017 nonempty CHECK 위반
HTTP 400 (POST /rest/v1/settings?on_conflict=id):
{"code":"22004","message":"FOREACH expression must not be null"}
```

### 13.2 원인 — BEFORE INSERT 트리거 + default 없는 NOT NULL 배열

`engine/mirror/rest.mjs::upsert` 는 `POST ...?on_conflict=id` + `resolution=merge-duplicates`,
즉 **upsert** 다. Postgres 는 `INSERT ... ON CONFLICT` 에서 **BEFORE INSERT 트리거를 충돌
판정보다 먼저** 돌리고, 그때 `NEW` 는 *제안된 INSERT 튜플*이다.
`0017_multi_strategy_settings.sql` 이 배열 3컬럼에 **default 를 일부러 주지 않았으므로**(그
파일 절차 3 주석) 생략된 컬럼은 그 튜플에서 `NULL` 이고,
`settings_strategy_keys_fk` 트리거의 `foreach k in array new.<...>_strategy_keys` 가 NULL 을
만나 **22004** 로 던진다.

**영향.** `engine/mirror/index.mjs::drainOnce` 는 **성공한 슬롯만 비운다.** `settings` 가
던지면 그 아래 `positions`·`watchlist`·`regime`·`daily_risk`·`trades`·`daemon_logs` 가 한 줄도
안 올라가고, `run()` 이 2초마다 같은 자리에서 계속 실패한다. **하트비트는 맨 먼저 push 되므로
웹과 클라우드 감시자는 세션 내내 초록**이다 — `Z-1` 가드가 막으려던 바로 그 정지가, 가드
자신에 의해 났다.

`Z-8` 이 더한 `*_max_positions` 는 0017 에 `default 5/3/2` 가 있어 **원인이 아니다**(트리거가
배열 3컬럼만 순회한다).

### 13.3 왜 게이트 441건이 전부 초록이었나

`G-Z8`(Z-1)·`G-Z10`(Z-8) 은 **`settingsRow` 의 반환값**만 쟀다 — *"배열이 비면 컬럼이 빠지는가"*
는 참이었고 지금도 참이다. **DB 가 그 payload 를 받아들이는지는 아무도 재지 않았다.**
CLAUDE.md 게이트 규약의 *"성질을 재라 — 대리 지표를 재지 마라"* 에 정확히 걸린다.
반환값은 대리 지표였고, 성질은 **"이 payload 로 드레인이 끝까지 도는가"** 였다.

### 13.4 고침 — 새 계약: **`settings` 는 PATCH 로 나간다**

`engine/mirror/index.mjs::pushSettings(cfg, row)` (전용 함수 · `drainOnce` 의 settings 슬롯이
이것만 부른다):

1. **PATCH 를 먼저** 보낸다 — `patch(cfg, 'settings', 'id=eq.1', row)`. INSERT 튜플 자체가
   생기지 않으므로 트리거가 **기존 행의 배열 값**을 본다 → `Z-1` 의 컬럼 단위 생략이 비로소
   실제로 동작한다. 응답 배열이 **1행 이상이면 성공**(`return=representation` 기본값).
2. **0행이면** 행이 사라진 설치다(수동 삭제 · 0006 은 `schema_version` 이 이미 높아
   재적용되지 않는다).
   - payload 가 **완전**하면(v17 이상에서 배열 3컬럼이 전부 있거나, v17 미만이라 배열 축이
     애초에 없다) **기존 `upsert` 로 1회 폴백**한다 — 이때는 NULL 이 될 배열이 없어 INSERT 가
     안전하다.
   - payload 에 **생략된 배열이 있으면** 만들 방법이 없다. **로그 1줄 남기고 던지지 않는다.**
3. **어떤 예외도 드레인 밖으로 내보내지 않는다**(함수 전체가 try/catch). settings 는 표시
   축인데 drain 맨 앞이라, 여기서 새는 예외 하나가 그 아래 자금 데이터를 세션 내내 볼모로
   잡는다 — **이 결함의 본체가 정확히 그것이었다.** 제약 위반은 재시도해도 영구히 같은
   결과라 슬롯을 붙들 이유도 없다(다음 `markSettings` 가 다시 시도한다).
4. `id` 는 **PATCH 본문에 남긴다.** filter 와 같은 값이라 PATCH 에서는 무동작이고, 폴백
   INSERT 는 그 값을 필요로 한다(`settingsRow` 반환을 두 경로가 공유한다).
5. **마이그레이션 0건.** 최신 번호 **0018 유지** — 배열에 default 를 주는 방향은 0017 절차 3
   주석이 명시적으로 거부했다.
6. **`settingsRow` 의 판정 로직은 그대로다.** 생략 규칙(`Z-1` 배열 · `Z-8` 상한)은 옳다.
   고친 것은 **전송 방식** 하나다.

### 13.5 새 게이트 — `test-supabase-mirror.mjs` **421 → 436**

배선 스텁(스텁 HTTP 서버 + 실 드레인 루프)이 이미 있는 쪽에 넣었다. **가로챈 요청 객체**로
잰다 — 소스 grep 이 아니다.

- **스텁이 0017 트리거를 흉내낸다.** `POST /rest/v1/settings` 의 본문에 배열 컬럼이 빠져
  있으면 **400 + 22004** 로 답한다. ⛔ 이 응답을 지우지 마라 — 이것이 없으면 ⓒ 가 **초록인
  채로 죽는다**(실제로 그렇게 441건이 지나갔다).
- ⓐ settings 슬롯이 **PATCH** 로, 경로 `/rest/v1/settings?id=eq.1` 로 나간다.
- ⓑ 배열이 생략된 payload 에서 **POST 가 0건**이다(22004 의 직접 원인 축).
- ⓒ PATCH 0행 + 생략 payload → 던지지 않고, **그 아래 슬롯(positions)이 실제로 올라간다.**
- ⓓ PATCH 0행 + 완전 payload → **upsert 폴백 1회**(PATCH → POST 순서 · `on_conflict=id`).
- ⓔ **DB 계약 회귀 가드.** `supabase/migrations/` 를 읽어 `settings` 의 *`not null` 인데
  default 가 없는* 컬럼 집합을 뽑고(현재 6개: 단수 키 3 + 배열 3), 하나라도 있으면 settings 가
  **POST-upsert 를 기본 경로로 쓰지 않음**을 단언한다. 다음에 같은 유형의 컬럼이 생겨도 이
  축이 잡는다.

**역주입(`exit code` 로만 판정 · 4건 전부 빨강):** ⓐ PATCH → upsert 복귀 · ⓑ `insertable`
판정 제거(생략 payload 로 INSERT 폴백) · ⓒ 0행 폴백 upsert 제거 · ⓓ try/catch 제거 + 0행에서
throw(고침 이전 동작).

### 13.6 ⛔ 되돌리지 마라

- ⛔ **`upsert(cfg, 'settings', ...)` 로 되돌리지 마라.** 그것이 22004 의 원인이다. settings
  슬롯은 `pushSettings` 하나만 부른다.
- ⛔ **배열 3컬럼에 default 를 주는 마이그레이션을 만들지 마라** — 0017 절차 3 이 명시적으로
  거부했다(default 를 두면 정책 변경이 조용히 감춰진다).
- ⛔ **행 전체 스킵으로 되돌리지 마라** — 컬럼이 `not null` 이라 옛 배열을 못 지우므로 얻는
  게 0이고 `core_pct`·단수 키·상한까지 함께 언다(`Z-1` 결론 그대로 유효하다).
- ⛔ **`pushSettings` 가 던지게 만들지 마라.** 표시 축이 자금 데이터를 볼모로 잡는다.

### 13.7 문서 정정 대상 (⚠️ 종결 절차에서 함께 고친다 — 이 세션에서는 고치지 않았다)

이 결함으로 **틀린 것이 확정된 서술 2건**이 살아 있다:

1. **`docs/archive/WORK-2026-09-13-z1-multi-strategy-display.md`** — *"안 보내면 안 던진다 ·
   생략의 대가는 0"* 논증. **upsert 경로에서는 거짓이었다.** PATCH 로 바꾼 지금은 참이지만,
   **참인 이유가 전송 방식에 있다**는 조건을 함께 적어야 한다.
2. **`CLAUDE.md` 최상단 `Z-1` 조항** — 같은 문구(*"컬럼 단위 생략이 정답"*)가 전송 방식 조건
   없이 적혀 있다. **"`settings` 는 PATCH 로 나간다"** 를 한 줄로 더한다.
3. `docs/COMMANDS.md` 의 `test-supabase-mirror.mjs` 건수 — **436** 으로 갱신했다(직전 표기
   418 은 이 세션 이전부터 3건 뒤처져 있었다 · 실측 기준선 421).

### 13.8 실물 재현으로 닫았다

`node --env-file=.env engine/daemon.mjs --dry-run --once` (배열이 **빈 채로** · 재현 조건 유지):

```
[mirror] 활성화 — 스키마 v18 · 드레인 2초 · 하트비트 30초
[mirror] settings.uptrend_strategy_keys 컬럼 생략 — 빈 배열 — 0017 nonempty CHECK 위반
[mirror] settings.sideways_strategy_keys 컬럼 생략 — 빈 배열 — 0017 nonempty CHECK 위반
[mirror] settings.correction_strategy_keys 컬럼 생략 — 빈 배열 — 0017 nonempty CHECK 위반
--once — 1틱 후 종료          ← 22004 없음 · 드레인 실패 로그 없음
```

Supabase 읽기 확인 (드레인이 **아래로 진행**했다는 증거):

| 테이블 | 값 | 뜻 |
|--------|-----|-----|
| `settings.updated_at` | `2026-09-13T15:23:03.916Z` | PATCH 성공 (직전에는 400) |
| `settings.uptrend_strategy_keys` | `[turtle-20d-breakout, volatility-breakout-lw, golden-cross-align]` | **DB 의 옛 배열이 그대로 살아 있다** (컬럼 단위 생략이 의도대로 동작) |
| `daily_risk.updated_at` | `2026-09-13T15:23:03.917Z` | settings **아래** 슬롯이 같은 flush 에서 올라갔다 |
| `daemon_logs` 최신 | 이 기동의 국면 stale 경고 | 로그 큐(맨 아래)까지 드레인됐다 |
| `daemon_heartbeat.running` | `false` | 정상 종료 플러시 |

⚠️ **리포 `state/settings.json` 의 배열은 비어 있는 상태를 유지했다 — 채우지 마라.** 그 상태가
이 결함의 재현 조건이다.

### 13.9 리뷰 반영 — 삼킴의 경계를 **영구 오류로 좁혔다** (2026-09-13)

최초 구현은 `pushSettings` 의 예외를 **전부** 삼켰다. 드레인 정지는 확실히 막지만 대가가 둘
있었다.

- **일시 오류의 재시도가 사라진다.** 슬롯은 `pushSettings` 가 반환하면 무조건 비워지고
  `markSettings` 는 **부팅당 1회**만 불린다(`daemon.mjs:1623`). 네트워크 blip 한 번이면 웹의
  운용 원칙이 **다음 부팅까지** 옛 값에 묶인다.
- **실패가 원격에 안 남는다.** `mlog` 는 `[mirror]` 접두사라 `daemon_logs` push 대상에서
  제외되고(자기 실패를 자기가 밀어 올리지 않는다), `run()` 의 `failStreak`·`state.lastError`
  에도 안 잡힌다 → `mirrorStatus()` 가 정상으로 보고한다. **방금 고친 "조용한 초록" 의
  축소판**이다.

**확정:** 삼키는 대상은 **HTTP 4xx 뿐**이다(`22004`·`23502`·`23514`·`23503` …).

- **4xx = 영구** — 재시도해도 같은 결과라 슬롯을 붙들 이유가 없다. 삼키고, 대신
  `markLog('warn', 'mirror', …)` 로 **`daemon_logs` 에 한 건 남긴다**(`initMirror` 의 스키마
  경고와 같은 패턴).
- **그 외(네트워크·타임아웃·5xx) = 일시** — **다시 던져** 기존 재시도 기계(`failStreak` ·
  슬롯 미소거)에 맡긴다. ⛔ 여기까지 삼키지 마라. 던져서 잃는 것은 없다 — 그 상황이면 아래
  슬롯도 어차피 같은 이유로 실패한다.
- 인증 오류(401·403)가 4xx 라 조용해지지만, 그런 상태는 **다른 슬롯이 전부 던져** `failStreak`
  가 즉시 오른다. 계통적 실패는 settings 만 보고 판단하지 않는다.

**게이트 6건 추가** (`test-supabase-mirror.mjs` 436 → **442**): ⓕ 4xx 삼킴 + 아래 positions
진행 + `failStreak` 불변 + `daemon_logs` 기록 · ⓖ 5xx 는 `failStreak` 에 잡히고 **복구되면
`markSettings` 없이 같은 slot 이 다시 나간다**(슬롯을 안 비웠다는 증거). 역주입 2건
(`if (!permanent) throw e` 무력화 · `markLog` 제거) 전부 `exit 1`.

⚠️ **이 게이트 블록을 "실패 격리" 테스트 *앞* 으로 옮기지 마라.** `mode='fail'` 은 모든 요청에
500 을 주고 하트비트가 드레인 맨 앞이라(테스트 주기 5초), 앞에 초 단위 대기를 끼우면
하트비트가 먼저 던져 `regime` 재시도 단언이 영영 성립하지 않는다 — **실제로 그렇게 한 번
깨졌고** 파일에 주석으로 못박아 뒀다.

---

**면책:** 이 문서는 모의투자 자동매매 시스템의 내부 설계 문서이며 투자 자문이 아니다.
