# 다음 작업 후보 (선택 대기)

**상태:** 대기 · **작성:** 2026-08-02 · **원칙:** 사용자가 후보 하나를 골라 착수할 때 이 파일을 대체하는 새 `WORK-YYYY-MM-DD-*.md`를 만들고 `CLAUDE.md` 최상단 링크를 그 파일로 교체.

---

## 직전 완료 작업 (컨텍스트)

- `dffebdb` — Side 정규화 관통 + eodExit 알림 잔재 정리 (스펙 `docs/WORK-2026-08-02-review-cleanup.md`, `docs/WORK-2026-08-02-side-normalize.md`)
  - A(리뷰 잔여 소회수): daemon 코멘트·축약, templates 변수명 통일
  - B(대시보드): Side 타입 소문자 통일 — 매수를 매도로 표기하던 실 버그 fix
  - 후속: `executor.mjs:101` `.toUpperCase()` 제거로 trades.jsonl → snapshot → 프론트 전 경로 소문자 관통
- `c77fead` — eodExit 시초가 청산 집행 + settle-day 실현손익 재정의
- `eda1748` — 카톡 매도 "체결가 미확인" 표기

---

## 후보 A — PortfolioSummary WARN 대응 (크기 XS, ~15분)

직전 code-reviewer가 WARN으로 남긴 지적:

`frontend/src/components/PortfolioSummary.tsx` — 이론적으로 `todayTradeCount === 0`(오늘 주문 이벤트 0건) + `unpricedSellCount > 0`(어제 pending이 오늘 아침 체결) 조합이 가능. 두 카드가 각각 "체결 없음"과 "체결가 불명 N건 제외"로 서로 모순되는 문구를 낸다. 즉각 오독은 제한적이지만 개념적 정합 결함.

- `todayTradeCount === 0 && unpricedSellCount > 0`일 때 "체결 카드"를 "체결 없음(어제 잔여 체결 N건)"으로 우회하거나, 배지 문구를 "어제 pending 체결가 불명 N건 제외"로 명확화.
- 실 시나리오 확인 필요(dry-run 픽스처로 재현).

**담당:** dashboard-designer (실 시나리오 재현이 필요하면 trading-engineer 협조).
**왜 지금:** 리뷰 부채가 커지기 전에 정리. 프리젠테이션 계층이라 리스크 낮음.

---

## 후보 B — 잔여 NIT + Side 정규화 관통 완결 (크기 XS, ~15분)

직전 리뷰의 NIT + 리뷰어가 무시 대상으로 넘긴 잔재:

1. `PortfolioSummary.tsx:L37-39` — `todayTradeCount === 0` 분기가 value/suffix/valueClass 3항에 반복. 지역변수 `noTrade` 하나로 축약.
2. `scripts/test-eodexit-settle.mjs:L164-165` — Side 소문자 정규화 후 남은 `'BUY'/'SELL'` 대문자 리터럴. 필터에서 걸러지는 무시 케이스라 동작 영향 없지만, 소문자로 통일해야 관통 계약이 완결됨.

**담당:** dashboard-designer(1) + trading-engineer(2) 또는 한 명이 병합. 리뷰 생략 가능.
**왜 지금:** 오래 두면 다음 리뷰에서 재지적. 2번은 정규화 관통 감사에 남는 유일한 잔재.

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
