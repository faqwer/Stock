# 스펙: DX(실적 반응 × 52주 고가 근접) 통합 계좌 확인 — 가상 스윙 흐름 일반화 (후보 `DY`)

> 상태: **실행 완료 2026-11-16 — F+Q1·F+Q2 둘 다 `표본 부족`(덮지 않아도 미재현 · 결과 절)** · 사전 고정(열린 질문 4건 기본안 · 스펙 `da761ec` · 구현 `833a402` 리뷰 차단 0 · 권고 6 미반영) · 분석 도구 전용 · **운영 매매 경로 수정 0** · KIS·KRX·DART·LLM 호출 0
> 근거: 사용자 지시 2026-11-16 *"진행해봐"* = [DX 스펙](WORK-2026-11-15-pead-52w-swing-spec.md) §10 다음 단계 ⓐ · [DW 스펙](WORK-2026-11-14-swing-reversion-combo-spec.md)(커밋 `2385e31` · 같은 일을 S2a 로 이미 했다) · [매핑 정리](../WORK-2026-11-13-mapping-prune-account-backtest.md) §4 F · §6 · §11
> 면책: 분석 도구이며 투자 자문이 아니다. 과거 재현은 미래 성과를 보장하지 않는다. 모의 결과는 실거래를 보장하지 않는다.

## 목적
F 매핑 위에 DX Q1 또는 Q2 를 **세 번째 단기 흐름**으로 얹었을 때, 계좌 총수익·MDD 가 세 구간 모두 나아지는지 잰다.

## 재사용 판단 — DW 흐름을 "종류" 로 일반화한다 (새 흐름 사본 0)
- DW 의 세 번째 흐름은 S2a 전용 이름(`ops.s2a`·`_s2a`·`enterS2a`·`aboveSma5`)이지만, 실제로 다른 곳은 **신호 원천·계획 손절폭·장후 판정** 세 군데뿐이다. 그래서 흐름을 `ops.swing = { tag, vkey, rankKey, signals, plan, eod }` 하나로 일반화하고, `--virtual-swing s2a|dx-q1|dx-q2` 처럼 종류만 늘린다. 흐름을 하나 더 복사하면 DW 의 불변식 3·5·fail(4)·fail(9) 사본이 생긴다.
- DX 신호는 import 로 재사용한다(사본 0): `dn6-leader-pead.mjs` 의 `loadEvents`·`peadSignals`·`near52Filter`·`PEAD`·`NEAR52`·`DX_VARIANTS`. 최상위 부작용을 확인했다. `await import('./dn-h5.mjs')`·`dn5-swing`·`dn6-dart-probe` 는 전부 `main` 가드가 있다. 파일 쓰기와 호출은 0이다.
- 대가: DW 코드를 건드린다 → **DW parity(검증 2)를 차단 조건**으로 둔다.

## 변경 대상 (전부 `scripts/` · 그 밖 0)
| 파일 | 변경 | 규모 |
|---|---|---|
| `scripts/analysis/virtual-swing.mjs` | `applySwing(S, kind = 's2a')` 종류 표 · 빈 매핑 거부 · `s2aOps` 반환에 `tag·rankKey·eod` 추가(신호·계획 불변) · 신규 `dxOps` | +90줄 |
| `scripts/analysis/dn-account-sim.mjs` | `ops.s2a` → `ops.swing` 일반화(tryPlan·흐름·체결·장후·집계) | ±35줄 |
| `scripts/analysis/ds-account-run.mjs` | `--virtual-swing` 값 3종 · memo 키에 kind 추가 · `experiment` 키 = tag · codeHash 에 dx 일 때 `dn6-leader-pead.mjs` 를 더한다 | +20줄 |
| `scripts/test-gate.mjs` | `G-DY1` | ~80줄 |

⛔ 수정 금지: `engine/**` · 운영 스크립트(`build-plan`·`apply-plan`·`screen-candidates`·`rollover-lines`·`seed-strategies`·daemon) · `dn6-leader-pead.mjs`·`dn5-swing.mjs`(import 만) · `state/**`·`supabase/**`·`gui/**`. 상태 스키마(§4) 변경 0이므로 마이그레이션은 필요 없다.

## 규칙

### A. 종류 표 `applySwing(S, kind)` (`checkPatch → applyPatch → applySwing`)
| kind | VKEY | rankKey · 범위 | maxHoldingDays | 손절 k×ATR | 장후 `eod` |
|---|---|---|---|---|---|
| `s2a` | `virtual-swing-s2a`(현행) | `s2aRank` 1..100 | 10 | 2.5 | 종가 > SMA5 → `S2A_ABOVE_SMA5`(현행) |
| `dx-q1` | `virtual-swing-dx-q1` | `dxRank` 1..200 | `DX_VARIANTS.Q1.maxHold`(40) | `Q1.stopK`(2) | 손절 고정 · 청산 신호 없음 |
| `dx-q2` | `virtual-swing-dx-q2` | `dxRank` 1..200 | `DX_VARIANTS.Q2.maxHold`(60) | `Q2.stopK`(2) | 샹들리에 3×ATR 상향(규칙 C-4) |

1. DX 수치는 `DX_VARIANTS` 에서 읽는다(⛔ 40·60·2 리터럴 사본 금지). 샹들리에 배수 3 만 상수로 두고 출처 주석 `dn5-swing.mjs:250` 을 단다(원천이 export 하지 않는다).
2. 다음이면 throw 하고 `BAD_SWING` exit 2 로 끝낸다. 판정은 DW 규칙 7 + 아래 두 줄이다.
   - kind 가 표 밖이다.
   - `strategyRules` 에 `virtual-swing-` 로 시작하는 키가 이미 있다(한 프로세스 한 종류).
   - **`uptrend_/sideways_/correction_strategy_keys` 중 `[]` 가 하나라도 있다**(DW 리뷰 권고 — 사용자가 멈춘 국면을 가상 키가 되살리지 않는다 · F 는 셋 다 비어 있지 않으므로 S2a 결과 불변).
3. 행·매핑·규칙 등록은 DW 규칙 9~11 그대로이고, 종류 표 값만 바꾼다. 행은 L1 행 사본에 `max_positions: 3 · position_size_pct: 10` 을 얹는다. 규칙은 `requiredIndicators: [rankKey]` · `entryCutoffHhmm: null` · `lossReentryBlock: false` 다. 일일 한도가 바뀌면 `BAD_SWING` 이다(DW 규칙 B 의 러너 검사를 그대로 쓴다).

### B. DX 신호 `dxOps({ extDays, tradingDays, idxBy, from, to, kind })`
4. **DART**: `loadEvents(from 이 속한 달의 직전 달 1일, to)` 로 읽는다(DX `run` 과 같은 범위 규칙). throw(결측 달)는 그대로 전파해서 exit ≠ 0 으로 끝낸다. `partial` 에 있는 달은 `fetchedOn(YYYYMMDD) > to` 일 때만 허용하고, 아니면 throw 한다(⛔ 건너뛰고 진행 금지). 현재 원천 202611 은 `fetchedOn` 20261109 > P3 끝 20261102 이므로 통과한다.
5. **DX 입력 `d` 조립**(peadSignals·near52Filter 가 읽는 모양):
   - `tradingDays` = 러너 거래일이다.
   - `byDay` = `extDays` 날짜 맵이다.
   - `idx[m][i] = { date, close: idxBy[m].get(tradingDays[i]) }` 로 둔다. 종가 하나라도 유한수가 아니면 throw 한다(정렬 어긋남 방지).
   - `series` = `adjustedSeries(종목군 티커만 거른 extDays).series` 의 항목 사본이다.
   - 종목군 = 평가 구간 E 의 신호일 J 에 `topByMcap(J, ['KOSPI','KOSDAQ'], 200)` 에 한 번이라도 든 티커다(DW 규칙 3 과 같은 결).
   - 사본 항목의 `market` 은 **그 티커가 extDays 에 처음 나온 시장**이다. loadExt 와 같고, 마지막 시장을 쓰면 이전 상장이 미래 정보로 샌다.
6. 신호 = `near52Filter(d, peadSignals(d, events).signals).signals` 다. 진입일 E 의 행 = J(E 직전 거래일) 키의 티커들이다.
   - 순서는 `topByMcap(J, …, 200)` 순이다(DX `simulate` 후보 순서와 같다).
   - 행 = `{ ticker, name, market, indicators: { dxRank: 1..200, atr20Raw } }` 다.
   - `atr20Raw = atr(J 까지 21봉, 20) × rawClose_J / close_J` 다. 21봉 미만이거나 유한 양수가 아니면 뺀다.
7. 판정에 쓰는 봉은 J 종가까지이고, 체결은 E 시가다(미래 정보 0). 평가 구간 밖의 E 는 무시한다.
8. 통계 `stats = { events, signalsInRange, nearInRange, partialMonths }` 는 DX `near52` 통계와 같은 정의로 세고, J ∈ 구간인 것만 센다.

### C. 시뮬레이터 (`mode.ops.swing` 이 없으면 무동작)
9. 흐름 순서·슬롯·노출·`satelliteInputsOf` 제외·`allocateCandidates` 는 DW 규칙 12 그대로다(이름만 `ops.swing`).
10. 계획: ref = E 원 주가 시가 · 손절 = `floorToTick(ref − k×atr20Raw)` · 예산 = `oneShareBudget(기준자산, 10, ref)` · 익절 `[]`.
    - 다음이면 `null` 이다: 손절이 (0, ref) 밖 · 1주 불가 · E 기준가 이벤트.
    - `s2aPlan` 은 k 를 인자로 받게 일반화하고, s2a 호출값은 2.5 로 둔다.
    - rankKey 가 정수가 아닌 입력이 VKEY 에 배정되면 fail(9) 다.
11. 체결은 DW 규칙 14 그대로다(일봉 시가 · 진입 봉 보수 = 저가 / 낙관 = 종가).
12. **장후 분기** — 위치는 `STOP_BELOW_CLOSE` 뒤 · L1 뒤 · eodRule/STALE 앞이다.
    1. 손절선이 직전 `eod` 가 남긴 값과 다르면 fail(4) 다.
    2. `r = eod(p, t)` 를 부른다.
    3. `r.stop` 이 있으면: `r.stop < p.stop` 일 때 fail(4) 다(**하향 금지**). 아니면 갱신한다.
    4. `r.exit` 가 있으면 그것을 `pendingExit` 로 둔다. 없고 `holdingDays + 1 ≥ maxHoldingDays` 면 `MAX_HOLDING_DAYS` 다. 진입일 장후가 1일째이므로 DX `di − entryDi + 1` 과 같다.
    5. `holdingDays++` 하고 `continue` 한다. 매도는 익일 시가다.
13. **샹들리에(dx-q2 `eod`)** — t 까지의 수정 봉만 쓴다.
    - `hi` = max(E 수정 시가, E..t 수정 종가)다.
    - `a` = `atr(t 까지 21봉, 20)` 이다.
    - 후보선 = `floorToTick((hi − 3a) × rawClose_t / close_t)` 이다.
    - `r.stop = max(p.stop, 후보선)` 이다. `a` 가 유한수가 아니면 `{}` 를 돌려준다(손절 유지).
14. 집계 `opsSummary[tag]` 키 이름은 `s2a` 는 현행 그대로(`{ signals, heldSkipped, planned, entered }` · DW parity)다. `dx` 는 같은 4키에 `heldOther`(자기 몫을 뺀 보유)를 더한다. `heldSkipped` 정의는 **모든 몫 보유 · 자기 몫 포함**으로 주석에 적는다(DW 리뷰 권고 — 정의만 명시하고 값은 바꾸지 않는다).

### D. 계좌 규칙 (운영에 올렸을 때와 같은 쪽 · DW·L1 선례)
| 항목 | 선택 | 근거 |
|---|---|---|
| 몫 · 현금 | 단기 매매 몫 · 현금 공유 · 부족하면 건너뜀(수량 조정 0) | `positionBucket` · 운영규칙 4 |
| 정원 · 비중 | **3 × 기준자산 10%** | DX 독립 시뮬레이터는 1억 · **5 × 15%**(기준 = 전일 종가 평가액 · `dn5-swing.mjs:26-28`). 그것은 단독 계좌 값이다. L1·S2a 와 같은 크기로 두고, `AC` 20% 이내다 |
| 국면 동시보유 상한 · 단기 노출 | 포함 | 운영 `freeSlots`(`BY`) · 같은 `allocateCandidates` |
| 일일 손실 한도 | 적용(트립 → DX 도 청산 · 그 뒤 매수 0) · 값은 L1 행 승계 · 불변 검사 | 운영 전 보유 대상 · 효과 격리 |
| STALE · 손절 상향 · 익절 재계산 | **면제**(전용 분기 · 규칙 12) | 40·60일 보유가 STALE(5일 초과·<2%)에 먼저 잘린다 · L1·S2a 선례. Q2 상향은 샹들리에만 |
| 국면 | 상승·횡보·조정 · **DOWNTREND 0** | DX 도 비-하락장만 진입했다(`dn5-swing.mjs:242` `entryOk` = E 국면 ≠ DOWNTREND · 국면 미상도 0) · 운영규칙 3 |
| DE | 비적용 | 하락장 전략 전용 사용자 승인 |
| 권리 이벤트 | 단기 `JUMP`(±31%) 그대로 · E 기준가 이벤트면 진입 제외 | DW 규칙 B |

### E. 러너
15. `--virtual-swing` 값은 `s2a|dx-q1|dx-q2` 다. 그 밖의 조건(`--single` 전용 · 가상 하락장·국면 변형 배제)은 DW 규칙 19 그대로다. 1단계 후보가 VKEY 에 배정되면 die 한다(DW 규칙 20).
16. memo 키에 kind 를 넣는다. `experiment = { virtualSwing: kind, skey, [tag]: { 보수, 낙관 } }` 이고, dx 이면 `dx.stats` 를 1회 싣는다. R4-3 화이트리스트에 `dx` 를 더한다. run_id·codeHash 규칙은 DW 규칙 21 그대로이고, dx 이면 codeHash 입력에 `dn6-leader-pead.mjs` 를 더한다. 옵션을 주지 않으면 바이트 구조가 바뀌지 않는다.

### F. 변형 · 판정 (사전 고정 — 결과를 보고 추가·수정 금지)
17. F 패치(`22e5471e`) 위에서 세 변형을 돈다: **F**(기존 §6 재사용 · 검증 1 통과 시) · **F+Q1** = `--virtual-swing dx-q1` · **F+Q2** = `dx-q2`. 칸은 P1(2017-01-02~2019-12-30)·P2(2020-01-02~2023-12-28)·P3(2024-01-02~2026-11-02) × 보수/낙관 × 1,000만/1억 = 12칸이다. Q1+Q2 동시·DX 단독은 넣지 않는다.
18. **재현**(변형별) = 12칸 모두 ① 총수익 > F ② |MDD| ≤ |MDD_F| + 1.0%p 다. 1,000만 보수에서 구간별 DX 진입이 n < 30 이면 **표본 부족**으로 판정을 덮어쓴다.
19. 읽는 지표(판정 밖 · 상세 JSON 거래 목록으로 집계 · 추가 코드 0):
    - 구간별 DX 몫 기여(만 원)
    - 청산 사유 분포(손절·`MAX_HOLDING_DAYS`·`STOP_BELOW_CLOSE`·`DAILY_LOSS`·JUMP)
    - F 대비 키별 거래 수·손익 변화(L1·터틀·볼린저 — 슬롯·현금 경합)
    - 트립일
    - `heldSkipped`·`heldOther`
    - `stats`(신호 → 근접 통과 → 계획 → 진입)
    - DX 독립 시뮬레이터 대비 거래당 평균·손절 비중의 괴리(DX §10·§11 · 기간이 달라 방향만 본다)
20. 한계(결과에 그대로 적는다):
    - 세 구간 전부 표본 내다.
    - **DX 결과를 이미 봤다**(선택 편향).
    - p2020 손실 패턴(과열 정점 진입의 연쇄 손절 · DX §11)이 P2 에 들어 있다.
    - 3슬롯·국면 상한 공유로 **표본 부족 가능성이 크다**(DX 독립 n 은 47~74/구간 · 5슬롯).
    - 통과해도 운영 반영 근거가 아니라 가설이다.
    - P1·P2 는 일봉 근사다.
    - DW 리뷰 권고 중 "기준가 이벤트 부동소수 엄격 비교"는 러너 공용(F 기준선이 바뀐다)이라 다루지 않는다.

## DX 독립 시뮬레이터와의 차이 (전부 의도 · 결과 문서에 옮긴다)
1. 기간: P1~P3 이다(DX 는 p2016·p2020·p2024).
2. 계좌: 통합 계좌다 — 정수 주식 · 현금·국면 동시보유 상한·단기 몫 노출을 코어·L1·터틀·볼린저와 공유한다 · 3×10% · 1,000만/1억 두 자금.
3. 일일 손실 한도를 적용한다(트립 = 강제 청산 + 그날 매수 0).
4. 다른 몫 보유와 같은 날 앞 흐름 후보를 제외한다(특히 월간 보유 시총 상위 30).
5. 가격 축: 체결·손절·호가는 원 주가다. 신호·ATR·샹들리에 고점은 수정 봉이고 원 단위로 환산한다(DX 는 전부 수정 축). 손절은 호가 내림이다.
6. 수정 연결의 시작점이 다르다(러너 loadFrom ≠ DX loadFrom). 비율은 같지만 부동소수 경계(EAR 4%p·근접 컷 동률)에서 드물게 갈릴 수 있다.
7. ATR 21봉 미만은 진입을 제외한다(DX 는 손절 없이 진입 · `dn5-swing.mjs:225`).
8. E 시가가 없으면 버린다(DX 는 다음 날로 이월 · `:216`).
9. 낙관 진입 봉은 종가로 판정한다. 분봉이 있으면 장중 손절을 분 단위로 판정한다.
10. 운영 `STOP_BELOW_CLOSE`(종가 ≤ 손절 → 익일 시가)가 있다.
11. 비용은 러너 `COST` 0.25% 다(DX 판정은 0.35%p).
12. 권리 이벤트: JUMP 청산을 하고, E 기준가 이벤트면 진입을 제외한다.

## 불변식
- 운영 소스 diff 0이다. 가상 키는 `state/`·Supabase·`backtest-data/` 원천에 쓰이지 않는다.
- 손절 우선(§6.1)이다. Q1 손절은 고정이고, Q2 손절은 **상향만**(운영규칙 2)이다.
- 현금 초과 매수 0 · 트립 뒤 매수 0 · 하락장 DX 진입 0 · 단기 진입 ≤ 빈 슬롯 · 정원(`CL`) · 한 티커 한 몫.
- CLAUDE.md 접점: `G-D13`(규칙 등록) · `BY` · `AC` · `CN`(하락장 목록 무접촉) · `DN-8 D7`(끝 흐름).

## 토큰 영향
LLM +0회/일 · KIS·KRX·DART 0(로컬 `dart/I002/` 판독만) · 운영 런타임 영향 0이다. 실행은 company_pc 18회(parity 6 + DW parity 6 + 변형 12) × 약 2.5분이다.

## 배정
| 작업 | 담당 |
|---|---|
| 4파일 구현 + 클라우드 검증(검증 3·4) | trading-engineer |
| 리뷰(운영 diff 0 · DW 일반화 무회귀 · 미래 정보 · 샹들리에 하향 0 · DART 결측 거부) | code-reviewer |
| 커밋 | git-release-manager(사용자 요청 시) |
| company_pc 실행 → 이 문서 §결과에 집계 수치만 | 사용자 실행 · 엔지니어 정리 |

## 검증
1. **F parity (company_pc · 차단)**: 옵션 없이 `--single` 6회를 돈다. 기존 F 상세 6개와 `runs.보수`·`runs.낙관` 이 JSON 문자열로 같아야 한다(run_id·generatedAt·codeHash·drift·runtime 은 비교에서 뺀다).
2. **DW parity (company_pc · 차단)**: `--virtual-swing s2a` 6회를 돈다. 기존 F+S 상세 6개와 `runs.*`·`experiment.s2a` 가 같아야 한다(같은 제외 목록). 1·2 중 하나라도 다르면 F+Q 실행 금지다.
3. **클라우드**: `node --check` 4파일 · `test-gate` 기준선(실패 = O-3 1건뿐) · `G-DU1~13`·`G-DV1`·`G-DW1` **무수정** 초록이다. 빈 매핑 거부로 G-DW1 픽스처가 깨지면 단언을 완화하지 말고 리뷰에 보고한다.
4. **`G-DY1`**:
   - ⓐ `virtual-swing.mjs` 를 import 하는 파일은 `scripts/analysis/`·`test-gate.mjs` 안에만 있다.
   - ⓑ import 직후 `strategyRules` 는 불변이다. `applySwing(S,'dx-q1')` 뒤에는 +1 이다. 다음은 전부 throw 다: 이어서 `'dx-q2'`·`'s2a'` 호출 · 미지 kind · 매핑 중 `[]` 1개.
   - ⓒ `matchesCandidate` 는 1단계형 지표·`{s2aRank:1}`·`{dxRank:201}` 에 false, `{dxRank:1}` 에 true 다.
   - ⓓ `dxOps` 합성 픽스처(DART 임시 디렉터리 · 티커 ≥ 201 · 260일)로 확인한다:
     - EAR·거래량·근접 상위 30% 를 모두 충족한 종목만 신호다.
     - 시총 201위는 제외된다.
     - J+1 이후 봉을 바꿔도 신호·`atr20Raw` 가 불변이다.
     - 분할 뒤 `atr20Raw = atr_adj × rawClose/close` 다.
     - 시장 이전 종목의 `market` 은 첫 시장이다.
     - 결측 달은 throw 다.
     - `fetchedOn ≤ to` 인 반쪽 달은 throw 다.
   - ⓔ dx-q2 `eod`: 하락 픽스처에서 `r.stop ≥ p.stop` 이고, t+1 봉을 변조해도 결과가 불변이다. dx-q1 `eod` 는 `stop` 키가 없다.
   - ⓕ `summaryOf` 기본 인자 결과에 `experiment` 가 없다. `--virtual-swing` 판독은 `duMain` 안에만 있다.
   - ⓖ **역주입 + 무변조 대조군**: `virtual-swing.mjs` 사본의 상대 경로를 `from '…'`·`new URL(상대, import.meta.url)` **둘 다** 절대 `file://` 로 바꿔 임시 디렉터리에 둔다(dn6 import 포함 · DV 리뷰 사례). **무변조 사본 ⓑ·ⓔ 자식 실행 exit 0 을 먼저** 확인한다. 그 뒤 ① 샹들리에 `max` 제거 ② 근접 필터 우회(필터 전 신호 사용) 사본이 각각 exit ≠ 0 이어야 한다. 판정은 exit code 로만 한다.
5. **GUI 무영향**: `gui/main/backtest.ts` 인자에 새 옵션 0 · 요약 판독기가 `experiment.dx` 를 거부하지 않는다.

**company_pc 명령 초안**(별도 worktree · 원천 확인: `<backtest-data>/dart/I002/` 201612~202611 · `raw-ext` 끝 ≥ 2026-11-02):
```
FPATCH='{"settings":{"downtrend_strategy_keys":[],"uptrend_strategy_keys":["turtle-20d-breakout","leader-52w-weekly"]}}'
R="node --max-old-space-size=8192 scripts/analysis/ds-account-run.mjs --single --settings-patch $FPATCH"
# 구간 3 × 자금 2 — 각 줄을 (P1 2017-01-02 2019-12-30) (P2 2020-01-02 2023-12-28) (P3 2024-01-02 2026-11-02) × (10000000 100000000) 로 반복
$R --equity 10000000 --from 2017-01-02 --to 2019-12-30                          # 검증 1 (F parity)
$R --equity 10000000 --from 2017-01-02 --to 2019-12-30 --virtual-swing s2a      # 검증 2 (DW parity)
$R --equity 10000000 --from 2017-01-02 --to 2019-12-30 --virtual-swing dx-q1    # F+Q1
$R --equity 10000000 --from 2017-01-02 --to 2019-12-30 --virtual-swing dx-q2    # F+Q2
```

## 열린 질문 (구현 전 사용자 확인 · 기본안으로 진행 가능)
- Q1. 크기는 **3 × 10%**(기본 · L1·S2a 와 같음)로 간다. ⓑ = DX 독립과 같은 5 × 15% 다. 이 경우 국면 상한을 먼저 다 써서 F 의 다른 몫이 크게 밀린다. 실행 전에만 바꿀 수 있다.
- Q2. 표본 부족 기준 n ≥ 30 · MDD 허용 1.0%p 는 DW 와 같다. 3슬롯 공유라 표본 부족 판정이 나올 수 있고, 그래도 기준은 바꾸지 않는다(기본).
- Q3. DW 리뷰 권고 반영 범위 — 기본은 빈 매핑 거부 채택 · `heldSkipped` 정의 명시(값 불변) · 부동소수 비교는 다루지 않음(F 기준선 변경)이다. 나머지 권고는 이 스펙 밖이다.
- Q4. F+Q1+Q2 동시는 **넣지 않는다**(기본 · 한 프로세스 한 종류).

## 결과 (🖧 company_pc · 2026-11-16 · worktree `833a402` · 24회 전부 exit 0 · 호출 0)

**검증** — selftest(dn6·dn5) exit 0 · **F parity 합격** · **DW parity 합격**(s2a 6×2 `runs`·`experiment.s2a` 동일 · sha `38e52e28`) · 설정 sha Q1 `128fd0d4` · Q2 `9edd77da` · driftWarning false · 불변식 위반 0 · `experiment.dx.stats` null 0/12 · 최대 RSS 5,181MB.

**판정: F+Q1 · F+Q2 둘 다 `표본 부족`** — 1,000만 보수 DX 진입 Q1 19 · 34 · 23 / Q2 19 · 36 · 23(P1·P3 가 30 미만). 표본 부족을 덮지 않아도 **미재현**(Q1 6/12 · Q2 4/12).

| 구간 · 자금 (보수 / 낙관) | F 총수익 · MDD | F+Q1 총수익 · MDD | F+Q2 총수익 · MDD |
|---|---|---|---|
| P1 1,000만 | −0.7 / +0.2% · −11.8% | +10.7 / +12.2% · −5.9 / −5.8% | +8.0 / +9.7% · −6.3 / −4.7% |
| P1 1억 | −5.2 / −4.4% · −15.1 / −14.1% | +2.9 / +4.2% · −10.8 / −10.5% | +0.5 / +1.9% · −11.3 / −9.7% |
| P2 1,000만 | +6.0 / +7.6% · −13.9 / −12.8% | −2.0 / +4.8% · −20.0 / −14.1% | −2.2 / +4.4% · −19.7 / −13.8% |
| P2 1억 | +9.6 / +10.5% · −15.6 / −15.1% | −1.1 / +2.6% · −20.1 / −16.5% | −2.5 / +1.2% · −19.9 / −15.9% |
| P3 1,000만 | +21.6 / +24.8% · −11.9 / −11.7% | +24.5 / +24.7% · −17.7 / −15.9% | +21.0 / +17.9% · −12.5 / −12.8% |
| P3 1억 | +23.8 / +30.9% · −14.2 / −14.1% | +29.1 / +43.2% · −14.0 / −13.7% | +19.4 / +26.9% · −14.0 / −13.7% |

어긋난 칸 — Q1: P2 4칸 전부(총수익 −2.7~−10.7%p · MDD +1.3~+6.1%p) · P3 1,000만 2칸(MDD +4.2~+5.8%p). Q2: 통과는 P1 4칸뿐 · P2·P3 8칸 실패.

**DX 몫 (1,000만 보수 · n · 승률 · 거래당 평균 · 합계)**

| 구간 | Q1 | Q2 |
|---|---|---|
| P1 | 19 · 32% · +0.50% · +8만 | 19 · 42% · −0.13% · −4만 |
| P2 | 34 · 21% · **−2.78%** · −84만 | 36 · 28% · **−2.46%** · −77만 |
| P3 | 23 · 52% · **+3.63%** · +69만 | 23 · 61% · +2.45% · +37만 |

- 신호 흐름(P3 예): 공시 5,701 → 기간 안 신호 384 → 52주 근접 통과 181 → 종목군·시세 있는 신호 99~101 → **진입 21~24**. 현금 부족 스킵 0 — 진입을 줄인 것은 정원 3·국면 상한(슬롯)이다.
- 연도별(1,000만 보수 · F / Q1 / Q2): 2020 −4.7 / −8.8 / −9.3 · 2021 12.3 / 8.1 / 10.7 · 2023 −2.0 / −3.1 / −5.5 · 2026 12.4 / 10.3 / 12.5 — P2 손실은 독립 시뮬레이터 §11 의 과열 정점 패턴과 같은 해에 몰렸다.
- 다른 몫: **L1 이 가장 크게 밀렸다**(P3 1,000만 136 → 94~99건 · P1 70 → 55~57건). P1 개선의 큰 몫은 DX 수익이 아니라 그 구간에서 잃던 L1 이 덜 들어간 데서 왔다(L1 −95만 → +13 / −3만). 터틀·볼린저 하단도 소폭 줄었다.

**읽는 법**

1. **독립 시뮬레이터의 우위가 통합 계좌에서는 재현되지 않았다.** 정원 3 · 슬롯 공유로 진입이 구간당 19~36건으로 줄었고, 그 표본에서 거래당 평균이 −2.8~+3.6% 로 구간마다 크게 흔들린다.
2. P2(2020~23)에서 DX 몫이 거래당 −2.5~−2.8% 로 손실이라 계좌가 F 보다 10%p 가까이 나빠진 칸이 있다 — §11 에서 본 고유 위험이 계좌에 그대로 들어왔다.
3. P1 개선은 대부분 L1 이 밀려난 효과다 — DX 자체의 기여가 아니다.
4. ⇒ **운영 반영 근거 없음.** 크기를 키우면(5 × 15%) 표본은 늘겠지만 다른 몫을 더 밀어내고, 결과를 본 뒤 바꾸는 것이라 하지 않는다.
5. 한계: 세 구간 전부 표본 내 · DX 결과를 본 뒤의 확인 · 31% 미만 권리 이벤트 시 손절선이 원 주가로 남는다(40~60일 보유라 S2a 보다 노출이 크다) · 리뷰 권고 6건(G-DW1 ⓖ① 문구 결합 · G-DY1 ⓔ 분할 픽스처 없음 · stats memo 키 결합 · codeHash 범위 · `assert.throws` 사유 미지정 · 반쪽 달 조건 문서화) — 처리는 아래 "리뷰 권고 처리 (2026-11-16)" 절.

(결과는 집계 수치만 적는다 · 원천 행·산출 JSON 커밋 금지 — KRX 약관 §11②)

## 리뷰 권고 처리 (2026-11-16)

- **코드** — ① G-DW1 ⓖ① 문구 결합 → 성질(DW 스펙 같은 절). ② G-DY1 ⓔ 분할 종목(원 종가 ≠ 수정 종가) 샹들리에 단언 추가 + 역주입 ③(`× rawClose/close` 제거)이 잡힌다. ③ dx stats 를 메모 키로 못 찾으면 조용한 `null` 대신 멈춘다(`dxStats()` · 키는 `runOne` 과 같아 정상 실행 출력 불변). ④ codeHash 범위: dx 이면 `dn6-leader-pead.mjs` 에 더해 그 import `dn5-swing.mjs`·`dn6-dart-probe.mjs` 도 해시 입력. ⑤ `assert.throws(fn, undefined)` → 거부 사유 정규식(`가상 스윙 virtual-swing-dx-q1 가 등록돼 있다`). 결과 수치 불변 — 신호·체결·판정 코드는 바꾸지 않았다(합성 시나리오로 HEAD 사본과 결과 JSON 바이트 동일 확인). codeHash 값은 바뀐다(분석 파일 수정 · 실험 옵션의 해시 입력 확대).
- **문서(코드 변경 없음)** — 진행 중인(반쪽) DART 달은 `fetchedOn > to` 일 때만 받는다(그 밖은 throw · 규칙 4).
