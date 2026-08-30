# 스펙 ③ — 월간 트랙 (팩터 스코어링 · 고정 유니버스 · 월경계 트리거 · 아카이빙)

**상태:** 대기(리뷰 2회차) · **코드 변경 없음** — 결정론적 스펙만
**작성:** 2026-08-30 (1회차 초안) · **개정:** 2026-08-30 (리뷰 1회차 차단 5 + 권고 3 반영 · 2회차)

**개정 요약 (리뷰 1회차 대비 · 2회차 개정):**

| # | 판정 | 유형 | 반영 지점 |
|---|---|---|---|
| B-1 | 마스터 파일 실패의 warnings 화이트리스트 양방향 정합 위반 | 차단 (atomic) | §5.3 재작성 · §5.5 재작성 · 안 (b) 채택 (`coreCycleSkipped=false` 유지 + 코어 후보 0건 + `CORE_MASTER_STALE` warn) · ② `CORE_CYCLE_SKIPPED` 와 실패 축이 다름을 명시 |
| B-2 | 존재하지 않는 캔들 경로 `cache/candles/` 지어냄 | 차단 (guess) | §6.1 · §6.5 → 실 경로 `state/candles/` 로 정정 (`scripts/fetch-candles.mjs:198` 실측) |
| B-3 | `MARKET_OPEN` 을 "executor 가 신설해야 할 수도" 로 오기 | 차단 (guess) | §4.2 정정 — 이미 `risk.mjs::evaluateEntry` L341·346·355·356 · `apply-plan.mjs::VALID_ENTRY_MODES` L47 에 구현·검증됨 · 슬리피지 여유는 `apply-plan.mjs:252` 가 처리 |
| B-4 | U-3 실측 미제 표기가 이미 해소된 결과와 모순 | 차단 (guess) | §1 실측 미제 표에서 U-3 삭제 · 결정된 것 표에 **D-15** 신설 (재무 API 6건 확정 · `financial-snapshot.mjs:120~131` 실측) |
| B-5 | §7.2 "최대 40분" 근거 없는 새 숫자 도입 | 차단 (guess) | 안 (a) 채택 — §7.2 에서 "최대 40분" 삭제 · §5.4 의 12.5분 이론값으로 통일 · U-4 는 "이론값 대비 실측 편차" 로 미제 유지 |
| P-1 | 재무 수집 6번째 호출이 KIS limiter 예산 소비 | 권고 (ratelimit) | §5.4 에 명시 · 데몬 부재 시간대 강제 · 장중 강제 리밸런싱 시 경합 위험 |
| P-2 | 강제 리밸런싱 파일 소비 순서가 pid lock 이후인지 명시 안 됨 | 권고 (race) | §7.2 절차 재구성 · §7.4 절차 명시 — pid lock 획득 이후 · 파일 삭제도 pid lock 보호 안 |
| P-3 | D-8 UPTREND·SIDEWAYS=1.0 근거 부재 | 권고 (guess 약함) | §1 D-8 근거 열 · §9.1 표 근거 열 각각 한 줄 추가 (코어 취지상 축소 사유 없어 1.0 유지 · 리뷰 감수) |
**계열:** 전략 엔진 트랙 5단계 스펙 중 **③** (①=지표 계층 · ②=자금 구조 · ③=월간 트랙 · ④=다전략 구조 · ⑤=일간 전략)
**입력 문서:**
- [`WORK-2026-08-26-strategy-catalog-review.md`](WORK-2026-08-26-strategy-catalog-review.md) §2.6 (월간 트랙 우선 착수) · §6 (5단계 분해 · 실측 미제 목록) · §B-5 (백테스트 제약 · 아카이빙)
- [`TradingStrategy.md`](TradingStrategy.md) §0 (제약표) · §1 (월간 전략) · §4-2 (전략 스위칭) · §4-3 (백테스트 · 아카이빙) · §4-4 (파라미터 원칙)
- [`archive/WORK-2026-08-26-strategy-engine-02-capital-structure.md`](archive/WORK-2026-08-26-strategy-engine-02-capital-structure.md) — **승인 완료 · 2026-08-30 아카이브** · §11-D-1 (월경계 트리거 게이트) · §11-D-2 (강제 리밸런싱 경로) · §11-B-1 (`pricePerTicker` 조회 규약) · §11-B-1-fc (사이클 fail-closed) · §12 (이관 항목 4건)
- [`SystemDesign.md`](SystemDesign.md) §4.3 (거래 범위 제한) · §5.2 (전략 스키마 · 진입 당시 전략 유지)
- [`ARCHITECTURE.md`](ARCHITECTURE.md) §4.1 (국면 파라미터) · §6 (리스크)
- `CLAUDE.md` 확정 결정 (계획의 `entry.minPrice`·`maxPrice` 필수 · `DOWNTREND` 3중 게이트 · 재배치·데몬 양방향 pid 락 · `daemonPid.mjs` 유일 소유자 · 캔들 수집은 데몬 살아 있으면 스스로 skip · 새 아웃바운드 fetch 에 반드시 타임아웃 · 어떤 산술 추정을 확정치로 굳히지 마라)

**리뷰어:** `code-reviewer` (**리스크 로직 커밋 게이트 — 필수**).
**리뷰 시 특별히 봐 달라고 표시한 지점:**
- §0 (경계 결정 — 스펙 ② 인터페이스 계약이 실제로 잠기는가)
- §5 (마스터 파일 조달 — 자기검증·실패 시 fail-closed)
- §6 (팩터 스코어링 — 결정론성 · 근거 있는 정규화)
- §7 (월경계 트리거 판정 — §11-D-1 계약 준수)
- §8 (`holdingDays > 5` 룰의 코어 예외 — **⚠️ 리스크 로직**)
- §9 (월중 국면 배율 — 코어 몫 안에서만 적용 · §2.3 정합)
- §10 (아카이빙 — B-5 저장 규칙)
- §11 (test-gate 케이스 G-1~G-N)

> **면책:** 이 문서는 투자 자문이 아니다. 어떤 유니버스·팩터·파라미터도 수익을 보장하지 않으며,
> 모의투자 성과는 실거래를 보장하지 않는다.

---

## 0. 이 스펙의 자리 — **경계 결정**

② (자금 구조) 가 승인 완료됐다. ③ 이 그 위에 월간 트랙을 얹는다.
② 가 잠근 인터페이스 계약을 ③ 이 실제 로직으로 구현한다.

### 0.1 ③ 이 오늘 만드는 것

- **고정 유니버스 조달** — 종목마스터 파일 다운로드·파싱·자기검증·저장
- **팩터 스코어링** — 5축 가중합·정규화 규칙
- **월경계 트리거 판정** — 매월 첫 영업일 검출 로직
- **월초 스냅샷** — 팩터 점수·유니버스 고정 · 사용 만료 관리
- **월중 국면 배율** — 코어 몫에만 적용 (② §2.3 정합)
- **`holdingDays > 5` 룰 코어 예외 분기** — `rollover-lines.mjs:178` 개정
- **월간 계획 저장** — `plan-YYYY-MM-DD.json` 안의 코어 후보 채움
- **아카이빙** — 마스터 파일·재무 스냅샷 월별 보존

### 0.2 ③ 이 다루지 않는 것 (다른 스펙 · 명시 이관)

- **강제 리밸런싱 경로 안 확정** (② §11-D-2 안 A·B·C 중 하나) — **③ 이 확정 (§7.4)**
- **`positions.lastPriceAt` 필드 신설** — ② §12 이관 대상. **③ 이 확정 (§4.2)**
- **`CORE_FORCED_REBALANCE` warning code 화이트리스트 추가** — ② §12 이관. **③ 이 확정 (§4.3)**
- **다전략 활성화 로직** — ④
- **일간 전략 (터틀·LW·ORB 등)** — ⑤
- **GUI 팩터 스코어 확인 화면** — ④ (동일한 `strategies` 편집 화면과 함께)
- **백테스트 엔진 구현** — ③ 은 **아카이빙만** 한다. 미래에 백테스트 스펙이 이 아카이브를 소비한다.

### 0.3 ② 인터페이스 계약을 실제로 잠그는 지점

② 가 서술만 하고 로직을 못 넣은 조항 (③ 이 지켜야 할 계약) 을 ③ 안에서 실제로 잠근다.

| ② 조항 | ③ 이 잠그는 자리 |
|---|---|
| ② §11-D-1 월경계 트리거 게이트 | **§7.1** (트리거 판정 로직) · **§7.2** (`apply-plan.mjs` 검증 확장 — 트리거일 아닌 날 코어 후보 편성 거부) |
| ② §11-D-2 강제 리밸런싱 안 확정 | **§7.4** (안 채택 · 로직) |
| ② §11-D-3 `pricePerTicker` 규약 준수 | **§6.5** (③ 은 별도 시세 경로를 만들지 않음 · `capitalPlan.coreReservedByHoldings` 를 그대로 읽음) |
| ② §11-D-4 `warnings[]` code 확장 | **§4.3** (`CORE_FORCED_REBALANCE` 화이트리스트 추가) |
| ② §11-D-0 `holdingDays > 5` 룰 코어 예외 | **§8** (`rollover-lines.mjs:178` 개정 · **⚠️ 리스크 로직**) |
| ② §12 `lastPriceAt` 이관 | **§4.2** (`positions.json` · `daemon.mjs:834~838` 세 줄 개정과 함께) |

---

## 1. 결정된 것 (재추론 금지)

| # | 결정 | 근거 |
|---|---|---|
| D-1 | 코어 유니버스 원천은 **KIS 종목마스터 파일** | 검수 §2.6 · REST TR 전수 확인(156개) 로 지수 구성종목 TR 부재 확증 |
| D-2 | 유니버스 크기 초기값은 **KOSPI100** | 재무 API 호출량 통제 (§5.4 실측 미제 항목 참조) |
| D-3 | 파싱 직후 **자기검증 필수** — `KOSPI100 === 100 && KOSPI50 === 50` | 마스터 파일은 REST 포털 밖이라 버전 관리 없음 · 포맷 변경 즉시 감지 |
| D-4 | 팩터는 **5축** (가치 · 수익성 · 성장 · 안정성 · 모멘텀) | 카탈로그 §1.1 표 · `cache/fundamentals-raw/` 스키마 정합 |
| D-5 | 팩터 점수는 **월초 고정** · 신규 진입 허용 여부는 **매일 판정** (`DOWNTREND` 3중 게이트) | 카탈로그 §1.1 표 · CLAUDE.md 운영규칙 3 |
| D-6 | 월경계 트리거는 **매월 첫 영업일** (KIS 거래일 기준 · 달력 아님) | 임시공휴일 자동 흡수 (`engine/calendar.mjs::isTradingDay`) |
| D-7 | 월중 배율은 **코어 몫에만** 적용 (② §2.3) · 새틀라이트는 국면 파라미터가 이미 조임 | ② D-3 정합 |
| D-8 | `DOWNTREND` 배율은 **0.5** · 나머지 3국면은 **1.0** (2026-08-30 초안 · 리뷰에서 확인) | `DOWNTREND=0.5` 는 카탈로그 §1.1 명시값 · `UPTREND·SIDEWAYS=1.0` 은 카탈로그 미명시 — **코어 취지상 축소 사유 없어 1.0 유지 (2회차 P-3 · 리뷰 감수)** · `CORRECTION=1.0` 은 60일선 지지가 확인된 눌림목이고 코어 손절 -8% 가 이미 안전 여백 · **⚠️ 근거 있는 파라미터** (§4-4 원칙 대응은 §9.1) |
| D-9 | 왕복 상한 없음 — **계측만** (배율 전환 횟수 · 매매 건수 · 체결 금액) | 카탈로그 §1.1 · 실측으로 문제 확인 시 그때 상한 추가 |
| D-10 | `holdingDays > 5 && pnlPct < 2` 룰은 **코어 포지션에 적용 안 함** | ② §11-D-0 · 카탈로그 §1.1 · **⚠️ 리스크 로직** — `rollover-lines.mjs:178` 개정 |
| D-11 | 마스터 파일 자기검증 실패 시 **fail-closed** — 그 사이클의 코어 편성 skip | 카탈로그 §1.1 · ② §11-B-1-fc 와 같은 방향 |
| D-12 | 강제 리밸런싱 경로는 **안 (B) — GUI 파일 플래그** 채택 (2026-08-30 초안 · 리뷰 확인) | § 7.4 근거표 |
| D-13 | 팩터 상위 **N = 10** (초기값 · 2026-08-30 초안 · 리뷰 확인) | 카탈로그 §1.1 "상위 N" 미확정 · § 6.4 근거표 |
| D-14 | 마스터 파일과 재무 스냅샷을 **월 1회 아카이브** (팩터 스코어링 시점 동시) | 검수 §B-5 · 새 호출 없음 |
| D-15 | 재무 API 호출은 **종목당 6건** (재무비율 · 안정성 · 수익성 · 손익계산서 · 대차대조표 + 시세 valuation) | `scripts/financial-snapshot.mjs:120~131` 실측 (2026-08-30) · L207 주석 "미스면 6건" · 검수 §2.6 · 카탈로그 §1.1 의 "5건" 은 오기 |

### 실측 미제 (스펙에서 굳히지 않고 후속 실측·개정으로 남긴 것)

CLAUDE.md 함정 *"백로그·리뷰가 적어 둔 전제는 착수할 때 실측으로 확인한다"* 를 따른다.
③ 은 아래를 **실측하지 않고** 스펙 안에 미제로 명시한다. 리뷰어는 이 목록을 확인해야 한다.

| # | 미제 | 실측 방법 (구현 착수 시 개발자에게 요청) |
|---|---|---|
| U-1 | 마스터 파일 **갱신 주기·시각** | 개발자가 24~48시간 관측 · 파일 헤더·mtime 비교 · 결과를 스펙에 반영 |
| U-2 | 섹터 코드가 붙은 종목이 **201종목** 인 이유 (200 이 아니다) — 편입·제외 시점 · 우선주 처리 | KIS 공식 GitHub `stocks_info/` 문서 확인 · 실사례 종목 나열 |
| U-4 | KOSPI100 재무 수집 실측 소요 시간의 **이론값 대비 편차** (§5.4 이론 12.5분 · limiter 0.8건/초) | 개발자가 실제 KOSPI100 (600회) 로 측정 · 이론값과 벌어지면 §5.4·§7.2 개정 |
| U-5 | 마스터 파일 다운로드 실패 시 KIS 서버 응답 (404 · 5xx · 타임아웃 확률) | 개발자가 24시간 관측 · `warnings[]` 발동 빈도 실측 |

---

## 2. 데이터 계층 — 마스터 파일·팩터·아카이브

### 2.1 신규 경로

| 경로 | 용도 | 쓰기 주체 | 보존 |
|---|---|---|---|
| `cache/master/kospi_code.mst.zip` | 원본 zip (다운로드 그대로) | ③ 팩터 스코어링 스크립트 | 최신 1개 (덮어씀) |
| `cache/master/kospi_code.parsed.json` | 파싱 결과 (섹터·K100·K50 플래그) | 같음 | 최신 1개 |
| `cache/factors/latest.json` | 월초 팩터 스코어 스냅샷 (상위 N + 근거) | 같음 | 최신 1개 |
| `archive/master/YYYY-MM.mst.zip` | 마스터 파일 월별 보존 | ③ (§10) | 무기한 (연 1.4MB) |
| `archive/factors/YYYY-MM.json` | 팩터 스냅샷 월별 보존 | ③ (§10) | 무기한 |
| `archive/fundamentals-raw/YYYY-MM/*.json` | 재무 스냅샷 월별 보존 (유니버스 종목만) | ③ (§10) | 무기한 |
| `state/rebalance-request.json` | 사용자 강제 리밸런싱 요청 (일회성) | GUI · 소비 후 삭제 | 소비까지 |

**규약:**

- `cache/master/` 는 매월 첫 영업일에 새로 받는다. 실패 시 이전 파일을 유지하고 fail-closed 발동 (§5.5).
- `cache/factors/latest.json` 은 **월초 트리거 성공 시에만** 갱신된다. 월중에는 읽기 전용.
- `archive/` 는 절대 삭제하지 않는다. 백테스트가 미래에 소비할 자산이다 (검수 §B-5).

### 2.2 `state/positions.json` 확장 (② §12 이관 처리)

② §12 가 이관한 `lastPriceAt` 필드를 ③ 이 신설한다.

```jsonc
{
  "updatedAt": "2026-07-28T09:15:32.123Z",
  "positions": [
    {
      "ticker": "005930",
      "qty": 10,
      "avgPrice": 78000,
      "lastPrice": 79500,
      "lastPriceAt": "2026-07-28T09:15:31.987Z",  // ← 신설 (③)
      "capitalBucket": "core",                     // ← ② 신설 · 진입 시 확정 · 불변
      "holdingDays": 4,
      /* ... 나머지 현행 유지 ... */
    }
  ]
}
```

**규약:**
- `lastPriceAt` 은 각 tick 에서 `lastPrice` 를 갱신할 때 함께 채운다.
- 갱신 지점은 `engine/daemon.mjs:834~838` 세 줄 (② 3회차 개정 요약이 특정한 자리) — ③ 스펙 착수 시 함께 개정한다.
- 마이그레이션: 옛 포지션은 `lastPriceAt === null` → ② §11-B-1 조건 1 (`lastPrice` 존재) 은 통과하지만 조건 3 (**추가 신설 — 종목별 갱신 시각 확증**) 이 stale 판정.

**② §11-B-1 두 조건 AND → 세 조건 AND 로 강화 (③ 개정):**

② 는 남는 미지로 인정했던 *"대상 종목의 사이클 갱신 확증"* 을 ③ 이 `lastPriceAt` 신설로 실제로 잡는다. 조건은 다음과 같이 바뀐다:

1. `p.lastPrice` 가 유효한 양수인가?
2. `positionsData.updatedAt` 이 오늘 08:30 KST 이후인가? (파일 전체 stale 방지)
3. **`p.lastPriceAt` 이 오늘 08:30 KST 이후인가?** (종목별 stale 방지 — ③ 신설)

세 조건 모두 참이어야 stale 이 아니다. ② 의 "남는 미지 — 17시간+ 갭" 시나리오가 이 조건 3 으로 실제로 잡힌다.

### 2.3 `strategies` 테이블 확장 — **④ 로 이관 (③ 이 만들지 않음)**

카탈로그 §2.6 표 #1 의 `horizon: DAILY | MONTHLY` 컬럼은 **④ 다전략 구조** 스펙이 다룬다. ③ 은 코어 축을 만들되 `strategies` 테이블에는 손대지 않는다. 이유:

- ③ 마감 시점 코어는 **단일 로직** (팩터 상위 N) 이라 전략 키가 필요 없다. 계획의 `candidates[i].strategyKey` 에는 별도 상수 `'core-monthly-factor'` 를 채워 두면 ④ 가 그 자리를 다전략으로 확장할 수 있다.
- `strategies` 테이블에 `horizon` 을 지금 넣으면 미사용 컬럼이 된다 — YAGNI.

**계약:** ③ 이 만드는 계획의 코어 후보는 `strategyKey === 'core-monthly-factor'` 로 고정 (§4.3).

---

## 3. 마이그레이션

### 3.1 마이그레이션 번호 예약

**`0016_monthly_track.sql`.**

내용 (개괄만 · 실제 SQL 은 개발자가 작성):

```sql
-- 3-A. schema_version → 16
insert into public.schema_version (version) values (16) on conflict do nothing;
notify pgrst, 'reload schema';
```

**컬럼 신설 없음.** ③ 은 파일 기반 (마스터·팩터·아카이브) 이고 DB 테이블에 새 필드가 필요하지 않다.
- `settings` 는 그대로 (`core_pct`·`satellite_pct` 는 ② 가 채웠다)
- `positions.capital_bucket` 은 그대로 (② 가 채웠다)
- `strategies` 는 그대로 (④ 가 채운다)

### 3.2 웹 미러 영향

**`postgres_changes` 3종 (`daemon_heartbeat`·`orders`·`fills`) 그대로 유지 · 늘리지 않는다.**
카탈로그 파일 (`cache/factors/latest.json`) 은 미러 대상이 아니다 — 사용자는 GUI 상세 화면에서 조회한다 (④ 스펙에서 확정).

---

## 4. 계획 스키마 (② §4.3 확장)

### 4.1 계획 파일 · 코어 후보 추가

`state/plan-YYYY-MM-DD.json` 에 코어 후보가 실린다. ② 가 잠근 스키마에 코어 후보를 채운다:

```jsonc
{
  "asOfDate": "2026-08-03",
  "regime": "UPTREND",
  "capitalPlan": { /* ② 스키마 그대로 · coreReservedByHoldings 등 포함 */ },
  "coreScoring": {                          // ← 신설 (③)
    "asOfDate": "2026-08-03",              // 팩터 스코어 확정 날짜 (월초)
    "universe": "KOSPI100",                 // D-2 초기값
    "universeSize": 100,
    "factorSetVersion": 1,                  // §6 스코어링 스키마 버전
    "topN": 10,                             // D-13
    "monthKey": "2026-08"                   // 이 스냅샷이 유효한 달
  },
  "warnings": [
    /* ② 화이트리스트 + ③ 추가: CORE_MASTER_STALE · CORE_FACTOR_STALE · CORE_FORCED_REBALANCE */
  ],
  "candidates": [
    {
      "ticker": "005930",
      "capitalBucket": "core",                        // ③ 이 채움
      "strategyKey": "core-monthly-factor",           // ③ 이 채움 (고정 상수)
      "factorScore": 0.847,                           // ← 신설 (③) · 0~1 정규화
      "factorRank": 3,                                // ← 신설 (③) · 1~topN
      "budgetKRW": 4000000,
      "entry": {
        "mode": "MARKET_OPEN",                        // ← 신설 값 (③) · 시가 진입
        "minPrice": 75000,                            // CLAUDE.md 필수 · §4.4
        "maxPrice": 82000,                            // 같음
        /* triggerPrice 없음 (BREAKOUT 이 아니라 MARKET_OPEN 이므로) */
        "splits": [ /* 현행 · ② 와 정합 */ ]
      },
      "stopLoss": { /* 코어용 넓은 폭 · § 4.5 */ },
      "takeProfit": { /* 코어용 · 폭 없음 (월간은 리밸런싱 청산 · § 4.5) */ }
    }
  ]
}
```

### 4.2 코어 후보 필드 규약

- **`factorScore`** — 팩터 5축의 정규화 가중합 (0~1). 산식은 §6.2.
- **`factorRank`** — 스코어 내림차순 순위 (1 이 최상위). `≤ topN` 강제.
- **`strategyKey === 'core-monthly-factor'`** 고정. ④ 가 다전략을 열면 이 상수의 소비 규약이 바뀐다.
- **`entry.mode === 'MARKET_OPEN'`** — 월초 시가 진입 (코어의 진입 형태 확정). **executor 신설 없음** — 이미 `engine/risk.mjs::evaluateEntry` (L341·346·355·356) 와 `scripts/apply-plan.mjs::VALID_ENTRY_MODES` (L47) 에 구현·검증돼 있다. 슬리피지 여유는 `apply-plan.mjs:252` 가 `MARKET_SLIPPAGE_RATIO` 로 이미 예산 산정에 반영한다.
- **`entry.minPrice` · `entry.maxPrice`** — CLAUDE.md 확정 결정 대로 둘 다 필수. 시가 진입 기준가는 **전일 종가** (실측 확정 필요 · 스펙 §4.4).
- **`stopLoss` · `takeProfit`** — § 4.5 에서 코어용 폭 확정.

### 4.3 `warnings[]` code 화이트리스트 확장 (② §11-D-4 · § 4.3-D 확장)

② 의 4종에 ③ 이 3종 추가:

| code | severity | 발생 조건 | 신설 |
|---|---|---|---|
| `CORE_MASTER_STALE` | `warn` | 마스터 파일이 15일 이상 갱신 안 됨 (U-1 실측 후 임계 확정) | ③ |
| `CORE_FACTOR_STALE` | `warn` | `cache/factors/latest.json` 이 이번 달 것이 아님 (월초 트리거 미실행) | ③ |
| `CORE_FORCED_REBALANCE` | `info` | 사용자 강제 리밸런싱 발동 (§7.4) | ③ (② §11-D-2 이관) |

**apply-plan 검증 확장:** ② §7-A 의 화이트리스트 검사에 3종을 추가한다. 코드 지점: `apply-plan.mjs::validateWarnings`.

### 4.4 시가 진입 가격 창 (`entry.minPrice`·`maxPrice`) 확정 규약

CLAUDE.md 함정 *"BREAKOUT 의 기준가는 triggerPrice — MARKET_OPEN 은 다르다"* 대비:

- `MARKET_OPEN` 기준가는 **전일 종가** (`ref`).
- `minPrice = ref × (1 - GAP_DOWN_PCT)` · `maxPrice = ref × (1 + GAP_UP_PCT)` · 두 값은 스펙에서 확정 (§9.2 표).
- **초기값 (2026-08-30 초안 · 리뷰 확인):** `GAP_DOWN_PCT = 0.05` (5%) · `GAP_UP_PCT = 0.05` (5%).
- 근거: 카탈로그 §1.1 은 값을 정하지 않았다. 코어는 회전율이 낮으므로 갭 창을 넓혀 진입 실패 확률을 낮춘다.

### 4.5 코어 손절·익절 폭 (⚠️ 리스크 로직)

**손절:** 코어에도 손절은 필수 (제약 #3 · 카탈로그 §1.1 명시).
- 초기값 (2026-08-30 초안): **`stopLossPct = -8%`** · 트레일링 없음.
- 근거: 코어는 월 단위 보유가 목표라 일간의 -2.5~-4% 폭을 그대로 쓰면 며칠 안에 청산된다. 넓게 잡되 절대 상한을 둔다.

**익절:** 폭 없음 — **월간 리밸런싱 (팩터 재계산 결과 탈락) 이 청산 신호**.
- 카탈로그 §1.1 은 *"청산: 월간 리밸런싱에서 탈락 시"* 라고 명시. 익절선은 두지 않는다.
- 예외: **일일손실 청산 · 개별 손절선은 국면 무관하게 작동** (카탈로그 §1.1).

**리뷰어 필수 확인:** 이 폭 (-8%) 이 안전 방향에서 정합인가? 더 좁으면 회전율 상승 · 더 넓으면 최대 손실 확대.

---

## 5. 유니버스 조달 — 마스터 파일

### 5.1 다운로드

```
URL: https://new.real.download.dws.co.kr/common/master/kospi_code.mst.zip
방법: 표준 fetch + httpTimeoutMs('MASTER_DOWNLOAD_TIMEOUT_MS', 30_000)
저장: cache/master/kospi_code.mst.zip (원본 그대로)
```

- **타임아웃 필수** — CLAUDE.md 함정: 새 아웃바운드 fetch 에 반드시 `engine/httpTimeout.mjs` 를 건다.
- **KIS 앱키 불필요** — 별도 도메인. `kis limiter` 와 무관하다. §5.1-0 pid lock 대상이 아니다.
- **KIS rate limiter 예산 소비 없음** — 데몬과 경합하지 않는다.
- 인코딩: **cp949** (카탈로그 §1.1 확인). Node 에서 `iconv-lite` 또는 표준 `TextDecoder('euc-kr')` 로 디코드.

### 5.2 파싱

`kis_kospi_code_mst.py` 스펙을 그대로 적용:

```
각 행: part1 = row[0 : len - 228]  (단축코드[0:9] · 표준코드[9:21] · 한글명[21:])
       part2 = row[-228:]           (실데이터 227자)

part2 오프셋:
  18: KOSPI200 섹터업종 (11종: 1~9·A·B) — '0' 이면 미편입
  19: KOSPI100 (Y/N)
  20: KOSPI50  (Y/N)
```

**출력 스키마 (`cache/master/kospi_code.parsed.json`):**

```jsonc
{
  "parsedAt": "2026-08-03T00:15:00.000Z",
  "sourceUrl": "...",
  "sourceMTime": "...",   // U-1 실측 대상 · Last-Modified 헤더가 없으면 null
  "rowCount": 2569,
  "kospi100Count": 100,   // 자기검증 대상 (D-3)
  "kospi50Count":  50,    // 같음
  "kospi200SectorCount": 201, // U-2 미제
  "tickers": [
    { "ticker": "005930", "name": "삼성전자", "kospi100": true, "kospi50": true, "kospi200Sector": "5" },
    /* ... */
  ]
}
```

### 5.3 자기검증 (D-3 · fail-closed)

파싱 직후:

```
if (kospi100Count !== 100 || kospi50Count !== 50) {
  // 포맷 변경 감지 — 이 사이클에 신규 코어 후보를 편성하지 않는다.
  // ⚠ coreCycleSkipped 를 true 로 두지 않는다 (안 (b) — 2회차 B-1 반영).
  //   ② §11-B-1-fc 의 coreCycleSkipped=true 는 "종목 시세 실패" 축이고,
  //   마스터 파일 실패는 "유니버스 조달 실패" 로 실패 축이 다르다.
  //   기존 코어 보유의 lastPrice·coreReservedByHoldings 계산은 그대로 가능.
  //   신규 편성만 이번 트리거를 건너뛰고 이전 스냅샷 (§5.5) 이 있으면 소비한다.
  warnings.push({
    code: 'CORE_MASTER_STALE',
    severity: 'warn',
    message: '마스터 파일 자기검증 실패 (K100=' + kospi100Count + ', K50=' + kospi50Count + ')',
    at: new Date().toISOString(),
  })
  return  // 팩터 스코어링 건너뜀 · 코어 후보 0건 · 이전 스냅샷이 있으면 §5.5 로 소비
}
```

**② `CORE_CYCLE_SKIPPED` 와의 구분 (양방향 정합 · ② §4.3-D · ② §7-A):**

| 실패 축 | 소유 | warnings code | `coreCycleSkipped` | `coreReservedByHoldings` |
|---|---|---|---|---|
| 종목 시세 실패 (`getPrice` 던짐) | ② §11-B-1-fc | `CORE_CYCLE_SKIPPED` (block · tickers 필수) | `true` | `null` (계산 불가) |
| 마스터 파일 조달 실패 (③) | ③ §5.3·§5.5 | `CORE_MASTER_STALE` (warn · tickers 없음) | `false` (유지) | 정상 (positions.lastPrice 로 계산) |

두 실패 모드를 `coreCycleSkipped=true` 로 묶으면 ② §7-A 의 정합 검증 (`CORE_CYCLE_SKIPPED` warning 정확히 1건 + `tickers.length ≥ 1`) 이 튕겨나가 계획 자체가 거부된다. ③ 은 이 계약을 우회하지 않는다.

### 5.4 유니버스 선택 (D-2)

**초기값 KOSPI100 (`.kospi100 === true`) — 100 종목.**

**재무 API 호출 부하 산정 (U-4 실측 대상):**
- 종목당 6 회 (D-15 실측 확정) · limiter 0.8건/초 · KOSPI100 = 100 × 6 = 600 회 ≈ **12.5분** (이론값).
- 실측이 이론값과 다르면 스펙 개정.
- **월 1회** 이므로 감내 가능. TTL 30일 캐시 (`financial-snapshot.mjs`) 와 정합.

> **⚠️ KIS limiter 예산 소비 (2회차 P-1 반영).** 재무 수집 6회 중 마지막 1회 (`fetchQuoteValuation` — KIS `inquire-price`) 는 **KIS limiter 프로세스 단위 예산 (0.8건/초) 을 소비**한다. §5.1 마스터 파일 다운로드는 별 도메인이라 무관하지만 이 6번째 호출은 데몬 시세 감시와 같은 축이다.
> - **정상 실행 시간대 (08:30~08:50)** — 데몬 부재라 경합 없다 (`§7.2` 절차 1 pid lock 이 확증).
> - **강제 리밸런싱 (§7.4)** 을 장중 발동하면 100회 시세 API 소비 → 데몬 손절 감시가 `EGW00201` 로 밀릴 위험. 경합 방지책은 §7.4 절차의 pid lock 이 담당.

**미래 확장:** 사용자가 KOSPI200 으로 늘리려면 GUI 편집 필요. ④ 에서 다룬다. ③ 마감 시점에는 상수로 고정.

### 5.5 마스터 파일 fail-closed 동작 (D-11)

- 다운로드 실패 (네트워크 · 5xx · 타임아웃): `warnings[]` 에 `CORE_MASTER_STALE` (`severity: 'warn'`) · 이전 `cache/master/*.mst.zip` 이 있으면 그것을 사용 · 없으면 **신규 코어 편성 없이 리턴** (`coreCycleSkipped=false` 유지 · 이유는 §5.3 표).
- 자기검증 실패 (§5.3): 같음.
- **이전 파일 나이가 15일 초과이면** `CORE_MASTER_STALE` 을 `severity: 'block'` 으로 격상하고 **신규 코어 편성 없이 리턴** (`coreCycleSkipped=false` 유지). **임계 15일은 초기값이며 U-1 실측 후 확정.**

> **② `coreCycleSkipped=true` 축과 구분한다 (2회차 B-1 반영).** ② §11-B-1-fc 는 **종목 시세 실패** (`getPrice` 던짐) 로 `Σ (qty × pricePerTicker)` 를 계산 못 할 때 사이클 통째 skip 을 뜻한다. ③ 의 마스터 파일 실패는 **유니버스 조달 실패**여서 기존 코어 보유의 `coreReservedByHoldings` 계산은 그대로 가능하다 (positions.lastPrice 를 사용). 두 실패 모드는 서로 다른 축이라 `coreCycleSkipped=true` 로 묶지 않는다. warnings 화이트리스트도 `CORE_CYCLE_SKIPPED` (② 소유 · block · tickers 필수) 와 `CORE_MASTER_STALE` (③ 소유 · warn/block · tickers 없음) 로 분리돼 있다.

---

## 6. 팩터 스코어링

### 6.1 5축 정의 (D-4)

| 축 | 지표 | 데이터 소스 | 방향 |
|---|---|---|---|
| **가치** | `1 / per` (per > 0 인 종목만) | `cache/fundamentals-raw/<ticker>.json::valuation.per` | 큰 값이 좋다 (per 낮을수록) |
| **수익성** | `roe` | `::profitability.roe` | 큰 값이 좋다 |
| **성장** | `revenueGrowthPct` | `::profitability.revenueGrowthPct` | 큰 값이 좋다 |
| **안정성** | `1 / debtRatioPct` (debtRatioPct > 0 인 종목만) | `::stability.debtRatioPct` | 큰 값이 좋다 (부채비율 낮을수록) |
| **모멘텀** | 최근 63거래일 (약 3개월) 수익률 | `state/candles/<ticker>.json` (일봉 250봉 캐시 · `scripts/fetch-candles.mjs:198` · `statePath('candles', ...)`) | 큰 값이 좋다 |

**데이터 결측 처리:**
- 필수 지표 하나라도 결측이면 **해당 종목을 유니버스에서 제외** (팩터 스코어 계산 안 함).
- 가중합에서 결측 축을 0 으로 치환하지 않는다 — 근거 없는 값이 순위를 왜곡한다.

### 6.2 정규화 · 가중합

**정규화: z-score → percentile rank (0~1).**

이유:
- z-score 단독은 이상치에 흔들린다.
- percentile rank 는 유니버스 안 순위만 반영해 결정론적이다.
- 극단값이 다른 축의 신호를 덮지 않는다.

**절차 (유니버스 100 종목 기준):**

```
1. 각 축별로 결측 없는 종목의 값을 정렬.
2. percentile rank 계산: rank_i = (rank(x_i) - 1) / (N - 1)  ∈ [0, 1]
3. 종합 점수: score_i = Σ (weight_axis × rank_axis_i)
   가중치 초기값 (D-13 리뷰 확인 대상):
     가치 0.20 · 수익성 0.25 · 성장 0.20 · 안정성 0.15 · 모멘텀 0.20
   (합 = 1.0)
```

**섹터 중립화:** ③ 마감 시점에는 **적용 안 함** — 단순도가 우선. §5.2 의 `kospi200Sector` 는 저장만 하고 스코어링에서 소비하지 않는다. 미래 개정 시 이 자리에 섹터 중립화 로직을 얹는다 (섹터 내 z-score → 통합).

### 6.3 결정론성 (팩터 스코어링 · 리뷰 필수)

**같은 입력에 대해 반드시 같은 스코어가 나와야 한다.**

- 정렬은 안정 정렬 (JavaScript `Array.sort` 는 v10+ 부터 안정) — tie-breaker 는 티커 오름차순.
- 나눗셈은 결측 없는 종목 수 (`N - 1`) 를 정확히 씀.
- 부동소수 오차 대비: 스코어는 저장 시 **소수점 6자리 반올림**.

### 6.4 상위 N 선정 (D-13)

**초기값 N = 10** (2026-08-30 초안 · 리뷰 확인).

**근거 표:**
- 카탈로그 §1.1: *"팩터 종합 점수 상위 N종목. 월 1회 리밸런싱"* — 값 미정.
- KOSPI100 유니버스에서 상위 10 = 상위 10%. 팩터 신호가 유의한 최소 규모.
- 자금 배분: 코어 몫이 기준자산의 40% 라 하면 종목당 4% (10종목) — 편성 단위로 자연스럽다.
- 더 크면 (예: 20) 신호가 희석. 더 작으면 (예: 5) 종목 리스크 집중.

**상한 근거:** 이 값이 ② §7-A 의 `regimeMaxPositions` 검증과 어긋나면 계획이 거부된다. ④ 마감 시점 이후 `settings.<regime>_max_positions` 가 이 값보다 작으면 팩터 상위 N 이 잘린다.

### 6.5 시세 조회 규약 (② §11-D-3 준수)

- ③ 은 **자체 시세 조회 경로를 만들지 않는다.**
- 팩터 스코어링에 시세는 **모멘텀 축의 캔들 캐시** 만 쓴다 (`state/candles/` · `statePath('candles', ...)` · `scripts/fetch-candles.mjs:198`).
- `coreReservedByHoldings` 는 build-plan 이 이미 계산해 `capitalPlan` 에 넣었다 (② §11-B) — ③ 은 그 값을 읽어 `coreNewEntryCapKRW` 를 상한으로 편성.

---

## 7. 월경계 트리거

### 7.1 판정 로직 (D-6 · ② §11-D-1 계약 준수)

**월경계 트리거 = 현재 날짜가 이번 달의 첫 KIS 거래일인가?**

```
import { isTradingDay, kstParts } from 'engine/calendar.mjs'

function isMonthlyTriggerDay(date = new Date()) {
  const today = kstParts(date)
  if (!isTradingDay(date)) return false
  // 오늘 날짜 이전의 이번 달 날짜 중 거래일이 있는가?
  for (let d = 1; d < today.d; d++) {
    const probe = new Date(Date.UTC(today.y, today.m - 1, d, 0, 0, 0))
    if (isTradingDay(probe)) return false
  }
  return true
}
```

**결정론성:**
- 임시공휴일은 `engine/calendar.mjs::HOLIDAYS` 에 등록되면 자동 반영.
- 임시공휴일이 첫 영업일에 뒤늦게 등록되면 트리거가 **이미 발동한 상태**로 지나갈 수 있다 — 실측 미제 (U-5 관련). 대비책: § 7.4 강제 리밸런싱 안 B.

### 7.2 트리거 발동 시 실행 순서

**진입점: `scripts/build-plan.mjs` 안의 새 헬퍼 `maybeMonthlyCoreRefresh()`.**

```
1. pid lock 확인 (② §5.1-0 재사용 — 데몬·재배치 부재 확증)
   ↳ 이후 모든 절차는 pid lock 보호 안에서 실행 (P-2 반영).
2. state/rebalance-request.json 확인 (§7.4 강제 리밸런싱 플래그 소비)
   - 파일 존재 && triggerNextBuildPlan===true 이면 forcedRebalance = true
   - 파일이 있으면 이 단계에서 삭제 (성공 여부와 무관 · 재소비 방지)
   - forcedRebalance 는 아래 절차 3 의 트리거 판정을 무시하게 만든다.
3. isMonthlyTriggerDay(오늘) 또는 forcedRebalance 인가?
   No → 이전 스냅샷 (cache/factors/latest.json) 을 그대로 쓴다. 리턴.
4. 마스터 파일 다운로드 + 파싱 + 자기검증 (§5.1~5.3)
   실패 → CORE_MASTER_STALE + 신규 편성 없이 리턴 (§5.3·§5.5 · coreCycleSkipped 는 false 유지)
5. 유니버스 선정 (KOSPI100 · §5.4)
6. 각 종목의 재무 스냅샷 확보 (getFundamentals · 캐시 미스만 KIS 호출 · § 5.4 시간 산정)
   개별 실패 → 해당 종목만 유니버스에서 제외 (팩터 결측 처리 · §6.1)
7. 팩터 스코어 계산 (§6)
8. 상위 N 선정 (§6.4)
9. cache/factors/latest.json 저장 · monthKey = 이번 달
10. 아카이빙 (§10)
11. forcedRebalance 였다면 warnings[] 에 CORE_FORCED_REBALANCE (severity: 'info') 추가
    · capitalPlan.forcedRebalance = true 로 표기 (§4.1)
12. pid lock 해제 (재배치 락과 같은 규약).
```

> **강제 리밸런싱 파일 소비 순서 (2회차 P-2 반영).** 절차 2 (파일 확인·삭제) 는 절차 1 (pid lock) 이후 · 절차 3 (트리거 판정) 이전. 파일 삭제도 pid lock 보호 안에서 이뤄져 이중 소비 방지. 다운로드·팩터 계산이 실패해도 파일은 이미 소비된 상태 — 사용자가 재요청하려면 GUI 에서 다시 저장한다 (설계 의도).

**절차 3~5 는 시간이 든다** (§5.4: **이론 12.5분** · limiter 0.8건/초 × 600회). build-plan 이 통상 `08:30~08:50` 사이에 실행되는데 트리거일에는 이 12.5분이 그대로 얹힌다 — 데몬 자동 START (08:50 게이트) 이전에 끝나야 한다.

**리뷰어 필수 확인:** 이론 12.5분이 08:50 이전에 끝나는가? U-4 실측 편차가 이론값을 초과하면 데몬 START 게이트가 방해받는가? 개발자가 실측으로 확증. (근거 없는 "최대 40분" 표기를 2회차 B-5 로 삭제 · 이론값 하나만 인용한다.)

### 7.3 `apply-plan.mjs` 검증 확장 (② §11-D-1 계약 잠금)

② §11-D-1 이 서술만 하고 못 넣은 검증을 ③ 이 실제로 잠근다.

**신규 검증 (`apply-plan.mjs::validateMonthlyTrigger`):**

```
- 계획의 asOfDate 가 월경계 트리거일이 아닌 날 (isMonthlyTriggerDay 가 false) 인데,
  candidates 중 capitalBucket === 'core' 인 원소가 존재하면 → 거부 (exit 1)
  ※ 예외: capitalPlan.forcedRebalance === true 이면 통과 (§7.4)
- coreScoring 필드가 존재하는가?
  - 코어 후보가 1건이라도 있으면 coreScoring 필수 · monthKey 검증 · universeSize > 0
  - 코어 후보가 0건이면 coreScoring 은 선택 (있어도 되고 없어도 됨)
- coreScoring.monthKey 가 오늘 날짜의 YYYY-MM 과 일치해야 함 (트리거일에만 갱신 · § 7.1)
```

**정합 자기검증 (③ 자체):**
- ③ 이 §11-D-1 게이트 검증을 apply-plan 에 넣었는가?
- daily build-plan 이 매일 새 코어를 열지 않는가 (② §11-B-2 완화 근거)?

### 7.4 강제 리밸런싱 경로 (② §11-D-2 안 확정 — D-12)

**채택: 안 (B) — GUI 파일 플래그.**

**근거 표:**

| 안 | 채택 여부 | 이유 |
|---|---|---|
| (A) 미허용 | ❌ | 국면 급변 시 사용자 조치 불가 · GUI 요구가 실제로 들어올 여지 큼 |
| **(B) GUI 파일 플래그** | **✅** | 명시적 · 오남용 여지 낮음 · GUI 에서 부르는 경로 있음 |
| (C) CLI `--force-core-rebalance` | ❌ | GUI 에서 부르는 경로 없음 (개발자만 씀) |

**구현 (§7.2 절차와 정합):**

1. GUI 가 `state/rebalance-request.json` 을 저장:
   ```jsonc
   {
     "triggerNextBuildPlan": true,
     "requestedAt": "2026-08-15T10:30:00.000Z",
     "requestedBy": "user"
   }
   ```
2. build-plan 이 `maybeMonthlyCoreRefresh()` 를 시작하면 **§7.2 절차 1 (pid lock 획득) 이후 · 절차 3 (트리거 판정) 이전**의 절차 2 자리에서 이 파일을 소비한다.
3. 파일 소비 규약 (2회차 P-2 반영):
   - **파일 삭제는 pid lock 보호 안에서** — 다른 인스턴스가 동시에 파일을 읽고 삭제하는 경쟁을 pid lock 이 차단.
   - **파일 삭제 시점은 확인 즉시** — 다운로드·팩터 계산 실패 여부와 무관하게 소비된다. 실패 시 사용자가 GUI 로 재요청.
   - 성공 시 `warnings[]` 에 `CORE_FORCED_REBALANCE` (severity: 'info') 추가.
   - 성공 시 `capitalPlan.forcedRebalance = true` 로 표기 (신설 필드 — § 4.1 정합).
4. 강제 리밸런싱도 **§5.5 fail-closed 를 우회하지 못한다** — 마스터 파일 실패 시 신규 편성 없이 리턴하는 규약은 강제 리밸런싱에도 그대로 적용된다 (② §11-D-2 계약).

**GUI 화면 신설:** *"코어 즉시 재편성"* 버튼 · 확인 다이얼로그. **④ 스펙과 함께** 만든다 (같은 `settings` 편집 화면 계열).

### 7.5 트리거 실패 · 재시도

- 트리거일에 사이클 fail-closed (② §11-B-1-fc) 가 발동하면 이번 달 코어가 안 정해진다.
- **다음 build-plan 실행일 (다음 거래일) 에 자동 재시도** — `cache/factors/latest.json` 의 `monthKey` 가 이번 달이 아니면 트리거 발동.
- 재시도가 여러 날 실패하면 이번 달 전체가 코어 없이 지나갈 수 있다 — 새틀라이트 편성은 정상. 사용자에게 카톡 알림 (`CORE_MASTER_STALE` 이 매일 warning 으로 실림).

---

## 8. `holdingDays > 5` 룰 코어 예외 (⚠️ 리스크 로직 · ② §11-D-0 실행)

**코드 지점: `scripts/rollover-lines.mjs:178`**

**현행:**
```js
if ((pos.holdingDays ?? 0) > 5 && pnlPct < 2) {
  // → 익일 시초가 전량 청산(eodExit) 예약
}
```

**개정:**
```js
if (
  pos.capitalBucket !== 'core' &&        // ← ③ 신설 · 코어는 이 룰에서 제외
  (pos.holdingDays ?? 0) > 5 &&
  pnlPct < 2
) {
  // → 익일 시초가 전량 청산(eodExit) 예약
}
```

**정합 검증:**
- `pos.capitalBucket === 'core'` 인 포지션은 이 분기에 걸리지 않는다.
- `null` 포지션 (② 이전 진입 · 새틀라이트로 취급) 은 그대로 이 룰에 걸린다 (② §6.2).
- 새틀라이트 (`'satellite'`) 는 그대로 이 룰에 걸린다.

**test-gate 케이스 (§11 G-M4):**
- `capitalBucket === 'core'` · `holdingDays === 30` · `pnlPct === -1` → **청산 예약 없음** (스킵 성공).
- `capitalBucket === 'satellite'` · 같은 조건 → 청산 예약 있음.
- `capitalBucket === null` (옛 포지션) · 같은 조건 → 청산 예약 있음.

**⚠️ 리스크 로직이므로 `code-reviewer` 반드시 거친다** — 손절 우선 원칙 (§8 불변식) 위반 없음 확증 필요.

---

## 9. 월중 국면 배율 (② §2.3 정합 · D-7·D-8)

### 9.1 배율 값 확정 (D-8)

| 국면 | 배율 | 근거 |
|---|---|---|
| UPTREND | 1.0 | 카탈로그 §1.1 미명시 · 코어 취지상 축소 사유 없어 1.0 유지 (**2회차 P-3 · 리뷰 감수**) |
| SIDEWAYS | 1.0 | 같음 |
| CORRECTION | 1.0 | 카탈로그 §1.1 미명시 · 초기값 1.0 (**리뷰 확인**) — 60일선 지지 확인된 눌림목이고 코어 손절 -8% 가 이미 안전 여백 |
| DOWNTREND | 0.5 | 카탈로그 §1.1 명시값 |

**리뷰어 특별 확인:** `CORRECTION` 이 1.0 인 것이 정합인가? 검수 §2.6 은 *"CORRECTION 에서도 배율을 낮출 것인가"* 를 스펙 판단으로 남겼다. 초안은 낮추지 않는다 — 근거: `CORRECTION` 은 60일선 지지가 확인된 눌림목이고 코어 손절 -8% (§4.5) 가 이미 안전 여백을 가진다.

### 9.2 계측 (D-9 · 카탈로그 §1.1 명시)

**왕복 상한 없이 계측만 붙인다.**

**월별 로그 (`log/monthly-track/YYYY-MM.json`):**

```jsonc
{
  "monthKey": "2026-08",
  "multiplierTransitions": [
    { "at": "2026-08-15T09:30:00Z", "from": 1.0, "to": 0.5, "regime": "DOWNTREND" },
    { "at": "2026-08-22T14:00:00Z", "from": 0.5, "to": 1.0, "regime": "UPTREND" }
  ],
  "trades": [
    { "at": "2026-08-15T14:00:00Z", "ticker": "005930", "side": "SELL", "qty": 3, "krw": 240000, "reason": "MULTIPLIER_REDUCE" }
    /* ... */
  ],
  "cumulativeVolumeKRW": 720000
}
```

**작성 주체:** 데몬이 tick 마다 배율 전환·매매 발생을 로그에 append.
**감사 목적:** 월 말에 이 로그를 확인해 왕복 상한 필요성 판단. 실측으로 문제가 확인되면 그때 상한 스펙.

### 9.3 축소 대상 종목 선정 (**검수 §2.6 미제 · ③ 확정**)

배율이 1.0 → 0.5 로 낮아질 때 어느 종목부터 축소하는가?

**채택: 팩터 하위 순 (2026-08-30 초안 · 리뷰 확인).**

**근거:**
- 팩터 상위 순으로 편성한 논리와 대칭 — 신호가 약한 종목부터 정리.
- 손실 큰 순은 손절 우선 원칙과 얽혀 위험 (손절선을 하향시키는 효과 없음 확증 필요).
- 균등 비례는 모든 종목에 매도 주문이 나가 회전율 상승.

**대안 검토:**
- 손실 큰 순: `stopLoss` 손절이 이미 -8% 에서 잡히므로 이중 매도. 기각.
- 균등 비례: 회전율 상승. 기각.
- 신규 진입 억제만: 배율이 실질적으로 적용 안 됨. D-8 취지 위반. 기각.

---

## 10. 아카이빙 (검수 §B-5)

### 10.1 저장 규칙

**매월 첫 영업일 (월경계 트리거일 · § 7.1) 에 §7.2 절차 8 로 저장:**

| 대상 | 경로 | 규칙 |
|---|---|---|
| 마스터 파일 원본 | `archive/master/YYYY-MM.mst.zip` | § 5.1 다운로드 결과를 복사 (덮어쓰기 없음 · 이미 있으면 skip) |
| 팩터 스냅샷 | `archive/factors/YYYY-MM.json` | § 6 스코어링 결과 · `cache/factors/latest.json` 과 동일한 스키마 |
| 재무 스냅샷 | `archive/fundamentals-raw/YYYY-MM/<ticker>.json` | 유니버스에 든 종목만 · `cache/fundamentals-raw/<ticker>.json` 복사 |

**용량 · 보존:**
- 마스터 파일: 116KB/월 · **연 1.4MB** (검수 §B-5).
- 팩터 스냅샷: ~50KB/월 (KOSPI100 기준).
- 재무 스냅샷: ~5KB × 100 = 500KB/월.
- 총 **연 24MB 미만** — 무기한 보존 감내.

### 10.2 실행 규약

- **저장 실패는 계획 편성을 막지 않는다** — 아카이빙은 부수 효과 · 팩터 스코어링 결과가 우선.
- 저장 실패 시 `warnings[]` 에 `severity: 'warn'` 로 기록 (신규 code 는 만들지 않음 — 기존 `CORE_MASTER_STALE` 재사용).
- 원자적 쓰기: `archive/**` 는 `.tmp` → `rename` 패턴 (`engine/state.mjs` 의 `writeJSON` 재사용).

### 10.3 미래 백테스트가 소비하는 방식 (참고 · ③ 은 구현 대상 아님)

- 백테스트가 특정 월의 `archive/master/YYYY-MM.mst.zip` + `archive/factors/YYYY-MM.json` 를 그 시점의 유니버스·팩터로 사용.
- `archive/fundamentals-raw/YYYY-MM/` 가 look-ahead 를 줄인다 (그 시점에 알려져 있던 재무).
- **③ 이 아카이빙하지 않으면 1년 뒤에도 백테스트 불가** — 검수 §B-5 결론.

---

## 11. 검증 시나리오

### 11.1 `test-gate.mjs` 신규 케이스

**모든 테스트는 `await check(...)` 로 부른다** — CLAUDE.md 함정.

| # | 케이스 | 잠글 코드 지점 | 기대 |
|---|---|---|---|
| G-M1 | 마스터 파일 자기검증 성공 시 파싱 결과 반환 (§5.3) | 팩터 스코어링 스크립트 · `parseMasterFile` 순수 함수 | K100=100·K50=50 일 때 `tickers` 배열 반환 |
| G-M2 | 마스터 파일 자기검증 실패 시 fail-closed (§5.3) | 같음 · `parseMasterFile` | K100≠100 → `CORE_MASTER_STALE` warning + null 반환 |
| G-M3 | 팩터 스코어링 결정론 (§6.3) | `computeFactorScores` 순수 함수 | 같은 입력 두 번 실행 · 결과 동일 · 티커 tie-breaker 오름차순 |
| G-M4 | `holdingDays > 5` 룰 코어 예외 (§8) | `rollover-lines.mjs:178` | `capitalBucket==='core'` · `holdingDays===30` · `pnlPct===-1` → eodExit 예약 없음 |
| G-M5 | 같은 조건 · `capitalBucket==='satellite'` → eodExit 예약 있음 | 같음 | 정합 |
| G-M6 | 같은 조건 · `capitalBucket===null` (옛 포지션) → eodExit 예약 있음 (② §6.2 정합) | 같음 | 정합 |
| G-M7 | 월경계 트리거 판정 정확 (§7.1) | `isMonthlyTriggerDay` 순수 함수 | 2026-08-03 (첫 영업일 · 8/1 토·2 일) → true · 2026-08-04 → false |
| G-M8 | 임시공휴일 흡수 (§7.1) | 같음 · `HOLIDAYS` set mock | 임시공휴일 등록 시 그 다음 거래일이 첫 영업일로 판정 |
| G-M9 | `apply-plan` 이 트리거일 아닌 날 코어 후보 거부 (§7.3) | `apply-plan.mjs::validateMonthlyTrigger` | exit 1 |
| G-M10 | 강제 리밸런싱 플래그 시 트리거일 아니어도 통과 (§7.4) | 같음 + build-plan 강제 트리거 | `capitalPlan.forcedRebalance===true` · `CORE_FORCED_REBALANCE` warning · `state/rebalance-request.json` 삭제 확인 |
| G-M11 | `warnings[]` 에 `CORE_FORCED_REBALANCE` 화이트리스트 통과 (§4.3) | `apply-plan.mjs::validateWarnings` | 통과 · 알 수 없는 code 는 거부 |
| G-M12 | 아카이빙 저장 · 원자적 쓰기 (§10) | `archiveMonthly` 헬퍼 | `archive/master/YYYY-MM.mst.zip` 존재 · `.tmp` 남지 않음 |
| G-M13 | 아카이빙 저장 실패 시 계획 편성은 계속 (§10.2) | 같음 · fs mock 으로 실패 유도 | 계획 파일은 저장됨 · warning 만 기록 |
| G-M14 | 월중 배율 축소 시 팩터 하위 순 선정 (§9.3) | `selectShrinkTargets` 순수 함수 | `factorRank` 내림차순 정합 |
| G-M15 | 팩터 결측 종목은 유니버스에서 제외 (§6.1) | `computeFactorScores` | `roe===null` 종목 → `factorScore` 미할당 · `topN` 후보에 없음 |
| G-M16 | `DOWNTREND` 3중 게이트 우회 없음 확증 (CLAUDE.md 운영규칙 3) | `build-plan.mjs` 매일 실행 흐름 | 월경계 트리거일이라도 `regime === 'DOWNTREND'` 이면 코어 후보 0건 |
| G-M17 | `lastPriceAt` 이 오늘 08:30 이전이면 stale 로 판정 (§2.2) | ② §11-B-1 세 조건 AND · `computeCoreReservedByHoldings` | KIS 재조회 발동 · `CORE_QUOTE_STALE` warning |
| G-M18 | 마스터 파일 다운로드 타임아웃 (§5.1) | 팩터 스코어링 스크립트 진입점 | `httpTimeoutMs('MASTER_DOWNLOAD_TIMEOUT_MS', 30_000)` 발동 · 이전 파일 있으면 사용 · 없으면 사이클 skip |

### 11.2 드라이런 회귀

**`STOCK_ROOT` 를 임시 디렉터리로 돌린다** — CLAUDE.md 함정.

```
1. 빈 데이터 루트 + 월 첫 영업일 시뮬레이션
   → 마스터 파일 다운로드 · 파싱 · K100=100 자기검증 통과
   → 팩터 스코어링 · 상위 10 선정
   → cache/factors/latest.json 저장 · monthKey=이번 달
   → archive/master/YYYY-MM.mst.zip · archive/factors/YYYY-MM.json 저장 확인
   → build-plan 이 capitalPlan.coreNewEntryCapKRW 안에서 코어 후보 10건 편성

2. 월 중간일 (트리거 아님)
   → cache/factors/latest.json 그대로 사용 · monthKey 검증 통과
   → build-plan 이 새 코어 후보 편성 안 함 (§11-D-1 계약)
   → apply-plan 통과

3. 마스터 파일 다운로드 실패 (mock)
   → warnings[] 에 CORE_MASTER_STALE
   → 이전 파일 있음 → 그것 사용 · 코어 편성 계속
   → 이전 파일 없음 → 사이클 skip · candidates 중 코어 0건 · 새틀라이트는 정상 편성

4. holdingDays > 5 코어 예외
   → state/positions.dryrun.json 에 capitalBucket='core' · holdingDays=30 · pnlPct=-1 인 포지션 삽입
   → rollover-lines.mjs --dry-run 실행 → eodExit 예약 없음 확증
   → capitalBucket='satellite' 로 바꾸고 재실행 → eodExit 예약 있음

5. 강제 리밸런싱
   → state/rebalance-request.json 생성 (triggerNextBuildPlan=true)
   → 월 중간일에 build-plan 실행 → 강제 트리거 발동
   → CORE_FORCED_REBALANCE warning · rebalance-request.json 삭제 확인
   → apply-plan 통과 (§7.3 예외)

6. 월중 배율 (DOWNTREND 전환 시뮬레이션)
   → 국면을 UPTREND → DOWNTREND 로 강제 (regime.json 편집)
   → 데몬 tick 실행 → coreExposureCap 이 절반 (배율 0.5)
   → 축소 매도가 팩터 하위 순으로 나감 (계측 로그 확인)
   → log/monthly-track/YYYY-MM.json 에 배율 전환 · 매매 기록 확증
```

### 11.3 `supabase-selftest.mjs`

`postgres_changes` 3종 그대로 · `replica identity full` 미부여 확증.

### 11.4 수동 확인 (개발자)

- ` 실측 미제 U-1~U-5 를 실제 관측` 하고 결과를 스펙 §5.4 · §7.2 · § 5.5 에 반영.
- KOSPI100 재무 수집 시간 실측 (이론 12.5분).
- 월경계 트리거일 build-plan 이 08:50 전에 끝나는가.

---

## 12. 배정

| 작업 | 담당 에이전트 | 비고 |
|---|---|---|
| 마이그레이션 SQL (`0016_monthly_track.sql`) | `trading-engineer` | schema_version → 16 만. 컬럼 신설 없음 (§3.1) |
| 마스터 파일 조달·파싱·자기검증 (§5) | `trading-engineer` | 새 아웃바운드 fetch — 타임아웃 필수 · cp949 디코드 · KIS limiter 무관 |
| 팩터 스코어링 (§6) | `trading-engineer` | 순수 함수화 (`computeFactorScores`) · 결정론 필수 · test-gate G-M3 |
| `build-plan.mjs` — 월경계 트리거 통합 (§7) | `trading-engineer` | `maybeMonthlyCoreRefresh` 헬퍼 · § 7.2 절차 · pid lock 재사용 |
| `apply-plan.mjs` — 월경계 트리거 게이트 검증 (§7.3) | `trading-engineer` | `validateMonthlyTrigger` 신규 · `warnings[]` code 화이트리스트 확장 (§4.3) |
| `rollover-lines.mjs:178` — 코어 예외 분기 (§8) | `trading-engineer` | **⚠️ 리스크 로직** · code-reviewer 필수 |
| `engine/daemon.mjs:834~838` — `lastPriceAt` 저장 (§2.2) | `trading-engineer` | 세 줄 개정 · ② §11-B-1 세 조건 AND 로 강화 |
| 월중 배율 축소 로직 (§9) | `trading-engineer` | `selectShrinkTargets` · 팩터 하위 순 · 계측 로그 append |
| 아카이빙 (§10) | `trading-engineer` | 부수 효과 · 실패해도 계획 편성 계속 |
| 강제 리밸런싱 (§7.4) | `trading-engineer` | `state/rebalance-request.json` 소비 · GUI 신설은 별도 |
| `test-gate.mjs` — G-M1~G-M18 (§11.1) | `trading-engineer` | 전부 `await check(...)` |
| GUI *"코어 즉시 재편성"* 버튼 | `dashboard-designer` | ④ 스펙과 함께 · ③ 마감 시점에는 SQL 로 대체 (개발자 임시 경로) |
| 구현 리뷰 | `code-reviewer` | **§4.5 (코어 손절폭) · §6 (결정론·정규화) · §7.3 (트리거 게이트) · §8 (holdingDays 코어 예외 — ⚠️ 리스크) · §9.3 (축소 종목 선정) · §11-D-0~D-4 계약 준수** |
| 커밋·배포 | `git-release-manager` | 사용자 요청 시 |

### 이번 스펙이 손대지 않는 것 (배정 없음)

- `strategies` 테이블 확장 (§2.3) → ④
- GUI 팩터 스코어 확인 화면 → ④
- 다전략 활성화 로직 → ④
- 일간 전략 (터틀 등) → ⑤
- 백테스트 엔진 (§10.3) → 미래 스펙

---

## 13. 검증 방법 (스펙 종결 요건)

1. `test-gate.mjs` 가 G-M1~G-M18 전부 ✅
2. 드라이런 회귀 6단계 (§11.2) 통과
3. `apply-plan.mjs` 가 §7.3 검증을 통과·거부 케이스 모두 확인
4. `supabase-selftest.mjs` — `postgres_changes` 3종 유지
5. **실측 미제 U-1~U-5 결과가 스펙에 반영됨** (구현 착수 시 개발자가 실측 → 스펙 개정)
6. 한 달 관측 — 월경계 트리거가 자연 발동 · 배율 전환 계측 로그 채워짐
7. 데몬 24시간 드라이런 (사용자 파티션) — 월중 배율 적용이 안정적
8. 아카이브가 매월 채워짐 · 원자적 쓰기 확증

---

## 14. 리뷰어에게

### 필수 확인

- **§0.3 인터페이스 계약 매핑** — ② §11-D-1·D-2·D-3·D-4·D-0·§12 6 조항이 ③ 안에서 실제로 잠기는가? 하나라도 서술만 있으면 ② 3회차와 같은 함정을 반복한다.
- **§2.2 `lastPriceAt` 신설** — ② §11-B-1 "남는 미지" 를 실제로 잡는 방식이 정합인가? `daemon.mjs:834~838` 세 줄 개정이 다른 경로 (예: `rollover-lines`) 를 깨지 않는가?
- **§4.5 코어 손절폭 (-8%)** — 안전 방향에서 정합인가? 카탈로그 §1.1 은 값을 미정으로 남겼다.
- **§6.2 정규화 · 가중합** — percentile rank 채택이 결정론적이고 이상치 저항적인가? 가중치 초기값 (가치 0.20 · 수익성 0.25 · 성장 0.20 · 안정성 0.15 · 모멘텀 0.20) 이 근거 있는가?
- **§6.4 상위 N = 10** — 자금 배분·유니버스 크기와 정합인가?
- **§7.1 트리거 판정** — 임시공휴일 뒤늦은 등록 시나리오 (U-5) 가 강제 리밸런싱 (§7.4) 로 실제로 대비되는가?
- **§7.2 실행 순서** — 월경계 트리거일 build-plan 이 08:50 데몬 START 게이트 이전에 끝나는가? U-4 실측 결과가 초과하면 어떻게 대응하는가?
- **§7.3 apply-plan 검증** — ② §11-D-1 계약을 실제로 잠그는가? `capitalPlan.forcedRebalance` 예외가 우회 경로가 되지 않는가?
- **§7.4 안 B 채택 근거** — 파일 하나 신설이 감내 가능한가? GUI 파일 소비 후 삭제가 원자적인가?
- **§8 `holdingDays > 5` 코어 예외 (⚠️ 리스크 로직)** — 손절 우선 원칙을 흔들지 않는가? `capitalBucket === null` 옛 포지션이 그대로 룰에 걸리는 것이 안전 방향인가 (② §6.2 정합)?
- **§9.1 CORRECTION 배율 1.0** — 낮추지 않은 결정이 정합인가? 검수 §2.6 은 스펙 판단으로 남겼다.
- **§9.3 축소 대상 팩터 하위 순** — 손실 큰 순·균등 비례를 기각한 근거가 정합인가?
- **§10 아카이빙 실패 fail-open** — 계획 편성이 계속되는 것이 안전 방향인가? (아카이빙 실패 = 미래 백테스트 자산 유실이지 현재 매매 손실 없음)

### 실측 미제 확인

- U-1 마스터 파일 갱신 주기 → 스펙 §5.5 임계 (15일) 확정 근거
- U-2 KOSPI200 섹터 코드 붙은 종목 201개 이유 → 팩터 스코어링에 영향 있는지
- U-3 재무 API 호출 수 6건 (초안 실측 확정) → 검수 §2.6 · 카탈로그 §1.1 5건 표기 정정
- U-4 KOSPI100 재무 수집 실측 시간 → §5.4 확정
- U-5 마스터 파일 다운로드 실패 확률 → §5.5 fail-closed 발동 빈도 예측

### 과잉 설계로 지적할 자리

- ⚠️ **팩터 5축 전부 사용** — 카탈로그 §1.1 이 3축 (가치·수익성·모멘텀) 만 명시했는데 5축으로 늘렸다. 근거: 재무 스냅샷에 성장·안정성이 이미 있어 저장 비용 없이 정보량이 는다. 안정성 (부채비율) 은 리스크 축이라 코어 취지와 정합.
- ⚠️ **`strategyKey === 'core-monthly-factor'` 고정 상수** — "④ 를 기다려 다전략으로 만들면 되지 않나?" 에 답: ② §4.3 이 `strategyKey` 를 필수로 요구한다 · ③ 마감 시점에도 값이 있어야 한다.
- ⚠️ **`log/monthly-track/YYYY-MM.json` 계측 로그** — "왜 지금 만드나?" 에 답: 왕복 상한 없이 배율을 켰으므로 (D-9 · 카탈로그 §1.1 명시) 실측 데이터가 없으면 상한을 넣을 근거가 없다.

### shrink/yagni 로 잘못 지적하면 안 되는 자리

- **§5.3 자기검증** — 없으면 KIS 포맷 변경이 조용히 지나가 팩터 스코어가 근거 없이 계산된다.
- **§5.5 마스터 파일 fail-closed** — ② §11-B-1-fc 와 같은 방향. 부분 편성이 안전 방향 위반이다.
- **§7.3 트리거 게이트 검증** — 없으면 daily build-plan 이 매일 새 코어를 열어 회전율 상승 · ② §11-B-2 완화 근거 무너짐.
- **§8 코어 예외 분기 (⚠️ 리스크 로직)** — 없으면 월간이 성립하지 않는다 (검수 §2.6 · 카탈로그 §4-2 명시).
- **§9.2 계측 로그** — 왕복 상한 필요성 판단의 유일한 근거.
- **§10 아카이빙** — 검수 §B-5 결론: *"지금 안 하면 1년 뒤에도 백테스트 불가."*
- **§2.2 `lastPriceAt`** — ② §11-B-1 "17시간+ 갭 시나리오" (남는 미지) 를 실제로 잡는 유일한 방법.

---

## 15. 이 스펙이 만들지 않는 것 (다음 스펙 몫)

- **`strategies` 테이블 `horizon` 컬럼** — ④
- **GUI 팩터 스코어 확인·편집 화면** — ④
- **GUI *"코어 즉시 재편성"* 버튼** — ④ (③ 마감 시점에는 개발자 SQL 로 대체 · 임시 파일 편집)
- **다전략 활성화 로직 (`resolveActiveStrategy` 복수화)** — ④
- **일간 전략 (터틀·LW·ORB·볼린저·RSI2·MACD·골든크로스)** — ⑤
- **백테스트 엔진** — 미래 스펙 (③ 은 아카이빙만)
- **섹터 중립화·섹터 분산 팩터** — ③ 미래 개정 (§6.2 stub)

---

## 면책

이 문서는 투자 자문이 아니다. 여기 실린 팩터·유니버스·배율·손절폭의 어떤 값도 수익을 보장하지 않으며,
모의투자 성과는 실거래를 보장하지 않는다.
