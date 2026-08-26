# 후보 N — `rollover-lines` 익절가 호가단위 적용

**상태:** 진행 중 · **갱신:** 2026-08-16 · **규모:** XS · **원류:** [`WORK-NEXT-backlog.md`](../WORK-NEXT-backlog.md) §후보 N

---

## ① 문제

`scripts/rollover-lines.mjs:122`의 `round(v) = Math.round(v)`가 익일 익절가를 계산할 때 호가단위를 무시한다. 익절은 **지정가 매도**(`risk.evaluateHolding` → `executor` → `ORD_UNPR`)라 호가 비적합가는 KIS가 주문을 거부하고, 매도 실패 스트릭만 쌓인다.

- **실례.** 종가 74,000 · 1차 익절 +6% → 78,440 (KOSPI 5~20만원 구간 호가 100원 — 비적합).
- **손절가는 무해하다.** 시장가 청산의 트리거 임계값일 뿐 주문에 실리지 않는다. 이 스펙의 대상은 익절선뿐이다(rollover-lines.mjs:162·179의 손절 `round()`는 §② 결정 6 참조).
- **우선순위가 올라간 이유.** 단계 2.5 S5가 재배치를 **GUI 원클릭**으로 만들었다. 화면은 "재배치 완료"인데 KIS가 익절을 거부한다 — 실운용 노출 전에 닫는다.

---

## ② 결정

### 1. 헬퍼 승격 위치 — **`engine/pricing.mjs` 신규 파일**

- `risk.mjs`는 시그널 판정 순수 함수 파일이다. 파일 서두 주석이 "손절·익절·트레일링·신규 진입"이라 명시 — 가격 반올림은 판정이 아니라 산술이다. 여기 합치면 파일 목적이 흐려진다.
- `state.mjs`는 I/O(read/write·경로 규칙)만 소유한다. 순수 산술은 성격이 다르다.
- 신규 파일 `engine/pricing.mjs`가 최소 diff다. 함수 4개 + 상수 1개(약 30줄)를 옮기고, `build-plan.mjs`·`rollover-lines.mjs` 둘 다 여기서 import한다. 파일 상단 주석은 현재 `build-plan.mjs:171-188`의 KRX 개편 설명을 그대로 옮긴다.
- ponytail 근거: "기존 파일 목적성을 훼손하지 않는" 쪽. 향후 소비처가 늘어도(예: apply-plan의 예산 축소가 호가 단위를 봐야 할 일이 생기면) 자연스레 여기서 import하게 된다.

### 2. 이동 대상 — **넷 다 옮긴다** (`tickSize` + `floorToTick` + `ceilToTick` + `TICK_EPS`)

- `ceilToTick`은 내부적으로 `tickSize`·`TICK_EPS`를 부른다 — 셋을 함께 옮겨야 자기포함이다.
- `floorToTick`은 rollover가 쓰지 않지만 `build-plan.mjs`가 손절선에 쓴다(대칭 관계 → 함께 있어야 두 함수를 나란히 읽고 이해한다). 남기면 "익절은 engine, 손절은 scripts"라는 미묘한 분열이 생겨 다음 세션이 위치를 혼동한다.
- `TICK_EPS`는 두 함수 내부 상수이므로 파일 지역 상수로 유지(export 불필요).

### 3. `build-plan.mjs`의 소비처 갱신 — **직접 import로 전환, `export` 유지 안 함**

- 소비자는 둘뿐이다: `build-plan.mjs` 자기 자신(내부에서 `planCandidate`가 부른다)과 `test-gate.mjs`(줄 27·29·35).
- `build-plan.mjs`는 `engine/pricing.mjs`에서 import한다. 자신은 더 이상 export하지 않는다.
- `test-gate.mjs`도 `engine/pricing.mjs`에서 직접 import한다(줄 26~36의 import 블록에서 셋을 빼서 별도 import 문 추가).
- 재export 패턴은 안 쓴다 — 중간 파일이 재export만 하는 것은 우회로만 늘리고 실제 소유자를 흐린다. YAGNI.

### 4. `rollover-lines.mjs` 배선 — **`ceilToTick(v, pos.market)`로 교체 + 손절도 `floorToTick`로 승격**

- 익절 3곳 교체(줄 191·205 그리고 잠재적으로 손절 162·179 — 결정 6 참조):
  - 줄 191: `round(newTp1)` → `ceilToTick(newTp1, pos.market)`
  - 줄 205: `round(escapeTp)` → `ceilToTick(escapeTp, pos.market)`
- **[정정 2026-08-16 · 리뷰 판정]** 초안은 "`market` 필드가 이미 저장돼 있다"고 서술했으나 사실 오류였다. `engine/daemon.mjs:350-366`의 `newPos` 생성부에 `market` 필드가 없고, `engine/mirror/map.mjs:36`이 "로컬 포지션 객체에 market이 없다(계획 후보에만 있다). 지어내지 않는다"고 이미 증언하고 있다. 즉 **`pos.market`은 항상 `undefined`** 이고 `tickSize` 기본값(`'KOSPI'`)이 **기본 경로**다(예외 경로가 아니다).
- **KOSDAQ 오차 (인지하고 쓴다):**
  - **익절선.** KOSDAQ 100,000 × 1.06 = 106,000 · 100,000 × 1.02 = 102,000 — 이미 100 배수라 무관. KOSDAQ 210,000 × 1.06 = 222,600 → KOSPI 폴백 500원 올림 → **223,000**. KOSDAQ 실제 호가는 100원이라 222,600·222,700 다 유효했으나, 폴백이 위로 최대 한 틱(400원) 밀뿐 KIS는 거부하지 않는다 → 익절이 조금 늦게 나간다.
  - **손절선.** `floorToTick`은 KOSDAQ 고가주에서 아래로 최대 한 틱 밀린다. 예: KOSDAQ 210,000 × 0.97 = 203,700 → KOSPI 500원 내림 → **203,500**. 실제 KOSDAQ 호가로는 203,700도 유효했으나 폴백이 200원 아래로 접는다. **손절 발동이 살짝 지연**된다(약 0.1%). §6.4 하향 금지 불변식은 원본 실수값끼리 비교하므로 위반 없음.
- **결론:** 방향은 안전(주문 거부·조기 청산 없음)이나 KOSDAQ 종목에서 익절·손절 각각 최대 한 틱 밀림을 인지한다. 완전 해소는 `daemon.mjs:350-366`에 `market: c.market` 배선을 추가해야 하는데, 이는 이 XS 스펙 범위 밖이라 별도 후보로 `WORK-NEXT-backlog.md`에 등록한다.

### 5. 회귀 테스트 범위 — **`test-gate.mjs` 갱신만**

- XS 규모라 새 파일을 열지 않는다.
- 기존 tick 케이스(줄 527~570)는 import 경로만 `../engine/pricing.mjs`로 바꾸면 그대로 통과.
- 추가 케이스 3~4개를 tick 블록 끝에 붙인다:
  - 실례 케이스: `ceilToTick(74000 * 1.06, 'KOSPI')` === 78,500 (74,000 × 1.06 = 78,440 → 100원 올림)
  - KOSPI 20만원대: `ceilToTick(208500 * 0.98, 'KOSPI')` === 204,500 (204,330 → 500원 올림)
  - KOSDAQ 정상: `ceilToTick(100000 * 1.06, 'KOSDAQ')` === 106,000
  - `market` undefined 폴백: `ceilToTick(210000 * 1.06)` === 223,000 (KOSPI 규칙)
- 판정 계약 자체는 `risk.mjs`가 소유하고 손절선 유효성은 `isValidStopPrice`가 잠근다 — 새 rollover 통합 테스트를 열지 않는다.

### 6. 손절선의 `round()` 잔재 — **함께 승격한다 (`floorToTick(v, pos.market)`)**

- 백로그는 "고칠 대상은 익절선뿐"이라 명시했다. **손절가는 트리거 임계값이라 KIS 거부 위험이 없다** — 이것은 유효하다.
- 그러나 헬퍼가 이미 `engine/pricing.mjs`에 오는 마당에 손절만 `Math.round`로 남기면:
  - 리뷰어가 반드시 다시 묻는다(왜 대칭 함수가 있는데 한쪽만 쓰나 — `shrink:` 아님, 일관성 지적).
  - 다음 세션이 "손절도 호가에 맞아야 하나?" 재추론에 들어간다(백로그가 확정한 사실이 코드에서 재발견된다).
  - `build-plan.mjs`가 이미 손절에 `floorToTick`을 쓰는데, rollover만 `Math.round`면 진입 시 손절선과 재배치 손절선의 규칙이 갈린다.
- diff 증가량은 두 줄(162·179의 `round` → `floorToTick(v, pos.market)`). 스펙 위험 증가 없음.
- **결론:** 손절도 함께 승격. 이유는 "필요해서"가 아니라 "일관성이 저렴해서". 백로그 문구는 "이 스펙이 만들어지는 이유는 익절선 결함"이라는 원인 설명이지 "손절선을 건드리지 마라"는 금지가 아니라고 읽는다.

---

## ③ 변경 대상 파일

| 파일 | 변경 |
|---|---|
| `engine/pricing.mjs` | **신규.** `tickSize`·`floorToTick`·`ceilToTick` export + `TICK_EPS` 파일 지역 상수 + 파일 상단 주석(build-plan에서 이동) |
| `scripts/build-plan.mjs` | 줄 171~213 삭제, 상단 import에 `engine/pricing.mjs` 추가, `planCandidate` 내부 호출은 그대로(import 소스만 바뀜) |
| `scripts/rollover-lines.mjs` | 줄 122~124 `round` 함수 삭제, 상단 import에 `ceilToTick`·`floorToTick` 추가, 줄 162·179 손절 `round(newStop)` → `floorToTick(newStop, pos.market)`, 줄 191·205 익절 `round(newTp1)`·`round(escapeTp)` → `ceilToTick(..., pos.market)` |
| `scripts/test-gate.mjs` | 상단 import 블록에서 `ceilToTick`·`floorToTick`·`tickSize` 3개를 `engine/pricing.mjs`로 옮김, 줄 527~570 이후에 새 케이스 4건 추가 |

**마이그레이션 불필요.** 스키마 변경 없음. `positions.json`의 `market` 필드는 이미 소비 중이라 신규 저장 규약이 추가되지 않는다.

---

## ④ 회귀 테스트 계획

1. **`node scripts/test-gate.mjs`** — 기존 114건 + 신규 tick 케이스 4건 = **118건 통과**. 기존 케이스 중 tick 블록(줄 527~570)이 import 경로 변경 후에도 그대로 초록이어야 한다.
2. **드라이런 육안 검증.** 실보유 상태의 스냅샷을 `positions.dryrun.json`으로 복제해 `node --env-file=.env scripts/rollover-lines.mjs --dry-run --preview`. 출력의 "익절1 → …" 값이 호가에 맞는지 종목별 확인:
   - KOSPI 5~20만원대 종목: 100원 단위
   - KOSPI 20~50만원대: 500원 단위
   - KOSDAQ 5만원 이상: 100원 단위
   - 손절 라인도 함께 호가 단위인지 육안 확인(결정 6 검증).
3. **`build-plan.mjs` 자기 회귀.** `test-gate.mjs`의 `planCandidate` 케이스가 통과. 별도 테스트 스위트 없음 — 같은 테스트 파일이 두 소비처를 함께 커버한다.
4. **grep 검증.** `rg 'Math\.round' scripts/rollover-lines.mjs` 결과 0줄(잔재 없음).

---

## ⑤ 완료 정의

- [ ] `node scripts/test-gate.mjs` 118건 전건 통과 (기존 114 + 신규 4)
- [ ] `node --env-file=.env scripts/rollover-lines.mjs --dry-run --preview` 출력의 익절가·손절가가 종목별 호가 단위에 맞다 (육안 확인, 최소 KOSPI 소가·KOSPI 고가·KOSDAQ 3종)
- [ ] `scripts/build-plan.mjs`의 `planCandidate` 회귀(`test-gate.mjs` 안의 관련 케이스)가 여전히 통과
- [ ] `scripts/rollover-lines.mjs`에 `Math.round` 잔재 0건
- [ ] 리뷰(`code-reviewer`) 차단 항목 0건
- [ ] `docs/WORK-NEXT-backlog.md` §후보 N을 "완료 이력"으로 이동 + `CLAUDE.md` 최상단 링크에서 "다음 작업" 재지정
- [ ] 이 파일을 `docs/archive/`로 이동

---

## 배정

| 작업 | 담당 |
|---|---|
| 구현 (헬퍼 이동 + rollover 배선 + 테스트) | `trading-engineer` |
| 리뷰 | `code-reviewer` |
| 커밋·배포 | `git-release-manager` (사용자 요청 시) |

---

## 면책

이 문서는 자동매매(모의) 시스템의 개발 스펙이며 투자 자문이 아니다. 실전 전환 승인 전이므로 이 변경 자체가 실계좌 주문에 즉시 영향을 주지 않지만, 향후 `TRADING_MODE=live` 전환 시 익절 지정가 주문의 KIS 수용 여부에 직접 걸린다.
