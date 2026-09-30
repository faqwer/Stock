# 후보 BN — `trades.jsonl` 깨진 줄 1개가 그날 데몬 기동을 막는다

> **상태:** ✅ **종결 (2026-09-30)** — 구현·리뷰 차단 0 · `G-BN1~8` · test-gate 720 · 역주입 9건 · 검증 2 실기동(11:10~11:14) 통과 · 커밋 · **live 선결 해제**. 사용자 판정: 과거 증명 손상은 경고만 · R4 개행 1바이트 허용.
> 🚨 **`live` 선결** — 종결(커밋) 전에는 `TRADING_MODE=live` 전환을 승인하지 않는다(§8 판정 · [백로그](WORK-NEXT-backlog.md) "🚨 실운영 전 선결 과제" 등재).
> 리스크 로직 변경 — `code-reviewer` 차단 등급 전부 적용. 선행: `BM`(`594fe34`) R1-0 의 *"판독 실패 = 포기 = 신규 진입 동결 + M3"* 결을 승계한다.

## 목적

`trades.jsonl` 의 판독 불가 줄이 데몬 기동을 죽이지 않게 하고(손절 감시 유지), 그 줄 때문에 오늘 실현손익이 과소 복원될 수 있는 날은 **신규 진입만 종일 동결**한다.

## 사실 (코드 확인 2026-09-30)

1. **쓰기** — `engine/state.mjs::appendJSONL` = `appendFileSync(path, JSON.stringify(obj) + '\n')` 1회. 쓰는 주체는 **데몬 하나**(`executor.mjs` 4곳 · 스크립트·GUI 에 다른 writer 0건). 줄 단위 원자성 보장은 없다 — 정전·OS 크래시에서 **개행 없는 잘린 마지막 줄**(또는 NTFS 의 NUL 채움 꼬리)이 남을 수 있다.
2. **잘린 꼬리는 다음 레코드까지 먹는다** — 개행이 없으면 다음 `appendJSONL` 이 같은 줄에 붙어 `{"ts":"2026-09-3{"ts":...}` 가 되고 **그 다음 날 첫 주문·체결 레코드가 함께 판독 불가**가 된다. 즉 "중간 줄 손상" 의 현실적 발생원은 "꼬리 손상 + 다음 append" 다.
3. **읽기(`readJSONL`)** — `split('\n')` → 빈 줄 제외 → `JSON.parse` 를 try 없이. 깨진 줄 1개 = 예외. 소비자 전수(`engine`·`scripts`·`gui/main`):

| 소비자 | 현재 처리 | 깨진 줄의 결과 |
|---|---|---|
| `daemon.mjs::restoreRealizedToday`(기동 · L1732) | **try 없음** | `main().catch` → `exit(1)` → **그날 손절 감시 0** · 파일이 안 고쳐지면 **매일 반복** |
| `daemon.mjs::establishBaseEquity`(기동 KIS 경로 · L1578) | try → M3 포기 | 기준 자산 포기(무해) → 이어서 위 fatal |
| `daemon.mjs::lateBaseEquityPass`(매 tick · L1678) | 바깥 try → `logTriggerOnce` | 지연 확정이 **영구 WAIT**(과거 날짜의 깨진 줄이어도) |
| `scripts/settle-day.mjs`(L60 · 최상위) | 없음 | exit≠0 → 장후 패스 `steps.settle='failed'`(**`rollover` 는 독립 단계라 계속 돈다** · `gui/main/postmarket.ts:370-408`) · 캔들 수집 누락 |
| `engine/mirror/index.mjs::readTrades`(L642) | try → `null` | `orders`·`fills` push 정지(`mlog` 만 · 원격 무표시) |

4. `restoreRealizedToday` 는 **파싱된 행**에서도 던질 수 있다 — `kstParts(new Date(r.ts))` 가 Invalid Date 에 `RangeError`(`Intl.DateTimeFormat.formatToParts`). `FILL_CONFIRMED`·유한 `realizedPnl`·같은 파티션인데 `ts` 가 없거나 깨진 행(손편집) 1개도 같은 fatal 이다. `countTodayTradeRows` 는 이미 NaN 을 먼저 거른다(BM).
5. 실현손익 과소 복원의 방향: `dailyPnlPct = (realizedPnlToday + 미실현) / base` — 손실 체결이 빠지면 분자가 덜 음수 → **일일 손실 한도가 느슨해진다**(트립이 늦다). 반대 방향(과잉 트립)은 없다.

## 판정 (기획자)

- **범위 = 데몬 3소비자.** `readJSONL` 의 계약(깨진 줄에서 던진다)은 **바꾸지 않는다** — 조용히 건너뛰게 바꾸면 `settle-day` 의 실현손익·체결 목록이 **표시 없이 과소 집계**된다(정산 금액의 조용한 누락). 대신 `engine/state.mjs` 에 **관대한 판독기 1개를 추가**하고(사본 금지 · JSONL IO 의 소유자는 `state.mjs`) 데몬 3곳만 그것으로 갈아탄다.
- **`settle-day`·미러는 비범위.** 둘 다 시끄럽게 실패(정산 단계 `failed` 텔레그램) 또는 표시 축(미러)이고 매매 판정 입력이 아니다. 복구 경로는 **R5 의 기동 텔레그램이 사람에게 줄 번호를 알리는 것**이다. ⛔ 여기서 `settle-day` 를 관대하게 만들지 마라(과소 정산이 표시 없이 snapshot 에 실린다).
- **마지막 줄/중간 줄을 구분하지 않는다.** 구분해야 할 축은 위치가 아니라 **"오늘 기록일 수 있는가"** 이고, 그것은 R2 의 두 결정론적 근거(파일 mtime · 파일상 뒤에 있는 행의 날짜)로 가린다. 날짜를 모르는 줄은 **오늘 것으로 본다**(보수 · 단 R2 가 과거임을 증명하면 아니다).
- **파일을 고치지 않는다 — 단 하나의 예외: 개행 종단(R4).** 깨진 줄의 복구·삭제·재작성은 금지(원문 보존 · 사람이 고친다). 잘린 꼬리 뒤에 `'\n'` 1바이트를 **덧붙이는 것**은 원문 바이트를 1개도 바꾸지 않고, 사실 2의 **두 번째 레코드 유실**을 막는다.
- **동결 수단은 E-6 의 `entryFrozen` 래치를 재사용한다.** BM R5 가 그 래치를 거부한 이유는 *"자동 해제 금지 vs 확정 시 해제"* 였고 — BN 은 **종일 동결(자동 해제 없음 · 재기동 시 재판정)** 이라 의미가 정확히 일치한다. 새 플래그를 만들지 않는다.
- **일일 손실 판정은 끄지 않는다.** 과소 복원이어도 판정이 있는 쪽이 없는 쪽보다 보수적이다. ⛔ 보정값을 지어내지 마라(운영규칙 1).

## 변경 대상

- `engine/state.mjs` — 관대한 JSONL 판독기 추가(기존 `readJSONL` 무변경)
- `engine/daemon.mjs` — 기동 판독 1회 · 손상 판정(순수 함수) · `restoreRealizedToday` 입력 전환 · `establishBaseEquity`·`lateBaseEquityPass` 판독 전환 · 개행 종단 · 동결·텔레그램
- `scripts/test-gate.mjs` — `G-BN1~7` 신설 · `G-BM2` 배선 단언(18169행)의 정규식을 새 판독 호출로 갱신(**재는 성질은 유지** — "판정 입력이 이 함수 + 데몬 파티션")
- `docs/ARCHITECTURE.md` §4.4 끝(손상 줄 규약 1항목) · §6.1 "실현손익은 … 재생한다"(624행) 뒤 1문장
- `state/trades-damage.json` — **신규**(R2-0 같은 날 승계 마커 · 로컬 전용 · 미러·GUI 비대상 · 부재 = 승계 없음이라 마이그레이션 불필요 · `.gitignore` 의 `state/` 로 이미 제외)
- `state/trades.jsonl` — **스키마 변경 없음 · 마이그레이션 불필요**(기존 파일을 그대로 읽는다 · 깨진 줄 있는 기존 설치가 곧 이 스펙의 대상) · Supabase 불변

## 규칙

**R1. 관대한 판독기** (`engine/state.mjs` · 이름 개발자 재량 · export 필수)
- 입력 경로 → `{ rows, rowLineNos, bad }`. `rows` = 파싱 성공 행(파일 순서) · `rowLineNos[i]` = `rows[i]` 의 물리 줄 번호 · `bad[]` 에는 R2-0 해시용 원문 줄(`raw`)도 싣는다. `bad` = `[{ lineNo, rowsBefore }]` — `lineNo` 는 **물리 줄 번호(1부터 · 빈 줄 포함해 센다 — 편집기에서 그 줄로 가야 한다)**, `rowsBefore` = 그 줄 앞의 파싱 성공 행 수.
- 판정: `line.trim()` 이 비면 건너뜀(현행과 같음) · `JSON.parse` 가 던지면 `bad` · 성공하면 `rows`(값의 모양은 보지 않는다 — 현행과 같음).
- 파일 없음 → `{ rows: [], bad: [] }`. **파싱 예외는 절대 던지지 않는다.** 파일 I/O 예외(`EBUSY`·`EACCES` 등)는 **던진다**(호출자가 "판독 불가" 로 처리 — 빈 배열로 접지 마라 = "오늘 거래 0" 이 된다).
- ⛔ 기존 `readJSONL` 을 이 함수로 대체·위임하지 마라(`settle-day` 가 던짐에 기대 시끄럽게 실패한다).

**R2. 손상 판정 — 순수 함수** (`daemon.mjs` export · 입력 `{ rows, bad, mtimeMs }`, `today`(KST `YYYY-MM-DD`), `dryRun`) → `{ suspectLines: number[], pastLines: number[] }`
0. **같은 날 승계 (재기동 결정성 · 2026-09-30 보강).** R4 가 `\n` 을 덧붙이는 순간 mtime 이 오늘이 되고, 그 뒤 오늘 행이 쌓이면 뒤 행 규칙도 과거를 증명하지 못한다 — 그대로 두면 **어제 손상이 첫 기동엔 과거 · 같은 날 재기동엔 오늘**로 뒤집힌다(판정이 기동 횟수에 좌우 = 비결정적). 그래서 **mtime 판정은 "그날 첫 판정(R4 이전)" 에만 쓰고, 그 결과를 같은 날 재기동이 승계한다:**
   - 마커 `state/trades-damage.json` = `{ date: <KST 오늘>, past: [{ lineNo, sha256 }] }` (`sha256` = 그 물리 줄 원문 바이트의 해시 · `node:crypto` · 파티션 무관 한 벌).
   - 마커의 `date === today` 이고 날짜 미상 항목의 `lineNo`·`sha256` 이 **둘 다** 일치하면 → 그 항목은 **`pastLines`**(승계 · 아래 2·3 을 보지 않는다). 하나라도 다르면 승계하지 않고 2·3 으로 판정(사람이 줄을 지우고 번호가 밀린 경우 다른 줄을 과거로 오인하지 않는다).
   - ⛔ `suspectLines` 는 승계하지 않는다(과거 증명만 승계한다 · 매번 재판정).
   - 마커 부재·판독 실패·다른 날짜 → 승계 없음(= 첫 판정과 같다 · 마이그레이션 불필요). ⓑ 날짜 미상 행(R2-1ⓑ)은 `lineNo` 대신 판독기가 준 물리 줄 번호를 쓴다(판독기가 `rows` 마다 줄 번호를 함께 돌려준다 — R1 확장).
1. **날짜 미상 항목** = ⓐ `bad` 의 각 줄 + ⓑ `rows` 중 `event === 'FILL_CONFIRMED'` · `Number.isFinite(realizedPnl)` · `!!dryRun === dryRun` 인데 `new Date(ts)` 가 Invalid 인 행(줄 번호가 없으면 `rows` 인덱스로 표기 — 표기 형식 개발자 재량).
2. `mtimeMs` 의 KST 날짜 < `today` → **전부 `pastLines`**(파일의 마지막 쓰기가 오늘 이전이면 어떤 줄도 오늘 것이 아니다).
3. 그 밖에 항목마다: **파일상 그 항목보다 뒤에 있는 `rows` 중 `ts` 가 유효하고 KST 날짜 < `today` 인 행이 1개라도 있으면 `pastLines`**(append 순서 = 시간 순서 · 쓰는 주체가 데몬 하나). 없으면 **`suspectLines`**.
   - 뒤 행의 파티션(`dryRun`)은 **묻지 않는다** — 순서의 증거는 파일 전체다.
   - `ts` 가 무효인 뒤 행은 증거가 아니다.
4. 날짜 판정은 `kstParts(new Date(ts)).isoDate` 이고, 호출 전에 Invalid Date 를 거른다(⛔ `ts.slice(0,10)` 금지 — §4.4).

**R3. 기동 경로** (`main()` · 순서가 규칙이다)
1. `establishBaseEquity` **앞에서** 판독 1회: `stat`(mtime) → R1 → R2. I/O 예외면 `ledgerError = e.message`, `rows = []`.
2. `establishBaseEquity` 의 KIS 경로 포기 판정(BM R1-0)은 이 판독을 쓴다: `ledgerError` 또는 `suspectLines.length > 0` → 포기(M3 · 사유 `거래 기록 손상 — 오늘 주문 여부 판정 불가`) · 아니면 `countTodayTradeRows(rows, …) > 0` → 포기(현행). **같은 기동의 두 판정이 서로 다른 판독을 보지 않는다**(전달 방식 개발자 재량 · `G-BM*` 는 함수 단독 호출을 유지해야 한다 → 인자 미제공 시 스스로 R1·R2 를 부르는 형태 허용).
3. `realizedPnlToday = restoreRealizedToday(rows)` — 파싱된 행만 합산 · **Invalid Date 행은 건너뛴다(던지지 않는다 · R2-1ⓑ 가 따로 센다)** · 필터(`FILL_CONFIRMED`·유한 `realizedPnl`·파티션·KST 오늘)는 현행과 동일(§4.4 의 settle-day 등식 유지).
4. `ledgerError` 또는 `suspectLines.length > 0` → **`entryFrozen = true`** + 로그 + 텔레그램 **M4** 1건.
   그 밖에 `pastLines.length > 0` → 로그 + 텔레그램 **M5** 1건(동결 없음).
5. `pastLines` 가 비어 있지 않으면 **마커(R2-0)를 `writeJSON` 으로 원자적 기록**(오늘 날짜 · 과거 판정 줄 전부). 실패는 로그 1줄로 삼킨다 — 결과는 같은 날 재기동이 **동결 쪽**으로 기우는 것뿐(보수 방향 · 기동은 막지 않는다).
6. **R4 개행 종단**은 **마커 기록 뒤**, `reconcileWithBroker` **앞**(첫 append 가능 지점보다 앞)에서 1회. ⛔ 판정·마커보다 앞에 두지 마라(판정이 자기 쓰기의 mtime 을 읽는다).
7. ⛔ `G-BB` 순서(`establishBaseEquity(` → `initMirror(`) · 가드 위치 무변경. ⛔ `process.exit` 신규 0.

**R4. 개행 종단** — 기동 시 1회: 파일이 존재하고 크기 > 0 이고 **마지막 바이트가 `\n` 이 아니면** `'\n'` 1바이트를 append. 그 밖에는 **파일 무접촉**. I/O 실패는 로그 1줄로 삼킨다(기동을 막지 않는다). ⛔ `writeFileSync`·`writeJSON`·`renameSync`·`truncate` 로 이 파일을 다루지 마라(원문 보존). ⛔ `appendJSONL` 안으로 넣지 마라(매 append 에 판독이 붙는다 · 잘린 꼬리는 크래시 후 기동에서만 생긴다 — 쓰는 주체가 데몬 하나).

**R5. 텔레그램 · 로그 (각 기동 1건 · 문구 개발자 재량이나 아래 요소는 필수)**
- **M4(동결):** `🚨` 머리 · `state/trades.jsonl` 과 줄 번호(최대 5개 + `외 N`) 또는 판독 불가 사유 · *오늘 실현손익이 과소 복원되어 일일 손실 한도가 느슨할 수 있음* · *종일 신규 진입 동결* · *종목별 손절·익절은 계속 동작* · *원문은 그대로 두었음 — 그 줄을 고친 뒤 재기동하면 해제*.
- **M5(과거 손상):** `⚠️` 머리 · 파일·줄 번호 · *오늘 매매 영향 없음* · *장후 정산·웹 체결 표시가 멈춘다* · *원문 그대로 — 그 줄을 고쳐 달라*.
- ⛔ 절대 경로·깨진 줄 내용을 싣지 마라(경로는 `BK` 관측 · 내용은 부분 JSON 이라 가독성 0). ⛔ "미설정" 낱말 금지(CLAUDE.md `AK`).

**R6. 장중 판독** — `lateBaseEquityPass` 는 R1 판독기로 `todayRows` 를 센다(깨진 줄에서 더 이상 던지지 않는다). R2 는 **부르지 않는다** — 손상 판정은 기동 1회의 소유이고(장중에 새 깨진 줄이 생길 경로가 없다 · 쓰는 주체가 데몬 하나), R4 이후 mtime 이 오늘로 바뀌어 기동과 다른 판정을 낸다. 기동이 suspect 였으면 R3-2 로 이미 포기했으므로 `lateBase` 가 존재하지 않는다. I/O 예외는 현행대로 바깥 try.

## 불변식

- 손절 우선(§6.1) · **매도 경로(손절·익절·트레일링·EOD·일일손실 청산) 무접촉**
- `trades.jsonl` 판독 결과가 무엇이든 **데몬은 기동한다**(⛔ 기동 거부 금지)
- 손상이 오늘 것일 수 있으면 신규 진입 0(종일 · 재기동 시 재판정) · 과거로 증명되면 동결 없음
- `trades.jsonl` 원문 바이트는 변경되지 않는다(허용되는 쓰기는 R4 의 꼬리 `\n` 1바이트뿐)
- 같은 날 같은 파일 내용이면 기동 횟수와 무관하게 손상 판정이 같다(R2-0 · 과거 판정만 승계)
- `readJSONL` 계약 불변 · `settle-day`·미러 무변경
- `realizedPnlToday` 는 파싱된 행의 합 — 추측·보정값 금지
- `BM` 계약(`baseEquityKRW` 양수 확정 후 불변 · 오늘 주문 있으면 늦은 확정 없음 · `transient` 0건) 유지

## 토큰·호출 영향

- LLM **+0회/일** (룰 기반) · KIS **+0** (파일 IO 뿐 · `stat` 1회 + 기동 판독은 기존 1~2회를 1회로 합침) · 텔레그램: 손상 있는 날만 +1/기동. 제0원칙 해당 없음.

## 배정

| 작업 | 담당 에이전트 |
|------|---------------|
| R1~R6 구현 · 게이트 · ARCHITECTURE 2곳 | `trading-engineer` |
| 구현 리뷰(리스크 로직 · 차단 등급 전부) | `code-reviewer` |
| 커밋(사용자 요청 시) | `git-release-manager` |

## 게이트 (`scripts/test-gate.mjs` · 값 단언 + 소스 grep · 역주입은 **exit code** 로만)

- **G-BN1 판독기 값** — 임시 파일: 정상 3행 · 중간 깨진 줄 · 빈 줄 · NUL 꼬리 · 개행 없는 잘린 꼬리 → `rows` 개수·순서 · `bad[].lineNo`(물리 줄 번호 · 빈 줄 포함)·`rowsBefore` 일치 · 던지지 않음 · 파일 없음 → 빈 결과 · **같은 파일에 `readJSONL` 은 여전히 던진다**(계약 불변).
- **G-BN2 손상 판정 값(R2)** — ⓐ 잘린 마지막 줄 + mtime 오늘 → suspect ⓑ 같은 파일 mtime 어제 → past ⓒ 중간 깨진 줄 뒤에 KST 어제 행 1개 → past ⓓ 뒤에 오늘 행만 → suspect ⓔ 뒤 행이 `ts` 무효뿐 → suspect ⓕ KST 경계: 뒤 행 `2026-09-29T15:30:00Z`(= KST 09-30 00:30) 는 `today=2026-09-30` 에서 **과거 증거가 아니다** ⓖ 뒤 행이 다른 파티션(`dryRun:true`) 이어도 증거다 ⓗ `FILL_CONFIRMED`·유한 `realizedPnl`·같은 파티션·`ts` 무효 행 → 날짜 미상 항목 · 다른 파티션이거나 `realizedPnl:null` 이면 항목 아님.
- **G-BN3 실현손익 재생 값** — `restoreRealizedToday(rows)` 가 Invalid Date 행에서 던지지 않고 나머지를 합산 · 현행 필터 4축 유지(파티션·이벤트·유한·KST 오늘).
- **G-BN4 개행 종단 값** — 개행 없는 꼬리 파일 → 실행 후 `원본 바이트 + '\n'`(바이트 비교) · 이미 `\n` 으로 끝나는 파일·빈 파일·파일 없음 → 크기·내용 불변(없으면 생성하지 않음).
- **G-BN5 배선 grep** — ⓐ `engine/daemon.mjs` 에 `readJSONL(` **0건**(3곳 전부 전환) ⓑ `main()` 안에서 판독 → `establishBaseEquity(` → `restoreRealizedToday(` → 개행 종단 → `reconcileWithBroker(` 순서 ⓒ 동결 분기에 `entryFrozen = true` ⓓ `trades.jsonl` 경로에 `writeFileSync`/`writeJSON`/`renameSync`/`truncate` 0건 ⓔ `lateBaseEquityPass` 본문에 R2 판정 함수 호출 0건 ⓕ `process.exit` 개수 기준선 불변. 함수 경계는 **진짜 줄바꿈 `\n}\n`**(CRLF 정규화 · `G-BM` 의 `bmBody` 관례).
- **G-BN6 기동 통합(서브프로세스 · `STOCK_ROOT` 임시)** — 개행 없는 잘린 꼬리 + mtime 오늘 인 `trades.jsonl` 로 `establishBaseEquity` KIS 경로(계획 없음) → 반환 0 · 포기 · M3 사유에 `손상` · KIS 조회 호출 0회(BM `G-BM7` 과 같은 방식). 같은 파일 mtime 어제 + 오늘 행 0 → 포기하지 않고 KIS 경로로 간다.
- **G-BN8 같은 날 재기동 판정 불변(R2-0 · 값)** — `STOCK_ROOT` 임시: 개행 없는 잘린 꼬리 + mtime 어제 → **기동 판정 1회차** `pastLines` · 마커 기록 · R4 적용 → 오늘 날짜 정상 행 2개 append(mtime 오늘) → **2회차 · 3회차** 판정이 1회차와 **동일**(`pastLines` 같음 · `suspectLines` 빔 · 동결 없음). 대조: ⓐ 마커 `date` 가 어제 → 승계 없음 → suspect ⓑ 그 줄 원문을 1바이트 바꿈(해시 불일치) → 승계 없음 → suspect ⓒ 마커 `lineNo` 만 같고 다른 줄 → 승계 없음 ⓓ 1회차가 suspect 였으면 마커에 싣지 않는다(suspect 비승계). + grep: `main()` 안 순서 판정 → 마커 기록 → R4.
- **G-BN7 역주입(exit code)** — 각각 되돌렸을 때 `test-gate` 가 **exit ≠ 0**: ① `restoreRealizedToday` 를 `readJSONL` 로 되돌림 ② `entryFrozen = true` 제거 ③ R2-2(mtime) 제거 ④ R2-3 비교를 `<=` 로 바꿈 ⑤ R4 제거 ⑥ 판독기가 I/O 예외를 빈 결과로 삼킴 ⑦ R2-0 승계 제거(G-BN8 2회차가 suspect) ⑧ 승계 조건에서 `sha256` 대조 제거(G-BN8 ⓑ) ⑨ R4 를 마커·판정 앞으로 이동(G-BN8 순서 grep). ⛔ 출력 문자열 grep 으로 판정하지 마라.

## 검증 방법

1. `node scripts/test-gate.mjs` 전부 ✅(기준선 + `G-BN1~8`) · 역주입 9건 exit≠0 확인 후 원복.
2. 장외 시간, `STOCK_ROOT` 를 임시 디렉터리로 돌려 잘린 꼬리가 있는 `state/trades.jsonl` 을 두고 `node --env-file=.env engine/daemon.mjs --dry-run` → 로그에 M4(mtime 오늘) 또는 M5(`touch -d yesterday`) · **`main().catch` 로 끝나지 않고 while 루프 도달** · 파일 끝에 `\n` 1바이트만 추가됨(`cmp` 로 원본 prefix 확인). ⚠️ 설치본 데몬과 계좌 잠금 충돌 주의(CLAUDE.md 함정).
   ✅ **2026-09-30 11:10~11:14 실행**(데몬 종료 뒤 · Supabase·텔레그램 키 제거 사본 `.env`): ⓐ 수정 시각 오늘 → 기동 생존 · M3+M4 · 신규 진입 동결 · 마커 미기록 · 파일 128→129바이트(끝 `0a` 1바이트) ⓑ 수정 시각 어제 → M5(경고만) · 기준 자산 정상 확정 · `trades-damage.json` 에 날짜·줄 2·sha256 · 개행 1바이트. `main().catch` 경로 0.
3. `npm --prefix gui run build:main` 통과(GUI 무변경 확인용).

## 종결 조건

구현 → 리뷰 차단 0 → 사용자 요청 시 커밋 → **백로그 🚨 절의 BN 항목 해제** → 아카이브. 자연 발생 실물 확인은 **요구하지 않는다**(손상은 만들지 않는 한 오지 않는다 · 검증 2 가 그 자리를 대신한다).

## 비범위 (재추론 금지)

- `settle-day`·미러의 관대화 — 판정 참조. 손상이 남아 있는 동안 정산 단계는 매일 `failed` 이고(재배치는 계속 돈다) 웹 체결 표시가 멈춘다 — **M5 가 사람을 부른다.**
- 원자적 append(임시파일 + rename 재작성 · fsync) — 전체 재작성은 append-only 로그를 매 레코드 통째로 다시 쓰는 것이고 R4 가 실제 피해(두 번째 레코드 유실)를 막는다.
- 깨진 줄의 자동 격리·삭제·`.bak` 이동 — 원문 보존.

## 사용자 판정 — 답 받음 (2026-09-30)

- **Q1 = 동결 안 함 · 경고만(M5)** — 권고안 확정. 동결은 *오늘 실현손익이 틀렸을 수 있음* 에만 근거가 있다.
- **R4 개행 1바이트 덧붙임 = 허용** — "파일 재작성 금지" 의 유일한 예외로 확정.
- **같은 날 재기동 구멍(조정자 지적) = R2-0 로 보강** — 대안 ⓐ(뒤 행 날짜)는 이미 R2-3 이지만 꼬리 손상 뒤에는 **오늘 행만** 쌓여 과거를 증명하지 못하므로 단독으로 부족. ⓒ(R4 이전 mtime 으로 첫 판정) + ⓑ(과거 판정만 `lineNo`+`sha256` 마커로 같은 날 승계)를 채택. 판정이 기동 횟수와 무관해진다(`G-BN8`).

> ⚠️ 투자 자문 아님. 모의투자 성과는 실거래를 보장하지 않는다.
