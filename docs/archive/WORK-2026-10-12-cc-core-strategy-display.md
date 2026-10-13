# 스펙: 후보 CC — 월간 보유 전략의 이름(데이터)·자리표시값 표시

> 상태: ✅ **종결 2026-10-13** — 구현·리뷰(차단 1 → 수정 → 0)·커밋 `86c6aee`(2026-10-12) · 실물 확인 전부 통과 · 크기 **S** · 근거: 백로그 후보 CC 절 · 사용자 결정 2026-10-12 *"데이터까지"*
> 이관: `BY` 스펙 §2 비범위 ⛔(표시명 데이터 교체 → `CA` 로 넘김)와 백로그 `CA` 절 항목 7 을 **이 스펙이 가져온다.**

### 목적
`core-monthly-factor` 의 표시명 데이터(로컬 SSOT → 미러 → DB)를 `BY` R8 이름 규약(코어 → 월간 보유)에 맞추고, 월간 보유 카드가 쓰이지 않는 자리표시값 `0.01` 을 익절·트레일 값처럼 보여 주지 않게 한다.

### 결정 요약
| # | 결정 | 근거 |
|---|------|------|
| D1 | 새 이름 = **`월간 보유 (월간 팩터)`** | R8 배지 *"월간 보유(③ 월간 팩터) · GUI 편집 대상 아님"* 과 같은 축. `③`·*"GUI 편집 대상 아님"* 은 **배지가 소유**하므로 이름에서 뺀다 — 이름은 보유 종목 목록(`strategyDisplayName`)에도 찍히는데 거기서 트랙 번호·편집 안내는 잡음이다. `코어` 0글자. |
| D2 | 기존 설치 이행 = `ensureLocalSeed` **규칙 13** — 리터럴 1키 · 옛 문자열과 **정확히 일치할 때만** 교체 | 상수만 바꾸면 `fillMissing` 이 기존 파일에 닿지 않는다. 규칙 11 과 같은 꼴(리터럴 · 술어 일반화 금지) |
| D3 | DB 이행 = **새 마이그레이션 `0028`**(조건부 UPDATE 1문) | 아래 R3 — 마이그레이션 없이 미러 upsert 에만 맡기면 **새 설치의 첫 대면이 `conflict`** 가 된다 |
| D4 | 자리표시값 `0.01` 은 **바꾸지 않는다** · 카드가 1익절·2익절·트레일 칸에 **`없음`** 을 리터럴로 찍는다 | `G-N11c`(0017 SQL `0, 0, -8.0, 0.01, null, 0.01, -5.0, true` ↔ 상수)·DB CHECK(>0). 코어는 그 값을 소비하지 않는다(seed 주석 · 글로서리 *"익절선·트레일링 없음"*) |
| D5 | 0017 SQL 의 옛 이름은 **고치지 않는다** | 적용된 마이그레이션 · `on conflict do nothing` · 새 설치에서는 0028 이 뒤이어 바꾼다 |

### 변경 대상
- `scripts/seed-strategies.mjs` — `STRATEGIES['core-monthly-factor'].display_name` 상수 교체 · 옛/새 문자열 상수 2개 export · 규칙 13 함수 1개 · `ensureLocalSeed` 의 strategies `migrate` 콜백에 배선 (스키마 키 집합 불변 → 키 백필 불필요)
- `supabase/migrations/0028_core_strategy_display_name.sql` — 신규 (번호는 **커밋 시점 최대+1** · `BB` · 지금 최대 0027)
- `gui/renderer/src/components/StrategiesView.tsx:652-663` — 월간 보유 카드 3칸 표시
- `scripts/test-gate.mjs` — `G-CC1`~`G-CC6` · `scripts/test-supabase-mirror.mjs` 에 최신 스키마 버전 상수가 있으면 28 로
- `state/strategies.json` — **필드 추가 없음.** 기존 파일의 값 1개를 규칙 13 이 바꾼다(마이그레이션 = 규칙 13 자신)

### 규칙
**R1. 상수**
1. `CORE_DISPLAY_NAME_RETIRED = '월간 팩터 코어 (③ 소유 · GUI 편집 대상 아님)'` (0017:123 과 바이트 동일)
2. `CORE_DISPLAY_NAME = '월간 보유 (월간 팩터)'` · `STRATEGIES['core-monthly-factor'].display_name = CORE_DISPLAY_NAME`
3. 상수 주석의 *"값은 0017 시딩과 정확히 일치"* 문장에 *"display_name 만 예외 — 0028 이 DB 를 이 값으로 옮긴다(CC)"* 를 덧붙인다.

**R2. 규칙 13 — `renameRetiredCoreDisplayName(strategies)`** (`ensureLocalSeed` strategies 콜백 · 규칙 11 **뒤**)
1. `const s = strategies['core-monthly-factor']` — **리터럴 키 1개만 본다.** ⛔ 맵 순회(`Object.keys`·`entries`·`for…in`) 금지.
2. `s` 가 객체가 아니거나 `s.display_name !== CORE_DISPLAY_NAME_RETIRED`(**엄격 일치** · trim·정규화 금지) → 아무것도 안 한다.
3. 일치 → `s.display_name = CORE_DISPLAY_NAME` · note 1건: `월간 보유 전략 표시명 교체: core-monthly-factor (CC · 0028 과 짝)`.
4. 다른 필드·다른 키는 0 접촉. 반환 note 는 `removed` 에 섞지 않는다(규칙 10 전용 · 기존 주석 그대로).
5. 콜백은 `notes` 가 있을 때만 재기록한다(기존 `ensureFile` 계약) → 두 번째 실행은 쓰기 0(`G-N31` 결).
6. 위치는 `ensureLocalSeed` 안 — 데몬 부팅·`build-plan`·`core-monthly` 가 이미 부른다. ⛔ CLI pid 가드를 안으로 옮기지 마라(`Z-3` W5).

**R3. 마이그레이션 0028**
1. 본문(헤더 주석 제외) — 정확히 한 UPDATE + 버전 기록:
   ```sql
   update public.strategies
      set display_name = '월간 보유 (월간 팩터)'
    where strategy_key = 'core-monthly-factor'
      and display_name = '월간 팩터 코어 (③ 소유 · GUI 편집 대상 아님)';
   insert into public.schema_version (version) values (28) on conflict do nothing;
   ```
   ⛔ `display_name` 외 컬럼 SET 금지 · ⛔ `where` 의 옛 문자열 조건 삭제 금지(누가 손으로 바꾼 DB 값 무접촉 · 재실행 안전).
2. 파일은 UTF-8(BOM 없음)·LF. 헤더 주석은 0027 꼴로 *왜 필요한가*(아래 R4 ③)를 적는다.
3. 왜 마이그레이션인가(헤더에 옮길 근거): `ensureSchema` 가 `configPushGate`(R2-7)보다 **먼저** 돈다(`engine/mirror/index.mjs::activate`). 0028 이 없으면 **새 설치**는 로컬=새 이름 · DB=0017 옛 이름 · 기준 없음 → `decide3` = `conflict` → 그 설치의 settings·strategies push 가 `--adopt` 전까지 막힌다. 0028 이 있으면 같은 부팅 안에서 L=R(`agree`).

**R4. 동기화(`AU`) 판정 — 코드 변경 0, 경로 확인 결과**

`planConfig` 는 전략 키별 3-way(`decide3(L,R,B)`)이고 이름 차이도 해시 차이다. 경우별:

| PC 상태 | L | R | B | 결과 |
|---------|---|---|---|------|
| 새 빌드 첫 부팅(규칙 13 → 0028 → 게이트) | 새 | 새 | 옛 | `agree` → push 허용 · 다음 sync 가 기준 갱신 |
| 새 빌드 · 0028 영구 실패(스키마 정지) | 새 | 옛 | 옛 | `push` → 미러 upsert 가 새 이름을 올린다 |
| 다른 PC · 새 빌드 · 08:00 sync(부팅 전) | 옛 | 새 | 옛 | `pull` → 로컬 새 이름 → 이후 규칙 13 no-op |
| 다른 PC · **옛 빌드** | 옛 | 새 | 옛 | `pull` → 새 이름 수용 · 옛 `ensureLocalSeed` 는 존재 키를 안 건드려 **되돌리지 않는다** |
| 옛 빌드 데몬이 sync 전에 부팅 | 옛 | 새 | 옛 | 게이트 `pull` 사유로 그 세션 settings·strategies push 건너뜀(**현행 R2-7 동작** · 표시 축 · 다음 sync 가 해소) |
| 기준 없는 PC(sync 미성공 이력) · 옛 빌드 | 옛 | 새 | 없음 | `conflict` → push 건너뜀 · `--adopt` 필요(현행 첫 대면 규칙 · 이 스펙이 새로 만드는 상태 아님 — 그 PC 는 이미 기준 없이 돌고 있다) |

판정: **옛 이름이 로컬로 되돌아오는 경로 없음.** `removedKeys`·`strategyRows` 무변경(⛔ 키 필터 넣지 마라).

**두 PC 같은 날 갱신: 불필요(권장).** 옛 빌드 PC 는 `pull` 로 수렴한다. 최악은 위 5행(그 세션 settings push 건너뜀 · 매매 무관). 단 `BT`·`BB` 의 같은 날 배포 조항은 그대로 유효하다.

**R5. 카드 표시 (`StrategiesView.tsx` 월간 보유 카드 블록만)**
1. `1익절` · `2익절` · `트레일` 3칸의 값은 리터럴 **`없음`**. `coreStrategy.take_profit_1_pct`·`take_profit_2_pct`·`trailing_stop_pct` 를 이 블록에서 읽지 않는다(값이 0.01 이든 무엇이든 — 코어는 소비하지 않으므로 어떤 숫자도 거짓이다).
2. 라벨(`summaryLabel`) 3개는 유지. `정원`·`비중`·`손절` 칸 무변경(`G-Z11 ⓓ` `summaryLabel}>정원<` 2건 유지 · `최대 보유` 0건 · 새 문구 `없음` 은 ⓓ 금지어와 무관).
3. 제목은 `{coreStrategy.display_name}` 그대로(데이터가 바뀐다). 배지 문구 무변경. ⛔ 제목을 JSX 리터럴로 바꿔 데이터를 우회하지 마라(사용자 결정 = 데이터까지).
4. 단기 매매 전략 카드·편집 폼은 0 접촉(그쪽 0.01 은 사용자 값이다).
5. 웹: 해당 카드 없음 → 변경 0. 웹은 DB 이름을 읽으므로 0028 적용 후 자동 반영.

### 불변식
- 규칙 13 은 **`core-monthly-factor` 1키 · 옛 문자열 엄격 일치**에서만 쓴다. 사용자 정의 전략은 `display_name` 이 옛 문자열과 같아도 무접촉.
- 자리표시값 `0.01`·`max_positions 0`·`position_size_pct 0` 및 0017·0018 SQL 무변경.
- 손절·익절·리스크 판정 경로 0 접촉(`display_name` 은 매매 판정에서 읽히지 않는다 · 텔레그램 템플릿 소비 0건 확인).
- 마이그레이션 번호 = 커밋 시점 최대+1(⛔ 예약 건너뛰기).

### 토큰 영향
LLM 호출 +0회/일 · KIS +0 · Supabase: 설치당 1회 UPDATE 1건(이후 no-op).

### 게이트 (`scripts/test-gate.mjs`)
| ID | 성질 | 방식 |
|----|------|------|
| G-CC1 | 상수 = `월간 보유 (월간 팩터)` · `코어` 미포함 · 옛 상수 = 0017 SQL 의 `core-monthly-factor` 행 이름(SQL 에서 파싱해 비교) | 값 |
| G-CC2 | 임시 `STOCK_ROOT`(빈 루트에서 시작 · `mkdir -p state` 외 사전 파일은 테스트가 직접 씀)에 core=옛 이름 + `user-x`(display_name=**옛 문자열**) + 일간 1종 → `ensureLocalSeed` → core 만 새 이름 · core 의 나머지 필드 `deepEqual` 불변 · `user-x` 불변 · note 1건 · 2회째 실행 쓰기 0 | 값 |
| G-CC3 | core display_name = `내 이름`(옛 문자열 아님) → 불변 · core 가 객체 아님(`null`) → 던지지 않고 불변 | 값 |
| G-CC4 | 규칙 13 함수 본문(함수 경계 = 진짜 줄바꿈 · ⚠️ CRLF 정규화 후 판정)에 `'core-monthly-factor'` 리터럴 1건 · `CORE_DISPLAY_NAME_RETIRED` 비교 `===`/`!==` 존재 · `Object.keys`·`Object.entries`·`for (` 0건 · `ensureLocalSeed` 본문이 그 함수를 호출 | grep |
| G-CC5 | `0028` 존재 · UPDATE 의 SET 이 `display_name` 하나 · `where` 에 키 조건과 옛 문자열 조건 둘 다 · 두 문자열이 G-CC1 상수와 바이트 일치 · `schema_version` 28 기록 · 0028 이 마이그레이션 최대 번호(번호 공백 없음) | grep |
| G-CC6 | `StrategiesView.tsx` 의 월간 보유 카드 블록(`{coreStrategy && (` ~ 그 블록 끝)에 `coreStrategy.take_profit_1_pct`·`take_profit_2_pct`·`trailing_stop_pct` 0건 · `없음` 3건 | grep |

**역주입 필수(판정은 `test-gate` exit code 만 · 이름·출력 grep 금지):** ① 상수를 옛 이름으로 → G-CC1 ② 규칙 13 을 `for (const k of Object.keys(...))` 술어로 일반화 → G-CC2(user-x)·G-CC4 ③ 일치 조건 제거(무조건 대입) → G-CC3 ④ 0028 `where` 의 옛 문자열 조건 제거 → G-CC5 ⑤ 카드 1익절을 `{coreStrategy.take_profit_1_pct}%` 로 복원 → G-CC6. 5건 전부 exit ≠ 0 확인 후 원복. 기존 `G-N11c`·`G-D22`·`G-Z11`·`G-BY16`·`G-N31`·`G-D45h`·`G-D65` 초록 유지.

### 배정 — **한 커밋**
| 작업 | 담당 에이전트 |
|------|---------------|
| R1·R2·R3 + G-CC1~5 + 미러 테스트 버전 상수 | trading-engineer |
| R5 + G-CC6 · `build:renderer`·`build:main` 통과 | dashboard-designer |
| 구현 리뷰(규칙 11 유형 일반화 · 0028 조건 · sync 경로 R4) | code-reviewer |
| 커밋·배포(사용자 요청 시) | git-release-manager |

크기 S 사유: 데이터 3층(로컬 이행·DB 마이그레이션·화면)이 한 이름에 걸려 있고, 각 층이 따로 틀리면 `AU` 첫 대면 충돌·사용자 전략 오염으로 번진다 — 게이트 6건이 그 분량이다. 코드 자체는 각 층 수 줄.

### 검증 방법
1. `node scripts/test-gate.mjs` 전부 ✅ + 역주입 5건 exit ≠ 0.
2. 임시 `STOCK_ROOT` 복제본에 실제 `state/strategies.json` 사본 → `node scripts/seed-strategies.mjs` → 로그에 교체 note 1건 · 재실행 시 *"건너뜀"*.
3. 배포 후(사용자 PC): 데몬 기동 로그에 `R2-7 push 건너뜀` **없음** · `node --env-file=.env scripts/sync-state.mjs --check` 에서 `전략 core-monthly-factor` 가 `agree` · GUI 전략 탭 카드 제목 *"월간 보유 (월간 팩터)"* · 1익절/2익절/트레일 `없음` · 웹 보유 종목(있으면) 전략명 새 이름.

### 확인 필요 (사용자 판정)
- **Q1.** 같은 카드의 `정원 0종 · 비중 0%` 도 자리표시값이다(실제 상한은 `settings.core_max_positions` · 종목당 예산은 다이얼 ÷ 상한). 이번 범위에 넣을까? **기본안: 넣지 않는다** — 넣으면 카드가 settings 를 읽어야 하고(배선 +1) `정원` 라벨은 `G-Z11 ⓓ` 때문에 유지해야 해 값 출처만 바뀐다. 원하면 별도 후보로 등록. → ✅ **사용자 판정 2026-10-12: 별도 후보 `CF` 로 등록**(이번 범위 밖).

### 실물 확인 기록
- ✅ **2026-10-12 16:15 mini_pc 장후 paper START 1회(부팅 → 첫 tick 뒤 `15:40 도달 — 데몬 종료`)** — 로컬: `로컬 SSOT 보강 … 월간 보유 전략 표시명 교체: core-monthly-factor (CC · 0028 과 짝)`(07:15:25.348Z) · `state/strategies.json` core 이름 = `월간 보유 (월간 팩터)`(크기 4282→4250 · 다른 8종 이름 그대로). 원격: `[mirror] 미러 스키마 적용: 0028_core_strategy_display_name.sql → v28` · `schema_version` 28(07:15:27Z) · DB `display_name` 새 이름 · settings·strategies `updated_at` 07:15:28Z(push 됨) · R2-7 `push 건너뜀` 0 · 경고·오류 0 · 하트비트 `running=false`·`dry_run=false`.
- ✅ **GUI 육안 (2026-10-12 · 사용자 스크린샷)** — 카드 제목 `월간 보유 (월간 팩터)` · `1익절 없음 · 2익절 없음 · 트레일 없음` · 정원·비중·손절 그대로(정원·비중 자리표시값은 후보 `CF`).
- ✅ **2026-10-13 mini_pc — 재부팅 3회(08:55:10 자동 START · 09:14 · 10:48 · 사이의 두 번은 사용자 수동 원격 STOP)** — `logs/daemon-2026-10-13.log` 에 `월간 보유 전략 표시명 교체` 줄 **0건**(규칙 13 이 한 번만 동작 · 멱등).
- ✅ **2026-10-13 08:00 장전 1단계 `sync-state --sync`**(`logs/premarket-2026-10-13.log` `▶ 상태 동기화` 구간) — `■ settings (id=1) 같음 · 결정 agree` · strategies 9종 전부 `같음`(core-monthly-factor 포함) · `SYNC_DONE — 원격→로컬 0 · 로컬→원격 0 · 기준 갱신` · 종료 코드 0 · 로그 전체 `conflict` **0건**.

> 면책: 이 문서는 시스템 설계 문서이며 투자 자문이 아니다. 모의투자 성과는 실거래를 보장하지 않는다.
