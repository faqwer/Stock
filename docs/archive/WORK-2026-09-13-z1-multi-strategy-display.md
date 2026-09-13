# 스펙 Z-1 — 두 화면이 국면별 전략 **배열**을 그대로 말한다

> 상태: **구현·리뷰 완료 · 커밋 대기** (기획 1회차 → 구현 1회차 → 리뷰 **3회차**(차단 3 → 1 → 0) · 2026-09-13)
> 등록 근거: [`docs/WORK-NEXT-backlog.md`](WORK-NEXT-backlog.md) §Z-1 (④ 8회차 개정 · `Z-3` W3 이관분 포함)
> 축: **표시 전용 · 매매 무관**(데몬은 로컬 파일의 배열만 읽고 미러는 push 전용이다)
> 크기: **M** (백로그 `S` 에서 재산정 — 근거 §11)

---

## 0. 판정 — **연다**

닫지 않는다. 근거는 "불완전한 표시" 가 아니라 **거짓 표시**라는 점이다.

- 오늘 두 카드는 `settings.<regime>_strategy_key`(단수)를 읽는다. 그 값의 소유자는
  **규칙 12(`fixRetiredSingularKeys`)와 미러 가드 둘뿐**이고, 둘 다 **출하 기본값**을 쓴다 —
  사용자가 GUI 에서 고른 값이 아니다(GUI picker 는 배열만 저장한다 · `strategyFile.ts::validateMapping`).
  즉 사용자가 CORRECTION 을 `rsi2-pullback` 하나로 골라도, 카드는 **`SETTINGS_BASE` 의 키**와
  **그 전략의 손절·비중·일일 손실 한도**를 편다. 화면이 지어낸 리스크 파라미터를 사실처럼 말한다.
- 이 카드의 자기 계약이 정확히 그것을 금지한다 — 두 트리 docblock 의 **"없는 것을 지어내지 않는다"**.
  ④ 가 배열을 도입하면서 이 불변식이 깨졌고, 깨진 상태를 코드가 아직 모른다.
- 후보 `AA`(착수하지 않음)와 갈리는 지점: `AA` 는 **일어나지 않는 상태**에 대한 방어였다.
  Z-1 은 **출하 기본 배열이 국면당 2~3전략인 오늘 이미 상시 발생**한다(0018 2절 ·
  `UPTREND` 3전략 · `SIDEWAYS` 2전략). 후보 `AC`(만든다)와 같은 결이다 — 화면이 사용자에게
  **틀린 숫자**를 보여주는 축.
- 단, `live` 전환 선결 과제는 **아니다**(백로그 판정 유지). 주문·리스크 경로에 닿지 않는다.

---

## 1. 목적

두 화면의 "운용 원칙" 카드가 `settings.<regime>_strategy_keys` **배열 전체**를 우선순위 순서대로
말하게 한다 — 미러가 그 배열을 push 하고, 표시층이 단수 키를 **더 이상 읽지 않는다**.

---

## 2. 범위 판정 (실측 5축)

| # | 축 | 판정 |
|---|---|---|
| 1 | 미러 push (`map.mjs::settingsRow`) | **범위 안** — 배열 3컬럼 push + 가드 확장 |
| 2 | 웹 소비 (`frontend/`) | **범위 안** |
| 3 | GUI 소비 (`gui/renderer` + `gui/main` 타입) | **범위 안** — 축 3이 실측으로 드러났으므로 한쪽만 고치면 GUI 가 웹보다 **덜 참인 화면**이 된다. 백로그의 *"GUI ⊇ 웹 은 그 역이 아니다"* 는 **"웹에 새 화면을 만들 때 GUI 에도 만들라"** 는 방향 규약이고, **같은 화면이 두 트리에 이미 있는데 한쪽만 고치는 것**을 허가하지 않는다. 그 문장은 더 이상 이 스펙에 적용되지 않는다 |
| 4 | 하트비트 단수 키 (`daemon.mjs:410`) | **범위 밖 · ④ §9 를 되돌리지 않는다** (§5) |
| 5 | 시딩 W3 (`seed-strategies.mjs`) | **코드 0줄로 종결** (§6) |

### 비범위 (명시)

- ⛔ **마이그레이션 0019 를 만들지 않는다.** 필요한 컬럼은 **0017 이 이미 만들었고 not null 이며
  0018 2절이 유효값으로 채웠다.** `ALTER TABLE ADD CONSTRAINT` 도 `ADD COLUMN` 도 없다 —
  후보 `AC` 가 얻은 교훈("기존 행 검사에 걸리면 그 설치의 스키마 버전이 **영구히 멈춘다**")에
  걸릴 표면 자체를 만들지 않는다.
- ⛔ **`VITE_APP_MIN_SCHEMA_VERSION` 을 올리지 않는다 — `6` 그대로.** 판정 근거: 0017 미적용 DB 에서
  이 스펙의 실패 모드는 **카드가 "배정된 전략이 없습니다" 로 접히는 것**(과소 주장)이다.
  버전을 올리면 그 대가로 **배포 안 한 사용자의 STOP 버튼이 잠긴다** — 표시 결함을 조작 상실로
  갚는 교환이다. 금지.
- ⛔ **옛 단수 컬럼(`<regime>_strategy_key`)을 DROP 하지 않는다**(0017 §5 의 유예를 계속 유예한다).
  설치본과 리포가 같은 Supabase 를 보고, **구 빌드 데몬이 남아 그 컬럼을 push 하면 PostgREST 가
  400 을 내고 `settings` 는 drain 순서상 맨 앞이라 positions·orders·fills 가 세션 내내 멈춘다.**
  얻는 것은 없고 잃는 것이 크다.
- ⛔ **0017 의 나머지 6컬럼(`<regime>_max_positions`·`<regime>_exposure_pct`)은 push 하지 않는다** —
  읽는 화면이 없다(§12 `Z-8` 이 소유한다). 소비자 없는 컬럼을 미리 싣지 않는다.
- ⛔ **헤더 `StrategyBadge`(웹 `StatusBar`)는 건드리지 않는다.** 그 배지는 하트비트 키 하나를
  그대로 쓰고, 그 키는 **실제로 사용 중인 전략**이다 — 불완전하지만 **거짓이 아니다**.
  카드가 완전성을 소유한다.
- ⛔ **`postgres_changes` 구독을 늘리지 않는다** · ⛔ **`replica identity full` 금지** ·
  ⛔ **RLS 정책 변경 없음**(`settings_read` 는 행 단위이고 컬럼 목록이 없다).
- ⛔ **국면 헤더 병합·아코디언 같은 시각적 그룹핑을 하지 않는다**(§4 규칙 7).

---

## 3. 변경 대상

| 파일 | 변경 |
|---|---|
| `engine/mirror/map.mjs` | `settingsRow` — 배열 3컬럼 payload + 가드 확장 + `MULTI_STRATEGY_SCHEMA_VERSION` export |
| `frontend/src/lib/types.ts` | `Settings` — 단수 3필드 **제거**, 배열 3필드 추가 |
| `frontend/src/lib/operatingRules.ts` | `MAPPING_COLUMN` → 배열 컬럼 · 행 조립 규칙 변경 |
| `frontend/src/components/OperatingRulesCard.tsx`(+`.module.css`) | 행 렌더 · 배지 1종 추가 |
| `gui/renderer/src/shared/lib/operatingRules.ts` | 위와 **동일 로직**(트리만 다르다) |
| `gui/renderer/src/shared/components/OperatingRulesCard.tsx`(+`.module.css`) | 동일 |
| `gui/renderer/src/types/daemon.d.ts` | `OperatingRulesSettings` 필드 교체 · `OperatingRulesStrategy` 에 `allowed_regimes` 추가 |
| `gui/main/operatingRules.ts` | `SettingsRow`·`StrategyRow` 타입 동기화 (**쿼리는 이미 `select=*` 라 변경 없음**) |
| `scripts/test-gate.mjs` | `G-D45e` ⓒ·ⓐ **정정**(§8.1) + 신규 게이트 2건 |
| `scripts/test-operating-rules.mjs` | 픽스처 갱신 + **두 트리 동형 단언**(§8.2) |
| `scripts/test-supabase-mirror.mjs` | `settingsRow` 케이스 갱신 |

**마이그레이션 없음 · 상태 파일 스키마 변경 없음 · `ensureLocalSeed` 변경 없음.**

---

## 4. 규칙

### A. 미러 push (`settingsRow`)

1. **버전 게이트.** `MULTI_STRATEGY_SCHEMA_VERSION = 17` 을 export 하고, `schemaVersion >= 17`
   일 때만 배열 3컬럼을 payload 에 넣는다. 미만이면 **오늘과 완전히 같은 행**을 보낸다
   (`CAPITAL_SCHEMA_VERSION` 과 같은 패턴 — 없는 컬럼을 보내면 PostgREST 가 거부하고
   `settings` 는 drain 맨 앞이라 그 아래가 통째로 멈춘다).
2. **기존 단수 키 가드는 그대로 산다** — 무효 단수 키는 지금처럼 **행 전체를 스킵**한다
   (`not null references strategies` 라 보내면 FK 로 던진다). ⛔ 배열 첫 원소로 **치환 금지**.
3. **배열 가드는 컬럼 단위 생략이다 — 행 전체 스킵이 아니다.** 국면 `p` 에 대해
   `arr = settings[`${p}_strategy_keys`]` 가 아래 중 하나면 **그 컬럼만 payload 에서 뺀다**:
   - 배열이 아니다(부재 포함)
   - 빈 배열이다 (0017 CHECK `nonempty` 위반이 된다 · ⑤ 규칙 10 이 만드는 실제 상태다)
   - 원소 중 하나라도 **로컬 전략 맵에 없다**(0017 트리거 `check_strategy_keys_exist` 가 던진다)
4. **왜 행 스킵이 아닌가 (판정 근거).** 배열 컬럼은 `not null` 이라 **어떤 경우에도 DB 의 옛 배열을
   지울 수 없다.** 그러므로 행을 통째로 스킵해도 그 컬럼의 진실성은 **하나도 나아지지 않고**,
   `core_pct`·`satellite_pct`·단수 키·`updated_at` 까지 함께 얼어붙는다. 컬럼 생략은 같은 방어
   (드레인 정지 회피)를 **부수 피해 0** 으로 달성한다. 단수 키 가드가 행 스킵인 이유는
   *"보내면 던진다"* 이고, 여기서는 *"안 보내면 안 던진다"* 가 성립한다 — 축이 다르다.
5. ⛔ **원소를 제거해서 보내지 마라.** 유효성의 소유자는 ⑤ 규칙 10 하나다. 미러가 거르면
   사용자가 고른 목록보다 **좁은 목록이 웹에 사실처럼 뜬다**(치환 금지 규약과 같은 결).
   게다가 전부 걸러지면 빈 배열이 되어 `nonempty` CHECK 로 **결국 드레인이 멈춘다.**
6. **생략할 때 로그 1줄.** 기존 스킵 로그와 같은 형식 — 국면·사유·"표시 축 · 매매 무관 ·
   GUI 전략 탭에서 재선택하면 해소".
7. **drain 순서 불변식을 그대로 쓴다.** `strategies` 는 같은 드레인에서 `settings` **앞**에
   push 되고 `strategyRows` 는 `active` 로 거르지 않는다(전량 upsert · 삭제 없음) →
   *"원소가 로컬 맵에 있다"* 는 *"원소가 DB `strategies` 에 있다"* 를 함의한다. 가드가 로컬 맵을
   보는 것이 유효한 이유다. ⛔ 이 순서를 바꾸지 마라.

### B. 행 조립 (`buildRuleRows` · 두 트리 동일)

8. **행은 국면당 1개가 아니라 `(국면 × 전략키)` 개다.** `REGIME_ORDER` 순회 안에서
   `<regime>_strategy_keys` 를 **배열 순서 그대로** 펼친다 — 배열 순서가 곧 우선순위다.
   ⛔ 정렬·중복 제거·재배치 금지.
9. **`RuleBody` 유니언은 그대로 둔다** (`strategy`·`missing`·`unmapped`·`no-entry`).
   - 원소가 `strategies` 에 있으면 `strategy`, 없으면 `missing`(기존 문구 유지).
   - 배열이 **부재이거나 빈 배열**이면 그 국면은 **`unmapped` 행 1개**(기존 문구 유지).
     ⛔ **단수 키로 폴백하지 마라** — 그 폴백이 바로 이 스펙이 없애는 거짓말이다.
   - `DOWNTREND` 는 오늘과 같이 `no-entry` 행 1개.
10. **`isActive` 는 국면 단위 판정이고 그 국면의 모든 행에 같은 값이 실린다.**
    `isActive = liveKey != null && keys.includes(liveKey)`.
    (`liveKey` = stale/정지면 `null` 인 하트비트 `active_strategy_key` — 오늘 규약 그대로.)
    두 국면이 같은 키를 담으면 **양쪽 다 true** — 기존 docblock 계약 그대로다.
11. **`isDisabled`(기존)** = `strategy.active === false`. **`isExcluded`(신설)** =
    `!strategy.allowed_regimes.includes(regime)`. 둘 다 **사실만 표기**하고 "안 돌아간다" 고 쓰지
    않는다(기존 §4-3 규약). 신설 이유: 배열을 나열하는 순간, 데몬이
    `resolveActiveStrategies` 에서 **조용히 거르는 전략**이 카드에 "이 국면의 운용 원칙" 으로
    실린다 — GUI picker 는 자격 있는 전략만 제시하지만(`StrategiesView.tsx:521`), 매핑 후
    그 전략의 `allowed_regimes` 를 편집하면 도달한다. `active=false` 를 배지로 드러내는 기존
    판단과 **같은 종류의 사실**이다.
12. **`rowKey: string`** 필드를 `RuleRow` 에 더한다 — 렌더러의 React key. 값은
    `` `${regime}:${전략키 또는 body.kind}` ``. ⛔ 렌더러에서 조립하지 마라(두 트리가 갈라진다).

### C. 렌더 (두 트리 동일)

13. 행마다 **국면 배지 + 전략명 + 파라미터**를 오늘과 같은 형태로 편다. 같은 국면이 2~3행
    연속으로 반복되는 것을 **그대로 둔다** — 병합·아코디언·"외 2건" 접기는 **비범위**다
    (정직한 반복이 CSS 작업 0 이고, 접으면 숨긴 행이 다시 보이지 않는다).
14. 배지 문구: 기존 `지금 사용 중`·`비활성` + 신설 **`이 국면 제외`**(tone: caution).
    `지금 사용 중` 의 title 문구는 국면 단위 의미에 맞춘다 — *"데몬이 지금 이 국면의 전략
    목록으로 매매 중"*.
15. 카드 각주("데몬이 마지막으로 기동할 때 읽은 값")는 **그대로 둔다** — 여전히 참이다.

---

## 5. 축 4 판정 — 하트비트는 건드리지 않는다

**④ §9 의 `activeStrategyKey = r.list[0]?.key` 를 되돌리지 않는다. `active_strategy_keys`
배열 컬럼도 만들지 않는다.**

- 그 값의 **유일한 소비자는 "지금 사용 중" 강조**다. 규칙 10 이 소비자의 술어를
  `liveKey === key`(전략 단위) → `keys.includes(liveKey)`(국면 단위)로 바꾸면
  **같은 값으로 참인 문장**이 된다 — 스키마 변경 0, payload 변경 0, 라인 2줄.
- 배열 컬럼을 만들면 **마이그레이션 0019 + 하트비트 payload + 두 트리 타입 + 게이트**가 붙고,
  얻는 것은 강조 입자도(국면 → 전략)뿐이다. 사다리 1번에서 탈락한다.
- 하트비트와 `settings` 가 **일시적으로 어긋날 수 있다**(하트비트가 먼저 드레인된다).
  그때 `includes` 는 false → 강조가 빠진다 = **낡은 값으로 "지금" 을 말하지 않는다**는
  기존 안전 방향과 일치한다.

---

## 6. 축 5 판정 — W3 는 **코드 0줄로 종결**된다

`Z-3` 에서 이관된 W3(*"배열만 있고 단수 키가 없는 손편집 파일에 시딩이 단수 키를 출하 기본으로
채운다"*)은 **이 스펙이 통과하면 해가 사라진다.**

- W3 의 피해 경로는 **웹 표시 하나**였다(백로그 원문: *"배열이 2~3전략이면 단수 키가 무엇이든
  웹 표시는 이미 틀리다"*). §4 규칙 9 가 표시층에서 단수 키 소비를 **0** 으로 만들면
  그 채널이 끊긴다.
- 그 뒤 단수 키의 역할은 **DB `not null` FK 컬럼을 만족시키는 내부 자리표시자** 하나뿐이고,
  시딩이 채우는 값(`SETTINGS_BASE`)은 **로컬 전략 맵에 반드시 존재하는 키**라 미러 가드를
  통과시킨다 — 즉 지금 동작이 **정확히 원하는 동작**이다.
- 따라서 ⛔ **`scripts/seed-strategies.mjs` 를 이 스펙에서 수정하지 않는다.**
  규칙 12·`G-Z4` ⓒ·`G-D46b` 계약 전부 그대로다. 단수 키의 소유자는 여전히 **둘**이다.

---

## 7. 불변식

- 표시층(`frontend/`·`gui/`)은 `<regime>_strategy_key`(단수)를 **읽지 않는다.**
- 미러는 사용자의 배열을 **치환·재정렬·부분 제거하지 않는다** — 통째로 싣거나 그 컬럼을 뺀다.
- 배열 원소의 유효성 판정 소유자는 **⑤ 규칙 10 하나**다. 미러 가드는 *"보낼 수 있는가"* 만 본다.
- `settings` 드레인이 **예외로 멈추는 경로를 새로 만들지 않는다**(그 아래 positions·orders·fills 가
  세션 내내 멈춘다).
- 손절·익절·주문 경로 **0줄 변경**. 데몬의 매매 판정은 로컬 파일만 읽는다.
- 배열 순서 = 우선순위. 화면은 그 순서를 보존한다.

---

## 8. 게이트 설계

> 기준선은 **착수 시 `node scripts/test-gate.mjs` 마지막 줄을 실측**해 기록한다
> (COMMANDS.md 는 432 로 적혀 있고 직전 세션 보고는 437 이다 — 추측하지 말 것).
> 게이트 번호는 `grep -o 'G-Z[0-9]*' scripts/test-gate.mjs` 로 **빈 번호를 고른다**.

### 8.1 기존 게이트 정정 — **먼저 한다** (구현을 차단한다)

`scripts/test-gate.mjs::G-D45e` 가 **지금 이 스펙을 금지하고 있다**:

```js
assert.ok(!/_strategy_keys/.test(fn), 'settingsRow 가 배열을 읽는다 — 치환 경로가 생겼다')
```

- ⓒ 는 **성질이 아니라 대리 지표**다. 잠그려던 성질은 *"단수 키를 배열에서 파생하지 않는다"* 인데,
  잰 것은 *"함수 본문에 `_strategy_keys` 문자열이 없다"* 다. **CLAUDE.md 의
  "테스트가 결함을 되살리는 구현을 요구할 수 있다" 가 이 자리다.**
- **정정 규약(성질로 다시 쓴다):** 단수 키 `'A'`(유효) + 배열 `['B','C']`(유효) 를 함께 넣고
  결과 행의 `uptrend_strategy_key === 'A'` 이고 `!== 'B'` 임을 단언한다. 즉 **출력값으로**
  치환 부재를 잰다. 소스 grep 은 유지하되 표적을 바꾼다 —
  `settings[`${p}_strategy_keys`][0]` 형태의 **첨자 파생이 없을 것**.
- ⓐ(`settingsRow(base, 17, strategies)` 가 push 된다)의 픽스처에 **배열 3키를 더한다**.
  ⓓ(맵 미제공 시 무검사)는 그대로 — 배열 가드도 `strategies` 가 없으면 **검사하지 않는다**.
- `scripts/test-supabase-mirror.mjs` 의 `settingsRow` 케이스(126~134·163~176줄)도 같은 규칙으로
  갱신한다. **`v14/v15` 케이스는 그대로 살아야 한다**(버전 게이트 이중 확인).

### 8.2 신규 게이트 — **`G-Z8`·`G-Z9` 로 확정 (432 → 437 → 439)**

> 착수 시 실측 기준선은 **437** 이었다(후보 `AC` 가 +5 한 뒤). 이 스펙이 **+2** 해 **439**.
> `G-Z7` 은 비어 있지만 스펙 지정대로 `G-Z8`·`G-Z9` 를 썼다.

| id(제안) | 자리 | 무엇을 재는가 | 역주입 확인 |
|---|---|---|---|
| `G-Z8 ★★` | `test-gate.mjs` | **미러 배열 push 계약** — ⓐ `schemaVersion=16` 이면 배열 3컬럼이 payload 에 **없다** · ⓑ `17` 이면 **로컬 배열과 원소까지 일치**(순서 포함) · ⓒ 원소 1개가 맵에 없으면 **그 컬럼만 빠지고 나머지 필드(`core_pct`·단수 키·`id`)는 살아 있다**(행이 `null` 이 아니다) · ⓓ 빈 배열·비배열도 같은 처분 · ⓔ `MULTI_STRATEGY_SCHEMA_VERSION === 17` · ⓕ **호출부 배선** grep(`index.mjs` 가 `strategies` 를 넘긴다 — 기존 ⓔ 와 같은 이유) | ⓒ 를 "행 전체 `null` 반환" 으로 바꾸면 ⓒ 가 빨개진다 · ⓑ 에서 `.slice(0,1)` 로 첫 원소만 실으면 빨개진다 |
| `G-Z9 ★` | `test-gate.mjs` | **표시층은 단수 키를 읽지 않는다** — `frontend/src/`·`gui/renderer/src/`·`gui/main/` 추적 파일 전역에서 `<regime>_strategy_key`(단수 · 뒤에 `s` 가 붙지 않는 형태) 참조 **0건**. 정규식은 `_strategy_key\b(?!s)` 가 아니라 **`_strategy_keys` 를 먼저 제거한 뒤 남은 것을 세는 방식**으로 짠다(가변 길이 lookbehind 회피) | 한 트리의 `MAPPING_COLUMN` 에 단수 키 한 줄을 되살리면 빨개진다 |

### 8.3 `scripts/test-operating-rules.mjs` (14건 → 확장) — **축 6 의 답**

두 트리의 `buildRuleRows` 사본 **2벌 체제를 유지한다**(docblock 의 *"두 트리는 컴포넌트를
공유하지 않는다"* 는 의도된 분리다 — 공용 패키지를 새로 만드는 것이 더 큰 변경이다).
대신 **갈라짐을 기계로 잡는다**:

- 이 하네스는 이미 esbuild 로 **실물 `.ts` 를 실행**한다. `gui/renderer/src/shared/lib/operatingRules.ts`
  도 같은 방식으로 로드해(그 파일의 import 는 `import type` 뿐이라 타입 제거만으로 로드된다),
  **같은 픽스처 행렬을 양쪽에 흘리고 `assert.deepEqual` 로 동형을 단언한다.**
  한쪽만 고치면 그 순간 빨개진다.
- 픽스처 행렬(최소): ⓐ 3전략 배열 → 3행 · 순서 보존 ⓑ 원소 하나가 `strategies` 에 없음 → 그 행만
  `missing` ⓒ 빈 배열·필드 부재 → `unmapped` 1행 ⓓ `DOWNTREND` → `no-entry` 1행
  ⓔ `liveKey` 가 배열의 **두 번째** 원소 → **그 국면 전 행이 `isActive:true`**
  ⓕ `stale/daemonStopped` → 전 행 `false` ⓖ 두 국면이 같은 키 → 양쪽 다 `true`
  ⓗ `allowed_regimes` 불일치 → `isExcluded:true` + `body.kind === 'strategy'` 유지
  ⓘ `rowKey` 가 행마다 유일.
- ⓔ 는 이 스펙의 핵심 회귀다 — **`===` 로 되돌리면 즉시 빨개진다.**
- ⛔ **이 하네스를 `test-gate.mjs` 로 합치지 마라** — esbuild(`frontend/node_modules`) 선행조건이
  주 게이트에 붙는다.

### 8.4 ⚠️ 구현이 드러낸 것 — 죽은 단언 3건 (리뷰 3회차가 전부 잡았다)

이 스펙의 게이트 작업에서 **"성질이 아니라 그 옆의 것을 재는"** 실패가 세 번 났다. 전부 **초록인 채로 죽어 있었다** — `G-D62` 가 이미 값을 치른 유형이고, 다음 세션이 같은 자리를 밟지 않게 남긴다.

| # | 무엇을 쟀나 | 왜 죽었나 | 고친 방법 |
|---|---|---|---|
| 1 | `G-D45e` ⓒ 구조 grep | 함수 경계 구분자를 **이스케이프된 백슬래시**로 적어 `indexOf` 가 `-1` → `fn` 이 함수(4,504자)가 아니라 **파일 전체**(14,734자). 정규식도 이중 이스케이프라 3형태 전부 불매치 | 진짜 줄바꿈 + 단일 이스케이프. 리포의 나머지 6곳과 같은 형태 |
| 2 | `C4b` 배지 문구 | `indexOf('지금 사용 중')` 의 첫 히트가 **prop docblock**(L31)이고 배지는 L83 — 검사 창이 배지에 닿지 못했다 | 앵커를 **배지 JSX**(`row.isActive &&`)로. 앵커가 없으면 **먼저 실패**시킨다 |
| 3 | 역주입 **판정 방법** 자체 | `grep -cE "AssertionError\|국면을 주장"` 로 쟀는데 **테스트 이름에 그 문구가 있어** 성공 출력이 잡혔다 = 거짓 양성 | **`exit code` 로만 판정한다** |

> ⛔ **역주입을 테스트 이름·출력 문자열 grep 으로 판정하지 마라 — `exit code` 하나만 본다.**
> 3회차에 그 방법으로 바꾼 뒤에야 보고와 실측이 일치했다.

### 8.5 미러 가드가 세 번 좁아진 경위 (⛔ 되돌리지 마라)

배열 원소의 유효 판정은 **리뷰 라운드마다 좁아졌다.** 최종형만 남기면 다음 세션이 "왜 이렇게까지" 를 모른다.

1. **1회차(차단):** `strategies` 미제공이면 **무검사 통과**였다 — 단수 키의 ⓓ 계약을 그대로 전용한 것이 오류다. `loadStrategies()` 는 손상 JSON 에 `null` 을 내고 `daemon.mjs` 는 그때도 `markSettings(settings, null)` 을 부른다 → 무효 원소 1개가 0017 FK 트리거를 던지고 **positions·orders·fills 가 세션 내내 정지**(하트비트는 초록이라 경보도 없다). → **맵이 없으면 검사 대신 그 컬럼을 생략**.
2. **2회차(권고):** `Object.hasOwn(strategies, key)` 는 **맵의 키**를 보지만 DB 에 올라가는 것은 `strategyRows` 가 **값 객체의 `s.strategy_key`** 로 만든 행이다.
3. **3회차(권고):** 그래서 존재 확인이 아니라 **`strategies[key]?.strategy_key === key`** 비교다. 값에 필드가 없으면 `strategyRows` 가 떨구고, **다른 키**가 들어 있으면 DB 에는 *그* 키가 올라간다 — 둘 다 이 원소가 DB 에 없는 상태다.

**판정 기준은 하나로 못박는다: *"`strategyRows` 가 이 원소를 DB 로 올리는가"*.** `G-Z8` ⓖ 가 두 손편집 형태를 잠갔다(⛔ 그 절을 지우면 빨개진다 — 역주입 확인).

---

## 9. 토큰 영향

**LLM 호출 증감: +0회/일.** 전부 결정론 코드다. 장중 루프 변경 0.
KIS 호출 증감 **0**. Supabase 트래픽 증감 **0**(같은 행·같은 push 횟수 · 컬럼 3개 추가).
**제0원칙 대상 아님**(비용 증가 없음).

---

## 10. 착수 전 확인 1건 — ✅ **통과 (2026-09-13 실측)**

> **결과:** 배열 3컬럼이 `select=*` 로 정상 반환된다(총 16컬럼). anon 이 배열 컬럼을 **명시 요청**해도
> HTTP **200**(행은 RLS 로 `[]`) — **컬럼 단위 grant 는 걸려 있지 않다.** 리포 전역 GRANT/REVOKE 도
> **함수 단위뿐**이다. `grant` 축은 새 스펙 사항이 아니다.
>
> **덤으로 전제가 실데이터로 확증됐다** — DB 배열은 `uptrend_strategy_keys =
> [turtle-20d-breakout, volatility-breakout-lw, golden-cross-align]`(3건)인데 단수 키는
> `turtle-20d-breakout` 하나다. **오늘 두 카드가 3전략 중 1개만 보여주고 있었다.**

<details><summary>원문 (착수 전)</summary>

⚠️ **웹 `authenticated` 세션에서 `settings` 의 배열 3컬럼이 실제로 돌아오는지 1회 확인한다.**
RLS 정책(`settings_read`)은 행 단위라 문제없어 보이지만, **컬럼 단위 `grant` 가 걸려 있으면
`select=*` 가 0017 신규 컬럼을 빼고 온다**(그러면 화면은 영원히 `unmapped` 다).
- 확인 방법: 웹에서 로그인 후 개발자 콘솔 네트워크 탭의 `settings?select=*` 응답 1건, 또는
  GUI `operating-rules:read` 결과를 `console.log` 로 1회.
- **빠지면 여기서 멈추고 기획자에게 되돌린다** — 그 경우 `grant` 축이 새 스펙 사항이다.

</details>

---

## 11. 크기 재산정 — **S → M**

백로그 `S` 는 축 3개 전제였다. 실측이 5축으로 넓혔고, 그중 2축(4·5)을 **코드 0줄로 닫아**
다시 좁혔다. 남은 것은 **미러 1파일 + 표시층 2트리(대칭) + 게이트 3파일**이다.

- 사다리를 태워 **줄인 것**: 마이그레이션 0(0019 불필요) · 하트비트 payload 0 · 시딩 0 ·
  공용 패키지 0 · 설정 플래그 0 · 헤더 배지 0 · 국면 상한 6컬럼 0.
- 남은 것이 M 인 이유는 **로직이 커서가 아니라 트리가 둘이고 게이트 규약이 무거워서**다
  (기존 게이트 1건 정정 포함). 1세션에 들어가지만 여유는 없다 — **구현·리뷰·커밋까지 한 세션.**

---

## 12. 이 스펙이 만들지 않고 **백로그로 넘기는 것** (신규)

> `docs/WORK-NEXT-backlog.md` 에 **`Z-8`** 로 등재할 것. 기획자 판정 대기.

**`Z-8` — 운용 원칙 카드의 "최대 보유" 가 ④ 의 국면 상한이 아니라 전략 행 값을 편다 (크기 S · 표시 축)**

실측(2026-09-13): 데몬의 동시보유 상한은 `settings.<regime>_max_positions` 다
(`engine/state.mjs::resolveActiveStrategies` → `regimeMaxPositions` → `evaluateEntry`).
그런데 카드는 `strategy.max_positions` 를 **"최대 보유 N종목"** 으로 쓴다. 국면당 전략이 여럿이면
이 숫자들의 의미가 더 불분명해진다. 0017 의 `<regime>_max_positions`·`<regime>_exposure_pct`
6컬럼은 **미러가 아직 push 하지 않는다** — 닫으려면 이 스펙과 같은 자리(§4 A)에 6컬럼을 더한다.
⚠️ **착수 시 `strategy.max_positions` 의 런타임 소비처를 먼저 실측하라**(`strategyToParams` 경유
경로가 계획 편성에 남아 있다) — 전제가 틀리면 스펙 전체가 틀린다.

---

## 13. 배정

| 순서 | 작업 | 담당 |
|---|---|---|
| 0 | §10 확인 1건 (5분) | `trading-engineer` |
| 1 | `engine/mirror/map.mjs` 구현 · `test-gate.mjs` **`G-D45e` 정정** + `G-Z8`·`G-Z9` 신설 · `test-supabase-mirror.mjs` 갱신 | `trading-engineer` |
| 2 | 두 트리 `operatingRules.ts`·`OperatingRulesCard.tsx`(+CSS)·타입 4곳 · `scripts/test-operating-rules.mjs` 확장(동형 단언 포함) | `dashboard-designer` |
| 3 | 리뷰 (`guess:`·`race:`·`bug:` 축 + **게이트가 성질을 재는지**) | `code-reviewer` |
| 4 | 커밋·배포 (사용자 요청 시) | `git-release-manager` |

1과 2는 파일이 겹치지 않아 순서를 바꿔도 되지만 **1을 먼저 한다** — §8.1 정정 없이는 구현이
자기 게이트에 막힌다.

---

## 14. 검증 방법 — ✅ **6번(실물)을 제외하고 전부 통과**

> `test-gate` **439** · `test-operating-rules` **14 → 22**(웹 ↔ GUI 동형 `deepEqual` 포함) ·
> `test-supabase-mirror` **418 → 421** · frontend `tsc --noEmit` · `build:main`·`build:renderer`.
> 7번(매매 무영향)도 확인 — `engine/risk.mjs`·`engine/kis/`·`apply-plan`·`build-plan`·
> `seed-strategies.mjs`·`daemon.mjs` **전부 0줄**.
>
> ⚠️ **6번(실물 1회)은 하지 않았다.** 이 리포의 `state/settings.json` 이 ⑤ 이전 상태(`default-*`)라
> 데몬을 띄우면 **규칙 10 이 배열을 비운다**(CLAUDE.md 가 예고한 의도된 상태). 사용자 판단이
> 필요한 지점이라 실행하지 않았다 — **다음 세션이 실물 확인 시 이 점을 먼저 본다.**

1. `node scripts/test-gate.mjs` — 착수 시 실측 기준선 **+2**(전건 ✅ · `G-D45e` 포함).
2. `node scripts/test-operating-rules.mjs` — 14 → 확장 건수, **두 트리 `deepEqual` 전건 ✅**.
3. `node scripts/test-supabase-mirror.mjs` — 418 기준 전건 ✅.
4. `npm --prefix gui run build:renderer` · `npm --prefix gui run build:main` — 매 세션 필수.
5. `npx tsc --noEmit`(frontend) — ⛔ `npm run build` 금지(운영규칙 7).
6. **실물 1회:** 기존 Electron 종료 → GUI 로 데몬 `--dry-run` 기동 → 30초 뒤 정지 →
   GUI "운용 원칙" 카드와 웹 카드가 **`state/settings.json` 의 배열과 같은 목록·같은 순서**를
   보이는지 확인. ⚠️ 설치본 데몬이 떠 있으면 계좌 잠금으로 기동이 거부된다 — 먼저 확인.
7. **매매 무영향 확인:** `git diff --stat` 에 `engine/risk.mjs`·`engine/kis/`·`scripts/apply-plan.mjs`·
   `scripts/build-plan.mjs`·`scripts/seed-strategies.mjs` 가 **없어야 한다**.

---

## 15. 면책

본 문서는 소프트웨어 설계 문서이며 투자 자문이 아니다. 모의투자 성과는 실거래를 보장하지 않는다.
