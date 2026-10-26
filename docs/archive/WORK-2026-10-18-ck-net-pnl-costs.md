# 스펙: 후보 CK — 손익 표시에 수수료·거래세를 반영한 **순손익(추정)** 을 병기한다

> 상태: ✅ **종결 · 아카이브 2026-10-26** — §10-6 장후 settings 충돌 아님 · P1 *모의도 차감* (§1.4 실측 기록 · 각주 후속 커밋 불필요) · 이전: ✅ **사용자 판정 완료(2026-10-18) · 구현·리뷰(차단 0)·커밋 2026-10-18** · ✅ §10-5 GUI 실물 확인 2026-10-18(사용자 · mini_pc) · ⏳ §10-6 + P1(🔬 ② `CK` 행) → 아카이브 · 이전 상태: 구현 대기 — **선결 해제(2026-10-18 오케스트레이터):** P1 은 각주 꼬리 1문장만 좌우하므로 구현과 분리(🔬 실측 대장 행 · 결과가 *모의 무차감* 이면 §4 규칙 10 문장을 후속 커밋으로 덧붙인다) · 세율은 보도 3곳 일치(세정일보·이코노미스트·studygov — KOSPI 0.05%+농특세 0.15% · KOSDAQ 0.20% · 2026-01-01 양도분)로 수용, 상수 주석에 *법령 원문 미대조* 를 남긴다 · 표시 축 전용 · 크기 M(설정 키·마이그레이션 포함)
> 사용자 판정(2026-10-18 · ⛔ 재추론 금지): **Q1·Q2·Q4·Q5·Q6 권장안 수용 · Q3 변경 — 수수료율은 사용자가 GUI 에서 입력**한다(전략·설정 편집은 GUI 전용 규약). 기본값 **0.0140527%**(한국투자증권 뱅키스 온라인 국내주식 표준 요율). 판정 원문은 §6.
> 근거: 백로그 "후보 CK"(2026-10-14 사용자 요청).
> 면책: 이 스펙이 만드는 순손익은 **요율로 계산한 추정치**이며 증권사 정산액과 다를 수 있다. 모의투자 성과는 실거래를 보장하지 않으며 투자 자문이 아니다.

## 목적

손익 달력·전략 성과 화면에서 총손익 옆에 *"사용자가 입력한 수수료율과 법정 거래세율로 뺀 추정 순손익"* 을 함께 보여 준다 — 매매 판정값은 한 바이트도 바꾸지 않는다.

## 0. 경계 (⛔ 이 스펙이 건드리지 않는 것)

- `trades.jsonl`·`fills`·`daily_risk` 의 `realizedPnl`/`pnl`/`realized_pnl` · 일일손실 한도 · 손절·익절·트레일링 · `executor.mjs`·`daemon.mjs`·`risk.mjs`·`engine/notify/`·`settle-day.mjs`·`rollover-lines.mjs` — **전부 무접촉**. 엔진이 손대는 곳은 **시딩(`seed-strategies.mjs`)과 미러 투영(`engine/mirror/map.mjs::settingsRow`) 두 곳뿐**이고, 둘 다 값을 *옮길* 뿐 *쓰지* 않는다 — **엔진 안에 `commission_pct` 를 소비하는 코드 0건**.
- `REASON`·`REASON_KO` 에 값 추가 0건(`AB`).
- **추정 순손익으로 색·승패·이익/손실 라벨을 가르지 않는다**(`AB`). 색(`toneOf`)·승률·손익비·평균 승/패·MDD·누적 곡선·정렬은 **총손익(`fills.pnl`) 그대로**.
- 손익 달력 대조 판정(`mismatch`)은 **총손익끼리만** 비교한다.
- KIS 호출 +0 · LLM 호출 +0. 웹 최소 스키마 버전(`VITE_APP_MIN_SCHEMA_VERSION=6`) 올리지 않는다.

---

## 1. 전제 실측 (2026-10-18 코드·문서 판독)

### 1.1 KIS 응답의 비용 필드 — 현재 받는가, 버리는가

| # | 응답 | 비용 필드 | 리포 현황 | 판정 |
|---|------|-----------|-----------|------|
| K1 | 체결 조회 상세 `inquire-daily-ccld` `output1`(`getExecutions`) | **없음** — KIS 공식 예제 매핑표의 output1 키에 수수료·제세금 필드 0건 | `engine/kis/balance.mjs::toExecution` 이 14필드만 취한다 | **건별 비용 원천이 체결 응답에 없다** |
| K2 | 체결 조회 요약 `output2`(`getExecutionSummary`) | `prsm_tlex_smtl` — 이름상 *추정 제비용 합계*. ⚠️ 공식 예제 output2 라벨이 한 칸씩 밀려 있어 **의미 실측 필요** | `parseCcldSummary` 가 3필드만 읽고 **버린다** | 종목·방향·주문일 **합계**. 정례 호출 없음(BO 대체 확정 경로만) → 쓰려면 매도 종목당 +1 |
| K3 | 잔고 `inquire-balance` `output2`(`getBalance`) | `thdt_tlex_amt`(금일제비용금액) · `bfdy_tlex_amt`(전일제비용금액) | `getBalance` 가 5필드만 읽고 **버린다** | **계좌·일 합계**(HTS 수동 매매 포함). 정례 호출은 데몬 기동 1회 + `sync-state` `need-broker` 조건부뿐 → 매일 쓰려면 +1회/일 |
| K4 | 기간별매매손익 `inquire-period-trade-profit` | `fee`·`tl_tax` **건별** | 리포 미사용 | 공식 예제가 `TTTC8715R` **실전만** → **모의 미지원으로 보임(확인 필요)** |

**리포 안 실응답 샘플:** 비용 필드가 찍힌 KIS 원 응답 **0건** → 모의 계좌 값이 0 인지 **확인 불가 — 실측 P1(§1.4).**

> ⚠️ 현행 각주의 *"실계좌(**모의 포함**)에서는 이보다 낮습니다"* 는 미검증 주장이다. Q6 판정대로 P1 이 0 이면 문구를 고친다(§4 규칙 10).

### 1.2 손익을 표시하는 소비자 전부

| # | 소비자 | 위치 (웹 / GUI) | 손익 원천 | 이 스펙 |
|---|--------|-----------------|-----------|---------|
| C1 | **손익 달력**(`CI`) | `frontend/src/components/PnlCalendar.tsx` + `lib/pnlCalendar.ts` · `lib/pnlCalendarQuery.ts` / `gui/renderer/src/shared/components/PnlCalendar.tsx` + `shared/lib/pnlCalendar.ts` · `gui/main/pnlCalendar.ts` | Supabase `fills`(매도) + `daily_risk` | ✅ 대상 |
| C2 | **전략 성과 탭** | `TrackRecord{Card,Strategies,Monthly,Table,Chart}.tsx` + `lib/trackRecord.ts` · `lib/fillsQuery.ts` / GUI 동명 · `gui/main/fills.ts` | Supabase `fills` + `orders` | ✅ **합계 줄만** |
| C3 | 텔레그램 매도 알림 | `engine/notify/templates.mjs:100` ← `daemon.mjs:823`·`:1556` | 주문 시점 `currentPrice` 추정치(`daemon.mjs:1547`) | 제외(Q1) |
| C4 | 장후 정산 요약 텔레그램 | `gui/main/postmarket.ts::readSnapshotLine` | `snapshot.json` `todayRealizedPnlPct` ← `settle-day::estimateRealized` | 제외(Q1) |
| C5 | `settle-day` 콘솔 | `scripts/settle-day.mjs:285` | 같음 | 제외 |
| C6 | `eodSummary` 템플릿 | `templates.mjs:299` | — | 호출부 0건 · 무접촉 |
| C7 | 일일 리스크 카드 | `useDailyRisk.ts` / `gui/main/dailyRisk.ts` | `daily_risk.realized_pnl`(리스크 판정값) | ⛔ 무접촉 |
| C8 | 보드 상세 체결 행 | `gui/renderer/src/shared/components/BoardDetail.tsx:507` | `fills.pnl` | 제외(Q1) |

- `fills.pnl` = `trades.jsonl` `FILL_CONFIRMED.realizedPnl`(`engine/mirror/map.mjs::tradeRows`) · `fills.avg_buy_price` = 매도 시점 포지션 평단.
- `fills` 에 시장 구분 필드 없음 — 2026 세율은 두 시장 합계가 같아(§3.2) 필요 없다.
- 선발 풀은 보통주만(`screen-candidates.mjs:120`). ETF 면세 같은 예외는 수동 추가 종목뿐이고 그때 추정 비용은 **과대**(보수 방향).

### 1.3 저장안 비교 (Q2 판정: (a))

| 안 | KIS | 과거 행 | 비고 |
|----|-----|---------|------|
| **(a) 표시층 계산** ✅ | +0 | 전 행 같은 산식 | 세율 = 코드 상수(적용일 표) · **수수료율 = 사용자 설정값(§2)** |
| (b) 체결 시 비용 기록 | +0 | 소급 불가 | K1 에 건별 비용이 없어 엔진이 같은 요율로 계산할 뿐 · 주문 코드 변경 |
| (c) KIS 원천 | +1/일 ~ 매도당 +1 | 소급 불가 | 계좌·일 합계라 거래·전략 단위와 안 맞음 · K3 일 대조값은 원하면 별도 후보 |

### 1.4 실측 P1 — 모의 계좌의 비용 차감 여부 (구현 전 1회 · 사람 실행)

- **시각:** 매도 체결이 있었던 거래일, "📊 장후 정산 완료" 텔레그램 수신 후 ~22:00 전(데몬 종료 · `settle-day`·`core-monthly` KIS 사용 종료 후). ⛔ 장중·데몬 가동 중 금지.
- **호출:** 총 **2회 · 1회성** — ① `inquire-balance` 1페이지 → `output2[0]` 의 `thdt_tlex_amt`·`bfdy_tlex_amt`·`thdt_sll_amt`·`thdt_buy_amt` ② `inquire-daily-ccld`(그날 · 매도 · 종목 1개) → `output2` 전 키·값 + `output1` 첫 행 키 목록.
- **방법:** `trading-engineer` 가 스크래치에 일회용 probe(`getToken`·`commonHeaders`·`acquire`·`httpTimeoutMs` 재사용 · 계좌번호·토큰 미출력). ⛔ 커밋·`test-gate` 등록 금지.
- **판정 기록(이 절 아래 표):** 값 · 그날 매수·매도 금액 · §4 산식의 같은 날 추정 합.
  - `thdt_tlex_amt > 0` → 모의도 차감. 기본값 0.0140527% 와의 차이를 기록(사용자가 GUI 값을 바꿀 근거 · 코드 기본값은 바꾸지 않는다).
  - `= 0` → Q6 ★ 적용(각주에 모의 무차감 문구 · 규칙 10).

**P1 실측 기록 — 2026-10-26 (mini_pc · 데몬 15:40 종료 뒤 · 데몬 프로세스 부재 확인 · paper · 호출 2회 · 일회용 probe 미커밋)**

| 항목 | 값 |
|------|-----|
| ① `inquire-balance` `output2[0]` | `thdt_tlex_amt "2160"` · `bfdy_tlex_amt "130"` · `thdt_sll_amt "950400"` · `thdt_buy_amt "927300"` · `bfdy_buy_amt "948800"` |
| ② `inquire-daily-ccld`(20261026 · 매도 · `028050`) `output2` | `tot_ord_qty "16"` · `tot_ccld_qty "16"` · `tot_ccld_amt "950400"` · `prsm_tlex_smtl "130"` · `pchs_avg_pric "59400.0000"` · `output1` **0행**(`모의투자 조회할 내역(자료)이 없습니다` · 키 목록 미확보) |
| 그날 거래 | 매도 `028050` 16주 950,400원 · 매수 `000100` 11주 927,300원 |
| 대조(약 0.014% · 10원 미만 절사 · 거래세 KOSDAQ 매도 0.20%) | 매도 수수료 133→**130**(= `prsm_tlex_smtl`) + 매수 수수료 **130** + 거래세 **1,900** = **2,160 = `thdt_tlex_amt`** · `bfdy_tlex_amt 130` = 10-23 매수 948,800 × 0.014% |
| §4 산식(기본값 0.0140527%) | 2,165원 — 실측과 **5원 차이**(절사) |

**판정: `thdt_tlex_amt > 0` → 모의 계좌도 비용을 차감한다.** 규칙 10 의 *모의 무차감* 문구는 **붙이지 않는다**(옛 "모의 포함" 은 이미 삭제 · `G-CI6`). 코드 기본값 무변경. `prsm_tlex_smtl` 은 그 종목 수수료만이고 세금은 빠진 것으로 보인다(매도 1건 표본).

---

## 2. 수수료율 설정 — 저장·동기화·입력·표시

### 2.1 저장 위치 비교 (① · 권장 ★ A)

| 안 | 내용 | 판정 |
|----|------|------|
| **A ★** | `state/settings.json` 새 키 `commission_pct` + Supabase `settings.commission_pct` 컬럼(마이그레이션) + `settingsRow` 투영 | 채택. **`BY` 의 `core_max_positions`(0027)와 같은 패턴**이라 새 기제 0 |
| B | 별도 로컬 파일(`state/costs.json`) | 미러 경로가 없어 웹이 값을 못 읽는다 → 새 테이블·push 경로가 필요(더 큼) · 웹/GUI 숫자 불일치 |
| C | `settings.json` 키만 추가 · DB 컬럼 없음 | ⛔ **불가** — `AU` 동기화(`engine/sync/decide.mjs::roundTripLoss`)가 로컬 키가 투영에 없으면 settings 묶음을 **매번 `unsyncable`** 로 본다(0027 머리말이 적은 BY 의 교훈) → 웹·두 PC 의 settings 가 굳는다 |
| D | 코드 상수 고정 | 사용자 판정 Q3 와 충돌 |

- **키 이름 `commission_pct`** — 기존 `*_pct` 규약(`core_pct`·`exposure_pct`)을 따르고, 거래세는 사용자 값이 아니라 코드 상수라 *fee*(수수료+세금)가 아니라 *commission*(수수료)로 좁힌다. 단위는 **%**(0.0140527 = 0.0140527%).
- 키 집합 변경이므로 **`ensureLocalSeed` 백필 · 미러 투영 · 마이그레이션 · GUI 쓰기 경로가 같은 배정표·같은 커밋**이다(CLAUDE.md 함정 "로컬 SSOT 키 집합" 규약 · BY R1-4 와 같다).

### 2.2 마이그레이션 `0030`

- 번호: **커밋 시점 `supabase/migrations/` 최대 + 1**(현재 최대 0029 → 0030 예상). ⛔ 예약 때문에 건너뛰지 않는다 — 다른 스펙이 먼저 커밋하면 그 다음 번호(`G-BB1 ⓘ`).
- 본문: `alter table public.settings add column if not exists commission_pct double precision not null default 0.0140527;` + `insert into public.schema_version (version) values (30) on conflict do nothing;` + `notify pgrst, 'reload schema';` (0027 형식 · 멱등).
- **타입 `double precision`(⛔ `numeric` 금지):** PostgREST 는 `numeric` 을 문자열로 돌려줄 수 있고(웹 `pnlCalendar.ts` 가 `daily_risk` numeric 을 `unknown` 으로 받는 이유), 그러면 `sync-state` pull 이 로컬에 **문자열**을 심어 손상값이 된다. float8 은 JSON 숫자로 온다(⚠️ 실물 확인 대상 — §10-6).
- **`not null default` 가 `Z-8` 의 "배열 default 금지" 와 충돌하지 않는 이유:** 0017 이 배열 3컬럼의 default 를 거부한 근거는 `upsert`(= `INSERT … ON CONFLICT`)에서 BEFORE INSERT **FK 트리거**가 생략 컬럼의 `NULL` 에 22004 를 던지는 경로였다. ⓐ 이 컬럼은 배열도 FK 대상도 아닌 **스칼라**이고 트리거가 없다 ⓑ settings push 는 **PATCH**(`pushSettings` · `Z-8`)라 INSERT 경로 자체가 없다 — 0027 이 같은 논거로 `int not null default 10` 을 이미 썼다. ⛔ 이 근거를 "배열에도 default 를 줘도 된다" 로 일반화하지 마라(0017·0018 유지).
- **default 를 주는 이유:** 기존 행이 시딩 기본값과 **같은 값**으로 채워져, 배포 후 첫 `sync-state` 에서 로컬(시딩된 기본값)과 원격의 settings 해시가 같아진다 → 거짓 충돌 없음. default 가 없거나 다르면 base 대비 양쪽이 바뀐 것으로 보여 충돌이 날 수 있다.
- **CHECK 제약 두지 않는다** — 범위 정책은 GUI 저장 검증(§2.4)과 표시층 판독(§4 규칙 2)이 소유하고 DB 는 판정 원천이 아니다(`AC`·0027 과 같은 결). CHECK 를 두면 손편집 값이 밀린 설치에서 투영이 컬럼을 생략 → settings `unsyncable` 로 번진다.

### 2.3 미러 투영 · 시딩 (② · `trading-engineer`)

- `engine/mirror/map.mjs`: `COMMISSION_SCHEMA_VERSION = 30` 상수 + `settingsRow` 에 `core_max_positions` 와 같은 **컬럼 단위 가드** —
  - `schemaVersion < 30` → 키 생략(옛 스키마에 실으면 PGRST204 → settings 는 drain 맨 앞이라 전체 정지).
  - `typeof v === 'number' && Number.isFinite(v)` → **그대로 싣는다**(범위 밖 유한값도 싣는다 · ⛔ clamp·기본값 대체 금지 · 왕복 무손실).
  - 그 밖(부재·문자열·NaN) → 생략 + `log?.('settings.commission_pct 컬럼 생략 — … (표시 축 · 매매 무관 · GUI 전략 탭에서 고치면 해소)')`.
- `scripts/seed-strategies.mjs`: `SETTINGS_BASE` 에 `commission_pct: COMMISSION_PCT_DEFAULT` 추가 — 기존 `fillMissing` 이 **부재일 때만** 물질화한다.
  - **부재(`undefined`)** → 기본값 0.0140527 물질화(로그 "채운 누락 키").
  - **존재하지만 손상**(문자열·음수·1 초과·NaN) → **고치지 않는다** — 파일 무접촉 · 표시층이 `null`(순손익 미산출 · "수수료율 확인 필요") · 미러는 위 가드대로.
  - 채울 것이 없으면 다시 쓰지 않는다(`G-N31` 유지).
- 기본값 상수 소유: `COMMISSION_PCT_DEFAULT` 는 **`scripts/seed-strategies.mjs` 1곳**(또는 `engine/state.mjs` 의 기존 기본값 상수 옆 — 담당자가 기존 배치를 따른다). GUI 번들은 엔진을 import 하지 않으므로 `gui/main/strategyFile.ts` 에 사본 1개 + 0030 default 리터럴 = **3곳 동치를 게이트가 잰다**(`G-CK6` · `G-BY1`·`G-BY10` 과 같은 방식). 출처 주석은 엔진 상수 옆에: *"한국투자증권 뱅키스 온라인 국내주식 표준 요율 — 이벤트 안내 https://securities.koreainvestment.com/main/customer/notice/Event.jsp?gubun=i&cmd=TF04gb010002&num=2432 · 정리글 https://lifenewsn24.com/ · ⚠️ 공식 수수료 안내는 '유관기관 제비용 별도 징수' — 이 값에 유관기관 제비용이 포함되는지 미확정"*.
- `engine/state.mjs::loadSettings` 는 **건드리지 않는다**(엔진 소비자 0 — 승계 로직 불필요).
- 동기화(`sync-state`) 코드 변경 0 — 투영에 키가 들어가면 기존 R2-3 규칙(원격 컬럼만 교체 · 로컬 전용 키 보존)이 그대로 왕복시킨다.

### 2.4 GUI 입력 (③ · `dashboard-designer`)

- **위치: GUI 전략 탭(`StrategiesView`)의 새 카드 "거래 비용 (표시 전용)"** — 이미 `settings.json` 을 편집하는 유일한 탭(자금 배분 다이얼 `writeCapital`)이다. ⛔ 운용 원칙 탭(`OperatingRulesCard`)은 웹·GUI 공용 **읽기 전용** 카드라 편집기를 넣지 않는다. 새 탭을 만들지 않는다.
- 입력: 텍스트 1칸(`%` 단위) + 저장 버튼 + 안내 2줄:
  > `기본값 0.0140527% = 한국투자증권 뱅키스 온라인 표준 요율입니다. 본인 계좌의 요율로 바꾸세요.`
  > `손익 달력·전략 성과의 순(추정) 표시에만 쓰이며 매매·손절·손실 한도에는 영향이 없습니다.`
- 검증 소유자: `gui/main/strategyFile.ts::validateCommission(raw: string)` — 렌더러는 IPC 로 불러 빨강을 정한다(⛔ 렌더러 사본 · `validateCapital` 규약). 순서대로 첫 실패 하나:
  1. `^\d+(\.\d{1,7})?$` 불일치(빈 값·부호·지수·공백·8자리 이상 소수) → `SHAPE` "0~1 사이 숫자, 소수 7자리까지"
  2. `Number(raw)` 가 `0 ≤ x ≤ 1` 밖 → `RANGE` "0% 이상 1% 이하"
  3. 통과 → `{ ok: true, value: Number(raw) }`
  ⛔ clamp·반올림·자릿수 절사 금지 — 거부만 한다.
- 쓰기: `writeCommission(dataRoot, value)` — `writeCapital` 과 같은 **병합 쓰기**(다른 키 보존) · **파일 부재·판독 실패면 throw**(손상 파일을 1키짜리로 덮지 않는다) · `writeJsonAtomic`. IPC 이름은 기존 `strategies:*` 계열을 따른다.
- 표시: 현재 파일 값을 보여 준다 · 파일 값이 손상이면 원문을 그대로 보이고 "확인 필요" 표시(⛔ 기본값으로 바꿔 보이지 않는다).
- 데몬 가동 중 저장 허용(엔진 소비자 0) · 웹 반영은 다음 미러 settings push(데몬 기동·`sync-state` 08:00/장후) 이후다 — 카드에 한 줄로 알린다: `웹 화면에는 다음 동기화 뒤에 반영됩니다.`

### 2.5 화면별 수수료율 원천 (④·⑤)

| 화면 | 원천 | 값이 없을 때 |
|------|------|--------------|
| **GUI** 달력·전략 성과 | **로컬 `state/settings.json`**(`gui/main/pnlCalendar.ts`·`fills.ts` 가 `readSettings` 로 읽어 스냅샷에 `commissionPct` 를 싣는다) — 사용자가 방금 바꾼 값이 바로 보인다 | 부재·손상 → `null` |
| **웹** 달력·전략 성과 (**읽기 전용**) | Supabase `settings.commission_pct`(`id=1`) — `pnlCalendarQuery.ts`·`fillsQuery.ts` 가 **별도 쿼리**로 읽는다(fills 쿼리에 섞지 않는다 — 옛 스키마의 컬럼 부재 오류가 fills 까지 실패시키지 않게) | 아래 ★ |

- **웹 ⑤ 권장 ★ `null`(순손익 미표시):** 컬럼 없는 옛 스키마(0030 미적용 → PostgREST 오류) · 행 부재 · 비숫자 · 범위 밖 → `commissionPct = null` → `순(추정) —` + 요율 줄 `수수료율 미동기화 — GUI 에서 설정 후 데몬 기동 시 반영`.
  - 기본값으로 메우지 않는 이유: 사용자가 GUI 에서 다른 값을 넣었는데 웹이 기본값으로 계산하면 **사용자가 고르지 않은 수수료율로 숫자를 사실처럼 편다**(`Z-1` 과 같은 결). 웹에는 기본값 상수 자체를 두지 않는다.
  - 설정 쿼리 실패는 **순손익만 끈다** — 총손익·건수·%·대조는 그대로(fills 실패만 전체 실패 · 기존 `CI` 규약).
- 웹 편집 UI 0건(전략·설정 편집 GUI 전용).

---

## 3. 세율 상수 (`tradeCosts.ts`)

### 3.1 파일

- `frontend/src/lib/tradeCosts.ts` · `gui/renderer/src/shared/lib/tradeCosts.ts` — **바이트 동일 사본 2벌**. 내용: `SELL_TAX_TABLE` + `readCommissionPct(v: unknown): number | null`(판독: `typeof number` · 유한 · `0 ≤ v ≤ 1` 만 통과 — 문자열·그 밖은 `null` · ⛔ `Number()` 세탁 금지) + `netPnlOf(f, commissionPct)`.
- 수수료 기본값은 이 파일에 **두지 않는다**(값의 원천은 설정 · §2.3).

### 3.2 세율 표

```
SELL_TAX_TABLE = [                       // 매도에만 부과 · 적용일 오름차순 · 구간 = [from, 다음 from)
  { from: '2026-01-01', pct: 0.20,
    source: '증권거래세법 시행령 개정 — KOSPI 거래세 0.05% + 농어촌특별세 0.15% · KOSDAQ 거래세 0.20% · 2026-01-01 양도분부터. 출처: 언론 보도(세정일보 2025-12 등) — ⚠️ 국가법령정보센터 원문 확인 필요' },
]
```

- 보도 기준이며 **시행령 원문 미확인 — 구현 전 `trading-engineer` 가 원문을 확인해 `source` 에 조문을 적는다. 확인 전에는 구현하지 않는다.**
- 2026-01-01 이전 구간은 넣지 않는다(최초 체결 2026-07 이후 · YAGNI) → 그 이전 `filled_at` 은 `null`.
- 시장별 합계가 갈리는 개정이 오면 `fills` 에 시장 필드가 필요하다 — 그때 별도 스펙.

## 4. 규칙 (결정론)

1. **입력:** 매도 체결 행 `f`(기존 `isValidSell` 통과). 매수 수수료는 그 수량이 팔릴 때 매도 행에 귀속한다.
2. `C = readCommissionPct(설정값)`. `netPnlOf(f, C)` 는 아래가 **모두** 참일 때만 수치, 아니면 `null`: `C !== null` · `hasUsablePnl(f)` · `Number(f.price)` 유한 & > 0 · `Number(f.avg_buy_price)` 유한 & > 0 · `kstDate(f.filled_at)` 의 `SELL_TAX_TABLE` 구간 존재. ⛔ `|| 0`·`?? 0` 금지.
3. **산식:** `buyAmt = avg_buy_price × qty` · `sellAmt = price × qty` · `cost = (buyAmt + sellAmt) × C/100 + sellAmt × T/100` · `net = pnl − cost`. 원 미만 반올림·절사 없음(표시는 기존 포맷).
4. 날짜는 `kstDate(filled_at)`. ⛔ `filled_at.slice` 금지.
5. 산식은 `tradeCosts.ts::netPnlOf` 한 곳 — 컴포넌트·다른 lib 에 요율·산식 사본 금지.
6. **달력 일 합계:** `DayBucket.netSum` = 그날 `hasUsablePnl` 행 전부의 `netPnlOf` 합 · **하나라도 `null` 이면 `null`** · `pnlSum=null` 이면 `null`.
7. **달력 월 합계:** `MonthSummary.netSum` = 칸들의 `netSum` 합 · 하나라도 `null`(단 `pnlSum` 도 `null` 인 칸은 건너뜀)이면 `null`.
8. **전략 성과:** `totalNetKrw`(하나라도 `null` 이면 `null`) · `totalNetPct = totalNetKrw / Σ(avg_buy_price × qty) × 100`(기존 `totalPnlPct` 분모 · 분모 ≤ 0 이면 `null`). 나머지 지표는 총손익 그대로.
9. **표시(Q4):** 총손익 옆 `순(추정) ±N원` — 달력은 **월 합계 줄 + 일 상세 패널**(칸 안 X), 전략 성과는 **합계 줄**. 순손익 텍스트는 **중립 색**. `null` 이면 `순(추정) —`.
10. **각주:** 4개 파일(웹·GUI × 달력·전략 성과)을 아래 문장으로 **바이트 동일 교체**:
    > `손익은 (체결가 − 매수 평단) × 수량입니다. 순(추정)은 여기서 수수료와 거래세·농특세를 요율로 추정해 뺀 값이며 실제 정산액과 다를 수 있습니다.`

    그 아래 한 줄은 **값에서 렌더**(문장에 숫자를 박지 않는다): `수수료 매수·매도 각 {C}% (설정값) · 거래세·농특세 매도 {T}% ({from}~)` · `C=null` 이면 §2.5 의 미동기화/확인 필요 문구.
    P1 이 *모의 무차감* 이면 각주 끝에 바이트 동일로 덧붙인다: ` 모의투자 계좌는 실제로 비용이 차감되지 않습니다 — 실계좌 기준 추정입니다.` (P1 결과 기록 후 확정 · 옛 "모의 포함" 문구는 어느 경우든 삭제)

## 5. 불변식

- `fills.pnl`·`realizedPnl`·`daily_risk.realized_pnl` 값·산식 무변경 · 엔진에 `commission_pct` **소비자 0**(시딩·투영은 운반만).
- 색·승패·손익비·MDD·대조 판정 입력은 총손익뿐.
- 수수료율의 쓰기 주체는 GUI(`writeCommission`)와 시딩(부재 물질화) 둘뿐 · 손상값은 누구도 고치지 않는다(표시 `null`).
- 수수료 기본값 3곳(엔진 상수·GUI 사본·0030 default) 동치 · 세율 표 원천 `tradeCosts.ts` 1벌(두 트리 바이트 동일) · 항목마다 `source`·적용일.
- 웹은 수수료율을 기본값으로 메우지 않는다 · 웹 편집 0.
- 없는 값은 `null` 전파 · 부분 합 금지.
- GUI ⊇ 웹.

## 6. 사용자 판정 (2026-10-18 · ⛔ 재추론 금지)

| # | 질문 | 판정 |
|---|------|------|
| Q1 | 범위 | ★ 손익 달력 + 전략 성과 합계 줄(웹+GUI) · 텔레그램·보드 상세·나머지 지표 제외 |
| Q2 | 원천 | ★ (a) 표시층 계산 · K3 대조값은 원하면 별도 후보 |
| Q3 | 수수료율 | **변경 — 사용자가 GUI 에서 입력.** 기본값 0.0140527%(뱅키스 온라인 표준 · 유관기관 제비용 포함 여부 미확정) · 화면 안내 "본인 계좌 요율로 바꾸세요" |
| Q4 | 표시 형식 | ★ 총손익 유지 + `순(추정)` 병기 |
| Q5 | 과거 행 | ★ 전 행 같은 산식 · 2026-01-01 이전 `null` |
| Q6 | 모의 비용 0 일 때 | ★ 그대로 표시 + 각주에 모의 무차감 문구 · "모의 포함" 삭제 |
| (기획 권장) | 웹 값 부재 | ★ `null`(기본값으로 메우지 않음 · §2.5) — 이견 있으면 사용자에게 되돌린다 |

## 7. 게이트 계획 (`scripts/test-gate.mjs` · 판정은 **exit code** 로만)

| ID | 무엇을 잰다 | 종류 |
|----|-------------|------|
| G-CK1 | `netPnlOf` 값 — 고정 픽스처(매도 10주 @10,000 · 평단 9,500 · 2026-10-15 · C=0.0140527)의 정확한 값 · `C=null`/`pnl=null`/`price=null`/`avg_buy_price=null`/2025-12-31 KST 각각 `null` · KST 경계(2025-12-31T15:00:00Z → 수치) · `readCommissionPct`: `'0.014'`(문자열)·`-0.1`·`1.1`·`NaN` → `null`, `0`·`1`·`0.0140527` → 그대로 | 값 |
| G-CK2 | `tradeCosts.ts` 두 사본 sha256 동일 · 세율 표 `from` 형식·오름차순 · `source` 비지 않음 · 파일에 수수료 기본값 리터럴 0건 | 값+소스 |
| G-CK3 | 판정 입력은 총손익 — 총 +100·순 −50 픽스처: `toneOf` 'up' · 승률 승 1건 · `mismatch(realized_pnl=100)` false | 값 |
| G-CK4 | 부분 합 금지 — 하루 2행 중 1행 `avg_buy_price=null` → `netSum=null`·`pnlSum` 유지 · 월 전파 | 값 |
| G-CK5 | 엔진 소비자 0 — `engine/`(단 `engine/mirror/map.mjs` 제외)·`scripts/settle-day.mjs`·`rollover-lines.mjs`·`build-plan.mjs`·`apply-plan.mjs` 에 `commission_pct`·`netPnlOf`·`tradeCosts` 0건 · `tradeRows` `fills` 키 집합 스냅샷 동일 · `REASON_KO` 키 집합 스냅샷 동일 | 소스+값 |
| G-CK6 | 기본값 3곳 동치 — 엔진 상수 = `gui/main/strategyFile.ts` 사본 = 0030 `default` 리터럴 · 웹 트리(`frontend/src`)에 그 리터럴 0건 | 소스 |
| G-CK7 | 투영 — `settingsRow(…, 29)` 키 없음 · `(…, 30)` + 0.0140527 → 동일 값 · + `5`(범위 밖 유한) → 그대로(clamp 없음) · + `'0.014'` → 생략 + 로그 1건 · 시딩 기본 settings 에 `roundTripLoss(lSet, settingsRow(lSet, 30))` = `[]` | 값 |
| G-CK8 | 시딩 — 부재 → 0.0140527 물질화 · `'abc'`·`-1`·`0.02` 존재 → 무접촉 · 채울 것 없으면 재기록 0(`G-N31` 초록 유지) · `G-Z4` 3분기 초록 유지 | 값 |
| G-CK9 | GUI 검증·쓰기 — `validateCommission`: `'0'`·`'1'`·`'0.0140527'` 통과 · `''`·`'-0.1'`·`'1.0000001'`·`'0.01405271'`(8자리)·`'1e-3'`·`' 0.01'`·`'abc'` 거부(코드 SHAPE/RANGE) · `writeCommission` 병합(다른 키 보존) · 파일 부재 시 throw | 값 |
| G-CK10 | 웹 실패 비접기 — 스텁 클라이언트로 settings 쿼리 오류(42703 컬럼 부재) → `fills` 정상·`commissionPct=null` · fills 쿼리 select 문자열에 `commission_pct` 0건(별도 쿼리) | 값+소스 |
| G-CK11 | 마이그레이션 — 파일 번호 = 직전 최대+1 · `double precision not null default` · `numeric` 0건 · `constraint`/`check` 0건 · `schema_version` 30 · `notify pgrst` | 소스 |
| G-CI6 (수정) | 각주 새 문장 4파일 바이트 동일 · 옛 문장(`수수료·거래세를 빼지 않은 값입니다`)·`모의 포함` 0건 | 소스 |

- **역주입(필수 · exit code 확인 · 결과 표를 리뷰 보고에):** ① `toneOf` 입력을 `netSum` 으로 → CK3 ② `netPnlOf` 에 `?? 0` → CK1 ③ 부분 합 → CK4 ④ GUI 사본 1바이트 → CK2 ⑤ `source: ''` → CK2 ⑥ `templates.mjs` 에 `commission_pct` 참조 → CK5 ⑦ 각주 한 파일 옛 문장 → CI6 ⑧ GUI 기본값 사본을 0.015 로 → CK6 ⑨ 투영에서 범위 밖 값을 clamp → CK7 ⑩ 시딩이 손상값을 기본값으로 교체 → CK8 ⑪ `validateCommission` 이 8자리를 반올림 통과 → CK9 ⑫ 웹이 설정 실패 시 기본값 사용 → CK10 ⑬ 0030 에 `check (commission_pct >= 0)` 추가 → CK11.
- `scripts/test-supabase-mirror.mjs`: settings PATCH 스텁에 `commission_pct` 컬럼(스키마 30) 반영 · 29 스키마에서 키 미전송 확인.
- 함수 경계 구분자는 진짜 줄바꿈 · async 면 `await check(...)`.

## 8. 토큰·비용 영향

- LLM **+0회/일** · KIS **+0회/일**(P1 2회는 1회성 수동). Supabase 컬럼 1개 · 웹 쿼리 +1(기존 폴링 주기 안 · 300초 이상) — 무료 티어 영향 무시 가능, 인프라 추가 없음.

## 9. 배정

| 작업 | 담당 에이전트 |
|------|---------------|
| P1 실측 probe(스크래치 · 미커밋) + 세율 시행령 원문 확인 → §1.4·§3.2 기록 | trading-engineer (실행은 사용자 PC · §1.4 시각) |
| `0030` 마이그레이션 · `map.mjs` `COMMISSION_SCHEMA_VERSION`·`settingsRow` 가드 · `seed-strategies.mjs` `SETTINGS_BASE`·기본값 상수(출처 주석) · `test-supabase-mirror` · `G-CK5~8`·`G-CK11` | trading-engineer |
| `gui/main/strategyFile.ts` `validateCommission`·`writeCommission`·기본값 사본 · IPC · 전략 탭 "거래 비용" 카드 · `gui/main/pnlCalendar.ts`·`fills.ts` 로컬 수수료율 판독 | dashboard-designer |
| `tradeCosts.ts` 2벌 · `pnlCalendar.ts`·`trackRecord.ts` 2벌 · 웹 `pnlCalendarQuery.ts`·`fillsQuery.ts` 별도 settings 쿼리 · 달력·전략 성과 컴포넌트 웹+GUI · 각주 · `G-CK1~4`·`G-CK9~10`·`G-CI6` · `test-pnl-calendar` 픽스처 | dashboard-designer |
| 역주입 13건 | 각 게이트 작성자 |
| 구현 리뷰(§0 경계 · `AB` · 부분 합 · 사본 드리프트 · Z-8 PATCH 전제 · 시딩 3분기) | code-reviewer |
| `CLAUDE.md` `AB` 문구(*"매매 판정 축에는 비용 모델이 없다 — 표시 전용 추정은 `tradeCosts.ts`·`settings.commission_pct`(`CK`) · 판정·라벨에 쓰지 마라"*) · 백로그 CK 상태 · `ARCHITECTURE.md`/`SystemDesign.md` settings 스키마 표에 키 1줄 | dashboard-designer(같은 커밋) |
| 커밋·배포(사용자 요청 시) — **개발 리포·설치본 같은 날 배포**(옛 빌드 `sync-state` 는 새 키를 투영하지 못해 settings 를 `unsyncable` 로 본다) | git-release-manager |

착수 순서: **P1 실측 + 세율 원문 확인 → 엔진(마이그레이션·투영·시딩) → GUI·웹 표시.** 엔진·표시는 같은 커밋.

## 10. 검증 방법

1. `node scripts/test-gate.mjs` exit 0 · `node scripts/test-pnl-calendar.mjs` exit 0 · `node scripts/test-supabase-mirror.mjs` exit 0.
2. `npx tsc --noEmit`(`frontend`·`gui`) · `npm --prefix gui run build:renderer` · `npm --prefix gui run build:main`.
3. 역주입 13건 각각 exit ≠ 0 → 원복.
4. 시딩: 빈 데이터 루트(진짜로 빈 · `mkdir -p state` 금지)와 기존 `settings.json`(키 부재) 두 경우에 `node scripts/seed-strategies.mjs`(데몬 정지 상태) → 키 물질화 1회 · 재실행 시 재기록 0.
5. GUI: 전략 탭에서 `0.015` 저장 → 달력·전략 성과의 요율 줄·순(추정) 즉시 변경 · `0.01405271` 거부 · 색·승률·대조 배지 배포 전과 동일 · 손으로 계산한 1건 순손익과 일치.
6. 실물(배포일): 데몬 기동 → `schema_version` 30 · 웹에 같은 요율 표시 · 그날 장후 `sync-state` 의 settings 항목이 **충돌 아님**(noop/push) · Supabase 응답의 `commission_pct` 가 JSON 숫자인지 확인.
   - ✅ 2026-10-19 mini_pc: 스키마 v30 · 웹 같은 요율 · `commission_pct` JSON 숫자 0.0140527 · ✅ **2026-10-26 mini_pc 장후 `sync-state`: `■ settings (id=1)  같음 · 결정 agree` · strategies 10종 `같음` · `{settings + strategies} 상태 ok` · `conflicts: []`** (결과 문구는 noop 이 아니라 `agree` — 충돌 아님).
7. 엔진 무변경 확인: `git diff --stat` 의 `engine/` 변경은 `engine/mirror/map.mjs` 뿐 · `executor`·`daemon`·`risk`·`notify` 0건.

---
면책: 순손익(추정)은 사용자 입력 수수료율과 법정 세율 상수로 계산한 참고값이며 증권사 정산액·세금 신고액과 다를 수 있다. 모의투자 성과는 실거래 성과를 보장하지 않으며, 이 문서는 투자 자문이 아니다.
