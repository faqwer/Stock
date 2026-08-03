# 다음 작업 후보 (선택 대기)

**상태:** 대기 · **작성:** 2026-08-02 · **원칙:** 사용자가 후보 하나를 골라 착수할 때 이 파일을 대체하는 새 `WORK-YYYY-MM-DD-*.md`를 만들고 `CLAUDE.md` 최상단 링크를 그 파일로 교체.

---

## 직전 완료 작업 (컨텍스트)

- **(2026-08-03, 커밋 대기)** 후보 A+B 병합 — 주문/체결 라벨 정정 + Side 관통 완결 (스펙 `docs/WORK-2026-08-03-summary-label-fix.md`)
  - 후보 A의 WARN은 **라벨 오류의 증상**이었음: `todayTradeCount`는 `!t.event`(주문 이벤트)를 세는데 UI가 "체결"로 표기. 우회안 대신 라벨을 "주문"으로 정정(3곳)
  - 후보 B 잔재 전량 소거 + 백로그 미기재였던 `ARCHITECTURE.md:255` 스키마 예시 대문자까지 흡수
- `dffebdb` — Side 정규화 관통 + eodExit 알림 잔재 정리 (스펙 `docs/WORK-2026-08-02-review-cleanup.md`, `docs/WORK-2026-08-02-side-normalize.md`)
  - A(리뷰 잔여 소회수): daemon 코멘트·축약, templates 변수명 통일
  - B(대시보드): Side 타입 소문자 통일 — 매수를 매도로 표기하던 실 버그 fix
  - 후속: `executor.mjs:101` `.toUpperCase()` 제거로 trades.jsonl → snapshot → 프론트 전 경로 소문자 관통
- `c77fead` — eodExit 시초가 청산 집행 + settle-day 실현손익 재정의
- `eda1748` — 카톡 매도 "체결가 미확인" 표기

---

## 후보 A1 — positions.json의 드라이런 분리 (크기 M) · **신규**

`5213d41`·A0 작업에서 반복해 드러난 한계. `engine/daemon.mjs:54`의 `POSITIONS_FILE`이 `statePath('positions.json')` 하나뿐이라 **드라이런 실행이 실거래 포지션 파일을 그대로 읽고 쓴다.**

- A0가 매매 집계(실현손익·체결·주문)는 모드별로 갈랐지만 **보유 포지션은 여전히 섞인다.** 대시보드의 `positions`·`positionsCount`·`totalUnrealizedPct`가 이에 해당한다.
- 데몬은 `daily-risk.dryrun.json`으로 리스크 상태는 이미 분리한다(`daemon.mjs:58`). positions만 예외다.
- 드라이런으로 엔진을 돌리면 실거래 포지션의 손절선·pending이 오염될 수 있다.

**미결 결정:** 파일을 `positions.dryrun.json`으로 가를지, 아니면 레코드에 모드 표식을 넣을지. `rollover-lines.mjs`·`settle-day.mjs`도 같은 경로를 쓰므로 함께 바뀐다.

**담당:** trading-planner → trading-engineer. `engine/` 상태 관리 변경이라 code-reviewer 필수.
**왜 지금:** 드라이런 테스트가 실거래 상태를 건드릴 수 있다. 실운영 전에 정리하는 게 싸다.

---

## ~~후보 A0 — settle-day의 dryRun 집계 분리~~ ✅ 완료 (2026-08-03)

2026-08-03 체결 내역 작업의 code-reviewer 리뷰에서 나온 **미해결 지적**.

`scripts/settle-day.mjs:estimateRealized`가 `dryRun` 체결을 걸러내지 않는다. **드라이런 손익이 대시보드 실현손익%에 그대로 섞인다.**

- `engine/executor.mjs:263` 주석은 `dryRun` 필드를 "드라이런 체결이 실거래 집계에 섞이지 않게 하는 표식"이라고 선언했다 — 약속이 지켜지지 않고 있다.
- `engine/daemon.mjs:694`는 `!!r.dryRun !== DRY_RUN`으로 현재 모드와 일치하는 것만 센다. **두 집계가 서로 어긋난다.**

**미결 결정:** settle-day에는 모드 판별 개념이 없다. `TRADING_MODE`/`--dry-run` 중 무엇을 기준으로 할지, 아니면 스냅샷에 실거래·드라이런을 나눠 실을지 판단이 필요하다.

**담당:** trading-planner(기준 결정) → trading-engineer.
**왜 지금:** 대시보드 손익 숫자의 정확성 문제다. 감시 구멍은 아니지만 표기가 틀린다.

---

## ~~후보 A — 대시보드에 실제 체결 내역 노출~~ ✅ 완료 (2026-08-03)

아래는 완료된 항목의 기록이다. 다음 세션에서 이 절은 삭제해도 된다.

### (완료) 대시보드에 실제 체결 내역 노출 (크기 S, ~1시간)

2026-08-03 라벨 정정 과정에서 드러난 구멍. 라벨은 정직해졌지만 요구가 미충족이다.

`scripts/settle-day.mjs:150-151`의 `todayTrades`가 `!t.event` 필터라 **주문 이벤트만** 스냅샷에 실린다. 즉 `TradeLog` 테이블은 "무엇을 주문했나"를 보여줄 뿐, **실제 체결 내역(`FILL_CONFIRMED`: 체결 수량·평균단가·실현손익)은 대시보드에 아예 표시되지 않는다.** 실현손익 집계(`estimateRealized`)는 이미 `FILL_CONFIRMED`를 읽고 있으므로 데이터는 있고 노출만 없다.

- `settle-day.mjs`가 `todayFills`(또는 `todayTrades`에 event 구분 필드 유지)를 스냅샷에 추가.
- `TradeLog`를 주문/체결 2탭으로 하거나, 체결 테이블을 별도 추가(실현손익 컬럼 포함).
- `unpricedSellCount` 배지와 자연히 연결됨 — 체결 행에서 어느 건이 체결가 불명인지 짚을 수 있다.

**담당:** trading-planner(노출 범위 결정) → engineer(스냅샷) + designer(UI).
**왜 지금:** 자동매매 대시보드에서 실제 체결 내역이 안 보이는 건 기능 공백이다. 다만 감시 구멍은 아님(카톡·CLI에는 나옴).

---

## 후보 C — 장중 스냅샷 자동 갱신 (크기 M, 사용자 결정 필요)

이전 planner가 유보한 후보. `snapshot.json`이 `settle-day.mjs`(장후)에만 갱신되어 장중 대시보드가 어제 데이터를 보여줌.

**미결 결정 사항 (스펙 착수 전 사용자 확인 필수):**
- 갱신 방식: 데몬이 파일 rewrite? 별도 인터벌(30~60초)? Vercel Blob/Edge Config 폴링?
- Vercel Hobby가 5분 크론 불가라 정적 파일 갱신하려면 git push 필요 → 장중 push 빈도가 문제.
- 인프라 추가(Blob/Redis) 여부.

**담당:** trading-planner(방향 결정) → engineer + designer.
**왜 지금:** 병목이지만 감시 구멍 아님. 사용자 명시 요청 있을 때만 착수.

---

## 후보 D — 새 요구사항

사용자가 위 후보와 별개의 요청을 던질 경우. `trading-planner`부터 시작.

---

## 선택 시 프로세스

1. 후보 골라 사용자가 지시.
2. 새 `docs/WORK-YYYY-MM-DD-<slug>.md` 생성. 이 파일에 스펙·체크리스트·진행 로그 초기 상태로.
3. `CLAUDE.md` 최상단 링크를 새 파일로 교체.
4. 개발자·리뷰어 파이프라인 시작.
