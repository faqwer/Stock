# 스펙: 후보 `BJ` — 1단계 캔들 웹 push

> 상태: **기획 확정 2026-10-13 · ✅ 구현·커밋 `df56c0b`(리뷰 차단 0 · `G-BJ1~3`)** · ⏳ 실물 확인(백로그 🔬 ② `BJ`) → 아카이브 · 원천: [백로그 후보 BJ](WORK-NEXT-backlog.md) · 판단 재료 [`BI` 스펙 §10 "보류된 확장"](archive/WORK-2026-09-29-bi-watch-candles-strategy-name.md)
> ✅ **사용자 판정 2026-10-13: 착수 요청 + 제0원칙 승인**(Supabase upsert 증가 ≤ 15종목 × 251행/일 · KIS +0).
> ⚠️ `BI` §10 의 *"⛔ 1단계에 `pushCandles`·미러 import 를 넣지 마라"* 는 **`BI` 범위의 금지**였고 이 스펙(사용자 승인)이 대체한다.
> ⛔ 구현·리뷰·커밋이 끝나기 전에 `docs/archive/` 로 옮기지 마라(CLAUDE.md 2026-08-31 실패 사례).

## 1. 목적

장전 1단계가 GUI 캐시에 **새로 쓴** 포착 후보 D봉을 Supabase `candles` 에도 올려, 웹 상세 차트가 장후 정산을 기다리지 않게 한다.

## 2. 착수 전 확인한 전제 (2026-10-13 코드 판독)

| # | 전제 | 판정 · 근거 |
|---|------|-------------|
| P1 | 1단계 캐시 배선 | `scripts/screen-candidates.mjs:502-515` — stdout JSON(`:497`) 뒤 · `warmFundamentals`(`:520`) 앞 · 블록 전체 try · `top` 순회 `cacheDailyCandles(c.ticker, c.name, sink.get(c.ticker))` |
| P2 | `cacheDailyCandles` 반환 | `{ written, reason }` 만 · `mergedD` 비반환(`scripts/fetch-candles.mjs:250-298`) |
| P3 | `pushCandles` 계약 | `engine/mirror/candles.mjs:61` — 던지지 않음 · 미설정 = `skipped`(정상) · `readConfig` 예외(http URL)도 `skipped` · 내부 `ensureSchema` → 마이그레이션 적용 가능 · 500행 청크 upsert(`ticker,period,date`) · PGRST205 캐시 미스면 청크마다 최대 8회 재시도(750ms 간격) |
| P4 | **원격 요청 타임아웃** | `engine/mirror/rest.mjs:79` 의 `AbortSignal.timeout(cfg.timeoutMs)` — **`httpTimeoutMs` 가 아니라 `MIRROR_TIMEOUT_MS`**(기본 8000ms · 1000 미만은 기본값 · **상한 없음** · `rest.mjs:12·39-44`). 요청 1건은 유계, **합계는 무계**(청크 수 × 재시도) |
| P5 | `ensureSchema` 비용 | 매 호출: 버전 select 1 + `positions_strategy_key_fk` validate rpc 1(`schema.mjs:170-181` · 버전 ≥6 이면 항상). 미적용 마이그레이션이 있으면 그 수만큼 rpc + `waitForSchemaCache` 최대 8×(요청+750ms) — **예산 밖** |
| P6 | 드라이런 축 | **없음** — `candles` 에 `dry_run` 컬럼이 없다(`engine/mirror/map.mjs:656-662` · 시장 사실). `screen-candidates` 도 모드 축이 없다 |
| P7 | 1단계 결과물이 확정되는 시점 | `premarket.mjs::runStage` 는 `spawnSync` 로 자식 **종료까지** 기다린 뒤 stdout 을 받는다(`:293-312`). 즉 **push 시간은 1단계 임계 경로 위**에 있고, GUI 소요 상한(`premarketTimeoutMs` — 데몬 없음 600초 · 가동 중 ×3 · `gui/main/premarket.ts:39·343`)에 kill 되면 그 시도의 `premarket-stage1-<날짜>.json` 이 **써지지 않는다**(= 그날 신규 진입 0) |
| P8 | 1단계의 원격 접촉 | `AU-4` 이후 1단계 첫 스텝 `sync-state --sync` 가 이미 Supabase 를 읽고 쓴다(별도 자식). `BI` §10 의 *"1단계에 원격 쓰기가 처음 들어온다"* 는 **`screen-candidates` 프로세스 기준으로만** 참이다 — 자격(`SUPABASE_*`)은 이미 1단계 환경에 있다 |
| P9 | `G-BI2` 와의 충돌 | `scripts/test-gate.mjs:18662-18691` — ⓐ 캐시 호출 위치(stdout 뒤 · **첫** `warmFundamentals(` 앞 · 자기 try) · ⓓ 캐시 블록 안 `fetchSeries`·`getCandles` 0건 · 대상 `for (const c of top)`. **push 를 워밍 뒤에 두면 셋 다 그대로 초록**(§4 B) |
| P10 | 기존 push 선례 | `fetch-candles.mjs:396-397`(장후) · `track-signals.mjs:297-298` — 둘 다 `pushCandles` **동적 import** · `log` 를 넘긴다 |

## 3. 변경 대상

- `engine/mirror/candles.mjs` — `pushCandles(rows, { log, budgetMs })` 선택 인자 1개(규칙 A). 생략 시 동작 무변경
- `scripts/screen-candidates.mjs` — 캐시 루프에서 `written` 종목 행 누적 · `main()` **맨 끝**(워밍 뒤)에 push 블록(규칙 B)
- `scripts/test-gate.mjs` — `G-BJ1`~`G-BJ3`
- 상태 파일·DB 스키마: **무변경**(마이그레이션 0건 · `state/` shape 무변경 · `cacheDailyCandles` 반환 무변경)
- 문서(커밋 시): 백로그 BJ 절·`:238` 행에 스펙 링크 · 🔬 실측 대장 행 추가(§9)

## 4. 규칙

### A. `pushCandles` 소요 예산 (`engine/mirror/candles.mjs`)

1. 옵션 `budgetMs`(양의 유한수일 때만 유효 · 그 외·생략 = 예산 없음 = **현행 동작 그대로**).
2. 기준 시각 = 함수 진입 시 `performance.now()`(단조 시계 · ⛔ `Date.now` 금지 — 벽시계 보정이 예산을 늘리거나 줄인다).
3. 예산 검사 지점 **3곳**, 초과면 즉시 `return { pushed, error: \`예산 ${budgetMs}ms 초과 — ${pushed}/${rows.length}행\` }`:
   ① `ensureSchema` 반환 직후(버전 검사 뒤 · 첫 청크 전)
   ② 각 청크 upsert **전**
   ③ `upsertCandles` 의 캐시 미스 재시도에서 **`sleep` 전**(초과면 재시도 없이 원 예외를 던진다 → 기존 catch 가 `error` 로 반환)
4. ⛔ 진행 중인 요청을 끊지 마라(abort 신설 금지) — 검사는 `await` 사이에서만 한다. 그래서 반환 시점에 **떠 있는 요청·타이머가 0** 이고 프로세스가 곧바로 끝난다. 초과 상한 = 요청 1건(`MIRROR_TIMEOUT_MS`).
5. 예산 초과는 `skipped` 가 아니라 **`error`** 다(올릴 수 있는 상태였는데 다 못 올렸다).
6. `ensureSchema` 내부(마이그레이션 적용·`waitForSchemaCache`)는 예산으로 자르지 않는다 — 반쯤 적용된 DDL 을 만들 이유가 없고, 그 경로는 **새 마이그레이션이 배포된 날 1회**뿐이다(§5 Q4).
7. 기존 호출부(`fetch-candles.mjs:397` · `track-signals.mjs:298`)는 **수정하지 않는다**.

### B. `screen-candidates.mjs` 배선

1. 캐시 루프(`for (const c of top)`)에서 `r.written === true` 일 때만 `pushRows.push(...candleRows(c.ticker, 'D', sink.get(c.ticker)))`.
   - 올리는 봉 = **1단계가 받은 입력 봉**(`sink` 값 · ≤ 251) — `mergedD` 가 아니다. 근거: `mergeSeries` 는 같은 날짜에서 입력이 이기므로 입력 날짜 범위의 값은 `mergedD` 와 같고, `mergedD` 에만 있는 봉은 입력 창(251봉)보다 **오래된** 봉 = 장후 정산이 이미 올린 봉이다(유니버스 100봉은 입력 창 안). → **`cacheDailyCandles` 반환을 바꾸지 않는다**(diff 0 · `G-BI1` 무접촉).
   - `unchanged`·실패 종목은 올리지 않는다. 같은 티커가 `top` 에 두 번 오면 두 번째는 `unchanged` 라 **배치 내 PK 중복(ON CONFLICT 21000)이 구조적으로 생기지 않는다.**
   - `candleRows` 는 `engine/mirror/map.mjs` 정적 import(순수 · `fetch-candles.mjs` 가 이미 정적 import 중).
2. push 블록 위치 = **`warmFundamentals` 블록 뒤, `main()` 의 마지막 문장**. 자기 `try/catch` 하나.
   - `BI` §10 은 "워밍 앞" 이었으나 **뒤로 옮긴다**: 워밍은 2단계가 쓰는 재무 캐시(KIS)이고 push 는 표시용이다 — 덜 중요한 쪽이 더 중요한 쪽을 늦추면 안 된다(P7).
3. `pushCandles` 는 블록 **안에서 동적 import**(`await import('../engine/mirror/candles.mjs')` · 선례 P10). import 실패도 같은 catch 가 받는다. ⛔ 정적 import 금지(게이트가 이 파일을 import 한다).
4. 호출: `pushCandles(pushRows, { log: (m) => process.stderr.write(\`  [mirror] ${m}\n\`), budgetMs: STAGE1_CANDLE_PUSH_BUDGET_MS })` · 상수 `STAGE1_CANDLE_PUSH_BUDGET_MS = 30_000`(파일 상단 · 주석에 §5 관계식).
   - ⛔ **`log` 를 `console.log`·stdout 으로 두지 마라** — `premarket` 이 stdout 전체를 JSON 으로 파싱한다. 한 줄이 섞이면 **1단계 실패 = 그날 신규 진입 0**. 생략(no-op)도 허용하지만 마이그레이션 적용 로그가 사라지므로 stderr 를 권장한다.
5. 결과는 **stderr 한 줄**(push 블록에서 정확히 1줄):
   - `pushRows.length === 0` → `캔들 push 대상 없음` (⛔ 이 경우 `pushCandles` 를 부르지 않는다 — `readConfig`·`ensureSchema` 비용 0)
   - `skipped` → `캔들 push 생략 (${skipped})` — **미설정은 여기로 간다 · 실패가 아니다**(`AJ` 승계)
   - `error` → `캔들 push 실패 ${pushed}/${총}행 (${error})`
   - 그 외 → `캔들 push ${pushed}행 (${종목수}종목)`
   - catch → `캔들 push 생략 (${e.message})`
6. **exit code·stdout·`premarket-stage1-<날짜>.json`·재무 워밍·로컬 캐시 쓰기를 바꾸지 않는다.** push 블록은 `process.exit`·`process.exitCode`·throw 0건.
7. KIS 호출 **+0** — push 블록에 `fetchSeries`·`getCandles`·`acquire` 0건.
8. DOWNTREND 조기 반환 경로 무변경(봉 없음 → push 없음).
9. ⛔ `cacheDailyCandles` 를 async 로 바꾸거나 그 안에서 push 하지 마라(`BI` 규칙 A-10 — 판독·쓰기 사이 `await` 금지).

## 5. 사용자 질문 5건에 대한 판정

| Q | 판정 |
|---|------|
| Q1 push 대상 | `written` 종목만 · 입력 봉(≤251) · `cacheDailyCandles` 무변경(규칙 B-1) |
| Q2 실패 격리·소요 상한 | 규칙 A·B-5·B-6. **관계식:** 1단계 정상 소요 ≈ 6~8분 vs 데몬 없음 상한 600초 · 가동 중(guest) 상한 1800초. push 추가분 ≤ `max(ensureSchema, 30초) + MIRROR_TIMEOUT_MS(8초)` ≈ **38초**(정상 응답이면 1~3초). 예산이 없으면 느린-성공 응답만으로 8청크 × 8초 + 재시도로 수 분까지 가능 → kill 로 stage1 산출물 유실(P7) — 그래서 예산을 둔다 |
| Q2' 아침 순서 재판정 | `BI` 당시 우려(*"09:05 자동 START 지연 창과 겹친다"*)는 **소멸**. 1단계 08:00 → 정상 종료 ~08:07 + ≤38초, 자동 START 08:55 까지 45분 이상 여유. KIS 일시 장애로 61초 재시도(`BH`)가 마감(09:03 − 편성 상한) 근처까지 간 날만, push 는 **성공한 마지막 시도 안에서만** 돌고 그 시도 자체가 상한에 묶인다 — 자동 START 지연(`premarketRunning()` · 상한 09:20)을 최대 ~38초 늘릴 수 있다(수용 · 정규장 감시 공백으로 이어지는 경우는 이미 BH 가 마감에 가까운 날뿐) |
| Q3 드라이런 축 | **없음**(P6). 모드와 무관하게 올린다. ⚠️ `STOCK_ROOT=<임시>` 검증 실행도 `.env` 가 있으면 실제 Supabase 에 올라간다 — 시장 사실·멱등 upsert 라 무해하지만, 원치 않으면 `SUPABASE_URL=` 로 비운다 |
| Q4 1단계의 마이그레이션 적용 | **수용.** 장후 정산(`fetch-candles`)과 같은 경로·같은 멱등 `ensureSchema`(마이그레이션 1건 = `exec_sql` 단일 트랜잭션 · 실패면 롤백 · 던지지 않음). 자동 경로에서 1단계(08:00)와 데몬 부팅(08:55)은 겹치지 않는다(`premarketRunning()` 지연). 결과는 *"새 빌드의 마이그레이션이 08:55 대신 08:0x 에 적용된다"* 뿐. FK validate rpc 는 매 호출 1회(현행 정산과 동일 · `positions` 행 쓰기와 충돌하지 않는 잠금) |
| Q5 게이트 | §7 |

## 6. 불변식

- 1단계의 exit code·stdout·stage1 산출물·재무 워밍·로컬 캐시 결과는 push 결과와 **무관**하다.
- 미설정·스키마 미달·부트스트랩 미적용은 **실패가 아니다**(`skipped` · stderr 한 줄 · exit 0 그대로).
- push 블록의 추가 소요 ≤ 예산 30초 + 요청 1건(마이그레이션 적용일 제외).
- KIS 호출 수 불변 · LLM 0.
- `candles` 에 `dry_run` 축을 만들지 않는다.
- 손절 우선·상향 전용·매매 판정 경로 무변경(표시 축).

## 7. 게이트 (`scripts/test-gate.mjs` · 소스 grep + 값 단언 함께 · 역주입은 **exit code 로만** · 함수 경계 구분자는 **진짜 줄바꿈**(CRLF 는 LF 로 접는다 — `gbi2Src` 와 같은 결))

- **G-BJ1 ★★ 값 — `pushCandles` 예산** (`globalThis.fetch` 스텁 · `SUPABASE_URL`=루프백 http·키 40자 · 끝나면 env·fetch 원복 · 스텁 패턴은 `test-supabase-mirror.mjs` §10-5 참조)
  ⓐ `budgetMs` 생략 · 1,000행 → upsert POST 2건 · `pushed 1000` · `error` 없음(현행 무변경)
  ⓑ 버전·validate 즉시 응답 · 첫 upsert 200ms 지연 · `budgetMs: 100` · 1,000행 → upsert POST **정확히 1건** · `pushed 500` · `error` 가 `/예산/`
  ⓒ 버전 select 200ms 지연 · `budgetMs: 100` → upsert POST **0건** · `pushed 0` · `error` `/예산/`
  ⓓ upsert 가 PGRST205(404) 를 계속 반환 · `budgetMs: 100` → upsert POST 시도 수 **≤ 2**(첫 404 는 예산 안에 와서 sleep 1회는 구조상 불가피 · 재시도 상한까지 가지 않는다) · `error` 있음 · 반환 직후 대기 중 타이머 0(소요 < 100ms + 750ms × 2 · 리뷰 정정 2026-10-13)
  ⓔ `SUPABASE_URL=''` + `budgetMs` → `skipped` · fetch 호출 0건
  ⓕ 소스: `candles.mjs` 에 `performance.now` 1건 이상 · `Date.now` 0건 · `AbortController`/`abort(` 0건
- **G-BJ2 ★ 소스 — `screen-candidates` 배선** (`main` 본문 = `async function main(` ~ 다음 `\n}\n`)
  ⓐ `pushCandles(` 가 `main` 에 1건 · **마지막** `warmFundamentals(` 블록의 `} catch` 뒤 · 자기 `try {` … `} catch` 안
  ⓑ `candleRows(c.ticker, 'D', sink.get(c.ticker))` 가 캐시 try 블록 안에 정확히 1건 · 그 앞 가장 가까운 조건이 `r.written`(`if (r.written)` 블록 안) · 캐시 블록 밖에 `candleRows(` 0건
  ⓒ push 블록 안에 `console.log`·`process.stdout`·`process.exit`·`exitCode`·`throw`·`fetchSeries`·`getCandles`·`acquire(` 0건 · `budgetMs:` 1건 · `process.stderr.write` 존재
  ⓓ 파일 최상위 정적 import 에 `mirror/candles.mjs` 0건 · push 블록 안에 `await import('../engine/mirror/candles.mjs')` 1건
  ⓔ `STAGE1_CANDLE_PUSH_BUDGET_MS = 30_000` 정의 1건
  ⓕ 값: `candleRows('036540', 'D', <G-BI2 mock 봉 251개>)` → 251행 · 전부 `period === 'D'` · `dry_run` 키 없음
  ⚠️ **`G-BI2` 는 그대로 둔다**(ⓐ 위치·ⓓ 캐시 블록 KIS 0·`for (const c of top)` 모두 유지). 규칙 B-2 를 지키면 `iWarm`(첫 `warmFundamentals(`)·`iCatch`(캐시 뒤 첫 `} catch`) 계산이 바뀌지 않는다 — 구현 후 `G-BI2` 가 초록인지 함께 확인.
- **G-BJ3 역주입 (exit code 로만 · 사본 주입 → 해당 게이트 비0 종료)**
  ① `candles.mjs` 청크 전 예산 검사 제거 → G-BJ1 ⓑ 빨강
  ② 재시도 `sleep` 전 예산 검사 제거 → G-BJ1 ⓓ 빨강
  ③ push 블록을 `warmFundamentals` 블록 앞으로 이동 → G-BJ2 ⓐ 빨강
  ④ `if (r.written)` 조건 제거(전 `top` 누적) → G-BJ2 ⓑ 빨강
  ⑤ `log` 를 `console.log` 로 교체 → G-BJ2 ⓒ 빨강

## 8. 토큰·비용 영향

- LLM **+0회/일** · KIS **+0건/일**
- Supabase(제0원칙 승인 범위): 1단계 1회당 select 1 + validate rpc 1 + upsert POST ≤ ⌈(LIMIT 15 × 251)/500⌉ = **8건** · 행 ≤ 3,765/일(upsert — 기존 행은 갱신). `written` 만 올리므로 실제는 대개 훨씬 적다(유니버스 251봉·장후 정산이 이미 받은 종목은 `unchanged`). ⚠️ `--limit` 을 수동으로 올리면 상한도 비례한다(premarket 은 기본 15)

## 9. 배정 · 검증 · 비범위

| 작업 | 담당 |
|------|------|
| 규칙 A·B · G-BJ1~3 | `trading-engineer` |
| 구현 리뷰(`bug:`·`race:` — 규칙 A-3·A-4 예산 지점, B-4 stdout 오염, B-6 격리 중점) | `code-reviewer` |
| 커밋(1커밋) · 백로그 BJ 절 링크 · 🔬 대장 행 추가 · 사용자 요청 시 | `git-release-manager` |

`dashboard-designer` 배정 없음 — 웹 `useCandles.ts` 는 이미 Supabase `candles` 를 읽는다(화면 변경 0).

**검증 방법**
- `node scripts/test-gate.mjs` · `node scripts/test-supabase-mirror.mjs`(§10-5 기존 `pushCandles` 단언 무변경 확인) 전부 ✅ — 명령은 `docs/COMMANDS.md`
- 수동 1회(데몬 정지 상태): `STOCK_ROOT=<임시>` 로 `node --env-file=.env scripts/screen-candidates.mjs --regime UPTREND > out.json` → `out.json` 이 **순수 JSON**(파싱 성공) · stderr 에 `캔들 캐시 …` 다음 `재무 워밍 …` 다음 `캔들 push …` 한 줄 · 미설정 재실행(`SUPABASE_URL=`)에서 `캔들 push 생략 (…미설정)` · exit 0
- **🔬 실측 대장 ② 행 초안**(커밋 시 추가): `| BJ | 다음 거래일 08:00 1단계 로그에 "캔들 push N행 (k종목)" 한 줄 · 1단계 소요가 전일 대비 +수 초 이내 · 08:10 이후 웹에서 그날 포착 종목(장후 미수집 종목) 상세 D봉 차트가 어제 봉까지 보임 · 그날 premarket-stage1 파일·2단계 정상 | [BJ](WORK-2026-10-13-bj-stage1-candle-push.md) §9 |`

**비범위**
- W·M 봉(1단계는 D 만 받는다) · 코어 후보(팩터 경로) 캔들
- `rest.mjs` 를 `httpTimeoutMs` 로 이관 · `MIRROR_TIMEOUT_MS` 상한 신설 — ⛔ 이 스펙에서 하지 않는다(전 미러 경로 공용)
- 기존 `pushCandles` 호출부에 예산 부여 · `ensureSchema` 내부 예산화
- 1단계와 정산 사이 새 락

> 면책: 이 문서는 모의투자 시스템의 개발 스펙이며 투자 자문이 아니다. 모의투자 성과는 실거래를 보장하지 않는다.

## 실측 기록 — 실측 대장에서 이관 (2026-10-27)

> 대장 행에 쌓였던 관측 기록 원문이다. **남은 조건은 대장 행이 갖는다** — 여기는 기록이다.

> | `BJ` | ⚠️ **1단계 선발이 실제로 돈 날만**(stage1 파일에 `reason` 없음 · 하락장 매핑 켜진 DOWNTREND 포함 — 매핑 꺼진 DOWNTREND 는 push 블록 전 반환 · 10/14 관측 불가가 그 경우) · 08:00 1단계 로그(stderr)에 `캔들 push N행 (k종목)` 한 줄 · 1단계 소요가 전일 대비 +수 초 이내 · 08:10 이후 웹에서 그날 포착 종목(장후 미수집) 상세 D봉 차트가 어제 봉까지 보임 · 그날 `premarket-stage1` 파일·2단계 정상 · ✅ 10-21 로그 통과(mini_pc · `캔들 캐시 15종목 — 기록 4 · 변화없음 1 · 실패 0 · 캐시 풀 10` · `캔들 push 1004행 (4종목)` · stage1 파일 정상 · 2단계 실패는 `CQ` 로 무관) · ⏳ **남은 것: 웹 상세 D봉 육안 1회** · 10-27 mini_pc 로그 재확인(`캔들 push 1255행 (5종목)` · 1단계 222.4초 · stage1 정상 · DOWNTREND 매핑 켜짐) — 남은 것은 여전히 웹 상세 D봉 육안 · ⓘ 10-27 장후 사용자 육안(웹 `028050` 삼성E&A 차트 보임)은 **판정 무효** — 보유 종목이라 장후 정산 캔들 수집 대상이고 장후 뒤라 어느 종목이든 보인다 · 판정 조건은 **장중(08:10~15:30)에 보유 아닌 그날 포착 종목** 상세 D봉이 어제 봉까지 보이는 것 | [`BJ`](WORK-2026-10-13-bj-stage1-candle-push.md) §9 |

> **2026-10-29 관측(대장에서 이관):** 1단계 로그 `캔들 캐시 15종목 — 기록 5 · 변화없음 0 · 실패 0 · 캐시 풀 10` · `캔들 push 1255행 (5종목)` · 재시도 1회(`BH`) 뒤 정상. 장중 육안 `018260` 삼성에스디에스 — GUI D봉 10/28 까지(로컬 `state/candles` 판독 · W·M 미표시는 비범위대로) · **웹 "캔들 데이터 없음"**. 원인: 이 종목은 KOSPI100 **캐시 풀** 후보라 `BJ` push 대상 밖(거래량 풀 push 자체는 정상) → 후보 [`BJ-2`](WORK-2026-10-29-bj2-cache-pool-candle-push.md). `BJ` 판정은 거래량 풀 포착 종목으로 한다.
