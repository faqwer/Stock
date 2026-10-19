# 후보 BQ — 체결 조회(`getExecutions`) 연속조회

> **상태:** ✅ **아카이브 2026-10-19 — 실물 확인은 `live` 소액 실측 목록이 소유**(아래 이관) · **구현·리뷰·커밋 `908080d` (2026-10-09)** · Q1 승인(상한 5페이지 · 최악 +3,120건/일 수용) · ⏳ 실물 확인(주문·취소 16행 이상인 날 · 백로그 실측 대장 ④) → 아카이브
> 🔀 **실측 이관 (사용자 판정 2026-10-14):** 모의 계좌는 체결 상세 행(`output1`)이 지속 0건이라 연속조회가 생기지 않는다(구조적 관측 불가) → §0·§2 실물 확인을 **`live` 전환 스펙의 소액 실측 목록으로 옮겼다**(백로그 "실운영 전 선결 과제" · 실측 대장 ④ `BQ` 행 삭제).
> **선행:** `BO` · `BU`(`56d48f2`) — 둘 다 판정 로직 무변경

## 스펙: 체결 조회 연속조회 (모의 15건/페이지 초과일)

### 목적
그날 주문·취소 행이 한 페이지를 넘어도 `resolvePendingOrders` 가 오래된 주문의 상세 행을 보게 하고, **잘린 목록이 거짓 확정을 만드는 경로(아래 §1 ②)를 닫는다.**

### 0. 전제 (근거 · 확인 필요 표기)

| # | 전제 | 근거 | 상태 |
|---|------|------|------|
| P1 | `inquire-daily-ccld` 1회 응답은 **실전 100건 · 모의 15건** | 2차 출처(AlgoLab 블로그 2026) | ✅ **공식 확인(2026-10-09)** — `examples_llm/domestic_stock/inquire_daily_ccld/inquire_daily_ccld.py` docstring: *"실전계좌의 경우, 한 번의 호출에 최대 100건"* · *"모의계좌의 경우, 한 번의 호출에 최대 15건까지 확인 가능하며, 이후의 값은 연속조회를 통해"*. 실물은 실측 대장 ④ |
| P2 | 연속조회 규약이 `inquire-balance` 와 같다(요청 헤더 `tr_cont` '' → 'N' · 응답 헤더 'F'/'M' = 다음 있음 · 본문 `ctx_area_fk100/nk100` 그대로 반송) | `getBalance` 실측(`balance.mjs:70-75` · ARCHITECTURE §5.2 :538) · 체결 예제도 `CTX_AREA_*` 동일 파라미터 | ✅ **공식 확인(2026-10-09)** — 같은 예제: 최초 `tr_cont=""` · 재귀 호출 `"N"` · `tr_cont = res.getHeader().tr_cont` 가 `["M", "F"]` 이면 다음 페이지 · 다음 키는 **소문자 본문 키** `res.getBody().ctx_area_fk100`/`ctx_area_nk100` 를 가공 없이 요청 `CTX_AREA_FK100`/`NK100` 에 넣는다. 예제도 별도 `max_depth` 상한을 둔다 |
| P3 | 상세 행은 **주문번호(odno)당 1행**(누적 `tot_ccld_qty`) · 취소는 **별도 odno + `orgn_odno`** 행 | `executor.mjs:515-529` 주석(설계 시 가정) | **부분 확인(2026-10-09)** — `chk_inquire_daily_ccld.py` 컬럼 사전에 `orgn_odno`=원주문번호 · `cncl_yn`=취소여부 · `tot_ccld_qty`=**총**체결수량(누적 시사) · `cnc_cfrm_qty`=취소확인수량. "odno 당 1행" 명시는 공식 소스에 없다 → 실측 대장 ④ 행 유지. 아니어도 아래 규칙은 안전 측(§1 ①) |
| P4 | `INQR_DVSN '00'` = 역순(최신 먼저) | 백로그 BQ 등록 서술 | 규칙은 순서에 의존하지 않는다(집합 판정) — 확인 불요 |

### 1. 잘린 목록의 영향 판정 (코드 근거)

`fillOf` 기본값 `{filledQty:0, canceled:false}`(`executor.mjs:532`) 는 "못 봄 → pending 유지" 로 간다. 경로별:

| # | 경로 | 잘린 목록에서 | 판정 |
|---|------|---------------|------|
| ① | 같은 odno 행이 페이지 경계로 갈라짐 → `byOrderId` 최대값·`canceled` OR(`:519-526`) | P3 상 1행이라 갈라지지 않는다. 갈라져도 전 페이지를 다 읽으면 합산이 같다 | 무해(전량 수집 시) |
| ② | **취소 행(새것 · 앞 페이지) 만 보이고 원주문 행(옛것 · 뒤 페이지) 미수집** | `canceledByOrigin` 에 원주문 id 가 들어가 `hasRow`=true(`:535`) → 대체 확정 우회 · `fillOf` = `{filledQty:0, canceled:true}`(`:532-533`) → `applyPendingFill` 이 **체결 0 으로 닫는다**(`:260`·`:279`). 부분체결 뒤 취소였다면 **매수: 실보유 주식이 문서에서 사라짐(무감시)** · 매도: 판 수량이 문서에 남음 + `fills` 0 이라 E-6 원장 오차 | ⚠️ **거짓 확정 — 오늘(1페이지만 읽는 현행)에도 16행 이상인 날 실재하는 결함** |
| ③ | 1단계 미확정 매칭 `executions.find`(`:549`) | 못 찾으면 미확정 유지 → 180초 `fallbackCheck`(요약·잔고) | 무해(지연만) |
| ④ | BO R3/R4/BU `hasRow` false → `fallbackCheck`(`:760-779`) | 요약은 `output2`·잔고 증분이라 상세 행과 무관 · `O===Q` 보호(`:344-349`) | 무해(지연·격리 알림만) |
| ⑤ | `NOT_SEEN`·`O>Q` 류(`:380`·`:350`) | 분류만 · 닫지 않는다 | 무해 |

→ **누락이 거짓 확정을 만드는 경로는 ② 하나다.** 그래서 페이징 자체가 ② 를 고치고, 상한을 넘는 날에만 ② 를 막는 규칙(R5)을 둔다.

### 2. 판정

**D1 — 상한 `MAX_CCLD_PAGES = 5` · 초과 시 *부분 반환 + 고아 취소 행 제거 + 경고 로그*.** throw 가 아니다.
- throw 하면 `resolvePendingOrders` 전체가 그 tick 실패(`daemon.mjs:863-866`)하고 상한 초과는 **그날 내내 지속**되는 상태다 → 미확정 **매도**의 180초 해제(`executor.mjs:715`·`:748-750` RELEASED)가 영영 안 돌아 **그 종목 손절 감시가 하루 종일 꺼진다.** BO/BU 확정도 전부 멈춘다. 잔고(`getBalance`)는 "잘린 목록 = 유령 오분류" 라 throw 가 옳았지만, 체결 조회의 누락은 §1 상 ② 만 위험하고 ② 는 데이터 단에서 제거 가능하다.
- 5 = 모의 75행 · 실전 500행. 데몬 자체 주문(진입·분할 익절·손절·90초 취소)으로는 하루 75행에 닿지 않는다 — 닿는다면 HTS 수동 주문이 섞인 날이다. `MAX_BALANCE_PAGES` 와 같은 값이라 근거가 하나다.
- 시간: 페이지당 limiter 1칸(1,250ms · guest 공존 시 owner 2/3 칸 → 평균 ~1.9초) → 최악 5페이지 ≈ 6~10초. 타임아웃은 페이지당 8초 그대로이고 **한 페이지라도 실패하면 전체 throw**(현행 실패 경로 그대로 · 다음 30초 재시도).

**D2 — 호출량(제0원칙): 사용자 승인 대상 → Q1.** KIS 호출 한도는 제0원칙 승인 범위다(`S2` 선례).
- 추가 호출 = resolve 1회당 `min(ceil(N/15), 5) − 1` (N = 그날 그 시점까지의 행 수 · 모의). resolve 는 **pending 이 있을 때만 30초마다**(`daemon.mjs:781`).
- N ≤ 15 인 날: **+0**. 실전(100건/페이지): 사실상 항상 +0.
- 예시 — N=20(2페이지) · pending 이 존재한 시간 합계 60분: +120건/일.
- 최악 — N ≥ 61(5페이지) · 자동 점검 종료된 격리 pending 이 장중 내내 잔존(390분): 780회 × 4 = **+3,120건/일** = 그 구간 **+8건/분**(실효 한도 48건/분의 17%) · tick 당 보유 패스 지연 최대 ~5~7.5초/30초.
- 기각한 절감안: *"pending 의 행을 다 찾으면 조기 종료"* — 상세 행이 없는 pending(BO 대상 · 이 모의 계좌의 output1 결함)이 있으면 어차피 끝까지 읽어 최악이 안 줄고, executor 지식이 KIS 모듈로 샌다(YAGNI). 실측에서 최악이 관측되면 별도 후보로.

**D3 — 요약 경로(`getExecutionSummary`) 범위 밖(무변경).** `PDNO`·`SLL_BUY_DVSN_CD` 필터가 걸려(`balance.mjs:374`) 한 종목·한 방향 16행 이상은 드물고, `output2` 가 전 페이지 합계인지 페이지 합계인지는 **확인 필요**(P5 · 실측 대장). 단, `inquireDailyCcld` 시그니처를 바꾸므로 요약 요청은 **첫 페이지 1회 · 파라미터 동일**을 게이트로 잠근다(G-BQ6).

**D4 — 공통화 안 한다.** 루프는 `getExecutions` 에만. `getBalance`(:76-172)는 **한 글자도 건드리지 않는다**(잔고 대조·sync 의 fail-closed 경로 · AU-3 회귀 위험). 중복은 루프 골격 ~10줄이고 두 함수의 상한 초과 정책이 반대(throw vs 부분 반환)라 공통화하면 정책 플래그가 생긴다.

### 변경 대상
- `engine/kis/balance.mjs` — `inquireDailyCcld`(:258-302) 에 연속조회 인자·응답 헤더 반환 · `getExecutions`(:308-338) 에 페이지 루프 · 상수 `MAX_CCLD_PAGES`
- `engine/executor.mjs` — `resolvePendingOrders` 에서 `executions.truncated` 경고 1줄(`fallbackLog`) — **판정 로직 무변경**
- `scripts/test-gate.mjs` — `G-BQ1`~`G-BQ7`
- `docs/ARCHITECTURE.md` §5.2 :538 뒤 — 체결 조회 연속조회 2문장(상한·부분 반환·고아 제거)
- `docs/WORK-NEXT-backlog.md` — 실측 대장 ④ 행(§5) · BQ 행 상태
- 상태 스키마(`state/`) 무변경 · 마이그레이션 불필요

### 규칙
1. **`inquireDailyCcld(q, kis, trading, ctx = { fk: '', nk: '', trCont: '' })`** — 요청 `CTX_AREA_FK100 = ctx.fk` · `CTX_AREA_NK100 = ctx.nk` · 헤더 `{ ...commonHeaders(...), tr_cont: ctx.trCont }`. 반환 `{ j, next }` — `next = String(res.headers.get('tr_cont') ?? '').trim().toUpperCase()`. 순서 `getToken → acquire() → fetch` 그대로(BG-2 규칙 40). 오류·타임아웃 처리 무변경.
2. **`getExecutionSummary`** 는 `inquireDailyCcld(...)` 결과의 `.j` 만 쓴다. 그 외 무변경(1페이지 · 루프 없음).
3. **`getExecutions` 루프:** `page = 1..MAX_CCLD_PAGES` 동안 `inquireDailyCcld` 호출(페이지마다 → limiter 페이지마다 통과 · ⛔ 루프 밖 1회 acquire 금지). 행 매핑은 현행 `:322-337` 그대로 누적.
   - `output1`: 1페이지는 현행대로 `?? []`. **2페이지 이상에서 배열이 아니면 throw**(빈 다음 페이지를 "행 없음" 으로 접으면 §1 ② 가 상한 안에서도 재발한다).
   - `next` 가 `'F'`·`'M'` 이 아니면(‘D’·‘E’·공백·미상) 마지막 페이지 → 반환. (`getBalance` :146-147 과 같은 판정 · 모르는 값에 루프를 돌지 않는다.)
   - 다음 페이지: `ctx = { fk: j.ctx_area_fk100 ?? '', nk: j.ctx_area_nk100 ?? '', trCont: 'N' }` — **공백 패딩 포함 그대로**(⛔ `trim` 금지).
4. **상한 도달**(5페이지째 응답의 `next` 가 여전히 'F'/'M'): throw 하지 않고 R5 를 적용해 반환한다.
5. **잘린 목록 정화(상한 도달 시에만):** 수집된 행의 `orderId` 집합을 S 라 할 때, `canceled === true && orgOrderId && !S.has(orgOrderId)` 인 행(고아 취소 행)을 **반환 목록에서 뺀다.** 반환 배열에 `truncated = true`·`droppedOrphanCancels = <건수>` 속성을 붙인다(배열 그대로 · 기존 호출부·스텁 호환).
   - 근거: 원주문 행이 없으면 그 주문은 `hasRow` false → BO 대체 확정(요약·잔고)으로 간다 = 안전 측. ⛔ **상한 미도달 목록에는 적용하지 마라** — 전 페이지를 읽은 목록의 고아 취소 행은 이 계좌의 output1 결함과 얽힌 BU 수렴 경로일 수 있고, 그 의미를 바꾸는 것은 이 스펙 범위가 아니다.
6. **경고:** `resolvePendingOrders` 에서 `executions?.truncated` 이면 `fallbackLog.push({ ticker: '-', msg: \`체결 조회 ${MAX}페이지 상한 — 오래된 행 미수집 · 고아 취소 행 ${n}건 제외(대체 확정으로 감)\` })` 1건(데몬이 `:832` 에서 로그). 텔레그램 없음 · 판정 무변경. (`fallbackLog` 선언을 executions 조회 앞으로 올리거나 지역 변수로 들고 있다가 넣는다 — 구현자 재량.)
7. 페이지 도중 실패(네트워크·타임아웃·`rt_cd≠0`·2페이지 이상 `output1` 비배열)는 **전체 throw** — 부분 반환하지 않는다(현행 `daemon.mjs:863-866` 경로 · pending 무변경).

### 불변식
- `getBalance`·`MAX_BALANCE_PAGES`·잔고 throw 정책 무변경.
- `resolvePendingOrders` 의 `byOrderId`·`canceledByOrigin`·`hasRow`·`fillOf` 판정 무변경(입력 목록만 길어진다).
- 손절 우선(§6.1) 무관 · 매도 수량 상한(E-6 `hldg_qty`) 무관 · 확정 체결만 `fills` 원장(E-6 §6.3) 유지 — R5 는 오히려 거짓 0주 확정이 원장을 오염시키는 경로를 막는다.
- 모든 KIS 요청이 limiter 경유 · 아웃바운드 타임아웃 유지.
- `sync-state`(AU-3 R3-7 fail-closed)는 `getExecutions` 를 부르지 않는다 — 영향 없음.

### 토큰 영향
LLM 호출 증감: **+0회/일**(룰). KIS 호출: D2 — 15행 이하인 날 +0 · 최악 +3,120건/일(Q1).

### 배정
| 작업 | 담당 에이전트 |
|------|---------------|
| `balance.mjs` 루프·`executor.mjs` 경고·게이트 | trading-engineer |
| 구현 리뷰(`ratelimit:`·`bug:`·`stoploss:` 축) | code-reviewer |
| 커밋(실측 대장 행 포함) | git-release-manager |

### 3. 게이트 (`scripts/test-gate.mjs`)

fetch 스텁 + 토큰 캐시 스텁은 기존 KIS 스텁 패턴(`test-gate.mjs` :18074 부근)을 따른다. **판정은 exit code** · 각 항목 **소스 grep + 값 단언 동반** · 구현 후 **역주입으로 빨개지는지 확인**(아래 "역주입" 열).

| ID | 값 단언 | 소스 grep | 역주입 |
|----|---------|-----------|--------|
| G-BQ1 | 스텁 응답 헤더 `F` → `E` 2페이지: 반환 행 = 1·2페이지 합(순서 보존) · fetch 2회 | `getExecutions` 본문에 `MAX_CCLD_PAGES` 루프 | 루프 제거 → 1페이지만 → 빨강 |
| G-BQ2 | 2번째 요청 URL 의 `CTX_AREA_FK100`/`NK100` = 1페이지 본문 `ctx_area_*` **공백 패딩 포함** 일치(스텁이 끝에 공백 3칸 붙인 값) | — | `.trim()` 주입 → 빨강 |
| G-BQ3 | 요청 헤더 `tr_cont`: 1번째 `''` · 2번째 `'N'` | — | 항상 `''` → 빨강 |
| G-BQ4 | 페이지마다 limiter 통과 — `KIS_RATE_LIMIT_PER_SEC` 를 크게(예 20 → 50ms) 두고 fetch 시각 차 ≥ 간격×0.9 | `inquireDailyCcld` 안에 `getToken`→`acquire()`→`fetch` 순서 · `getExecutions` 에 `acquire` 직접 호출 0건 | acquire 를 루프 밖 1회로 → 빨강 |
| G-BQ5 | 상한: 5페이지 전부 `F` → throw 안 함 · fetch 정확히 5회 · `truncated===true` · 1페이지 취소 행(orgn_odno=X, 원주문 X 는 미수집) 제거 · `droppedOrphanCancels===1` · 원주문이 수집된 취소 행은 유지. **연계:** 같은 목록을 `resolvePendingOrders`(`fetchExecutions` 주입 · pending orderId=X 매수 · `fetchSummary` 가 UNKNOWN)에 넣으면 포지션 **유지**(FILL_CONFIRMED 0건) · `fallbackLog` 에 상한 경고 1건 | `truncated` 분기 안에서만 고아 제거 | 고아 제거 삭제 → 포지션 제거됨 → 빨강 · 상한 미도달에도 제거 적용 → G-BQ7 빨강 |
| G-BQ6 | 단일 페이지 회귀: 헤더 `E`(및 헤더 부재) → fetch 1회 · 결과 현행과 동일 · `getExecutionSummary` 는 헤더 `F` 여도 **fetch 1회** · 요청 쿼리 파라미터가 변경 전과 동일 | `getExecutionSummary` 본문에 루프·`MAX_CCLD_PAGES` 0건 | 요약에 루프 주입 → 빨강 |
| G-BQ7 | 2페이지 이상 오류: 2페이지 `rt_cd:'1'` → throw · 2페이지 `output1` 부재 → throw · 상한 미도달(F→E) 목록의 고아 취소 행은 **유지** · `getBalance` 소스 해시(또는 함수 본문 문자열)가 변경 전과 동일 | — | 2페이지 비배열을 `?? []` 로 → 빨강 |

⚠️ async 테스트는 `await check(...)`. 함수 경계 구분자는 진짜 줄바꿈(CRLF 주의 — 메모리 `crlf-breaks-test-gate`).

### 4. 검증 방법
1. `node scripts/test-gate.mjs` — 전부 초록 + G-BQ1~7 역주입 각각 exit 1 확인 후 원복.
2. `node engine/daemon.mjs --dry-run` 기동·정상 tick (드라이런은 `fetchExecutions` 를 부르지 않으므로 회귀 확인용일 뿐 — 페이징 실물은 §5).
3. 실물: §5 실측 대장 행.

### 5. 실측 대장 ④ 에 넣을 행 (커밋 때 함께)

| 후보 | 무엇을 본다 | 정본 |
|------|-------------|------|
| `BQ` | 모의 주문·취소 **행 16건 이상**인 날(HTS 수동 주문 포함 가능): ⓐ 데몬 로그에 `체결 조회 실패` 없이 pending 확정 · `EGW00201` 0건 ⓑ 그날 첫 주문(뒤 페이지) 관련 pending 이 `confirmedBy` 없이(상세 행으로) 확정 ⓒ P1 15건/페이지 · P2 응답 헤더 `tr_cont` 값(F/M → E/D) · P3 odno 당 1행 · 취소 행 `orgn_odno` 확인 ⓓ P5 같은 종목·방향 16행 이상이면 `output2` 가 전체 합계인지(대개 관측 불가 — 관측 안 되면 행 유지 없이 삭제) | 이 스펙 §0·§2 |

### 6. 비범위
- 003160(2026-10-06 · 백로그 :2351) 의 `NOT_SEEN` — 그날 행 수가 15 이하였다면 원인은 `BQ` 가 아니라 output1 결함 + 요약/잔고 판정(BU 범위)이다. **BQ 로 그 사례가 고쳐진다고 기대하지 마라.** 그날 행 수는 desktop 로그로 확인 가능하면 BQ 종결 시 1줄 적는다.
- 상한 미도달 목록의 고아 취소 행 의미(§R5 단서) · 조기 종료 최적화(D2) · `getExecutionSummary` 페이징(D3).

### Q (오케스트레이터가 사용자에게 묻는다)
**Q1 (제0원칙 · KIS 호출량).** 그날 체결 조회 행이 15건(모의 1페이지)을 넘는 날에만, pending 이 있는 동안 30초마다 KIS 호출이 페이지당 1건 늘어난다. 15건 이하인 날 +0 · 예시(20행 · pending 합계 60분) +120건/일 · 최악(61행 이상 · 장중 내내 격리 pending 잔존) +3,120건/일(그 구간 분당 +8건 = 실효 한도의 17% · 보유 감시 tick 이 30초마다 최대 5~7.5초 늦어짐). 상한 5페이지로 묶는다. 승인하는가? (불승인 시 대안: 상한 2페이지 = 모의 30행 · 최악 +780건/일 · 31행 이상인 날은 R5 정화 경로로 안전하게 지연만 생긴다.)

---
면책: 이 문서는 모의투자 시스템 설계 문서이며 투자 자문이 아니다. 모의투자 성과는 실거래를 보장하지 않는다.

> **Q1 판정 (2026-10-09 사용자):** 상한 5페이지 승인.
