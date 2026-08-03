# settle-day의 dryRun 집계 분리 (백로그 후보 A0)

**상태:** 진행 · **작성:** 2026-08-03 · **크기:** S · **담당:** 직접 처리(에이전트 미호출)

---

## 배경

`5213d41` 작업의 code-reviewer 리뷰에서 나온 미해결 지적이다.

`scripts/settle-day.mjs:estimateRealized`가 `dryRun` 체결을 걸러내지 않아 **드라이런 손익이 대시보드 실현손익%에 그대로 섞인다.**

- `engine/executor.mjs:263`은 `dryRun` 필드를 **"드라이런 체결이 실거래 집계에 섞이지 않게 하는 표식"** 이라고 선언했다. 약속이 지켜지지 않고 있다.
- `engine/daemon.mjs:694`(`restoreRealizedToday`)는 `!!r.dryRun !== DRY_RUN`으로 현재 실행 모드와 일치하는 것만 센다. **데몬과 정산 스크립트가 서로 다른 값을 낸다.**

`5213d41`에서 추가한 `todayFills`도 같은 결함을 물려받는다 — 드라이런 체결이 실거래 체결과 한 테이블에 섞여 나온다.

---

## 사실 확인 (구현 전)

### `dryRun`과 `TRADING_MODE`는 별개 축이다

| 축 | 출처 | 의미 |
|----|------|------|
| `dryRun` | `process.argv.includes('--dry-run')` (`daemon.mjs:44`) | 주문 전송 자체를 하지 않음 |
| `TRADING_MODE` | 환경변수, `paper`/`live` (`daemon.mjs:46`) | 모의투자 계좌 / 실전 계좌 |

**`TRADING_MODE=paper`여도 실제 KIS 모의주문이 나가고 `dryRun=false`다.** 따라서 스냅샷의 기존 `mode` 필드로는 드라이런을 판별할 수 없다. 별도 신호가 필요하다.

### 선례 — 데몬은 이미 드라이런 상태를 분리한다

`daemon.mjs:58`이 `DAILY_RISK_FILE`을 `daily-risk.dryrun.json` / `daily-risk.json`으로 가른다. 드라이런과 실거래를 섞지 않는 규약이 이 코드베이스에 이미 있다. 정산 스크립트만 이를 따르지 않는 상태다.

### 한계 — `positions.json`은 분리되지 않는다

`daemon.mjs:54`의 `POSITIONS_FILE`은 `statePath('positions.json')` 하나뿐이다. **드라이런 포지션이 실거래 포지션 파일에 그대로 섞인다.** 이는 엔진 설계 문제로 이번 작업 범위 밖이지만, **스냅샷의 `positions`·`positionsCount`·`totalUnrealizedPct`는 원천에서 이미 섞여 있어 이번 수정으로 정확해지지 않는다.** 배지 문구가 이 한계를 넘어서 약속하지 않도록 한다.

---

## 설계 결정

### 1. `--dry-run` 플래그를 받아 데몬과 같은 규약을 쓴다

`settle-day.mjs`에 `DRY_RUN = process.argv.includes('--dry-run')`을 두고 `!!t.dryRun !== DRY_RUN`으로 거른다. `daemon.mjs:694`와 **동일한 식**이라 두 집계가 자동으로 일치한다.

기본값은 `false`(실거래 집계)다. 드라이런 정산을 원하면 데몬과 같은 플래그를 붙인다:

```bash
node --env-file=.env scripts/settle-day.mjs --dry-run
```

**대안을 버린 이유:** 스냅샷에 실거래·드라이런 두 집계를 나눠 싣는 안은 스키마와 UI가 두 배가 된다. 한 번에 한 모드만 보면 충분하고, 데몬이 이미 그렇게 동작한다.

### 2. `trades.jsonl` 기반 산출물 **전부**에 적용한다

`estimateRealized`만 고치면 실현손익%는 실거래인데 체결·주문 테이블에는 드라이런이 남아 화면이 서로 모순된다. 같은 필터를 `fillList`·`todayTrades`·`todayTradeCount`에 함께 건다. 필터를 한 곳(`todaysTrades`)에 걸어 모든 소비처가 자동으로 상속하게 한다.

### 3. 스냅샷에 `dryRun`을 싣고 대시보드에 배지를 띄운다

드라이런 집계가 실거래처럼 보이면 위험하다. 스냅샷에 `dryRun: boolean`을 추가하고 헤더에 배지를 띄운다(`LIVE` 배지 옆).

행 단위 `DRY` 배지는 **유지한다.** 필터가 보장하지만, 표식이 남아 있으면 계약이 깨졌을 때(수기 편집·옛 스냅샷) 눈에 띈다. 안전장치는 간결성의 대상이 아니다.

---

## 작업 범위

1. `scripts/settle-day.mjs` — `DRY_RUN` 상수, `todaysTrades` 필터에 반영, 스냅샷에 `dryRun` 필드, CLI 출력에 모드 표기, 헤더 주석의 사용법 갱신
2. `frontend/src/types/snapshot.ts` — `Snapshot.dryRun?: boolean` (옛 스냅샷 호환)
3. `frontend/src/App.tsx` + `App.module.css` — 드라이런 배지
4. `docs/ARCHITECTURE.md` — §4.4에 dryRun 집계 규약 한 줄

---

## 검증

- `npx tsc --noEmit` 통과
- 픽스처: 실거래·드라이런 체결이 섞인 `trades.jsonl`로 양쪽 모드 실행 → 각 모드가 상대 레코드를 완전히 배제하는지
- 데몬과의 일치: 같은 픽스처에서 `restoreRealizedToday`의 식과 결과가 같은지
- 회귀 41건 통과
- 옛 스냅샷(`dryRun` 없음)에서 배지 미표시

---

## 완료 정의

- [x] settle-day DRY_RUN 필터
- [x] 스냅샷 필드 + 대시보드 배지
- [x] ARCHITECTURE.md 규약 명시
- [x] tsc + 회귀 42건 + 픽스처 양방향 검증
- [x] code-reviewer 리뷰 — **차단 0건**
- [x] 커밋

---

## 검증 결과

실거래·드라이런 레코드를 섞은 픽스처로 양쪽 모드를 각각 실행.

| 모드 | 실현손익 | 체결 | 주문 | `dryRun` 필드 |
|------|----------|------|------|---------------|
| 실거래(기본) | 15,000원 | 000660, 005930 | 000660, 005930 | `false` |
| `--dry-run` | 70,000원 | 035720, 373220 | 035720 | `true` |

**상대 모드 레코드가 완전히 배제된다.** 수정 전이라면 실거래 집계에 85,000원(15,000 + 70,000)이 섞였다.

`daemon.restoreRealizedToday`의 식을 그대로 재현해 대조한 결과 **15,000 / 70,000으로 정확히 일치**한다.

옛 스냅샷(`dryRun` 부재)에서 배지 미표시 확인. `tsc --noEmit` 클린, 회귀 42건 통과.

---

## 리뷰 대응 (code-reviewer, 차단 0건)

리뷰어가 필터 위치·데몬 일치·기본값·플래그 방식을 모두 타당하다고 판정했다. 근거로 추가 확인된 사실:

- 드라이런 `orderId`는 `DRYRUN-` 접두(`executor.mjs:84`)라 실주문 ODNO와 충돌하지 않는다. `orderMetaById`가 전체 `trades`를 보되 `ticker` 가드가 있어 크로스모드 오염이 불가능하다.
- 두 집계의 합계 일치는 매수 `realizedPnl=0`·취소 기여분 `0`이라는 별도 사실에 기댄다(같은 식을 쓰는 것은 필요조건일 뿐). 이 근거를 §4.4에 명시했다.

권고는 전부 반영했다:

| 지적 | 대응 |
|------|------|
| **`bug?:` 드라이런 하루를 플래그 없이 정산하면 레코드가 흔적 없이 사라진다** (워크플로우 C 명령에 플래그가 없어 밟기 쉬움) | 모드 불일치로 제외한 건수를 CLI에 표기. 집계가 비면 경고까지 출력 |
| **`nit:` 배지가 스냅샷 전체를 드라이런으로 읽히게 함** — `positions`는 원천 미분리라 보증 불가 | 라벨을 "DRY RUN 집계"로 좁히고 `title`로 한계 노출 |
| **`nit:` 테스트 복제본에 `filledQty > 0` 필터 누락** — 회귀 테스트가 실물과 다른 코드를 검증 | `5213d41`의 누락이었다. 필터 추가 + 취소 케이스 테스트 신설(11→12건) |
| `shrink:` 배지 CSS 9줄 중복 | 공통 규칙으로 통합, 색만 분리 |
| `nit:` `margin-left`가 부모 `gap`에 더해져 간격 불일치 | 제거, `gap`에 위임 |
| `nit:` `--date` 값 미검증 (`--date --dry-run`이면 빈 스냅샷) | 형식 검증 후 `exit 1`. 조용한 오답보다 즉시 실패 |
| `nit:` §4.4의 "같은 식" 서술이 필요조건일 뿐 | 합계 일치의 실제 근거를 명시 |

### 한계 (수정하지 않음)

`state/positions.json`은 모드별로 분리되지 않는다(`daemon.mjs:54`). 드라이런 실행도 이 파일을 그대로 쓰므로 **스냅샷의 `positions`·`positionsCount`·`totalUnrealizedPct`는 이번 수정으로 정확해지지 않는다.** 엔진 설계 변경이 필요해 범위 밖으로 두고, 배지 라벨·`title`·타입 주석 세 곳에 한계를 적었다.

---

## 진행 로그

| 일시 | 이벤트 | 비고 |
|------|--------|------|
| 2026-08-03 | 스펙 확정 | dryRun과 TRADING_MODE가 별개 축임을 확인. positions.json 미분리 한계 기록 |
| 2026-08-03 | 구현·검증 | 양방향 픽스처 + daemon 식 대조 일치 |
| 2026-08-03 | 리뷰 대응 | 차단 0건. 권고 7건 전량 반영. 테스트 복제본의 `filledQty` 누락(직전 커밋 잔재) 발견·수정 |
