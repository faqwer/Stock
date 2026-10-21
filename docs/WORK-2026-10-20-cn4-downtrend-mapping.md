# 스펙: 후보 CN-4 — 하락장 매핑 (`settings.downtrend_strategy_keys`)

> **상태:** ✅ CN-4a·4b 구현·통합 리뷰 차단 0 · 커밋 `21a8721`(2026-10-20) · ✅ mini_pc 배포 완료(2026-10-20 장후 · 0032 v32 · 매핑 저장·원격 반영 확인) · ✅ 장중 정상 tick(10-21 09:32 웹 하트비트 `정상`) · 🔜 실측 잔여(하락장 날 진입 동작 — 10-21 첫 하락장 날은 진입 0: 정원 선소진 결함 후보 `CQ` · 대장 `CN` 행) · 데몬 기동 매핑 요약에 DOWNTREND 추가(2026-10-21) · Q0 = 진행 · 선행 `CN-1` `2f7b066` · `CN-2` `e198bae` (mini_pc 배포 완료 · 데몬 중지) · 🚨 리스크 로직(운영 규칙 3 예외의 저장 원천 이동) · 크기 **M** · 상위 스펙 [`CN`](WORK-2026-10-20-cn-downtrend-rs-breakout.md)
>
> **사용자 요청(2026-10-20 원문):** *"하락장일 때 여러 전략을 추가할 수도 있는데 매핑으로 해야 하지 않을까?"* → 오케스트레이터 제안 ①~④ 를 사용자가 *"CN-4 작업해"* 로 수용.
> ① GUI 매핑에 하락장 칸(여러 전략 · 우선순위) ② 하락장 칸 후보 = 코드 허용 목록 `DOWNTREND_ELIGIBLE_KEYS`(현재 1개)만 — 확장은 운영 규칙 3 상 사용자 승인 커밋 ③ 합산 상한 불변(보유 합계 ≤ 2 · 노출 ≤ 20% · 일일손실 −2% 바닥) ④ 켜기/끄기는 매핑 포함 여부로 단일화(`active` 와 이중 원천 금지 — 관계 정의).
>
> ⛔ **CN 의 사용자 판정 Q1~Q10 은 그대로다**(재추론 금지). 이 스펙이 바꾸는 것은 Q8(*"켜고 끄는 자리 = 전략 행 `active`"*)의 **저장 위치**뿐이고, Q8 의 나머지 절반(*"상한·노출은 상수 · `settings.downtrend_*` 무변경"*)은 **상한·노출에 대해 그대로 유지**한다 — 새 settings 키는 매핑 배열 1개뿐이다.

---

## 목적

하락장 진입 전략의 on/off·우선순위를 다른 국면과 같은 **매핑 배열** 하나로 옮기되, 들어갈 수 있는 키는 코드 허용 목록으로 묶고 하락장 합산 상한은 상수로 그대로 둔다.

---

## 0. 필요성 판단 (기획자 소견 · YAGNI)

- 허용 목록이 **1개인 동안 매매 동작은 CN 과 같다**(켜짐 = 그 1개 · 꺼짐 = 0). 사용자 체감 변화는 *"켜는 자리가 전략 행 체크박스 → 매핑 하락장 칸"* 하나다.
- 그런데도 지금 하는 이유: 두 번째 하락장 전략이 승인되는 날 **6개 판정 지점·저장소·동기화·GUI 를 다시 뜯는 대신 허용 목록 1줄 + 그 전략 규칙만 추가**하게 된다. 지금 하든 그때 하든 작업량은 같고, 그때는 새 전략 리스크 검토와 섞인다.
- 그래서 **확장 포인트는 만들지 않는다**: 키별 스키마 버전 표·전략별 트리거 분기 일반화·하락장 전용 상한 설정 키는 **넣지 않는다**. 대신 확장 커밋이 놓치면 안 되는 지점을 **트립와이어 게이트 1개**(G-CN18)가 목록으로 실패시킨다.
- Q0 으로 보류 여부를 묻지만 사용자 지시(*"CN-4 작업해"*)가 있으므로 ★ 는 **진행**이다.

---

## 1. 바뀌는 것 한눈에 — 판정 지점 6 + 저장·동기화

"키 리터럴 1개" → **"허용 목록 ∩ 매핑(∩ 행 유효성)"**. 원천 둘을 정의한다:

- **허용 목록** `DOWNTREND_ELIGIBLE_KEYS = Object.freeze([DOWNTREND_STRATEGY_KEY])` — `engine/state.mjs` 1벌(정책 · 사용자 승인 커밋으로만 바뀐다). `DOWNTREND_STRATEGY_KEY` 는 **그 전략의 정체성**(트리거·시딩·DB 버전 술어)으로 남는다.
- **매핑** `settings.downtrend_strategy_keys` — 사용자 선택 · 배열 순서 = 우선순위.

| 지점 | CN-1 (지금) | CN-4 |
|------|-------------|------|
| P1 `resolveActiveStrategies` DOWNTREND 분기 | 전략 맵에서 키 1개 조회 · settings 안 읽음 | **매핑 배열 순회** → 각 키가 허용 목록 ∩ 맵 존재 ∩ `active !== false` ∩ `allowed_regimes` 정확히 `['DOWNTREND']` 인 것만 · 순서 보존 · 상한은 상수(R2) |
| P2 `screen-candidates` 조기 반환 | `resolveActiveStrategies({regime}, null, loadStrategies())` | 둘째 인자 `loadSettings()` — 목록이 비면 현행 반환(KIS 0) |
| P3 `build-plan` | P1 목록 소비 | **코드 무변경**(P1 목록을 이미 소비한다 · 다전략 배정은 기존 `allocateCandidates` 우선순위 · `capitalPlan.regimeMaxPositions` 2·`regimeExposurePct` 20 이 합산 상한) — 게이트만 갱신 |
| P4 `apply-plan` 4축 | `strategyKey === DOWNTREND_STRATEGY_KEY` | `DOWNTREND_ELIGIBLE_KEYS.includes(strategyKey)` · 나머지 3축(몫·후보 수 ≤ 2·노출 ≤ 20) 불변 · **매핑은 읽지 않는다**(R6) |
| P5 데몬 `entryStrategyKeys` | `[DOWNTREND_STRATEGY_KEY]` 리터럴 | `r.list.map(x => x.key)` (= P1 결과) |
| P6 GUI 저장 경계·DB | `validateStrategy` 키 리터럴 · `0031` CHECK 리터럴 | `validateStrategy` 는 GUI 사본 `DOWNTREND_ELIGIBLE_KEYS` · `validateMapping` 에 하락장 칸 규칙(R8) · **`0031` 무변경**(허용 목록 = 그 리터럴 1개) |
| 신규 저장소 | — | `0032` `settings.downtrend_strategy_keys text[]`(nullable · default 없음 · CHECK 없음 · 트리거 없음) · 미러 컬럼 투영(R10) · 동기화 규칙(R11) |

---

## 2. 데이터 모델

### 2.1 `settings.downtrend_strategy_keys` — 4상태 (로컬 `state/settings.json`)

| 값 | 의미 | 엔진 (P1) | 경고 |
|----|------|-----------|------|
| 부재(`undefined`) | 시딩 전 이행 상태 | 빈 목록 | **1건** `settings.downtrend_strategy_keys 없음 — 시딩 전 · 하락장 진입 0` |
| `[]` | 사용자가 끈 상태 = **정상 opt-out** | 빈 목록 | **0건**(CN 불변식 "꺼져 있으면 무경고" 승계 — 다른 국면의 `[]` 경고와 **다르다**) |
| `["downtrend-rs-breakout", …]` | 켜짐 · 순서 = 우선순위 | 원소별 판정(R1) | 배제 원소마다 1건 |
| 그 밖(문자열·객체·`null`) | 손상 | 빈 목록 | 1건 `배열이 아님` |

- ⛔ `REGIME_PREFIX` 에 DOWNTREND 를 넣지 않는다 — 이 키는 `<prefix>_strategy_keys` 족이 아니다. `loadSettings` 의 승계 루프(`:261-266`)·`intOrKeep` 루프(`:278-285`)는 **무변경**이고, `loadSettings` 는 이 키를 **만들지도 고치지도 않는다**(부재는 부재로 · 손상은 손상 그대로 반환 — 판정은 P1 이 한다).
- ⛔ `downtrend_max_positions`·`downtrend_exposure_pct` 를 만들지 않는다 — 상한·노출은 상수 `DOWNTREND_MAX_POSITIONS`·`DOWNTREND_EXPOSURE_PCT` (CN Q8 유지).
- 단수 키(`downtrend_strategy_key`)는 없다 — 만들지 마라(`Z-1` 축 · 옛 단수 키는 FK 자리표시자일 뿐).

### 2.2 `active` 와의 관계 — **매핑이 원천, `active` 는 매핑의 거울**

허용 목록 키의 행(`allowed_regimes` 정확히 `['DOWNTREND']`)에 대해:

1. **원천은 매핑 하나다.** 사용자가 바꾸는 자리는 GUI 매핑의 하락장 칸뿐이다. 전략 편집창에서 이 행의 `active` 체크박스는 **보이지 않는다**.
2. **`active` 는 매핑 포함 여부의 거울(`active === downtrend_strategy_keys.includes(key)`)로 유지된다.** 쓰는 주체는 **GUI 매핑 저장 1곳**뿐이다(R9). 이유: 옛 빌드(CN-1·CN-2) 엔진은 `active` 로 켜고 끈다 — 거울이 맞으면 **두 PC·설치본·개발 리포 중 어느 빌드가 읽어도 같은 결론**이 난다.
3. **엔진은 둘의 AND 로 판정한다**(`매핑 포함 ∧ active !== false`). 둘이 어긋나면(손편집·옛 빌드 GUI·쓰기 중단) **꺼짐 쪽**으로 떨어지고 경고 1건을 남긴다 — 어긋남이 켜짐을 만들지 않는다.
4. 다른 국면의 `active`(전략 전역 사용 여부 · 매핑과 별개 축)는 **무변경**이다. 허용 목록 키는 다른 국면에 들어갈 수 없으므로(R8-3) 이 거울 규칙이 다른 국면 동작에 닿지 않는다.

**기각한 대안(재론 금지):** ⓐ 이행 시 `active` 를 전부 `true` 로 뒤집기 — 뒤집힌 `true` 를 옛 빌드가 *켜짐*으로 읽어 **사용자가 켜지 않은 하락장 매매가 다른 PC 에서 시작된다.** ⓑ 엔진이 허용 키의 `active` 를 무시 — 매핑에서 끈 뒤에도 옛 빌드가 `active:true` 로 계속 산다. ⓒ 부팅마다 어긋남을 자동 정정 — 손편집 보정은 "손상을 고치지 않는다" 원칙과 충돌하고 AND 가 이미 안전 방향을 보장한다.

---

## 3. 규칙 (결정론)

**R1 활성 판정 (`resolveActiveStrategies` DOWNTREND 분기).**
1. `settings` 가 객체가 아님 → `empty([\`settings 없음 — DOWNTREND 활성 전략 결정 불가\`])`.
2. `keys = settings.downtrend_strategy_keys`. `undefined` → `empty([부재 경고])` · 배열 아님 → `empty([배열 아님 경고])` · `[]` → `empty([])` **무경고**.
3. `strategies` 가 객체가 아님 → `empty([\`strategies 없음 — DOWNTREND 활성 전략 조회 불가\`])`(배열이 비어 있지 않을 때만 — 3·2 순서를 지킨다: `[]` 이면 전략 맵 손상과 무관하게 무경고).
4. 원소 순회(중복은 첫 등장만): 허용 목록 밖 → `warning(\`${key} 는 하락장 허용 목록 밖 — 제외\`)` · 맵에 없음 → warning · `active === false` → `warning(\`${key} 매핑에는 있으나 사용 꺼짐(active:false) — 제외 · GUI 매핑을 다시 저장하면 맞춰진다\`)` · `allowed_regimes` 가 정확히 `['DOWNTREND']` 아님 → warning · 통과 → `list.push({strategy, key})`.
5. 반환 `regimeMaxPositions: DOWNTREND_MAX_POSITIONS` · `regimeExposurePct: DOWNTREND_EXPOSURE_PCT` — **목록 길이와 무관한 상수**(합산 상한 · ③).
6. ⛔ 코어 키(`core-monthly-factor`)는 허용 목록 밖이라 4 의 첫 검사가 잡는다 — 별도 분기 불필요.

**R2 합산 상한 (불변 · ③).** 하락장 단기 매매 동시 보유 합계 ≤ `DOWNTREND_MAX_POSITIONS`(2) · 노출 ≤ `DOWNTREND_EXPOSURE_PCT`(20) · 일일 손실 한도는 전략값과 −2 중 엄격한 쪽(`computeDailyLossLimit` · `isSaneLossPct` 순서 — CN R9 무변경). 전략별 `max_positions`(1~2)는 각 전략 정원이고 합계가 2 를 넘어도 국면 상한 2 가 자른다(기존 `allocateCandidates`·`evaluateEntry` 규약).

**R3 `screen-candidates` (P2).** `:704` 조건의 둘째 인자를 `loadSettings()` 로. 판독 실패·부재·`[]` → 목록 빔 → 현행 JSON 반환(KIS 0). ⛔ 시딩을 넣지 마라(락 안쪽 시딩은 `build-plan`·`core-monthly` 소유 · 08:00 의 부재는 fail-closed 로 충분 — §4.3 배포 절차가 막는다).

**R4 `build-plan` (P3).** 코드 무변경. ⚠️ 엔지니어 착수 실측: `:1340` `downtrendException` 이 `activeStrategies.length > 0` 만 보는지, 다른 곳에 `DOWNTREND_STRATEGY_KEY` 리터럴이 없는지 확인(현재 grep 0건).

**R5 데몬 (P5).** `currentRegimeParams` DOWNTREND 분기: `entryStrategyKeys: r.list.map((x) => x.key)` · 나머지(상한 상수·코어 0·`allowNewEntry: r.list.some(allow_new_entry)`) 불변. `evaluateEntry` 무변경.

**R6 `apply-plan` (P4).** 키 축만 `DOWNTREND_ELIGIBLE_KEYS.includes(c?.strategyKey)` 로. **settings 를 읽지 않는다** — 다른 국면도 마지막 게이트가 매핑 소속을 재지 않고(전략 맵 FK·`active`·`allowed_regimes` 만 · `:136-137`), 새 판독은 새 실패 경로다. 매핑에서 뺀 키의 손편집 계획은 P5(`entryStrategyKeys`)가 막는다. 거부 문구: *"DOWNTREND 국면에서는 하락장 허용 목록(…)의 전략만 신규 진입 가능"*.

**R7 `validateStrategy` (P6 · `gui/main/strategyFile.ts`).**
1. `DOWNTREND` 를 담을 수 있는 키 = GUI 사본 `DOWNTREND_ELIGIBLE_KEYS` 의 원소(현행 리터럴 비교를 `includes` 로) · 정확히 `['DOWNTREND']` · 정원 1~2 — 문구·거부 규약 현행 유지(⛔ clamp).
2. **허용 키 행의 `active` — 편집 저장은 끄기만 반영한다** (2026-10-20 리뷰 차단 `live:` → 오케스트레이터 판정 ②). `active:false` 입력은 그대로 반영(AND 상 언제나 꺼짐 · 옛 빌드도 꺼짐) · false(손상 포함)→true 는 400 거부(*"하락장 전략은 전략 관리의 하락장 매핑에서 켭니다"*) · true→true·새 행·다른 키는 무접촉(`strategyFile.ts::guardDowntrendActive`). ⛔ 끄기 요청을 조용히 버리지 마라(ok 인데 켜진 채 남으면 매핑 [key] 에서 하락장 매수가 계속된다). 켜는 주체는 R9 하나다.

**R8 `validateMapping` (P6).**
1. 입력에 `downtrend_strategy_keys` 가 **없으면 통과하고 출력에도 싣지 않는다** — `writeMapping` 병합이 파일의 현재 상태(부재 포함)를 보존한다. 렌더러는 저장된 매핑에 이 키가 없으면 하락장 칸을 잠그고 페이로드에서 뺀다(R12-3).
2. 있으면: 배열 · 빈 배열 허용 · 원소는 비어 있지 않은 문자열 · `DOWNTREND_ELIGIBLE_KEYS` 원소 · 전략 맵에 존재 · 그 행의 `allowed_regimes` 가 정확히 `['DOWNTREND']` · 중복 금지. 실패 문구는 기존 국면 문구 형식.
3. **다른 3국면 배열에 허용 목록 키가 들어오면 거부**(CN §12.2-2 의 손편집 경로를 이 키들에 한해 닫는다 · 1줄).
4. `active` 는 보지 않는다(저장이 맞춘다 · R9).

**R9 매핑 저장 = 거울 쓰기 (`gui/main` 매핑 저장 IPC 1곳).** 검증 통과 후 허용 목록 키마다 `before = 현재 파일 매핑 포함 여부` · `after = 새 매핑 포함 여부` 로:
1. **끄는 키**(`before && !after` 또는 `!after && active !== false`): **먼저** `writeStrategy(active:false)` → 그다음 `writeMapping`.
2. **켜는 키**(`after`): **먼저** `writeMapping` → 그다음 `writeStrategy(active:true)`(이미 `true` 면 생략).
3. 순서의 근거: 어느 지점에서 끊겨도 중간 상태는 AND 로 **꺼짐**이다(끄기: `active:false` 가 먼저 · 켜기: 매핑이 먼저이고 `active` 가 아직 `false`). ⛔ 순서를 뒤집지 마라 — 켜기에서 `active:true` 를 먼저 쓰면 옛 빌드가 그 사이 켜진다.
4. 하락장 칸이 잠겨 페이로드에 없으면(R8-1) 이 단계 전체를 건너뛴다.
5. 쓰기 실패는 그대로 던진다(렌더러 오류 표시) — 부분 성공 상태는 3 에 의해 꺼짐 쪽이다.

**R10 미러 투영 (`engine/mirror/map.mjs::settingsRow`).**
1. `DOWNTREND_MAPPING_SCHEMA_VERSION = 32`. 미만이면 컬럼 **생략**(PGRST204 → drain 정지 방지 · `CORE_MAX_SCHEMA_VERSION` 과 같은 형태).
2. 32 이상: 값이 배열이고 원소가 전부 비어 있지 않은 문자열이면 `arr.map(String)`(순서 보존 · `[]` 그대로 · ⛔ 원소 필터·정렬·중복 제거 금지) · 부재면 생략(지어내지 않는다) · 그 밖이면 생략 + 로그 1줄(표시 축 · 매매 무관).
3. DB 쪽 제약이 0 이라(R13) 이 컬럼이 drain 을 멈출 경로는 없다. PATCH 규약(`Z-8`) 그대로 — `pushSettings` 무변경.
4. `strategyRows`·`positionRow` 의 하락장 버전 술어(`DOWNTREND_STRATEGY_KEY` · v31)는 **무변경**(DB 능력의 사실 — 허용 목록이 늘면 키별로 새 마이그레이션과 함께 바뀐다 · G-CN18 이 강제).

**R11 동기화 (`engine/sync/decide.mjs`).**
1. `referencedKeys` 에 `downtrend_strategy_keys` 원소를 더한다(닫힘 R2-5 · pull 한 settings 가 가리키는 원격 전략 행도 함께 받는다).
2. **"원격이 이 컬럼을 아직 표현·보유하지 못한 경우"의 제외 규칙** — `omitDowntrendCol = schemaVersion < 32 || (rSet && rSet.downtrend_strategy_keys == null)`:
   ⓐ 참이면 settings 의 `roundTripLoss`·`lh`·`rh` 계산에서 이 키를 **제외**한다(버전·미전송 때문에 생략된 것이지 손상이 아니다 — CN §12.2-1 `versionOmitted` 와 같은 축 · 세면 settings 묶음 전체가 `unsyncable`/`conflict` 로 막힌다).
   ⓑ pull 이어도 이 키는 원격에서 가져오지 않는다(로컬 보존 — `null` 을 로컬에 심지 않는다).
   ⓒ `schemaVersion >= 32` 이고 원격 값이 `null` 이며 결과가 `agree` 면 **`push` 로 승격**한다("아직 안 올림" = 전략 행 부재 → `push` 와 같은 R2-4 규약).
   ⓓ `configHashes`(기준 해시)도 같은 규칙으로 잰다 — 커밋 뒤 원격 값이 여전히 `null` 이면(이번 실행에서 settings 를 push 하지 않음) 제외 모양으로 해시한다. 그래야 다음 실행의 `L` 과 `B` 가 같은 모양이다.
3. 원격 값이 배열이면 일반 규칙 그대로(3-way · 원격발 값은 매매 입력 — `AU-3` 와 같은 축 · 허용 목록 밖 원소는 P1 이 경고와 함께 제외).
4. **`PROJECTION_VERSION` 은 올리지 않는다** — 올리면 전 설치의 기준이 무효가 되어 대기 편집이 전부 첫 대면 충돌이 된다(CN §12.2-1 과 같은 이유). 새 컬럼의 첫 대면은 2 의 제외·승격 규칙이 소유한다.
5. ⚠️ 왜 DB default 로 피하지 않는가: `0030` 은 default 를 시딩값과 같게 줘서 첫 대면 해시를 맞췄지만, **배열에 default 금지**(0017·0018 · `0030` 머리말이 일반화를 명시적으로 금지)이고 이 값은 사용자마다 다르다(켜 둔 설치는 `[key]`) — default `{}` 면 켜 둔 설치가 첫 대면 충돌이 되고 웹이 그 사이 *꺼짐*을 거짓으로 보인다. `null` = **모름**이 진실이다.

**R12 GUI 표시 (렌더러 · 웹 동형).**
1. **전략 탭 매핑 섹션에 하락장 카드 1장**을 더한다. ⛔ `REGIMES` 배열에 넣지 마라 — 그 배열은 `_max_positions`·`_exposure_pct` 입력과 "최소 1개" 규칙을 함께 몰고 온다(`G-CN13` 이 3개를 잰다). 하락장 카드는 별도 블록이고:
   - 후보(picker) = `allowed_regimes` 에 `DOWNTREND` 가 든 행(저장 경계상 허용 목록 키뿐) · **`active` 로 거르지 않는다**(거울이라 꺼진 키가 꺼져 보이는 것이 정상) · 렌더러 키 리터럴 0 유지.
   - 빈 목록 허용 · 빈 상태 문구 *"비어 있음 — 하락장 신규 진입 0(정상)"*.
   - 상한·노출은 입력칸이 아니라 읽기 전용 표시(상수 `DOWNTREND_EXCEPTION_MAX_POSITIONS`·`_EXPOSURE_PCT` · *"합계 최대 2종목 · 노출 20% · 바꿀 수 없음"*) · 정원 경고는 기존 `capWarning` 을 상한 2 로 재사용.
2. 전략 편집창: `allowed_regimes` 에 DOWNTREND 가 든 행은 **`활성(active)` 체크박스를 그리지 않고** 안내 *"켜기·끄기는 '국면별 매핑'의 하락장 칸에서 합니다"*. 목록의 그 행 배지는 매핑 포함 여부로(`하락장 매핑됨`/`하락장 미사용`).
3. 저장된 settings 에 키가 **부재**면 하락장 카드는 잠금 + *"데몬을 한 번 기동하면 하락장 매핑이 채워집니다(기존 사용 여부 보존)"* · 저장 페이로드에서 생략(R8-1).
4. 어긋남(매핑 포함 ∧ `active:false`, 또는 미포함 ∧ `active:true`) 이면 카드에 경고 1줄 *"하락장 매핑과 사용 여부가 어긋납니다 — 저장하면 맞춰집니다(지금은 꺼짐으로 동작)"*. ⚠️ 미포함 ∧ `active:true` 는 새 엔진에선 꺼짐이지만 옛 빌드는 켜짐이다 — 문구에 *"다른 PC·설치본이 옛 빌드면 켜져 있을 수 있습니다"* 를 붙인다.
5. **판정 원천 전환(`active` → 매핑)** — 아래 3곳 모두 *"매핑 ∩ (행 `allowed_regimes`=DOWNTREND ∧ `active !== false`)"* 를 쓴다(엔진 AND 와 같은 식 · 순수 함수 `operatingRules.ts` 2벌에 1개):
   - 운용 원칙 카드 2벌: 켜짐(이름 목록 · 순서대로) / 꺼짐(`[]` 또는 AND 결과 0) / 모름(웹: 컬럼 `null`·부재 = v32 미만·미전송 · GUI: 키 부재·판독 실패). 문구 *"하락장에서는 하락장 매핑에 넣은 전략만 합계 최대 {2}종목 진입합니다(매핑이 비면 신규 진입 0)"* — "1개만" 표현 제거.
   - GUI 제어 탭 C-3(`DaemonControl` · `App.tsx` 의 `downtrendStrategy` 4상태): `on`/`off`/`none`(허용 행 없음)/`null`(모름) 정의를 위 식으로.
   - 전략 탭 각주 문구(`:804-805` *"DOWNTREND 는 매핑이 없습니다 …"*) 교체.
6. 용어 사전 `downtrend` 본문 1문장(*"하락장 매핑에 넣은 하락장 전용 전략만 …"*) · `aka` 유지. `G-Z11 ⓓ` 용어(`정원`·`국면 동시보유 상한`) 유지.
7. `operatingRules.ts` 주석 *"⛔ settings.downtrend_* 는 없다"* → *"상한·노출 설정 키는 없다(상수) · 매핑 배열만 있다"*.

**R13 마이그레이션 `0032` (번호는 커밋 시점 최대+1 · `BB`).**
```sql
alter table public.settings add column if not exists downtrend_strategy_keys text[];
insert into public.schema_version (version) values (32) on conflict do nothing;
notify pgrst, 'reload schema';
```
- **nullable · default 없음**(R11-5) · **CHECK 없음**(DB 는 판정 원천이 아니다 · CHECK 가 있으면 손편집 원소 1개가 투영 생략 → settings `unsyncable` 로 번진다 — `0030` 머리말과 같은 논거) · **FK 트리거 없음**(settings 는 drain 맨 앞이라 같은 drain 의 strategies 행보다 먼저 나간다 — 트리거가 있으면 새 전략 키를 넣은 첫 push 가 4xx 로 버려진다).
- ⛔ `0017` FK 트리거를 이 컬럼으로 넓히지 마라 · ⛔ `not null`·default 를 주지 마라.
- 웹 `VITE_APP_MIN_SCHEMA_VERSION` 은 6 유지.

**R14 텔레그램·1단계 문구 (`premarket.mjs`).** 활성 문구를 *"하락장 — 하락장 매핑 전략({이름들})만 합계 최대 {DOWNTREND_MAX_POSITIONS}종목 · 다른 전략 신규 진입 0."* 으로(이름은 `screen` 출력 또는 P1 목록 · 리터럴 금지). 비활성 문구 현행 유지.

---

## 4. 이행 — `ensureLocalSeed` · 배포

### 4.1 settings 백필 (3분기 · `fillMissing` 규약 그대로)

| 상태 | 처리 |
|------|------|
| **부재** | 물질화. 값 = `DOWNTREND_ELIGIBLE_KEYS.filter(k => 이번 부팅 전부터 있던 행 ∧ row.active === true ∧ allowed_regimes 정확히 ['DOWNTREND'])` — **배포된 CN 의 켜짐/꺼짐을 그대로 옮긴다**(켰으면 `[key]`, 아니면 `[]`). "이번 부팅 전부터 있던 행" = strategies 단계(`a`)가 이번에 **새로 채우거나 새로 만든 행이 아님**(`a.wrote === 0 && !a.filled.includes(k)`) — 시딩값을 사용자 의도로 읽지 않는다(시딩 `active:false` 라 결과는 같지만 판정을 시딩값에 기대지 않는다). |
| **`[]`** | 절대 채우지 않는다(사용자가 끈 기록된 상태 · `Z-3` 3분기 ⓑ). |
| **존재하는 배열** | 무접촉. 규칙 10 의 **무효 참조 제거만** 이 배열에도 적용(전략 맵에 없는 키 제거 · 추가·치환 0 · 비어도 채우지 않음) — `pruneInvalidStrategyKeys` 의 순회 대상에 이 필드를 더한다. 허용 목록 밖 원소는 **제거하지 않는다**(손상은 고치지 않는다 · P1 이 경고와 함께 제외). |
| **손상(배열 아님)** | 무접촉 · P1 fail-closed(경고). |
| **strategies 판독 실패(`a.value === null`)** | 이번 부팅엔 **물질화하지 않는다**(의도를 모르는 채 `[]` 를 심으면 켜 둔 사용자의 설정이 조용히 꺼진다) — 다음 부팅에 다시 판정. 그 사이 P1 = 부재 경고 · 진입 0(안전 방향). |
| **settings 판독 실패** | 파일 무접촉(현행 ⓒ). |

- 신규 설치(파일 없음): `SETTINGS` 기본에 `downtrend_strategy_keys: []` — 시딩 전략 행 `active:false` 와 거울이 맞는다(CN Q9 *"배포 직후 꺼짐"* 승계).
- 시딩 상수 `STRATEGIES['downtrend-rs-breakout'].active` 는 **`false` 유지**(거울: 기본 매핑 `[]`).
- ⛔ **`active` 를 이행에서 바꾸지 않는다**(§2.2 기각 ⓐ) — 물질화 결과가 기존 `active` 와 정의상 일치하므로 바꿀 필요도 없다.
- 이 키는 `multiShapeDefaults` 의 국면 루프에 넣지 않는다(그 루프는 `DEFAULT_STRATEGY_KEYS` 3국면 · 단수 키 승계 규약) — `defaultsFor` 에 별도 항목으로 둔다. 판정에 strategies 결과가 필요하므로 `ensureLocalSeed` 가 `a` 결과를 settings `defaultsFor` 로 넘긴다(규칙 10 이 `a.value` 를 넘기는 것과 같은 배선).
- 로그: `누락 키 1건 추가: downtrend_strategy_keys` 뒤에 `(기존 하락장 전략 사용 여부 승계: 켜짐|꺼짐)`.

### 4.2 미러·동기화 이행
- 원격 v31(0032 미적용): 투영 생략(R10-1) · 동기화 제외(R11-2ⓐ) → **settings 묶음이 `unsyncable` 이 되지 않는다**(CK 때와 다른 점 · 의도).
- 데몬 첫 부팅이 `ensureSchema` 로 0032 적용 → 원격 `null` → 부팅 push 게이트에서 R11-2ⓒ `agree→push` → 미러가 settings 를 PATCH(컬럼 포함) → 이후 정상 3-way.
- 옛 빌드(이 컬럼을 모르는 PC): PATCH 라 이 컬럼을 건드리지 않는다 · pull 할 때 `pick(rSet, 자기 투영 키)` 라 이 컬럼을 무시한다 · 엔진은 `active` 로 판정 — §2.2 거울 덕에 새 빌드와 같은 결론.

### 4.3 배포 절차 (mini_pc · 데몬 중지 상태에서)
1. **개발 리포·설치본·다른 PC 를 같은 날 갱신**(`BB`·`BT` 규약). 거울 규칙이 옛 빌드와의 공존을 안전 방향으로 묶지만, 옛 빌드 GUI 에서 전략 행 `active` 를 켜면 그 PC 는 매핑과 무관하게 켜진다(R12-4 문구).
2. 배포 직후 **데몬 중지 상태에서** `node scripts/seed-strategies.mjs` 1회 → 출력에 `downtrend_strategy_keys` 와 승계 결과 확인(데몬이 떠 있으면 CLI 는 거부한다 — 그때는 다음 데몬 기동이 같은 일을 한다). 이유: 08:00 1단계 `screen-candidates` 는 시딩하지 않으므로, 시딩 전 첫 DOWNTREND 날은 켜 둔 설치라도 그날 하락장 후보 0(안전 방향이지만 하루 손실).
3. 데몬 1회 기동(또는 다음 08:55 자동 START) → 0032 적용 · settings push 확인(웹 운용 원칙 카드가 *모름* → 켜짐/꺼짐으로 바뀜).
4. GUI `build:renderer`·`build:main` 후 Electron 재기동(단일 인스턴스 함정).

---

## 5. 불변식

- 하락장 진입 가능 키 ⊆ `DOWNTREND_ELIGIBLE_KEYS` ∩ `downtrend_strategy_keys` ∩ {`active !== false` ∧ `allowed_regimes` = `['DOWNTREND']`}. 어느 하나라도 모르면(부재·손상·판독 실패) 진입 0.
- 동시 보유 합계 ≤ 2 · 노출 ≤ 20% · 일일 손실 −2% 바닥 · 코어 신규 0 — **목록 길이와 무관**.
- `[]` 인 DOWNTREND 날은 CN 의 비활성 날과 **바이트 단위로 같다**(1단계 KIS 0 · 빈 계획 · 무경고).
- `regime.json.params.allowNewEntry` 는 DOWNTREND 에서 계속 `false`(국면 표 불변).
- 매핑과 `active` 의 어긋남은 언제나 꺼짐 쪽으로 판정된다. 거울을 쓰는 주체는 GUI 매핑 저장 1곳이고 쓰기 순서는 중간 상태를 꺼짐으로 둔다.
- 매핑에서 빼도 **보유 포지션은 팔지 않는다** — 진입 당시 전략으로 관리(§5.2.1) · 하루 보유 익일 시가 청산은 그대로 집행.
- `apply-plan` 은 거부만 한다(clamp 금지) · 손절 우선 §6.1 · 손절선 하향 금지 — 무변경.
- 허용 목록 확장은 사용자 승인 커밋이고, 그 커밋은 G-CN18 이 나열하는 지점을 함께 바꾼다.

---

## 6. 토큰·비용 영향

- **LLM: +0회/일**(전부 룰).
- **KIS: +0** — CN Q7 승인 범위(DOWNTREND 거래일 1단계 약 +182건 등)의 조건이 *"그 전략이 활성인 날"* → *"하락장 매핑이 비어 있지 않은 날"* 로 이름만 바뀐다. 선발 풀이 같아 전략 수가 늘어도 KIS 는 늘지 않는다(1단계 경로 1회).
- Supabase 마이그레이션 1건(컬럼 1개 · 무료 범위) · 인프라 추가 없음.

---

## 7. 사용자 판정

| Q | 질문 | ★ 권장 | 비고 |
|---|------|--------|------|
| **Q0** (비차단) | 허용 목록이 1개인 동안 CN-4 는 켜는 자리만 바뀐다(§0). 두 번째 하락장 전략 승인 때까지 보류할까? | ★ **진행**(사용자 지시 *"CN-4 작업해"*) | 보류의 대가 0 · 그때 같은 작업을 새 전략 검토와 함께 한다. 답이 없으면 ★ 로 진행 |

나머지(§2.2 거울 관계 · 이행 규칙 · `apply-plan` 매핑 미판독 · 0032 무제약 · 동기화 제외·승격 · GUI 카드 분리)는 **기획자 권한으로 확정**했다. 이행은 배포된 CN 의 켜짐/꺼짐을 그대로 옮기므로 사용자 의도 확인이 필요 없다.

---

## 8. CLAUDE.md 개정 문안 (후보 · 실제 수정은 CN-4a 구현 커밋에서)

**운영 규칙 3** — 현행 첫 문장의 *"예외는 하락장 전용 전략 `downtrend-rs-breakout` 하나뿐이다 (`CN` · 2026-10-20 사용자 승인). 그 전략만 ·"* 을 다음으로:
> 예외는 **하락장 허용 목록(`DOWNTREND_ELIGIBLE_KEYS` · 현재 `downtrend-rs-breakout` 1개)에 있고 GUI 하락장 매핑에 넣은 전략뿐이다** (`CN` · `CN-4` · 2026-10-20 사용자 승인). 그 전략들만 · 합계로 ·

(뒤의 *"단기 매매 몫만 · 동시 보유 ≤ 2 … 넓히는 변경은 사용자 승인 사항)"* 은 유지 · 끝에 *"허용 목록에 키를 더하는 것도 넓히는 변경이다."* 1문장 추가.)

**헤더 CN 조항** — 첫 구절을 다음으로 교체하고 나머지(⛔ `REGIME_PREFIX` … 23514 실측)는 유지:
> ⛔ **DOWNTREND 예외를 "허용 목록 ∩ 하락장 매핑" 밖으로 넓히지 마라 (`CN` · `CN-4`)** — 허용 목록은 `engine/state.mjs::DOWNTREND_ELIGIBLE_KEYS` 1벌(GUI 사본 `strategyFile.ts` · DB 는 `0031` 리터럴)이고 넓히는 것은 사용자 승인 커밋이다(G-CN18 이 함께 바꿀 지점을 나열한다) · 판정 지점은 `resolveActiveStrategies` DOWNTREND 분기(매핑 순회) · `screen-candidates` 조기 반환 · `build-plan` · `apply-plan` 4축(키 축 = 허용 목록 · ⛔ 매핑 판독을 넣지 마라) · `evaluateEntry` `entryStrategyKeys`(= P1 목록) · `strategyFile.ts`·`0031` CHECK 여섯 · ⛔ **매핑 `[]` 에 경고를 붙이지 마라**(정상 opt-out · 다른 국면의 `[]` 와 다르다) · ⛔ **허용 키의 `active` 를 매핑과 따로 쓰는 경로를 만들지 마라** — `active` 는 매핑의 거울이고 쓰는 곳은 GUI 매핑 저장 1곳(끄기 = `active:false` 먼저 · 켜기 = 매핑 먼저 · 뒤집으면 옛 빌드가 그 사이 켜진다) · 엔진은 둘의 AND · ⛔ 이행에서 `active` 를 뒤집지 마라(옛 빌드가 켜짐으로 읽는다) · ⛔ `0032` 컬럼에 default·CHECK·FK 트리거를 주지 마라 · ⛔ 동기화의 원격 `null`·v32 미만 제외 규칙을 지우지 마라(지우면 배포 직후 settings 묶음이 첫 대면 충돌로 막힌다) · 상한·노출은 settings 가 아니라 상수 `DOWNTREND_MAX_POSITIONS`·`DOWNTREND_EXPOSURE_PCT` 다(⛔ `settings.downtrend_max_positions`·`_exposure_pct` 를 만들지 마라 · 설정 키는 매핑 배열 `downtrend_strategy_keys` 하나뿐) ·

(기존 *"⛔ `settings.downtrend_*` 를 만들지 마라"* 구절은 위 괄호로 대체된다.)

---

## 9. 배정

| 작업 | 내용 | 담당 |
|------|------|------|
| **CN-4a** 엔진·스크립트·main | R1·R3·R5·R6 · `DOWNTREND_ELIGIBLE_KEYS` · R7·R8·R9(`gui/main` 저장 경계·IPC) · R10·R11 · R13 `0032` · R14 · §4.1 시딩 · 게이트(§10) · CLAUDE.md 규칙 3·헤더 조항(§8) · 문서(ARCHITECTURE §4.1 `:263` · SystemDesign settings 표 · `docs/TradingStrategy.md` 제약 #2 · CN 스펙 R1-3 각주) | trading-engineer |
| **CN-4b** 표시 | R12(전략 탭 하락장 카드·편집창 체크박스 제거·어긋남 경고 · 운용 원칙 카드 2벌 · C-3 · 용어 사전) · 웹 `useOperatingRules` 판독 · `build:renderer`·`build:main` · 웹 `npx tsc --noEmit` | dashboard-designer |
| 구현 리뷰 | CN-4a·CN-4b — 차단 항목은 커밋 게이트(특히 `race:` R9 쓰기 순서 · `atomic:` · `guess:` §4.1) | code-reviewer |
| 커밋·배포 | 사용자 요청 시 · §4.3 절차(같은 날 전 설치 · 시딩 CLI · 데몬 1회 기동) | git-release-manager |

**의도적으로 바뀌는 기존 게이트(목록을 먼저 고치고 구현한다):** `G-CN1`(키 리터럴 조회 → 매핑 순회) · `G-CN4`(screen 둘째 인자) · `G-CN6`(키 축 `includes`) · `G-CN7`(`entryStrategyKeys` 리터럴 → 목록) · `G-CN10`(GUI 사본 이름) · `G-CN11`(settingsRow 컬럼 단언 추가) · `G-CN13`(판정 원천 `active` → 매핑 · `REGIMES` 3개 단언은 **유지**) · `G-N5`(DOWNTREND 빈 목록 무경고 조건 = 매핑 `[]`) · `test-operating-rules`(웹↔GUI deepEqual 입력에 settings 추가) · 시딩 계열(`G-N29`·`G-N31`·`G-D43`·`G-Z4`)은 새 키 물질화 1회 반영 — ⚠️ `G-N31`(*"채울 것이 없으면 다시 쓰지 않는다"*)이 두 번째 실행에서 여전히 0 쓰기인지 확인. 엔지니어는 `rg "DOWNTREND_STRATEGY_KEY|downtrend" scripts/test-*.mjs` 전수를 **바뀌는 것·그대로인 것** 표로 리뷰 요청에 첨부한다.

---

## 10. 게이트 계획 (값 단언 + 소스 grep 병행 · 역주입은 exit code 로만)

| ID | 성질 | 역주입 |
|----|------|--------|
| G-CN1 (갱신) | P1: 부재 → 빈 목록 + 경고 1 · 문자열 → 경고 1 · `[]` → 빈 목록 **경고 0**(strategies 가 `null` 이어도 0) · `[key]`+활성 → 목록 1·상한 2·노출 20 · `[key]`+`active:false` → 빈 목록 + 경고 1 · `['my-custom']`(행이 DOWNTREND 허용이어도) → 허용 목록 밖 경고 · 맵에 없는 키 → 경고 · 중복 → 1회 · settings `null` → 경고 1 | `[]` 에 경고 추가 → 빨강 · AND 에서 `active` 검사 제거 → 빨강 · 허용 목록 검사 제거 → 빨강 |
| G-CN2 (유지+) | `REGIME_PREFIX` 3개 · `loadSettings` 가 `downtrend_strategy_keys` 를 **만들지도 고치지도 않는다**(부재 → 부재 · `"x"` → `"x"`) | `loadSettings` 에 기본값 `[]` 주입 → 빨강 |
| G-CN4 (갱신) | `screen-candidates` DOWNTREND: 매핑 `[]`·부재·settings 손상 → KIS mock 0 · `[key]`+활성 → 락 획득 · grep `loadSettings()` 가 `:704` 조건에 있음 | 둘째 인자 `null` 복원 → 빨강 |
| G-CN5 (갱신) | `build-plan` DOWNTREND: 매핑 `[]` → 빈 계획 · `[key]` → 후보 키 ⊆ 허용 목록 · 코어 0 · `regimeMaxPositions` 2 | |
| G-CN6 (갱신) | `apply-plan`: 허용 목록 밖 키 → exit 1 · grep `DOWNTREND_ELIGIBLE_KEYS.includes` · apply-plan 이 `loadSettings` 를 import 하지 않음 | 키 축 제거 → 빨강 |
| G-CN7 (갱신) | `currentRegimeParams` DOWNTREND 반환의 `entryStrategyKeys` = P1 목록 키(값) · grep `entryStrategyKeys: [DOWNTREND_STRATEGY_KEY]` 0건 | 리터럴 복원 + 매핑 `[]` 픽스처 → 빨강 |
| G-CN10 (갱신) | `validateStrategy`: 사본 `DOWNTREND_ELIGIBLE_KEYS` = 엔진 값(deepEqual) · 허용 키 행 저장 시 `active` 입력이 파일 값을 바꾸지 않음(main 핸들러) | |
| G-CN11 (갱신) | `0032` 문자열: `add column if not exists downtrend_strategy_keys text[]` · 같은 줄에 `default`·`not null` 0 · 파일에 `check`·`trigger` 0 · `settingsRow(…, 31)` 컬럼 부재 · `(…, 32)` `[]`·`[key]` 그대로(순서 보존) · 부재 → 컬럼 부재 · `"x"` → 컬럼 부재 + 로그 · 미러 스텁에서 v32 drain 정상 | 버전 가드 제거 → v31 스텁에서 drain 정지 → 빨강 |
| **G-CN14** (신규) 시딩 이행 | 임시 루트 픽스처: ⓐ 빈 루트 → settings `[]` · 행 `active:false` ⓑ CN 이전 설치(행 없음) → 행 추가 `active:false` · `[]` ⓒ CN 설치 `active:false` → `[]` ⓓ CN 설치 `active:true` → `[key]` · `active` 불변 ⓔ 기존 `[]` + `active:true` → `[]` 그대로(채우지 않음) ⓕ 기존 `['ghost']`(맵에 없음) → `[]`(규칙 10) ⓖ 기존 `['my-custom']`(맵에 있음·허용 밖) → 무접촉 ⓗ strategies 손상 → settings 에 키 **부재 유지** ⓘ 손상값 `"x"` 무접촉 ⓙ 2회차 실행 쓰기 0 · 전 픽스처에서 strategies 파일의 `active` **바이트 불변** | 부재 판정을 `!target[k]` 로 → ⓔ 빨강 · `a.value` null 일 때 `[]` 물질화 → ⓗ 빨강 · 이행에서 `active` 뒤집기 → 빨강 |
| **G-CN15** (신규) 매핑 저장 거울 | R9: 켜기 → 쓰기 순서 settings → strategies(파일 쓰기 스파이) · 끄기 → strategies → settings · 각 첫 쓰기 직후 상태로 P1 을 돌리면 빈 목록(중간 상태 꺼짐) · 페이로드에 키 없음 → strategies 쓰기 0 · `validateMapping` R8 1~3(부재 통과·출력 미포함 · 허용 밖·맵 없음·중복 거부 · `[]` 통과 · 다른 국면 배열에 허용 키 → 거부) | 켜기 순서 뒤집기 → 빨강 |
| **G-CN16** (신규) 동기화 | `planConfig`: 원격 v31 + 로컬 `[key]` → settings `unsyncable` 아님 · push 행에 컬럼 없음 / v32 + 원격 `null` + 기준(옛 모양) + 로컬 `[]`·`[key]` → `push`(충돌 아님) · pull 이어도 로컬 값 보존 / 원격 배열 ≠ 로컬 + 기준 = 로컬 → `pull` 로 원격 값 수용 · `referencedKeys` 가 하락장 원소 포함(원격 전용 전략 행 pull) · `configHashes` 가 원격 `null`·미push 시 제외 모양 · `PROJECTION_VERSION` 1 유지 | 제외 규칙 제거 → v32-null 픽스처 `conflict` → 빨강 · `agree→push` 승격 제거 → 빨강 |
| G-CN13 (갱신 · 렌더러) | 판정 원천: 운용 원칙 순수 함수 2벌이 settings 매핑을 입력으로 받고 웹↔GUI deepEqual · 켜짐·꺼짐·모름(웹 `null`) 3상태 값 단언 · `App.tsx` 가 매핑에서 4상태 · 하락장 카드 picker 가 `active` 로 거르지 않음(grep) · 편집창 DOWNTREND 행에 `active` 체크박스 0 · 렌더러 키 리터럴 0 · `REGIMES` 3개 유지 · 문구 *"1개만"* 0건 | `active` 기반 판정 복원 → 빨강 |
| **G-CN17** (신규) 어긋남 | P1 이 (포함 ∧ `active:false`)·(미포함 ∧ `active:true`) 둘 다 빈 목록 · 앞쪽만 경고 1(뒤쪽은 미포함이라 순회 대상 아님) · GUI 경고 문구 2종 값 단언 | |
| **G-CN18** (신규) 확장 트립와이어 | `DOWNTREND_ELIGIBLE_KEYS.length === 1` 이 아니면 실패하고 메시지로 함께 바꿀 지점을 나열한다: ① 사용자 승인 기록(운영 규칙 3) ② GUI 사본 ③ 새 strategies CHECK 마이그레이션(`0031` 의 키 리터럴) ④ `map.mjs` `strategyRows`·`positionRow` 버전 술어(키별) ⑤ `strategyRules` 규칙·`intradayTrigger` 대상 여부 ⑥ 시딩 행 ⑦ CN-0 같은 공급량 실측. 확장 커밋은 이 게이트의 기대 길이를 같은 커밋에서 올린다 | 목록에 키 추가 → 빨강 |

---

## 11. 검증 방법

1. `node scripts/test-gate.mjs` 전부 ✅(O-3 기존 FAIL 제외) + 위 역주입 각 1회(exit code) · `test-supabase-mirror` · `test-operating-rules` · `test-glossary` · `build:renderer`·`build:main` · 웹 `npx tsc --noEmit`.
2. **이행 실물(임시 `STOCK_ROOT`):** 배포된 CN 상태 파일 두 벌(`active:false` / `active:true`)을 복사해 `node scripts/seed-strategies.mjs` → `[]` / `["downtrend-rs-breakout"]` · strategies 파일 바이트 불변 · 2회차 쓰기 0.
3. **GUI:** 전략 탭 하락장 카드에서 추가·제거·순서 → 저장 → `settings.json` 배열과 `strategies.json` 의 그 행 `active` 가 함께 바뀜 · 편집창에 그 행 `active` 체크박스 없음 · 다른 국면 카드 picker 에 그 전략 없음 · 키 부재 파일에서 카드 잠금.
4. **원격:** 0032 적용 전(v31) `sync-state` → settings `unsyncable` 아님 · 데몬 기동 후 v32 · settings 행 `downtrend_strategy_keys` 가 로컬과 같음 · 웹 운용 원칙 카드 3상태 전이(모름 → 꺼짐/켜짐).
5. **드라이런(첫 DOWNTREND + 매핑 `[key]`일 · 백로그 🔬 `CN` 행에 합친다):** CN §10-2 항목 그대로 + 1단계 문구에 전략 이름 · 매핑 `[]` 날 CN 비활성 회귀(§10-3)와 동일.

---

## 12. 구현 기록 — CN-4a (trading-engineer · 2026-10-20 · 미커밋 · 리뷰 대기)

**범위:** R1·R3·R5·R6·R7·R8·R9·R10·R11·R13·R14 · §4.1 · 게이트 G-CN1·2·4·5·6·7·10·11 갱신 + G-CN14~18 신규 · CLAUDE.md 규칙 3·헤더 CN 조항(§8 문안) · 문서(ARCHITECTURE §4.1 · SystemDesign settings 각주 · TradingStrategy 제약 #2 표 · CN 스펙 R1-3 각주). R4 실측: `build-plan` 의 `downtrendException` 은 `activeStrategies.length > 0` 만 보고 키 리터럴 0건 → 코드 무변경.

**검증:** `test-gate` 1013건 ✅ · ❌ 1건 = O-3(기존) · 역주입 15종(G-CN1 ×3 · 2 · 4 · 6 · 7 · 11 · 14 ×3 · 15(쓰기 순서 · build:main 재빌드) · 16 ×2 · 18) 전부 exit 1 → 원복 · `test-supabase-mirror` 609 ✅ · `test-operating-rules` 29 ✅ · `test-glossary` ✅ · `test-env-config`·`test-account-lock`·`test-eodexit-settle` ✅ · `test-command-queue` 4건 ❌ 는 변경 전과 동일(기존) · `build:main`·`build:renderer`·gui `tsc --noEmit` ✅ · §11-2 이행 실물(임시 `STOCK_ROOT` · 시딩 CLI): `active:false` → `[]` · `active:true` → `["downtrend-rs-breakout"]` · strategies 바이트 불변 · 2회차 채움 0.

**스펙과 다른 점 (리뷰 확인 요청):**
1. **P1 — 순회 후 목록이 비면 상한 0**(`empty(warnings)`). R1-5 의 "목록 길이와 무관한 상수" 는 통과 원소가 있을 때만 적용했다 — 빈 목록이면 데몬은 어차피 fallback(상한 0)이고 다른 국면의 빈 반환과 같은 모양이다.
2. **R9 끄는 키 조건을 `!after && active !== false` 하나로** — 스펙의 `before && !after` 중 `active` 가 이미 `false` 인 경우는 쓰기가 무변경이라 생략했다(결과 동일 · 쓰기 수만 줄었다).
3. **R7-2 는 리뷰 판정 ②로 정정했다**(위 R7-2 본문) — 첫 구현(`keepMirroredActive` · 기존 값 유지)은 편집창의 끄기 요청을 조용히 버려 차단(`live:`)됐다. 현행 `guardDowntrendActive`: 끄기 반영 · false(손상 포함)→true 거부. 게이트 G-CN10 · 빌드 산출물 신선도 G-CN0.
4. **R11-2ⓒ 승격은 로컬 투영에 컬럼이 실릴 때만** — 로컬이 부재·손상이면 올릴 값이 없어 승격하면 매 실행 헛 push 가 된다.
5. **R11 의 v32 판정은 상수 대신 투영에 묻는다**(`settingsRow({id:1, downtrend_strategy_keys: []}, v)` 가 컬럼을 싣는가) — `decide.mjs` 는 `node:crypto` 외 import 0 규약(G-AU1 ⓓ)이라 버전 상수 사본을 두지 않았다.
6. **R11-2ⓓ `configHashes` 에 인자 `remoteDowntrendNull` 추가** — `sync-state` 가 *원격 값 null ∧ 이번 push 행에 컬럼 없음* 으로 계산해 넘긴다.
7. **R14 이름은 P1 목록의 `display_name`**(`premarket.mjs::downtrendNames` · 판독 실패면 이름 생략). 활성 판정 원천은 그대로 선발 출력(`reason`).
8. **G-CN17 의 GUI 경고 문구 2종 값 단언은 CN-4b(렌더러) 몫으로 남겼다** — 이번 게이트는 엔진 축만.
9. **목록 밖 게이트·픽스처 갱신**(의도적 · 새 키 반영): `G-N5`(조건 = 매핑 `[]`) · `G-N6d`·`G-D45c`·`G-CN9` 픽스처에 매핑 키 · `G-AH8` grep(둘째 인자 `loadSettings()`) · `G-CK7` 시드 왕복을 v32 에서 · `test-supabase-mirror` 의 "DOWNTREND 무경고" 단언을 `[]`(무경고)·부재(경고) 2건으로 · 미러 스텁에 0032 컬럼 흉내(PGRST204 · 22P02) + CN-4 블록.
10. **부재 경고는 데몬 fallback 경보(`활성 전략 결정 실패` · 하루 1회 마커)로 나간다** — 안내 문구는 공용(*"GUI 전략 탭에서 국면별 전략을 선택하세요"*)이다. 정상 경로에선 데몬 부팅의 `ensureLocalSeed` 가 먼저 물질화하므로 strategies 판독 실패일 때만 닿는다.
11. ⚠️ **CN-4a 단독 배포 금지 — CN-4b 와 같은 커밋·같은 날.** 4a 만 들어가면 렌더러가 하락장 칸을 보내지 않고(R8-1 · 거울 단계 생략) 편집창의 `active` 체크박스는 R7-2 로 **끄기만** 반영되고 켜기는 400 이라 **GUI 에서 하락장 전략을 켤 길이 없다**(끄기는 가능 · 엔진 동작은 이행된 매핑 그대로 · 안전 방향).

`rg "DOWNTREND_STRATEGY_KEY|downtrend" scripts/test-*.mjs` 표(바뀌는 것·그대로인 것)는 리뷰 요청에 첨부한다.

---

## 13. 구현 기록 — CN-4b (dashboard-designer · 2026-10-20 · 미커밋 · 리뷰 대기)

**범위:** R12 전부 — 전략 탭 하락장 카드(`REGIMES` 밖 별도 블록 · picker = 허용 국면에 DOWNTREND 든 행 · `active` 로 거르지 않음 · 빈 목록 허용 · ▲▼ 우선순위 · 상한 2·노출 20%·−2% 읽기 전용 · 키 부재면 잠금+페이로드 생략) · 어긋남 경고(G-CN17 문구 2종) · 운용 원칙 카드 2벌·C-3 판정 원천 `active` → 매핑(`downtrendMappingOf` 순수 함수 2벌 · 켜짐/꺼짐/없음/모름) · 웹 `Settings.downtrend_strategy_keys?` (부재·null = 모름) · 용어 사전 · G-CN13 갱신 · G-CN17 GUI 문구 단언 · `test-operating-rules` A2b 재작성.

**스펙과 다른 점:** (1) 편집창 `active` 체크박스는 *제거*가 아니라 **끄기만 가능** — 4a 리뷰 수정(main: 하락장 행 false→true 는 400)에 맞춰 저장값이 꺼짐이면 잠그고 사유를 표시, 켜짐이면 해제 가능(끄기). (2) 우선순위는 드래그 대신 ▲▼ 버튼. (3) 하락장 행 목록 배지: 매핑이 있으면 `하락장 매핑됨/미사용`이 `활성/비활성`을 대신한다.

**검증:** `test-gate` 1014 ✅ · ❌ 1건 = O-3(기존) · 역주입 2종(G-CN13: 웹 카드 판정을 `ex?.active` 로 복원 · G-CN17: GUI 경고 문구 변경) 각각 exit 1 확인 후 원복 · `test-operating-rules` 29 ✅ · `test-glossary` ✅ · `build:renderer`·`build:main`·gui/web `tsc --noEmit` ✅.

---

> **면책:** 이 문서는 모의투자 자동매매 시스템의 설계 스펙이며 투자 자문이 아니다. 하락장 매수는 손실 위험이 크고, 모든 수치(상한·비중·손절·익절)는 실측 근거가 없는 사용자 판정값이다. 모의투자 성과는 실거래 성과를 보장하지 않는다.
