# 다음 작업 후보 (선택 대기)

**상태:** 대기 · **갱신:** 2026-08-03 · **원칙:** 사용자가 후보 하나를 골라 착수할 때 새 `WORK-YYYY-MM-DD-*.md`를 만들고 `CLAUDE.md` 최상단 링크를 그 파일로 교체.

---

## 🚨 실운영 전 선결 과제 (`TRADING_MODE=live` 전환 전 필수)

**아래 항목이 남아 있는 동안 실전 전환을 승인하지 않는다.** 모의투자·드라이런에서는 손실이 나지 않지만, 실계좌에서는 상태 오염이 곧 돈이다. `CLAUDE.md` 운영규칙 4가 이 절을 가리킨다.

### S-1. `positions.json`이 드라이런과 실거래를 구분하지 않는다 (크기 M)

`engine/daemon.mjs:54`의 `POSITIONS_FILE`이 `statePath('positions.json')` 하나뿐이다. **드라이런 실행이 실거래 포지션 파일을 그대로 읽고 쓴다.**

- 드라이런으로 엔진을 돌리면 실거래 포지션의 **손절선·pending 주문이 오염될 수 있다.** 실계좌 운영 중 테스트 한 번이 실보유 종목의 손절선을 건드린다.
- 데몬은 `daily-risk.dryrun.json`으로 리스크 상태를 이미 분리한다(`daemon.mjs:58`). **positions만 예외다** — 규약이 있는데 한 곳만 빠진 형태라 설계 의도가 아니라 누락으로 보인다.
- `6dd3f66`(A0)이 매매 집계는 모드별로 갈랐지만 보유 포지션은 여전히 섞인다. 대시보드의 `positions`·`positionsCount`·`totalUnrealizedPct`가 이에 해당하며, "DRY RUN 집계" 배지가 이 부분을 보증하지 못한다고 명시한 이유다.

**미결 결정:** 파일을 `positions.dryrun.json`으로 가를지, 레코드에 모드 표식을 넣을지. `rollover-lines.mjs`·`settle-day.mjs`도 같은 경로를 쓰므로 함께 바뀐다.

**담당:** trading-planner → trading-engineer. `engine/` 상태 관리 변경이라 code-reviewer 필수.

---

## 후보 C — 장중 스냅샷 자동 갱신 (크기 M, 사용자 결정 필요)

`snapshot.json`이 `settle-day.mjs`(장후)에만 갱신되어 장중 대시보드가 어제 데이터를 보여준다.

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

## 완료 이력 (컨텍스트)

### 2026-08-03

- `6dd3f66` — **드라이런 손익이 실거래 집계에 섞이던 결함 수정** (스펙 `docs/WORK-2026-08-03-dryrun-split.md`)
  - `settle-day`에 `--dry-run` 플래그. 필터를 `todaysTrades` 한 곳에 걸어 모든 집계가 상속. 데몬과 동일 식이라 두 집계가 자동 일치
  - 스냅샷 `dryRun` 필드 + "DRY RUN 집계" 배지. `TRADING_MODE`와 별개 축임을 문서화
  - 리뷰 차단 0건. 권고에서 **테스트 복제본이 실물과 어긋나 있던 것**(`filledQty>0` 필터 누락) 발견·수정
  - 잔여 한계 → 위 **S-1**
- `5213d41` — **대시보드에 실제 체결 내역 노출** (스펙 `docs/WORK-2026-08-03-fill-log.md`)
  - `todayFills` 신설 + `FillLog` 컴포넌트. `orderId` 조인으로 사유 표기(조인 원천은 로그 전체 — 어제 주문의 오늘 체결 때문)
  - 리뷰 차단 5건 전량 수정: **취소 주문이 체결로 실림**, **`ts`가 UTC라 시각이 9시간 어긋남**, **날짜 필터도 UTC라 PRE_AUCTION 체결 누락**, ODNO 재사용 조인 오염, SSOT 문서 오류
- `6fccfc4` — **주문/체결 라벨 정정 + Side 관통 완결** (스펙 `docs/WORK-2026-08-03-summary-label-fix.md`)
  - `todayTradeCount`는 주문 이벤트를 세는데 UI가 "체결"로 표기하던 오류. 조합별 우회 대신 라벨을 "주문"으로 정정
  - `ARCHITECTURE.md` 스키마 예시의 대문자 `side` 잔재까지 흡수

### 이전

- `dffebdb` — Side 정규화 관통 + eodExit 알림 잔재 정리. 대시보드가 매수를 매도로 표기하던 실 버그 fix
- `c77fead` — eodExit 시초가 청산 집행 + settle-day 실현손익 재정의
- `eda1748` — 카톡 매도 "체결가 미확인" 표기

---

## 선택 시 프로세스

1. 후보 골라 사용자가 지시.
2. 새 `docs/WORK-YYYY-MM-DD-<slug>.md` 생성. 스펙·체크리스트·진행 로그 초기 상태로.
3. `CLAUDE.md` 최상단 링크를 새 파일로 교체.
4. 개발자·리뷰어 파이프라인 시작.
