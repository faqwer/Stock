# WORK — 단계 4: 전략 테이블화

> **상위 설계:** [`SystemDesign.md`](../SystemDesign.md) §11-1(전략 파라미터 저장 위치) · §12 단계 4 · [`ARCHITECTURE.md`](../ARCHITECTURE.md) §4.1(국면별 기본값 표)
> **선행 단계:** 단계 3(명령 큐 + 원격 STOP) — 종결. 이 단계는 데몬 하트비트에 `active_strategy_key`를 얹지만 STOP 채널과는 독립이다.
> **작성:** 2026-08-17 · **기획자:** trading-planner
> **상태:** S1 완료(`3379c20`) · S2 완료(`7fcbb6a`) · **S3 착수 대기** · **규모:** M (S1: XS + S2: S + S3: S)

---

## 0. 이 단계의 불변식

**사용자 답변(A-1·B-1·C-3·D-2·E-3·F-1·G-2·H-1)이 확정한 결정을 이 절에 못박는다. 다음 세션이 이 절만 읽어도 재추론 없이 구현에 착수할 수 있어야 한다.**

1. **초기값은 지금 값 그대로 잠근다 (A-1).** 마이그레이션 v6가 시딩하는 기본 전략 3종의 파라미터는 `scripts/decide-regime.mjs`의 `REGIME_TABLE` UPTREND·SIDEWAYS·CORRECTION 3행을 **그대로** 옮긴다. 파생 컬럼(`trailingStopPct`)도 시딩 시점에 계산해서 명시값으로 INSERT한다. 표: §③-1.
2. **`trailingStopPct`는 파생식 없이 명시값이다 (B-1).** 시딩 이후에는 `strategies.trailing_stop_pct` 컬럼의 값이 **유일한 진실**이다. `paramsFor()`의 `|stopLossPct| × 0.75` 공식은 시딩 스크립트 안에서 한 번만 계산되고 소멸한다. 이후 사용자가 이 값을 편집해도 손절폭과의 비율은 자유롭게 갈라진다.
3. **DOWNTREND 전용 전략은 만들지 않는다 (C-3).** `strategies` 테이블에 시딩되는 기본 전략은 `default-uptrend` · `default-sideways` · `default-correction` **3종뿐**이다. DOWNTREND는 §④ 매핑에 컬럼 자체가 없고, 운영 규칙 3("`DOWNTREND`에서 신규 진입 금지")과 스키마 CHECK로 이중 차단한다.
4. **활성 전략은 데몬이 국면에서 자동 선택한다 (D-2).** `settings` 테이블의 3개 매핑 컬럼(`uptrend_strategy_key`·`sideways_strategy_key`·`correction_strategy_key`)을 데몬이 부팅 및 국면 전환 시 읽어 `regime.params`를 채운다. 사용자가 매매 중에 활성 전략을 수동으로 바꿀 경로는 이 단계에서 만들지 않는다(관리 UI가 편집하는 대상은 매핑 자체다).
5. **DOWNTREND 차단은 스키마 CHECK + 코드 게이트 이중화다 (E-3).** `strategies.allowed_regimes text[]`에 `check ('DOWNTREND' <> all(allowed_regimes))` 제약을 걸고, 동시에 `engine/risk.mjs:319`의 `allowNewEntry` 게이트를 그대로 둔다. 둘 중 하나만 남기지 않는다 — DB 실수와 코드 실수가 서로를 못 잡는다.
6. **`allow_new_entry` 필드는 유지한다 (F-1).** `allowed_regimes`는 "이 전략이 어떤 국면에서 유효한가"를 뜻하고, `allow_new_entry`는 "지금 이 전략으로 신규 진입을 허용하나"의 일시 스위치다. 두 필드는 의미가 다르므로 하나로 접지 않는다. 코드 검사 지점(`engine/risk.mjs:319`)은 그대로.
7. **웹은 조회만 한다 (G-2).** 이 단계에서 웹은 활성 전략 이름을 표시만 하고 편집하지 못한다. GUI(Electron)가 전략·매핑 편집 UI를 소유한다. 웹 편집은 단계 5 이후 재판단 사항이며 이번 스코프에서 명시적으로 제외한다.
8. **종목발굴은 별도 스펙이다 (H-1).** SystemDesign §12에 "전략 테이블화 + 종목발굴"로 묶여 있었으나, 종목발굴은 별도 스코프로 분리하고 이번 단계에서는 전략 테이블화만 한다. 종목발굴은 `WORK-NEXT-backlog.md`에 남긴다.

**CLAUDE.md 확정 결정 재확인 (재추론 금지):**

- **전략 전환 시 진입 당시 전략 유지** (§5.2.1). 활성 매핑이 바뀌어도 이미 열린 포지션은 진입 시점의 `positions.strategy_key`가 소유하는 파라미터를 그대로 쓴다.
- **삭제 없이 비활성만.** `strategies` 행은 물리 삭제 대상이 아니다. `active boolean` 컬럼으로 목록 표시에서 감춘다. 과거 포지션이 참조하는 `strategy_key`가 유효해야 한다.
- **데몬은 서로 다른 전략의 포지션을 동시에 관리한다.** UPTREND 시절 열린 포지션과 SIDEWAYS로 전환된 후 열린 포지션이 각자의 `strategy_key`로 손절·익절 판정을 받는다.
- **개별 포지션을 새 전략으로 옮기는 기능은 만들지 않는다.** 사용자가 특정 포지션의 손절선을 바꾸고 싶으면 기존 수동 편집 경로를 쓴다(스펙 외).

---

## ① 배경·범위

### 왜 이걸 지금 하는가

**§4.1의 국면별 파라미터가 3곳에 흩어져 있다.**

- `scripts/decide-regime.mjs`의 `REGIME_TABLE` — 실제로 쓰이는 값
- `docs/ARCHITECTURE.md` §4.1 표 — 문서상 SSOT라고 되어 있지만 `trailingStopPct`·`maxDailyLossPct` **열이 없다**
- `.claude/agents/market-regime-analyst.md` — "표를 벗어나지 마라"는 안내만 있고 값은 없다

**결과:** CLAUDE.md 함정에 적힌 대로 "**코드가 사실상 SSOT**"이며, 사용자가 파라미터를 실험적으로 바꾸려면 코드를 편집해야 한다. 이 단계가 그 부채를 스키마화로 해소한다.

### 저장 위치 결정 (SystemDesign §11-1 C안 확정)

**로컬 파일 SSOT + Supabase 미러.** 근거:

- **로컬 파일이 SSOT**여야 하는 이유는 CLAUDE.md 재설계 요지("데몬이 상태를 Supabase로 단방향 push")와 정합한다. `state/*.json`이 진실이고 Supabase는 조회용 미러라는 원칙을 전략 파라미터가 깨지 않는다.
- **Supabase 미러**는 웹이 활성 전략 이름을 표시하기 위해 필요하다. 매핑도 함께 밀어 웹이 "지금 어떤 전략으로 매매하고 있나"를 조회할 수 있다.
- **A안(코드 상수 그대로)**은 부채를 해소하지 않는다. **B안(로컬 JSON만)**은 웹이 못 본다. **D안(Supabase SSOT)**은 오프라인 매매를 못 하게 만든다(데몬이 Supabase 미접속이면 파라미터를 못 읽는다).

### 이 단계가 하는 것

- 마이그레이션 v6 (`strategies` 테이블 + `settings` 테이블 + 시딩)
- 로컬 SSOT `state/strategies.json` + `state/settings.json` 신설과 시딩
- 데몬이 `regime.params` 소스를 `paramsFor()`에서 전략 조회로 교체
- 데몬 진입 시점에 `positions.strategy_key`를 활성 전략 키로 기록
- 미러가 `strategies`·`settings`·`positions.strategy_key`·하트비트의 `active_strategy_key`를 push
- GUI 전략 관리 화면 (목록·편집·활성 매핑 편집)
- 웹은 활성 전략 이름 표시만
- `ARCHITECTURE.md` §4.1 표 갱신 (`trailingStopPct`·`maxDailyLossPct` 열 추가로 코드 SSOT 부채 해소)

### 이 단계가 안 하는 것

- **웹 편집** — 단계 5+ 재판단 (G-2)
- **DOWNTREND 전용 전략** — 만들지 않음 (C-3)
- **개별 포지션을 새 전략으로 옮기는 기능** — 만들지 않음 (CLAUDE.md 확정)
- **매매 중 활성 전략 수동 오버라이드** — 매핑 편집으로만 (D-2)
- **종목발굴** — 별도 스펙 (H-1)
- **`live` 스펙 확장** — `paper` 기준으로만

---

## ② 세션 분할

**3세션.** 각 세션은 독립 커밋이며, 세션 종료 시점에 시스템이 정합적이다.

| 세션 | 요지 | 정합 조건 (중간에 끊겨도 시스템이 돌아가는가) |
|---|---|---|
| **S1** | 마이그레이션 v6 (`strategies` + `settings`) · `state/strategies.json`·`state/settings.json` 시딩 · selftest 절 [7] 추가 · `test-supabase-mirror.mjs`에 케이스 추가 | ✅ 데몬은 아직 새 파일을 안 읽는다. `paramsFor()` 경로가 그대로 동작. 스키마·파일만 생기고 아무도 소비하지 않는 상태. 매매·조회 무영향 |
| **S2** | 데몬 통합 (`engine/state.mjs`에 `loadStrategies()`·`loadSettings()` · 국면 → 활성 전략 매핑 결정 로직 · `regime.params` 채우기 경로를 `paramsFor()` → 전략 조회로 교체 · 미러 `active_strategy_key` push · `positions.strategy_key` 진입 시 기록) | ✅ 아직 GUI 편집 UI가 없어 사용자가 값을 바꿀 경로가 없다. 시딩된 초기값이 `REGIME_TABLE`과 일치하므로(A-1) **관측 가능한 매매 동작 변화 0**. 웹은 하트비트의 새 컬럼을 아직 안 읽음 (표시 코드 없음) |
| **S3** | GUI 전략 관리 화면 (목록·편집·활성 매핑 편집) · 웹의 활성 전략 이름 표시 · `ARCHITECTURE.md` §4.1 표 갱신 · `VITE_APP_MIN_SCHEMA_VERSION` 갱신 | ✅ S1·S2가 있어야 편집이 의미를 가진다. 이 세션 종료 = 단계 4 완료 |

**세션 하나가 끊겨도** 다음 세션이 없는 상태로 시스템은 정합적이다:

- S1만 있으면 파일·테이블이 존재하지만 데몬이 안 읽는다 → 무영향
- S2까지 있으면 데몬이 파일을 읽지만 값이 `REGIME_TABLE`과 같아 매매 동작 변화 없음 · GUI 편집 UI 없음 → 무영향
- S3에서야 편집 왕복이 완성된다

---

## ③ 결정 (사용자 답변 8건과 근거)

### ③-1 초기값 잠금 (A-1)

**시딩되는 3종 기본 전략의 파라미터. 이 표가 마이그레이션 v6의 시딩 SQL의 유일한 원천이다.**

| `strategy_key` | `regime` | `max_positions` | `position_size_pct` | `stop_loss_pct` | `take_profit_1_pct` | `take_profit_2_pct` | `trailing_stop_pct` (파생 → 명시) | `max_daily_loss_pct` | `allow_new_entry` | `allowed_regimes` |
|---|---|---|---|---|---|---|---|---|---|---|
| `default-uptrend` | UPTREND | 5 | 15 | -4.0 | 6.0 | 12.0 | **3.0** | -5.0 | true | `['UPTREND']` |
| `default-sideways` | SIDEWAYS | 3 | 10 | -3.0 | 4.0 | 8.0 | **2.25** | -5.0 | true | `['SIDEWAYS']` |
| `default-correction` | CORRECTION | 2 | 8 | -2.5 | 3.0 | 6.0 | **1.875** | -5.0 | true | `['CORRECTION']` |

**`trailing_stop_pct` 계산 근거(시딩 시점 한정):** `|stop_loss_pct| × 0.75`. UPTREND 3.0 = 4.0×0.75, SIDEWAYS 2.25 = 3.0×0.75, CORRECTION 1.875 = 2.5×0.75. 이 공식은 마이그레이션 SQL의 시딩 절 안에서 명시값으로 계산되어 INSERT되며, **v6 적용 이후에는 컬럼 값이 유일한 진실이다** (B-1).

**DOWNTREND 행은 시딩하지 않는다** (C-3). `scripts/decide-regime.mjs`의 `REGIME_TABLE.DOWNTREND`는 파일에 남지만, 국면이 DOWNTREND일 때 데몬이 참조하는 것은 §④ `settings` 매핑이 없으므로 신규 진입 스킵 경로(운영규칙 3, `engine/risk.mjs:319`)로 자연 처리된다.

### ③-2 파생식 제거 (B-1)

**시딩 이후 `strategies.trailing_stop_pct`는 명시값이다.** 이유:

- 사용자가 실험적으로 `trailing_stop_pct`만 바꾸고 싶을 때 파생식이 남아 있으면 편집 UI가 "이 값은 손절폭에서 유도됨"이라는 오해를 낳는다.
- 파생식 유지는 코드 SSOT 부채(`|stopLossPct| × 0.75` 공식이 코드에만 있음)를 스키마로 옮기지 못한다.
- 마이그레이션 시딩 스크립트는 예외적으로 계산을 수행하지만, 스크립트 실행 후 공식은 소멸한다.

**엔지니어 참고:** `scripts/decide-regime.mjs`의 `paramsFor()`는 S2에서 호출 지점이 사라지므로 함께 정리한다. 다만 `test-gate.mjs`가 이 함수의 값을 직접 검증하는 케이스가 있다(scripts/test-gate.mjs:909) — 회귀 축을 §⑤로 옮긴다.

### ③-3 DOWNTREND 전용 전략 없음 (C-3)

**`strategies` 테이블에 DOWNTREND 행이 존재하지 않는다.** 이유:

- DOWNTREND는 "매매하지 않는 국면"이지 "다른 파라미터로 매매하는 국면"이 아니다. 파라미터가 있어도 `allow_new_entry: false`라 아무도 참조하지 않는 죽은 행이 된다.
- 죽은 행은 나중에 실수로 참조될 위험(코드 리팩터링 시 필터 누락)만 만든다.
- DOWNTREND 시 데몬 동작: `settings` 매핑에 DOWNTREND 컬럼이 없으므로 `regime.params`가 비어 있는 특수 상태로 진입 → 운영규칙 3의 코드 게이트(`engine/risk.mjs:319 !regimeParams?.allowNewEntry`)가 자연스럽게 신규 진입을 스킵한다.
- 기존 매도(손절·익절) 판정은 개별 `positions.strategy_key`가 가진 파라미터로 계속 수행된다.

### ③-4 `settings` 테이블 shape (D-2)

**국면 → 전략 매핑을 `settings` 테이블에 3개 컬럼으로 둔다.**

| 컬럼 | 타입 | 초기값 | 제약 |
|---|---|---|---|
| `id` | `int` | 1 (단일 행) | `check (id = 1)` |
| `uptrend_strategy_key` | `text` | `'default-uptrend'` | `references strategies(strategy_key)` |
| `sideways_strategy_key` | `text` | `'default-sideways'` | `references strategies(strategy_key)` |
| `correction_strategy_key` | `text` | `'default-correction'` | `references strategies(strategy_key)` |
| `updated_at` | `timestamptz` | `now()` | |

**DOWNTREND 컬럼이 없다** — C-3과 정합. 데몬은 `regime.regime === 'DOWNTREND'`면 매핑 조회 자체를 하지 않는다.

**단일 행 강제 (`id = 1`)**: 여러 행이 존재하면 어느 것이 활성인지 모호해진다. Supabase에서 흔한 패턴(예: `auth.settings`).

**대안 검토와 반려:**

- **D-1 (전략에 `active_regimes text[]` 컬럼)**: "이 전략은 UPTREND에서 활성" 같은 방식. 두 전략이 같은 국면에 활성이면 충돌 규칙이 필요해진다 — YAGNI 대상.
- **D-3 (활성 전략을 데몬이 커맨드로 받음)**: 단계 3의 명령 큐를 재사용하지만, 매매 중 활성 전략 오버라이드가 요구된 적이 없다.

### ③-5 이중 방어 (E-3)

**스키마 CHECK와 코드 게이트를 둘 다 유지한다.**

- **스키마 CHECK:** `alter table strategies add constraint no_downtrend_strategy check ('DOWNTREND' <> all(allowed_regimes))`. 사용자가 GUI에서 실수로 `allowed_regimes`에 `'DOWNTREND'`를 추가해도 DB가 거부한다.
- **코드 게이트:** `engine/risk.mjs:319`의 `if (!regimeParams?.allowNewEntry) return null` 그대로. 데몬이 `settings`를 잘못 로드해도 `allowNewEntry: false`가 들어오면 진입이 막힌다.

**둘 중 하나만 남기지 않는 이유:** 스키마만 남기면 데몬이 로컬 JSON을 읽는 경로에서 방어가 없다(로컬 JSON에는 CHECK가 없다). 코드만 남기면 GUI가 잘못된 값을 DB에 쓰는 것을 못 막는다. 두 곳이 서로 다른 종류의 실수를 잡는다.

**마이그레이션 v6 SQL:** `strategies` 테이블 정의에 CHECK를 포함. 부록 참조.

### ③-6 `allow_new_entry` 유지 (F-1)

**`allow_new_entry`와 `allowed_regimes`는 의미가 다르다.**

| 필드 | 의미 | 언제 바뀌나 |
|---|---|---|
| `allowed_regimes` | 이 전략이 **어느 국면에서 유효한가** (전략의 성격) | 전략 설계 시 결정. 거의 안 바뀜 |
| `allow_new_entry` | 지금 이 전략으로 **신규 진입을 허용하나** (일시 스위치) | 사용자가 상황에 따라 껐다 켰다 (예: 뉴스 이벤트 대응) |

**하나로 접으면 안 되는 이유:** `allow_new_entry: false`로 잠시 잠갔다가 풀 때 `allowed_regimes`를 다시 채우는 것은 번거롭고 실수하기 쉽다. 특히 여러 국면을 허용하는 전략에서는(현재는 없지만) `allowed_regimes = []`로 비웠다가 원래 리스트를 기억해서 되돌려야 한다.

**코드 검사 지점:** `engine/risk.mjs:319` 그대로. `regimeParams.allowNewEntry`가 전략의 `allow_new_entry`에서 온다.

### ③-7 GUI 편집만 (G-2)

**웹은 조회, GUI가 편집.**

- **웹:** 활성 전략 이름 표시만 (예: `StatusBar`에 "전략: default-uptrend"). 편집 UI 없음.
- **GUI (Electron):** 전략 관리 화면 신설.
  - 전략 목록 (활성/비활성 표시)
  - 전략 편집 (파라미터·`allowed_regimes`·`allow_new_entry`)
  - 활성 매핑 편집 (`settings` 테이블의 3개 컬럼)
  - **데몬 가동 중 편집 잠금** — `.env` 편집·`rollover-lines` 배선과 같은 규약(§7.1.4). 데몬 재기동을 유도한다.

**웹 편집을 이번에 안 만드는 이유:**

- 웹은 매직링크 인증 기반이고, 세션 탈취 시 파라미터 변경으로 손실 확대가 가능하다. 단계 3의 원격 STOP은 "최악=매매 정지"라 허용됐지만, 파라미터 편집은 "최악=손실 확대"다.
- RLS 정책이 새로 필요하고, 편집 감사 로그·확인 다이얼로그 등 부수 UI가 필요하다.
- 단계 5 이후 사용자 실제 사용 경험을 본 후 재판단이 옳다.

### ③-8 종목발굴 제외 (H-1)

**종목발굴은 별도 스펙.** 이유:

- SystemDesign §12에 "전략 테이블화 + 종목발굴"로 묶여 있었으나, 종목발굴은 규모 M~L이고 전략 테이블화는 규모 M이다. 묶으면 세션 분할이 6~7개로 늘어난다.
- 종목발굴은 별도 스코프(스크리너 확장·재무 필터 강화·유니버스 관리 등)를 요구하며 이번 단계와 결합이 낮다.
- 백로그(`WORK-NEXT-backlog.md`)에 항목화하여 단계 4 완료 후 재검토.

---

## ④ 세션별 변경 대상 파일

### S1 — 마이그레이션 v6 + 로컬 시딩 + selftest 검증

**신설:**

- `supabase/migrations/0006_strategies_and_settings.sql` — 부록 참조
  - `create table strategies (...)` — §③-1 표대로
  - `create table settings (...)` — §③-4 표대로
  - 시딩 INSERT 3건(전략) + 1건(settings) with `on conflict do nothing` (재실행 안전)
  - CHECK 제약 (E-3)
  - `insert into schema_version (version) values (6)` + `notify pgrst, 'reload schema'`
- `state/strategies.json` — 시딩 스크립트가 생성하는 로컬 SSOT
- `state/settings.json` — 시딩 스크립트가 생성하는 로컬 SSOT
- `scripts/seed-strategies.mjs` — 로컬 JSON 시딩 (마이그레이션 자동 적용 시 데몬이 함께 호출) · 임시파일→rename 원자성 (기존 관례 §4.6)

**수정:**

- `scripts/supabase-selftest.mjs` — 절 [7] 신설 (v6 스키마·시딩·FK·CHECK 실증)
- `scripts/test-supabase-mirror.mjs` — v6 마이그레이션 적용 케이스 추가 (117건 → +약 5건)

**완료 조건:**

- `node --env-file=.env scripts/supabase-selftest.mjs`가 v6까지 자동 적용 후 [7] 통과
- `state/strategies.json`·`state/settings.json`이 시딩되어 존재
- 이 세션 종결 시 매매·조회 완전 무영향 (데몬은 아직 새 파일을 안 읽음)
- **선행 이슈:** DB에 이미 v6 이전 시딩이 없는 상태여야 `on conflict do nothing`이 안전하다. 개발 계정에서 먼저 검증.

### S2 — 데몬 통합

**수정:**

- `engine/state.mjs`
  - `loadStrategies()` — `state/strategies.json` 읽어 `strategy_key` → strategy 매핑 객체 반환
  - `loadSettings()` — `state/settings.json` 읽어 매핑 객체 반환
  - 두 로더 모두 파일 없거나 파싱 실패 시 `null` 반환 (fail-open이 아니다 — 호출자가 fail-closed 결정)
- `engine/daemon.mjs`
  - `main()` 부팅 시 전략·설정 로드 (없으면 경고 + fallback: `paramsFor()` 사용 — S3 이전 호환 경로)
  - **활성 전략 결정 함수 신설:** `resolveActiveStrategy(regime, settings, strategies)` — 국면별 매핑 컬럼에서 `strategy_key`를 뽑아 `strategies[key]` 반환. DOWNTREND면 `null` 반환
  - `regime.params` 채우기 경로 교체: 기존 `paramsFor(regime)` 호출을 `resolveActiveStrategy(...) ?? { allowNewEntry: false, maxPositions: 0, ... }`로 대체
  - **`positions.strategy_key` 진입 시 기록:** `handleEntry` 경로에서 신규 포지션 열 때 활성 전략의 `strategy_key`를 필드로 저장. **감사·표시·정산 조인 앵커일 뿐 매도 판정 파라미터 원천은 아니다** (아래 참조)
  - **매도 판정 경로는 변경 없음.** `evaluateHolding`이 진입 시점에 embedded된 `stopLoss.price`·`takeProfit`·`trailingStop`을 그대로 쓴다 — 이것이 §0 불변식 "전략 전환 시 진입 당시 전략 유지"의 실제 실현 메커니즘이다. `strategy_key`는 매 tick 조회에 쓰이지 않는다. **다음 세션이 오해해서 매 tick `strategies[position.strategy_key]` 조회 로직을 추가하지 마라** — 성능 저하이자 embedded 값과의 이중 진실이 생긴다
- `engine/mirror/map.mjs`
  - 하트비트에 `active_strategy_key` 필드 추가 (매핑 컬럼 국면별 조회)
  - `positions` 매핑에 `strategy_key` 필드 추가 — **소스는 `p.strategy_key`(시딩 키). 기존의 사람이 읽는 `p.strategyTag`는 다른 필드로 남기거나 미러 대상에서 뺀다.** S1이 FK를 `NOT VALID`로 부여했으므로 신규 push부터는 반드시 시딩 키(`default-uptrend` 등)여야 한다
  - `strategies`·`settings` 테이블 push 경로 추가 (부팅 시 1회 + 편집 시)
- **FK 검증 마무리 (S2 종료 직전 1회):** `engine/mirror/schema.mjs`가 부팅 시 자동으로 `alter table public.positions validate constraint positions_strategy_key_fk`를 시도한다. 실패(=기존 무효 행 존재)하면 경고만 남기고 계속한다(사용자가 수동 정리해야 함). 성공하면 FK가 완전 강제 상태로 승격된다. **S1의 `NOT VALID` 상태를 부분 강제로 방치하지 않는 것이 이 세션의 필수 마무리다** — 리뷰어가 잊으면 위험한 지점으로 지적. 조건부: 이미 검증됐으면 no-op, 부팅 때마다 재시도해도 안전
- `engine/risk.mjs`
  - **핵심 원천 교체:** `resolveDailyLossLimit`이 `regimePct` 인자로 받는 값의 원천이 `regime.params.maxDailyLossPct` → `activeStrategy.max_daily_loss_pct`로 바뀐다. **함수 시그니처와 우선순위 규칙(env vs 전략값)은 그대로 유지** — 전략값이 새 원천일 뿐 env를 대체하지 않는다(더 엄격한 쪽 채택 규칙 그대로).

**신설:**

- (없음 — S2는 기존 파일 수정 중심)

**완료 조건:**

- 데몬 드라이런 기동: `node --env-file=.env engine/daemon.mjs --dry-run`이 정상 부팅 로그에 활성 전략 3개 매핑을 표시
- 시딩된 초기값이 `REGIME_TABLE`과 일치하므로 매매 로직의 관측 가능한 동작 변화 0 (회귀 축: `test-gate.mjs` 114건 그대로 통과)
- `positions.strategy_key`가 신규 진입 시 기록되는지 드라이런 로그 확인
- 이 세션 종결 시 웹에는 여전히 새 정보 표시가 없으므로 실운용 무영향

### S3 — GUI 전략 관리 화면 + 웹 표시 + 문서 갱신

**신설:**

- `gui/renderer/src/routes/StrategiesRoute.tsx` — 전략 관리 화면
  - 전략 목록 (활성/비활성 배지 · 파라미터 요약)
  - 전략 편집 다이얼로그 (파라미터·`allowed_regimes`·`allow_new_entry`)
  - 활성 매핑 편집 (3개 국면 각각의 드롭다운)
  - **데몬 가동 중 편집 잠금** — `.env` 편집·`rollover-lines`와 같은 규약. 상태 배지로 표시
- `gui/main/strategyFile.ts` — 순수 파서·원자적 부분 갱신 (기존 `envFile.ts` 패턴)
- `gui/main/strategies.ts` — 쓰기 단방향 IPC · 화이트리스트 · 데몬 가동 중 잠금

**수정:**

- `frontend/src/components/StatusBar.tsx` — 활성 전략 이름 표시 추가 (예: "전략: default-uptrend"). 하트비트의 `active_strategy_key`에서 읽음
- `frontend/.env.example` — `VITE_APP_MIN_SCHEMA_VERSION=6`
- `frontend/src/lib/version.ts` — 스키마 스큐 배너 문구 갱신
- `docs/ARCHITECTURE.md` §4.1 표 — `trailingStopPct` 열 · `maxDailyLossPct` 열 추가. **이 세션이 §4.1 표 부채(CLAUDE.md 함정)를 해소하는 자리다.** 표는 새 SSOT(전략 테이블 시딩값)로 갱신
- `docs/SystemDesign.md` §12 표 — 단계 4 "✅ 완료"로 갱신
- `CLAUDE.md` 최상단 이행 단계 표시 · "직전 종결" 갱신

**완료 조건:**

- GUI에서 전략을 편집하고 데몬 재기동 시 새 파라미터로 매매하는지 실측
- 웹에서 활성 전략 이름이 표시되는지 실기기 실측
- `ARCHITECTURE.md` §4.1 표가 시딩값과 정확히 일치 (교차 회귀: 표 값 ↔ 마이그레이션 SQL)
- Vercel 배포 확인 (`VITE_APP_MIN_SCHEMA_VERSION=6` 환경변수 반영)

---

## ⑤ 회귀 테스트 계획

### ⑤-1 스키마·시딩 실증 (S1, selftest 절 [7])

- v6 스키마 적용 확인 (`select 1 from strategies`, `select 1 from settings`)
- 시딩 3건 존재 확인 (`select count(*) from strategies where strategy_key like 'default-%'` = 3)
- FK 제약 확인 (`settings.uptrend_strategy_key = 'nonexistent'` INSERT 시도 → FK 위반)
- CHECK 제약 확인 (`strategies.allowed_regimes = array['DOWNTREND']` INSERT 시도 → CHECK 위반)
- `on conflict do nothing` 재실행 안전성 (selftest를 두 번 돌려도 시딩 중복 안 남음)

### ⑤-2 데몬 통합 회귀 (S2)

- `test-gate.mjs` 114건 전건 통과 확인 — 초기값이 `REGIME_TABLE`과 같으므로 회귀 없음
- `paramsFor()` 관련 테스트(test-gate.mjs:909)가 여전히 통과 (S2에서 함수를 지운다면 테스트도 함께 제거 · 지우지 않는다면 그대로 유지)
- 오프라인 단위 테스트 신설: `resolveActiveStrategy(regime, settings, strategies)`
  - UPTREND · SIDEWAYS · CORRECTION 각각 매핑된 전략 반환
  - DOWNTREND → `null` 반환
  - 매핑된 `strategy_key`가 `strategies`에 없음 → `null` + 경고
- **개별 포지션 파라미터 회귀:** 여러 전략의 포지션이 섞여 있을 때 각자의 embedded 값(`stopLoss.price`·`takeProfit`·`trailingStop`)으로 손절·익절 판정하는지 오프라인 테스트. `strategy_key`는 판정 파라미터 소스가 아니라 감사 앵커임을 회귀도 반영

### ⑤-3 GUI 편집 회귀 (S3)

- GUI에서 전략 편집 → `state/strategies.json` 원자적 갱신 · 임시파일 rename 검증
- 데몬 가동 중 편집 시도 → GUI가 차단
- 미러가 편집 반영된 값을 push하는지 실측

### ⑤-4 기존 회귀 재실행

- `scripts/test-supabase-mirror.mjs` — v6 스키마 적용으로 인한 부수 영향 확인 (약 122건 목표)
- `scripts/test-env-config.mjs` (79건) — GUI 설정 화면 확장으로 인한 회귀 없음 확인
- `scripts/test-glossary.mjs` (14건) — 새 용어("전략"·"활성 매핑") 추가 시 사전 동기화

### ⑤-5 e2e 실기기 (S3 완료 시점, 1회)

- GUI에서 `default-uptrend`의 `stop_loss_pct`를 -4.0 → -3.5로 편집 · 데몬 재기동
- 데몬 로그에 새 값 반영 확인
- 웹에서 활성 전략 이름 확인
- 편집을 원복

---

## ⑥ 완료 정의

**단계 4 종결 조건:**

1. `supabase/migrations/0006_strategies_and_settings.sql` 배포되어 실계정에서 자동 적용됨
2. `supabase-selftest.mjs`가 절 [7] 포함 통과 (스키마·시딩·FK·CHECK)
3. `state/strategies.json`·`state/settings.json`이 시딩되어 존재하고 원자적 쓰기 규약 준수
4. 데몬이 부팅 시 전략·설정을 로드하고 국면별 활성 전략 매핑에 따라 `regime.params`를 채움
5. `positions.strategy_key`가 신규 진입 시 기록되고 매도 판정이 개별 포지션의 전략 파라미터로 수행됨
6. GUI 전략 관리 화면에서 전략·매핑 편집 가능 · 데몬 가동 중 잠금 동작
7. 웹의 `StatusBar`에 활성 전략 이름이 표시됨 (실기기 실측)
8. `test-command-queue.mjs`·`test-gate.mjs`·`test-supabase-mirror.mjs`·`test-env-config.mjs`·`test-glossary.mjs` 전건 통과
9. `VITE_APP_MIN_SCHEMA_VERSION = 6` 반영 (frontend/.env.example · Vercel 환경변수)
10. `ARCHITECTURE.md` §4.1 표에 `trailingStopPct`·`maxDailyLossPct` 열 추가 (**코드 SSOT 부채 해소**)
11. `SystemDesign.md` §12 표에서 단계 4를 "✅ 완료"로 갱신
12. `CLAUDE.md` 최상단 이행 단계 표시·"직전 종결" 갱신 후 이 스펙을 `docs/archive/`로 이동

---

## ⑦ 위험·리뷰 관문

**규모 M · 위험 높음** (SystemDesign §12 판정: "리스크 파라미터를 건드림 → 기획자 선행").

**차단 리뷰 대상 (code-reviewer 게이트):**

- `stoploss:` — **매도 판정은 embedded 값(`stopLoss.price`·`takeProfit`·`trailingStop`)이 원천이지 `strategy_key` 조회가 아니다.** 진입 시점에 활성 전략으로 계산된 값이 포지션에 박히고, 그 뒤 매 tick은 embedded만 본다. 진입 게이트의 `resolveActiveStrategy` 조회 실패 시 fail-closed(신규 진입 스킵 · 기존 포지션의 매도 판정은 embedded로 정상 진행)
- `atomic:` — `state/strategies.json`·`state/settings.json` 쓰기가 임시파일→rename 원자성 규약 준수 (기존 §4.6 관례)
- `race:` — 데몬이 파일을 읽는 중 GUI가 편집 → 부분 파일 읽기 방지 (가동 중 편집 잠금이 1차 방어 · 원자적 rename이 2차)
- `guess:` — 파라미터 값을 코드에서 발명하지 않는지 (파일에 없으면 `paramsFor()` fallback · 그것도 없으면 fail-closed)
- `money:` — `resolveDailyLossLimit`의 env vs 전략값 우선순위가 그대로 유지되는지 (전략값이 새 원천이지 env를 대체하지 않음)
- `secret:` — 웹 코드에 service_role 키가 새지 않는지 · 웹은 조회만 (G-2)
- `live:` — 이 스펙이 `live` 모드 가정을 추가하지 않는지
- `bug:` — DOWNTREND 국면에서 `resolveActiveStrategy`가 `null` 반환 → 데몬이 안전하게 신규 진입 스킵 · 매도 판정은 개별 포지션 embedded 값으로 계속(진입 시점에 박힌 값이라 국면 전환과 무관)
- `idem:` — 시딩 SQL의 `on conflict do nothing` · 재실행 안전 · 마이그레이션 중복 적용 방지

**리뷰 없이 커밋 금지 (CLAUDE.md 워크플로우 D-3):**

- `engine/daemon.mjs`·`engine/risk.mjs` 수정은 예외 없이 리뷰
- 마이그레이션 SQL은 부트스트랩 이후 되돌리기 어려우므로 리뷰 필수 — 되돌리는 유일한 방법은 v7 신규 마이그레이션
- **`engine/state.mjs`도 이번엔 리뷰 대상** — 로컬 SSOT 로더의 fail-closed 규약이 매매 안전에 직결

**사용자 확인 지점:**

- **없음.** §11-1 8건 결정이 이미 확정됐다. 이 스펙은 그 확정을 세션 분할과 마이그레이션 shape로 옮긴 것뿐이다.

**밟기 쉬운 함정 (CLAUDE.md 재확인):**

- 마이그레이션 v6가 `extraResources`의 `supabase/`에 포함되어야 설치본에서 자동 적용됨
- GUI 렌더러의 `--space-*` 토큰이 없다는 점 (전략 관리 화면 CSS는 rem 직접 값)
- 웹의 새 화면(없음 — StatusBar만 갱신)이지만 `StatusBar`·`SafetyBanners` 규약 준수는 여전히
- 용어 사전(`shared/glossary.json`)에 "전략"·"활성 매핑"·"strategy_key" 항목 추가 시 `aka` 필수

---

## 부록: 마이그레이션 v6 스켈레톤 (참고용)

engineer가 참조할 SQL 조각. **최종 형태는 구현 시 확정.**

```sql
-- 0006_strategies_and_settings.sql
-- SystemDesign §11-1 · WORK-2026-08-17-stage-4-strategies.md §③-1~5

-- ─────────────────────────────────────────────────────────────
-- 1. strategies 테이블
-- ─────────────────────────────────────────────────────────────
create table if not exists public.strategies (
  strategy_key         text primary key,
  display_name         text not null,
  max_positions        int  not null check (max_positions >= 0),
  position_size_pct    numeric not null check (position_size_pct >= 0),
  stop_loss_pct        numeric not null check (stop_loss_pct < 0),
  take_profit_1_pct    numeric not null check (take_profit_1_pct > 0),
  take_profit_2_pct    numeric,  -- null 허용 (일부 전략은 2차 익절 없음)
  trailing_stop_pct    numeric not null check (trailing_stop_pct > 0),
  max_daily_loss_pct   numeric not null check (max_daily_loss_pct < 0),
  allow_new_entry      boolean not null default true,
  allowed_regimes      text[]  not null,
  active               boolean not null default true,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  -- E-3: DOWNTREND 전용 전략 금지
  constraint no_downtrend_strategy
    check ('DOWNTREND' <> all(allowed_regimes)),
  -- 유효성: 최소 하나의 국면은 허용
  constraint at_least_one_regime
    check (array_length(allowed_regimes, 1) >= 1)
);

alter table public.strategies enable row level security;
-- authenticated: SELECT만 (웹은 조회 · G-2)
create policy read_strategies on public.strategies
  for select to authenticated using (true);
-- INSERT/UPDATE/DELETE 정책 없음 = 차단. service_role만 쓴다.

-- ─────────────────────────────────────────────────────────────
-- 2. settings 테이블 (단일 행 · 국면 → 전략 매핑)
-- ─────────────────────────────────────────────────────────────
create table if not exists public.settings (
  id                       int primary key check (id = 1),
  uptrend_strategy_key     text not null references public.strategies(strategy_key),
  sideways_strategy_key    text not null references public.strategies(strategy_key),
  correction_strategy_key  text not null references public.strategies(strategy_key),
  updated_at               timestamptz not null default now()
  -- ★ DOWNTREND 컬럼 없음 (C-3)
);

alter table public.settings enable row level security;
create policy read_settings on public.settings
  for select to authenticated using (true);

-- ─────────────────────────────────────────────────────────────
-- 3. 시딩 (§③-1 표 — A-1 잠금 · B-1 파생값 명시)
-- ─────────────────────────────────────────────────────────────
insert into public.strategies (
  strategy_key, display_name,
  max_positions, position_size_pct,
  stop_loss_pct, take_profit_1_pct, take_profit_2_pct,
  trailing_stop_pct, max_daily_loss_pct,
  allow_new_entry, allowed_regimes
) values
  -- trailing_stop_pct는 시딩 시점에 |stop_loss_pct| × 0.75로 계산된 명시값
  ('default-uptrend',    '기본 상승장 전략',
     5, 15,  -4.0, 6.0, 12.0,  3.0,   -5.0, true, array['UPTREND']),
  ('default-sideways',   '기본 횡보장 전략',
     3, 10,  -3.0, 4.0,  8.0,  2.25,  -5.0, true, array['SIDEWAYS']),
  ('default-correction', '기본 조정장 전략',
     2,  8,  -2.5, 3.0,  6.0,  1.875, -5.0, true, array['CORRECTION'])
on conflict (strategy_key) do nothing;

insert into public.settings (
  id, uptrend_strategy_key, sideways_strategy_key, correction_strategy_key
) values (
  1, 'default-uptrend', 'default-sideways', 'default-correction'
) on conflict (id) do nothing;

-- ─────────────────────────────────────────────────────────────
-- 4. positions.strategy_key 컬럼 추가 (S2에서 활용)
-- ─────────────────────────────────────────────────────────────
alter table public.positions
  add column if not exists strategy_key text references public.strategies(strategy_key);
-- 기존 행은 NULL (구 데이터). 신규 진입만 채운다.

-- ─────────────────────────────────────────────────────────────
-- 5. daemon_heartbeat.active_strategy_key 컬럼 추가
-- ─────────────────────────────────────────────────────────────
alter table public.daemon_heartbeat
  add column if not exists active_strategy_key text;
-- 국면 전환 시 매 하트비트에 함께 push. FK는 걸지 않는다 (하트비트는 로그성).

-- ─────────────────────────────────────────────────────────────
-- 6. 버전 커밋
-- ─────────────────────────────────────────────────────────────
insert into public.schema_version (version) values (6) on conflict do nothing;
notify pgrst, 'reload schema';
```

**참고:**

- `strategies.strategy_key`는 URL-safe 소문자·하이픈. 향후 GUI가 신규 전략을 만들 때 슬러그화 규약을 지킨다.
- `take_profit_2_pct`만 nullable — CORRECTION이 6.0으로 존재하므로 시딩에는 null이 없지만, 사용자가 편집으로 제거 가능해야 함.
- `positions.strategy_key`가 NULL인 기존 포지션의 매도 판정: S2에서 fallback으로 `paramsFor(regime.regime)` 사용 (구 경로 유지). 새 진입만 새 경로.
