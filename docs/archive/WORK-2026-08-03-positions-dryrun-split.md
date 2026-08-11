# positions.json의 드라이런 분리 (선결 과제 S-1)

**상태:** 진행 · **작성:** 2026-08-03 · **크기:** M · **담당:** 직접 처리(에이전트 미호출)

**이 작업은 `TRADING_MODE=live` 전환의 게이트다** (`CLAUDE.md` 운영규칙 4 → 백로그 "실운영 전 선결 과제").

---

## 배경

`engine/daemon.mjs:54`의 `POSITIONS_FILE`이 `statePath('positions.json')` 하나뿐이다. **드라이런 실행이 실거래 포지션 파일을 그대로 읽고 쓴다.**

- 실계좌 운영 중 드라이런 테스트 한 번이 **실보유 종목의 손절선·pending 주문을 오염**시킬 수 있다. `daemon.mjs`는 이 파일에 4곳에서 쓴다(L186, L258, L386, L602).
- 데몬은 `daily-risk.dryrun.json`으로 리스크 앵커를 이미 분리한다(`daemon.mjs:58`). 그 주석이 근거를 명시한다 — *"드라이런과 실거래가 앵커를 공유하면 … 덮어써 이후 재시작 때 잘못된 분모를 쓰게 된다."* **positions만 이 규약에서 빠져 있어, 설계 의도가 아니라 누락으로 보인다.**
- `6dd3f66`(A0)이 매매 집계는 모드별로 갈랐지만 보유 포지션은 여전히 섞인다. 대시보드 "DRY RUN 집계" 배지가 포지션을 보증하지 못한다고 명시한 이유가 이것이다.

---

## 사실 확인 (구현 전)

### 접근 지점 전량

| 파일 | 지점 | 현재 |
|------|------|------|
| `engine/daemon.mjs` | L54 상수, L170·L740 읽기, L186·L258·L386·L602 쓰기 | 상수 하나로 집약됨 |
| `scripts/rollover-lines.mjs` | L27 읽기, L143 쓰기 | `statePath()` 직접 호출, **모드 플래그 없음** |
| `scripts/settle-day.mjs` | L59 읽기 | `statePath()` 직접 호출, `DRY_RUN` 상수는 이미 있음 |

`engine/executor.mjs`·`engine/risk.mjs`의 언급은 전부 주석이라 동작에 영향이 없다.

### 기존 상태 파일은 드라이런 산물이다

- `state/daily-risk.dryrun.json`은 있고 **`daily-risk.json`은 없다** → 실거래로 돌린 적이 없다.
- 두 파일의 수정 시각이 같다(`Jul 29 16:22`) → 같은 드라이런 실행의 산물.
- 내용도 `strategyTag: "TEST"`다.

**사용자 확인을 거쳐 `positions.json` → `positions.dryrun.json`으로 이동한다.** 드라이런 테스트는 기존 포지션을 이어가고, 실거래 모드는 빈 상태로 깨끗하게 시작한다.

---

## 설계 결정

### 1. 파일 분리 (레코드 모드 표식 아님)

백로그가 두 안을 미결로 뒀으나 조사 결과 **파일 분리가 명확히 옳다.**

`trades.jsonl`은 append-only라 레코드마다 `dryRun` 표식을 달고 읽을 때 거르는 방식이 성립한다. **`positions.json`은 전체 rewrite다** — 한 파일에 두 모드를 섞으면 매 쓰기마다 상대 모드 레코드를 읽어 병합해야 하고, 드라이런과 실거래 프로세스가 동시에 돌면 서로의 포지션을 날린다. 분리하면 이 문제가 아예 생기지 않는다.

`daily-risk` 선례와 형태도 같아 코드베이스 규약이 일관된다.

```js
const POSITIONS_FILE = statePath(DRY_RUN ? 'positions.dryrun.json' : 'positions.json')
```

### 2. 경로 계산을 `state.mjs`의 헬퍼로 올린다

세 파일이 같은 규칙을 각자 구현하면 한 곳을 빠뜨렸을 때 조용히 실거래 파일을 건드린다 — **이 작업이 막으려는 사고가 정확히 그것이다.** `state.mjs`에 `positionsPath(dryRun)`를 두고 세 소비처가 호출한다.

`daily-risk`도 같은 형태지만 소비처가 `daemon` 하나뿐이라 옮기지 않는다(요청되지 않은 리팩터링). positions는 소비처가 셋이라 헬퍼가 값을 한다.

### 3. `rollover-lines.mjs`에 `--dry-run` 플래그를 추가한다

현재 이 스크립트는 모드 개념이 없어 항상 실거래 파일을 쓴다. **드라이런으로 돌린 날 장후에 이 스크립트를 돌리면 실거래 포지션의 손절선이 재배치된다** — S-1이 겨냥한 사고 그 자체다. `daemon`·`settle-day`와 같은 플래그 규약을 쓴다.

### 4. 스냅샷 배지 문구를 정직하게 되돌린다

`6dd3f66`에서 "DRY RUN 집계"로 좁히고 `title`에 *"보유 포지션은 모드별로 분리되지 않습니다"* 라고 적었다. 이 작업으로 그 한계가 사라지므로 **문구를 갱신한다.** 남겨두면 문서가 거짓말을 한다.

---

## 작업 범위

1. `engine/state.mjs` — `positionsPath(dryRun)` 헬퍼
2. `engine/daemon.mjs` — `POSITIONS_FILE`을 헬퍼로 교체
3. `scripts/rollover-lines.mjs` — `--dry-run` 플래그 + 헬퍼 적용
4. `scripts/settle-day.mjs` — 헬퍼 적용(`DRY_RUN` 기존 상수 재사용)
5. `frontend/src/App.tsx` + `types/snapshot.ts` — 배지 `title`·주석에서 해소된 한계 제거
6. `docs/ARCHITECTURE.md` — 상태 파일 절에 모드 분리 규약 명시
7. `CLAUDE.md` — 자주 쓰는 명령에 `rollover-lines --dry-run` 반영
8. 상태 마이그레이션 — `positions.json` → `positions.dryrun.json` (사용자 승인 완료)

---

## 검증

- `npx tsc --noEmit` 통과, 회귀 42건 통과
- **격리 검증:** 실거래·드라이런 양쪽 파일을 만들어 각 모드로 `daemon --dry-run --once` / `settle-day` / `rollover-lines`를 돌리고 **상대 파일의 mtime·내용이 변하지 않는지** 확인. 이것이 이 작업의 핵심 불변식이다.
- `rollover-lines`가 플래그에 따라 올바른 파일을 쓰는지
- 마이그레이션 후 드라이런 모드가 기존 포지션을 그대로 읽는지

---

## 완료 정의

- [x] `positionsPath` 헬퍼 + **4개** 소비처 적용 (리뷰가 네 번째를 찾음)
- [x] `rollover-lines` 플래그 정리
- [x] 배지 문구 갱신
- [x] 문서(ARCHITECTURE·CLAUDE·에이전트 지침) 갱신
- [x] 상태 파일 마이그레이션
- [x] 격리 검증 + 회귀 42건
- [x] code-reviewer 리뷰 — 차단 1건 제기, 수정
- [x] 커밋

---

## 구현 중 발견 — `--dry-run` 의미 충돌

스펙 3번은 *"`rollover-lines`에 `--dry-run` 플래그를 추가한다"* 였으나 **전제가 틀렸다.** 플래그는 이미 있었고 의미가 달랐다 — **"저장하지 않음(미리보기)"** 이었다.

같은 플래그가 스크립트마다 다르게 해석되면 이 작업이 막으려는 사고가 그대로 난다:

- 드라이런 테스트 후 `rollover-lines`를 플래그 없이 돌리면 → **실거래 포지션이 재배치된다**
- `--dry-run`을 붙이면 → 아무것도 저장되지 않아 드라이런 테스트가 불완전해진다

**`--dry-run`을 코드베이스 전체에서 "드라이런 모드"로 통일하고, 저장 억제는 `--preview`로 분리했다.** 헤더 주석에 변경 사실과 이유를 명시했다.

---

## 검증 결과

### 양방향 격리 (이 작업의 핵심 불변식)

실거래·드라이런 포지션 파일을 각각 만들고 md5로 대조했다. 실거래 파일에는 `strategyTag: "REAL-DO-NOT-TOUCH"`를 넣어 오염 시 즉시 드러나게 했다.

| 실행 | 실거래 파일 | 드라이런 파일 |
|------|-------------|---------------|
| `settle-day --dry-run` | 무변경 ✅ | — |
| `rollover-lines --dry-run --preview` | 무변경 ✅ | 무변경 ✅ |
| `rollover-lines --dry-run` (저장) | 무변경 ✅ | 재배치됨 ✅ |
| `daemon --dry-run --once` | 무변경 ✅ | — |
| 실거래 모드 명령 전부 | — | 무변경 ✅ |

검증 부작용(드라이런 파일 재배치)은 원본으로 복원했다. `daemon --dry-run --once` 기동 후에도 `state/`에 `positions.json`이 생기지 않음을 확인.

### 기타

`tsc --noEmit` 클린, 회귀 42건 통과, `statePath('positions.json')` 직접 호출 0건.

---

## 리뷰 대응 (code-reviewer)

### 차단 1건 — **코드 밖 네 번째 소비처**

`grep "statePath('positions.json')"`이 0건이라 코드 격리는 완전했지만, **`.claude/agents/trade-strategist.md`가 `state/positions.json`을 하드코딩**하고 있었다. 이 에이전트는 워크플로우 C-3에서 호출되므로, 드라이런한 날 국면이 바뀌면 **LLM이 실거래 파일의 손절선을 고친다** — S-1이 막으려는 사고 그 자체다.

내 grep이 코드만 훑어 놓친 지점이다. 에이전트 지침에 모드별 파일 규약과 "판단이 서지 않으면 사용자에게 묻는다"를 명시하고, `ARCHITECTURE.md`의 "소비처 셋"을 "넷"으로 정정했다(코드 셋 + 지침으로 통제되는 에이전트 하나).

### 권고 반영

| 지적 | 대응 |
|------|------|
| `positionsPath(dryRun = false)`의 기본값 — 주석의 "기존 호출부 호환" 근거가 사실과 다름(호출부 3곳 모두 인자 명시). 누락이 조용한 실거래 쓰기가 된다 | **기본값 제거 + boolean 아니면 `TypeError`.** 누락은 즉시 실패한다 |
| `rollover-lines`의 미지 인자 무검증 — `--dryrun` 오타가 실거래 포지션을 재배치(`holdingDays`+1, `eodExit` 예약 → 익일 시초가 매도) | 알 수 없는 인자면 `exit 1` |
| `CLAUDE.md` 삽입 문단이 순서 목록을 끊어 3·4가 1·2로 렌더 | 목록 뒤로 이동 |
| "상태는 `*.dryrun.json`에 쓴다"는 과장 — `trades.jsonl`·`daemon.pid`는 공유 | 정확히 서술 |

리뷰어 확인: **`--dry-run` 의미 변경의 실패 방향이 안전하다.** 옛 습관으로 `--dry-run`만 붙이면 드라이런 파일에만 쓰므로 실거래는 무해하고, 재배치 누락은 `보유 포지션 없음 — rollover 스킵 (드라이런: …)` 출력으로 즉시 드러난다.

마이그레이션 추론도 보강됐다 — `state/`에 `trades.jsonl`·`plan-*.json`이 **아예 없어** 어느 모드로도 주문 기록이 존재한 적이 없다. 옮긴 파일이 실보유일 수 없다.

---

## 범위 밖 (리뷰어 보고 — 백로그로)

이번 diff의 소산이 아니지만 리뷰 중 드러난 기존 결함들. 특히 첫 두 건은 돈이 걸린다.

1. **`rollover-lines`가 `regime.params`의 개별 키를 검증하지 않는다** — `stopLossPct`가 없으면 `newStop = NaN` → JSON에 `null`로 저장 → `risk.mjs:61`의 `stopLoss?.price &&`가 falsy로 건너뛰어 **손절 감시가 사라진다.** 현재 `state/regime.json`의 `params`가 정확히 그 상태다.
2. **드라이런 정산이 실거래 대시보드를 덮어쓴다** — `snapshot.json`은 모드와 무관하게 한 파일이다. DRY RUN 배지로 표시는 되지만 실거래 데이터는 소실된다.
3. `rollover-lines`를 데몬 가동 중 실행하면 같은 파일 동시 쓰기 — PID lock은 데몬끼리만 건다.
4. `daemon.pid`는 모드 공유라 드라이런 데몬이 떠 있으면 실거래 데몬이 기동 실패한다(시끄러운 실패라 조용한 사고는 아님).
5. 데몬 기동 시 positions를 KIS 잔고와 대조하지 않는다 — 파일이 비면 실보유가 무감시로 방치된다.

---

## 진행 로그

| 일시 | 이벤트 | 비고 |
|------|--------|------|
| 2026-08-03 | 스펙 확정 | 파일 분리로 결정(positions는 전체 rewrite라 레코드 표식이 성립 안 함). 기존 파일이 드라이런 산물임을 확인하고 이동 승인받음 |
| 2026-08-03 | 구현 중 발견 | `rollover-lines`의 `--dry-run`이 "저장 안 함"이라는 다른 의미였음. 통일하고 `--preview` 분리 |
| 2026-08-03 | 격리 검증 | 양방향 md5 대조로 5개 경로 확인 |
| 2026-08-03 | 리뷰 대응 | 차단 1건(에이전트 지침의 하드코딩 — 코드 밖 소비처) 수정, 권고 4건 반영 |
