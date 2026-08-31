# 스펙 ③ — 월간 트랙 (팩터 스코어링 · 고정 유니버스 · 월경계 트리거 · 아카이빙)

**상태:** `구현 완료 · 리뷰 반환` — 스펙 4회차 승인 (2026-08-31) · **구현 1,221줄 (2026-08-31)** · `code-reviewer` 1회차 리뷰 **차단 7건 · 권고 7건 · 반환** (§16). **차단 7건 수정이 다음 세션의 진입점이다** — 담당 `trading-engineer` (차단 5건) + `trading-planner` (차단 2건 · §16.3). 구현 코드는 커밋됐으나 **리뷰 미통과 상태**다 (2026-08-31 사용자 결정 — 브리핑 트랙 보류로 실행 경로가 없어 실질 위험 없음).
**작성:** 2026-08-30 (1회차 초안) · **개정:** 2026-08-30 (리뷰 1회차 차단 5 + 권고 3 반영 · 2회차) · **재개정:** 2026-08-30 (리뷰 2회차 차단 7 + 권고 3 반영 · 3회차 · `trading-planner` 담당) · **4회차 표적 개정:** 2026-08-31 (② 구현 리뷰가 남긴 §16.3 5건 봉합 · `trading-planner` 담당)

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
- [`../WORK-2026-08-26-strategy-catalog-review.md`](../WORK-2026-08-26-strategy-catalog-review.md) §2.6 (월간 트랙 우선 착수) · §6 (5단계 분해 · 실측 미제 목록) · §B-5 (백테스트 제약 · 아카이빙)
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
const BUILD_PLAN_LOCK_MAX_AGE_MS = 30 * 60 * 1000  // 30분 상한 (재무 수집 12.5분 · 여유 포함)

export function runningBuildPlanPid() {
  const pid = livePid(BUILD_PLAN_PID_FILE)
  if (!pid) return 0
  try {
    const ageMs = Date.now() - statSync(statePath(BUILD_PLAN_PID_FILE)).mtimeMs
    if (ageMs > BUILD_PLAN_LOCK_MAX_AGE_MS) return 0
  } catch { return 0 }
  return pid
}

export function acquireBuildPlanLock() {
  // acquireRolloverLock 과 같은 write-then-check 규약
  // 자기 락을 먼저 쓰고 · runningDaemonPid()·runningRolloverPid() 확인
  // 상대가 있으면 자기 락 해제 후 throw
}
```

**규약 잠금 (§7.2 절차 1·12·§7.4 정합):**
- **build-plan pid 락 상한 30분**: 재무 수집 이론 12.5분 · 실측 편차 여유 · 아카이빙 · 그 외 절차 합산. `rollover.pid` 의 10분 상한 (파일 L48) 과 다름을 명시.
- **write-then-check 순서**: build-plan 이 자기 pid 파일을 먼저 쓴 뒤 데몬·재배치를 확인. 두 축이 "상대가 없다" 로 동시 판단하는 창을 없앤다 (L86~87 주석 인용 규약).
- **stale 자동 무시**: pid 생존 + 나이 30분 상한. CLAUDE.md 확정: *"이 축에서 fail-closed 는 오답이다."* 크래시로 남은 락이 다음 실행을 막지 않는다.
- **release 는 `process.on('exit')` 훅**: `acquireRolloverLock` 규약 (파일 L104~111) 을 그대로 따른다.

**개발자 위임 사항:** 실제 구현 (write-then-check 세부·에러 메시지·release 훅) 은 `trading-engineer` 가 `engine/daemonPid.mjs` L44~113 의 `acquireRolloverLock` 패턴을 그대로 참조해 작성한다.

> **4회차 재확인 (③-3 · ②§16.3).** 안 A 는 **build-plan 만 자기 락을 쓰고 데몬·재배치는 그 락을 확인하지 않는다** — 그래서 `state/build-plan.pid` 가 어떤 상태여도 **데몬 기동이 막히는 경로가 없다.** ②§16.3 이 못 박은 *"데몬 기동을 fail-closed 로 막는 것은 오답"* 을 만족한다. 잔존 창(build-plan 이 08:50 을 넘겨 돌면 데몬 자동 START 와 겹친다)의 대응은 §7.2 R2 (유니버스 강등) 가 이미 소유하며 4회차는 이 축을 다시 열지 않는다.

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
| `CORE_MASTER_STALE` | `warn` (기본) · `block` (§5.5 격상 조건: 다운로드/자기검증 실패 **또는** 이전 파일 나이 15일 초과) | 마스터 파일 다운로드/자기검증 실패 · 이전 파일이 있어도 나이 15일 초과 시 (U-1 실측 후 임계 확정) | ③ |
| `CORE_FACTOR_STALE` | `warn` | `cache/factors/latest.json` 이 이번 달 것이 아님 (월초 트리거 미실행) | ③ |
| `CORE_FORCED_REBALANCE` | `info` | 사용자 강제 리밸런싱 소비 (§7.2 절차 2 · §7.4 · **파일 소비 그 자리에서 표기 · 후속 실패 여부 무관**) | ③ (② §11-D-2 이관) |

**severity `block` 격상 시 apply-plan 동작 (C6):** `CORE_MASTER_STALE` 이 `block` 이라도 **apply-plan 은 통과**한다. 계획 자체는 거부하지 않는다. 이유:
- 마스터 파일 stale 은 **유니버스 조달 축**이고, `coreCycleSkipped` (② §11-B-1-fc · 종목 시세 축) 와 실패 축이 다르다 (§5.3 표).
- §5.5 가 이미 "신규 편성 없이 리턴" 을 잠갔으므로 계획의 `candidates[]` 중 코어 후보는 어차피 0건이다 — apply-plan 이 거부하면 새틀라이트 편성까지 잃는다 (안전 축 초과 반응).
- `block` 은 **사용자 카톡 알림 축**이다 — 감시자·`daemon.mjs` 알림 경로가 `severity: 'block'` 인 warning 을 감지하면 사용자에게 카톡을 보낸다 (알림 트리거 실측은 개발자 위탁 · `dashboard-designer` 도 GUI/웹에서 시각 배너 표시).
- 안전 축은 §5.5 의 fail-closed (신규 편성 없음) 가 담당한다. `block` severity 는 관측 가시성을 위한 것이지 apply-plan 게이트가 아니다.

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
   - `candidates[i].capitalBucket` — **네가 직접 만든 후보는 전부 `"satellite"` 다.** 월간 코어(`"core"`)는 `scripts/build-plan.mjs` 만 편성한다 — 초안에 코어 후보가 있으면 **그 원소를 값 그대로 복사**하고(숫자 하나도 고치지 않는다), 최상위 `coreScoring` 블록도 함께 옮긴다. **코어 후보를 네가 새로 만들지 않는다** — 팩터 점수와 월경계 트리거를 네가 계산할 수 없고, `apply-plan.mjs`가 트리거일이 아닌 날의 코어 후보를 거부한다.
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

**12.5분 초과 시 대응책 (R2 · 3회차 신설):** U-4 실측이 이론값을 크게 초과해 08:50 게이트를 위협하면 대응 경로는 **하나뿐**이다 — **§5.4 유니버스 축소** (KOSPI100 → KOSPI50 로 임시 강등 · 재무 수집 300회 · 이론 6.25분). 다른 대응책은 물리적으로 없다:
- KIS limiter 는 프로세스 단위 예산 (0.8건/초) 이라 낮출 여지 없음 · 병렬화는 KIS 예산 초과로 `EGW00201`.
- build-plan 시작 시각을 앞당기는 것은 `regime.json`·`positions.json` 최신성 요건 위반.
- 그래서 실측이 이론값을 초과하면 **스펙 재개정 (§5.4 유니버스 KOSPI50 로 강등)** 이 유일한 안전 경로다. 다전략 스펙 ④ 로 유니버스 편집 GUI 를 만들기 전에는 상수 변경으로 처리한다.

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
2. build-plan 이 `maybeMonthlyCoreRefresh()` 를 시작하면 **§7.2 절차 1 (`acquireBuildPlanLock` · §0.4) 이후 · 절차 3 (트리거 판정) 이전**의 절차 2 자리에서 이 파일을 소비한다.
3. 파일 소비 규약 (C7 · 3회차 재작성):
   - **파일 삭제는 build-plan pid lock 보호 안에서** (§0.4 신설 · write-then-check) — 데몬·재배치가 이 락 획득 전에 exit 1 로 튕겨 나가므로 파일 이중 소비 경쟁이 없다.
   - **파일 삭제 시점은 확인 즉시** — 다운로드·팩터 계산 실패 여부와 무관하게 소비된다.
   - **파일 삭제와 동시에 warning·플래그 표기** (C7 반영 · 3회차 신설):
     · `capitalPlan.forcedRebalance = true` (§4.1 신설 필드)
     · `warnings[]` 에 `CORE_FORCED_REBALANCE` (severity: 'info') 추가
   - **후속 실패 시** (절차 4 다운로드 실패 · 절차 6 재무 수집 실패) 별도 warning (`CORE_MASTER_STALE` 등) 이 함께 실린다. 사용자는 warnings 배열에서 "요청 발동 · 후속 실패" 를 관측 가능.
   - 사용자가 재요청하려면 GUI 에서 다시 저장.
4. 강제 리밸런싱도 **§5.5 fail-closed 를 우회하지 못한다** — 마스터 파일 실패 시 신규 편성 없이 리턴하는 규약은 강제 리밸런싱에도 그대로 적용된다 (② §11-D-2 계약). 이 경우 warnings 는 `CORE_FORCED_REBALANCE` (요청 소비) + `CORE_MASTER_STALE` (실패 원인) 이 함께 실린다.

**장중 강제 리밸런싱 경합 방지 (P-1 · C1 정합):**

- 사용자가 장중 (09:00~15:30) 에 GUI 로 강제 리밸런싱을 요청하고 build-plan 을 수동 실행하면 데몬이 이미 돌고 있다.
- **§0.4 신설 `acquireBuildPlanLock` 이 `runningDaemonPid()` 를 확인** → 데몬 pid 발견 → build-plan 자체가 exit 1 (자기 락 해제 후).
- **사용자에게 카톡 알림 축은 GUI 가 담당** — 실패 이유 (데몬 실행 중) 를 GUI 로 안내. 데몬을 STOP 하고 재시도.
- 이 규약으로 장중 재무 수집 100회 시세 API 소비 → 손절 감시 `EGW00201` 위험이 원천 차단된다.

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

**매월 첫 영업일 (월경계 트리거일 · § 7.1) 에 §7.2 절차 10 으로 저장 (C2 정정 · 절차 8 은 "상위 N 선정" · 절차 10 이 아카이빙):**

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
| G-M22 | pid lock stale 무시 (§0.4 · CLAUDE.md 규약 · 3회차 신설) | `runningBuildPlanPid` · 30분 초과 mtime 파일 | 반환 0 · 다음 build-plan 실행이 막히지 않음 |
| G-M23 | `CORE_MASTER_STALE` block 격상 시 apply-plan 통과 (C6 · 3회차 신설) | `apply-plan.mjs::validateWarnings` | warnings 에 severity 'block' 실려도 exit 0 (`CORE_CYCLE_SKIPPED` 축과 다름 · candidates 코어 0건이면 통과) |
| **G-M24** | **코어 예산 합계가 `coreNewEntryCapKRW` 를 넘으면 거부 (③-1 · §7.3.1 · ⚠️ money · 4회차 신설)** | `apply-plan.mjs::validateCapitalBucket` (`:429`) | `coreExposureCapKRW=4,000,000` · `coreReservedByHoldings=3,000,000` · `coreNewEntryCapKRW=1,000,000` 인 계획에 코어 후보 예산 합계 2,000,000 → **exit 1.** 같은 계획이 **현행 코드에서는 통과**한다는 것을 함께 확인 (변이 테스트 — 동어반복 방지) |
| **G-M25** | **`coreNewEntryCapKRW` 부재/NaN 이면 거부 (③-1 규칙 3 · fail-open 방지 · 4회차 신설)** | 같음 (`:422` `caps` 배열) | 필드를 지운 계획 → `예산 상한 필드가 없어 ... 계획을 거부한다` 로 exit 1 (**통과되면 안 된다** — `coreSum > NaN` 은 항상 false) |
| **G-M26** | **경계 3종에서 정상 계획이 거부되지 않는다 (③-1 · §7.3.1 표 · 4회차 신설)** | 같음 | (a) `coreCycleSkipped=true` · 코어 0건 (b) `unsetFallback=true` · 코어 0건 (c) `CORE_NEW_ENTRY_BLOCKED` · 코어 0건 → **셋 다 exit 0** |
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

### 4회차 개정분 필수 확인 (② §16.3 봉합 — 여기부터 본다)

- **§7.3.1 코어 상한 좁히기 (③-1 · ⚠️ money)** — 규칙 4개가 그대로 코드가 되는가? **규칙 3 (`caps` 배열에 `coreNewEntryCapKRW` 추가)** 이 빠지면 `coreSum > NaN` 이 항상 false 라 검증이 조용히 fail-open 된다 — 구현에 들어갔는지 눈으로 확인하라. 경계 3종 표 (`coreCycleSkipped`·`unsetFallback`·`CORE_NEW_ENTRY_BLOCKED`) 가 실제 코드에서도 정상 계획을 거부하지 않는가?
- **§4.6.3 프롬프트 개정 (③-2)** — 붙여넣은 문구가 §4.6.3 원문과 **문자 단위로 같은가?** 화이트리스트 7종이 `apply-plan.mjs::validateWarnings` · §4.3 표 · 프롬프트 **세 곳에서 일치**하는가? "초안 없음 + 코어 보유 있음 → 계획 금지" 가 fail-closed 방향인가?
- **§4.6.1 사후 승인 (③-5)** — 기획자의 대조표가 실제 코드(`apply-plan.mjs:310~322`·`:379~381`·`:366~373`)와 맞는가? 승인 조건 2건이 실제로 닫혔는가?
- **§9.1 실측 대조 (③-4-b)** — `build-plan.mjs:327` 이 표와 여전히 일치하는가? (구현 중 누군가 값을 건드렸다면 세 곳 정합이 깨진다)
- **§0.4 말미 재확인 (③-3)** — 안 A 가 데몬 기동을 막지 않는다는 서술이 구현과 일치하는가? (데몬·재배치 코드에 `runningBuildPlanPid()` 호출이 **없어야** 한다)

### 필수 확인

- **§0.3 인터페이스 계약 매핑** — ② §11-D-1·D-2·D-3·D-4·D-0·§12 6 조항 + 3회차 신설 §0.4 pid lock 확장이 ③ 안에서 실제로 잠기는가? 하나라도 서술만 있으면 ② 3회차와 같은 함정을 반복한다.
- **§0.4 pid lock 확장 (3회차 신설 · C1)** — `runningBuildPlanPid`·`acquireBuildPlanLock` 이 `engine/daemonPid.mjs` 안의 `acquireRolloverLock` 패턴을 그대로 따르는가? 30분 상한이 재무 수집 12.5분 + 실측 편차 여유를 흡수하는가? 재배치→build-plan 비대칭 (재배치가 build-plan 을 인지 안 함) 이 시간대 겹침 없는 근거로 안전한가?
- **C7 강제 리밸런싱 파일 소비 시점 (3회차 신설)** — 절차 2 에서 파일 소비와 warning·플래그 표기가 동시에 이뤄져 절차 4/6 실패 시에도 사용자가 실패를 관측 가능한가?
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
