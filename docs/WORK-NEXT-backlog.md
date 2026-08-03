# 다음 작업 후보 (선택 대기)

**상태:** 대기 · **갱신:** 2026-08-03 · **원칙:** 사용자가 후보 하나를 골라 착수할 때 새 `WORK-YYYY-MM-DD-*.md`를 만들고 `CLAUDE.md` 최상단 링크를 그 파일로 교체.

---

## 🚨 실운영 전 선결 과제 (`TRADING_MODE=live` 전환 전 필수)

**아래 항목이 남아 있는 동안 실전 전환을 승인하지 않는다.** 모의투자·드라이런에서는 손실이 나지 않지만, 실계좌에서는 상태 오염이 곧 돈이다. `CLAUDE.md` 운영규칙 4가 이 절을 가리킨다.

### S-2. `rollover-lines`가 국면 파라미터의 개별 키를 검증하지 않는다 (크기 S) · **손절 감시 소실**

S-1 리뷰에서 발견. `scripts/rollover-lines.mjs`는 `if (!regime?.params)`만 보고 `stopLossPct`·`takeProfit1Pct`의 존재는 확인하지 않는다.

- 키가 없으면 `newStop = NaN` → `JSON.stringify`가 `null`로 저장 → `engine/risk.mjs:61`의 `position.stopLoss?.price &&`가 falsy로 건너뛴다. **손절 감시가 조용히 사라진다.**
- 기존 손절선이 있으면 `NaN > price`가 false라 살아남지만, **손절선이 없던 포지션에서 발동한다.**
- **현재 `state/regime.json`의 `params`가 정확히 그 상태다**(두 키 없음).

**담당:** trading-engineer. 리스크 로직이라 code-reviewer 필수.

### S-3. 드라이런 정산이 실거래 대시보드를 덮어쓴다 (크기 S)

S-1 리뷰에서 발견. `snapshot.json`은 모드와 무관하게 한 파일이라 `settle-day --dry-run`이 실거래 스냅샷을 소실시킨다. DRY RUN 배지로 표시는 되지만 데이터는 돌아오지 않는다.

`positions`·`daily-risk`처럼 파일을 가를지, 프론트가 모드를 선택하게 할지 결정 필요(Vercel이 읽는 경로가 고정이라 단순 분리로는 안 끝난다).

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

## 후보 E — S-1 리뷰가 남긴 기타 항목 (크기 S~M)

선결 과제만큼 급하지 않지만 기록해 둔다.

1. `rollover-lines`를 데몬 가동 중 실행하면 같은 파일 동시 쓰기 — 데몬이 틱마다 read-modify-write 하므로 재배치가 통째로 유실될 수 있다. PID lock은 데몬끼리만 건다.
2. `daemon.pid`가 모드 공유라 드라이런 데몬이 떠 있으면 실거래 데몬이 기동 실패한다. KIS 한도가 계좌 단위라 상호배제 자체는 옳지만, S-1 분리가 "동시 실행 가능"이라는 인상을 주므로 문서에 못 박을 값이 있다.
3. 데몬 기동 시 positions를 KIS 잔고와 대조하지 않는다 — 파일이 비면 실보유가 무감시로 방치되고 경보도 없다.

---

## 완료 이력 (컨텍스트)

### 2026-08-03

- **S-1 완료** — `positions.json` 드라이런 분리 (스펙 `docs/WORK-2026-08-03-positions-dryrun-split.md`)
  - `state.positionsPath(dryRun)` 헬퍼로 경로 규칙 집약. 기본값 없이 boolean 필수 — 인자 누락은 `TypeError`
  - `rollover-lines`의 `--dry-run`이 "저장 안 함"이라는 **다른 의미**였음을 발견. 모드 플래그로 통일하고 저장 억제는 `--preview`로 분리
  - 리뷰가 **코드 밖 네 번째 소비처**(`trade-strategist` 에이전트 지침의 하드코딩)를 찾아냄 — grep이 코드만 훑어 놓친 지점
  - 양방향 md5 격리 검증 5경로 통과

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
