# 스펙 ③ — 월간 트랙 (팩터 스코어링 · 고정 유니버스 · 월경계 트리거 · 아카이빙)

**상태:** `종결` (2026-09-01 아카이브) — 스펙 5회차 개정 완료 · 구현 완료 · `code-reviewer` **3회차 차단 0건 통과** · 커밋 `9d8986f`(1차 구현) + `ecf45e1`(리뷰 차단 8건 대응). 리뷰 경과: 1회차 차단 7 · 권고 7 반환(§16) → 5회차 개정(§17)으로 B4·B6 확정 → 2회차 차단 1(단계 B 재시도 창 게이트) → 3회차 **차단 0.** 검증: `test-gate` 269건 / 실패 0 · `test-supabase-mirror` 419건 / 0 실패 · GUI 빌드 2종. **미완 1건:** §9 월중 배율 축소 매도 미배선 — 백로그 Y-2 (리뷰어가 "멈춘 판단이 옳다"로 판정).
**작성:** 2026-08-30 (1회차 초안) · **개정:** 2026-08-30 (리뷰 1회차 차단 5 + 권고 3 반영 · 2회차) · **재개정:** 2026-08-30 (리뷰 2회차 차단 7 + 권고 3 반영 · 3회차 · `trading-planner` 담당) · **4회차 표적 개정:** 2026-08-31 (② 구현 리뷰가 남긴 §16.3 5건 봉합 · `trading-planner` 담당) · **5회차 개정:** 2026-09-01 (구현 리뷰 1회차 차단 대응 · `trading-planner` 담당 · **§17**)

---

**개정 요약 (5회차 · 2026-09-01 — `trading-planner` · 리뷰 1회차 차단 대응):**

**한 문장:** 무거운 KIS 축(마스터 조달 + 재무 수집 34.6분 + 팩터 계산)을 **장전 창에서 장후 창으로 옮긴다.** 이 하나가 B4(데몬 START 겹침)·B5(락 상한)·B1(모멘텀 원천 조달 시점)을 동시에 닫는다.

| # | 결정 | 반영 지점 |
|---|---|---|
| **B4** | **(a)+(b) 둘 다 아닌 (c) 채택 — 시간대 분리.** 코어 스냅샷 편성을 **전 거래일 장후**로 옮겨 08:50 겹침을 구조적으로 제거. **유니버스는 KOSPI50 으로 강등하지 않는다** (99 유지). (a) `checkStartBlocked` 편성 락 검사는 **2차 방어로 함께 넣되 "지연 재시도" 규약**을 붙여 08:50 차단이 그날 감시 0 으로 굳지 않게 한다 | **§7.2 재작성 (2단계 분리)** · **§7.6 신설** |
| **B5** | `BUILD_PLAN_LOCK_MAX_AGE_MS` = **15분** · **진행 중 mtime touch 필수** (throttle 60초 · 호출 지점 3곳 명시). 상한을 실측 위로 올리는 대신 내린다 — touch 가 정상 실행을 지켜 주므로 상한의 유일한 목적은 **pid 재사용 방어**이고, 짧을수록 stale 복구가 빠르다 | **§0.4 재작성** |
| **B6** | **§7.3 을 고친다** (§7.5 가 아니라). 트리거 게이트를 "그 달의 첫 거래일" 1일에서 **"그 달의 1~5번째 거래일"(재시도 창)** 으로 넓히고, apply-plan 이 `cache/factors/latest.json` 과 **대조**해 검증한다. 새 warning code·새 계획 필드 **0건** | **§7.1·§7.3·§7.5 재작성** |
| **B2** | fail-closed 임계 = **`scoredCount / universeSize ≥ 0.70` AND `scoredCount ≥ 30`.** 미달 시 코어 0건 + **`CORE_FACTOR_STALE` (severity `block`)** 재사용 — 새 code 를 만들지 않는다 (화이트리스트 7종 유지) | **§6.6 신설 · §4.3 표 확장** |
| **B1** | 모멘텀 원천 조달 규약 확정 — **D 단일 창 100봉 · 종목당 KIS 1회 · 매일 장후** (Y-1 승인 사양). 겹치는 종목은 **기존 전체 계획(D250/W/M)이 이긴다** · 병합 `want = max(기존 D 길이, 100)` | **§6.1 확장** |
| P3 | **의도가 아니다. 그러나 ③ 에서 규칙을 넣지 않는다** — 백로그 Y-4 (④ 와 함께) | **§15 · 백로그 Y-4** |
| P6 | `HOLIDAYS` 연간 갱신 절차 고정 — **매년 12월 15일 이후 `test-gate` 가 FAIL** 로 강제. 미갱신 오판은 B6 의 5거래일 재시도 창이 흡수한다 | **§7.1 말미 · G-M32** |
| 신고 3·4·5 | `log/`→`logs/` · "100 종목"→**99** · `row[-228:]`→**227** | §9.2 · §5.4 · §5.2 |

---

**개정 요약 (4회차 · 2026-08-31 — `trading-planner` · ② §16.3 표적 봉합):**

3회차 승인 이후 **② 가 실제로 구현·리뷰·커밋되면서** (`2b95af9`) 리뷰 권고 4건 + 사후 승인 1건이 나왔다 (`docs/WORK-2026-08-26-strategy-engine-02-capital-structure.md` §16.3). 전부 **③ 이 코어 후보를 담는 순간 열리는 구멍**이라 ③ 착수 전에 스펙으로 닫는다. **표적 개정이다 — 3회차에서 승인된 §5·§6·§7.1·§7.2·§7.4·§8·§10·§11.2 는 손대지 않았다.**

| # | 지점 | 성격 | 4회차 결정 · 반영 지점 |
|---|---|---|---|
| **③-1** | `apply-plan.mjs:429`·`:435` ↔ `build-plan.mjs:513` | **차단 (money)** | **검증기와 배정기가 서로 다른 상한을 본다.** 검증기는 `coreExposureCapKRW`, 배정기는 더 좁은 `coreNewEntryCapKRW`. ③ 이 코어 후보를 담으면 LLM 경로가 **`기보유 코어 + 신규 코어 > 상한`** 계획을 통과시킨다(이중 계상). → **§7.3.1 신설** — 검증을 `coreNewEntryCapKRW` 로 좁히고, `caps` 유한성 배열에 그 필드를 **추가**한다(빠뜨리면 `coreSum > NaN` 이 항상 false 라 조용히 fail-open). 경계 3종(`coreCycleSkipped`·`unsetFallback`·`CORE_NEW_ENTRY_BLOCKED`) 이 모순 없이 맞물림을 §7.3.1 에 명시. test-gate **G-M24·G-M25** 신설 |
| **③-2** | `.claude/agents/trade-strategist.md:42~44` | **차단 (guess)** | 미설정 fallback 의 `coreReservedByHoldings: 0` 은 **코어 보유 0 일 때만 참**이다 — ③ 이후엔 노출 과소 계상 = fail-open. ②§16.3 권고("초안 없으면 계획 금지")는 **채택하지 않았다** — 그 프롬프트가 초안 부재 시의 유일한 안전망이라 무조건 거부는 브리핑 재개일에 계획을 통째로 막는다. 대신 **fallback 이 참인 전제 두 개를 명시 조건으로 승격**했다 (코어 보유 0건 **AND** `settings` 미설정 · 하나라도 거짓이면 계획 금지). 함께 발견한 **warnings 재구성 결함**(초안의 `CORE_CYCLE_SKIPPED` 등을 LLM 이 버리면 ② §7-A 양방향 정합에 걸려 계획이 거부된다)도 같은 문단에서 닫는다. → **§4.6 신설 · 개정 문구를 원문 그대로 확정** |
| **③-3** | `build-plan.mjs:578` pid lock 비대칭 | 확인만 | **3회차 §0.4 (안 A) 가 이미 닫았다 — 다시 열지 않는다.** 4회차 재확인: 안 A 는 build-plan 만 자기 락을 쓰고 **데몬·재배치는 build-plan 을 확인하지 않으므로 데몬 기동이 막히는 경로가 없다** → ②§16.3 의 *"데몬 기동을 fail-closed 로 막는 것은 오답"* 우려를 만족한다. → **§0.4 말미에 한 줄 추가** |
| **③-4** | ② §4.3-D · ② §9-B | 문서 정합 | **② 문서를 직접 고쳤다** (이 개정에서 처리 완료). (a) `CORE_NEW_ENTRY_BLOCKED` 조건을 코드(`build-plan.mjs:671~674`)에 맞춰 3항으로 — 코드가 옳다. (b) `regimeMultiplier` 잠정표 → **확정표.** 실측 `build-plan.mjs:327` 값이 ③ §9.1 표와 **일치해 코드 변경이 없다** · 미지 국면 fold(0.5)를 문서화 → **§9.1 에 실측 대조 블록 추가** |
| **③-5** | `.claude/agents/trade-strategist.md` | **사후 승인** | ② 구현 때 `trading-engineer` 가 고친 프롬프트(§13 상 `trading-planner` 배정)를 기획자가 검토했다. **판정: 사후 승인 (조건부).** ② §4.3·§7-A·§7-B 계약과 정합하고 되돌리면 LLM 경로가 깨진다. 다만 **결함 2건**(③-2 의 fail-open 전제 · warnings 재구성)이 남아 ③-2 개정으로 함께 닫는 것을 승인 조건으로 단다. → **§4.6.1 에 판정 원문** |

---

**개정 요약 (리뷰 2회차 대비 · 3회차 개정 — `trading-planner`):**

리뷰 2회차 판정은 **차단 7 · 권고 3 · 승인 불가**. 리뷰어 결론 인용: *"3회차 개정을 오케스트레이터가 직접 수행하지 마라 — `trading-planner` 에게 넘긴다."* CLAUDE.md 함정 *"직전 세션에 오케스트레이터가 §11-B 를 직접 편집한 게 문제 셋을 냈다"* 가 스펙 ③ 2회차에서 재실현된 결과다 (필드명·참조번호 4건 어긋남 + 논리 결함 3건). 3회차는 `trading-planner` 가 실측 대조를 엄격히 하고 §절 간 정합 (필드명·참조번호·화이트리스트) 을 신중히 잠근다.

| # | 판정 | 유형 | 반영 지점 |
|---|---|---|---|
| C1 | `build-plan pid lock 획득/해제 API 부재` — §7.2 절차 1·12·§7.4 가 존재하지 않는 락 획득/해제를 지시. ② §5.1-0 은 단방향 검사 (`runningDaemonPid`·`runningRolloverPid`) 이지 획득/해제 API 가 없다 | 차단 (guess) | **§7.2 절차 1·12 재작성 · §7.4 정합 · §0.3 표 추가 행** · **안 A 채택** (`engine/daemonPid.mjs` 에 `runningBuildPlanPid`·`acquireBuildPlanLock` 신설 · CLAUDE.md 확정 "pid 판독 유일 소유자 규약" 대로 **사본 없이 이 파일에 신설**) · 실측: `engine/daemonPid.mjs` L44~113 의 `acquireRolloverLock` 구조 · L57 `runningDaemonPid` 시그니처 |
| C2 | §10.1 "§7.2 절차 8 로 저장" 이 실제로는 절차 10 | 차단 (guess) | §10.1 "§7.2 절차 10 으로 저장" 으로 정정 (§7.2 12절차 재대조 — 절차 8 은 "상위 N 선정" · 절차 10 이 아카이빙) |
| C3 | §7.2 L523 "절차 3~5 는 시간이 든다" 가 실제로는 절차 6 | 차단 (guess) | §7.2 본문 정정 — 절차 6 (재무 스냅샷 확보 · KIS 600회 · 이론 12.5분) 이 시간 축임을 명시 · 절차 3·4·5 는 µs 또는 다운로드 30초임을 재명시 |
| C4 | §14 실측 미제 확인 목록에 U-3 잔존 (§1 표는 삭제 완료) | 차단 (guess) | §14 U-3 항목 삭제 · 대신 D-15 로 확정됐음을 §14 안내에 한 줄 명시 |
| C5 | `capitalPlan.forcedRebalance` 신설 필드가 §4.1 스키마 예시에 부재 | 차단 (atomic) | §4.1 스키마 예시에 `forcedRebalance` (boolean · optional) 명시 · **② 후속 개정 불필요** (실측: ② §7-A 검증은 capitalPlan 의 unknown 필드를 거부하지 않고 정의된 필드의 존재·값만 검증 · `docs/WORK-2026-08-26-strategy-engine-02-capital-structure.md:629~666` L629~L666) · ② §4.3-D 말단이 이미 "③·④·⑤ 가 필요한 code 를 추가할 수 있다" 로 화이트리스트 확장을 허용 (L445) |
| C6 | §4.3 화이트리스트 `CORE_MASTER_STALE` severity 가 `warn` 만 명시 · §5.5 는 15일 초과 시 `block` 격상하지만 apply-plan 동작 미명시 | 차단 (atomic) | §4.3 표 severity 열을 `warn (기본) / block (15일 초과 · §5.5 격상)` 로 병기 · **§5.5·§7.3 에 block 격상 시 apply-plan 은 통과 (경고 · 사용자 카톡 알림) · 계획 자체는 거부하지 않음** 명시 (안 (b) 채택 근거: 마스터 파일 stale 은 유니버스 조달 축이고, 신규 편성은 이미 없으며(`§5.5`), 새틀라이트는 정상 진행돼야 한다 — 계획 거부는 안전 축을 초과 반응) |
| C7 | 강제 리밸런싱 파일 소비 후 절차 4~6 실패 시 warnings 관측 불가 (파일 이미 삭제 · 절차 11 미도달) | 차단 (race) | §7.2 절차 2 를 재작성 — 파일 소비 그 자리에서 `capitalPlan.forcedRebalance = true` · `CORE_FORCED_REBALANCE` warning 을 **함께 표기** (실패 여부와 무관하게 소비 사실 기록). 절차 11 은 삭제 · 후속 실패 시 별도 warning (`CORE_MASTER_STALE`) 이 함께 실려 사용자가 "요청 발동 · 실패" 를 관측 가능. §7.4 정합 재작성. |
| R1 | §5.5 "이전 스냅샷 소비" 경로 서술 정합 — §5.5 는 마스터 실패 시 "신규 편성 없이 리턴" 만 명시하고 이전 스냅샷 소비를 안 짚음 | 권고 | §5.5 에 두 경로 분리 명시: (a) **다운로드/자기검증 실패 시** `cache/master/*.mst.zip` 이전 파일이 있고 나이 15일 이내면 그것으로 계속 편성 (재무 스냅샷 확보 절차 6 은 그대로 · `factors/latest.json` 도 그대로 유효) (b) 이전 파일이 없거나 15일 초과이면 신규 편성 없이 리턴 · `factors/latest.json` 은 그대로 유효해 §7.2 절차 3 의 트리거 아닌 날 리턴 경로와 동일하게 소비됨. 마스터 실패와 `factors/latest.json` 소비는 서로 다른 축임을 명시. |
| R2 | 12.5분 초과 시 대응책 미명시 (U-4 실측이 초과할 경우) | 권고 | §7.2 리뷰어 안내에 명시: 실측 편차가 08:50 게이트를 위협하면 **§5.4 유니버스 축소 (KOSPI50 로 임시 강등) 로 스펙 재개정 · 다른 대응책은 없음** (limiter 는 KIS 프로세스 단위라 낮출 여지 없음 · 병렬화는 KIS 예산 초과) |
| R3 | §8 `!== 'core'` 검사의 `null` 처리 명시 안 됨 | 권고 | §8 예시 코드 위에 한 줄 명시 — `null !== 'core'` → true → 룰 적용 (② §6.2 정합 · 옛 포지션은 새틀라이트로 취급). |
| B-1 | 조합 시나리오 (마스터 파일 실패 + 코어 lastPrice stale 동시 발생) 시 어느 축이 이기는지 명시 안 됨 | 검토 | **§5.5 에 조합 시나리오 명시 · 잠금**: ② §11-B-1-fc (`coreCycleSkipped=true`) 축이 먼저 이긴다 — `coreReservedByHoldings = null` 이 되면 §5.5 (a) 의 "재무 스냅샷 확보 절차 6 은 그대로" 가 무의미해지고 신규 편성은 어차피 못 한다. warnings 는 `CORE_CYCLE_SKIPPED` (② 소유 · block) + `CORE_MASTER_STALE` (③ 소유 · warn) 이 공존. `coreCycleSkipped` 는 `true`. ② §7-A 검증은 그대로 통과. |
**계열:** 전략 엔진 트랙 5단계 스펙 중 **③** (①=지표 계층 · ②=자금 구조 · ③=월간 트랙 · ④=다전략 구조 · ⑤=일간 전략)
**입력 문서:**
- [`../WORK-2026-08-26-strategy-catalog-review.md`](WORK-2026-08-26-strategy-catalog-review.md) §2.6 (월간 트랙 우선 착수) · §6 (5단계 분해 · 실측 미제 목록) · §B-5 (백테스트 제약 · 아카이빙)
- [`../TradingStrategy.md`](../TradingStrategy.md) §0 (제약표) · §1 (월간 전략) · §4-2 (전략 스위칭) · §4-3 (백테스트 · 아카이빙) · §4-4 (파라미터 원칙)
- [`WORK-2026-08-26-strategy-engine-02-capital-structure.md`](WORK-2026-08-26-strategy-engine-02-capital-structure.md) — **승인 완료 · 2026-08-30 아카이브** · §11-D-1 (월경계 트리거 게이트) · §11-D-2 (강제 리밸런싱 경로) · §11-B-1 (`pricePerTicker` 조회 규약) · §11-B-1-fc (사이클 fail-closed) · §12 (이관 항목 4건)
- [`../SystemDesign.md`](../SystemDesign.md) §4.3 (거래 범위 제한) · §5.2 (전략 스키마 · 진입 당시 전략 유지)
- [`../ARCHITECTURE.md`](../ARCHITECTURE.md) §4.1 (국면 파라미터) · §6 (리스크)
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
| ② §11-D-4 `warnings[]` code 확장 | **§4.3** (`CORE_FORCED_REBALANCE` · `CORE_MASTER_STALE` · `CORE_FACTOR_STALE` 화이트리스트 추가) |
| ② §11-D-0 `holdingDays > 5` 룰 코어 예외 | **§8** (`rollover-lines.mjs:178` 개정 · **⚠️ 리스크 로직**) |
| ② §12 `lastPriceAt` 이관 | **§4.2** (`positions.json` · `daemon.mjs:834~838` 세 줄 개정과 함께) |
| ② §5.1-0 pid lock 확장 (3회차 신설 · C1) | **§0.4 신설** (`engine/daemonPid.mjs` 에 `runningBuildPlanPid`·`acquireBuildPlanLock` 추가 · 재배치·데몬은 상대 검사 계약을 그대로 유지 — 비대칭 잔존 · §0.4 근거) |
| ② §7-B 코어 예산 상한 (§16.3 ③-1 · 4회차 신설) | **§7.3.1** (`apply-plan.mjs:422·429·435` 를 `coreNewEntryCapKRW` 로 좁힘 — ⚠️ money) |
| ② §16.3 ③-2·③-5 LLM 경로 fallback (4회차 신설) | **§4.6** (프롬프트 개정 문구 원문 확정 · §4.6.1 사후 승인 판정) |

### 0.4 pid lock 확장 (C1 · 안 A 채택)

**실측:** `engine/daemonPid.mjs` 는 세 함수를 소유한다 (L57 `runningDaemonPid` · L66~80 `runningRolloverPid` · L92~113 `acquireRolloverLock`). 재배치가 자기 pid 를 `state/rollover.pid` 에 쓰고, 데몬이 `runningRolloverPid()` 로 상대를 확인하는 **write-then-check** 규약이다 (파일 L86~87 주석 인용: *"쓰고 나서 상대를 확인하는 순서가 규칙이다"*).

**② §5.1-0 은 단방향 검사만 있다** — build-plan 이 `runningDaemonPid()`·`runningRolloverPid()` 를 확인해 존재하면 exit 1. **획득/해제할 락이 없다.** 2회차 개정은 이 사실을 놓치고 §7.2 절차 1·12·§7.4 에서 "pid lock 획득/해제" 를 지시했다.

**안 A 채택 근거:**
- CLAUDE.md 확정 결정: *"pid 락 판독의 소유자는 `engine/daemonPid.mjs` 하나다 — 사본을 만들지 마라"* (전에 세 벌이었던 함정 회피). 사본 없이 이 파일에 신설한다.
- 안 B (재배치·데몬이 build-plan pid 도 확인하는 대칭 관계) 는 스펙 ② 후속 개정을 요구한다. ② 는 승인 완료 상태 (`docs/WORK-2026-08-26-strategy-engine-02-capital-structure.md`) 라 후속 개정 부담이 크다.
- **비대칭이 남는 위험:** 재배치가 build-plan 을 인지하지 못한다. 그러나 재배치는 장후 (통상 15:40 이후) 실행되고 build-plan 은 장전 (08:30~08:50) 실행이라 **시간대가 겹치지 않는다.** 데몬은 build-plan 이 확인하지만, 그 반대 방향 (데몬이 build-plan 을 인지) 은 필요 없다 — build-plan 이 데몬 부재를 확증한 뒤 자기 락을 쓰기 때문. 데몬 자동 START 는 08:50 게이트 (CLAUDE.md) 라 08:50 이전 build-plan 은 데몬을 보지 못한다.
- **강제 리밸런싱 (§7.4) 이 장중 발동될 수 있는 경우가 위험 축이다** — 데몬이 이미 돌고 있으니 build-plan pid lock 획득 이전에 `runningDaemonPid()` 확인에서 exit 1 로 튕겨나간다 (C1 안 A 가 잡는다).

**신설 함수 (구현 지점 명시 — 개발자 위탁):**

```js
// engine/daemonPid.mjs 신설
const BUILD_PLAN_PID_FILE = 'build-plan.pid'

/** 5회차 확정 (B5). 근거는 아래 표. */
const BUILD_PLAN_LOCK_MAX_AGE_MS = 15 * 60 * 1000   // 15분
const BUILD_PLAN_LOCK_TOUCH_MS   = 60 * 1000        // 60초 (throttle)

export function runningBuildPlanPid() { /* livePid + 나이 상한 (현행 그대로) */ }

export function acquireBuildPlanLock() {
  // acquireRolloverLock 과 같은 write-then-check 규약
  // 자기 락을 먼저 쓰고 · runningDaemonPid()·runningRolloverPid() 확인
  // 상대가 있으면 자기 락 해제 후 throw
  // → { release, touch } 를 반환한다 (현행은 release 만 반환)
}
```

#### 0.4.1 락 상한·touch 확정 (B5 · 5회차)

**리뷰 차단 B5:** `BUILD_PLAN_LOCK_MAX_AGE_MS = 30분 < 실측 34.6분` 이라 **정상 실행이 30분 지점에서 스스로를 stale 로 만들고** 두 번째 편성이 락을 얻는다. 리뷰어가 제시한 두 조치 중 **touch 를 채택하고, 상한은 올리는 대신 내린다.**

| 항목 | 값 | 근거 |
|---|---|---|
| `BUILD_PLAN_LOCK_MAX_AGE_MS` | **15분** | touch 가 있으면 살아 있는 실행의 락 나이는 **항상 touch 주기 + 최장 무-touch 구간** 이내다. 최장 무-touch 구간은 마스터 다운로드 타임아웃 **30초**(§5.1)이므로 실사용 상한은 ~90초 — 15분은 그 10배다. 상한의 유일한 잔존 목적은 **pid 재사용 방어**이고, 이 값은 짧을수록 좋다. 편성이 죽은 뒤 남은 락이 §7.6 의 데몬 START 지연을 최대 15분까지 끌 수 있는데, 30분이면 그 최악값이 두 배가 된다 |
| `BUILD_PLAN_LOCK_TOUCH_MS` | **60초** | 나이 상한의 1/15. 파일 mtime 만 갱신하므로 비용이 없다 |
| touch 호출 지점 | **3곳** | (1) 재무 수집 루프의 **매 종목 직후** (종목당 21.0초 — 여기가 유일한 장구간이다) (2) 마스터 다운로드·파싱 직후 (3) 팩터 계산·아카이빙 직후 |
| touch 구현 | `utimesSync(file, now, now)` | **소유자 검사 필수** — 파일 내용의 pid 가 `process.pid` 일 때만 갱신한다. 남의 락을 touch 하면 그 락이 영원히 늙지 않는다 |
| touch 실패 | **무시 (로그만)** | 락 갱신 실패가 34.6분짜리 수집을 죽이면 안 된다. 실패가 이어지면 15분 뒤 stale 이 되는데, 그 방향은 fail-open 이고 CLAUDE.md 확정 규약과 같다 |

**test-gate:** G-M22 를 15분 기준으로 고치고, **G-M29**(touch 로 나이가 갱신돼 34.6분 실행이 stale 이 되지 않음)를 신설한다 (§11.1).

**규약 잠금 (§7.2 절차 정합):**
- **write-then-check 순서**: 편성이 자기 pid 파일을 먼저 쓴 뒤 데몬·재배치를 확인. 두 축이 "상대가 없다" 로 동시 판단하는 창을 없앤다 (L86~87 주석 인용 규약).
- **stale 자동 무시**: pid 생존 + 나이 상한. CLAUDE.md 확정: *"이 축에서 fail-closed 는 오답이다."*
- **release 는 `process.on('exit')` 훅**: `acquireRolloverLock` 규약 (파일 L104~111) 을 그대로 따른다.
- **락의 소비자가 둘로 늘었다 (5회차)** — 장전 `build-plan.mjs` 와 장후 `core-monthly.mjs`(§7.2 단계 A). **락 파일은 하나(`state/build-plan.pid`)를 공유한다** — 둘 다 KIS limiter 를 쓰고 `cache/factors/latest.json` 을 두고 경쟁하므로 서로 배타여야 한다. 파일을 나누면 그 배타성이 사라진다.

**개발자 위임 사항:** 실제 구현 (write-then-check 세부·에러 메시지·release 훅) 은 `trading-engineer` 가 `engine/daemonPid.mjs` L44~113 의 `acquireRolloverLock` 패턴을 그대로 참조해 작성한다.

> **5회차 갱신 (③-3 · B4).** 4회차의 *"데몬·재배치는 build-plan 락을 확인하지 않는다"* 비대칭은 **부분적으로 닫힌다.** 데몬 **자동 START 경로만** 이 락을 본다 (§7.6) — 그것도 fail-closed 가 아니라 **지연 재시도**로. `engine/daemon.mjs` 자체의 기동 경로와 `rollover-lines.mjs` 는 **그대로 이 락을 보지 않는다** (②§16.3 의 *"데몬 기동을 fail-closed 로 막는 것은 오답"* 유지). 잔존 겹침 창의 본체 대응은 §7.2 의 **시간대 분리**이고, §7.6 은 그 위의 2차 방어다.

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
  "capitalPlan": {
    /* ② 스키마 필드 그대로 · coreReservedByHoldings · coreNewEntryCapKRW · coreCycleSkipped · unsetFallback · regimeMaxPositions 등 */
    "forcedRebalance": false                // ← 신설 (③ · C5) · optional · true 이면 강제 리밸런싱 소비됨 (§7.2 절차 2 · §7.4)
    /* ② §7-A 화이트리스트 실측 (docs/WORK-2026-08-26-strategy-engine-02-capital-structure.md:629~666):
       capitalPlan 의 unknown 필드 거부 조항 없음 — 정의된 필드의 존재·값만 검증 · ② 후속 개정 불필요 */
  },
  "coreScoring": {                          // ← 신설 (③) · cache/factors/latest.json 의 같은 블록을 그대로 복사
    "asOfDate": "2026-07-31",              // 팩터 스코어를 **확정한 날** = 장후 편성일 (5회차 · §7.2 단계 A)
    "universe": "KOSPI100",                 // D-2 초기값
    "universeSize": 99,                     // 매매 가능 종목 수 (영숫자 단축코드 제외 · 신고 4)
    "scoredCount": 87,                      // ← 신설 (5회차 · B2) · 5축이 전부 채워져 실제 채점된 종목 수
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
| `CORE_MASTER_STALE` | `warn` (기본) · `block` (§5.5 격상 조건: 다운로드/자기검증 실패 **또는** 이전 파일 나이 15일 초과) | 마스터 파일 다운로드/자기검증 실패 · 이전 파일이 있어도 나이 15일 초과 시 (U-1 실측 후 임계 확정) | ③ |
| `CORE_FACTOR_STALE` | `warn` (기본) · `block` (5회차 격상 2조건: **㈎** 채점 커버리지 미달 §6.6 · **㈏** 재시도 창(그 달 1~5번째 거래일) 을 넘겨 그 달 코어 편성이 확정 실패 §7.5) | `cache/factors/latest.json` 이 이번 달 것이 아님 (월경계 편성 미실행·실패) · **또는 채점 커버리지 미달로 스냅샷을 만들지 못함 (§6.6 · B2)** | ③ |
| `CORE_FORCED_REBALANCE` | `info` | 사용자 강제 리밸런싱 소비 (§7.2 절차 2 · §7.4 · **파일 소비 그 자리에서 표기 · 후속 실패 여부 무관**) | ③ (② §11-D-2 이관) |

**severity `block` 격상 시 apply-plan 동작 (C6):** `CORE_MASTER_STALE` 이 `block` 이라도 **apply-plan 은 통과**한다. 계획 자체는 거부하지 않는다. 이유:
- 마스터 파일 stale 은 **유니버스 조달 축**이고, `coreCycleSkipped` (② §11-B-1-fc · 종목 시세 축) 와 실패 축이 다르다 (§5.3 표).
- §5.5 가 이미 "신규 편성 없이 리턴" 을 잠갔으므로 계획의 `candidates[]` 중 코어 후보는 어차피 0건이다 — apply-plan 이 거부하면 새틀라이트 편성까지 잃는다 (안전 축 초과 반응).
- `block` 은 **사용자 카톡 알림 축**이다 — 감시자·`daemon.mjs` 알림 경로가 `severity: 'block'` 인 warning 을 감지하면 사용자에게 카톡을 보낸다 (알림 트리거 실측은 개발자 위탁 · `dashboard-designer` 도 GUI/웹에서 시각 배너 표시).
- 안전 축은 §5.5 의 fail-closed (신규 편성 없음) 가 담당한다. `block` severity 는 관측 가시성을 위한 것이지 apply-plan 게이트가 아니다.

**`CORE_FACTOR_STALE` 의 `block` 도 같은 규약이다 (5회차).** 두 격상 조건(㈎ 채점 커버리지 미달 · ㈏ 재시도 창 소진) 모두에서 **코어 후보는 이미 0건**이고, 새틀라이트 편성은 정상 진행돼야 한다. 따라서 **apply-plan 은 통과**하고 `block` 은 카톡·배너 트리거로만 쓴다. 이 두 code 의 `block` 을 apply-plan 게이트로 승격하면 *"코어를 못 만든 날 새틀라이트까지 잃는다"* 는 같은 초과 반응이 된다.

**apply-plan 검증 확장:** ② §7-A 의 `warnings[].code` 화이트리스트 검사에 3종을 추가한다 (실측: `docs/WORK-2026-08-26-strategy-engine-02-capital-structure.md:445` — *"③·④·⑤ 가 필요한 code 를 추가할 수 있다. 화이트리스트는 스펙 개정 대상"*). 코드 지점: `apply-plan.mjs::validateWarnings`.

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

#### 4.5.1 **코어의 라인은 rollover 가 건드리지 않는다** (5회차 신설 · B3 인접 · ⚠️ `stoploss:`)

**제기된 질문 (개발자 · B3 을 닫으면서 남긴 기획자 판단 대상):** B3 은 `rollover-lines.mjs:209` 의 `pnlPct >= 0` 분기만 막았다. **`pnlPct >= 6` 분기(본전 상향)도 코어 손절선을 평단가(`pct: 0`)로 올린다.** 진입가 아래 리스크 예산을 깎는 축은 아니지만 **보유 기간을 깎는** 축이다 — §8 이 5일 룰을 코어에서 뺀 것과 같은 논리가 적용되는가?

**판정: (나) 코어 제외.** 다만 분기마다 조건을 흩뿌리지 않고 **하나의 선행 가드로 통합한다.**

**근거 — 새 리스크 판단이 아니라 §4.5 본문을 그대로 집행하는 것이다:**

1. **§4.5 는 코어의 청산 신호를 이미 열거했다** — *"익절: 폭 없음 — **월간 리밸런싱(팩터 탈락)이 청산 신호**"* · *"예외: 일일손실 청산 · 개별 손절선은 국면 무관하게 작동"*. 허용된 청산 경로는 **㈎ 월간 리밸런싱 탈락 ㈏ -8% 손절선 ㈐ 일일손실 청산** 셋뿐이다. **+6% 도달 시 본전 상향은 이 셋 중 무엇도 아니다** — `stopLoss` 필드를 쓰고 있을 뿐, 기능적으로는 **§4.5 가 "폭 없음" 으로 못 박은 익절 트리거**다.
2. **§4.5 는 "트레일링 없음" 도 못 박았다.** `pnlPct >= 6` 분기의 후반부가 하는 일이 정확히 **트레일링 활성화**다. 같은 분기 안에서 스펙이 금지한 두 가지가 함께 켜진다.
3. **월 단위 보유와 양립하지 않는다.** 본전 상향 뒤에는 **평단 대비 -0.1% 되돌림 한 번**에 청산된다. KOSPI 대형주가 한 달 안에 +6% 갔다가 진입가로 되돌아오는 것은 **정상 변동**이다. -8% 를 "며칠 안에 청산되지 않으려고" 넓게 잡은 §4.5 의 취지가 이 분기 하나로 무효가 된다.
4. **청산되면 그 달 안에 되살 수 없다 (③ 고유의 비대칭).** §7.3 게이트가 코어 신규 편성을 그 달 1~5번째 거래일로 제한하므로, **6번째 거래일 이후 본전 청산된 코어의 자금은 그 달 내내 논다** — 코어 예산이라 새틀라이트가 쓰지도 못한다(② 예산 분리). 일반 포지션의 조기 청산과 성격이 다르다.
5. **리스크 예산을 넘기지 않는다.** (나)를 택하면 "+6% 갔다가 -8% 로 떨어지는" 시나리오에서 손실이 0 이 아니라 -8% 가 된다. 그러나 **-8% 는 §4.5 가 이미 승인한 종목당 리스크 예산**이고(코어 1종목 = 자산의 약 4% → 자산 대비 **0.32%**), 일일손실 청산은 그대로 살아 있다. **승인된 예산을 기회적으로 줄이지 않는 것**이지 예산을 늘리는 것이 아니다.
6. **(다) 코어 전용 임계는 기각한다.** "+12% 에서만 본전" · "-4% 로만 상향" 같은 값은 **근거가 없다.** 카탈로그 §1.1 도 검수도 이 값을 다루지 않았다 — 스펙에 숫자를 지어 넣는 것은 이 프로젝트가 반복해서 밟은 함정이다.

**확정 규칙 (개발자가 그대로 옮긴다) — `scripts/rollover-lines.mjs::rollover(pos)`:**

```js
// (1) 종가 <= 손절선 → 익일 시초가 청산 예약  ← 현행 L169. **코어에도 그대로 적용된다.**
//     이것이 -8% 손절선이 실제로 발화하는 자리다. 절대로 코어를 빼지 마라.
// (2) 보유 5일 초과 룰                          ← 현행 L185. 코어 제외 (§8 · 이미 반영됨)

// (3) ★ 신설 — 위 두 조기 리턴 **뒤**, patch 체인 **앞**에 둔다.
if (pos.capitalBucket === 'core') {
  // 코어의 손절·익절 라인은 진입 시 확정된 값을 그대로 유지한다 (③ §4.5·§4.5.1).
  // 청산 경로는 셋뿐이다: 월간 리밸런싱 탈락 · -8% 손절선(위 (1)) · 일일손실 청산.
  // 국면 재계산·본전 상향·트레일링·익절 조정은 전부 이 셋 밖의 네 번째 경로다.
  return { ...pos, rolloverChanges: ['코어 — 라인 재배치 없음 (③ §4.5.1)'] }
}
```

- **위치가 규칙의 일부다.** L169(`STOP_BELOW_CLOSE`) **뒤**여야 한다. 앞에 두면 **코어의 손절선이 발화하지 않는다** — B3 보다 큰 사고다.
- **B3 이 L209 에 넣은 `pos.capitalBucket !== 'core' &&` 는 이 가드가 흡수하므로 제거한다.** 남겨 두면 같은 규칙의 소유자가 둘이 되고, 다음 사람이 한쪽만 고친다. **동작은 동일하다** — 검산(78,500 → 75,400)도 그대로 막힌다.
- `holdingDays` 증감은 이 함수 밖(호출자)이 한다 — **건드리지 않는다** (ARCHITECTURE §6.4 · 재배치는 하루 1회).
- `capitalBucket === null`(옛 포지션)은 이 가드에 걸리지 않는다 → **현행 룰 그대로.** ② §6.2 정합.

**인접 두 축 확인 (질문 그대로 답한다):**

| 축 | 이 결정의 영향 |
|---|---|
| **트레일링 활성화** (`pnlPct >= 6` 분기 후반) | 코어는 `planCoreCandidate` 가 `trailingStop` 을 만들지 않아 **오늘도 no-op** 이다. 가드가 그 경로를 **구조적으로** 닫는다 — §4.5 "트레일링 없음" 이 우연이 아니라 불변식이 된다 |
| **익절 두 분기** (`>= -2` · `else`) | 코어는 `takeProfit: []` 라 `pos.takeProfit?.[0]` 이 undefined → **오늘도 no-op**(리뷰 §16.5 신고 6 확인). 가드 뒤에는 **도달조차 하지 않는다.** ④ 가 코어에 `takeProfit` 을 주더라도 국면값이 덮어쓰지 못한다 — **오늘 no-op 인 것에 안전을 의존시키지 않는다** |

**얻는 불변식 (한 문장으로 검사 가능):** **"`capitalBucket === 'core'` 인 포지션의 `stopLoss`·`takeProfit`·`trailingStop` 은 rollover 전후로 값이 같다."** 세 군데 조건을 대조하는 대신 이 한 줄을 테스트한다.

**test-gate:** **G-M42**(코어 · `pnlPct = +7` · 손절선 **불변**(평단 상향 없음) · `trailingStop` 불변 · `rolloverChanges` 가 "라인 재배치 없음") · **G-M43**(같은 조건 · `capitalBucket === 'satellite'` → **본전 상향 발생** · `null` 옛 포지션도 발생 — 회귀 방지) · **G-M44**(⚠️ 코어 · 종가 ≤ 손절선 → `eodExit.reason === 'STOP_BELOW_CLOSE'` **여전히 예약된다** · 가드가 손절을 삼키지 않음을 잠근다).

### 4.6 LLM 경로 (`trade-strategist`) 프롬프트 개정 (③-2 · 4회차 신설)

**대상 파일:** `.claude/agents/trade-strategist.md` — "9. 자금 구조 (스펙 ②)" 절 (현행 L39~L44).

#### 4.6.1 사후 승인 판정 (③-5 · `trading-planner` 검토 결과)

② 구현 세션에서 `trading-engineer` 가 이 파일을 고쳤다. §13 상 이 행은 `trading-planner` 배정이므로 **절차상 월권**이나, 사용자 결정 (2026-08-31) 대로 되돌리지 않고 기획자가 사후 검토했다.

**대조 결과 (② 계약 ↔ 현행 프롬프트):**

| 검사 | 결과 |
|---|---|
| 후보 필수 2필드 (`capitalBucket`·`strategyKey`) 명시 | ✅ ② §7-B 와 일치 (`apply-plan.mjs:399·403`) |
| 최상위 필수 2블록 (`capitalPlan`·`warnings`) 명시 | ✅ ② §7-A 와 일치 |
| 미설정 fallback 13개 필드 | ✅ `validateCapitalPlan` 전 항목 통과 — `unsetFallback:true` 분기가 요구하는 `corePct+satellitePct===0` · `coreBudgetKRW===0` · `satelliteBudgetKRW===base` · `coreExposureCapKRW===0` · `regimeSatelliteCapKRW===base` (`apply-plan.mjs:310~322`) 를 모두 만족하고, `coreNewEntryCapKRW: 0` 은 `max(0, 0−0)` 산식(`:379~381`)과 일치 |
| `warnings[].code` 화이트리스트 4종 | ✅ ② §4.3-D 표와 문자 단위 일치 |
| 자기 검산 항목 (`budgetKRW` 합계 ≤ `baseEquityKRW` · 새틀라이트 합계 ≤ `regimeSatelliteCapKRW` · 후보 수 ≤ `regimeMaxPositions`) | ✅ ② 불변식 4 · §7-A 와 일치 |

**판정: 사후 승인 (조건부).** 내용이 ② 계약과 정합하고, 이 개정이 없었다면 `capitalPlan`·`warnings` 필수 승격이 브리핑 재개일에 LLM 계획을 통째로 거부시켰을 자리다. **승인 조건은 아래 두 결함을 ③ 이 함께 닫는 것**이다:

- **(결함 1 · ③-2)** `coreReservedByHoldings: 0` — 코어 보유가 0 일 때만 참인 값이 무조건 상수로 박혀 있다. ③ 이후 코어 보유가 생기면 **노출 과소 계상 = fail-open** (상한이 실제보다 넓어진다).
- **(결함 2 · 4회차 발견)** `warnings` 를 **LLM 이 재구성**하게 돼 있다 (미설정이면 `SETTINGS_UNSET` 1건, 아니면 `[]`). 초안이 실은 `CORE_CYCLE_SKIPPED`·`CORE_QUOTE_STALE`·`CORE_NEW_ENTRY_BLOCKED` 를 이미 담고 있을 수 있고, 그걸 버리면 ② §7-A 양방향 정합(`coreCycleSkipped===true` ↔ `CORE_CYCLE_SKIPPED` 정확히 1건 · `apply-plan.mjs:366~373`)에 걸려 **계획이 통째로 거부**된다. 방향은 fail-closed 라 돈은 잃지 않지만, 그날 매매가 통째로 멈춘다.

**절차 기록:** 이 승인은 ② 의 그 편집 1건에 한정한다. 앞으로도 이 파일은 `trading-planner` 소유다 (§13).

#### 4.6.2 채택 안 — 무조건 거부가 아니라 "전제의 명시화"

②§16.3 의 권고안은 *"초안이 없으면 계획을 만들지 않는다"* 였다. **채택하지 않는다.** 저울질:

| 축 | 무조건 거부 | **채택: 전제 명시화** |
|---|---|---|
| fail-open 봉합 | ✅ | ✅ (같은 수준 — 틀린 전제에서만 거부) |
| 초안 부재 시 안전망 | ❌ 브리핑 재개일에 `build-plan` 이 실패하거나 미실행이면 **계획 자체가 안 나온다** | ✅ 코어 보유 0 · 미설정이면 종전대로 동작 |
| 판단의 결정론성 | ✅ | ✅ (두 조건 모두 파일 읽기로 확정 — LLM 추정 없음) |

**핵심:** fallback 의 13개 값은 **두 전제가 참일 때만** 참이다 — (a) 코어 보유가 0건 (b) `settings` 의 코어/새틀라이트 비율이 미설정. 지금까지는 두 전제가 자동으로 참이었을 뿐이다. 전제를 조건으로 승격하면 fail-open 이 사라지고 안전망은 남는다.

**LLM 에게 코어 노출액을 계산시키지 않는 이유:** `Σ (qty × 시세)` 를 LLM 이 채우면 CLAUDE.md 운영규칙 1 (가격 추측 금지) 과 ② §11-B-1 의 세 조건 stale 판정 (③ §2.2) 을 동시에 우회한다. **계산은 `build-plan.mjs` 만 한다.**

#### 4.6.3 개정 문구 (원문 확정 — 그대로 붙여넣는다)

`.claude/agents/trade-strategist.md` 의 **L40·L42·L43·L44 를 아래 6개 불릿으로 교체**한다. L39 (머리 문단) 와 L41 (`strategyKey`) 은 그대로 둔다.

```markdown
   - `candidates[i].capitalBucket` — **네가 직접 만든 후보는 전부 `"satellite"` 다.** 월간 코어(`"core"`)는 `scripts/build-plan.mjs` 만 편성한다 — 초안에 코어 후보가 있으면 **그 원소를 값 그대로 복사**하고(숫자 하나도 고치지 않는다), 최상위 `coreScoring` 블록도 함께 옮긴다. **코어 후보를 네가 새로 만들지 않는다** — 팩터 점수를 네가 계산할 수 없고, `apply-plan.mjs`가 계획의 코어 후보를 `cache/factors/latest.json` 스냅샷과 **대조해서** 거부한다(스냅샷에 없는 티커·다른 달·이미 소비된 스냅샷).
   - `capitalPlan` — **직접 계산하지 말고 `scripts/build-plan.mjs`가 만든 초안의 블록을 통째로 옮긴다.** 필드를 지우거나 더하지 않는다(`forcedRebalance`가 있으면 그것도 그대로). 산식이 어긋나면 거부된다.
   - `warnings` — **초안이 있으면 초안의 배열을 원소 그대로 옮긴다.** 지우거나 새로 만들지 않는다 — `capitalPlan`의 값과 **양방향으로 맞물려 있어서**(예: `coreCycleSkipped: true` ↔ `CORE_CYCLE_SKIPPED` 정확히 1건) 하나만 빠져도 `apply-plan.mjs`가 계획 **전체를 거부**한다.
   - **초안(`build-plan.mjs` 출력)이 없을 때** — 아래 두 조건을 **직접 확인**한다. 추측하지 않는다.
     1. `state/positions.json`(드라이런은 `positions.dryrun.json`)에 `capitalBucket === "core"`인 포지션이 **한 건이라도 있는가?**
     2. `state/settings.json`의 `core_pct`·`satellite_pct` 중 **0이 아닌 값이 하나라도 있는가?**
   - **둘 중 하나라도 "예"이면 계획을 만들지 않는다.** 사용자에게 이렇게 알린다: *"코어 자금 구조가 활성 상태라 `capitalPlan`을 추정으로 채울 수 없다. `node --env-file=.env scripts/build-plan.mjs --candidates <후보.json>`를 먼저 실행해 초안을 만들어 달라."* **코어 노출액(`coreReservedByHoldings`)을 네가 계산하지 마라** — 보유 시세로 상한을 정하는 계산은 `build-plan.mjs`의 몫이고, 여기서 0을 넣으면 상한이 실제보다 넓어져 **이미 보유한 코어 위에 코어를 더 산다.**
   - **둘 다 "아니오"일 때만** 다음 값으로 채운다(미설정 모드):
     `{ baseEquityKRW: 총자산, corePct: 0, satellitePct: 0, coreBudgetKRW: 0, satelliteBudgetKRW: 총자산, regimeMultiplier: 1.0, coreExposureCapKRW: 0, regimeSatelliteCapKRW: 총자산, regimeMaxPositions: 국면 maxPositions, unsetFallback: true, coreReservedByHoldings: 0, coreNewEntryCapKRW: 0, coreCycleSkipped: false }`
     이때 `warnings`는 `[{ "code": "SETTINGS_UNSET", "severity": "info", "message": "코어/새틀라이트 비율 미설정 — 전 자금을 새틀라이트로 편성한다", "at": "<ISO 8601 UTC>" }]`. **`code`는 화이트리스트(`CORE_CYCLE_SKIPPED`·`CORE_QUOTE_STALE`·`CORE_NEW_ENTRY_BLOCKED`·`SETTINGS_UNSET`·`CORE_MASTER_STALE`·`CORE_FACTOR_STALE`·`CORE_FORCED_REBALANCE`)만 허용된다** — 새 코드를 지어내면 거부된다. 뒤 3종은 `build-plan.mjs`가 채우는 값이라 **네가 직접 만들 일은 없다.**
```

**적용 규약:**
- **한 글자도 바꾸지 않는다.** 문구 변경이 필요하면 `trading-engineer` 가 판단하지 말고 `trading-planner` 에게 되돌린다 (§13 소유권 · ③-5 재발 방지).
- 화이트리스트 7종은 §4.3 표와 **문자 단위로 같아야 한다** — 여기와 `apply-plan.mjs::validateWarnings` 와 §4.3 표, **세 곳이 함께** 갖는 규칙이다.
- 이 개정은 **③ 구현과 같은 커밋**에 들어간다. 먼저 넣으면 `CORE_MASTER_STALE` 3종이 아직 `apply-plan` 화이트리스트에 없어 계획이 거부될 수 있다.
- 조건 2 는 `engine/state.mjs::capitalPcts` (L173~191) 의 판정과 **일부러 다르다.** `capitalPcts` 는 이상값(예: 합계 140)을 미설정 모드로 접지만, 프롬프트 조건 2 는 **0 이 아닌 값이 보이면 무조건 거부**한다. LLM 이 "이 값이 유효한가" 를 판정하게 만들지 않으려는 것이고, 어긋나는 방향은 **거부(fail-closed)** 다. 실제 판정은 `build-plan.mjs` 가 `capitalPcts` 로 한다.

**남는 것 (의도적):** 초안이 없고 코어 보유가 있는 날에는 LLM 경로로 계획을 못 만든다 — 그날은 신규 진입이 없고 데몬의 손절 감시는 그대로 돈다. **안전 방향이므로 대체 경로를 만들지 않는다** (YAGNI).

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
       part2 = 뒤에서 227자         (실데이터 227자)

⚠️ 신고 5 (5회차 정정 · 코드가 맞다): 원본 `kis_kospi_code_mst.py` 의 `row[-228:]` 는
   **개행을 포함한 줄**을 자르므로 실 페이로드가 227자다. JS 는 개행을 뗀 뒤 자르므로
   `slice(-227)` 이 정확하다. 이 문서의 이전 판이 적었던 `-228` 리터럴은 오타였다.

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

### 5.4 유니버스 선택 (D-2 · 5회차 재작성)

**초기값 KOSPI100 (`.kospi100 === true`) — 실제 매매 가능 종목 수는 `99`** (신고 4 수용).

**왜 100 이 아니라 99 인가 (2026-08-31 실측):** KOSPI100 에 **영숫자 단축코드**가 실재한다 (`0126Z0` 삼성에피스홀딩스). `getFundamentals`·`getPrice`·`apply-plan` 이 공통으로 거는 `/^\d{6}$/` 계약에 걸리는 **이 시스템이 매매할 수 없는 종목**이라 유니버스에서 제외한다.

- **자기검증(§5.3)의 `kospi100Count === 100` 은 그대로다** — 그것은 *파싱*의 계약이고, `universeSize` 는 *매매 가능한* 유니버스다. **둘은 일부러 다를 수 있다.**
- 이 문서에서 **유니버스 크기를 말할 때는 99** 를 쓴다. `coreScoring.universeSize` 도 99 다.
- 실제 채점된 종목 수는 또 다르다 — **`coreScoring.scoredCount`** (5회차 신설 · §6.6).

**재무 API 호출 부하 (U-4 실측 확정 · 2026-08-31):**

| 항목 | 값 |
|---|---|
| 종목당 KIS 호출 | 6 회 (D-15) |
| 이론 소요 (limiter 0.8건/초 · 594회) | 12.4분 |
| **실측** | **종목당 21.0초 · 99종목 34.6분** (이론의 **2.8배** — 재무 엔드포인트 자체가 건당 3.5초로 느리다) |

**유니버스를 KOSPI50 으로 강등하지 않는다 (5회차 · R2 철회).** 3회차 R2 는 *"실측이 08:50 게이트를 위협하면 KOSPI50 강등이 유일한 대응책"* 이라고 적었다. **그 전제가 틀렸다** — 대응책이 하나 더 있고 그쪽이 낫다: **실행 시간대를 장전에서 장후로 옮기는 것**(§7.2 5회차 재작성). 저울질:

| 안 | 소요 | 08:50 게이트 | 팩터 신호 | 채택 |
|---|---|---|---|---|
| KOSPI50 강등 (R2) | 17.5분 | 08:30 시작 → 08:47:30 종료. **여유 2.5분** — 21.0초는 평균이고 편차는 미측정이다. 한 번만 늦으면 개장 직후 손절 감시가 밀린다 | 상위 10 = 상위 **20%** (희석) | ❌ |
| **장후 이관 (5회차)** | 34.6분 | **겹치는 창 자체가 없다** (15:45 시작 → ~16:20 종료 · 데몬 정지 상태) | 상위 10 = 상위 **10%** (§6.4 근거 유지) | ✅ |

> **⚠️ KIS limiter 예산 소비 (2회차 P-1 · 5회차 갱신).** 재무 수집 6회 중 마지막 1회 (`fetchQuoteValuation` — KIS `inquire-price`) 는 **프로세스 단위 예산 (0.8건/초) 을 소비**한다. §5.1 마스터 파일 다운로드는 별 도메인이라 무관하다.
> - **정상 실행 시간대는 장후 (§7.2 단계 A · 통상 15:45 이후)** — 워크플로우 C 대로 데몬을 내린 뒤라 경합이 없고, `acquireBuildPlanLock` 이 데몬·재배치 부재를 확증한다.
> - **장중 실행 경로는 없다** — 강제 리밸런싱(§7.4)도 장후 창에서 소비된다. 그래도 누군가 장중에 손으로 실행하면 `acquireBuildPlanLock` 이 `runningDaemonPid()` 에서 exit 1 로 튕긴다.

**미래 확장:** 사용자가 KOSPI200 으로 늘리려면 GUI 편집 필요. ④ 에서 다룬다. ③ 마감 시점에는 상수로 고정. **KOSPI200 은 재무 수집이 ~70분이 되므로 장후 창에서도 재산정이 필요하다** — ④ 가 다룬다.

### 5.5 마스터 파일 fail-closed 동작 (D-11 · R1 두 경로 분리 · B-1 조합 시나리오)

두 축을 분리한다 — **"마스터 파일 조달"** 과 **"팩터 스냅샷 소비"**.

**축 A: 마스터 파일 다운로드/자기검증 실패 (§5.1·§5.3):**

- **경로 (a) 이전 파일 유효**: `cache/master/*.mst.zip` 이 있고 나이 15일 이내이면 **그 파일을 사용해 편성 계속**한다 (재무 스냅샷 확보 절차 6 은 그대로 · 팩터 스코어링 절차 7 은 그대로). `warnings[]` 에 `CORE_MASTER_STALE` (`severity: 'warn'`) 을 남긴다 · `coreCycleSkipped=false` 유지.
- **경로 (b) 이전 파일 없음 · 또는 이전 파일 나이 15일 초과**: **신규 코어 편성 없이 리턴** (`coreCycleSkipped=false` 유지 · 이유는 §5.3 표). `warnings[]` 에 `CORE_MASTER_STALE` (`severity: 'block'`) 을 남긴다. **apply-plan 은 통과** (§4.3 C6 잠금). 사용자에게 카톡 알림 (`block` severity 트리거).
- **임계 15일은 초기값이며 U-1 실측 후 확정.**

**축 B: 팩터 스냅샷 (`cache/factors/latest.json`) 소비:**

- **§7.2 절차 3 (트리거일 아닌 날 리턴)** — 이 파일이 있고 `monthKey === 이번 달` 이면 그대로 소비 (재편성 없음).
- **축 A 경로 (a) 실패 후 재편성 시** — 이 파일도 그대로 유효. 축 A 는 원본 마스터의 조달 축이고, factors/latest 는 이미 계산된 상위 N 스냅샷이라 서로 독립적이다.
- **축 A 경로 (b) 신규 편성 skip 시** — factors/latest 는 그대로 있으나 사용되지 않는다 (이번 사이클은 편성 없음). 다음 트리거일 재시도 (§7.5).

**② `CORE_CYCLE_SKIPPED` 축과 구분한다 (2회차 B-1 반영):**

② §11-B-1-fc 는 **종목 시세 실패** (`getPrice` 던짐) 로 `Σ (qty × pricePerTicker)` 를 계산 못 할 때 사이클 통째 skip 을 뜻한다. ③ 의 마스터 파일 실패는 **유니버스 조달 실패**여서 기존 코어 보유의 `coreReservedByHoldings` 계산은 그대로 가능하다 (positions.lastPrice 를 사용). 두 실패 모드는 서로 다른 축이라 `coreCycleSkipped=true` 로 묶지 않는다. warnings 화이트리스트도 `CORE_CYCLE_SKIPPED` (② 소유 · block · tickers 필수) 와 `CORE_MASTER_STALE` (③ 소유 · warn/block · tickers 없음) 로 분리돼 있다.

**조합 시나리오 잠금 (B-1 · 3회차 신설):**

두 실패 축이 동시에 발생할 수 있다 — 마스터 파일 다운로드 실패 (축 A) + 코어 종목 하나 이상의 `lastPrice` stale 로 사이클 fail-closed (② §11-B-1-fc). 두 축의 우선순위:

- **② §11-B-1-fc 축이 먼저 이긴다** (`coreCycleSkipped = true`). `computeCoreReservedByHoldings` 가 종목 시세 실패로 던지면 `coreReservedByHoldings = null` 이 되고, 이 시점에 축 A 경로 (a) 의 "재무 스냅샷 확보 절차 6 은 그대로" 는 무의미해진다 — 신규 편성 자체가 사이클 skip 되기 때문.
- **warnings 는 두 code 가 공존한다**: `CORE_CYCLE_SKIPPED` (② 소유 · block · tickers 필수) + `CORE_MASTER_STALE` (③ 소유 · warn 또는 block · tickers 없음).
- **② §7-A 검증은 그대로 통과한다**: `coreCycleSkipped === true` 검증 (② §7-A 3회차 신설 규약 · `docs/WORK-2026-08-26-strategy-engine-02-capital-structure.md:651~666`) 은 `warnings[]` 에 `CORE_CYCLE_SKIPPED` 정확히 1건 · severity `block` · tickers ≥ 1 을 요구한다. `CORE_MASTER_STALE` 공존은 추가 위반 없음 (② §4.3-D 화이트리스트에 든 code 라서).
- **candidates 는 코어 후보 0건**: § §11-B-1-fc 규약. 새틀라이트는 정상 편성.
- **G-M19 test-gate 케이스 신설** (§11.1) — 조합 시나리오 정합 검증.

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
- **결측이 많으면 전체를 버린다** — §6.6 채점 커버리지 fail-closed (5회차 · B2).

#### 6.1.1 모멘텀 원천 조달 규약 (5회차 신설 · B1)

**차단 B1 의 뿌리:** §6.1 은 모멘텀을 `state/candles/<ticker>.json` 에서 읽는데, `fetch-candles.mjs::candleTargets` 는 **보유 ∪ 당일 계획 후보**만 수집한다. 실측 `ls state/candles/` → **3건.** 99종목 유니버스가 실제로는 3종목이 되고 percentile 이 0/0.5/1 이 되어 그 3건이 전부 상위 N 으로 **실매수된다.**

**전제 (재승인 요청 금지):** 유니버스 캔들 수집은 **2026-08-31 사용자 승인 완료**다 — 백로그 [`WORK-NEXT-backlog.md`](../WORK-NEXT-backlog.md) **Y-1**. 확정 사양: **D(일봉) 1회 호출 · 99종목 · 매일 · 실측 1.9분 · 금전 비용 0원 · 미러 push 없음.** 초기 추정 "495회 / 29분" 은 **오류였다** — 그것은 현행 `PERIOD_PLAN`(D 3회 + W 1회 + M 1회 = 종목당 5회)을 그대로 적용한 값이고, 모멘텀에는 **D 100봉 1회면 충분**하다(`MOMENTUM_LOOKBACK=63` + 1 = 64봉 요건). 이 축은 응답(60ms)이 아니라 **limiter 간격(0.8건/초)에 지배된다.**

**조달 규약 (개발자가 그대로 옮긴다):**

| # | 규칙 |
|---|---|
| **1** | **경로는 `scripts/fetch-candles.mjs` 하나다.** 캔들 수집 코드를 `core-monthly.mjs` 에 복제하지 않는다 — 두 벌이 되면 한쪽만 고쳐진다 |
| **2** | **경량 패스는 D 단일 창·100봉·종목당 KIS 1회.** 현행 `PERIOD_PLAN`(D `maxCalls:3` + W + M = 5회)을 **그대로 쓰지 않는다.** W·M 은 모멘텀에 소비되지 않는다 (실측: `core-monthly.mjs:503` 이 `periods.D` 만 읽는다) |
| **3** | **대상 = 유니버스 − `candleTargets(보유 ∪ 당일 계획 후보)`.** 겹치는 종목은 **기존 전체 계획(D250/W/M)이 이긴다** — 같은 종목을 한 정산에서 두 번 부르지 않는다 |
| **4** | **병합 시 `want = max(기존 periods.D 길이, 100)`.** ⚠️ 이것이 없으면 `mergeSeries(prev, got, 100)` 이 **보유 종목의 D 250봉을 100봉으로 잘라** 프론트 120일선(화면 밖 119봉 필요)이 깨진다. 규칙 3 과 **이중 안전**이다 — 다른 경로로 250봉이 쌓인 파일도 보호한다 |
| **5** | **`periods` 스프레드를 유지한다** (`{ ...(prev?.periods ?? {}) }`) — D-only 패스가 W·M 을 지우지 않는다 |
| **6** | **실행 시점 = 장후 정산 · 매일.** 워크플로우 C 1번(`settle-day.mjs`)의 기존 캔들 수집 **직후** 1회. **`runningDaemonPid()` 스킵 규약을 그대로 상속한다** — 데몬이 살아 있으면 유니버스 패스도 통째로 건너뛴다(기존 규약과 같은 이유: limiter 가 프로세스 단위라 겹치면 손절 감시 시세가 `EGW00201` 로 밀린다) |
| **7** | **유니버스 목록 원천 = `cache/master/kospi_code.parsed.json`** 의 `kospi100 && /^\d{6}$/`. **마스터 파일이 없으면 유니버스 패스를 건너뛴다** (로그 1줄 · 그날 정산은 계속). 이때 §5.1 마스터 다운로드를 여기서 새로 하지 않는다 — 마스터 조달의 소유자는 §7.2 단계 A 하나다 |
| **8** | **개별 실패는 그 종목만 건너뛴다.** 재시도 없음 — 다음 거래일 정산이 다시 받는다(매일 돌리는 이유가 이것이다). 실패 티커 목록을 로그에 남긴다 |
| **9** | **미러 push 없음** — 유니버스 종목은 화면에 뜨지 않는다. Supabase `candles` 증가 0 |

**시간대 정합 (§7.2·§7.6 과 겹치지 않는가):** 유니버스 캔들 패스는 **장후**에서 돈다. §7.2 단계 A(월경계 편성)도 장후다. **순서는 `settle-day`(캔들·유니버스 캔들) → `rollover-lines` → 단계 A** 이고, 단계 A 는 `acquireBuildPlanLock` 을 잡는데 그 락은 재배치·데몬 부재를 확증하므로 셋이 겹칠 수 없다. 캔들 수집이 **먼저** 끝나야 하는 이유는 단계 A 의 팩터 계산이 그 결과를 읽기 때문이다.

**승인은 "수집을 한다" 이지 "수집이 늘 성공한다" 가 아니다** — §6.6 fail-closed 가드는 이 규약이 들어간 뒤에도 **그대로 유지된다.**

### 6.2 정규화 · 가중합

**정규화: z-score → percentile rank (0~1).**

이유:
- z-score 단독은 이상치에 흔들린다.
- percentile rank 는 유니버스 안 순위만 반영해 결정론적이다.
- 극단값이 다른 축의 신호를 덮지 않는다.

**절차 (유니버스 99 종목 기준 · §5.4):**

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

### 6.6 채점 커버리지 fail-closed (5회차 신설 · B2 · ⚠️ money)

**차단 B2 의 뿌리:** 현행은 `universeSize: universe.length`(=99) 를 기록하면서 실제로는 3종목만 채점했다. **계획 파일·아카이브·apply-plan 검증이 전부 "99종목에서 뽑았다" 고 말한다 — 증거 위조다.** §6.1.1 이 원천을 조달해도 이 가드는 남는다: 승인은 "수집을 한다" 이지 "수집이 늘 성공한다" 가 아니다.

**규칙 (개발자가 그대로 옮긴다):**

1. `coreScoring` 에 **`scoredCount`** 를 신설한다 = `computeFactorScores` 에 실제로 들어간 종목 수 (5축이 전부 채워진 종목). `universeSize` 와 **별 필드**다.
2. 상위 N 을 확정하기 **전에** 아래 두 조건을 **모두** 검사한다:

```
scoredCount / universeSize >= 0.70      AND      scoredCount >= 30
```

3. **하나라도 미달이면 fail-closed:**
   - **코어 후보 0건** (`top = []`).
   - `cache/factors/latest.json` **을 쓰지 않는다** — 이전 달 스냅샷이 그대로 남는다(월중 소비 경로가 그 달을 코어 없이 지나가게 한다 · §7.5).
   - `warnings[]` 에 **`CORE_FACTOR_STALE` · severity `block`** 1건. **새 code 를 만들지 않는다** (화이트리스트 7종 유지 — 세 곳 정합 비용을 늘리지 않는다).
   - 메시지에 **숫자를 담는다**: `채점 커버리지 미달 — 87/99 (0.879) 중 유효 21종목`. 스냅샷을 안 쓰므로 warning 메시지가 유일한 관측 지점이다.
   - `block` 이므로 카톡·배너가 뜨고, **apply-plan 은 통과**한다 (§4.3 · 코어 0건 + 새틀라이트 정상).
4. **아카이빙(§10)도 하지 않는다** — 채점이 부실한 달의 스냅샷을 미래 백테스트가 사실로 읽으면 안 된다.

**임계값 근거 (숫자를 왜 이렇게 잡았나):**

| 조건 | 값 | 근거 |
|---|---|---|
| 비율 | **0.70** | percentile rank 는 **유니버스 안 순위**를 뜻한다. 30% 넘게 빠지면 *"KOSPI100 상위 10%"* 라는 진술 자체가 거짓이 된다. 99종목 기준 **70종목**. 재무 결측 몇 건·캔들 실패 몇 건 정도는 흡수하되(정상 운영에서 통과), 원천이 통째로 비는 사고는 통과시키지 않는다 |
| 절대 하한 | **30** | 비율만 두면 유니버스가 작아질 때(미래 KOSPI50 등) 무의미해진다. `TOP_N = 10` 이 채점 집합의 **1/3 을 넘지 않게** 하는 하한이다 — 그보다 작으면 "상위 N 선발" 이 아니라 "남은 것 전부" 다 |
| 왜 AND 인가 | — | 두 조건이 서로 다른 실패 모드를 막는다. 비율은 *"원천이 대량으로 비었다"*, 절대값은 *"유니버스가 작아 순위가 무의미하다"* |

**B1 이 들어간 뒤의 기대 동작:** §6.1.1 대로 매일 D봉을 받으면 모멘텀 결측은 거의 사라지고, 남는 결측은 재무 축(PER ≤ 0 · 부채비율 결측 등)뿐이라 **정상적으로 0.70 을 넘긴다.** 이 가드가 발동하면 그것은 *"원천 조달이 실제로 실패했다"* 는 신호다.

**test-gate:** **G-M30**(커버리지 미달 → 코어 0건 · `CORE_FACTOR_STALE` block · `factors/latest.json` 미갱신 · 아카이브 미생성) · **G-M31**(경계값 — `scoredCount=70/99` 통과 · `69/99` 거부 · `scoredCount=29` 거부).

> **캔들 신선도 가드는 만들지 않는다 (사용자 결정 2026-09-01 · 기각).** *"봉이 낡았는지"* 를 §6.6 옆에 세 번째 조건으로 더하는 안이 검토됐고 **근거 4건이 전부 무너져 기각됐다.** 철회 근거 원문은 **§17.6.1** 에 남아 있다 — **다시 제안하기 전에 그 표를 먼저 읽어라.** §6.6 의 두 조건(0.70 · 30건)은 채택된 B2 조치이고 그대로다.

---

## 7. 월경계 트리거

### 7.1 판정 로직 (D-6 · ② §11-D-1 계약 준수 · 5회차 재작성)

**소유자는 `engine/calendar.mjs` 하나다** (거래일 판정과 같은 파일 · 사본 금지).

`isMonthlyTriggerDay` 를 **`tradingDayOrdinalInMonth` 위에 다시 세운다.** B6 이 요구하는 "재시도 창" 이 같은 셈을 필요로 하는데, 두 함수를 따로 두면 판정이 갈라진다.

```js
/** 이번 달의 **몇 번째 거래일**인가. 거래일이 아니면 0. */
export function tradingDayOrdinalInMonth(date = new Date()) {
  if (!isTradingDay(date)) return 0
  const today = kstParts(date)
  let n = 1
  for (let d = 1; d < today.d; d++) {
    if (isTradingDay(new Date(Date.UTC(today.y, today.m - 1, d)))) n++
  }
  return n
}

/** 첫 거래일 = ordinal 1. (기존 계약 그대로 · 구현만 위임) */
export const isMonthlyTriggerDay = (date = new Date()) => tradingDayOrdinalInMonth(date) === 1

/** 다음 거래일 (최대 14일 전방 탐색 · 못 찾으면 던진다 — HOLIDAYS 오염 신호다). */
export function nextTradingDay(date = new Date()) { /* … */ }
```

**재시도 창 상수 (5회차 신설 · B6):**

```js
/** 그 달의 코어 편성이 허용되는 거래일 범위. 1 = 첫 거래일(정상) · 2~5 = 재시도. */
export const CORE_REFRESH_MAX_ORDINAL = 5
```

**5 인 근거:** 재시도는 *"조달 실패를 며칠 안에 흡수한다"* 는 뜻이지 *"월 중순에 새 코어를 산다"* 는 뜻이 아니다. 5거래일이면 **연휴 + 하루 실패**까지 흡수하면서도 그 달의 1/4 을 넘지 않는다. 6번째 거래일부터는 그 달을 코어 없이 보낸다(§7.5) — 늦게 산 코어는 "월초 시가 진입" 이라는 §4.4 기준가 규약과 어긋난다.

**결정론성:**
- 임시공휴일은 `engine/calendar.mjs::HOLIDAYS` 에 등록되면 자동 반영.
- 임시공휴일이 첫 영업일에 뒤늦게 등록되면 트리거가 **이미 발동한 상태**로 지나갈 수 있다. 대비책: §7.4 강제 리밸런싱.

#### 7.1.1 `HOLIDAYS` 연간 갱신 절차 (P6 · 5회차 고정)

**③ 이 이 표에 "그 달의 자금 배분 여부" 를 새로 의존시켰다.** 2027 항목이 비면 2027-01-01(신정)이 거래일로 판정되고, 1/1 이 ordinal 1 이 된다.

| 항목 | 규약 |
|---|---|
| 소유 | `engine/calendar.mjs::HOLIDAYS` (파일 주석의 KRX 공지 URL 이 출처) |
| 시점 | KRX 가 다음 해 휴장일을 공표한 직후 (**통상 전년 12월 초**) |
| **강제 장치** | `test-gate` **G-M32** — *"KST 기준 오늘이 **12월 15일 이후**인데 `HOLIDAYS` 에 `(올해+1)-` 로 시작하는 항목이 0건이면 **FAIL**"*. 12/15 는 KRX 공표(12월 초) 뒤이고 신정까지 2주 여유가 있다. 런타임 비용 0 |
| 미갱신 시 남는 안전망 | **B6 의 재시도 창이 흡수한다.** 1/1 이 ordinal 1 로 오판돼도 그날은 아무도 편성을 돌리지 않으므로(공휴일) 스냅샷이 안 생기고, 1/4(금)은 ordinal 2 → **재시도 창 안**이라 정상 편성된다. 4회차까지 있던 *"2027년 1월 통째 스킵"* 경로는 5회차에서 닫혔다 |

### 7.2 실행 순서 — **두 단계로 분리 (5회차 재작성 · B4)**

> **왜 재작성하는가 (차단 B4).** U-4 실측이 34.6분이라 장전 08:30 시작이면 **09:05 종료 = 개장 이후**다. 08:50 데몬 자동 START 와 08:50~09:05 가 겹치면 두 프로세스가 KIS 예산 0.8건/초를 갈라 쓰고, 넘친 쪽이 데몬 시세면 `EGW00201` → `daemon.mjs` 의 `if (!q) continue` 로 **개장 직후 손절 판정이 조용히 유실된다.**
>
> **채택: (c) 시간대 분리.** 리뷰어가 제시한 (a)·(b) 중 어느 것도 단독으로는 감시 공백을 없애지 못한다 — (a) 는 08:50 START 를 막아 그날 감시를 0 으로 만들 수 있고(자동 START 는 소급 실행이 없다), (b) 는 여유가 2.5분뿐이라 실측 편차 한 번에 깨진다(§5.4 저울질 표). **무거운 KIS 축을 장후로 옮기면 겹치는 창이 아예 존재하지 않는다.** (a) 는 버리지 않고 **2차 방어 + 지연 재시도**로 §7.6 에 남긴다.

#### 7.2.A 단계 A — **장후 코어 스냅샷 편성** (무거운 KIS 축 · `scripts/core-monthly.mjs`)

**진입점: `node --env-file=.env scripts/core-monthly.mjs`** (`maybeMonthlyCoreRefresh` 를 CLI 로 노출한다 — 함수 본문은 그대로 재사용).
**실행 자리: 워크플로우 C 장후 정산의 2번(`rollover-lines.mjs`) 다음, 조건부.**

**발동 조건 (셋 중 하나 · 전부 파일·달력만 읽어 결정론적):**

```
N = nextTradingDay(오늘)                       // §7.1
due =
   state/rebalance-request.json 이 존재한다                                  // (A3) 강제 리밸런싱
|| ( 1 <= tradingDayOrdinalInMonth(N) <= CORE_REFRESH_MAX_ORDINAL(5)
     AND cache/factors/latest.json 의 monthKey !== monthKeyOf(N) )          // (A1)+(A2)
```

- **(A1) 정상 경로가 자동으로 성립한다** — 그 달의 마지막 거래일 장후에는 `N` 이 다음 달 ordinal 1 이고 스냅샷의 `monthKey` 는 이번 달이므로 불일치 → 발동. **`isLastTradingDayOfMonth` 같은 새 개념이 필요 없다.**
- **(A2) 재시도가 같은 식으로 흡수된다** — 실패해서 스냅샷이 안 생기면 다음 장후에도 `monthKey` 가 여전히 불일치이고 `N` 의 ordinal 이 2·3·4·5 인 동안 계속 발동한다.
- **멱등** — 스냅샷이 한 번 만들어지면 `monthKey` 가 일치해 더 이상 발동하지 않는다. 같은 저녁에 두 번 실행해도 두 번째는 no-op.
- **ordinal 6 이상이면 발동하지 않는다** — 그 달은 코어 없이 지나간다 (§7.5).

**절차 (락 보호 안):**

```
1. acquireBuildPlanLock() (§0.4)
   - write-then-check · 데몬/재배치가 있으면 자기 락 해제 후 exit 1
   - 이후 모든 절차는 이 락 보호 안 · touch 를 3지점에서 부른다 (§0.4.1)
2. state/rebalance-request.json 소비 (§7.4)
   - 존재하면: forcedRebalance = true · 파일 삭제 (락 보호 안 · 재소비 방지)
   - ⚠️ requestedAt 나이 상한 검사 (P4 · §7.4)
3. 발동 조건 판정 (위 due). false → 락 해제 후 리턴 (아무것도 쓰지 않는다)
4. 마스터 파일 다운로드 + 파싱 + 자기검증 (§5.1~5.3)   [최대 30초]
   실패 → §5.5 축 A 경로 (a)/(b) 분기 · (b)면 CORE_MASTER_STALE(block) 기록 후 리턴
5. 유니버스 선정 (§5.4 · 99종목)                        [µs]
6. 재무 스냅샷 확보 (getFundamentals · 캐시 미스만 KIS)  [실측 34.6분]
   개별 실패 → 그 종목만 제외 · 매 종목 직후 lock.touch()
7. 팩터 스코어 계산 (§6)                                 [µs · 결정론]
8. 채점 커버리지 검사 (§6.6 · B2) — 미달이면 fail-closed 로 리턴 (9·10 안 함)
9. 상위 N 선정 (§6.4) → cache/factors/latest.json 저장   [원자적 · .tmp → rename]
      { monthKey: monthKeyOf(N), coreScoring{…scoredCount…}, weights, scored: top,
        forcedRebalance: <2번 결과>, consumedOnDate: null }     ← 5회차 스키마
10. 아카이빙 (§10) [부수 효과 · 실패해도 계속]
11. 락 해제 (process.on('exit') 자동)
```

**`monthKey` 는 `N`(다음 거래일) 기준이다 — 실행일 기준이 아니다.** 7월 31일 장후에 만든 스냅샷의 `monthKey` 는 `2026-08` 이다. `coreScoring.asOfDate` 는 **실행일**(7-31)을 적는다. 둘이 다른 것이 정상이고, apply-plan 은 `monthKey` 만 본다.

**실패 알림:** 절차 4·8 이 fail-closed 로 끝나면 그 자리에서 warning 을 만들 수는 있으나 **계획 파일이 아직 없다** — 단계 A 는 warning 을 `cache/factors/last-error.json` 이 아니라 **stdout + 카톡 1건**으로 알린다(장후 스크립트의 기존 알림 경로 재사용). 계획 파일의 `warnings[]` 에는 다음 날 아침 단계 B 가 `CORE_FACTOR_STALE` 을 싣는다.

#### 7.2.B 단계 B — **장전 스냅샷 소비** (`scripts/build-plan.mjs` · KIS 호출 0회 추가)

`maybeMonthlyCoreRefresh` 를 **읽기 전용 로더로 바꾼다** (이름도 바꾼다: `loadCoreSnapshot`). build-plan 은 더 이상 마스터를 받지도, 재무를 수집하지도, 팩터를 계산하지도 않는다.

```
1. acquireBuildPlanLock()  ← 그대로 유지 (다른 편성과의 배타)
2. cache/factors/latest.json 읽기 (파싱 실패는 null 로 접는다 — 스냅샷 하나가 그날 편성을 죽이지 않는다)
3. 분기:
   (a) 없음 · 또는 monthKey !== monthKeyOf(오늘)
       → 코어 후보 0건
       → CORE_FACTOR_STALE  severity = (tradingDayOrdinalInMonth(오늘) <= 5 ? 'warn' : 'block')
   (b) monthKey 일치 · consumedOnDate == null  또는  consumedOnDate === 오늘(KST isoDate)
       → 코어 후보 편성 (§4.1~§4.5 · 예산 상한 §7.3.1)
       → ⚠️ **소비 표기(consumedOnDate)는 여기서 찍지 않는다** — §7.3.2 (apply-plan 소유)
       → snapshot.forcedRebalance === true 이면
            capitalPlan.forcedRebalance = true + CORE_FORCED_REBALANCE(info) 1건
   (c) monthKey 일치 · consumedOnDate 가 오늘보다 이전
       → 코어 후보 0건 · warning 없음  ← **월중 정상 경로**
4. 락 해제
```

- **`consumedOnDate === 오늘` 을 재편성 허용으로 둔 이유:** 같은 날 build-plan 을 두 번 돌리는 것은 정상 운영이다(후보를 고쳐 다시 만든다). 여기서 코어를 빼면 **두 번째 계획이 첫 계획과 달라진다.** 같은 날 재실행은 같은 결과를 낸다 — 멱등.
- **`consumedOnDate` 를 쓰는 것은 build-plan 이 아니다 (5회차 2차 개정 · §7.3.2).** build-plan 은 **읽기만** 한다. 이유는 §7.3.2 — build-plan 시점에 찍으면 apply-plan 이 그 계획을 **다른 사유로 거부했을 때 소비가 되돌아오지 않는다.**
- **DOWNTREND 게이트가 이 위에 있다** — 국면이 `DOWNTREND` 면 코어 후보도 0건이다(G-M16). 코어 후보가 0건이면 apply-plan 도 소비를 찍지 않으므로(§7.3.2) 국면이 풀린 날 그 달의 코어를 편성할 수 있다. ⚠️ 단, ordinal ≤ 5 창은 그대로 적용된다.

**소요:** 단계 B 의 코어 축은 파일 읽기·쓰기 몇 건이라 **µs~ms** 다. **08:50 데몬 START 와 겹칠 시간 축이 사라졌다.**

#### 7.2.C (참고) 4회차까지의 단일 단계 절차 — 폐기

<details><summary>3·4회차 §7.2 원문 (12절차 · 장전 단일 실행). 5회차에서 단계 A/B 로 분리됐다.</summary>

```
1. pid lock 획득 (§0.4 신설 acquireBuildPlanLock)
   - write-then-check: 자기 pid 를 state/build-plan.pid 에 먼저 쓰고,
     runningDaemonPid()·runningRolloverPid() 확인
   - 데몬 또는 재배치가 있으면 자기 락 해제 후 throw (build-plan 자체가 exit 1)
   - process.on('exit') 훅으로 release 등록 (acquireRolloverLock 규약과 같음)
   - 이후 모든 절차는 이 락 보호 안에서 실행 (C1·P-2 반영).
2. state/rebalance-request.json 확인 (§7.4 강제 리밸런싱 플래그 소비 · C7 반영)
   - 파일 존재 && triggerNextBuildPlan===true 이면:
     · forcedRebalance = true (지역 변수)
     · **즉시 그 자리에서** capitalPlan.forcedRebalance = true 로 표기 (§4.1 신설 필드)
     · **즉시 그 자리에서** warnings[] 에 CORE_FORCED_REBALANCE (severity: 'info') 추가
     · 파일 삭제 (재소비 방지 · pid lock 보호 안에서 원자적)
   - 이렇게 하면 아래 절차 4/6 이 실패해 리턴해도 사용자는 warnings 로
     "요청이 소비됐고 실패했다" 를 관측 가능. 실패한 warning (CORE_MASTER_STALE 등)
     이 CORE_FORCED_REBALANCE 와 함께 실린다.
   - forcedRebalance 는 아래 절차 3 의 트리거 판정을 무시하게 만든다.
3. isMonthlyTriggerDay(오늘) 또는 forcedRebalance 인가?  [즉시 · µs]
   No → 이전 스냅샷 (cache/factors/latest.json) 을 그대로 쓴다. pid lock 해제 후 리턴.
4. 마스터 파일 다운로드 + 파싱 + 자기검증 (§5.1~5.3)  [최대 30초 · MASTER_DOWNLOAD_TIMEOUT_MS]
   실패 → CORE_MASTER_STALE + §5.5 축 A 경로 (a)/(b) 분기 실행 · pid lock 해제 후 리턴
   (coreCycleSkipped 는 false 유지 · 절차 2 에서 표기한 CORE_FORCED_REBALANCE 는 그대로)
5. 유니버스 선정 (KOSPI100 · §5.4)  [즉시 · µs]
6. 각 종목의 재무 스냅샷 확보 (getFundamentals · 캐시 미스만 KIS 호출)
   [이론 12.5분 · limiter 0.8건/초 × 600회 · U-4 실측 미제]
   개별 실패 → 해당 종목만 유니버스에서 제외 (팩터 결측 처리 · §6.1)
7. 팩터 스코어 계산 (§6)  [즉시 · µs · 결정론]
8. 상위 N 선정 (§6.4)
9. cache/factors/latest.json 저장 · monthKey = 이번 달  [원자적 · .tmp → rename]
10. 아카이빙 (§10)  [부수 효과 · 실패해도 편성 계속]
11. (자리 없음 — 절차 2 에서 이미 표기 · C7 반영)
12. pid lock 해제 (process.on('exit') 자동 · 또는 명시적 release()).
```

> **강제 리밸런싱 파일 소비 규약 (C7 · 2회차 P-2 · 3회차 재작성).**
> 파일 소비 (절차 2) 는 pid lock 획득 (절차 1) 이후 · 트리거 판정 (절차 3) 이전에 실행된다.
> **파일 삭제와 warning 표기는 동시에 이뤄진다** — 파일을 삭제하면서 그 자리에서
> `capitalPlan.forcedRebalance = true` 와 `CORE_FORCED_REBALANCE` warning 을 확정.
> 이렇게 하면 절차 4 (다운로드) · 절차 6 (재무 수집) 실패로 리턴해도 사용자는
> warnings 배열에서 "요청 발동 · 후속 실패" 를 관측할 수 있다. 실패 warning
> (예: `CORE_MASTER_STALE` severity `block`) 이 `CORE_FORCED_REBALANCE` (severity `info`)
> 와 함께 실려 원인 추적이 가능하다.
> 사용자가 재요청하려면 GUI 에서 다시 저장 (설계 의도 · §7.4).

**절차 6 이 시간이 든다** (§5.4: **이론 12.5분** · limiter 0.8건/초 × 600회 · C3 반영). 절차 3·5·7·8 은 µs · 절차 4 는 최대 30초 (마스터 파일 다운로드 타임아웃) · 절차 9·10 은 원자적 파일 쓰기. build-plan 이 통상 `08:30~08:50` 사이에 실행되는데 트리거일에는 이 12.5분이 그대로 얹힌다 — 데몬 자동 START (08:50 게이트) 이전에 끝나야 한다.

**리뷰어 필수 확인:** 이론 12.5분이 08:50 이전에 끝나는가? U-4 실측 편차가 이론값을 초과하면 데몬 START 게이트가 방해받는가? 개발자가 실측으로 확증. (근거 없는 "최대 40분" 표기를 2회차 B-5 로 삭제 · 이론값 하나만 인용한다.)

**12.5분 초과 시 대응책 (R2 · 3회차) — 5회차에서 철회.** *"KOSPI50 강등이 유일한 대응책"* 이라는 3회차 결론은 **틀렸다.** 세 번째 경로가 있고 그쪽이 낫다 — **실행 시간대를 장후로 옮기는 것**(§7.2.A). R2 가 *"build-plan 시작 시각을 앞당기는 것은 최신성 요건 위반"* 이라고 적으면서 **뒤로 미루는 방향을 검토하지 않은 것**이 누락이었다. 팩터 스냅샷은 월 단위 산출물이라 **전날 저녁 값과 당일 아침 값이 같다** — 최신성 요건이 걸리지 않는다. §5.4 저울질 표 참조.

</details>

### 7.3 `apply-plan.mjs` 검증 확장 (② §11-D-1 계약 잠금 · **5회차 재작성 · B6**)

> **차단 B6 — 스펙 내부 모순.** 4회차 §7.5 는 *"monthKey 불일치면 다음 거래일 자동 재시도"* 라고 적었는데, 4회차 §7.3 게이트는 `!isMonthlyTriggerDay() && !forced` 인 계획에 코어 후보가 있으면 **거부**한다. 재시도가 성공해도 그 계획이 통과할 길이 없었다.
>
> **판정: §7.3 을 고친다.** §7.5 의 재시도가 옳고 §7.3 의 게이트가 너무 좁았다 — 게이트의 목적은 *"달력의 특정 하루에만 코어를 산다"* 가 아니라 **"월 1회를 넘겨 코어를 사지 않는다"** 이고, 그 목적은 재시도 창으로도 지켜진다.
>
> **새 warning code·새 계획 필드는 만들지 않는다.** 재시도 사실은 `계획의 asOfDate` + `coreScoring.monthKey` 조합으로 이미 관측된다(첫 거래일이 아닌데 코어 후보가 있다 = 재시도).

**신규 검증 (`apply-plan.mjs::validateMonthlyTrigger`) — 코어 후보가 1건 이상일 때만 돈다:**

```
S = cache/factors/latest.json   (읽기 실패·부재 → 거부)

규칙 1 (재시도 창):
   1 <= tradingDayOrdinalInMonth(plan.asOfDate) <= 5     // §7.1 CORE_REFRESH_MAX_ORDINAL
   || capitalPlan.forcedRebalance === true                // §7.4 (월중 어느 날이든 허용)
   아니면 → 거부 (exit 1)

규칙 2 (스냅샷 대조 · 5회차 신설 · 2차 개정):
   S.monthKey === plan.coreScoring.monthKey === monthKeyOf(plan.asOfDate)   아니면 거부
   S.consumedOnDate == null  또는  === plan.asOfDate                        아니면 거부
        ※ 5회차 초판의 `=== plan.asOfDate` 단독 조건에서 완화. 소비 표기의 소유자가
          apply-plan 으로 옮겨졌으므로(§7.3.2) 검증 시점에는 아직 null 이 정상이다.
          "어제 이전에 소비된 스냅샷 재사용" 은 여전히 거부된다 — 그것이 이 조건의 목적이다.
   {계획의 코어 후보 티커} ⊆ {S.scored 의 티커}                              아니면 거부

규칙 3 (coreScoring 존재·형식):
   코어 후보 ≥ 1  → coreScoring 필수 · universeSize > 0 · scoredCount > 0
   코어 후보 = 0  → coreScoring 은 선택 (있어도 되고 없어도 됨) · 규칙 1·2 를 돌리지 않는다

# CORE_MASTER_STALE block 격상 시 (C6 · §4.3 · §5.5):
- warnings[] 에 code === 'CORE_MASTER_STALE' · severity === 'block' 이 있어도 계획 통과
  (severity 'block' 은 알림 트리거 축이지 apply-plan 게이트가 아님 · §4.3 잠금)
- 이 경우 candidates 는 이미 코어 후보 0건 (§5.5 (b) 신규 편성 없음)
- 새틀라이트 후보는 정상 편성

# CORE_FORCED_REBALANCE + 실패 warning 공존 (C7):
- warnings[] 에 code === 'CORE_FORCED_REBALANCE' 와 code === 'CORE_MASTER_STALE'
  (또는 CORE_CYCLE_SKIPPED) 이 동시에 있어도 통과
- capitalPlan.forcedRebalance === true 는 트리거일 검증만 우회 · 다른 게이트는 그대로

# capitalPlan.forcedRebalance 필드 정합:
- boolean (optional · 기본 false)
- true 이면 warnings[] 에 CORE_FORCED_REBALANCE 정확히 1건 필요 (양방향)
- false 또는 미존재 시 warnings[] 에 CORE_FORCED_REBALANCE 없어야 함
```

**규칙 2 가 함께 닫는 것 (P2 · 의도한 부수 효과).** 4회차 게이트는 형식 검사뿐이라 **LLM 이 임의 후보에 `capitalBucket: 'core'` 를 붙이고 `coreScoring` 을 지어내면** 통과했다 (리뷰 권고 P2). 규칙 2 의 스냅샷 대조(`monthKey` · `consumedOnDate` · 티커 부분집합)는 **LLM 이 만들 수 없는 파일**과 맞춘다 — 스냅샷은 §7.2.A 장후 편성만 쓴다. P2 는 ④ 몫으로 남아 있었으나 B6 해소의 부산물로 닫힌다. **P2 를 별도로 다시 설계하지 마라.**

**apply-plan 이 캐시 파일을 읽어도 되는가 (확인).** 된다 — apply-plan 은 이미 `state/` 를 읽어 정합을 검사한다. `cache/factors/latest.json` 은 **결정론적 산출물**이고 읽기 전용이다. 드라이런·test-gate 는 `STOCK_ROOT` 를 임시 디렉터리로 돌리므로(CLAUDE.md 함정) 스냅샷을 시나리오마다 만들어 넣는다.

**게이트가 넓어진 만큼의 대가 (명시).** 코어 후보를 담을 수 있는 날이 **월 1일 → 월 5거래일**로 늘었다. 그 대가는 규칙 2 가 되갚는다 — 4회차는 "특정 하루" 만 보고 계획 내용을 안 봤지만, 5회차는 **5일 창 + 스냅샷 대조**라 실질 방어력은 4회차보다 **높다.**

### 7.3.2 소비 표기(`consumedOnDate`)의 소유자는 **apply-plan** 이다 (5회차 2차 개정 · 리뷰 2회차 기획자 판정)

**리뷰어가 연 창:** `markConsumed` 를 **build-plan 시점**에 찍으면, apply-plan 이 그 계획을 **코어와 무관한 사유**로 거부해도 소비가 되돌아오지 않는다. §7.5 재시도 창은 *"단계 A 조달 실패"* 만 흡수하고 *"단계 B 이후 실패"* 는 흡수하지 못한다 → **다음 날은 §7.2.B (c) 로 떨어져 코어 0건 · warning 0건.** 그 달 코어(자산의 40%)가 **조용히** 빠진다.

**노출 크기 (실측으로 잰다 · 스펙을 늘리기 전에 먼저 확인한 것):**

`apply-plan.mjs` 의 거부 사유는 두 부류다.

| 부류 | 지점 | 성격 |
|---|---|---|
| **버그류** (build-plan 산술 오류) | `:275~467` capitalPlan 산식 · 예산 합계 · warnings 양방향 정합 | 룰 경로에서 나면 **버그다.** 재시도가 아니라 수정이 답이다 |
| **환경류** (버그가 아니다) | `:590` 현재가 이상치 · `:595` 손절가 ≥ 현재가(장전 갭) · `:604` 분할가 편차 · `:612` 상태 게이트 변동 · `:621` **재무 수집 실패** · `:624` **시세 조회 실패** · `:660` 주문가능현금 부족률 10% 초과 · `:694` 현금 조회 실패 | **정상 운영에서 난다.** `:660` 의 메시지가 *"trade-strategist를 실제 예수금 기준으로 재실행하세요"* 인 것 자체가 이것이 예상된 사건이라는 증거다 |

**⚠️ 환경류 실패는 후보 1건만 걸려도 계획 전체를 거부한다** — `errors` 를 모아 마지막에 `process.exit(1)`(`:701~705`) 하므로 **새틀라이트 종목 하나의 KIS 시세 조회 실패가 코어 10종목을 함께 떨어뜨린다.**

**그런데 노출은 그만큼 크지 않다 — 같은 날 재시도가 정상 경로다.** §7.2.B (b) 가 `consumedOnDate === 오늘` 을 재편성 허용으로 두었으므로, 운영자가 사유를 고쳐 파이프라인을 다시 돌리면 코어가 그대로 다시 담긴다. **실제로 무는 경우는 "ordinal 1 일에 거부됐고 그날 안에 복구하지 못한" 경우로 좁혀진다.**

**판정: (나) 스펙에서 닫는다. 단, 규약을 새로 만들지 않고 쓰는 지점만 옮긴다.**

- 확률은 작지만 **결과가 조용하다.** §7.2.B (c) 는 warning 을 내지 않는 "월중 정상 경로" 라 그 달이 통째로 빠진 사실이 **어디에도 남지 않는다.** 이 프로젝트가 반복해 밟은 함정이 정확히 이것이다.
- **대가가 거의 없다.** 되돌림(rollback)·지연 기록·새 필드·새 warning code·새 락 **전부 만들지 않는다.** `markConsumed()` 를 **부르는 곳을 build-plan → apply-plan 으로 옮기는 것**이 전부다. 코드는 늘지 않고 오히려 준다.

**규칙 (개발자가 그대로 옮긴다):**

1. **`build-plan.mjs:851~856` 의 `markConsumed()` 호출을 제거한다.** build-plan 은 스냅샷을 **읽기만** 한다. `loadCoreSnapshot` 이 반환하는 `markConsumed` 는 그대로 두되 build-plan 은 쓰지 않는다.
2. **`apply-plan.mjs` 가 부른다.** 위치는 **`if (errors.length) process.exit(1)`(`:701~705`) 다음**, `writeJSON(outPath, plan)`(`:708`) **앞**.
3. **조건은 그대로 유지한다 — 코어 후보가 실제로 담겼을 때만 찍는다** (`coreCandidates(plan).length > 0`). 리뷰어가 *"옳다"* 로 수용한 판단이고, 0건인 날 찍으면 §7.5 시나리오표가 전부 깨진다.
4. **⚠️ 순서가 규칙의 일부다 — 소비 표기가 계획 파일 저장보다 먼저다.**
   - 표기 성공 → 저장 실패: 그 달 코어를 잃는다 (**기회 손실**).
   - 저장 성공 → 표기 실패: 다음 날 build-plan 이 코어를 **다시** 편성한다 → 어제 계획으로 이미 샀는데 오늘 또 산다 = **한 달에 두 번 매수** (**money**).
   - **두 실패 방향의 무게가 다르므로 안전한 쪽으로 순서를 고정한다.**
5. **표기 실패는 계획 저장을 막지 않는다** — 이미 검증을 통과한 계획이다. 표기 실패 시 **stderr 에 경고 1줄**을 내고 저장을 계속한다. 다만 그 경고는 위 4번의 위험한 방향을 뜻하므로 문구에 *"내일 코어가 중복 편성될 수 있다 — `cache/factors/latest.json` 의 `consumedOnDate` 를 확인하라"* 를 넣는다.

**경합은 새로 생기지 않는다 (확인):**

- **쓰는 쪽이 늘지 않는다.** 이전에도 스냅샷을 쓰는 프로세스는 둘(단계 A 생성 · 단계 B 표기)이었다. 바뀐 것은 **표기하는 쪽이 build-plan 에서 apply-plan 으로 옮겨진 것**뿐이다.
- **두 프로세스가 같은 필드를 동시에 쓰지 않는다.** 워크플로우 A 는 `build-plan → (trade-strategist) → apply-plan` 순차다. 개정 후 build-plan 은 이 필드를 **읽기만** 하므로 build-plan ↔ apply-plan 이 이 필드를 두고 경쟁하는 경로가 아예 없어진다.
- **원자적 쓰기는 그대로** — `writeJSON` 의 `.tmp` → `rename`.
- **apply-plan 에 `acquireBuildPlanLock` 을 붙이지 마라.** 락을 붙이면 편성이 도는 중에 apply-plan 이 exit 1 로 튕겨 **그날 계획이 통째로 없어진다** — 막으려는 것(월 1회 표기)보다 대가가 크다. 순차 실행 규약으로 충분하다.

**드라이런·테스트 주의:** apply-plan 이 스냅샷을 쓰게 됐으므로, 검증 목적으로 돌릴 때 **`STOCK_ROOT` 를 임시 디렉터리로 돌린다**(CLAUDE.md 함정 — 이미 `plan-<오늘>.json` 저장 때문에 걸려 있던 규약과 같다). `--no-price-check --no-cash-check` 는 KIS 만 건너뛸 뿐 저장을 막지 않는다.

**test-gate:** **G-M45**(apply-plan 이 **거부**하면 `consumedOnDate` 가 **null 로 남는다** — 거부 후 같은 스냅샷으로 재실행하면 통과) · **G-M46**(apply-plan 성공 시 `consumedOnDate === asOfDate` 기록 · **코어 0건 계획에서는 기록하지 않는다**). G-M37(b) 는 *"`consumedOnDate` 가 asOfDate 도 null 도 아니면 거부"* 로 고친다.

### 7.3.1 코어 예산 상한 검증을 `coreNewEntryCapKRW` 로 좁힌다 (③-1 · 4회차 신설 · ⚠️ money)

**실측 (2026-08-31 · ② 구현 커밋 `2b95af9`):**

| 지점 | 현행 |
|---|---|
| `scripts/apply-plan.mjs:429` | `if (coreSum > cp.coreExposureCapKRW + KRW_TOL)` — **검증기가 넓은 상한을 본다** |
| `scripts/apply-plan.mjs:435` | `if (coreSum + satSum > cp.coreExposureCapKRW + cp.regimeSatelliteCapKRW + KRW_TOL)` |
| `scripts/apply-plan.mjs:422` | `const caps = [cp?.coreExposureCapKRW, cp?.regimeSatelliteCapKRW, cp?.baseEquityKRW]` — 유한성 가드 |
| `scripts/build-plan.mjs:513` (`allocateCandidates`) | `coreLeft = coreNewEntryCapKRW` — **배정기는 좁은 상한을 본다** |

**왜 지금 닫는가:** ② 시점엔 코어 보유가 0 이라 `coreNewEntryCapKRW === coreExposureCapKRW` 였고 두 값의 차이가 관측되지 않았다. **③ 이 코어 후보를 담는 순간** 기보유 코어가 생기고, 그때부터 룰 경로(build-plan)는 좁은 상한으로 자르지만 **LLM 경로는 `기보유 코어 + 신규 코어 > coreExposureCapKRW` 계획을 통과시킨다** (② D-10 이중 계상). 코어 노출 상한이 실질적으로 무력화된다.

**규칙 (개발자가 그대로 옮긴다):**

1. `apply-plan.mjs:429` 의 비교 기준을 **`cp.coreNewEntryCapKRW`** 로 바꾼다. 메시지도 함께 고친다 (`코어 예산 합계(...)가 신규 코어 상한(...)을 넘음`).
2. `apply-plan.mjs:435` 의 첫 항을 **`cp.coreNewEntryCapKRW`** 로 바꾼다 (같은 기준으로 통일 — 두 기준이 섞이면 어느 쪽이 참인지 다음 사람이 다시 헤맨다).
3. `apply-plan.mjs:422` 의 `caps` 배열에 **`cp?.coreNewEntryCapKRW` 를 추가한다.** (`coreExposureCapKRW` 는 **빼지 않는다** — §7-A 산식 검증 `apply-plan.mjs:334` 가 계속 쓴다.)
4. `apply-plan.mjs:439` (총예산 ≤ `baseEquityKRW`) 는 **그대로 둔다.**

**3번을 빠뜨리면 안 되는 이유 (⚠️):** `coreNewEntryCapKRW` 가 없거나 `NaN` 이면 `coreSum > NaN` 이 **항상 false** 라 검증이 조용히 통과한다. 현행 L424~427 주석 (*"상한을 모르면 예산 합계를 검증할 수 없고, 검증할 수 없으면 통과시키지 않는다"*) 이 지키는 축을 새 기준값으로 그대로 확장하는 것이다. `validateCapitalPlan` 이 같은 필드를 따로 검사하지만 **두 함수의 실행 순서에 안전을 의존시키지 않는다.**

**경계 3종 — 모순 없이 맞물리는가 (확인 완료):**

| 상황 | `coreNewEntryCapKRW` | 코어 후보 | 새 검증식 결과 |
|---|---|---|---|
| `coreCycleSkipped === true` (② §11-B-1-fc) | `0` (`apply-plan.mjs:363` 이 이미 강제) | **0건** (`:371` 이 이미 강제) | `0 > 0 + 1` → false → 통과. **이중 게이트**이고 서로 모순되지 않는다 |
| `unsetFallback === true` (미설정 모드) | `max(0, 0 − 0) = 0` | 0건 — build-plan 의 `allocateCandidates` 가 `coreLeft = 0` 으로 전부 제외 · LLM 경로는 §4.6 이 코어 후보 생성을 금지 | 코어 후보가 1건이라도 담기면 **거부**. ③ 이 미설정 모드에서 코어를 편성하지 않는 규약과 정합 |
| `CORE_NEW_ENTRY_BLOCKED` (`coreExposureCapKRW > 0` 인데 여유 0) | `0` | 0건이어야 통과 | build-plan 도 같은 값으로 전부 제외하므로 **두 경로가 같은 결론**에 도달한다 |

즉 **"코어 후보 0건" 과 "상한 0" 은 같은 조건에서 함께 성립**하며, 검증식은 `0 ≤ 0` 으로 통과한다. 어느 경계에서도 정상 계획을 거부하지 않는다.

**새틀라이트 축은 건드리지 않는다.** ② 는 새틀라이트 보유분을 예약하지 않기로 결정했다 (국면 파라미터 `maxPositions`·`positionSizePct` 가 이미 조인다). ③ 은 이 비대칭을 **열지 않는다** — 여는 순간 ② 의 산식 체인(`regimeSatelliteCapKRW ≤ satelliteBudgetKRW`)을 다시 설계해야 한다.

**test-gate:** G-M24 · G-M25 (§11.1).

**정합 자기검증 (③ 자체):**
- ③ 이 §11-D-1 게이트 검증을 apply-plan 에 넣었는가?
- **코어 예산 검증 기준이 `coreNewEntryCapKRW` 하나로 통일됐는가 (③-1)?**
- daily build-plan 이 매일 새 코어를 열지 않는가 (② §11-B-2 완화 근거)?
- `capitalPlan.forcedRebalance` ↔ `CORE_FORCED_REBALANCE` warning 양방향 정합이 잠기는가?

### 7.4 강제 리밸런싱 경로 (② §11-D-2 안 확정 — D-12)

**채택: 안 (B) — GUI 파일 플래그.**

**근거 표:**

| 안 | 채택 여부 | 이유 |
|---|---|---|
| (A) 미허용 | ❌ | 국면 급변 시 사용자 조치 불가 · GUI 요구가 실제로 들어올 여지 큼 |
| **(B) GUI 파일 플래그** | **✅** | 명시적 · 오남용 여지 낮음 · GUI 에서 부르는 경로 있음 |
| (C) CLI `--force-core-rebalance` | ❌ | GUI 에서 부르는 경로 없음 (개발자만 씀) |

**구현 (§7.2 절차와 정합 · C1·C7 반영):**

1. GUI 가 `state/rebalance-request.json` 을 저장:
   ```jsonc
   {
     "triggerNextBuildPlan": true,
     "requestedAt": "2026-08-15T10:30:00.000Z",
     "requestedBy": "user"
   }
   ```
2. **소비 지점이 5회차에 바뀌었다** — build-plan(장전)이 아니라 **§7.2.A 단계 A(장후 편성)의 절차 2** 다. 무거운 KIS 축이 그쪽으로 옮겨졌으므로 요청도 그쪽에서 소비돼야 한다. `acquireBuildPlanLock`(절차 1) 이후 · 발동 조건 판정(절차 3) 이전.
3. 파일 소비 규약 (C7 · 3회차 · 5회차 지점 이동):
   - **파일 삭제는 편성 pid lock 보호 안에서** (§0.4 · write-then-check) — 데몬·재배치가 락 획득 전에 exit 1 로 튕기므로 이중 소비 경쟁이 없다.
   - **파일 삭제 시점은 확인 즉시** — 다운로드·팩터 계산 실패 여부와 무관하게 소비된다.
   - **삭제와 동시에 표기**: 단계 A 는 계획 파일을 만들지 않으므로 플래그를 **스냅샷에 싣는다** — `cache/factors/latest.json.forcedRebalance = true`. 다음 날 아침 단계 B 가 이것을 읽어 `capitalPlan.forcedRebalance = true` + `CORE_FORCED_REBALANCE`(info) 를 계획에 싣는다.
   - **후속 실패 시** 스냅샷 자체가 안 써지므로 플래그도 남지 않는다. 그 사실은 단계 A 의 **카톡 1건**(§7.2.A 실패 알림)으로 알린다 — *"강제 리밸런싱 요청을 소비했으나 편성이 실패했다"*. C7 이 지키려던 축(요청이 조용히 사라지지 않는다)은 그대로 유지된다.
   - 사용자가 재요청하려면 GUI 에서 다시 저장.
4. **`requestedAt` 나이 상한 (P4 · 5회차 확정).** `Date.now() - Date.parse(requestedAt) > 7일` 이면 **소비하지 않고 삭제만 한다** (`forcedRebalance` 는 false). 로그 1줄. 근거: `DOWNTREND` 가 몇 주 이어지면 요청 파일이 그대로 남아 **3주 전 요청이 예고 없이 발동**한다. `requestedAt` 이 없거나 파싱 불가여도 같은 처리(삭제만) — 나이를 모르는 요청을 발동시키지 않는다.
5. 강제 리밸런싱도 **§5.5·§6.6 fail-closed 를 우회하지 못한다** — 마스터 실패·채점 커버리지 미달이면 신규 편성 없이 리턴한다 (② §11-D-2 계약).

**장중 경합 (P-1 · C1 · 5회차 단순화):**

- **요청은 장중에 넣어도 되고, 소비는 그날 장후에 일어난다** — 설계상 장중 KIS 수집 경로가 없다.
- 그래도 누군가 장중에 손으로 `core-monthly.mjs` 를 돌리면 `acquireBuildPlanLock` 이 `runningDaemonPid()` 에서 exit 1 로 튕긴다 (자기 락 해제 후). 이 규약으로 장중 594회 KIS 소비 → 손절 감시 `EGW00201` 위험이 원천 차단된다.

**GUI 화면 신설:** *"코어 즉시 재편성"* 버튼 · 확인 다이얼로그. **④ 스펙과 함께** 만든다 (같은 `settings` 편집 화면 계열). 버튼 문구는 **"다음 장후에 재편성"** 이 정확하다 — 즉시가 아니다.

### 7.5 편성 실패 · 재시도 (5회차 재작성 · B6)

**재시도는 두 층에서 자동으로 돈다. 새 상태 파일·새 플래그 없이 `monthKey` 불일치 하나로 굴러간다.**

| 층 | 언제 | 무엇을 한다 |
|---|---|---|
| **장후 (§7.2.A)** | 매 거래일 장후 정산 | `nextTradingDay` 의 ordinal 이 1~5 이고 스냅샷 `monthKey` 가 불일치면 **재편성 시도.** 성공하면 그 달은 끝 |
| **장전 (§7.2.B)** | 매 거래일 08:30 | 스냅샷이 이번 달 것이고 아직 미소비면 **그날 코어를 편성한다.** 첫 거래일이 아니어도 §7.3 규칙 1(1~5) 이 통과시킨다 |

**시나리오 검산:**

| 상황 | 결과 |
|---|---|
| 정상 | 7/31 장후 편성 → 8/3(ordinal 1) 장전 소비. **재시도 0회** |
| 7/31 장후 정산을 안 돌림 | 8/3 장전: 스냅샷 없음 → 코어 0건 + `CORE_FACTOR_STALE`(warn). 8/3 장후: `N`=8/4(ordinal 2 ≤ 5) · 불일치 → 편성. 8/4 장전 소비. **1거래일 지연** |
| 8/3 장후 마스터 다운로드 실패 | 8/4·8/5·8/6 장후가 계속 재시도 (`N` ordinal 3·4·5) |
| 5거래일 내내 실패 | `N` ordinal 이 6이 되는 순간 장후 발동 조건이 false → **그 달은 코어 없이 지나간다.** 장전은 매일 `CORE_FACTOR_STALE` **severity `block`** (ordinal > 5) 을 실어 **카톡·배너**로 알린다. 새틀라이트 편성은 계속 정상 |
| 8/3 이 `DOWNTREND` | 코어 후보 0건 · `consumedOnDate` 미기록(§7.2.B). 국면이 8/5 에 풀리면 그날 소비 (ordinal 3 ≤ 5) |
| 2027-01 · `HOLIDAYS` 미갱신 | 1/1 이 ordinal 1 로 오판되나 공휴일이라 아무도 실행하지 않는다. 1/4 장후에 `N`=1/5(ordinal 2 또는 3) → 재시도 창 안 → **정상 편성.** P6 의 "1월 통째 스킵" 경로가 닫힌다 |

**중복 편성 방지 (멱등):** 스냅샷의 `monthKey` 가 일치하는 순간 장후 발동 조건이 false 가 되고, `consumedOnDate` 가 어제 이전이면 장전 편성도 0건이 된다. **한 달에 코어를 두 번 사는 경로가 없다.**

**알려진 한계 — 재시도가 흡수하는 범위 (5회차 2차 개정 · 명시):**

| 실패 지점 | 흡수하는가 |
|---|---|
| 단계 A 조달 실패 (마스터·재무·커버리지) | ✅ **장후 재시도** — `monthKey` 불일치가 남아 ordinal 2~5 에 다시 돈다 |
| 단계 B 편성 0건 (스냅샷 없음·DOWNTREND·전 종목 게이트 탈락) | ✅ **소비를 찍지 않으므로** 다음 거래일 (ordinal ≤ 5) 에 다시 편성된다 |
| **apply-plan 거부 → 같은 날 재실행** | ✅ 소비가 안 찍혀 있으므로(§7.3.2) 다시 편성된다. **이것이 정상 복구 경로다** |
| **apply-plan 거부 → 그날 안에 복구 못 함** | ❌ **흡수하지 않는다.** 다음 거래일에도 스냅샷은 이번 달 것이라 장후 재편성이 안 돌고, 장전은 §7.2.B (b) 로 다시 편성한다 — 즉 **ordinal ≤ 5 인 동안은 계속 재시도되고**, 창을 넘기면 그 달은 코어 없이 지나간다. 창 밖은 `CORE_FACTOR_STALE`(block)이 아니라 **§7.2.B (b) 조건 미충족으로 조용히 0건**이 된다 |
| **소비 표기 성공 후 계획 저장 실패** | ❌ **흡수하지 않는다** (§7.3.2 규칙 4). 확률이 매우 낮고, 반대 순서의 실패(한 달 두 번 매수)보다 **안전한 방향**이라 의도적으로 남긴다. stderr 경고 1줄이 유일한 신호다 |

**마지막 두 행은 알려진 한계다 — 결함으로 다시 올리지 마라.** 닫으려면 "그 달 코어를 못 샀다" 를 별도로 관측하는 축(월말 점검·알림)이 필요하고, 그것은 ③ 범위 밖이다.

### 7.6 데몬 자동 START ↔ 편성 락 (5회차 신설 · B4 2차 방어 · ⚠️ `ratelimit:`)

§7.2 의 시간대 분리가 **정상 경로의 겹침을 없앤다.** 이 절은 그 밖의 경로(수동 실행·시계 오차·장후 정산을 아침으로 미룬 사용자)를 위한 **2차 방어**다.

**(a) `checkStartBlocked` 확장 — `gui/main/daemonControl.ts`**

```
const buildPlanPid = liveBuildPlanPidFromFile(dataRoot)   // 신설
if (buildPlanPid) return {
  reason: '계획 편성 실행 중',
  detail: `계획 편성이 실행 중입니다 (pid ${buildPlanPid}). 지금 기동하면 KIS 호출이 겹쳐
           개장 직후 손절 감시 시세가 EGW00201 로 밀립니다.`,
}
```

- **`liveRolloverPidFromFile` 바로 아래에 같은 형태로 만든다.** GUI main 이 `engine/daemonPid.mjs` 를 import 하지 않는 기존 이유(TS 번들·순환)를 그대로 따른다. 사본 정당화 주석도 같은 자리에 단다.
- ⚠️ **나이 상한 15분을 GUI 사본에도 반드시 넣는다** (`BUILD_PLAN_LOCK_MAX_AGE_MS` 와 같은 값). `liveRolloverPidFromFile` 은 pid 생존만 보는데, 편성 락은 **stale 이 남으면 START 를 15분 넘게 막을 수 있어** 나이 상한이 안전장치의 일부다. 두 값이 갈라지면 GUI 와 엔진이 다른 판정을 낸다 — **상수를 주석에 명시하고 G-M33 이 두 값의 일치를 검사한다.**

**(b) 자동 START 지연 재시도 — `tickAutoStart`**

현행은 차단 사유가 무엇이든 **`autoStartFired` 를 먼저 찍고 카톡 1건을 보낸 뒤 끝낸다** (소급 실행 없음). 그대로 두면 08:50 에 편성 락이 잡혀 있는 날 **그날 감시가 0** 이 된다. 이 사유 하나만 다르게 처리한다:

| 차단 사유 | 처리 |
|---|---|
| `계획 편성 실행 중` (신설) | **지연.** 카톡 없음 · `autoStartFired` **소비하지 않음** · 20초 뒤 폴링이 다시 시도. 편성이 끝나면 그 폴링에서 START 된다 |
| 위 상태로 **KST 09:00 도달** | **1회 카톡 + `autoStartFired` 확정** (더 이상 재시도 없음). 문구: *"편성이 아직 돌고 있어 데몬을 자동 기동하지 못했습니다 — 편성을 끝내고 수동 START 하십시오."* |
| 그 밖 모든 사유 (`live`·필수 설정 누락·재배치 중 등) | **현행 그대로** (즉시 카톡 + fired) |

**구현 주의 (개발자):**
- `dueTrigger` 의 **소급 금지 계약을 건드리지 마라.** 지연 상태는 **별도 모듈 변수**(`autoStartDeferredKey`)로 관리하고, `tickAutoStart` 진입부에서 그 변수가 있으면 `dueTrigger` 를 우회해 재시도 분기로 들어간다.
- **`daemonRunning()` 검사가 먼저다** — 지연 중에 사용자가 수동 START 했으면 조용히 지연 상태를 해제한다(카톡 없음).
- 지연 상한은 **KST 09:00 고정** (개장 시각). 상수로 두되 설정 플래그로 노출하지 않는다.
- 테스트가 지연 상태를 초기화할 `_resetAutoStartFiredForTest` 계열 훅에 함께 넣는다.

**유예 창 10분(08:50~09:00)이 감시 공백을 만들지 않는가 (확인):**
- 이 경로는 **정상 운영에서 발동하지 않는다.** 단계 B 는 µs~ms 다.
- 발동한다면 그것은 *"누군가 아침에 34.6분짜리 편성을 돌렸다"* 는 뜻이고, **그때 데몬을 함께 띄우는 것이 더 나쁘다** — 겹치면 `EGW00201` 로 손절 판정이 **조용히** 유실되지만, 지연은 **카톡으로 알려지고** 편성이 끝나는 즉시(최대 20초 뒤) 회복된다. 조용한 유실보다 시끄러운 지연이 낫다.
- 09:00 을 넘겨도 복구 경로가 있다 — 카톡 + GUI `startBlocked` 배너 + 감시자 v8(평일 09:15 이후 미기동 경보). **세 겹으로 알린다.**

**test-gate:** **G-M33**(GUI·엔진 상한 상수 일치) · **G-M34**(편성 락 존재 시 `checkStartBlocked` 가 사유를 낸다) · **G-M35**(지연 → 락 해제 → 다음 폴링에서 START · 카톡 0건) · **G-M36**(09:00 도달 시 카톡 1건 + fired 확정 · 반복 발송 없음).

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

**`null` 처리 규약 (R3 · 3회차 신설):** `pos.capitalBucket === null` (② 이전 옛 포지션) 은 `null !== 'core'` 이 `true` 이므로 **이 룰이 그대로 적용된다** (② §6.2 정합 · 옛 포지션은 새틀라이트로 취급). 아래 코드는 이 배타 논리에 의존한다.

```js
if (
  pos.capitalBucket !== 'core' &&        // ← ③ 신설 · 코어는 이 룰에서 제외
                                          //   null !== 'core' → true → 룰 적용 (R3)
  (pos.holdingDays ?? 0) > 5 &&
  pnlPct < 2
) {
  // → 익일 시초가 전량 청산(eodExit) 예약
}
```

**정합 검증:**
- `pos.capitalBucket === 'core'` 인 포지션은 이 분기에 걸리지 않는다.
- `null` 포지션 (② 이전 진입 · 새틀라이트로 취급) 은 그대로 이 룰에 걸린다 (② §6.2 · R3 명시).
- 새틀라이트 (`'satellite'`) 는 그대로 이 룰에 걸린다.

> **⚠️ 이 절은 `rollover` 의 세 축 중 하나만 다룬다 (5회차 주석).** 5일 룰(이 절) 외에 **손절선 재배치 축**이 따로 있고, 그쪽 규칙은 **§4.5.1 이 소유한다** — `pnlPct >= 0`(국면 재계산 · 리뷰 차단 B3)과 `pnlPct >= 6`(본전 상향 · 트레일링)을 **선행 가드 하나로** 함께 닫는다. §8 만 보고 구현하면 B3 과 같은 누락이 반복된다.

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
| **그 밖 (미지 국면)** | **0.5** | `regimeMultiplierFor` 가 모르는 국면을 **가장 좁은 쪽으로 접는다** — 상한을 넓히는 방향으로 추측하지 않는다 (`build-plan.mjs:330~333`) |

**실측 대조 (③-4-(b) · 4회차 신설 — 코드 변경 없음):**

`scripts/build-plan.mjs:327` 실측 —
`export const REGIME_MULTIPLIER = { UPTREND: 1.0, SIDEWAYS: 1.0, CORRECTION: 1.0, DOWNTREND: 0.5 }`.
**위 표와 값이 전부 일치한다.** ② 가 형태만 잠그고 값은 잠정으로 박아 둔 것이 결과적으로 ③ 의 확정값과 같았다. 따라서 **③ 구현에서 이 상수를 고칠 일이 없다** — 4회차가 한 일은 ② §9-B 의 "잠정" 딱지를 떼고 미지 국면 fold 를 문서화한 것뿐이다.

**세 곳 정합 규약 (앞으로 값을 바꿀 때):** `build-plan.mjs:327` · ② §9-B 표 · **③ §9.1 표 (값의 소유자)** 를 **함께** 고친다. 한 곳만 고치면 `apply-plan.mjs:334` 의 `coreExposureCapKRW == floor(coreBudgetKRW × regimeMultiplier)` 검증이 계획을 거부하거나(코드만 고친 경우), 문서가 거짓이 된다(문서만 고친 경우).

**리뷰어 특별 확인:** `CORRECTION` 이 1.0 인 것이 정합인가? 검수 §2.6 은 *"CORRECTION 에서도 배율을 낮출 것인가"* 를 스펙 판단으로 남겼다. 초안은 낮추지 않는다 — 근거: `CORRECTION` 은 60일선 지지가 확인된 눌림목이고 코어 손절 -8% (§4.5) 가 이미 안전 여백을 가진다.

### 9.2 계측 (D-9 · 카탈로그 §1.1 명시)

**왕복 상한 없이 계측만 붙인다.**

**월별 로그 (`logs/monthly-track/YYYY-MM.json`)** — 신고 3 정정 (5회차). 경로의 소유자는 **`engine/paths.mjs::logsPath`** 이고 디렉터리 이름은 `logs/` 다. 4회차까지 적혀 있던 `log/` 는 오타이며, 그 경로로 쓰면 데이터 루트에 짝퉁 디렉터리가 하나 더 생긴다.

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

**§7.2.A 단계 A(장후 편성)의 절차 10 으로 저장한다 (5회차 — 지점이 장전 build-plan 에서 장후 `core-monthly.mjs` 로 옮겨졌다. C2 의 "절차 10" 은 그대로 유효).**

**아카이브의 `monthKey` 는 스냅샷과 같다** — 즉 **편성한 달이 아니라 유효한 달**이다(7/31 장후 편성 → `2026-08`). 파일명이 `YYYY-MM` 인 규칙은 그대로다.

**⚠️ §6.6 채점 커버리지 미달이면 아카이빙도 하지 않는다** — 부실한 달의 스냅샷을 미래 백테스트가 사실로 읽으면 안 된다.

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
| G-M9 | `apply-plan` 이 **재시도 창 밖**(ordinal > 5)의 코어 후보 거부 (§7.3 규칙 1 · 5회차 개정 — 4회차의 "트리거일 아닌 날" 에서 넓어졌다) | `apply-plan.mjs::validateMonthlyTrigger` | exit 1 |
| G-M10 | 강제 리밸런싱 플래그 시 트리거일 아니어도 통과 (§7.4) | 같음 + build-plan 강제 트리거 | `capitalPlan.forcedRebalance===true` · `CORE_FORCED_REBALANCE` warning · `state/rebalance-request.json` 삭제 확인 |
| G-M10b | 강제 리밸런싱 소비 직후 마스터 다운로드 실패 (C7 · 3회차 신설) | build-plan (fs mock: 마스터 URL 실패) | warnings 배열에 `CORE_FORCED_REBALANCE` (info) 와 `CORE_MASTER_STALE` (block 또는 warn) 이 공존 · `rebalance-request.json` 은 이미 삭제됨 (재소비 방지 확증) · `capitalPlan.forcedRebalance===true` |
| G-M11 | `warnings[]` 에 `CORE_FORCED_REBALANCE` 화이트리스트 통과 (§4.3) | `apply-plan.mjs::validateWarnings` | 통과 · 알 수 없는 code 는 거부 |
| G-M12 | 아카이빙 저장 · 원자적 쓰기 (§10) | `archiveMonthly` 헬퍼 | `archive/master/YYYY-MM.mst.zip` 존재 · `.tmp` 남지 않음 |
| G-M13 | 아카이빙 저장 실패 시 계획 편성은 계속 (§10.2) | 같음 · fs mock 으로 실패 유도 | 계획 파일은 저장됨 · warning 만 기록 |
| G-M14 | 월중 배율 축소 시 팩터 하위 순 선정 (§9.3) | `selectShrinkTargets` 순수 함수 | `factorRank` 내림차순 정합 |
| G-M15 | 팩터 결측 종목은 유니버스에서 제외 (§6.1) | `computeFactorScores` | `roe===null` 종목 → `factorScore` 미할당 · `topN` 후보에 없음 |
| G-M16 | `DOWNTREND` 3중 게이트 우회 없음 확증 (CLAUDE.md 운영규칙 3) | `build-plan.mjs` 매일 실행 흐름 | 월경계 트리거일이라도 `regime === 'DOWNTREND'` 이면 코어 후보 0건 |
| G-M17 | `lastPriceAt` 이 오늘 08:30 이전이면 stale 로 판정 (§2.2) | ② §11-B-1 세 조건 AND · `computeCoreReservedByHoldings` | KIS 재조회 발동 · `CORE_QUOTE_STALE` warning |
| G-M18 | 마스터 파일 다운로드 타임아웃 (§5.1) | 팩터 스코어링 스크립트 진입점 | `httpTimeoutMs('MASTER_DOWNLOAD_TIMEOUT_MS', 30_000)` 발동 · 이전 파일 있으면 사용 · 없으면 사이클 skip |
| G-M19 | 조합 시나리오: 마스터 실패 + 코어 lastPrice stale (§5.5 B-1 · 3회차 신설) | build-plan (두 축 mock 동시 유발) | `coreCycleSkipped===true` (② 축 우선) · warnings 에 `CORE_CYCLE_SKIPPED` + `CORE_MASTER_STALE` 공존 · candidates 코어 후보 0건 · 새틀라이트 정상 · apply-plan 통과 |
| G-M20 | pid lock: build-plan 이 데몬 존재 시 exit 1 (§0.4 · C1 · 3회차 신설) | `acquireBuildPlanLock` · 데몬 pid 파일 mock | build-plan 자체가 exit 1 · 자기 락 파일 정리 확인 (release 후 남지 않음) |
| G-M21 | pid lock: build-plan 이 재배치 존재 시 exit 1 (§0.4 · C1 · 3회차 신설) | 같음 · 재배치 pid 파일 mock | build-plan 자체가 exit 1 · 자기 락 파일 정리 확인 |
| G-M22 | pid lock stale 무시 (§0.4 · CLAUDE.md 규약 · **5회차: 상한 15분으로 개정**) | `runningBuildPlanPid` · **15분** 초과 mtime 파일 | 반환 0 · 다음 편성 실행이 막히지 않음 |
| G-M23 | `CORE_MASTER_STALE` block 격상 시 apply-plan 통과 (C6 · 3회차 신설) | `apply-plan.mjs::validateWarnings` | warnings 에 severity 'block' 실려도 exit 0 (`CORE_CYCLE_SKIPPED` 축과 다름 · candidates 코어 0건이면 통과) |
| **G-M24** | **코어 예산 합계가 `coreNewEntryCapKRW` 를 넘으면 거부 (③-1 · §7.3.1 · ⚠️ money · 4회차 신설)** | `apply-plan.mjs::validateCapitalBucket` (`:429`) | `coreExposureCapKRW=4,000,000` · `coreReservedByHoldings=3,000,000` · `coreNewEntryCapKRW=1,000,000` 인 계획에 코어 후보 예산 합계 2,000,000 → **exit 1.** 같은 계획이 **현행 코드에서는 통과**한다는 것을 함께 확인 (변이 테스트 — 동어반복 방지) |
| **G-M25** | **`coreNewEntryCapKRW` 부재/NaN 이면 거부 (③-1 규칙 3 · fail-open 방지 · 4회차 신설)** | 같음 (`:422` `caps` 배열) | 필드를 지운 계획 → `예산 상한 필드가 없어 ... 계획을 거부한다` 로 exit 1 (**통과되면 안 된다** — `coreSum > NaN` 은 항상 false) |
| **G-M26** | **경계 3종에서 정상 계획이 거부되지 않는다 (③-1 · §7.3.1 표 · 4회차 신설)** | 같음 | (a) `coreCycleSkipped=true` · 코어 0건 (b) `unsetFallback=true` · 코어 0건 (c) `CORE_NEW_ENTRY_BLOCKED` · 코어 0건 → **셋 다 exit 0** |
| **G-M29** | **락 touch 로 34.6분 실행이 stale 이 되지 않는다 (B5 · §0.4.1 · 5회차)** | `acquireBuildPlanLock().touch()` · mtime mock | 16분 경과 시점에 touch 를 부르면 `runningBuildPlanPid()` 가 **여전히 pid 를 반환**한다 · touch 없이 16분이면 0 |
| **G-M30** | **채점 커버리지 미달 fail-closed (B2 · §6.6 · ⚠️ money · 5회차)** | `maybeMonthlyCoreRefresh` (캔들 mock 으로 유효 3종목만) | 코어 후보 **0건** · `CORE_FACTOR_STALE` severity `block` 1건 · `cache/factors/latest.json` **미갱신**(이전 달 것 그대로) · `archive/factors/*` **미생성** |
| **G-M31** | **커버리지 경계값 (§6.6)** | `computeFactorScores` 호출부 | `scoredCount=70/99` → 통과 · `69/99` → 거부 · `scoredCount=29`(유니버스 30) → 거부 |
| **G-M32** | **`HOLIDAYS` 연간 갱신 강제 (P6 · §7.1.1 · 5회차)** | `engine/calendar.mjs::HOLIDAYS` | KST 오늘이 **12/15 이후**인데 `(올해+1)-` 로 시작하는 항목이 0건이면 **FAIL** (12/15 이전에는 skip) |
| **G-M33** | **GUI·엔진 락 상한 상수 일치 (B4 · §7.6 · 5회차)** | `gui/main/daemonControl.ts` ↔ `engine/daemonPid.mjs` | 두 파일의 build-plan 락 나이 상한이 **같은 값(15분)** · 어긋나면 FAIL |
| **G-M34** | **편성 락 존재 시 START 차단 사유 (B4 · §7.6 · 5회차)** | `checkStartBlocked` | 살아 있는 `state/build-plan.pid` → `reason === '계획 편성 실행 중'` · **stale(15분 초과) 이면 차단하지 않는다** |
| **G-M35** | **자동 START 지연 재시도 (B4 · §7.6 · ⚠️ 감시 공백 · 5회차)** | `tickAutoStart` | 08:50 에 편성 락 → `'blocked'` 이 아니라 **지연** · **카톡 0건** · 락 해제 후 다음 폴링에서 `'started'` |
| **G-M36** | **지연 상한 09:00 · 카톡 1회 (B4 · §7.6 · `idem:` · 5회차)** | 같음 | 09:00 도달 시 카톡 **정확히 1건** · 이후 폴링에서 재발송 없음 · 지연 중 사용자가 수동 START 하면 카톡 0건으로 해제 |
| **G-M37** | **apply-plan 스냅샷 대조 (B6 · §7.3 규칙 2 · 5회차 · 2차 개정)** | `apply-plan.mjs::validateMonthlyTrigger` | (a) 스냅샷에 없는 티커에 `capitalBucket:'core'` → **거부** (b) `consumedOnDate` 가 **asOfDate 도 null 도 아니면**(= 어제 이전 소비) → 거부 · **null 이면 통과** (c) `monthKey` 3자 불일치 → 거부 (d) 정상 재시도(ordinal 3 · 대조 통과) → **exit 0** |
| **G-M45** | **apply-plan 이 거부하면 소비가 남지 않는다 (§7.3.2 · ⚠️ 소비 되돌림 창 · 5회차 2차)** | `apply-plan.mjs` 진입~`:708` | 코어 후보가 담긴 계획을 **코어와 무관한 사유**(예: `cashKRW` 부족 · 후보 시세 조회 실패)로 거부 → exit 1 · **`cache/factors/latest.json` 의 `consumedOnDate` 가 여전히 `null`** · 사유를 고친 같은 계획을 다시 넣으면 **exit 0**. **구현 전에는 실패해야 한다**(현행은 build-plan 이 이미 찍는다) |
| **G-M46** | **소비 표기 조건·순서 (§7.3.2 규칙 3·4 · 5회차 2차)** | 같음 | (a) 코어 후보 ≥1 인 계획 통과 → `consumedOnDate === asOfDate` (b) **코어 0건 계획 통과 → 기록하지 않는다**(`null` 유지) (c) 표기가 계획 파일 저장 **앞**에서 일어난다 |
| **G-M38** | **재시도 창 경계 (B6 · §7.3 규칙 1 · 5회차)** | 같음 · `tradingDayOrdinalInMonth` | ordinal 5 + 코어 후보 → 통과 · ordinal 6 + 코어 후보 → **거부** · ordinal 6 + `forcedRebalance:true` → 통과 |
| **G-M39** | **강제 리밸런싱 요청 나이 상한 (P4 · §7.4-4 · 5회차)** | `consumeRebalanceRequest` | `requestedAt` 이 8일 전 → **소비하지 않고 파일만 삭제** · `forcedRebalance === false` · `requestedAt` 부재도 같은 처리 |
| **G-M27** | **화이트리스트 7종이 세 곳에서 같다 (③-2 · §4.6.3 · 4회차 신설)** | `apply-plan.mjs::validateWarnings` ↔ §4.3 표 ↔ `.claude/agents/trade-strategist.md` | `VALID_WARNING_CODES` 가 정확히 7종 (`CORE_CYCLE_SKIPPED`·`CORE_QUOTE_STALE`·`CORE_NEW_ENTRY_BLOCKED`·`SETTINGS_UNSET`·`CORE_MASTER_STALE`·`CORE_FACTOR_STALE`·`CORE_FORCED_REBALANCE`) · 8번째 code 는 거부 |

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

5. 강제 리밸런싱 (성공 경로)
   → state/rebalance-request.json 생성 (triggerNextBuildPlan=true)
   → 월 중간일에 build-plan 실행 → 강제 트리거 발동
   → CORE_FORCED_REBALANCE warning · capitalPlan.forcedRebalance=true · rebalance-request.json 삭제 확인
   → apply-plan 통과 (§7.3 예외)

5b. 강제 리밸런싱 (실패 경로 · C7 · 3회차 신설)
   → state/rebalance-request.json 생성 (triggerNextBuildPlan=true)
   → 마스터 파일 다운로드 mock 실패 유도
   → build-plan 실행 → §7.2 절차 2 에서 파일 소비 (warning·플래그 표기)
   → 절차 4 에서 CORE_MASTER_STALE 추가 · 리턴
   → warnings 배열에 CORE_FORCED_REBALANCE (info) + CORE_MASTER_STALE (block 또는 warn) 공존
   → rebalance-request.json 은 이미 삭제됨 (재소비 방지)
   → apply-plan 통과 (§7.3 두 warning 공존 허용)

5c. pid lock 경합 (§0.4 · C1 · 3회차 신설)
   → 데몬 pid 파일을 mock 으로 심음 (state/daemon.pid)
   → build-plan 실행 → acquireBuildPlanLock 이 exit 1
   → state/build-plan.pid 는 남지 않음 (release 확증)
   → 사용자에게 안내 메시지 (개발자 위탁 · GUI 경로에서 카톡)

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
| `engine/daemonPid.mjs` — `runningBuildPlanPid`·`acquireBuildPlanLock` 신설 (§0.4 · C1) | `trading-engineer` | **3회차 신설** · CLAUDE.md 규약 "pid 판독 유일 소유자" 대로 사본 없이 이 파일에 추가 · `acquireRolloverLock` 패턴 참조 (L92~113) · 30분 상한 · write-then-check |
| `build-plan.mjs` — 월경계 트리거 통합 (§7) | `trading-engineer` | `maybeMonthlyCoreRefresh` 헬퍼 · § 7.2 절차 12단계 · `acquireBuildPlanLock` 획득 · 강제 리밸런싱 파일 소비 시점에 warning·플래그 표기 (C7) |
| `apply-plan.mjs` — 월경계 트리거 게이트 검증 (§7.3) | `trading-engineer` | `validateMonthlyTrigger` 신규 · `warnings[]` code 화이트리스트 확장 (§4.3) · `forcedRebalance` 양방향 정합 · `CORE_MASTER_STALE` block 격상 통과 (C6) |
| **`apply-plan.mjs:422·429·435` — 코어 예산 상한을 `coreNewEntryCapKRW` 로 좁힘 (§7.3.1 · ③-1)** | `trading-engineer` | **4회차 신설 · ⚠️ money** · 규칙 4개를 그대로 적용 · **`caps` 배열 추가(규칙 3)를 빠뜨리면 fail-open** · test-gate G-M24·G-M25·G-M26 |
| **`.claude/agents/trade-strategist.md` L40·L42·L43·L44 교체 (§4.6.3 · ③-2)** | **`trading-planner`** (문구 소유) | **4회차 신설.** 문구는 §4.6.3 에 **원문 확정** — 적용은 `trading-engineer` 가 **그대로 붙여넣는다 (한 글자도 바꾸지 않는다).** 바꿔야 할 이유가 보이면 기획자에게 되돌린다 (③-5 재발 방지) · **③ 구현과 같은 커밋** |
| `rollover-lines.mjs:178` — 코어 예외 분기 (§8) | `trading-engineer` | **⚠️ 리스크 로직** · code-reviewer 필수 |
| `engine/daemon.mjs:834~838` — `lastPriceAt` 저장 (§2.2) | `trading-engineer` | 세 줄 개정 · ② §11-B-1 세 조건 AND 로 강화 |
| 월중 배율 축소 로직 (§9) | `trading-engineer` | `selectShrinkTargets` · 팩터 하위 순 · 계측 로그 append |
| 아카이빙 (§10) | `trading-engineer` | 부수 효과 · 실패해도 계획 편성 계속 |
| 강제 리밸런싱 (§7.4) | `trading-engineer` | `state/rebalance-request.json` 소비 · GUI 신설은 별도 |
| `test-gate.mjs` — G-M1~G-M27 (§11.1) | `trading-engineer` | 전부 `await check(...)` · G-M24~G-M27 은 4회차 신설 |
| GUI *"코어 즉시 재편성"* 버튼 | `dashboard-designer` | ④ 스펙과 함께 · ③ 마감 시점에는 SQL 로 대체 (개발자 임시 경로) |
| 구현 리뷰 | `code-reviewer` | **§4.5 (코어 손절폭) · §6 (결정론·정규화) · §7.3 (트리거 게이트) · §7.3.1 (코어 상한 — ⚠️ money) · §4.6.3 (프롬프트 원문 대조) · §8 (holdingDays 코어 예외 — ⚠️ 리스크) · §9.3 (축소 종목 선정) · §11-D-0~D-4 계약 준수** |
| 커밋·배포 | `git-release-manager` | 사용자 요청 시 |

### 이번 스펙이 손대지 않는 것 (배정 없음)

- `strategies` 테이블 확장 (§2.3) → ④
- GUI 팩터 스코어 확인 화면 → ④
- 다전략 활성화 로직 → ④
- 일간 전략 (터틀 등) → ⑤
- 백테스트 엔진 (§10.3) → 미래 스펙

---

## 13. 검증 방법 (스펙 종결 요건)

1. `test-gate.mjs` 가 G-M1~G-M27 전부 ✅ (G-M24 는 **현행 코드에서 실패하는지** 먼저 확인한다 — 통과하면 그 테스트는 동어반복이다)
2. 드라이런 회귀 6단계 (§11.2) 통과
3. `apply-plan.mjs` 가 §7.3 검증을 통과·거부 케이스 모두 확인
4. `supabase-selftest.mjs` — `postgres_changes` 3종 유지
5. **실측 미제 U-1~U-5 결과가 스펙에 반영됨** (구현 착수 시 개발자가 실측 → 스펙 개정)
6. 한 달 관측 — 월경계 트리거가 자연 발동 · 배율 전환 계측 로그 채워짐
7. 데몬 24시간 드라이런 (사용자 파티션) — 월중 배율 적용이 안정적
8. 아카이브가 매월 채워짐 · 원자적 쓰기 확증

---

## 14. 리뷰어에게

### 5회차 개정분 필수 확인 (리뷰 1회차 차단 대응 — **여기부터 본다**)

- **§7.2 시간대 분리 (B4 · ⚠️ `ratelimit:`)** — 단계 A(장후)와 단계 B(장전)로 갈린 뒤 **08:50 데몬 START 와 겹칠 KIS 축이 실제로 0 인가?** build-plan 경로에 `getFundamentals`·마스터 다운로드 호출이 **하나도 남아 있지 않아야 한다.** 남아 있으면 5회차 전체가 무의미하다.
- **§7.2.A 발동 조건 (A2)** — `nextTradingDay` 기준 `monthKey` 불일치 하나로 정상·재시도가 모두 굴러가는가? **한 달에 두 번 편성되는 경로가 없는가?** (멱등 · §7.5 검산표)
- **§7.2.B `consumedOnDate` 멱등 (⚠️ `idem:`)** — 같은 날 build-plan 재실행이 같은 결과를 내고, 다음 날 재실행은 코어 0건이 되는가? 원자적 쓰기인가?
- **§7.3 규칙 2 스냅샷 대조 (B6 · P2)** — apply-plan 이 `cache/factors/latest.json` 을 읽어 **티커 부분집합·`consumedOnDate`·`monthKey` 3자 일치**를 검사하는가? 게이트가 1일 → 5거래일로 넓어진 대가를 이 대조가 실제로 되갚는가?
- **§7.6 자동 START 지연 (B4 2차 방어 · ⚠️ 감시 공백)** — 지연이 **09:00 상한**을 가지는가? 카톡이 **정확히 1회**인가(`idem:`)? 지연 중 수동 START 가 조용히 해제하는가? **GUI 사본에 15분 나이 상한이 들어갔는가**(없으면 stale 락 하나가 START 를 막는다)?
- **§0.4.1 락 touch (B5 · `race:`)** — touch 호출 지점 3곳이 실제로 들어갔는가? **재무 수집 루프의 매 종목 직후**가 가장 중요하다. 소유자(pid) 검사 없이 touch 하면 남의 락이 영원히 안 늙는다.
- **§6.6 커버리지 fail-closed (B2 · ⚠️ money)** — 미달 시 **스냅샷을 쓰지 않고 아카이빙도 안 하는가?** 임계 0.70 / 30 이 코드 상수로 있는가?
- **§6.1.1 모멘텀 조달 (B1)** — 경량 패스가 **D 1회**인가(현행 `PERIOD_PLAN` 5회를 그대로 쓰면 안 된다)? **`want = max(기존 D 길이, 100)`** 이 들어가 보유 종목의 250봉을 자르지 않는가?

### 4회차 개정분 필수 확인 (② §16.3 봉합)

- **§7.3.1 코어 상한 좁히기 (③-1 · ⚠️ money)** — 규칙 4개가 그대로 코드가 되는가? **규칙 3 (`caps` 배열에 `coreNewEntryCapKRW` 추가)** 이 빠지면 `coreSum > NaN` 이 항상 false 라 검증이 조용히 fail-open 된다 — 구현에 들어갔는지 눈으로 확인하라. 경계 3종 표 (`coreCycleSkipped`·`unsetFallback`·`CORE_NEW_ENTRY_BLOCKED`) 가 실제 코드에서도 정상 계획을 거부하지 않는가?
- **§4.6.3 프롬프트 개정 (③-2)** — 붙여넣은 문구가 §4.6.3 원문과 **문자 단위로 같은가?** 화이트리스트 7종이 `apply-plan.mjs::validateWarnings` · §4.3 표 · 프롬프트 **세 곳에서 일치**하는가? "초안 없음 + 코어 보유 있음 → 계획 금지" 가 fail-closed 방향인가?
- **§4.6.1 사후 승인 (③-5)** — 기획자의 대조표가 실제 코드(`apply-plan.mjs:310~322`·`:379~381`·`:366~373`)와 맞는가? 승인 조건 2건이 실제로 닫혔는가?
- **§9.1 실측 대조 (③-4-b)** — `build-plan.mjs:327` 이 표와 여전히 일치하는가? (구현 중 누군가 값을 건드렸다면 세 곳 정합이 깨진다)
- **§0.4 말미 재확인 (③-3)** — 안 A 가 데몬 기동을 막지 않는다는 서술이 구현과 일치하는가? (데몬·재배치 코드에 `runningBuildPlanPid()` 호출이 **없어야** 한다)

### 필수 확인

- **§0.3 인터페이스 계약 매핑** — ② §11-D-1·D-2·D-3·D-4·D-0·§12 6 조항 + 3회차 신설 §0.4 pid lock 확장이 ③ 안에서 실제로 잠기는가? 하나라도 서술만 있으면 ② 3회차와 같은 함정을 반복한다.
- **§0.4 pid lock 확장 (3회차 · **5회차 개정**)** — `runningBuildPlanPid`·`acquireBuildPlanLock` 이 `acquireRolloverLock` 패턴을 그대로 따르는가? **상한은 15분 + touch** 다(30분 서술은 폐기 · §0.4.1). 재배치→편성 비대칭이 안전한가?
- **C7 강제 리밸런싱 파일 소비 시점 (3회차 신설)** — 절차 2 에서 파일 소비와 warning·플래그 표기가 동시에 이뤄져 절차 4/6 실패 시에도 사용자가 실패를 관측 가능한가?
- **§2.2 `lastPriceAt` 신설** — ② §11-B-1 "남는 미지" 를 실제로 잡는 방식이 정합인가? `daemon.mjs:834~838` 세 줄 개정이 다른 경로 (예: `rollover-lines`) 를 깨지 않는가?
- **§4.5 코어 손절폭 (-8%)** — 안전 방향에서 정합인가? 카탈로그 §1.1 은 값을 미정으로 남겼다.
- **§6.2 정규화 · 가중합** — percentile rank 채택이 결정론적이고 이상치 저항적인가? 가중치 초기값 (가치 0.20 · 수익성 0.25 · 성장 0.20 · 안정성 0.15 · 모멘텀 0.20) 이 근거 있는가?
- **§6.4 상위 N = 10** — 자금 배분·유니버스 크기와 정합인가?
- **§7.1 트리거 판정** — 임시공휴일 뒤늦은 등록 시나리오 (U-5) 가 강제 리밸런싱 (§7.4) 로 실제로 대비되는가?
- **§7.2 실행 순서 (5회차 재작성)** — 위 "5회차 개정분 필수 확인" 항목이 이 자리를 대체한다.
- **§7.3 apply-plan 검증** — ② §11-D-1 계약을 실제로 잠그는가? `capitalPlan.forcedRebalance` 예외가 우회 경로가 되지 않는가?
- **§7.4 안 B 채택 근거** — 파일 하나 신설이 감내 가능한가? GUI 파일 소비 후 삭제가 원자적인가?
- **§8 `holdingDays > 5` 코어 예외 (⚠️ 리스크 로직)** — 손절 우선 원칙을 흔들지 않는가? `capitalBucket === null` 옛 포지션이 그대로 룰에 걸리는 것이 안전 방향인가 (② §6.2 정합)?
- **§9.1 CORRECTION 배율 1.0** — 낮추지 않은 결정이 정합인가? 검수 §2.6 은 스펙 판단으로 남겼다.
- **§9.3 축소 대상 팩터 하위 순** — 손실 큰 순·균등 비례를 기각한 근거가 정합인가?
- **§10 아카이빙 실패 fail-open** — 계획 편성이 계속되는 것이 안전 방향인가? (아카이빙 실패 = 미래 백테스트 자산 유실이지 현재 매매 손실 없음)

### 실측 미제 확인

- U-1 마스터 파일 갱신 주기 → 스펙 §5.5 임계 (15일) 확정 근거
- U-2 KOSPI200 섹터 코드 붙은 종목 201개 이유 → 팩터 스코어링에 영향 있는지
- U-4 KOSPI100 재무 수집 실측 시간 → §5.4 확정 · **초과 시 유일 대응책은 §5.4 유니버스 강등** (§7.2 R2)
- U-5 마스터 파일 다운로드 실패 확률 → §5.5 fail-closed 발동 빈도 예측

> **U-3 은 D-15 로 확정됨 (C4 · 3회차 삭제).** 2회차 개정 시 §1 결정된 것 표에 D-15 (재무 API 6건 · `financial-snapshot.mjs:120~131` 실측) 로 옮겼으나 리뷰어 안내 목록에는 잔존해 있었다.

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
- **§9 월중 배율 축소 매도 배선** — 백로그 **Y-2** (`trading-planner` 선행 · 리뷰 신고 1 의 조건대로 등재됨). ③ 은 `selectShrinkTargets`·계측·`factorRank` 까지만 만든다
- **코어·새틀라이트 슬롯 분할 (P3)** — 백로그 **Y-4.** 아래 결론 참조

**P3 (코어가 `maxPositions` 슬롯을 전부 먹어 그날 새틀라이트 0건) — 기획자 결론 (5회차):**
**의도가 아니다. 그러나 ③ 에서 규칙을 넣지 않는다.** 코어와 새틀라이트는 **예산이 이미 분리**돼 있는데(② `coreBudgetKRW`/`satelliteBudgetKRW`) **슬롯(`regimeMaxPositions`)만 공유**하는 비대칭이 원인이고, 이것을 제대로 고치려면 ② §7-A 의 *"후보 수 ≤ `regimeMaxPositions`"* 검증 자체를 바꿔야 한다 — **승인 완료된 ② 의 계약 변경**이라 ③ 범위를 넘는다. 노출 빈도는 리뷰어가 적은 "상시" 가 아니라 **코어를 편성하는 월 1일**이고, 잃는 것은 자금이 아니라 **그날 하루의 새틀라이트 기회**이며 다음 거래일에 정상 편성된다. **수용 가능한 부채로 판단하고 백로그 Y-4 로 넘긴다** (④ 다전략의 슬롯 배정 절차와 함께 설계한다).

---

## 면책

이 문서는 투자 자문이 아니다. 여기 실린 팩터·유니버스·배율·손절폭의 어떤 값도 수익을 보장하지 않으며,
모의투자 성과는 실거래를 보장하지 않는다.

---
## 16. 구현 · 리뷰 1회차 (2026-08-31) — **반환 (차단 7 · 권고 7)**

### 16.1 구현 산출물

`trading-engineer` · **신설 2 · 수정 11 · +1,221줄.**

| 파일 | 한 일 |
|---|---|
| `scripts/core-monthly.mjs` (신설) | 마스터 다운로드·cp949 파싱·자기검증(§5) · 팩터 5축 percentile 스코어링(§6) · 월경계 편성 12절차 `maybeMonthlyCoreRefresh`(§7.2) · 강제 리밸런싱 소비(§7.4) · 아카이빙(§10) · `selectShrinkTargets`(§9.3) · `planCoreCandidate`(§4.4·§4.5) |
| `supabase/migrations/0016_monthly_track.sql` (신설) | `schema_version → 16` 만. 컬럼 신설 0건 · 구독 3종 유지 · `replica identity full` 미부여 |
| `engine/calendar.mjs` | `isMonthlyTriggerDay()`(§7.1) — 거래일 판정 소유자에 붙임 (사본 없음) |
| `engine/daemonPid.mjs` | `runningBuildPlanPid`·`acquireBuildPlanLock`(§0.4) — write-then-check · 상한 30분 |
| `engine/paths.mjs` | `archivePath()` |
| `engine/daemon.mjs` | `lastPriceAt`(§2.2 · 3곳) · 진입 시 `factorRank` embed |
| `scripts/build-plan.mjs` | pid lock read-only → `acquireBuildPlanLock` · 코어 예약 stale 세 조건 AND · `maybeMonthlyCoreRefresh` 통합 · 코어 후보 편성 루프 |
| `scripts/apply-plan.mjs` | **§7.3.1 규칙 4개** · `validateMonthlyTrigger`(§7.3) · warnings 화이트리스트 +3종 · 코어만 `takeProfit: []`·`riskReward` 면제(§4.5) |
| `scripts/rollover-lines.mjs` | `holdingDays > 5` 룰에 `capitalBucket !== 'core'` 선행 조건(§8) |
| `.claude/agents/trade-strategist.md` | §4.6.3 **원문 그대로** 교체 — 리뷰어 difflib 대조 통과 (월권 없음) |
| `scripts/test-gate.mjs` | G-M1~G-M27 + 파생 38건 |
| `.gitignore` | `archive/` 추가 (**차단 7 — 선행 슬래시 누락**) |

**검증 (오케스트레이터 독립 재실행):** `test-gate` **244건** (기준선 206 · +38) · `test-supabase-mirror` **419건 / 0 실패** · GUI 빌드 2종 통과 · `supabase-selftest` 원격 v16 정합.

**G-M24 변이 관측 성공 (§13 검증 1번 · 동어반복 방지).** 구현 **전** 실행 원문:

```
G-M24 코어 예산 합계가 coreNewEntryCapKRW 를 넘으면 거부한다 (money · §7.3.1)  [FAIL]
   이중 계상을 통과시켰다 — 코어 노출 상한이 무력화된다: 계획 저장: state\plan-2026-08-31.json
```

`coreExposureCapKRW=4,000,000 · coreReservedByHoldings=3,000,000 · coreNewEntryCapKRW=1,000,000` 인 계획에 코어 예산 2,000,000 이 담겼는데 **현행 코드가 exit 0 으로 저장까지 했다.** ③-1 이 가상의 구멍이 아니었음이 실증됐다.

### 16.2 실측 미제 해소 (U-1·U-2·U-4·U-5)

| # | 실측값 (2026-08-31) |
|---|---|
| U-1 | `Last-Modified: Mon, 31 Aug 2026 01:55:02 GMT` → **일 단위 갱신.** §5.5 의 15일 임계는 넉넉하다 |
| U-2 | 섹터코드 부여 **201건** (rowCount 2,566 · K100=100 · K50=50 — §5.2 표와 일치) |
| U-4 | **종목당 21.0초 · 99종목 34.6분.** 이론 12.5분의 **2.8배** — §7.2 의 08:50 게이트를 깬다 (차단 B4·B5 의 뿌리) |
| U-5 | HTTP 200 · 119,244 bytes · 128ms. 관측 구간 실패 0건 |

**추가 실측 발견:** KOSPI100 에 **영숫자 단축코드**가 실재한다 (`0126Z0` 삼성에피스홀딩스). `getFundamentals`·`getPrice`·`apply-plan` 이 공통으로 거는 `/^\d{6}$/` 계약에 걸리는 **매매 불가 종목**이라 유니버스에서 제외 → `universeSize` 는 100 이 아니라 **99**. 안 뺐으면 매달 재무 수집이 던지고 계획이 통째로 거부됐다.

### 16.3 리뷰 차단 7건 — **다음 세션의 진입점**

| # | 등급 | 지점 | 내용 · 손실 경로 | 담당 |
|---|---|---|---|---|
| **B1** | `guess:` | `core-monthly.mjs:495` | **모멘텀 원천이 비어 있다.** §6.1 은 `state/candles/<ticker>.json` 을 읽는데 `fetch-candles.mjs::candleTargets` 는 **보유 ∪ 당일 계획 후보**만 수집한다. 실측 `ls state/candles/` → **3건** (000660·005930·035420, 전부 KOSPI100). `factorAxes` 가 나머지 96종목을 null 로 걸러 `entries.length≈3` → `computeFactorScores(n=3)` 이 percentile 0/0.5/1 을 만들고 상위 N 이 그 3건 전부. **개발자 보고("코어 후보 0건")는 틀렸다 — 0건이 아니라 3건이고 실제로 매수된다.** 팩터 근거 없는 종목에 `coreBudgetKRW/10` 씩 실주문. n=1 이면 그 1종목이 `factorScore=1.0` | `trading-engineer` |
| **B2** | `guess:` | `core-monthly.mjs:522` | **증거 위조.** `universeSize: universe.length`(=99) 를 기록하지만 실제 스코어링은 3건. 계획 파일·아카이브·apply-plan 검증이 전부 "99종목에서 뽑았다" 고 말한다. **조치:** `scoredCount` 신설 · `scoredCount/universeSize` 가 임계 미만이면 §5.3 과 같은 형태로 **fail-closed**(코어 0건 + `CORE_MASTER_STALE`). 유니버스 캔들 수집(약 495 KIS 호출/회)은 **제0원칙상 사용자 승인 사항**이므로 승인 전까지 fail-closed 가 유일한 안전 경로 | `trading-engineer` |
| **B3** | **`stoploss:`** | `rollover-lines.mjs:209` | **코어 손절폭 -8% 가 하루 만에 -4% 로 좁아진다.** 검산: ref 78,500 진입 → 손절 72,200(-8.0%). 익일 종가 78,600(pnl +0.13% ≥ 0) → `newStop = 78,600×0.96 = 75,456` → floorTick 75,400 > 72,200 → 상향 성립 → **평단 대비 -3.95%.** `stopLoss.pct` 도 -4 로 덮여 복원 근거 소멸. §4.5 의 "-8% 초기값 · 월 단위 보유" 근거가 하루 만에 사라지고 정상 월간 변동에서 코어가 시장가 청산된다. **"④ 범위" 라는 개발자 판단은 오답 — ③ 이 처음 생성한 코어 포지션의 불변식이 깨지는 축이라 ③ 이 만든 새 결함이다.** §8 이 5일 룰만 막고 L209 를 안 막은 것이 스펙 누락. **조치:** `pos.capitalBucket !== 'core'` 를 L209 분기에도 (L185 와 같은 형태 · 1줄) | `trading-engineer` |
| **B4** | `ratelimit:` | `gui/main/daemonControl.ts:236` | **데몬 자동 START(08:50)가 build-plan 락을 보지 않는다.** U-4 34.6분이면 08:30 시작 → 09:05 종료라 **08:50~09:05 에 build-plan 의 KIS 조회와 데몬 손절 감시가 별 프로세스로 겹친다.** 예산 0.8건/초 초과 → `EGW00201` → `daemon.mjs` 의 `if (!q) continue` 로 **개장 직후 5분의 손절 판정이 조용히 유실된다.** CLAUDE.md ③-3 이 지목한 그 구멍이고 ③ 이 닫지 못했다. 리뷰어 판정: `runningBuildPlanPid()` 가 pid 생존 + 나이 상한을 이미 가지므로 §0.4 안 A 의 "fail-closed 가 오답" 근거는 여기 성립하지 않는다. **두 안: (a) `checkStartBlocked` 에 build-plan pid 검사 추가 (b) §7.2 R2 대로 KOSPI50 강등** | **`trading-planner`** |
| **B5** | `race:` | `daemonPid.mjs:124` | **`BUILD_PLAN_LOCK_MAX_AGE_MS = 30분 < 실측 34.6분`.** mtime 을 갱신하지 않으므로 **정상 실행이 30분 지점에서 스스로를 stale 로 만들고 두 번째 build-plan 이 락을 얻는다.** 두 프로세스가 KIS limiter 를 갈라 쓰고 `plan-draft`·`factors/latest.json` 을 두고 경쟁. **조치:** 진행 중 mtime touch (우선) 또는 상한을 실측 위로 (근거 주석 필수) | `trading-engineer` |
| **B6** | `bug:` | `core-monthly.mjs:417` | **§7.5 "다음 거래일 자동 재시도" 가 미구현인데 `build-plan.mjs:737` 주석은 있다고 적었다.** 코드는 `monthKey` 불일치에 `CORE_FACTOR_STALE`(warn) 만 남기고 `top: []` 로 끝낸다. 첫 거래일이 DOWNTREND 이거나 마스터 조달이 실패하면 **그 달 전체가 코어 0건**이고 신호는 warn 1건뿐. 2027년에는 `HOLIDAYS` 가 비어 1/1 이 트리거일로 판정되고 1/4 는 false → **1월 통째 스킵.** **다만 §7.5 를 그대로 구현하면 §7.3(`!isMonthlyTriggerDay() && !forced` → 거부)과 충돌한다 — 스펙 내부 모순** | **`trading-planner`** |
| **B7** | `bug:` | `.gitignore:36` | `archive/` 에 선행 슬래시가 없어 **모든 깊이의 `archive` 디렉터리**를 먹는다. 실측: `git check-ignore -v docs/archive/NEWSPEC.md` → `.gitignore:36:archive/`. **워크플로우 D 5번(종결 스펙을 `docs/archive/` 로 이동)이 앞으로 조용히 커밋되지 않는다.** 조치: `/archive/` | `trading-engineer` |

### 16.4 리뷰 권고 7건

| # | 지점 | 내용 |
|---|---|---|
| P1 | `daemon.mjs:661` | 코어의 `strategyKey: 'core-monthly-factor'` 가 진입 시 `activeStrategyKey` 로 덮인다. **지금 고치지 마라** — `strategies` 에 해당 행이 없어 `positions_strategy_key_fk` 로 미러 push 가 통째로 실패한다. ④ 가 시딩과 함께 연다. 코드 주석만 남길 것 |
| P2 | `apply-plan.mjs:170` | LLM 이 임의 후보에 `capitalBucket: 'core'` 만 붙이면 `takeProfit` 필수와 `riskReward > 0` 을 동시에 면제받는다. 트리거일에는 `coreScoring` 도 지어낼 수 있다 (형식 검사만 있고 `cache/factors/latest.json` 대조 없음). **③-1 이 닫으려던 것과 같은 형태의 LLM 경로 fail-open** |
| P3 | `build-plan.mjs:775` | 코어 후보가 `slots` 를 먼저 전부 먹어 트리거일에 새틀라이트 편성 0건 · `regimeSatelliteCapKRW`(자산 60%)가 그날 통째로 논다. TOP_N=10 ≥ 통상 `maxPositions` 라 **상시 발생.** 의도면 스펙 명시, 아니면 슬롯 분할 규칙 필요 — 기획자 |
| P4 | `core-monthly.mjs:362` | `rebalance-request.json` 의 `requestedAt` 미판독 — DOWNTREND 가 3주 이어지면 **3주 전 요청이 예고 없이 발동.** 나이 상한 필요 |
| P5 | `core-monthly.mjs:271` | `selectShrinkTargets`·`appendMonthlyTrackLog` 의 `kind:'trade'` 분기는 호출자가 없다(§9 미배선). **삭제가 아니라 배선이 정답** — 백로그 등재 없이 남기면 "구현됐다" 로 오독된다 |
| P6 | `calendar.mjs:17` | `HOLIDAYS` 가 2026 까지다. **③ 이 이 표에 "그 달의 자금 배분 여부" 를 새로 의존시켰다** — 2027-01-01 이 거래일로 판정되면 1월 코어가 통째 스킵 (B6 과 복합). 매년 갱신 절차 고정 필요 |
| P7 | `core-monthly.mjs:89` | `unzipFirstEntry` 가 data descriptor(GP flag bit 3 · `csize=0`) zip 에서 중앙 디렉터리까지 `inflateRawSync` 에 넘긴다. 현재 KIS zip 은 무해하고 실패해도 §5.3 fail-closed 로 떨어지나, GP flag 확인 1줄이면 원인이 명확해진다 |

### 16.5 개발자 신고 7건 — 리뷰어 판정

| # | 신고 | 판정 |
|---|---|---|
| 1 | **§9 월중 배율 축소 매도 미배선** (`selectShrinkTargets`·계측·`factorRank` 까지만) | **수용 가능한 부채 (조건부).** §9.2 는 "데몬이 append", §9.3 은 "팩터 하위 순" 만 정하고 **판정 시점·매도 수량·멱등 기록·손절과의 순서·미상위 코어의 `factorRank` 규칙이 전부 없다.** 멱등 규약 없이 배선했으면 배율 0.5 가 켜진 **매 tick 마다 축소 매도가 반복**돼 `idem:` 차단감이 됐을 것이다. **멈춘 판단이 옳다.** 조건: 백로그 등재 + CLAUDE.md 헤더에 "③ 미완 1건" 명시. 현재 DOWNTREND 가 신규 진입을 이미 0 으로 만들어 손실 축은 열리지 않는다 |
| 2 | §9.2 작성 주체가 데몬이 아니라 build-plan | **권고 — 기획자 반환.** build-plan 은 하루 1회 08:30 이라 **장중 국면 전환을 원리적으로 기록할 수 없고**, 로그의 목적(왕복 상한 필요성 판단)이 정확히 그 장중 왕복이다 |
| 3 | `log/` → `logs/` | **수용.** `paths.mjs::logsPath` 가 소유. §9.2 의 `log/` 가 오타 |
| 4 | `universeSize` 99 (영숫자 단축코드 제외) | **수용 (스펙 개정 필요).** §5.4 "100 종목" 을 99 로 정정하고 B2 의 `scoredCount` 와 함께 `coreScoring` 표기를 고칠 것 |
| 5 | 파싱 오프셋 227 (스펙은 `row[-228:]`) | **수용 — 코드가 맞다.** 스펙 §5.2 자체가 `row[-228:] (실데이터 227자)` 로 적었다. 파이썬은 개행 포함 줄을 자르므로 페이로드는 227자이고 JS 는 개행을 뗀 뒤라 `slice(-227)` 이 정확. **스펙 본문의 `-228` 리터럴만 정정** |
| 6 | 코어에만 `takeProfit`·`riskReward` 완화 | **수용.** `evaluateHolding`(`risk.mjs:198·205`)·rollover 익절 두 분기(`223·237`)·apply-plan 가격 sanity 전부 `[]` 에서 no-op. **`undefined` 를 코어도 거부한 판단이 특히 옳다** — LLM 누락과 "폭 없음" 을 구분한다 |
| 7 | `maybeMonthlyCoreRefresh` 를 게이트 뒤 배치 | **수용 (개발자 서술이 오히려 보수적).** "대가" 로 적은 것은 실제로는 **이득** — DOWNTREND 날 요청이 보존돼 다음 진입 가능일에 발동한다. 진입 0건인 날 34.6분 KIS 수집을 안 돌리는 것도 옳다. 단 요청 파일 만료 없음(P4) |

### 16.6 리뷰 통과 확인 (재확인 불필요)

- `.claude/agents/trade-strategist.md` — §4.6.3 원문과 **difflib 문자 단위 일치.** 월권 없음 (③-5 재발 없음)
- `test-gate.mjs` — async 콜백 22건 전부 `await check(...)`. `grep "check(.*async" | grep -v "await check"` → 0건
- `core-monthly.mjs:168` — 새 아웃바운드 fetch 1건에 `httpTimeoutMs` + `AbortSignal.timeout` 있음
- `daemonPid.mjs` — **pid 판독 사본 없음.** build-plan 이 직접 import 를 버리고 `acquireBuildPlanLock` 하나로 좁혔다. write-then-check + 실패 시 자기 락 선삭제도 `acquireRolloverLock` 규약과 동일
- `mirror/map.mjs:50` — `positionRow` 화이트리스트라 `lastPriceAt`·`factorRank` 미push. `CAPITAL_SCHEMA_VERSION=15` 유지. 0016 은 버전 bump 만 · 구독 3종·`replica identity` 미변경 · `VITE_APP_MIN_SCHEMA_VERSION` **6 유지**
- `apply-plan.mjs:438·451·459` — **§7.3.1 규칙 1~4 전부 반영** (오케스트레이터 육안 재확인)
- `core-monthly.mjs:557` — 손절 floorTick(내림) · 상한 ceilTick(올림) 방향 정확. 검산 ref 78,500 → min 74,500 / max 82,500 / stop 72,200 전부 KOSPI 100원 호가 정합
- `core-monthly.mjs:444` — §5.5 축 A: `if (parsed)` 안에서만 zip 캐시를 덮으므로 **자기검증 실패 시 이전 좋은 파일이 살아남고 경로 (a)가 성립한다.** 순서 맞음
- `core-monthly.mjs:224` — percentile `i/(n-1)` 이 §6.2 `(rank-1)/(N-1)` 과 동치 · 동점 티커 오름차순 · 6자리 반올림 · 가중치 합 1.0. **결정론 성립**
- `daemon.mjs:845` `lastPriceAt` — 새 결함 아님. `changed=false` 면 `updatedAt` 도 안 찍혀 `fileFresh` 가 false → KIS 재조회(안전 방향)

---

## 17. 5회차 개정 (2026-09-01) — 리뷰 1회차 차단 대응

**담당:** `trading-planner` · **범위:** B4·B6 확정(기획자 차단 2건) + B5 값·B2 임계·B1 규약 + 리뷰어가 "스펙 개정 필요" 로 판정한 것 + P3·P6 결론.
**코드는 쓰지 않았다.** §16 리뷰 원문은 그대로 보존한다.

### 17.1 한 줄 요약

**무거운 KIS 축(마스터 조달 + 재무 수집 34.6분 + 팩터 계산)을 장전 창에서 장후 창으로 옮긴다.** 이 결정 하나가 B4(데몬 START 겹침)·B5(락 상한)·B1(모멘텀 원천 조달 시점)을 동시에 닫고, 유니버스를 KOSPI50 으로 깎지 않아도 되게 만든다.

### 17.2 B4 — 데몬 자동 START ↔ 편성 락 (⚠️ `ratelimit:`)

**리뷰어가 준 두 안 중 어느 것도 단독 채택하지 않았다.**

| 안 | 판정 | 이유 |
|---|---|---|
| (a) `checkStartBlocked` 에 편성 pid 검사 | **부분 채택 (2차 방어)** | 단독이면 **08:50 자동 START 가 차단된 채 그날 감시가 0** 이 된다 — `tickAutoStart` 는 차단 시 `autoStartFired` 를 찍고 카톡 1건만 보내며 **소급 실행이 없다.** 겹침을 막는 대가로 감시를 통째로 잃는다 |
| (b) §7.2 R2 대로 KOSPI50 강등 | **기각** | 08:30 시작 → 08:47:30 종료로 **여유 2.5분.** 21.0초/종목은 평균이고 편차는 미측정이다. 게다가 상위 10 이 상위 20% 가 되어 §6.4 의 신호 근거가 희석된다 |
| **(c) 시간대 분리 (신설)** | **채택 (본체)** | 팩터 스냅샷은 **월 단위 산출물이라 전날 저녁 값과 당일 아침 값이 같다.** 장후로 옮기면 겹치는 창이 **구조적으로 존재하지 않는다.** 유니버스 99 유지 · 비용 0원(같은 KIS 호출을 시각만 옮긴다) |

**확정 규약 (§7.2 재작성 · §7.6 신설):**

1. **단계 A (장후 · `scripts/core-monthly.mjs` CLI)** — 마스터 조달 + 재무 수집 + 팩터 계산 + 스냅샷 저장 + 아카이빙. 워크플로우 C 의 `rollover-lines` 다음. 발동 조건은 `nextTradingDay` 의 ordinal 1~5 + `monthKey` 불일치, 또는 강제 리밸런싱 요청 존재.
2. **단계 B (장전 · `build-plan.mjs`)** — 스냅샷 읽기 전용. **KIS 호출 추가 0회.** 소요 µs~ms.
3. **(a) 2차 방어** — `checkStartBlocked` 에 편성 락 검사 추가. **나이 상한 15분을 GUI 사본에도 넣는다.**
4. **지연 재시도** — 차단 사유가 `계획 편성 실행 중` 일 때만 `autoStartFired` 를 소비하지 않고 20초 폴링으로 재시도한다. **상한 KST 09:00**, 도달 시 카톡 1회 + 확정.

**"트리거일 개장 시각에 감시 공백이 없다" 는 어떻게 보장되는가:**

| 층 | 보장 |
|---|---|
| 1 | 정상 경로에서 장전 KIS 축이 0 이므로 **겹칠 일이 없다** (본체) |
| 2 | 그래도 편성이 아침에 돌면 START 는 **차단이 아니라 지연**이고, 편성이 끝나는 즉시(≤20초) 기동한다 |
| 3 | 09:00 까지도 안 끝나면 **카톡 + GUI 배너 + 감시자 v8(09:15 미기동 경보)** 세 겹으로 알린다 |
| 4 | 편성 락이 stale(15분 초과)이면 자동 무시 — 크래시가 남긴 파일이 START 를 영구 차단하지 않는다 |

### 17.3 B5 — 락 상한·touch (`race:`)

| 상수 | 값 | 비고 |
|---|---|---|
| `BUILD_PLAN_LOCK_MAX_AGE_MS` | **15분** (30분에서 **내린다**) | touch 가 있으면 살아 있는 실행의 락 나이는 ~90초를 넘지 않는다. 상한의 잔존 목적은 pid 재사용 방어뿐이고, 짧을수록 §7.6 지연의 최악값이 짧다 |
| `BUILD_PLAN_LOCK_TOUCH_MS` | **60초** (throttle) | |
| touch 호출 지점 | **3곳** | 재무 수집 루프의 **매 종목 직후**(필수) · 마스터 다운로드·파싱 직후 · 팩터 계산·아카이빙 직후 |
| touch 구현 | `utimesSync` · **소유자 pid 검사 필수** | 남의 락을 touch 하면 그 락이 영원히 안 늙는다 |
| touch 실패 | 무시(로그만) | 락 갱신 실패가 34.6분 수집을 죽이면 안 된다. fail-open 방향 |
| GUI 사본 | **같은 15분** | G-M33 이 두 값의 일치를 검사 |

### 17.4 B6 — §7.5 ↔ §7.3 모순 (`bug:`)

**§7.3 을 고쳤다 (§7.5 가 아니라).** 게이트의 목적은 *"달력의 특정 하루에만 산다"* 가 아니라 *"월 1회를 넘겨 사지 않는다"* 이고, 후자는 재시도 창으로도 지켜진다.

| 항목 | 확정 |
|---|---|
| 재시도 창 | **그 달의 1~5번째 거래일** (`CORE_REFRESH_MAX_ORDINAL = 5`) |
| 판정 함수 | `tradingDayOrdinalInMonth(date)` 신설 · `isMonthlyTriggerDay = (ordinal === 1)` 로 **재정의**(두 셈이 갈라지지 않게) |
| **새 필드·새 warning code** | **0건.** `coreRetryOfMonthKey` 같은 필드를 만들지 않는다 — 재시도 사실은 `asOfDate` + `coreScoring.monthKey` 조합으로 이미 관측된다 |
| apply-plan 이 재시도를 통과시키는 방법 | **규칙 1**(ordinal 1~5 또는 `forcedRebalance`) + **규칙 2**(스냅샷 3자 대조: `monthKey` · `consumedOnDate === asOfDate` · 티커 부분집합) |
| 재시도 상한 초과 (ordinal ≥ 6) | 그 달은 코어 없이 지나간다. 장전이 매일 **`CORE_FACTOR_STALE` severity `block`** 을 실어 카톡·배너로 알린다. 새틀라이트는 정상 |
| 중복 편성 방지 | `monthKey` 일치 → 장후 발동 false · `consumedOnDate` 가 어제 이전 → 장전 편성 0건. **한 달에 두 번 사는 경로 없음** |
| 부수 효과 | **P2(LLM 이 `coreScoring` 을 지어내 코어 후보를 끼워 넣는 fail-open)가 규칙 2 로 함께 닫힌다.** P2 를 별도로 다시 설계하지 마라 |

**P6(HOLIDAYS) 결합:** 2027 표가 비어 1/1 이 ordinal 1 로 오판돼도 **공휴일이라 아무도 실행하지 않고**, 1/4 장후에 재시도 창(ordinal 2~3) 안에서 정상 편성된다. *"2027년 1월 통째 스킵"* 경로가 닫혔다. 갱신 절차는 §7.1.1 · 강제 장치는 **G-M32**(12/15 이후 다음 해 항목 0건이면 test-gate FAIL).

### 17.5 B2 — 채점 커버리지 fail-closed 임계 (⚠️ money)

```
scoredCount / universeSize >= 0.70     AND     scoredCount >= 30
```

- 미달 시: **코어 0건** · `cache/factors/latest.json` **미갱신** · **아카이빙 안 함** · `CORE_FACTOR_STALE` **severity `block`** 1건(메시지에 숫자 포함) · **apply-plan 은 통과**.
- **새 warning code 를 만들지 않는다** — 화이트리스트 7종 유지(§4.3·`apply-plan.mjs::validateWarnings`·프롬프트 세 곳 정합 비용을 늘리지 않는다).
- `coreScoring.scoredCount` 신설(§4.1). `universeSize`(99)와 **별 필드**다 — 이 둘을 같은 값으로 적은 것이 B2 의 "증거 위조" 였다.
- 근거는 §6.6 표. 요약: 0.70 은 *"상위 10%" 라는 진술이 거짓이 되지 않는 하한*, 30 은 *`TOP_N=10` 이 채점 집합의 1/3 을 넘지 않는 하한*.

### 17.6 B1 — 모멘텀 원천 조달 규약

**전제:** 유니버스 캔들 수집은 **2026-08-31 승인 완료**(백로그 Y-1 · D 1회 · 99종목 · 매일 · 1.9분 · 0원). **재승인을 요청하지 마라.**

| 항목 | 확정 (§6.1.1) |
|---|---|
| 경로 | `scripts/fetch-candles.mjs` **하나** (복제 금지) |
| 호출량 | **D 단일 창 · 100봉 · 종목당 1회.** 현행 `PERIOD_PLAN`(D 3 + W 1 + M 1 = 5회)을 **그대로 쓰지 않는다** — 495회 추정의 출처가 그것이다 |
| 대상 | 유니버스 − `candleTargets(보유 ∪ 당일 계획 후보)` — **겹치면 기존 전체 계획(D250/W/M)이 이긴다** |
| 병합 | **`want = max(기존 periods.D 길이, 100)`** — ⚠️ 없으면 보유 종목의 D 250봉이 100봉으로 잘려 프론트 120일선이 깨진다 |
| 시점 | **매일 장후**, `settle-day` 의 기존 캔들 수집 직후. **`runningDaemonPid()` 스킵 규약 상속** |
| 유니버스 원천 | `cache/master/kospi_code.parsed.json` · 없으면 **건너뛴다**(마스터 조달은 §7.2.A 만 소유) |
| 실패 | 개별 종목만 건너뛴다 · 재시도 없음(다음 날 정산이 받는다) · 실패 목록 로그 |
| 미러 push | **없음** |

**§6.6 가드는 그대로 유지된다** — 승인은 "수집을 한다" 이지 "수집이 늘 성공한다" 가 아니다.

#### 17.6.1 캔들 신선도 가드 — ❌ **미채택 (사용자 결정 2026-09-01 · 기각)**

*"봉이 낡았는지"* 를 §6.6 옆에 **세 번째 fail-closed 조건**으로 더하자는 안이 5회차에서 두 차례(종목 단위 → 집합 단위) 검토됐다. **근거 4건이 전부 무너져 기각한다. 코드는 만들지 않는다.**

> **⚠️ 이 표가 이 절의 목적이다.** 다음 리뷰·다음 스펙이 같은 제안을 되살리지 못하게 하려고 남긴다.
> **재판단 대상이 아니라 기각이므로 백로그에도 등재하지 않았다.** 되살리려면 아래 4건 중 **어느 것이 바뀌었는지**를 먼저 제시해야 한다.

| # | 제기된 근거 | 왜 무너졌나 |
|---|---|---|
| 1 | *"종목마다 낡은 정도가 달라 percentile 순위가 뒤섞인다"* | **수집이 멈추면 전 종목이 똑같이 낡는다.** 측정 시점만 과거로 옮겨질 뿐 순위는 내부적으로 일관되다. 낡음이 갈리는 것은 특정 종목 수집이 **반복** 실패할 때뿐이고, 그건 §6.1 결측 경로가 이미 처리한다 |
| 2 | *"낡은 캔들이 진입가 창을 어긋나게 한다"* | **가격 축은 캔들과 무관하다.** `build-plan.mjs:800` 이 `const ref = Number(q.previousClose)` — **`getPrice` 실시간 응답**이다. `planCoreCandidate` 의 `minPrice`·`maxPrice`·`stopPrice` 가 전부 이 `ref` 파생이라 낡은 봉이 닿지 않는다 |
| 3 | *"거래정지 종목이 낡은 봉으로 상위 N 에 들어 매수된다"* | **이미 닫혀 있다.** `build-plan.mjs:812` 의 `screenStatus(q.status)` 를 코어도 우회하지 않는다 — 정지 종목은 `continue` 로 빠져 **슬롯만 비고 매수까지 가지 않는다** |
| 4 | *"수집이 조용히 몇 주 멈추면 낡은 파일이 그대로 남는다"* (마지막까지 남았던 근거) | **`fetchSeries` 는 증분 수집이 아니다.** `fetch-candles.mjs:159` 가 저장된 마지막 봉에서 이어받지 않고 **`to = today` 에서 과거로 `windowDays` 창을 잡아 최근 구간을 통째로 다시 받는다** — `byDate` Map 이 중복을 흡수한다. **며칠·몇 주 멈췄다가 재개하면 그 갭이 다음 1회 실행으로 저절로 메워진다.** 게다가 5회차가 갱신한 워크플로우 C 는 **캔들 수집(1단계)과 코어 편성(3단계)을 같은 장후 실행에 연달아** 둔다 — 워크플로우를 돌렸으면 편성 시점의 캔들은 **정의상 신선**하고, 둘 다 `runningDaemonPid()` 로 **함께** 건너뛴다 |

**남는 창은 두 가지뿐이다** — `--no-candles` 를 붙이고 편성까지 돌리는 경우, 또는 유니버스 캔들만 통째로 실패하고 편성은 성공하는 경우. **가중치 0.20 축 하나를 위해 fail-closed 조건을 늘릴 값어치가 없다.**

**§6.6(커버리지 0.70 AND 30건)은 그대로다** — 그것은 채택된 B2 조치이고 이 기각과 무관하다.

### 17.7 B3 인접 — `pnlPct >= 6` 본전 상향 (⚠️ `stoploss:` · 기획자 판정)

**판정: (나) 코어 제외.** 단, 분기마다 조건을 흩뿌리지 않고 **선행 가드 하나로 통합**한다. 규칙 원문·코드 형태·위치 제약은 **§4.5.1**.

| 안 | 판정 | 이유 |
|---|---|---|
| (가) 그대로 둔다 | ❌ | 본전 상향은 **§4.5 가 열거한 세 청산 경로(월간 리밸런싱 탈락 · -8% 손절 · 일일손실) 중 어느 것도 아니다.** `stopLoss` 필드를 쓸 뿐 기능적으로는 §4.5 가 "폭 없음" 으로 못 박은 **익절 트리거**다. 같은 분기가 §4.5 가 금지한 **트레일링**도 켠다 |
| **(나) 코어 제외** | **✅** | **새 리스크 판단이 아니라 §4.5 본문의 집행.** 본전 상향 뒤에는 평단 대비 **-0.1% 되돌림 한 번**에 청산되는데 그것은 KOSPI 대형주의 **정상 월간 변동**이다. 게다가 §7.3 게이트 때문에 **그 달 안에 되살 수 없어 코어 예산이 통째로 논다**(③ 고유 비대칭 · 새틀라이트도 못 쓴다) |
| (다) 코어 전용 임계 (+12% 등) | ❌ | **근거 없는 숫자다.** 카탈로그 §1.1·검수 모두 이 값을 다루지 않았다 — 스펙에 숫자를 지어 넣는 것은 이 프로젝트가 반복해 밟은 함정 |

**리스크 예산을 넘기지 않는가 (확인):** (나)는 "+6% → -8%" 시나리오의 손실을 0 에서 **-8%** 로 되돌린다. 그러나 **-8% 는 §4.5 가 이미 승인한 종목당 예산**(코어 1종목 ≈ 자산 4% → 자산 대비 **0.32%**)이고, 일일손실 청산은 그대로 산다. **승인된 예산을 기회적으로 줄이지 않는 것**이지 늘리는 것이 아니다.

**인접 두 축:** **트레일링**(같은 분기 후반)과 **익절 두 분기**는 코어에서 **오늘도 no-op** 이다(`trailingStop` 미생성 · `takeProfit: []` · 리뷰 §16.5 신고 6). 가드는 그것을 **구조적으로** 닫는다 — **오늘 no-op 인 것에 안전을 의존시키지 않는다**(④ 가 코어에 `takeProfit` 을 줘도 국면값이 덮지 못한다).

**⚠️ 위치 제약:** 가드는 `STOP_BELOW_CLOSE`(현행 L169) **뒤**여야 한다. 앞에 두면 **-8% 손절선이 발화하지 않는다 — B3 보다 큰 사고다.** **G-M44** 가 이 축을 잠근다.
**B3 이 L209 에 넣은 `capitalBucket !== 'core' &&` 는 이 가드가 흡수하므로 제거한다** (같은 규칙의 소유자를 둘로 두지 않는다 · 동작 동일).

### 17.8 리뷰어 "스펙 개정 필요" 3건 (§16.5)

| 신고 | 조치 | 지점 |
|---|---|---|
| 3 | `log/` → **`logs/`** (`paths.mjs::logsPath` 가 소유) | §9.2 |
| 4 | "100 종목" → **99** · `coreScoring.universeSize=99` · **`scoredCount` 신설**로 표기 분리 | §5.4 · §4.1 · §6.6 |
| 5 | `row[-228:]` 리터럴 → **227** (코드가 맞다 · 파이썬은 개행 포함 줄을 자른다) | §5.2 |

### 17.9 개발자 신고 1 (§9 미배선) — 조건 이행

리뷰어 판정 *"멈춘 판단이 옳다 (조건부)"* 의 조건 2건을 이행했다:
- **백로그 등재** — [`WORK-NEXT-backlog.md`](../WORK-NEXT-backlog.md) **Y-2** (미정 5건 나열: 판정 시점·매도 수량·**멱등 기록**·손절과의 순서·미상위 코어 `factorRank`).
- **CLAUDE.md 헤더 명시** — 이미 *"③ 이 남긴 미완 1건"* 으로 적혀 있다.
- **이번 세션에서 §9 를 설계하지 않았다** (등재까지가 범위).

### 17.10 개정된 §절 목록

| §절 | 성격 | 내용 |
|---|---|---|
| 머리말 | 신설 | 5회차 개정 요약표 |
| §0.4 · **§0.4.1 신설** | 재작성 | 락 상한 15분 · touch 60초 · 호출 지점 3곳 · 락 소비자 2개(장전/장후) |
| §4.1 | 개정 | `coreScoring.scoredCount` 신설 · `universeSize` 99 · `asOfDate` 의미 |
| §4.3 | 개정 | `CORE_FACTOR_STALE` severity `warn`/`block` 병기 + block 규약 |
| **§4.5.1 신설** | 신설 | ⚠️ `stoploss:` — **코어의 라인은 rollover 가 건드리지 않는다** (B3 인접 · 선행 가드) |
| §4.6.3 | 표적 개정 | 프롬프트 1문장 — "트리거일이 아닌 날 거부" → "스냅샷과 대조해 거부" |
| §5.2 | 정정 | 227 |
| §5.4 | 재작성 | 99 · U-4 실측 확정 · **R2(KOSPI50 강등) 철회** + 저울질 표 |
| §6.1 · **§6.1.1 신설** | 확장 | 모멘텀 조달 규약 9항 |
| **§6.6 신설** | 신설 | 채점 커버리지 fail-closed |
| ~~§6.6.1~~ | ❌ **기각** | 캔들 신선도 가드 — **미채택 (사용자 결정 2026-09-01).** 절은 삭제했고 §6.6 말미에 한 줄 · 철회 근거 4건은 **§17.6.1** |
| §7.1 · **§7.1.1 신설** | 재작성 | `tradingDayOrdinalInMonth` · `CORE_REFRESH_MAX_ORDINAL=5` · HOLIDAYS 갱신 절차 |
| §7.2 | **재작성** | 단계 A(장후)/단계 B(장전) 분리 · 구 12절차는 `<details>` 로 보존 |
| §7.3 | **재작성** | 규칙 1(재시도 창) · 규칙 2(스냅샷 대조) · 규칙 3(형식) |
| **§7.3.2 신설** | 신설 (2차) | **소비 표기의 소유자 = apply-plan** · 순서(표기 → 저장) · 리뷰 2회차 기획자 판정 |
| §7.4 | 개정 | 소비 지점 장후 이동 · **P4 나이 상한 7일** |
| §7.5 | 재작성 | 2층 재시도 · 시나리오 검산표 |
| **§7.6 신설** | 신설 | 자동 START 지연 재시도 |
| §8 | 주석 추가 | *"§8 은 5일 룰만 다룬다 — 손절선 재배치 축은 §4.5.1 소유"* |
| §9.2 | 정정 | `logs/` |
| §10.1 | 개정 | 저장 지점 장후 이동 · 커버리지 미달 시 아카이빙 금지 |
| §7.5 | 확장 (2차) | **알려진 한계 표** — 재시도가 흡수하는 범위·안 하는 범위 |
| §11.1 | 확장 | **G-M29~G-M39 + G-M42~G-M46 신설 (16건)** · G-M9·G-M22·G-M37 개정. **G-M40·G-M41 은 §6.6.1 기각과 함께 소멸** |
| §14 | 확장 | 5회차 필수 확인 8항 |
| §15 | 확장 | **P3 결론** · Y-2·Y-4 링크 |

### 17.11 배정

| 작업 | 담당 | 비고 |
|---|---|---|
| §7.2 단계 A/B 분리 · §7.3 재작성 · §7.4·§7.5 · §6.6 · §6.1.1 · §0.4.1 구현 | `trading-engineer` | ⚠️ `money:`·`race:`·`ratelimit:` 축 |
| §7.6 GUI 지연 재시도 (`daemonControl.ts`) | `trading-engineer` | GUI main 은 TS · 렌더러 변경 없음 |
| **§4.5.1 선행 가드 (B3 인접)** | `trading-engineer` | ⚠️ **`stoploss:`** — 위치 제약(L169 뒤) 필수 · L209 조건 제거 |
| **§7.3.2 소비 표기 이동 (리뷰 2회차)** | `trading-engineer` | `build-plan.mjs:851~856` 호출 **제거** → `apply-plan.mjs` `:705` 뒤 · `:708` 앞. ⚠️ **순서 고정** · 새 필드·code·락 **0건** |
| ~~캔들 신선도 가드~~ | ❌ **기각** | **사용자 결정 2026-09-01 · 배정 없음 · 백로그 등재 없음.** `calendar.mjs::tradingDaysAgo` 도 **만들지 않는다** |
| B3(`rollover-lines.mjs:209` 코어 손절) · B7(`.gitignore` `/archive/`) | `trading-engineer` | 리뷰어 지시 그대로 (B3 은 §4.5.1 이 흡수) |
| 워크플로우 C 문서 갱신 (`CLAUDE.md` · `docs/COMMANDS.md`) | `trading-engineer` | 장후 정산에 유니버스 캔들 + 조건부 코어 편성 2단계 추가 |
| **장후 정산 자동화** | — | **사용자 승인 완료 · 별도 스펙** (백로그 **Y-5**) · 이번 범위 아님 |
| GUI *"다음 장후에 재편성"* 버튼 | — | **④ 로 미룸** (§15) |
| 구현 리뷰 (2회차) | `code-reviewer` | §14 "5회차 개정분 필수 확인" 부터 본다 |
| 커밋·배포 | `git-release-manager` | 사용자 요청 시 |

### 17.12 검증 방법

```
1. node scripts/test-gate.mjs           → G-M1~G-M39 + G-M42~G-M46 전부 ✅
                                          (5회차 신설 16건 · G-M40·G-M41 은 §6.6.1 기각으로 없다)
2. STOCK_ROOT=<임시> node scripts/core-monthly.mjs   → 단계 A 단독 실행 · 락 touch 관측
3. STOCK_ROOT=<임시> node scripts/build-plan.mjs --candidates <후보.json>
                                        → 단계 B 가 KIS 재무 호출을 0회 하는지 (로그로 확인)
4. node scripts/apply-plan.mjs ...      → §7.3 규칙 1·2 통과/거부 4케이스
5. npm --prefix gui run build:renderer && build:main   → GUI 빌드 2종
```

**동어반복 방지 (§13 검증 1번과 같은 요구):** **G-M35 는 구현 전에 실패해야 한다.** 현행 `tickAutoStart` 는 편성 락을 아예 보지 않으므로 `'started'` 를 반환한다 — 그 원문을 캡처해 §17 에 남겨라. **G-M45 도 같다** — 현행은 `build-plan.mjs:853` 이 이미 소비를 찍으므로 apply-plan 거부 뒤에 `consumedOnDate` 가 남아 실패해야 한다.

### 17.13 리뷰 2회차 기획자 판정 1건 — 소비 되돌림 창 (2026-09-01)

**리뷰 2회차 = 차단 1 · 권고 5.** 그중 기획자로 넘어온 **1건**만 여기서 판정한다(차단 1건 + 권고 3건은 `trading-engineer` 담당 · §6.6.1 은 기각 상태 유지).

**대상:** `build-plan.mjs:851` 의 `markConsumed` 가 **build-plan 시점**에 찍혀, apply-plan 이 그 계획을 **다른 사유**로 거부해도 소비가 되돌아오지 않는다.

**판정: (나) 스펙에서 닫는다 — §7.3.2 신설.** 다만 **되돌림 규약을 만들지 않는다.** `markConsumed()` 를 **부르는 지점만 build-plan → apply-plan 으로 옮긴다.**

| 축 | 판단 |
|---|---|
| **노출 빈도** | 생각보다 **작다.** §7.2.B (b) 가 `consumedOnDate === 오늘` 을 재편성 허용으로 뒀으므로 **같은 날 재실행이 정상 복구 경로**다. 실제로 무는 것은 *"ordinal 1 일에 거부 + 그날 안에 복구 실패"* 로 좁혀진다 |
| **거부가 버그를 뜻하는가** | **아니다.** `apply-plan` 거부 사유는 버그류(`:275~467` 산식)와 **환경류**(`:590`·`:595`·`:604`·`:612`·`:621`·`:624`·`:660`·`:694`)로 갈리고 **후자는 정상 운영에서 난다.** `:660` 메시지가 *"trade-strategist를 재실행하세요"* 인 것이 그 증거다. 게다가 `errors` 를 모아 마지막에 exit 1 하므로 **새틀라이트 1건의 시세 조회 실패가 코어 10종목을 함께 떨어뜨린다** |
| **LLM 경로** | 룰 경로보다 **넓다.** `trade-strategist` 가 초안의 코어 후보를 옮기지 않으면 코어 0건 계획이 되는데, 현행은 build-plan 이 이미 소비를 찍은 뒤다 → 그 달 코어가 사라진다. **개정이 이 경로도 함께 닫는다**(코어가 실제로 실린 계획이 통과했을 때만 찍으므로) |
| **결과의 무게** | **자본 손실이 아니라 기회 손실**(자산 40%가 그달 현금으로 남는다) · 다음 달 자가 회복. 그러나 **§7.2.B (c) 가 warning 을 내지 않아 조용하다** — 이 프로젝트가 반복해 밟은 함정이 정확히 그것이다 |
| **(나)의 대가** | **거의 없다.** 되돌림·지연 기록·새 필드·새 warning code·새 락 **전부 0건.** 호출 지점 이동 + 검증 1줄 완화 = **코드가 늘지 않고 준다.** "노출이 작은데 멱등 규약을 새로 만드는 과잉" 에 해당하지 않는다 |
| **경합** | **새로 생기지 않는다.** 쓰는 프로세스 수는 그대로(단계 A 생성 · 표기 1회)이고, 개정 후 build-plan 은 이 필드를 **읽기만** 하므로 build-plan ↔ apply-plan 경쟁 경로가 **사라진다.** `writeJSON` 의 `.tmp`→`rename` 유지 · **apply-plan 에 락을 붙이지 않는다**(붙이면 편성 중 apply-plan 이 튕겨 그날 계획이 통째로 없어진다) |

**⚠️ 순서가 규칙의 일부다:** **소비 표기 → 계획 파일 저장.** 반대 순서의 실패는 *"한 달에 두 번 매수"*(money)이고, 이 순서의 실패는 *"그 달 코어를 잃음"*(기회)이다. **무게가 다르므로 안전한 쪽으로 고정한다.**

**(가) 백로그를 고르지 않은 이유:** 노출 빈도만 보면 (가)도 방어 가능했다. 그러나 **(나)의 비용이 백로그 항목 하나를 쓰는 비용과 비슷하고**, 개발자가 지금 붙어 있으며, 남는 결과가 **조용한 실패**다. 셋이 겹치면 지금 닫는 쪽이 싸다.

**남긴 것 (§7.5 알려진 한계 표):** *"apply-plan 거부 → 그날 복구 못 함"* 과 *"표기 성공 후 저장 실패"* 두 행은 **의도적으로 열어 둔다.** 닫으려면 "그 달 코어를 못 샀다" 를 관측하는 별도 축(월말 점검·알림)이 필요하고 ③ 범위 밖이다. **다음 리뷰가 결함으로 다시 올리지 않도록 표에 명시했다.**

### 17.14 사용자 결정 · 미확정 항목

| # | 항목 | 상태 (2026-09-01) |
|---|---|---|
| 1 | **장후 정산의 자동화** | ✅ **사용자 결정 완료 — 자동화한다.** 다만 **이번 범위가 아니다** → 백로그 **Y-5** 로 이관. 이유 ⓐ 장후 정산에 `rollover-lines`(익일 손절선 재배치)가 들어 있어 **익일 매매에 직접 영향을 주는 리스크 축**이라 별도 스펙이 필요하다 ⓑ 개발자가 지금 `settle-day`·`core-monthly`·`daemonControl.ts` 를 동시에 고치는 중이다. **③ 리뷰 통과 후 착수.** ③ 은 **수동 실행 전제로 성립한다**(§7.5 재시도 창이 하루 빠뜨림을 흡수) |
| 2 | **캔들 신선도 가드** | ❌ **사용자 결정 완료 — 미채택 (기각).** §6.6.1 절은 **삭제했다** · §6.6 은 그대로. **근거 4건이 전부 무너졌고 원문은 §17.6.1** 에 남겼다(마지막 근거는 `fetchSeries` 가 창 기반 재수집이라 갭이 자가 치유되고, 워크플로우 C 가 수집과 편성을 같은 실행에 붙였다는 것). **재판단 대상이 아니므로 백로그에도 등재하지 않았다** |
| 3 | **`live` 전환** | 변동 없음. 승인 없음 |
